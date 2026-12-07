import {
  parseColorResponse,
  type ProbeFormat,
  type ProbeSample,
  type ThinkingSignatureCheckResult,
  type VerificationReport,
} from "../core/index.js";
import type { EndpointSampleSet } from "./types.js";

function inferFormatFromTaskId(taskId: string): ProbeFormat {
  if (taskId.startsWith("rgb_")) return "rgb_triplet";
  if (taskId.startsWith("word_")) return "single_word";
  return "hex";
}

function hexToRgbString(hex: string): string | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

function normalizeSamples(rawList: unknown[], defaultClaimedModel?: string): ProbeSample[] {
  const out: ProbeSample[] = [];
  const tupleRepCounters = new Map<string, number>();

  for (const item of rawList) {
    // Support legacy compact tuple exports: [task_id, hex_or_raw, latency_ms] or [task_id, lang, hex_or_raw, latency_ms]
    if (Array.isArray(item) && item.length >= 2 && typeof item[0] === "string") {
      const taskId = item[0].trim();
      if (!taskId) continue;
      let lang = "en";
      let rawVal = "";
      let latencyMs = 0;
      if (item.length >= 4 && typeof item[1] === "string" && typeof item[2] === "string") {
        lang = item[1].trim() || "en";
        rawVal = item[2].trim();
        latencyMs = typeof item[3] === "number" && Number.isFinite(item[3]) ? item[3] : 0;
      } else if (typeof item[1] === "string") {
        rawVal = item[1].trim();
        latencyMs = typeof item[2] === "number" && Number.isFinite(item[2]) ? item[2] : 0;
      } else {
        continue;
      }
      const format = inferFormatFromTaskId(taskId);
      const normalizedRaw =
        format === "rgb_triplet" && /^#?[0-9a-fA-F]{6}$/.test(rawVal)
          ? hexToRgbString(rawVal) ?? rawVal
          : rawVal;
      const cellKey = `${taskId}|${lang}`;
      const rep = (tupleRepCounters.get(cellKey) ?? 0) + 1;
      tupleRepCounters.set(cellKey, rep);
      const claimed = defaultClaimedModel || "unknown";
      const parsed = parseColorResponse(normalizedRaw, format, "");
      out.push({
        trial_key: `${claimed}|${taskId}|${lang}|r${rep}`,
        timestamp_utc: new Date().toISOString(),
        target_id: `compact:${claimed}`,
        protocol: "unknown",
        claimed_model: claimed,
        reported_model: null,
        provider: "unknown",
        task_id: taskId,
        condition: taskId.startsWith("imp_") ? "implicit_ui" : "semantic_anchor",
        format,
        lang,
        temperature: 1.0,
        temperature_sent: null,
        rep,
        parity: rep % 2 === 1 ? "odd" : "even",
        latency_ms: latencyMs,
        response_id: null,
        finish_reason: null,
        usage: {
          input_tokens: null,
          output_tokens: null,
          reasoning_tokens: null,
          cached_tokens: null,
          neurons: null,
        },
        raw_text: normalizedRaw,
        explicit_reasoning: "",
        parsed,
      });
      continue;
    }

    if (!item || typeof item !== "object") continue;
    const s = item as Partial<ProbeSample>;
    if (!s.task_id || !s.lang || !s.format) continue;
    const rawText = typeof s.raw_text === "string" ? s.raw_text : "";
    const explicitReasoning = typeof s.explicit_reasoning === "string" ? s.explicit_reasoning : "";
    const parsed =
      s.parsed && typeof s.parsed === "object" && typeof s.parsed.status === "string"
        ? s.parsed
        : parseColorResponse(rawText, s.format, explicitReasoning);
    const claimed = s.claimed_model ?? defaultClaimedModel ?? "unknown";
    out.push({
      trial_key:
        s.trial_key ??
        (typeof s.temperature === "number" && Math.abs(s.temperature - 1.0) > 1e-4
          ? `${claimed}|${s.task_id}|${s.lang}|T${s.temperature}|r${s.rep ?? 1}`
          : `${claimed}|${s.task_id}|${s.lang}|r${s.rep ?? 1}`),
      timestamp_utc: s.timestamp_utc ?? new Date().toISOString(),
      target_id: s.target_id ?? `${s.protocol ?? "unknown"}:${claimed}`,
      protocol: s.protocol ?? "unknown",
      claimed_model: claimed,
      reported_model: s.reported_model ?? claimed,
      provider: s.provider ?? "unknown",
      task_id: s.task_id,
      condition: s.condition ?? (s.task_id.startsWith("imp_") ? "implicit_ui" : "semantic_anchor"),
      format: s.format,
      lang: s.lang,
      temperature: typeof s.temperature === "number" ? s.temperature : 1.0,
      temperature_sent: s.temperature_sent ?? null,
      rep: typeof s.rep === "number" ? s.rep : 1,
      parity: s.parity ?? ((s.rep ?? 1) % 2 === 1 ? "odd" : "even"),
      latency_ms: typeof s.latency_ms === "number" ? s.latency_ms : 0,
      response_id: s.response_id ?? null,
      finish_reason: s.finish_reason ?? null,
      usage: s.usage ?? {
        input_tokens: null,
        output_tokens: null,
        reasoning_tokens: null,
        cached_tokens: null,
        neurons: null,
      },
      ...(s.anthropic_telemetry ? { anthropic_telemetry: s.anthropic_telemetry } : {}),
      raw_text: rawText,
      explicit_reasoning: explicitReasoning,
      parsed,
    });
  }
  return out;
}

/**
 * Detects legacy pre-v1.4 Easy Mode summary-only site-audit JSONs that contain
 * `outcomes[].standardReport` without raw per-call `samples[]`.
 */
export function detectLegacySummaryOnlyExport(
  rawData: unknown
): { outcomeCount: number; models: string[] } | null {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) return null;
  const root = rawData as Record<string, unknown>;
  if (!Array.isArray(root.outcomes) || root.outcomes.length === 0) return null;
  const models: string[] = [];
  let hasAnySamples = false;
  let hasSummaryReports = false;
  for (const rawOutcome of root.outcomes) {
    if (!rawOutcome || typeof rawOutcome !== "object") continue;
    const o = rawOutcome as Record<string, unknown>;
    const stdRes = o.standardResult as Record<string, unknown> | undefined;
    const stealthRes = o.stealthResult as Record<string, unknown> | undefined;
    if (
      (Array.isArray(stdRes?.samples) && stdRes.samples.length > 0) ||
      (Array.isArray(stealthRes?.samples) && stealthRes.samples.length > 0)
    ) {
      hasAnySamples = true;
    }
    if (o.standardReport || o.stealthReport) {
      hasSummaryReports = true;
    }
    if (typeof o.requestModelId === "string" && o.requestModelId) {
      models.push(o.requestModelId);
    }
  }
  if (!hasAnySamples && hasSummaryReports) {
    return { outcomeCount: root.outcomes.length, models };
  }
  return null;
}

/**
 * Adapt any ModelPrism WebUI export (`hueprint-site-audit-*.json`), Skill CLI `audit`/`check`/`compare`/`score`
 * output, or bare `ProbeSample[]` array into uniform `EndpointSampleSet[]` for offline forensics.
 */
export function extractEndpointSampleSets(rawData: unknown): EndpointSampleSet[] {
  if (!rawData) return [];

  // Case 1: Bare ProbeSample[] array -> group by claimed_model
  if (Array.isArray(rawData)) {
    const samples = normalizeSamples(rawData);
    const byModel = new Map<string, ProbeSample[]>();
    for (const s of samples) {
      const key = s.claimed_model || s.target_id || "unknown";
      if (!byModel.has(key)) byModel.set(key, []);
      byModel.get(key)!.push(s);
    }
    return Array.from(byModel.entries()).map(([label, list]) => ({
      label,
      claimedModel: label,
      samples: list,
      plannedCalls: list.length,
      failedCalls: 0,
    }));
  }

  if (typeof rawData !== "object") return [];
  const root = rawData as Record<string, unknown>;

  // Case 2: ModelPrism WebUI `hueprint-site-audit-*.json` (`outcomes[]`)
  if (Array.isArray(root.outcomes)) {
    const sets: EndpointSampleSet[] = [];
    for (const rawOutcome of root.outcomes) {
      if (!rawOutcome || typeof rawOutcome !== "object") continue;
      const o = rawOutcome as Record<string, unknown>;
      const stdRes = o.standardResult as Record<string, unknown> | undefined;
      const stealthRes = o.stealthResult as Record<string, unknown> | undefined;
      const stdSamples = Array.isArray(stdRes?.samples) ? normalizeSamples(stdRes.samples) : [];
      const stealthSamples = Array.isArray(stealthRes?.samples)
        ? normalizeSamples(stealthRes.samples)
        : [];
      const merged = [...stdSamples, ...stealthSamples];
      if (merged.length === 0) continue;
      const plan = o.plan as Record<string, unknown> | undefined;
      const reqId =
        (typeof o.requestModelId === "string" && o.requestModelId) ||
        merged[0]?.claimed_model ||
        "unknown";
      const claimed =
        (typeof plan?.claimedModelId === "string" && plan.claimedModelId) ||
        reqId;
      const stdRep = (o.standardReport ?? (stdRes?.report as VerificationReport | undefined) ?? null) as
        | VerificationReport
        | null;
      const stealthRep = (o.stealthReport ??
        (stealthRes?.report as VerificationReport | undefined) ??
        null) as VerificationReport | null;
      const jointRep = (o.jointReport ?? null) as VerificationReport | null;
      const existingReport = jointRep ?? stdRep ?? stealthRep;
      const plannedCalls =
        jointRep?.queryStats?.plannedCalls ??
        (stdRep || stealthRep
          ? (stdRep?.queryStats?.plannedCalls ?? stdSamples.length) +
            (stealthRep?.queryStats?.plannedCalls ?? stealthSamples.length)
          : merged.length);
      const failedCalls =
        jointRep?.queryStats?.failedCalls ??
        (stdRep?.queryStats?.failedCalls ?? 0) + (stealthRep?.queryStats?.failedCalls ?? 0);
      sets.push({
        label: reqId,
        claimedModel: claimed,
        samples: merged,
        plannedCalls,
        failedCalls,
        existingReport,
      });
    }
    if (sets.length > 0) return sets;
  }

  // Case 3: Skill CLI `audit` JSON (`endpoints[]`)
  if (Array.isArray(root.endpoints)) {
    const sets: EndpointSampleSet[] = [];
    for (const rawEp of root.endpoints) {
      if (!rawEp || typeof rawEp !== "object") continue;
      const e = rawEp as Record<string, unknown>;
      const samples = Array.isArray(e.samples) ? normalizeSamples(e.samples) : [];
      if (samples.length === 0) continue;
      const label =
        (typeof e.requestModelId === "string" && e.requestModelId) ||
        (typeof e.label === "string" && e.label) ||
        (typeof e.model === "string" && e.model) ||
        samples[0]?.claimed_model ||
        "unknown";
      const claimed =
        (typeof e.claimedModel === "string" && e.claimedModel) || label;
      sets.push({
        label,
        claimedModel: claimed,
        samples,
        plannedCalls: typeof e.plannedCalls === "number" ? e.plannedCalls : samples.length,
        failedCalls: typeof e.failedCalls === "number" ? e.failedCalls : 0,
        existingReport: (e.report ?? null) as VerificationReport | null,
      });
    }
    if (sets.length > 0) return sets;
  }

  // Case 4: Skill CLI `compare` / `score-compare` or WebUI Compare JSON (`samplesA` & `samplesB`)
  if (Array.isArray(root.samplesA) || Array.isArray(root.samplesB)) {
    const sets: EndpointSampleSet[] = [];
    const sA = Array.isArray(root.samplesA) ? normalizeSamples(root.samplesA) : [];
    const sB = Array.isArray(root.samplesB) ? normalizeSamples(root.samplesB) : [];
    const rawLabelA =
      (typeof root.labelA === "string" && root.labelA) ||
      sA[0]?.claimed_model ||
      "endpoint-A";
    const rawLabelB =
      (typeof root.labelB === "string" && root.labelB) ||
      sB[0]?.claimed_model ||
      "endpoint-B";
    const sameLabel = sA.length > 0 && sB.length > 0 && rawLabelA === rawLabelB;
    if (sA.length > 0) {
      sets.push({
        label: sameLabel ? `${rawLabelA} [A]` : rawLabelA,
        claimedModel: sA[0]?.claimed_model || rawLabelA,
        samples: sA,
      });
    }
    if (sB.length > 0) {
      sets.push({
        label: sameLabel ? `${rawLabelB} [B]` : rawLabelB,
        claimedModel: sB[0]?.claimed_model || rawLabelB,
        samples: sB,
      });
    }
    if (sets.length > 0) return sets;
  }

  // Case 5: Single `check` / `score` / WebUI report JSON (`samples[]` + optional `report` or legacy compact `claimed`)
  if (Array.isArray(root.samples)) {
    const rep = (root.report ?? null) as VerificationReport | null;
    const explicitBlind =
      root.claimedModel === null ||
      (root.sourceMode === "subagent_self_audit" &&
        (!root.claimedModel || root.claimedModel === "self"));
    const defaultClaimed = explicitBlind
      ? ""
      : (typeof root.claimedModel === "string" && root.claimedModel) ||
        (typeof root.claimed === "string" && root.claimed) ||
        (typeof root.model === "string" && root.model) ||
        rep?.claimedModelInput ||
        undefined;
    const samples = normalizeSamples(root.samples, defaultClaimed);
    if (samples.length > 0) {
      const sampleClaimed =
        samples[0]?.claimed_model &&
        samples[0].claimed_model !== "unknown" &&
        samples[0].claimed_model !== "self"
          ? samples[0].claimed_model
          : "";
      const claimed = explicitBlind ? "" : defaultClaimed ?? sampleClaimed;
      const label =
        (typeof root.model === "string" && root.model) ||
        (typeof root.claimedModel === "string" && root.claimedModel && root.claimedModel !== "self"
          ? root.claimedModel
          : "") ||
        (typeof root.claimed === "string" && root.claimed) ||
        sampleClaimed ||
        (root.sourceMode === "subagent_self_audit" ? "blind-self" : "unknown");
      return [
        {
          label,
          claimedModel: claimed,
          samples,
          plannedCalls:
            typeof root.plannedCalls === "number"
              ? root.plannedCalls
              : rep?.queryStats?.plannedCalls ?? samples.length,
          failedCalls:
            typeof root.failedCalls === "number"
              ? root.failedCalls
              : rep?.queryStats?.failedCalls ?? 0,
          existingReport: rep,
        },
      ];
    }
  }

  return [];
}

function isThinkingSigResult(val: unknown): val is ThinkingSignatureCheckResult {
  return Boolean(
    val &&
      typeof val === "object" &&
      typeof (val as { status?: unknown }).status === "string"
  );
}

/**
 * Extract archived 1-bit thinking signature check results from CLI `check`/`audit` JSON exports
 * so offline `forensics` preserves live signature findings and composite score adjustments.
 */
export function extractArchivedSigChecks(
  rawData: unknown,
  endpoints: readonly EndpointSampleSet[]
): Record<string, ThinkingSignatureCheckResult> {
  const out: Record<string, ThinkingSignatureCheckResult> = {};
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) return out;
  const root = rawData as Record<string, unknown>;

  if (root.sigChecks && typeof root.sigChecks === "object" && !Array.isArray(root.sigChecks)) {
    for (const [k, v] of Object.entries(root.sigChecks as Record<string, unknown>)) {
      if (isThinkingSigResult(v)) out[k] = v;
    }
  }

  if (Array.isArray(root.endpoints)) {
    for (const rawEp of root.endpoints) {
      if (!rawEp || typeof rawEp !== "object") continue;
      const e = rawEp as Record<string, unknown>;
      if (!isThinkingSigResult(e.sigCheck)) continue;
      const label =
        (typeof e.requestModelId === "string" && e.requestModelId) ||
        (typeof e.label === "string" && e.label) ||
        (typeof e.model === "string" && e.model) ||
        "";
      if (label && !(label in out)) out[label] = e.sigCheck;
    }
  }

  if (isThinkingSigResult(root.sigCheck) && endpoints.length === 1) {
    const label = endpoints[0].label;
    if (label && !(label in out)) out[label] = root.sigCheck;
  }

  return out;
}
