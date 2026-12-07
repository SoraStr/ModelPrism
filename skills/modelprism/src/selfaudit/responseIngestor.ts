import {
  parseColorResponse,
  validateAgentEnrollmentMeta,
  type AgentEnrollmentMeta,
  type ProbeCondition,
  type ProbeFormat,
  type ProbeLang,
  type ProbeSample,
} from "../core/index.js";
import type { SubagentEnrollmentPlan, SubagentSelfAuditPlan } from "./planGenerator.js";

export type ScoreSourceMode = "subagent_self_audit" | "external_samples";

export interface RawSubagentResponseEntry {
  trialKey?: string;
  trial_key?: string;
  rawText?: string;
  raw_text?: string;
  reasoningText?: string;
  explicit_reasoning?: string;
  latencyMs?: number;
  latency_ms?: number;
  model?: string;
  reported_model?: string;
  agent?: string;
  agentName?: string;
  subscription?: string;
  subscriptionTier?: string;
  agentVersion?: string;
  reasoningEffort?: string;
  agent_enrollment?: Partial<AgentEnrollmentMeta>;
  agentEnrollment?: Partial<AgentEnrollmentMeta>;
  error?: string;
  // Optional explicit fields when no plan file is supplied
  taskId?: string;
  task_id?: string;
  lang?: ProbeLang;
  format?: ProbeFormat;
  condition?: ProbeCondition;
  rep?: number;
  temperature?: number;
}

export interface SelfAuditCaveat {
  sourceMode: ScoreSourceMode;
  harness: string | null;
  summaryZh: string;
  summaryEn: string;
  guidanceZh: string[];
  guidanceEn: string[];
}

export interface IngestedSubagentResponses {
  samples: ProbeSample[];
  plannedCalls: number;
  failedCalls: number;
  missingTrialKeys: string[];
  sourceMode: ScoreSourceMode;
  caveat: SelfAuditCaveat | null;
}

function inferTaskMetaFromKey(
  trialKey: string,
  entry: RawSubagentResponseEntry
): {
  taskId: string;
  lang: ProbeLang;
  format: ProbeFormat;
  condition: ProbeCondition;
  temperature: number;
  rep: number;
} {
  // Current format: "<targetId>|<taskId>|<lang>|r<rep>"
  // Legacy format:  "<targetId>|<taskId>|<lang>|T<temp>|r<rep>"
  const parts = trialKey.split("|");
  const taskId = entry.taskId ?? entry.task_id ?? parts[1] ?? "hex_random";
  const rawLang = (entry.lang ?? parts[2] ?? "en") as ProbeLang;
  const lang: ProbeLang =
    rawLang === "en" || rawLang === "zh" || rawLang === "ru" || rawLang === "ar"
      ? rawLang
      : "en";
  const legacyTempMatch = parts[3] ? /^T([0-9.]+)$/i.exec(parts[3]) : null;
  const repToken = legacyTempMatch ? parts[4] : parts[3];
  const repMatch = repToken ? /^r(\d+)$/i.exec(repToken) : null;
  const temperature = entry.temperature ?? (legacyTempMatch ? Number(legacyTempMatch[1]) : 1.0);
  const rep = entry.rep ?? (repMatch ? Number(repMatch[1]) : 1);

  const format: ProbeFormat =
    entry.format ?? (taskId.startsWith("rgb_") ? "rgb_triplet" : "hex");
  const condition: ProbeCondition =
    entry.condition ??
    (taskId.startsWith("imp_")
      ? "implicit_ui"
      : taskId.includes("random")
        ? "random"
        : taskId.includes("favorite")
          ? "favorite"
          : "semantic_anchor");

  return { taskId, lang, format, condition, temperature, rep };
}

export function buildSelfAuditCaveat(
  sourceMode: ScoreSourceMode,
  harness?: string | null
): SelfAuditCaveat | null {
  if (sourceMode !== "subagent_self_audit") return null;
  const harnessLabel = harness?.trim() || null;
  const harnessSuffixZh = harnessLabel ? `（宿主机：${harnessLabel}）` : "";
  const harnessSuffixEn = harnessLabel ? ` (host harness: ${harnessLabel})` : "";

  return {
    sourceMode,
    harness: harnessLabel,
    summaryZh: `本次结果通过宿主机独立子代理采样得出${harnessSuffixZh}。请注意方法学边界：参考库与冻结阈值均在干净裸 API 协议下校准，而子代理会继承宿主机内置系统提示词、工具声明与内置思考/采样策略（HuePrint 论文要求录入与审计走同一系统包装），因此仅基于宿主包装下的未归因偏离不能证明模型被替换。`,
    summaryEn: `These results were collected via fresh isolated subagents inside the host harness${harnessSuffixEn}. Methodological boundary: reference baselines and frozen thresholds are calibrated under clean raw API calls, whereas subagents inherit the host's built-in system prompt, tool declarations, and reasoning/sampling defaults (the HuePrint protocol requires enrollment and auditing under the same system wrapper); therefore an unattributed mismatch under a wrapped harness does NOT by itself prove model substitution.`,
    guidanceZh: [
      "子代理自检的综合匹配度仅基于色彩分布融合、置换检验、散度与 ABG 归因门限计算，已自动排除思考签名、response_id、Token 与提示词注入等渠道遥测项（宿主机子代理无法读取底层接口遥测）。",
      "协议边界提醒：把裸 API 协议校准的冻结阈值直接套到带长系统提示词的 IDE/Agent 宿主答卷上，可能产生显著误拒；只有同一宿主包装下的同端对比（`score-compare`）或直接裸 API 核验（`check`）才严格满足同包装前提。",
      "若高分吻合标称模型：属于强正面证据，说明即使叠加宿主系统提示词，指纹仍稳定匹配。",
      "若高分归因到另一完全不同家族/档位的模型（通过 ABG 归因门限）：属于强换芯或降级信号，务必用裸 API 直连 `check` / `sig-check` 复核后再下结论。",
      "若呈偏离且全库未归因：不要定罪换芯，优先考虑宿主系统提示词、默认采样策略或内置思考档位引起的包装偏移，可加测 `stealth` 模式或用同宿主 `score-compare` 对照不同模型档位。",
    ],
    guidanceEn: [
      "Subagent self-audit composite match scores are computed purely from color distribution fusion, permutation confidence, excess dispersion, and ABG-Core gating—channel telemetry (signatures, response IDs, tokens, prompt injection) is excluded because host subagents cannot read raw API telemetry.",
      "Protocol boundary: applying raw-API-calibrated frozen thresholds to replies generated under a heavy IDE/agent system prompt violates same-wrapper enrollment and can produce false rejections; only same-harness `score-compare` or direct raw API `check` strictly satisfies same-wrapper parity.",
      "Strong match to the claimed model is strong positive evidence despite host system prompt overhead.",
      "High-confidence attribution (passing the ABG gate) to a different family/tier is a strong substitution signal; always confirm with direct raw-API `check` / `sig-check` before concluding.",
      "Unattributed mismatch under a wrapped host must NOT be treated as proven substitution—it frequently reflects host system prompts, tool definitions, sampling, or reasoning defaults. Cross-check with `stealth` mode or same-harness `score-compare`.",
    ],
  };
}

export function ingestSubagentResponses(options: {
  rawInput: unknown;
  plan?: SubagentSelfAuditPlan | SubagentEnrollmentPlan | null;
  claimedModel?: string | null;
  sourceMode?: ScoreSourceMode;
  harness?: string | null;
  /** Mandatory provenance metadata when ingesting subagent baseline enrollment samples. */
  agentEnrollment?: Partial<AgentEnrollmentMeta> | null;
  /** When true, require valid `(baseModelId, agentName, subscriptionTier)` on every ingested sample. */
  requireAgentEnrollment?: boolean;
}): IngestedSubagentResponses {
  const sourceMode: ScoreSourceMode = options.sourceMode ?? "subagent_self_audit";
  const planMeta =
    options.plan && "agentEnrollment" in options.plan ? options.plan.agentEnrollment : undefined;
  const clusterEnrollment: AgentEnrollmentMeta | undefined =
    options.agentEnrollment || planMeta || options.requireAgentEnrollment
      ? validateAgentEnrollmentMeta({
          ...planMeta,
          ...(options.agentEnrollment ?? {}),
        })
      : undefined;

  // Accept bare array, `{ responses: [...] }`, or `{ samples: [...] }`
  let entries: RawSubagentResponseEntry[] = [];
  if (Array.isArray(options.rawInput)) {
    entries = options.rawInput as RawSubagentResponseEntry[];
  } else if (options.rawInput && typeof options.rawInput === "object") {
    const obj = options.rawInput as Record<string, unknown>;
    if (Array.isArray(obj.responses)) {
      entries = obj.responses as RawSubagentResponseEntry[];
    } else if (Array.isArray(obj.samples)) {
      // Already ProbeSample[] — check if already parsed
      const rawSamples = obj.samples as Array<Record<string, unknown>>;
      if (rawSamples.length > 0 && rawSamples[0]?.parsed && typeof rawSamples[0].parsed === "object") {
        const samples = (rawSamples as unknown as ProbeSample[]).map((s) =>
          clusterEnrollment ? { ...s, agent_enrollment: clusterEnrollment } : s
        );
        const plannedCalls = Math.max(
          options.plan?.totalCalls ?? 0,
          typeof obj.plannedCalls === "number" ? obj.plannedCalls : samples.length
        );
        const failedCalls = Math.max(
          typeof obj.failedCalls === "number" ? obj.failedCalls : 0,
          plannedCalls - samples.length
        );
        return {
          samples,
          plannedCalls,
          failedCalls,
          missingTrialKeys: [],
          sourceMode,
          caveat: buildSelfAuditCaveat(sourceMode, options.harness),
        };
      }
      entries = rawSamples as unknown as RawSubagentResponseEntry[];
    }
  }

  const planByKey = new Map<string, SubagentSelfAuditPlan["jobs"][number]>();
  if (options.plan) {
    for (const j of options.plan.jobs) {
      planByKey.set(j.trialKey, j);
    }
  }

  const claimed = options.claimedModel?.trim() || options.plan?.claimedModel?.trim() || "";
  const targetSlug = claimed || "self";
  const samples: ProbeSample[] = [];
  const seenKeys = new Set<string>();
  let explicitErrorCount = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || typeof e !== "object") continue;
    const trialKey = (e.trialKey ?? e.trial_key ?? `subagent:${targetSlug}|unknown|en|r${i + 1}`).trim();
    if (e.error) {
      explicitErrorCount++;
      seenKeys.add(trialKey);
      continue;
    }

    const rawText = String(e.rawText ?? e.raw_text ?? "");
    const reasoningText = String(e.reasoningText ?? e.explicit_reasoning ?? "");
    const planJob = planByKey.get(trialKey);
    const meta = planJob
      ? {
          taskId: planJob.taskId,
          lang: planJob.lang,
          format: planJob.format,
          condition: planJob.condition,
          temperature:
            typeof (planJob as { temperature?: number }).temperature === "number"
              ? (planJob as { temperature?: number }).temperature!
              : 1.0,
          rep: planJob.rep,
        }
      : inferTaskMetaFromKey(trialKey, e);

    const entryEnrollmentRaw = e.agent_enrollment ?? e.agentEnrollment;
    const entryModel = (entryEnrollmentRaw?.baseModelId ?? e.model ?? "").trim();
    const entryAgent = (entryEnrollmentRaw?.agentName ?? e.agentName ?? e.agent ?? "").trim();
    const entrySub = (
      entryEnrollmentRaw?.subscriptionTier ??
      e.subscriptionTier ??
      e.subscription ??
      ""
    ).trim();

    let sampleAgentEnrollment: AgentEnrollmentMeta | undefined = clusterEnrollment;
    if (clusterEnrollment) {
      // Prevent silently mixing samples from different models, agents, or subscriptions in one cluster.
      if (entryModel && entryModel.toLowerCase() !== clusterEnrollment.baseModelId.toLowerCase()) {
        throw new Error(
          `Sample "${trialKey}" carries model "${entryModel}" which conflicts with cluster model "${clusterEnrollment.baseModelId}".`
        );
      }
      if (entryAgent && entryAgent.toLowerCase() !== clusterEnrollment.agentName.toLowerCase()) {
        throw new Error(
          `Sample "${trialKey}" carries agent "${entryAgent}" which conflicts with cluster agent "${clusterEnrollment.agentName}".`
        );
      }
      if (entrySub && entrySub.toLowerCase() !== clusterEnrollment.subscriptionTier.toLowerCase()) {
        throw new Error(
          `Sample "${trialKey}" carries subscription "${entrySub}" which conflicts with cluster subscription "${clusterEnrollment.subscriptionTier}".`
        );
      }
      const mergedVersion = (
        entryEnrollmentRaw?.agentVersion ??
        e.agentVersion ??
        clusterEnrollment.agentVersion ??
        ""
      ).trim();
      const mergedEffort = (
        entryEnrollmentRaw?.reasoningEffort ??
        e.reasoningEffort ??
        clusterEnrollment.reasoningEffort ??
        ""
      ).trim();
      sampleAgentEnrollment = {
        ...clusterEnrollment,
        ...(mergedVersion ? { agentVersion: mergedVersion } : {}),
        ...(mergedEffort ? { reasoningEffort: mergedEffort } : {}),
      };
    } else if (entryEnrollmentRaw || (entryAgent && entrySub)) {
      sampleAgentEnrollment = validateAgentEnrollmentMeta({
        baseModelId: entryModel || claimed,
        agentName: entryAgent,
        subscriptionTier: entrySub,
        agentVersion: entryEnrollmentRaw?.agentVersion ?? e.agentVersion,
        reasoningEffort: entryEnrollmentRaw?.reasoningEffort ?? e.reasoningEffort,
        enrolledAt: entryEnrollmentRaw?.enrolledAt,
      });
    }

    const parsed = parseColorResponse(rawText, meta.format, reasoningText);
    const reportedModel = (e.model ?? e.reported_model ?? claimed).trim() || null;
    const latencyMs =
      typeof e.latencyMs === "number"
        ? e.latencyMs
        : typeof e.latency_ms === "number"
          ? e.latency_ms
          : 0;

    samples.push({
      trial_key: trialKey,
      timestamp_utc: new Date().toISOString(),
      target_id: `subagent:${targetSlug}`,
      protocol: sourceMode === "subagent_self_audit" ? "subagent-self" : "external",
      claimed_model: claimed,
      reported_model: reportedModel,
      provider:
        sampleAgentEnrollment?.agentName || options.harness?.trim() || "subagent",
      task_id: meta.taskId,
      condition: meta.condition,
      format: meta.format,
      lang: meta.lang,
      temperature: meta.temperature,
      temperature_sent: null,
      rep: meta.rep,
      parity: meta.rep % 2 === 1 ? "odd" : "even",
      latency_ms: latencyMs,
      response_id: null,
      finish_reason: "stop",
      usage: {
        input_tokens: null,
        output_tokens: null,
        reasoning_tokens: reasoningText.trim().length > 0 ? Math.ceil(reasoningText.length / 4) : 0,
        cached_tokens: 0,
        neurons: null,
      },
      raw_text: rawText,
      explicit_reasoning: reasoningText,
      ...(sampleAgentEnrollment ? { agent_enrollment: sampleAgentEnrollment } : {}),
      parsed,
    });
    seenKeys.add(trialKey);
  }

  const missingTrialKeys: string[] = [];
  if (options.plan) {
    for (const j of options.plan.jobs) {
      if (!seenKeys.has(j.trialKey)) {
        missingTrialKeys.push(j.trialKey);
      }
    }
  }

  const plannedCalls = options.plan
    ? Math.max(options.plan.totalCalls, samples.length + explicitErrorCount)
    : samples.length + explicitErrorCount;
  const failedCalls = Math.max(explicitErrorCount, plannedCalls - samples.length);

  return {
    samples,
    plannedCalls,
    failedCalls,
    missingTrialKeys,
    sourceMode,
    caveat: buildSelfAuditCaveat(sourceMode, options.harness),
  };
}
