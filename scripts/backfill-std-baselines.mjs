#!/usr/bin/env node
/**
 * Identify and backfill thin (median n <= 3/cell in en/zh) Standard (`cells`) baselines
 * in `public/data/reference-library.json` up to target reps/cell (default 6) via OpenRouter.
 *
 * Usage:
 *   node scripts/backfill-std-baselines.mjs --dry-run [--flagships-only]
 *   OPENROUTER_API_KEY=... node scripts/backfill-std-baselines.mjs --out /tmp/std_backfill.jsonl [--flagships-only] [--target-reps 6]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseColorResponse } from "../src/core/parser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const LIB_PATH = path.join(ROOT, "public", "data", "reference-library.json");
const PROMPTS_PATH = path.join(ROOT, "public", "data", "prompts.json");

const FLAGSHIP_RE = /^(?:anthropic|openai|google|deepseek|qwen|x-ai)\//;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

function cellN(cell) {
  if (!cell) return 0;
  if (typeof cell.nValid === "number") return cell.nValid;
  if (typeof cell.n_valid === "number") return cell.n_valid;
  if (Array.isArray(cell.rgb)) return cell.rgb.length;
  return 0;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dryRun = Boolean(args["dry-run"]);
  const flagshipsOnly = Boolean(args["flagships-only"]);
  const targetReps = Math.max(4, Math.min(12, Number(args["target-reps"] ?? 6) || 6));

  const lib = JSON.parse(fs.readFileSync(LIB_PATH, "utf8"));
  const prompts = JSON.parse(fs.readFileSync(PROMPTS_PATH, "utf8"));
  const stdTaskIds = Object.keys(prompts.standard.tasks);
  const langs = ["en", "zh"];

  const thinModels = [];
  let totalCalls = 0;

  for (const m of lib.models) {
    if (flagshipsOnly && !FLAGSHIP_RE.test(m.id)) continue;
    const counts = [];
    const deficits = [];
    for (const taskId of stdTaskIds) {
      for (const lang of langs) {
        const ck = `${taskId}|${lang}`;
        const cur = cellN(m.cells?.[ck]);
        counts.push(cur);
        if (cur < targetReps) {
          deficits.push({ taskId, lang, cur, need: targetReps - cur });
        }
      }
    }
    const medN = median(counts);
    if (medN <= 3 && deficits.length > 0) {
      const calls = deficits.reduce((acc, d) => acc + d.need, 0);
      totalCalls += calls;
      thinModels.push({ id: m.id, medN, calls, deficits });
    }
  }

  console.log(
    `Found ${thinModels.length} thin std models (median n <= 3, target=${targetReps}/cell, flagshipsOnly=${flagshipsOnly}) -> ${totalCalls} total API calls.`
  );
  for (const tm of thinModels) {
    console.log(`  - ${tm.id.padEnd(42)} medN=${tm.medN}  +${tm.calls} calls`);
  }

  if (dryRun) return;

  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const outPath = typeof args.out === "string" ? args.out : "";
  if (!apiKey || !outPath) {
    console.error("\nPass --dry-run to preview, or set OPENROUTER_API_KEY and --out <file.jsonl> to execute.");
    process.exit(1);
  }

  const jobs = [];
  for (const tm of thinModels) {
    for (const d of tm.deficits) {
      const task = prompts.standard.tasks[d.taskId];
      const sys = prompts.standard.systemPrompts[task.format][d.lang];
      const usr = task.prompts[d.lang];
      for (let k = 0; k < d.need; k++) {
        jobs.push({
          modelId: tm.id,
          taskId: d.taskId,
          format: task.format,
          condition: task.condition,
          lang: d.lang,
          rep: d.cur + k + 1,
          sys,
          usr,
        });
      }
    }
  }

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const stream = fs.createWriteStream(outPath, { flags: "a" });
  let idx = 0;
  let ok = 0;
  let fail = 0;
  const concurrency = Math.max(1, Math.min(16, Number(args.concurrency ?? 8) || 8));

  const worker = async () => {
    while (true) {
      const i = idx++;
      if (i >= jobs.length) return;
      const job = jobs[i];
      try {
        const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://modelprism.ink",
            "X-Title": "ModelPrism Std Backfill",
          },
          body: JSON.stringify({
            model: job.modelId,
            temperature: 1.0,
            max_tokens: 64,
            reasoning: { enabled: false },
            messages: [
              { role: "system", content: job.sys },
              { role: "user", content: job.usr },
            ],
          }),
          signal: AbortSignal.timeout(45000),
        });
        const rawBody = await resp.text();
        let j = null;
        try {
          j = JSON.parse(rawBody);
        } catch {}
        const msg = j?.choices?.[0]?.message;
        const text =
          typeof msg?.content === "string"
            ? msg.content
            : Array.isArray(msg?.content)
              ? msg.content
                  .map((p) => (typeof p === "string" ? p : typeof p?.text === "string" ? p.text : ""))
                  .join("")
              : "";
        const explicitReasoning =
          typeof msg?.reasoning_content === "string"
            ? msg.reasoning_content
            : typeof msg?.reasoning === "string"
              ? msg.reasoning
              : "";
        const parsed = resp.ok
          ? parseColorResponse(text, job.format, explicitReasoning)
          : { status: "invalid", rgb: null };
        stream.write(
          JSON.stringify({
            trial_key: `${job.modelId}|cot_off|${job.taskId}|${job.lang}|r${job.rep}`,
            timestamp_utc: new Date().toISOString(),
            target_id: job.modelId,
            claimed_model: job.modelId,
            model: job.modelId,
            profile: "cot_off",
            source_tag: "OR_BACKFILL",
            task_id: job.taskId,
            format: job.format,
            condition: job.condition,
            lang: job.lang,
            rep: job.rep,
            status: resp.status,
            raw_text: text,
            explicit_reasoning: explicitReasoning,
            parsed,
            usage: j?.usage ?? null,
            error: resp.ok ? null : `HTTP_${resp.status}: ${rawBody.slice(0, 200)}`,
          }) + "\n"
        );
        if (resp.ok && parsed.status === "valid") ok++;
        else fail++;
      } catch {
        fail++;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  await new Promise((resolve, reject) => {
    stream.once("error", reject);
    stream.end(resolve);
  });
  console.log(`\nBackfill finished: ok=${ok}, fail=${fail}, output=${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
