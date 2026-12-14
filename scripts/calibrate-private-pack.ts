import fs from "node:fs";
import path from "node:path";
import {
  computeCellDistance,
  loadPrompts,
  parseColorResponse,
  summarizeCellSamples,
  type ConfirmationPack,
  type ConfirmationPackEpoch,
  type ProbeFormat,
  type ProbeMessage,
  type ProbeSample,
  type VerifiedPromptVariant,
} from "../src/core/index.js";

/**
 * Iterative per-variant zero-drift calibration compiler.
 *
 * Security / anti-leak design:
 * - This script contains ZERO prompt templates or private wording.
 * - All candidate pools and verified outputs live exclusively under `.private/` (gitignored).
 * - Tests each candidate variant live on a 3-vendor calibration panel (Anthropic, OpenAI, DeepSeek),
 *   checking 100% format validity and strict per-cell energy / unbiased-U zero-drift thresholds
 *   against fresh live canonical baselines collected on the same endpoints.
 * - Supports checkpoint resume so rejected candidates can be iteratively replaced until every cell
 *   reaches its exact target quota (default: 16 stealth x 10 + 20 standard x 4 = 240 verified variants).
 */

interface CandidateSpec {
  id: string;
  cell: string; // "<taskId>|<lang>"
  taskId: string;
  lang: "en" | "zh";
  format: ProbeFormat;
  userPrompt: string;
  systemPrompt?: string;
  useMultiturn?: boolean;
  epochHint?: number;
  note?: string;
}

interface CandidateFile {
  quotas: Record<string, number>;
  epochs: Array<{
    id: string;
    historyImplicitEn: [string, string][];
    historyImplicitZh: [string, string][];
    historyStandardEn: [string, string][];
    historyStandardZh: [string, string][];
  }>;
  candidates: CandidateSpec[];
}

interface EvalRecord {
  id: string;
  cell: string;
  passed: boolean;
  reason: string;
  validCount: number;
  totalCount: number;
  meanEnergyReg: number;
  meanUReg: number | null;
  maxEnergyReg: number;
  maxUReg: number | null;
  perModel: Record<string, { valid: number; energyReg: number; uReg: number | null; hexes: string[] }>;
}

interface ProgressState {
  models: string[];
  canonicalBaselines: Record<string, Record<string, ProbeSample[]>>; // model -> cell -> samples
  evaluated: Record<string, EvalRecord>; // candidate.id -> EvalRecord
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[a.slice(2)] = next;
        i++;
      } else {
        out[a.slice(2)] = true;
      }
    }
  }
  return out;
}

async function callOpenRouterChat(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  historyMessages?: ProbeMessage[];
  maxTokens: number;
  timeoutMs?: number;
}): Promise<{ rawText: string; ok: boolean; error?: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
  if (params.systemPrompt.trim()) {
    messages.push({ role: "system", content: params.systemPrompt.trim() });
  }
  if (params.historyMessages?.length) {
    for (const h of params.historyMessages) {
      messages.push({ role: h.role, content: h.content });
    }
  }
  messages.push({ role: "user", content: params.userPrompt });

  const body = JSON.stringify({
    model: params.model,
    messages,
    temperature: 1.0,
    max_tokens: params.maxTokens,
    reasoning: { enabled: false },
  });

  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 30_000);
    try {
      const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.apiKey}`,
        },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.status === 429 || resp.status >= 500) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      if (!resp.ok) {
        const txt = await resp.text();
        return { rawText: "", ok: false, error: `HTTP ${resp.status}: ${txt.slice(0, 120)}` };
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? "";
      return { rawText: typeof content === "string" ? content : "", ok: true };
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 3) {
        return {
          rawText: "",
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  return { rawText: "", ok: false, error: "max retries exceeded" };
}

function toProbeSample(
  taskId: string,
  lang: "en" | "zh",
  format: ProbeFormat,
  rep: number,
  rawText: string
): ProbeSample {
  return {
    trial_key: `${taskId}|${lang}|r${rep}`,
    task_id: taskId,
    format,
    lang,
    rep,
    raw_text: rawText,
    parsed: parseColorResponse(rawText, format, ""),
  };
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      await fn(items[i]);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = String(process.env.MODELPRISM_API_KEY ?? "").trim();
  const candidatesPath = String(args.candidates ?? ".private/candidates.json");
  const progressPath = String(args.progress ?? ".private/calibration-progress.json");
  const outPackPath = String(args.out ?? ".private/confirm-pack.json");
  const models = String(
    args.models ??
      "anthropic/claude-haiku-5.5,openai/gpt-6-luna,deepseek/deepseek-v4.1-flash-1017"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const baseReps = Math.max(3, Number(args["base-reps"] ?? 6));
  const candReps = Math.max(2, Number(args["cand-reps"] ?? 3));
  const concurrency = Math.max(2, Math.min(24, Number(args.concurrency ?? 12)));
  const maxMeanE = Number(args["max-mean-e"] ?? 0.155);
  const maxMeanU = Number(args["max-mean-u"] ?? 0.045);
  const maxSingleU = Number(args["max-single-u"] ?? 0.115);
  const maxSingleE = Number(args["max-single-e"] ?? 0.28);
  const minValidRate = Number(args["min-valid-rate"] ?? 1.0);

  if (!apiKey) {
    console.error("Set MODELPRISM_API_KEY env var");
    process.exit(1);
  }
  if (!fs.existsSync(candidatesPath)) {
    console.error(`Candidates file not found: ${candidatesPath}`);
    process.exit(1);
  }

  const candFile = JSON.parse(fs.readFileSync(candidatesPath, "utf8")) as CandidateFile;
  const battery = await loadPrompts();

  let state: ProgressState = fs.existsSync(progressPath)
    ? (JSON.parse(fs.readFileSync(progressPath, "utf8")) as ProgressState)
    : { models, canonicalBaselines: {}, evaluated: {} };

  const saveState = () => {
    fs.mkdirSync(path.dirname(progressPath), { recursive: true });
    fs.writeFileSync(progressPath, JSON.stringify(state, null, 2), "utf8");
  };

  // Phase 1: Ensure fresh canonical baseline exists for all 36 EN/ZH cells on all panel models
  const allCells = new Set<string>(Object.keys(candFile.quotas));
  for (const c of candFile.candidates) allCells.add(c.cell);

  const missingBaseTasks: Array<{
    model: string;
    cell: string;
    taskId: string;
    lang: "en" | "zh";
    format: ProbeFormat;
    sys: string;
    usr: string;
    maxTokens: number;
  }> = [];

  for (const model of models) {
    if (!state.canonicalBaselines[model]) state.canonicalBaselines[model] = {};
    for (const cell of [...allCells].sort()) {
      const existing = state.canonicalBaselines[model][cell];
      if (existing && existing.filter((s) => s.parsed.status === "valid").length >= baseReps) {
        continue;
      }
      const [taskId, lang] = cell.split("|") as [string, "en" | "zh"];
      const isImp = taskId.startsWith("imp_");
      const suite = isImp ? battery.implicit_css : battery.standard;
      const task = suite.tasks[taskId];
      if (!task) continue;
      const sys = suite.systemPrompts[task.format]?.[lang] ?? suite.systemPrompts.hex[lang] ?? "";
      const usr = task.prompts[lang];
      missingBaseTasks.push({
        model,
        cell,
        taskId,
        lang,
        format: task.format,
        sys,
        usr,
        maxTokens: isImp ? 128 : 64,
      });
    }
  }

  if (missingBaseTasks.length > 0) {
    console.log(
      `[Phase 1] Collecting live canonical baseline (${missingBaseTasks.length} model-cells x ${baseReps} reps)...`
    );
    let done = 0;
    await runPool(missingBaseTasks, Math.min(concurrency, 12), async (job) => {
      const samples: ProbeSample[] = [];
      for (let rep = 1; rep <= baseReps; rep++) {
        const res = await callOpenRouterChat({
          apiKey,
          model: job.model,
          systemPrompt: job.sys,
          userPrompt: job.usr,
          maxTokens: job.maxTokens,
        });
        samples.push(toProbeSample(job.taskId, job.lang, job.format, rep, res.rawText));
      }
      state.canonicalBaselines[job.model][job.cell] = samples;
      done++;
      if (done % 18 === 0 || done === missingBaseTasks.length) {
        console.log(`  canonical baseline progress: ${done}/${missingBaseTasks.length}`);
        saveState();
      }
    });
    saveState();
  }

  // Build summarized canonical baselines
  const baseSummaries: Record<string, Record<string, ReturnType<typeof summarizeCellSamples>>> = {};
  for (const model of models) {
    baseSummaries[model] = {};
    for (const [cell, samples] of Object.entries(state.canonicalBaselines[model] ?? {})) {
      baseSummaries[model][cell] = summarizeCellSamples(samples);
    }
  }

  // Count already-passed variants per cell
  const passedByCell = new Map<string, number>();
  for (const c of candFile.candidates) {
    const rec = state.evaluated[c.id];
    if (rec?.passed) {
      passedByCell.set(c.cell, (passedByCell.get(c.cell) ?? 0) + 1);
    }
  }

  // Phase 2: Evaluate candidates one-by-one (parallelized across cells/candidates) until quotas filled
  const toEval: CandidateSpec[] = [];
  const plannedPerCell = new Map<string, number>(passedByCell);
  for (const c of candFile.candidates) {
    if (state.evaluated[c.id]) continue;
    const quota = candFile.quotas[c.cell] ?? 0;
    if ((plannedPerCell.get(c.cell) ?? 0) >= quota) continue;
    toEval.push(c);
  }

  console.log(
    `[Phase 2] Evaluating up to ${toEval.length} candidate variants (panel=${models.length} models x ${candReps} reps, gates: valid>=${minValidRate}, meanE<=${maxMeanE}, meanU<=${maxMeanU}, maxE<=${maxSingleE})...`
  );

  // Group candidates by cell so we stop early as soon as a cell reaches its verified quota!
  const candsByCell = new Map<string, CandidateSpec[]>();
  for (const c of toEval) {
    if (!candsByCell.has(c.cell)) candsByCell.set(c.cell, []);
    candsByCell.get(c.cell)!.push(c);
  }

  const cellWorkList = [...candsByCell.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let totalEvaluatedNow = 0;
  let totalPassedNow = 0;

  await runPool(cellWorkList, Math.min(concurrency, 8), async ([cell, list]) => {
    const quota = candFile.quotas[cell] ?? 0;
    let passedCount = passedByCell.get(cell) ?? 0;

    for (const cand of list) {
      if (passedCount >= quota) break;

      const epochIdx = (cand.epochHint ?? 0) % candFile.epochs.length;
      const epoch = candFile.epochs[epochIdx];
      const isImp = cand.taskId.startsWith("imp_");
      const histPool = isImp
        ? cand.lang === "zh"
          ? epoch.historyImplicitZh
          : epoch.historyImplicitEn
        : cand.lang === "zh"
          ? epoch.historyStandardZh
          : epoch.historyStandardEn;
      const histPair = histPool[Math.abs(cand.id.charCodeAt(cand.id.length - 1)) % histPool.length];
      const historyMessages: ProbeMessage[] | undefined =
        cand.useMultiturn !== false && histPair
          ? [
              { role: "user", content: histPair[0] },
              { role: "assistant", content: histPair[1] },
            ]
          : undefined;

      const perModel: EvalRecord["perModel"] = {};
      let validCount = 0;
      const totalCount = models.length * candReps;
      const eVals: number[] = [];
      const uVals: number[] = [];

      await Promise.all(
        models.map(async (model) => {
          const samples: ProbeSample[] = [];
          for (let rep = 1; rep <= candReps; rep++) {
            const res = await callOpenRouterChat({
              apiKey,
              model,
              systemPrompt: cand.systemPrompt ?? "",
              userPrompt: cand.userPrompt,
              historyMessages,
              maxTokens: 1024,
            });
            samples.push(toProbeSample(cand.taskId, cand.lang, cand.format, rep, res.rawText));
          }
          const validSamples = samples.filter((s) => s.parsed.status === "valid");
          validCount += validSamples.length;
          const candSum = summarizeCellSamples(samples);
          const baseSum = baseSummaries[model]?.[cell];
          let eReg = 1;
          let uReg: number | null = null;
          if (baseSum && candSum.n_valid > 0) {
            const dist = computeCellDistance(baseSum, candSum, {
              includeReasoningSideChannel: false,
            });
            eReg = dist.energy_reg;
            uReg = dist.u_reg_clipped;
          }
          eVals.push(eReg);
          if (uReg != null && Number.isFinite(uReg)) uVals.push(uReg);
          perModel[model] = {
            valid: validSamples.length,
            energyReg: Number(eReg.toFixed(4)),
            uReg: uReg != null ? Number(uReg.toFixed(4)) : null,
            hexes: validSamples.map((s) => s.parsed.canonical_hex ?? ""),
          };
        })
      );

      const meanEnergyReg = eVals.reduce((a, b) => a + b, 0) / Math.max(1, eVals.length);
      const maxEnergyReg = Math.max(...eVals);
      const meanUReg = uVals.length > 0 ? uVals.reduce((a, b) => a + b, 0) / uVals.length : null;
      const maxUReg = uVals.length > 0 ? Math.max(...uVals) : null;
      const validRate = validCount / totalCount;

      const reasons: string[] = [];
      if (validRate < minValidRate) reasons.push(`valid=${validCount}/${totalCount}`);
      if (meanEnergyReg > maxMeanE) reasons.push(`meanE=${meanEnergyReg.toFixed(3)}>${maxMeanE}`);
      if (meanUReg != null && meanUReg > maxMeanU) reasons.push(`meanU=${meanUReg.toFixed(3)}>${maxMeanU}`);
      if (maxUReg != null && maxUReg > maxSingleU) reasons.push(`maxU=${maxUReg.toFixed(3)}>${maxSingleU}`);
      if (maxEnergyReg > maxSingleE) reasons.push(`maxE=${maxEnergyReg.toFixed(3)}>${maxSingleE}`);

      const passed = reasons.length === 0;
      const rec: EvalRecord = {
        id: cand.id,
        cell,
        passed,
        reason: passed ? "PASS" : reasons.join(", "),
        validCount,
        totalCount,
        meanEnergyReg: Number(meanEnergyReg.toFixed(4)),
        meanUReg: meanUReg != null ? Number(meanUReg.toFixed(4)) : null,
        maxEnergyReg: Number(maxEnergyReg.toFixed(4)),
        maxUReg: maxUReg != null ? Number(maxUReg.toFixed(4)) : null,
        perModel,
      };
      state.evaluated[cand.id] = rec;
      totalEvaluatedNow++;
      if (passed) {
        passedCount++;
        totalPassedNow++;
      }
      if (totalEvaluatedNow % 20 === 0) {
        console.log(
          `  [progress] tested=${totalEvaluatedNow} passed=${totalPassedNow} (${cell}: ${passedCount}/${quota})`
        );
        saveState();
      }
    }
    passedByCell.set(cell, passedCount);
    console.log(`  [cell done] ${cell.padEnd(22)} verified=${passedCount}/${quota}`);
    saveState();
  });

  // Phase 3: Summarize quota status and assemble private pack ONLY from verified passing variants
  console.log("\n=== CALIBRATION QUOTA SUMMARY ===");
  let totalQuota = 0;
  let totalVerified = 0;
  const shortfalls: Array<{ cell: string; have: number; need: number }> = [];

  const packEpochs: ConfirmationPackEpoch[] = candFile.epochs.map((ep) => ({
    id: ep.id,
    historyImplicitEn: ep.historyImplicitEn,
    historyImplicitZh: ep.historyImplicitZh,
    historyStandardEn: ep.historyStandardEn,
    historyStandardZh: ep.historyStandardZh,
    variantsByCell: {},
  }));

  for (const cell of Object.keys(candFile.quotas).sort()) {
    const quota = candFile.quotas[cell];
    totalQuota += quota;
    const passing = candFile.candidates
      .filter((c) => c.cell === cell && state.evaluated[c.id]?.passed)
      .sort((a, b) => state.evaluated[a.id].meanEnergyReg - state.evaluated[b.id].meanEnergyReg)
      .slice(0, quota);

    totalVerified += passing.length;
    if (passing.length < quota) {
      shortfalls.push({ cell, have: passing.length, need: quota });
    }

    // Distribute passing variants evenly across the 4 rotating epochs (Plan 3a)
    passing.forEach((cand, idx) => {
      const rec = state.evaluated[cand.id];
      const ep = packEpochs[idx % packEpochs.length];
      if (!ep.variantsByCell[cell]) ep.variantsByCell[cell] = [];
      const variant: VerifiedPromptVariant = {
        id: cand.id,
        userPrompt: cand.userPrompt,
        ...(cand.systemPrompt ? { systemPrompt: cand.systemPrompt } : {}),
        useMultiturn: cand.useMultiturn !== false,
        calibration: {
          meanEnergyReg: rec.meanEnergyReg,
          meanUReg: rec.meanUReg,
          maxEnergyReg: rec.maxEnergyReg,
          validRate: rec.validCount / rec.totalCount,
          modelsTested: models,
        },
      };
      ep.variantsByCell[cell].push(variant);
    });
  }

  console.log(`Total verified passing variants: ${totalVerified} / ${totalQuota}`);
  if (shortfalls.length > 0) {
    console.log("Cells with shortfalls (need more/tighter candidates):");
    for (const sf of shortfalls) {
      const fails = candFile.candidates
        .filter((c) => c.cell === sf.cell && state.evaluated[c.id] && !state.evaluated[c.id].passed)
        .slice(0, 3)
        .map((c) => `${c.id}(${state.evaluated[c.id].reason})`)
        .join("; ");
      console.log(`  ${sf.cell.padEnd(22)} ${sf.have}/${sf.need} | sample fails: ${fails}`);
    }
  } else {
    console.log("ALL QUOTAS MET 100%! Writing merged verified private pack...");
  }

  const outPack: ConfirmationPack = {
    version: "2.0",
    packId: `private-verified-${new Date().toISOString().slice(0, 10)}`,
    generatedAt: new Date().toISOString(),
    totalVerifiedVariants: totalVerified,
    epochs: packEpochs,
  };
  fs.mkdirSync(path.dirname(outPackPath), { recursive: true });
  fs.writeFileSync(outPackPath, JSON.stringify(outPack, null, 2), "utf8");
  console.log(`[saved private pack] ${outPackPath} (totalVerifiedVariants=${totalVerified}, gitignored)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
