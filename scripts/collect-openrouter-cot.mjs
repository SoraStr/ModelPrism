#!/usr/bin/env node
/**
 * Resumable async OpenRouter CoT-low baseline collector for ModelPrism.
 *
 * Usage:
 *   OPENROUTER_API_KEY=... node scripts/collect-openrouter-cot.mjs \
 *     --manifest path/to/manifest.json \
 *     --out path/to/output.jsonl \
 *     --waves wave1a,wave1b \
 *     --concurrency 28 \
 *     --per-model 3 \
 *     --budget-usd 34.0 \
 *     --min-remaining-usd 1.5
 *
 * Pilot mode:
 *   ... --pilot 3   (runs 3 calls per pilot model across param classes A/B/C/D)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseColorResponse } from "../src/core/parser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_PATH = path.resolve(__dirname, "../public/data/prompts.json");
const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_CREDITS_URL = "https://openrouter.ai/api/v1/credits";

function parseArgs(argv) {
  const args = {
    manifest: "",
    out: "",
    waves: null,
    models: null,
    pilot: 0,
    concurrency: 28,
    perModel: 3,
    budgetUsd: 34.0,
    minRemainingUsd: 1.5,
    timeoutMs: 90_000,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--manifest") { args.manifest = v; i++; }
    else if (k === "--out") { args.out = v; i++; }
    else if (k === "--waves") { args.waves = new Set(v.split(",").map((s) => s.trim()).filter(Boolean)); i++; }
    else if (k === "--models") { args.models = new Set(v.split(",").map((s) => s.trim()).filter(Boolean)); i++; }
    else if (k === "--pilot") { args.pilot = Number(v); i++; }
    else if (k === "--concurrency") { args.concurrency = Number(v); i++; }
    else if (k === "--per-model") { args.perModel = Number(v); i++; }
    else if (k === "--budget-usd") { args.budgetUsd = Number(v); i++; }
    else if (k === "--min-remaining-usd") { args.minRemainingUsd = Number(v); i++; }
    else if (k === "--timeout-ms") { args.timeoutMs = Number(v); i++; }
    else { throw new Error(`Unknown argument: ${k}`); }
  }
  if (!args.manifest || !args.out) {
    throw new Error("Required arguments: --manifest <path> --out <path>");
  }
  args.concurrency = Math.max(1, Math.floor(Number.isFinite(args.concurrency) ? args.concurrency : 28));
  args.perModel = Math.max(1, Math.floor(Number.isFinite(args.perModel) ? args.perModel : 3));
  args.timeoutMs = Math.max(1000, Math.floor(Number.isFinite(args.timeoutMs) ? args.timeoutMs : 90_000));
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractReasoningText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (typeof msg.reasoning_content === "string" && msg.reasoning_content.trim()) {
    return msg.reasoning_content;
  }
  if (typeof msg.reasoning === "string" && msg.reasoning.trim()) {
    return msg.reasoning;
  }
  if (Array.isArray(msg.reasoning_details)) {
    const parts = [];
    for (const item of msg.reasoning_details) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.text === "string" && item.text.trim()) parts.push(item.text.trim());
      else if (typeof item.summary === "string" && item.summary.trim()) parts.push(item.summary.trim());
    }
    if (parts.length > 0) return parts.join("\n");
  }
  return "";
}

function extractContentText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

async function fetchRemainingCredits(apiKey) {
  try {
    const res = await fetch(OPENROUTER_CREDITS_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const d = j?.data;
    if (d && typeof d.total_credits === "number" && typeof d.total_usage === "number") {
      return {
        totalCredits: d.total_credits,
        totalUsage: d.total_usage,
        remaining: d.total_credits - d.total_usage,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function buildJobsForTarget(target, prompts, pilotCount) {
  const jobs = [];
  const stdSuite = prompts.standard;
  const impSuite = prompts.implicit_css;
  const stdTaskIds = Object.keys(stdSuite.tasks);
  const impTaskIds = Object.keys(impSuite.tasks);

  if (pilotCount > 0) {
    // Representative mix: hex_favorite|en, rgb_favorite|zh, imp_brand_primary|en (up to pilotCount)
    const pilotSpecs = [
      { suite: "standard", taskId: "hex_favorite", lang: "en", rep: 1 },
      { suite: "standard", taskId: "rgb_favorite", lang: "zh", rep: 1 },
      { suite: "implicit_css", taskId: "imp_brand_primary", lang: "en", rep: 1 },
      { suite: "standard", taskId: "hex_ocean", lang: "ru", rep: 1 },
      { suite: "standard", taskId: "hex_calm", lang: "ar", rep: 1 },
    ].slice(0, pilotCount);

    for (const ps of pilotSpecs) {
      const suiteObj = prompts[ps.suite];
      const task = suiteObj.tasks[ps.taskId];
      const sysPrompt = suiteObj.systemPrompts[task.format][ps.lang];
      const userPrompt = task.prompts[ps.lang];
      jobs.push({
        trialKey: `${target.id}|${target.profile}|${ps.taskId}|${ps.lang}|r${ps.rep}`,
        target,
        suite: ps.suite,
        taskId: ps.taskId,
        condition: task.condition,
        format: task.format,
        lang: ps.lang,
        rep: ps.rep,
        systemPrompt: sysPrompt,
        userPrompt,
      });
    }
    return jobs;
  }

  const sched = target.schedule;
  // Standard tasks: en/zh reps, then ru/ar reps
  for (const lang of ["en", "zh", "ru", "ar"]) {
    const reps = lang === "en" || lang === "zh" ? sched.stdEnZhReps : sched.stdRuArReps;
    if (!reps || reps <= 0) continue;
    for (let rep = 1; rep <= reps; rep++) {
      for (const taskId of stdTaskIds) {
        const task = stdSuite.tasks[taskId];
        jobs.push({
          trialKey: `${target.id}|${target.profile}|${taskId}|${lang}|r${rep}`,
          target,
          suite: "standard",
          taskId,
          condition: task.condition,
          format: task.format,
          lang,
          rep,
          systemPrompt: stdSuite.systemPrompts[task.format][lang],
          userPrompt: task.prompts[lang],
        });
      }
    }
  }

  // Implicit CSS/JSON tasks: en/zh
  if (sched.impEnZhReps > 0) {
    for (const lang of ["en", "zh"]) {
      for (let rep = 1; rep <= sched.impEnZhReps; rep++) {
        for (const taskId of impTaskIds) {
          const task = impSuite.tasks[taskId];
          jobs.push({
            trialKey: `${target.id}|${target.profile}|${taskId}|${lang}|r${rep}`,
            target,
            suite: "implicit_css",
            taskId,
            condition: task.condition,
            format: task.format,
            lang,
            rep,
            systemPrompt: impSuite.systemPrompts[task.format][lang],
            userPrompt: task.prompts[lang],
          });
        }
      }
    }
  }
  return jobs;
}

function loadExistingCompletedKeys(outPath) {
  const completed = new Set();
  const prevCost = { usd: 0, lines: 0 };
  if (!fs.existsSync(outPath)) return { completed, prevCost };
  const raw = fs.readFileSync(outPath, "utf8");
  for (const line of raw.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const rec = JSON.parse(s);
      prevCost.lines += 1;
      if (typeof rec.usage?.cost_usd === "number" && Number.isFinite(rec.usage.cost_usd)) {
        prevCost.usd += rec.usage.cost_usd;
      }
      if (rec.trial_key && (rec.parsed?.status === "valid" || rec.terminal_skip)) {
        completed.add(rec.trial_key);
      }
    } catch {
      // ignore truncated trailing line
    }
  }
  return { completed, prevCost };
}

function interleaveByTarget(jobs) {
  const queues = new Map();
  for (const j of jobs) {
    const k = `${j.target.id}|${j.target.profile}`;
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k).push(j);
  }
  const result = [];
  const keys = Array.from(queues.keys());
  let remaining = jobs.length;
  while (remaining > 0) {
    for (const k of keys) {
      const q = queues.get(k);
      if (q && q.length > 0) {
        result.push(q.shift());
        remaining--;
      }
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv);
  const apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Missing OPENROUTER_API_KEY environment variable.");
  }

  const prompts = JSON.parse(fs.readFileSync(PROMPTS_PATH, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(args.manifest, "utf8"));

  let targets = manifest.targets;
  if (args.waves) {
    targets = targets.filter((t) => args.waves.has(t.wave));
  }
  if (args.models) {
    targets = targets.filter((t) => args.models.has(t.id));
  }
  if (targets.length === 0) {
    console.log("No targets matched filters.");
    return;
  }

  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  const { completed, prevCost } = loadExistingCompletedKeys(args.out);

  const allJobsRaw = [];
  for (const t of targets) {
    for (const j of buildJobsForTarget(t, prompts, args.pilot)) {
      if (!completed.has(j.trialKey)) {
        allJobsRaw.push(j);
      }
    }
  }

  const pendingJobs = interleaveByTarget(allJobsRaw);
  const startCredits = await fetchRemainingCredits(apiKey);
  console.log(
    `[init] targets=${targets.length} pending=${pendingJobs.length} skipped_valid=${completed.size} ` +
      `prev_cost=$${prevCost.usd.toFixed(4)} budget_cap=$${args.budgetUsd.toFixed(2)} ` +
      `or_remaining=${startCredits ? `$${startCredits.remaining.toFixed(2)}` : "unknown"}`
  );
  if (pendingJobs.length === 0) {
    console.log("[done] Nothing left to collect.");
    return;
  }

  const outStream = fs.createWriteStream(args.out, { flags: "a" });

  // Runtime state
  let sessionCostUsd = 0;
  let lastKnownRemaining = startCredits ? startCredits.remaining : null;
  let stopReason = null;
  let doneCount = 0;
  let validCount = 0;
  let cotCount = 0;
  let errorCount = 0;
  let skippedCircuit = 0;
  const startTime = Date.now();

  // Per-target adaptive state
  const targetState = new Map();
  const getTargetState = (tk) => {
    let st = targetState.get(tk);
    if (!st) {
      st = {
        inFlight: 0,
        consecHardErrors: 0,
        consecTruncations: 0,
        circuitOpen: false,
        omitTemperature: false,
        fallbackReasoning: null, // null | "enabled_true" | "omit"
        bumpedMaxTokens: false,
        valid: 0,
        total: 0,
        cot: 0,
        costUsd: 0,
        outTokensSum: 0,
      };
      targetState.set(tk, st);
    }
    return st;
  };

  let nextIdx = 0;
  let activeWorkers = 0;
  let creditsCheckInFlight = false;
  let lastCreditsCheckDone = 0;

  function maybeCheckCredits() {
    if (creditsCheckInFlight || doneCount - lastCreditsCheckDone < 400) return;
    creditsCheckInFlight = true;
    lastCreditsCheckDone = doneCount;
    fetchRemainingCredits(apiKey)
      .then((c) => {
        if (c) {
          lastKnownRemaining = c.remaining;
          if (c.remaining <= args.minRemainingUsd && !stopReason) {
            stopReason = `OPENROUTER_BALANCE_LOW ($${c.remaining.toFixed(2)} <= $${args.minRemainingUsd.toFixed(2)})`;
          }
        }
      })
      .finally(() => {
        creditsCheckInFlight = false;
      });
  }

  async function executeJob(job) {
    const t = job.target;
    const tk = `${t.id}|${t.profile}`;
    const st = getTargetState(tk);

    if (st.circuitOpen) {
      skippedCircuit++;
      return;
    }

    const baseMax = job.suite === "implicit_css" ? t.maxTokensImp : t.maxTokensStd;
    let maxTokens = st.bumpedMaxTokens ? Math.min(3072, baseMax * 2) : baseMax;
    let didTruncRetry = false;
    let didParamFallback = false;

    const maxAttempts = 4;
    let lastError = null;
    let finalRecord = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (stopReason) return;

      const body = {
        model: t.orModel,
        messages: [
          { role: "system", content: job.systemPrompt },
          { role: "user", content: job.userPrompt },
        ],
        max_tokens: maxTokens,
        usage: { include: true },
      };

      if (!st.omitTemperature) {
        body.temperature = 1.0;
      }

      const sentFallbackReasoning = st.fallbackReasoning;
      if (t.profile === "cot_off") {
        body.reasoning = { enabled: false };
      } else if (sentFallbackReasoning === "omit") {
        // omit reasoning field
      } else if (sentFallbackReasoning === "enabled_true") {
        body.reasoning = { enabled: true };
      } else {
        body.reasoning = { ...t.reasoningBody };
      }

      const t0 = Date.now();
      let res;
      let rawBodyText = "";
      try {
        res = await fetch(OPENROUTER_CHAT_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "HTTP-Referer": "https://modelprism.ink",
            "X-Title": "ModelPrism CoT-Low Baseline Collector",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(args.timeoutMs),
        });
        rawBodyText = await res.text();
      } catch (err) {
        lastError = `NETWORK: ${String(err?.message || err).slice(0, 200)}`;
        if (attempt < maxAttempts) {
          await sleep(1200 * Math.pow(2, attempt - 1) + Math.random() * 500);
          continue;
        }
        break;
      }

      const latencyMs = Date.now() - t0;

      if (!res.ok) {
        const errSnippet = rawBodyText.slice(0, 300).replace(/\s+/g, " ");
        lastError = `HTTP_${res.status}: ${errSnippet}`;

        if (res.status === 402) {
          stopReason = `HTTP_402_INSUFFICIENT_CREDITS (${errSnippet})`;
          return;
        }
        if (res.status === 403 && errSnippet.toLowerCase().includes("region")) {
          st.circuitOpen = true;
          console.error(`[geo-blocked] ${tk}: HTTP 403 region restriction (skipping remaining jobs; resumable after region change)`);
          break;
        }
        if (res.status === 404) {
          st.consecHardErrors++;
          if (st.consecHardErrors >= 3) {
            st.circuitOpen = true;
            console.error(`[circuit-open] ${tk} after 404: ${errSnippet}`);
          }
          finalRecord = {
            trial_key: job.trialKey,
            timestamp_utc: new Date().toISOString(),
            target_id: t.id,
            or_model: t.orModel,
            profile: t.profile,
            tier: t.tier,
            wave: t.wave,
            param_class: t.paramClass,
            task_id: job.taskId,
            condition: job.condition,
            format: job.format,
            lang: job.lang,
            rep: job.rep,
            error: lastError,
            terminal_skip: true,
            parsed: { status: "invalid", rgb: null },
          };
          break;
        }
        if (res.status === 400 && !didParamFallback) {
          const lowErr = errSnippet.toLowerCase();
          if (lowErr.includes("temperature")) {
            st.omitTemperature = true;
            didParamFallback = true;
            console.warn(`[fallback-temp] ${tk}: omitting temperature after 400`);
            continue;
          }
          if (lowErr.includes("reasoning") || lowErr.includes("effort") || lowErr.includes("thinking") || lowErr.includes("budget")) {
            if (st.fallbackReasoning === sentFallbackReasoning) {
              if (!st.fallbackReasoning) {
                st.fallbackReasoning = t.paramClass === "D_toggle_only" ? "omit" : "enabled_true";
              } else if (st.fallbackReasoning === "enabled_true") {
                st.fallbackReasoning = "omit";
              }
              console.warn(`[fallback-reasoning] ${tk}: -> ${st.fallbackReasoning} after 400 (${errSnippet.slice(0, 120)})`);
            }
            didParamFallback = true;
            continue;
          }
        }
        if (res.status === 429 || res.status >= 500) {
          if (attempt < maxAttempts) {
            await sleep(1500 * Math.pow(2, attempt - 1) + Math.random() * 800);
            continue;
          }
          break;
        }
        // Other 4xx
        st.consecHardErrors++;
        if (st.consecHardErrors >= 5) {
          st.circuitOpen = true;
          console.error(`[circuit-open] ${tk} after ${st.consecHardErrors} hard errors: ${errSnippet}`);
        }
        break;
      }

      // HTTP 200
      let data;
      try {
        data = JSON.parse(rawBodyText);
      } catch {
        lastError = `BAD_JSON: ${rawBodyText.slice(0, 150)}`;
        if (attempt < maxAttempts) {
          await sleep(1000 * attempt);
          continue;
        }
        break;
      }

      if (data?.error) {
        const eMsg = JSON.stringify(data.error).slice(0, 250);
        lastError = `API_ERROR_200: ${eMsg}`;
        if (attempt < maxAttempts) {
          await sleep(1500 * Math.pow(2, attempt - 1));
          continue;
        }
        break;
      }

      st.consecHardErrors = 0;

      const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
      const msg = choice?.message || {};
      const finishReason = choice?.finish_reason ?? null;
      let rawText = extractContentText(msg);
      let explicitReasoning = extractReasoningText(msg);

      if (!rawText && explicitReasoning && explicitReasoning.trim().length <= 24) {
        rawText = explicitReasoning;
        explicitReasoning = "";
      }

      const usage = data?.usage || {};
      const promptTok = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : null;
      const compTok = typeof usage.completion_tokens === "number" ? usage.completion_tokens : null;
      const reasonTok =
        typeof usage.completion_tokens_details?.reasoning_tokens === "number"
          ? usage.completion_tokens_details.reasoning_tokens
          : 0;
      const cachedTok =
        typeof usage.prompt_tokens_details?.cached_tokens === "number"
          ? usage.prompt_tokens_details.cached_tokens
          : 0;

      let costUsd = typeof usage.cost === "number" && Number.isFinite(usage.cost) ? usage.cost : null;
      if (
        costUsd === null &&
        promptTok !== null &&
        compTok !== null &&
        typeof t.pricingPerM?.prompt === "number" &&
        typeof t.pricingPerM?.completion === "number"
      ) {
        costUsd =
          (promptTok * t.pricingPerM.prompt + compTok * t.pricingPerM.completion) / 1e6;
      }
      if (costUsd !== null && costUsd >= 0) {
        sessionCostUsd += costUsd;
        st.costUsd += costUsd;
        if (sessionCostUsd >= args.budgetUsd && !stopReason) {
          stopReason = `BUDGET_CAP_REACHED ($${sessionCostUsd.toFixed(4)} >= $${args.budgetUsd.toFixed(2)})`;
        }
      }

      const parsed = parseColorResponse(rawText, job.format, explicitReasoning);

      // Adaptive retry on truncation (reasoning exhausted max_tokens before answer)
      if (
        parsed.status !== "valid" &&
        !didTruncRetry &&
        (finishReason === "length" || parsed.status === "empty") &&
        maxTokens < 2560
      ) {
        didTruncRetry = true;
        st.consecTruncations++;
        if (st.consecTruncations >= 3) {
          st.bumpedMaxTokens = true;
        }
        maxTokens = job.suite === "implicit_css" ? 3072 : 2560;
        continue;
      }

      if (parsed.status === "valid") {
        st.consecTruncations = 0;
      }

      finalRecord = {
        trial_key: job.trialKey,
        timestamp_utc: new Date().toISOString(),
        target_id: t.id,
        claimed_model: t.id,
        or_model: t.orModel,
        reported_model: data?.model ?? null,
        provider: data?.provider ?? null,
        profile: t.profile,
        tier: t.tier,
        wave: t.wave,
        param_class: t.paramClass,
        reasoning_sent: body.reasoning ?? null,
        task_id: job.taskId,
        condition: job.condition,
        format: job.format,
        lang: job.lang,
        temperature: 1.0,
        temperature_sent: body.temperature ?? null,
        rep: job.rep,
        parity: job.rep % 2 === 1 ? "odd" : "even",
        latency_ms: latencyMs,
        response_id: data?.id ?? null,
        finish_reason: finishReason,
        usage: {
          input_tokens: promptTok,
          output_tokens: compTok,
          reasoning_tokens: reasonTok,
          cached_tokens: cachedTok,
          cost_usd: costUsd,
        },
        raw_text: rawText,
        explicit_reasoning: explicitReasoning,
        parsed,
        error: null,
      };
      break;
    }

    doneCount++;
    st.total++;

    if (finalRecord) {
      outStream.write(JSON.stringify(finalRecord) + "\n");
      if (finalRecord.parsed?.status === "valid") {
        validCount++;
        st.valid++;
      } else if (finalRecord.error) {
        errorCount++;
      }
      const hasCot =
        finalRecord.parsed?.has_reasoning_trace ||
        (finalRecord.usage?.reasoning_tokens ?? 0) > 0;
      if (hasCot) {
        cotCount++;
        st.cot++;
      }
      if (typeof finalRecord.usage?.output_tokens === "number") {
        st.outTokensSum += finalRecord.usage.output_tokens;
      }
    } else {
      errorCount++;
      outStream.write(
        JSON.stringify({
          trial_key: job.trialKey,
          timestamp_utc: new Date().toISOString(),
          target_id: t.id,
          or_model: t.orModel,
          profile: t.profile,
          tier: t.tier,
          wave: t.wave,
          task_id: job.taskId,
          lang: job.lang,
          rep: job.rep,
          error: lastError || "UNKNOWN_FAILURE",
          parsed: { status: "invalid", rgb: null },
        }) + "\n"
      );
    }

    maybeCheckCredits();
  }

  // Heartbeat logger every 10 seconds
  const heartbeat = setInterval(() => {
    const elapsedSec = Math.max(1, (Date.now() - startTime) / 1000);
    const rate = doneCount / elapsedSec;
    const remJobs = pendingJobs.length - doneCount - skippedCircuit;
    const etaSec = rate > 0 ? Math.round(remJobs / rate) : 0;
    const etaStr = `${Math.floor(etaSec / 60)}m${String(etaSec % 60).padStart(2, "0")}s`;
    const validPct = doneCount > 0 ? ((validCount / doneCount) * 100).toFixed(1) : "0.0";
    const cotPct = doneCount > 0 ? ((cotCount / doneCount) * 100).toFixed(1) : "0.0";
    console.log(
      `[progress] ${doneCount}/${pendingJobs.length} (skip=${skippedCircuit}) | ` +
        `valid=${validPct}% cot=${cotPct}% err=${errorCount} | ` +
        `spent=$${sessionCostUsd.toFixed(3)} rem=${lastKnownRemaining !== null ? `$${lastKnownRemaining.toFixed(2)}` : "?"} | ` +
        `${rate.toFixed(1)} req/s ETA ${etaStr}`
    );
  }, 10_000);

  // Worker scheduler respecting global concurrency + per-model concurrency
  const deferred = [];
  await new Promise((resolve) => {
    function pump() {
      if (stopReason) {
        if (activeWorkers === 0) resolve();
        return;
      }
      while (activeWorkers < args.concurrency) {
        // Pick next eligible job from deferred or pendingJobs
        let picked = null;
        for (let i = 0; i < deferred.length; i++) {
          const j = deferred[i];
          const tk = `${j.target.id}|${j.target.profile}`;
          const st = getTargetState(tk);
          if (st.circuitOpen) {
            deferred.splice(i, 1);
            skippedCircuit++;
            i--;
            continue;
          }
          if (st.inFlight < args.perModel) {
            picked = deferred.splice(i, 1)[0];
            break;
          }
        }
        while (!picked && nextIdx < pendingJobs.length) {
          const j = pendingJobs[nextIdx++];
          const tk = `${j.target.id}|${j.target.profile}`;
          const st = getTargetState(tk);
          if (st.circuitOpen) {
            skippedCircuit++;
            continue;
          }
          if (st.inFlight < args.perModel) {
            picked = j;
          } else {
            deferred.push(j);
            if (deferred.length > args.concurrency * 4) break;
          }
        }
        if (!picked) {
          if (activeWorkers === 0 && nextIdx >= pendingJobs.length && deferred.length === 0) {
            resolve();
          }
          break;
        }
        const tk = `${picked.target.id}|${picked.target.profile}`;
        const st = getTargetState(tk);
        st.inFlight++;
        activeWorkers++;
        executeJob(picked)
          .catch((err) => {
            errorCount++;
            console.error(`[worker-err] ${picked.trialKey}:`, err?.message || err);
          })
          .finally(() => {
            st.inFlight--;
            activeWorkers--;
            pump();
          });
      }
    }
    pump();
  });

  clearInterval(heartbeat);
  await new Promise((r) => outStream.end(r));

  const endCredits = await fetchRemainingCredits(apiKey);
  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log("\n=== RUN SUMMARY ===");
  console.log(`Elapsed: ${elapsedSec}s | Done: ${doneCount} | Valid: ${validCount} (${((validCount / Math.max(1, doneCount)) * 100).toFixed(1)}%) | CoT: ${cotCount} (${((cotCount / Math.max(1, doneCount)) * 100).toFixed(1)}%) | Errors: ${errorCount} | Circuit-Skipped: ${skippedCircuit}`);
  console.log(`Session Cost (usage.cost): $${sessionCostUsd.toFixed(4)}`);
  if (startCredits && endCredits) {
    console.log(`OpenRouter Credits Delta: $${(endCredits.totalUsage - startCredits.totalUsage).toFixed(4)} | Remaining: $${endCredits.remaining.toFixed(4)}`);
  }
  if (stopReason) {
    console.warn(`STOPPED EARLY: ${stopReason}`);
  }

  // Per-model compact summary (especially useful for pilot & debugging)
  const summaryRows = Array.from(targetState.entries()).sort((a, b) => b[1].costUsd - a[1].costUsd);
  console.log("\nPer-target summary (top 20 by cost or all if <=20):");
  for (const [tk, st] of summaryRows.slice(0, summaryRows.length <= 25 ? summaryRows.length : 20)) {
    const avgOut = st.total > 0 ? Math.round(st.outTokensSum / st.total) : 0;
    console.log(
      `  ${tk.padEnd(46)} n=${String(st.total).padStart(3)} valid=${String(st.valid).padStart(3)} ` +
        `cot=${String(st.cot).padStart(3)} avgOut=${String(avgOut).padStart(4)} cost=$${st.costUsd.toFixed(4)}` +
        `${st.circuitOpen ? " [CIRCUIT_OPEN]" : ""}${st.fallbackReasoning ? ` [fb:${st.fallbackReasoning}]` : ""}`
    );
  }
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
