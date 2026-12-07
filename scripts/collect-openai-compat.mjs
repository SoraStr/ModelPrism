#!/usr/bin/env node
/**
 * Generic resumable async OpenAI-Chat-compatible baseline collector for ModelPrism.
 *
 * Supports any OpenAI-compatible `/chat/completions` endpoint (Alibaba Bailian / DashScope,
 * OpenRouter, SiliconFlow, Volcano Ark, vLLM / SGLang, etc.) and emits JSONL samples tagged
 * with configurable source tags (e.g. `BAILIAN_202612`, `BAILIAN_202612_COT_LOW`) compatible
 * with `scripts/merge-cot-library.mjs`.
 *
 * Usage:
 *   OPENAI_API_KEY=... node scripts/collect-openai-compat.mjs \
 *     --base-url https://<endpoint>/compatible-mode/v1 \
 *     --manifest path/to/manifest.json \
 *     --out path/to/samples.jsonl \
 *     --source-tag BAILIAN_202612 \
 *     --concurrency 18 \
 *     --per-model 4
 *
 * Pilot mode:
 *   ... --pilot 3   (runs 3 representative calls per target entry)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseColorResponse } from "../src/core/parser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_PATH = path.resolve(__dirname, "../public/data/prompts.json");

function parseArgs(argv) {
  const args = {
    baseUrl: process.env.OPENAI_BASE_URL || process.env.MODELPRISM_BASE_URL || "",
    apiKeyEnv: "",
    manifest: "",
    out: "",
    sourceTag: "",
    sourceTagCot: "",
    waves: null,
    models: null,
    profiles: null,
    pilot: 0,
    concurrency: 18,
    perModel: 4,
    maxTokensPerTarget: 950_000,
    timeoutMs: 90_000,
    extraHeaders: {},
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--base-url") { args.baseUrl = v; i++; }
    else if (k === "--api-key-env") { args.apiKeyEnv = v; i++; }
    else if (k === "--manifest") { args.manifest = v; i++; }
    else if (k === "--out") { args.out = v; i++; }
    else if (k === "--source-tag") { args.sourceTag = v; i++; }
    else if (k === "--source-tag-cot") { args.sourceTagCot = v; i++; }
    else if (k === "--waves") { args.waves = new Set(v.split(",").map((s) => s.trim()).filter(Boolean)); i++; }
    else if (k === "--models") { args.models = new Set(v.split(",").map((s) => s.trim()).filter(Boolean)); i++; }
    else if (k === "--profiles") { args.profiles = new Set(v.split(",").map((s) => s.trim()).filter(Boolean)); i++; }
    else if (k === "--pilot") { args.pilot = Number(v); i++; }
    else if (k === "--concurrency") { args.concurrency = Number(v); i++; }
    else if (k === "--per-model") { args.perModel = Number(v); i++; }
    else if (k === "--max-tokens-per-target") { args.maxTokensPerTarget = Number(v); i++; }
    else if (k === "--timeout-ms") { args.timeoutMs = Number(v); i++; }
    else if (k === "--header") {
      const idx = String(v || "").indexOf(":");
      if (idx > 0) {
        args.extraHeaders[v.slice(0, idx).trim()] = v.slice(idx + 1).trim();
      }
      i++;
    } else {
      throw new Error(`Unknown argument: ${k}`);
    }
  }
  if (!args.manifest || !args.out) {
    throw new Error("Required arguments: --manifest <path> --out <path> [--base-url <url>]");
  }
  args.concurrency = Math.max(1, Math.floor(Number.isFinite(args.concurrency) ? args.concurrency : 18));
  args.perModel = Math.max(1, Math.floor(Number.isFinite(args.perModel) ? args.perModel : 4));
  args.timeoutMs = Math.max(1000, Math.floor(Number.isFinite(args.timeoutMs) ? args.timeoutMs : 90_000));
  return args;
}

function resolveChatCompletionsUrl(baseUrl) {
  const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("Missing --base-url (or OPENAI_BASE_URL / MODELPRISM_BASE_URL / manifest.baseUrl).");
  }
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function resolveApiKey(apiKeyEnv) {
  if (apiKeyEnv) {
    const val = (process.env[apiKeyEnv] || "").trim();
    if (!val) throw new Error(`Missing environment variable specified by --api-key-env: ${apiKeyEnv}`);
    return val;
  }
  for (const name of ["MODELPRISM_API_KEY", "OPENAI_API_KEY", "DASHSCOPE_API_KEY", "OPENROUTER_API_KEY"]) {
    const val = (process.env[name] || "").trim();
    if (val) return val;
  }
  throw new Error(
    "Missing API key environment variable (set MODELPRISM_API_KEY, OPENAI_API_KEY, DASHSCOPE_API_KEY, or pass --api-key-env <VAR>)."
  );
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

function resolveSourceTagForTarget(target, manifest, args) {
  const baseTag = target.sourceTag || args.sourceTag || manifest.sourceTag || "OPENAI_COMPAT";
  const cotTag = target.sourceTagCot || args.sourceTagCot || manifest.sourceTagCot || `${baseTag}_COT_LOW`;
  return target.profile === "cot_low" ? cotTag : baseTag;
}

function buildJobsForTarget(target, prompts, pilotCount) {
  const jobs = [];
  const stdSuite = prompts.standard;
  const impSuite = prompts.implicit_css;
  const stdTaskIds = Object.keys(stdSuite.tasks);
  const impTaskIds = Object.keys(impSuite.tasks);
  const profile = target.profile || "cot_off";

  if (pilotCount > 0) {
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
      jobs.push({
        trialKey: `${target.id}|${profile}|${ps.taskId}|${ps.lang}|r${ps.rep}`,
        target,
        profile,
        suite: ps.suite,
        taskId: ps.taskId,
        condition: task.condition,
        format: task.format,
        lang: ps.lang,
        rep: ps.rep,
        systemPrompt: suiteObj.systemPrompts[task.format][ps.lang],
        userPrompt: task.prompts[ps.lang],
      });
    }
    return jobs;
  }

  const sched = target.schedule || { stdEnZhReps: 6, stdRuArReps: 3, impEnZhReps: 6 };
  const stdEnZhStart = sched.stdEnZhRepStart || 1;
  const stdRuArStart = sched.stdRuArRepStart || 1;
  const impEnZhStart = sched.impEnZhRepStart || 1;

  for (const lang of ["en", "zh", "ru", "ar"]) {
    const isEnZh = lang === "en" || lang === "zh";
    const reps = isEnZh ? sched.stdEnZhReps : sched.stdRuArReps;
    const repStart = isEnZh ? stdEnZhStart : stdRuArStart;
    if (!reps || reps <= 0) continue;
    for (let k = 0; k < reps; k++) {
      const rep = repStart + k;
      for (const taskId of stdTaskIds) {
        const task = stdSuite.tasks[taskId];
        jobs.push({
          trialKey: `${target.id}|${profile}|${taskId}|${lang}|r${rep}`,
          target,
          profile,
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

  if (sched.impEnZhReps > 0) {
    for (const lang of ["en", "zh"]) {
      for (let k = 0; k < sched.impEnZhReps; k++) {
        const rep = impEnZhStart + k;
        for (const taskId of impTaskIds) {
          const task = impSuite.tasks[taskId];
          jobs.push({
            trialKey: `${target.id}|${profile}|${taskId}|${lang}|r${rep}`,
            target,
            profile,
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
  const prevTokensByModel = new Map();
  let prevLines = 0;
  if (!fs.existsSync(outPath)) return { completed, prevTokensByModel, prevLines };
  const raw = fs.readFileSync(outPath, "utf8");
  for (const line of raw.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const rec = JSON.parse(s);
      prevLines += 1;
      const mKey = rec.request_model || rec.or_model || rec.target_id;
      const inTok = typeof rec.usage?.input_tokens === "number" ? rec.usage.input_tokens : 0;
      const outTok = typeof rec.usage?.output_tokens === "number" ? rec.usage.output_tokens : 0;
      if (mKey) {
        prevTokensByModel.set(mKey, (prevTokensByModel.get(mKey) || 0) + inTok + outTok);
      }
      if (rec.trial_key && (rec.parsed?.status === "valid" || rec.terminal_skip)) {
        completed.add(rec.trial_key);
      }
    } catch {
      // ignore truncated trailing line
    }
  }
  return { completed, prevTokensByModel, prevLines };
}

function interleaveByTarget(jobs) {
  const queues = new Map();
  for (const j of jobs) {
    const k = `${j.target.id}|${j.profile}`;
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

function applyThinkingControl(body, target, st) {
  if (st.omitThinkingParams) return null;

  if (target.extraBody && typeof target.extraBody === "object" && !st.fallbackExtraBody) {
    Object.assign(body, target.extraBody);
    return target.extraBody;
  }

  const profile = target.profile || "cot_off";
  const mode = st.fallbackThinkingMode || target.thinkingControl || "auto";

  if (profile === "cot_off") {
    if (mode === "none" || mode === "omit") return null;
    if (mode === "openrouter_reasoning") {
      body.reasoning = { enabled: false };
      return { reasoning: body.reasoning };
    }
    if (mode === "thinking_disabled") {
      body.thinking = { type: "disabled" };
      return { thinking: body.thinking };
    }
    if (mode === "chat_template_kwargs") {
      body.chat_template_kwargs = { enable_thinking: false };
      return { chat_template_kwargs: body.chat_template_kwargs };
    }
    // Default DashScope / Bailian / Qwen / DeepSeek / Kimi OpenAI-compat toggle:
    body.enable_thinking = false;
    return { enable_thinking: false };
  }

  // cot_low profile
  if (mode === "none" || mode === "omit" || mode === "default_on") {
    return null;
  }
  if (mode === "enable_thinking_budget") {
    const budget = Number(target.thinkingBudget || 256);
    body.enable_thinking = true;
    body.thinking_budget = budget;
    if ((body.max_tokens || 0) <= budget) {
      body.max_tokens = budget + 128;
    }
    return { enable_thinking: true, thinking_budget: budget };
  }
  if (mode === "enable_thinking_true") {
    body.enable_thinking = true;
    return { enable_thinking: true };
  }
  if (mode === "openrouter_reasoning") {
    body.reasoning = target.reasoningBody ? { ...target.reasoningBody } : { effort: "low" };
    return { reasoning: body.reasoning };
  }
  if (mode === "reasoning_effort_low") {
    body.reasoning_effort = "low";
    return { reasoning_effort: "low" };
  }
  // auto for cot_low: omit vendor-specific fields if model thinks by default, unless extraBody/thinkingBudget was given
  if (target.thinkingBudget) {
    const budget = Number(target.thinkingBudget);
    body.enable_thinking = true;
    body.thinking_budget = budget;
    if ((body.max_tokens || 0) <= budget) {
      body.max_tokens = budget + 128;
    }
    return { enable_thinking: true, thinking_budget: budget };
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  const apiKey = resolveApiKey(args.apiKeyEnv);
  const prompts = JSON.parse(fs.readFileSync(PROMPTS_PATH, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(args.manifest, "utf8"));

  const chatUrl = resolveChatCompletionsUrl(args.baseUrl || manifest.baseUrl || "");
  const endpointHost = (() => {
    try { return new URL(chatUrl).host; } catch { return "openai-compat"; }
  })();

  let targets = manifest.targets || [];
  if (args.waves) {
    targets = targets.filter((t) => args.waves.has(t.wave));
  }
  if (args.models) {
    targets = targets.filter((t) => args.models.has(t.id) || args.models.has(t.requestModel || t.orModel));
  }
  if (args.profiles) {
    targets = targets.filter((t) => args.profiles.has(t.profile || "cot_off"));
  }
  if (targets.length === 0) {
    console.log("No targets matched filters.");
    return;
  }

  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  const { completed, prevTokensByModel } = loadExistingCompletedKeys(args.out);

  const allJobsRaw = [];
  for (const t of targets) {
    for (const j of buildJobsForTarget(t, prompts, args.pilot)) {
      if (!completed.has(j.trialKey)) {
        allJobsRaw.push(j);
      }
    }
  }

  const pendingJobs = interleaveByTarget(allJobsRaw);
  console.log(
    `[init] endpoint=${endpointHost} targets=${targets.length} pending=${pendingJobs.length} ` +
      `skipped_valid=${completed.size} max_tokens_per_model=${args.maxTokensPerTarget}`
  );
  if (pendingJobs.length === 0) {
    console.log("[done] Nothing left to collect.");
    return;
  }

  const outStream = fs.createWriteStream(args.out, { flags: "a" });

  let doneCount = 0;
  let validCount = 0;
  let cotCount = 0;
  let errorCount = 0;
  let skippedCircuit = 0;
  let totalInTokens = 0;
  let totalOutTokens = 0;
  const startTime = Date.now();

  const modelTokenSpend = new Map(prevTokensByModel);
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
        omitThinkingParams: false,
        fallbackExtraBody: false,
        fallbackThinkingMode: null,
        bumpedMaxTokens: false,
        valid: 0,
        total: 0,
        cot: 0,
        inTokensSum: 0,
        outTokensSum: 0,
      };
      targetState.set(tk, st);
    }
    return st;
  };

  let nextIdx = 0;
  let activeWorkers = 0;

  async function executeJob(job) {
    const t = job.target;
    const reqModel = t.requestModel || t.orModel || t.id;
    const tk = `${t.id}|${job.profile}`;
    const st = getTargetState(tk);
    const sourceTag = resolveSourceTagForTarget(t, manifest, args);

    if (st.circuitOpen) {
      skippedCircuit++;
      return;
    }

    const spentForModel = modelTokenSpend.get(reqModel) || 0;
    const modelCap = t.maxTotalTokens || args.maxTokensPerTarget;
    if (modelCap > 0 && spentForModel >= modelCap) {
      st.circuitOpen = true;
      skippedCircuit++;
      console.warn(`[token-cap] ${reqModel}: reached ${spentForModel} >= ${modelCap} tokens; skipping remaining jobs.`);
      return;
    }

    const defaultStdMax = job.profile === "cot_off" ? 96 : 512;
    const defaultImpMax = job.profile === "cot_off" ? 128 : 640;
    const baseMax = job.suite === "implicit_css" ? (t.maxTokensImp || defaultImpMax) : (t.maxTokensStd || defaultStdMax);
    let maxTokens = st.bumpedMaxTokens ? Math.min(3072, Math.max(1024, baseMax * 2)) : baseMax;
    let didTruncRetry = false;
    let paramFallbacks = 0;

    const maxAttempts = 4;
    let lastError = null;
    let finalRecord = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const body = {
        model: reqModel,
        messages: [
          { role: "system", content: job.systemPrompt },
          { role: "user", content: job.userPrompt },
        ],
        max_tokens: maxTokens,
      };

      if (!st.omitTemperature) {
        body.temperature = 1.0;
      }

      const sentFallbackExtraBody = st.fallbackExtraBody;
      const sentFallbackThinkingMode = st.fallbackThinkingMode;
      const sentOmitThinkingParams = st.omitThinkingParams;
      const thinkingSent = applyThinkingControl(body, t, st);

      const t0 = Date.now();
      let res;
      let rawBodyText = "";
      try {
        res = await fetch(chatUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            ...args.extraHeaders,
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
        const errSnippet = rawBodyText.slice(0, 320).replace(/\s+/g, " ");
        lastError = `HTTP_${res.status}: ${errSnippet}`;
        const lowErr = errSnippet.toLowerCase();

        if (
          res.status === 400 &&
          (lowErr.includes("not activated") || lowErr.includes("does not exist") || lowErr.includes("model_not_found"))
        ) {
          st.circuitOpen = true;
          console.error(`[circuit-open] ${tk}: model unavailable (${errSnippet.slice(0, 160)})`);
          finalRecord = {
            trial_key: job.trialKey,
            timestamp_utc: new Date().toISOString(),
            target_id: t.id,
            request_model: reqModel,
            profile: job.profile,
            source_tag: sourceTag,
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

        if (res.status === 400 && paramFallbacks < 3) {
          if (lowErr.includes("temperature") && !st.omitTemperature) {
            st.omitTemperature = true;
            paramFallbacks++;
            attempt--;
            console.warn(`[fallback-temp] ${tk}: omitting temperature after 400`);
            continue;
          }
          if (
            lowErr.includes("restricted to true") &&
            job.profile === "cot_off"
          ) {
            st.circuitOpen = true;
            console.error(
              `[circuit-open] ${tk}: endpoint forces mandatory thinking (enable_thinking restricted to True); skipping cot_off profile.`
            );
            break;
          }
          if (
            lowErr.includes("thinking") ||
            lowErr.includes("reasoning") ||
            lowErr.includes("budget") ||
            lowErr.includes("chat_template_kwargs")
          ) {
            paramFallbacks++;
            attempt--;
            // Guard against concurrent in-flight workers double-escalating thinking fallback
            const stateUnchanged =
              st.fallbackExtraBody === sentFallbackExtraBody &&
              st.fallbackThinkingMode === sentFallbackThinkingMode &&
              st.omitThinkingParams === sentOmitThinkingParams;
            if (stateUnchanged) {
              if (t.extraBody && !st.fallbackExtraBody) {
                st.fallbackExtraBody = true;
              } else if (job.profile === "cot_off" && !st.fallbackThinkingMode) {
                st.fallbackThinkingMode = "thinking_disabled";
              } else if (job.profile === "cot_low" && !st.fallbackThinkingMode) {
                st.fallbackThinkingMode = "enable_thinking_true";
              } else {
                st.omitThinkingParams = true;
              }
              console.warn(
                `[fallback-thinking] ${tk}: adjusted thinking params (mode=${st.fallbackThinkingMode || "omit"}) after 400 (${errSnippet.slice(0, 140)})`
              );
            }
            continue;
          }
        }

        if (res.status === 429 || res.status >= 500) {
          if (attempt < maxAttempts) {
            await sleep(1600 * Math.pow(2, attempt - 1) + Math.random() * 800);
            continue;
          }
          break;
        }

        st.consecHardErrors++;
        if (st.consecHardErrors >= 5) {
          st.circuitOpen = true;
          console.error(`[circuit-open] ${tk} after ${st.consecHardErrors} hard errors: ${errSnippet}`);
        }
        break;
      }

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
          : typeof usage.reasoning_tokens === "number"
            ? usage.reasoning_tokens
            : 0;
      const cachedTok =
        typeof usage.prompt_tokens_details?.cached_tokens === "number"
          ? usage.prompt_tokens_details.cached_tokens
          : 0;

      if (promptTok !== null || compTok !== null) {
        const delta = (promptTok || 0) + (compTok || 0);
        modelTokenSpend.set(reqModel, (modelTokenSpend.get(reqModel) || 0) + delta);
        totalInTokens += promptTok || 0;
        totalOutTokens += compTok || 0;
        st.inTokensSum += promptTok || 0;
        st.outTokensSum += compTok || 0;
      }

      const parsed = parseColorResponse(rawText, job.format, explicitReasoning);

      // Adaptive retry on truncation (reasoning exhausted max_tokens before emitting color)
      if (
        parsed.status !== "valid" &&
        !didTruncRetry &&
        (finishReason === "length" || parsed.status === "empty") &&
        maxTokens < 2560
      ) {
        didTruncRetry = true;
        attempt--;
        st.consecTruncations++;
        if (st.consecTruncations >= 3) {
          st.bumpedMaxTokens = true;
        }
        maxTokens = job.suite === "implicit_css" ? 2560 : 2048;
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
        request_model: reqModel,
        reported_model: data?.model ?? null,
        provider: manifest.provider || endpointHost,
        source_tag: sourceTag,
        profile: job.profile,
        thinking_sent: thinkingSent,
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
    } else {
      errorCount++;
      outStream.write(
        JSON.stringify({
          trial_key: job.trialKey,
          timestamp_utc: new Date().toISOString(),
          target_id: t.id,
          request_model: reqModel,
          profile: job.profile,
          source_tag: sourceTag,
          task_id: job.taskId,
          lang: job.lang,
          rep: job.rep,
          error: lastError || "UNKNOWN_FAILURE",
          parsed: { status: "invalid", rgb: null },
        }) + "\n"
      );
    }
  }

  const heartbeat = setInterval(() => {
    const elapsedSec = Math.max(1, (Date.now() - startTime) / 1000);
    const rate = doneCount / elapsedSec;
    const remJobs = Math.max(0, pendingJobs.length - doneCount - skippedCircuit);
    const etaSec = rate > 0 ? Math.round(remJobs / rate) : 0;
    const etaStr = `${Math.floor(etaSec / 60)}m${String(etaSec % 60).padStart(2, "0")}s`;
    const validPct = doneCount > 0 ? ((validCount / doneCount) * 100).toFixed(1) : "0.0";
    const cotPct = doneCount > 0 ? ((cotCount / doneCount) * 100).toFixed(1) : "0.0";
    console.log(
      `[progress] ${doneCount}/${pendingJobs.length} (skip=${skippedCircuit}) | ` +
        `valid=${validPct}% cot=${cotPct}% err=${errorCount} | ` +
        `tok=${((totalInTokens + totalOutTokens) / 1000).toFixed(1)}k | ` +
        `${rate.toFixed(1)} req/s ETA ${etaStr}`
    );
  }, 10_000);

  const deferred = [];
  await new Promise((resolve) => {
    function pump() {
      while (activeWorkers < args.concurrency) {
        let picked = null;
        for (let i = 0; i < deferred.length; i++) {
          const j = deferred[i];
          const tk = `${j.target.id}|${j.profile}`;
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
          const tk = `${j.target.id}|${j.profile}`;
          const st = getTargetState(tk);
          if (st.circuitOpen) {
            skippedCircuit++;
            continue;
          }
          if (st.inFlight < args.perModel) {
            picked = j;
          } else {
            deferred.push(j);
            if (deferred.length > args.concurrency * 6) break;
          }
        }
        if (!picked) {
          if (activeWorkers === 0 && nextIdx >= pendingJobs.length && deferred.length === 0) {
            resolve();
          }
          break;
        }
        const tk = `${picked.target.id}|${picked.profile}`;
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

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log("\n=== RUN SUMMARY ===");
  console.log(
    `Elapsed: ${elapsedSec}s | Done: ${doneCount} | Valid: ${validCount} (${((validCount / Math.max(1, doneCount)) * 100).toFixed(1)}%) | ` +
      `CoT: ${cotCount} (${((cotCount / Math.max(1, doneCount)) * 100).toFixed(1)}%) | Errors: ${errorCount} | Circuit-Skipped: ${skippedCircuit}`
  );
  console.log(
    `Session Tokens: in=${totalInTokens} out=${totalOutTokens} total=${totalInTokens + totalOutTokens}`
  );

  console.log("\nPer-target summary:");
  for (const [tk, st] of Array.from(targetState.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const avgOut = st.total > 0 ? Math.round(st.outTokensSum / st.total) : 0;
    const totTok = st.inTokensSum + st.outTokensSum;
    console.log(
      `  ${tk.padEnd(46)} n=${String(st.total).padStart(3)} valid=${String(st.valid).padStart(3)} ` +
        `cot=${String(st.cot).padStart(3)} avgOut=${String(avgOut).padStart(4)} tok=${String(totTok).padStart(7)}` +
        `${st.circuitOpen ? " [CIRCUIT_OPEN]" : ""}`
    );
  }
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
