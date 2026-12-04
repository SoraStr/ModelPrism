import type {
  AnomalyItem,
  Locale,
  ProbePreset,
  VerificationReport,
} from "../../core/types.js";
import type { AuditResultPayload, LibraryModelSummary } from "../types.js";
import { classifyDiscoveredModels } from "./modelDiscovery.js";
import type {
  EasyAuditPlan,
  EasyCompareOutcome,
  EasyComparePlan,
  EasyCompareSuspicion,
  EasyModelOutcome,
  EasyModelPlan,
  EasyModelStatus,
  EasyScenario,
  EasySingleSuspicion,
  NeutralAccessNote,
  SuspicionCheckItem,
  SuspicionCheckStatus,
  SuspicionEvaluation,
} from "./types.js";

export const MAX_EASY_BATCH_MODELS = 6;

export const COMMON_FALLBACK_MODELS: readonly string[] = [
  "gpt-6-luna",
  "gpt-6.2-astra",
  "claude-opus-5.5",
  "claude-sonnet-5.5",
  "gemini-4-carbon",
  "deepseek-v3.2",
  "gpt-4o",
  "claude-haiku-4.5",
];

export function estimatePresetCalls(preset: ProbePreset): number {
  switch (preset) {
    case "quick":
    case "stage2":
      return 30;
    case "stealth":
    case "stealth_stage2":
      return 32;
    case "standard":
    case "standard_stage2":
      return 60;
    case "deep":
    case "deep_stage2":
      return 120;
  }
}

export function buildEasyAuditPlan(params: {
  scenario: EasyScenario;
  suspicions: readonly EasySingleSuspicion[];
  selectedModels: readonly string[];
  libraryModels: readonly LibraryModelSummary[];
  upgradeToDeep?: boolean;
}): EasyAuditPlan {
  const uniqueModels: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.selectedModels) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    uniqueModels.push(clean);
    if (uniqueModels.length >= MAX_EASY_BATCH_MODELS) break;
  }

  const classified = classifyDiscoveredModels(uniqueModels, params.libraryModels);
  const byId = new Map(classified.map((c) => [c.id, c]));

  const hasPrompt = params.suspicions.includes("prompt_injection");
  const hasMixed = params.suspicions.includes("mixed_routing");
  const hasUnsure = params.suspicions.includes("unsure");
  const regularCount = params.suspicions.filter(
    (s) => s !== "prompt_injection" && s !== "unsure"
  ).length;
  const needsStandard = hasMixed || hasUnsure || regularCount >= 2;
  const allowDeepUpgrade = Boolean(params.upgradeToDeep) && uniqueModels.length === 1;

  const models: EasyModelPlan[] = uniqueModels.map((modelId) => {
    const meta = byId.get(modelId);
    const claimedModelId = meta?.claimedModelId ?? null;
    const blindOnly = claimedModelId === null;
    const hasImplicitCanary = Boolean(meta?.hasImplicitCanary);

    let primaryPreset: ProbePreset = needsStandard ? "standard" : "quick";
    let includeStealth = false;
    let autoStage2 = true;
    let stealthSkippedReason: "missing_baseline" | "unlisted_model" | undefined;

    if (blindOnly) {
      primaryPreset = needsStandard || hasPrompt ? "standard" : "quick";
      if (hasPrompt) stealthSkippedReason = "unlisted_model";
    } else if (hasPrompt && hasImplicitCanary) {
      primaryPreset = needsStandard ? "standard" : "quick";
      includeStealth = true;
      autoStage2 = false;
    } else if (hasPrompt && !hasImplicitCanary) {
      primaryPreset = "standard";
      stealthSkippedReason = "missing_baseline";
      autoStage2 = true;
    }

    if (allowDeepUpgrade) {
      primaryPreset = "deep";
      autoStage2 = false;
    }

    const estimatedCalls =
      estimatePresetCalls(primaryPreset) + (includeStealth ? estimatePresetCalls("stealth") : 0);

    return {
      requestModelId: modelId,
      claimedModelId,
      blindOnly,
      hasImplicitCanary,
      primaryPreset,
      includeStealth,
      autoStage2,
      ...(stealthSkippedReason ? { stealthSkippedReason } : {}),
      estimatedCalls,
    };
  });

  const totalEstimatedCalls = models.reduce((acc, m) => acc + m.estimatedCalls, 0);
  const anyStealthSkipped = models.some((m) => Boolean(m.stealthSkippedReason));
  return { models, totalEstimatedCalls, anyStealthSkipped };
}

export function buildEasyComparePlan(params: {
  suspicions: readonly EasyCompareSuspicion[];
}): EasyComparePlan {
  const hasStealth = params.suspicions.includes("stealth_evasion");
  const hasDrift = params.suspicions.includes("silent_drift");
  const hasWeights = params.suspicions.includes("different_weights");

  let rounds: ProbePreset[];
  if (hasStealth && (hasDrift || hasWeights)) {
    rounds = ["quick", "stealth"];
  } else if (hasStealth) {
    rounds = ["stealth"];
  } else if (hasDrift) {
    rounds = ["standard"];
  } else {
    rounds = ["quick"];
  }

  const callsPerSide = rounds.reduce((acc, r) => acc + estimatePresetCalls(r), 0);
  return {
    rounds,
    callsPerSide,
    totalEstimatedCalls: callsPerSide * 2,
  };
}

function formatAbgRejectionReason(report: VerificationReport, locale: Locale): string {
  const gate = report.attributionGate;
  const zh = locale === "zh-CN";
  if (gate && gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
    return zh
      ? `样本内分布分散度偏高（Δ=${gate.excessDispersion.toFixed(3)} > 0.080），高度疑似多号池混流或随机切换上游。`
      : `Elevated within-cell dispersion (Δ=${gate.excessDispersion.toFixed(3)} > 0.080), strongly suggesting mixed upstream pool routing.`;
  }
  const cutoff = gate?.modeCutoff ?? 74;
  return zh
    ? `与指纹库 Top-10 模型得分均低于 ${cutoff} 分，可能是混流路由、强提示词改写或未收录模型。`
    : `All Top-10 library neighbors scored below ${cutoff}, consistent with mixed routing, strong prompt distortion, or an unlisted model.`;
}

function collectRoundAnomalies(outcome: Pick<EasyModelOutcome, "standardResult" | "stealthResult">): AnomalyItem[] {
  return [
    ...(outcome.standardResult?.report.anomalies ?? []),
    ...(outcome.stealthResult?.report.anomalies ?? []),
  ];
}

/**
 * Synthesizes Standard and Stealth rounds into a single concise finding per model.
 */
export function synthesizeModelOutcome(params: {
  plan: EasyModelPlan;
  standardResult?: EasyModelOutcome["standardResult"];
  stealthResult?: EasyModelOutcome["stealthResult"];
  jointResult?: EasyModelOutcome["jointResult"];
  error?: string;
  locale: Locale;
}): EasyModelOutcome {
  const { plan, standardResult, stealthResult, jointResult, error, locale } = params;
  const zh = locale === "zh-CN";

  if (!standardResult && !stealthResult) {
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "failed",
      headline: zh ? "探测失败" : "Check Failed",
      explanation: error || (zh ? "请求过程中出现网络或鉴权错误。" : "Request failed due to network or auth error."),
      error,
    };
  }

  const stdRep = standardResult?.report;
  const stlRep = stealthResult?.report;
  const hasInjection = [...(stdRep?.anomalies ?? []), ...(stlRep?.anomalies ?? [])].some(
    (a) => a.code === "injected_system_prompt"
  );

  if (plan.blindOnly || stdRep?.verdict === "unknown") {
    const activeRep =
      !hasInjection && jointResult?.report
        ? jointResult.report
        : stlRep ?? stdRep!;
    const top = activeRep.topCandidate;
    const passed = !activeRep.attributionGate || activeRep.attributionGate.passed;
    const explanation = top && passed
      ? zh
        ? `盲测完成，最接近已知基线 ${top.modelId}（匹配度 ${top.matchScore}/100）。`
        : `Blind screen complete. Closest library baseline is ${top.modelId} (${top.matchScore}/100).`
      : formatAbgRejectionReason(activeRep, locale);
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "blind_completed",
      headline: zh ? "盲测完成" : "Blind Screen Done",
      explanation,
      standardResult,
      stealthResult,
      ...(jointResult ? { jointResult } : {}),
    };
  }

  if (stdRep && stlRep) {
    if (stdRep.verdict === "match" && stlRep.verdict === "match") {
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "verified_match",
        headline: zh
          ? `验证一致（常规 ${stdRep.matchScore} 分，隐蔽 ${stlRep.matchScore} 分）`
          : `Verified Match (Standard ${stdRep.matchScore}, Stealth ${stlRep.matchScore})`,
        explanation: zh
          ? "常规色板与隐蔽语境均与官方/标准基线吻合，未见模型替换或反侦察切换。"
          : "Both standard probes and implicit Stealth probes align with the baseline.",
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }

    if (stdRep.verdict !== "match" && stlRep.verdict === "match") {
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "base_match_with_prompt_offset",
        headline: zh
          ? `底座一致（隐蔽 ${stlRep.matchScore} 分）`
          : `Base Model Verified via Stealth (${stlRep.matchScore}/100)`,
        explanation: hasInjection
          ? zh
            ? `隐蔽探针确认底层模型与 ${stlRep.claimedModelResolved?.modelId ?? plan.requestModelId} 一致；常规轮次偏移（${stdRep.matchScore} 分）主要源自网关前置注入的固定系统提示词（属于订阅/逆向池常见接入特征）。`
            : `Stealth probes match ${stlRep.claimedModelResolved?.modelId ?? plan.requestModelId}. Standard probe shift (${stdRep.matchScore}/100) reflects a prepended gateway system prompt.`
          : zh
            ? `隐蔽 CSS/JSON 探针与基线一致，但显式测试轮出现偏移（${stdRep.matchScore} 分），更可能是前置系统指令或采样差异所致。`
            : `Stealth probes match the claimed baseline while standard probes shifted (${stdRep.matchScore}/100), pointing to system-prompt prefix interference.`,
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }

    if (stdRep.verdict === "match" && (stlRep.verdict === "mismatch" || stlRep.verdict === "suspicious")) {
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "suspected_anti_probe",
        headline: zh ? "疑似针对显式测试做了特殊路由" : "Suspected Anti-Probe Routing",
        explanation: zh
          ? `显式常规轮表现为一致（${stdRep.matchScore} 分），但切换为隐蔽真实业务语境后偏离基线（${stlRep.matchScore} 分）。`
          : `Explicit probes matched (${stdRep.matchScore}/100) while implicit coding Stealth probes diverged (${stlRep.matchScore}/100).`,
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }
  }

  const primaryRep =
    !hasInjection && jointResult?.report
      ? jointResult.report
      : hasInjection
        ? stlRep ?? stdRep!
        : stdRep ?? stlRep!;
  if (primaryRep.verdict === "match" || primaryRep.sameModelVariant) {
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "verified_match",
      headline: primaryRep.headline,
      explanation: primaryRep.summary,
      standardResult,
      stealthResult,
      ...(jointResult ? { jointResult } : {}),
    };
  }

  const gatePassed = primaryRep.attributionGate?.passed ?? true;
  const status: EasyModelStatus = primaryRep.attributionConfirmed
    ? "mismatch_confirmed"
    : "mismatch_unattributed";

  const alreadyExplainsGate =
    primaryRep.attributionGate != null &&
    (primaryRep.summary.includes("Δ=") ||
      primaryRep.summary.includes(String(primaryRep.attributionGate.modeCutoff)));

  const explanation =
    primaryRep.attributionConfirmed || gatePassed || alreadyExplainsGate
      ? primaryRep.summary
      : `${primaryRep.summary} ${formatAbgRejectionReason(primaryRep, locale)}`;

  return {
    requestModelId: plan.requestModelId,
    plan,
    status,
    headline: primaryRep.headline,
    explanation,
    standardResult,
    stealthResult,
    ...(jointResult ? { jointResult } : {}),
  };
}

function applyRunningClearSummaries(params: {
  checklist: SuspicionCheckItem[];
  running: boolean;
  isCompare: boolean;
  finishedCount: number;
  hasCompareData: boolean;
  locale: Locale;
}): SuspicionCheckItem[] {
  if (!params.running) return params.checklist;
  const zh = params.locale === "zh-CN";
  const runningSummary = params.isCompare
    ? params.hasCompareData
      ? zh
        ? "检测中：暂未发现异常（第一轮对比完成，正在执行第二轮核验）。"
        : "Checking: No anomaly so far (first round complete, running follow-up round)."
      : zh
        ? "检测中：暂未发现异常，等待两端采样完成后实时更新。"
        : "Checking: No anomaly so far; awaiting endpoint comparison samples."
    : params.finishedCount > 0
      ? zh
        ? `检测中：暂未发现异常（已完成 ${params.finishedCount} 个模型，其余模型仍在采样）。`
        : `Checking: No anomaly so far (${params.finishedCount} model(s) completed, remaining still running).`
      : zh
        ? "检测中：暂未发现异常，等待首批模型采样完成后实时更新。"
        : "Checking: No anomaly so far; awaiting first completed model.";

  return params.checklist.map((item) =>
    item.status === "clear" ? { ...item, summary: runningSummary } : item
  );
}

/**
 * Generates an itemized response to every user-selected suspicion plus objective
 * access characteristic banners (for example prepended system prompts).
 */
export function evaluateSuspicionChecklist(params: {
  scenario: EasyScenario;
  suspicions: readonly (EasySingleSuspicion | EasyCompareSuspicion)[];
  modelOutcomes: readonly EasyModelOutcome[];
  compareOutcome?: EasyCompareOutcome | null;
  locale: Locale;
  running?: boolean;
}): SuspicionEvaluation {
  const { scenario, suspicions, modelOutcomes, compareOutcome, locale, running = false } = params;
  const zh = locale === "zh-CN";
  const checklist: SuspicionCheckItem[] = [];

  if (scenario === "compare_two") {
    const cmpStd = compareOutcome?.standardResult?.report;
    const cmpStl = compareOutcome?.stealthResult?.report;
    const allCmpAnom = [
      ...(cmpStd?.anomalies ?? []),
      ...(cmpStl?.anomalies ?? []),
    ];

    for (const rawId of suspicions) {
      const id = rawId as EasyCompareSuspicion;
      if (id === "different_weights") {
        const active = cmpStl ?? cmpStd;
        const status: SuspicionCheckStatus = !active
          ? running
            ? "clear"
            : "note"
          : active.verdict === "different_model"
            ? "confirmed"
            : active.verdict === "drifted"
              ? "signal"
              : "clear";
        checklist.push({
          id,
          title: zh ? "底层模型权重一致性" : "Underlying Weight Match",
          status,
          summary: active
            ? active.summary
            : zh
              ? "尚未取得有效对比结果。"
              : "Comparison result unavailable.",
          note:
            status === "clear"
              ? zh
                ? "注：v1.2.1 已区分 CoT 开启/关闭双基线，但无法精确区分同权重下 medium/high 等细粒度思考档位差异。"
                : "Note: v1.2.1 distinguishes CoT-ON vs CoT-OFF baselines, but cannot precisely separate fine-grained reasoning_effort tiers on identical weights."
              : undefined,
          affectedModels: [],
        });
      } else if (id === "silent_drift") {
        const active = cmpStd ?? cmpStl;
        const drifted = active?.verdict === "drifted" || active?.anomalies.some((a) => a.code === "cross_gateway_surface_drift");
        const diff = active?.verdict === "different_model";
        const status: SuspicionCheckStatus = diff ? "confirmed" : drifted ? "signal" : "clear";
        checklist.push({
          id,
          title: zh ? "悄悄更新 / 跨网关漂移" : "Silent Drift / Gateway Shift",
          status,
          summary: active
            ? active.summary
            : zh
              ? "尚未取得有效对比结果。"
              : "Comparison result unavailable.",
          affectedModels: [],
        });
      } else if (id === "stealth_evasion") {
        const hasInj = allCmpAnom.some((a) => a.code === "injected_system_prompt");
        const hasTokenMutation = allCmpAnom.some((a) => a.code === "input_token_variance");
        const divergent = cmpStd && cmpStl && cmpStd.verdict !== cmpStl.verdict;
        const status: SuspicionCheckStatus = divergent
          ? "confirmed"
          : hasInj || hasTokenMutation
            ? "signal"
            : "clear";
        checklist.push({
          id,
          title: zh ? "前置提示词与隐蔽交叉核验" : "Prompt Prefix & Stealth Check",
          status,
          summary: divergent
            ? zh
              ? `常规对比判定为「${cmpStd.headline}」，隐蔽对比判定为「${cmpStl.headline}」，存在明显语境差异。`
              : `Standard compare concluded "${cmpStd.headline}" while Stealth concluded "${cmpStl.headline}".`
            : hasInj
              ? zh
                ? "一侧接口检测到前置注入的系统指令，隐蔽对比已尽量剥离该先验干扰。"
                : "Prepended system prompt telemetry detected; Stealth comparison stripped prompt prefix bias."
              : hasTokenMutation
                ? zh
                  ? "检测到相同探针的 input_tokens 上下波动，存在动态改写系统提示词或请求体迹象。"
                  : "Fluctuating input_tokens observed on identical prompts, indicating dynamic system-prompt mutation."
                : zh
                  ? "未发现明显的显式/隐蔽双语境分裂迹象。"
                  : "No divergence observed between explicit and implicit probes.",
          affectedModels: [],
        });
      }
    }

    // Without a comparison result nothing can be judged, so "clear" would be a false
    // all-clear. The same holds for the Stealth cross-check when a planned round is missing.
    const noCompareData = !cmpStd && !cmpStl;
    const needsBothRounds = (compareOutcome?.plan.rounds.length ?? 0) >= 2;
    const gatedChecklist = running
      ? checklist
      : checklist.map((item) => {
          if (noCompareData) {
            return {
              ...item,
              status: "inconclusive" as const,
              summary: zh
                ? "本次未取得有效对比结果，无法判断该项。"
                : "No valid comparison result was obtained, so this item cannot be judged.",
              note: undefined,
            };
          }
          if (item.id === "stealth_evasion" && needsBothRounds && !(cmpStd && cmpStl)) {
            return {
              ...item,
              status: "inconclusive" as const,
              summary: zh
                ? "第二轮对比未取得结果，无法判断显式与隐蔽语境是否分裂。"
                : "The follow-up round produced no result, so explicit vs. Stealth divergence cannot be judged.",
              note: undefined,
            };
          }
          return item;
        });

    const accessNotes = buildNeutralAccessNotes(
      allCmpAnom.map((a) => ({ modelId: "A / B", anomaly: a })),
      locale
    );
    return {
      checklist: applyRunningClearSummaries({
        checklist: gatedChecklist,
        running,
        isCompare: true,
        finishedCount: 0,
        hasCompareData: Boolean(cmpStd || cmpStl),
        locale,
      }),
      accessNotes,
    };
  }

  const finished = modelOutcomes.filter((m) => m.status !== "failed");
  const allModelAnomalies = finished.flatMap((m) =>
    collectRoundAnomalies(m).map((anomaly) => ({ modelId: m.requestModelId, anomaly }))
  );

  const thinkingNote = zh
    ? "注：v1.2.1 已自动匹配 CoT 开启/关闭双基线，但无法精确检测同一权重下调低 medium/high 等细粒度思考预算。"
    : "Note: v1.2.1 automatically routes between CoT-ON and CoT-OFF baselines, though it cannot precisely distinguish fine-grained reasoning_effort tiers on the same weights.";

  for (const rawId of suspicions) {
    const id = rawId as EasySingleSuspicion;
    if (id === "cheap_swap") {
      const confirmed = finished.filter((m) => m.status === "mismatch_confirmed");
      const unattributed = finished.filter((m) => m.status === "mismatch_unattributed");
      const promptOffset = finished.filter((m) => m.status === "base_match_with_prompt_offset");
      const status: SuspicionCheckStatus =
        confirmed.length > 0
          ? "confirmed"
          : unattributed.length > 0
            ? "signal"
            : "clear";
      const summary =
        confirmed.length > 0
          ? zh
            ? `发现明确替换：${confirmed.map((m) => `${m.requestModelId}（${m.headline}）`).join("、")}。`
            : `Confirmed substitution on: ${confirmed.map((m) => m.requestModelId).join(", ")}.`
          : unattributed.length > 0
            ? (() => {
                const hasClue = unattributed.some(
                  (m) =>
                    m.headline.includes("核心色板接近") ||
                    m.headline.includes("Core palette close to")
                );
                if (hasClue) {
                  return zh
                    ? `未达硬归因门槛，但存在明显不符与线索：${unattributed.map((m) => `${m.requestModelId}（${m.headline}）`).join("、")}。`
                    : `Diverged below hard attribution gate with strong clues: ${unattributed.map((m) => `${m.requestModelId} (${m.headline})`).join(", ")}.`;
                }
                return zh
                  ? `${unattributed.map((m) => m.requestModelId).join("、")} 偏离声称基线但无法归因至单一已知模型（疑似混流或未收录）。`
                  : `${unattributed.map((m) => m.requestModelId).join(", ")} diverged without matching a single library model.`;
              })()
            : promptOffset.length > 0
              ? zh
                ? `未发现底层模型替换；${promptOffset.map((m) => m.requestModelId).join("、")} 经隐蔽探针证实底座一致。`
                : `No underlying weight swap found; Stealth probes verified base alignment on ${promptOffset.map((m) => m.requestModelId).join(", ")}.`
              : zh
                ? "已检模型底层色彩分布与各自声称基线一致，未发现权重级偷换。"
                : "Checked models align with their claimed weight baselines.";
      checklist.push({
        id,
        title: zh ? "模型偷换 / 权重降级核验" : "Weight Swap / Downgrade Check",
        status,
        summary,
        note: status !== "confirmed" ? thinkingNote : undefined,
        affectedModels: [...confirmed, ...unattributed].map((m) => m.requestModelId),
      });
    } else if (id === "mixed_routing") {
      const mixedTele = allModelAnomalies.filter(
        (x) => x.anomaly.code === "mixed_upstream_telemetry"
      );
      const tokenVar = allModelAnomalies.filter(
        (x) => x.anomaly.code === "input_token_variance"
      );
      const dispRejected = finished.filter(
        (m) =>
          m.standardResult?.report.attributionGate?.reason === "excess_dispersion" ||
          m.stealthResult?.report.attributionGate?.reason === "excess_dispersion" ||
          m.jointResult?.report.attributionGate?.reason === "excess_dispersion"
      );
      const lowCutoffMismatches = finished.filter((m) => m.status === "mismatch_unattributed");
      const affected = Array.from(
        new Set([
          ...mixedTele.map((x) => x.modelId),
          ...tokenVar.map((x) => x.modelId),
          ...dispRejected.map((m) => m.requestModelId),
          ...lowCutoffMismatches.map((m) => m.requestModelId),
        ])
      );
      const tokenVarModels = Array.from(new Set(tokenVar.map((x) => x.modelId)));
      const status: SuspicionCheckStatus =
        mixedTele.length > 0 || dispRejected.length > 0
          ? "confirmed"
          : tokenVar.length > 0 || lowCutoffMismatches.length > 0
            ? "signal"
            : "clear";
      const summary =
        mixedTele.length > 0 || dispRejected.length > 0
          ? zh
            ? `在 ${affected.join("、")} 中捕捉到多渠道遥测分裂或样本内超散度过高（Δ > 0.080），高度支持存在多号池混流或切池。`
            : `Detected multi-channel telemetry splits or elevated within-cell dispersion (Δ > 0.080) on ${affected.join(", ")}.`
          : tokenVar.length > 0
            ? zh
              ? `在 ${tokenVarModels.join("、")} 中检测到相同探针请求的 input_tokens 上下跳变，提示存在多套壳渠道混接或动态请求改写。`
              : `Detected fluctuating input_tokens across identical-prompt calls on ${tokenVarModels.join(", ")}, pointing to multi-wrapper routing or dynamic payload mutation.`
            : lowCutoffMismatches.length > 0
              ? zh
                ? `${affected.join("、")} 行为异常且未能归因至库内任意单一模型，不能排除混流或非标准网关路由。`
                : `${affected.join(", ")} diverged without attributing to any single baseline.`
              : zh
                ? "响应遥测特征与样本内散度均保持平稳，未发现多渠道混流迹象。"
                : "Telemetry channels and within-cell dispersion stayed consistent across calls.";
      checklist.push({
        id,
        title: zh ? "多号池混流 / 路由分裂核验" : "Mixed-Pool Routing Check",
        status,
        summary,
        affectedModels: affected,
      });
    } else if (id === "prompt_injection") {
      const inj = allModelAnomalies.filter((x) => x.anomaly.code === "injected_system_prompt");
      const tokenVar = allModelAnomalies.filter((x) => x.anomaly.code === "input_token_variance");
      const baseMatched = finished.filter((m) => m.status === "base_match_with_prompt_offset");
      const antiProbe = finished.filter((m) => m.status === "suspected_anti_probe");
      const affected = Array.from(
        new Set([
          ...inj.map((x) => x.modelId),
          ...tokenVar.map((x) => x.modelId),
          ...baseMatched.map((m) => m.requestModelId),
          ...antiProbe.map((m) => m.requestModelId),
        ])
      );
      const status: SuspicionCheckStatus =
        antiProbe.length > 0
          ? "confirmed"
          : inj.length > 0 || tokenVar.length > 0 || baseMatched.length > 0
            ? "signal"
            : "clear";
      const summary =
        antiProbe.length > 0
          ? zh
            ? `${antiProbe.map((m) => m.requestModelId).join("、")} 出现「显式测试一致、隐蔽语境偏离」，怀疑存在针对显式探针的特殊路由。`
            : `Anti-probe discrepancy found on ${antiProbe.map((m) => m.requestModelId).join(", ")}: explicit probes matched while Stealth diverged.`
          : inj.length > 0
            ? zh
              ? `在 ${affected.join("、")} 检测到前置注入固定系统提示词（input_tokens 显著高于原始探针）；${baseMatched.length > 0 ? "隐蔽探针已验证底座一致。" : "建议结合隐蔽模式确认底层权重。"}`
              : `Prepended system prompts detected on ${affected.join(", ")} via billed input tokens.`
            : tokenVar.length > 0
              ? zh
                ? `在 ${affected.join("、")} 检测到同一探针的 input_tokens 出现上下波动（含轻微加词或精简改写），表明网关在请求路径中动态改写了 system 或提示词内容。`
                : `Fluctuating input_tokens observed on identical prompts for ${affected.join(", ")}, indicating dynamic system-prompt or payload rewriting across calls.`
              : zh
                ? "输入 Token 账单未见大规模隐藏提示词前缀，常规与隐蔽语境未见反侦察分裂。"
                : "No prepended prompt inflation or anti-probe routing divergence detected.";
      checklist.push({
        id,
        title: zh ? "前置提示词注入与反侦察核验" : "Prompt Injection & Anti-Probe Check",
        status,
        summary,
        affectedModels: affected,
      });
    } else if (id === "cache_replay") {
      const cacheHits = allModelAnomalies.filter(
        (x) =>
          x.anomaly.code === "response_caching_suspect" ||
          x.anomaly.code === "low_entropy_replay_suspect" ||
          x.anomaly.code === "t0_non_determinism"
      );
      const affected = Array.from(new Set(cacheHits.map((x) => x.modelId)));
      checklist.push({
        id,
        title: zh ? "响应缓存 / 低熵重放核验" : "Cache / Low-Entropy Replay Check",
        status: cacheHits.length > 0 ? "confirmed" : "clear",
        summary:
          cacheHits.length > 0
            ? zh
              ? `在 ${affected.join("、")} 发现疑似响应缓存或熵值塌缩信号：${cacheHits[0].anomaly.detail}`
              : `Cache or low-entropy collapse detected on ${affected.join(", ")}: ${cacheHits[0].anomaly.detail}`
            : zh
              ? "各温度档色彩分布熵值与响应耗时正常，未检测到固定缓存重放。"
              : "Response entropy and latencies appear healthy with no replay collapse.",
        affectedModels: affected,
      });
    } else if (id === "billing_overhead") {
      const overheadHits = allModelAnomalies.filter(
        (x) =>
          x.anomaly.code === "hidden_token_overhead" ||
          x.anomaly.code === "unrequested_reasoning_traces"
      );
      const affected = Array.from(new Set(overheadHits.map((x) => x.modelId)));
      checklist.push({
        id,
        title: zh ? "隐藏思考链 / 输出计费开销核验" : "Hidden Token & Reasoning Overhead Check",
        status: overheadHits.length > 0 ? "signal" : "clear",
        summary:
          overheadHits.length > 0
            ? zh
              ? `在 ${affected.join("、")} 发现异常输出开销：${overheadHits[0].anomaly.detail}`
              : `Output token overhead flagged on ${affected.join(", ")}: ${overheadHits[0].anomaly.detail}`
            : zh
              ? "输出长度与隐式思考链开销均处于正常色板探针范围内。"
              : "Output token counts and reasoning traces stayed within expected bounds.",
        affectedModels: affected,
      });
    } else if (id === "unsure") {
      const swapped = finished.filter((m) => m.status === "mismatch_confirmed");
      const unattr = finished.filter((m) => m.status === "mismatch_unattributed");
      const status: SuspicionCheckStatus =
        swapped.length > 0
          ? "confirmed"
          : unattr.length > 0 || allModelAnomalies.length > 0
            ? "signal"
            : "clear";
      const summary =
        swapped.length > 0
          ? zh
            ? `全面摸底发现 ${swapped.length} 个模型存在权重级替换（${swapped.map((m) => m.requestModelId).join("、")}）。`
            : `General screen detected confirmed swaps on ${swapped.map((m) => m.requestModelId).join(", ")}.`
          : unattr.length > 0
            ? zh
              ? `发现 ${unattr.length} 个模型行为异常且未归因至单一基线，建议重点关注下方混流与接入特征详情。`
              : `Detected ${unattr.length} unattributed divergence(s); check per-model cards below.`
            : zh
              ? "全面体检未发现明显模型替换或异常混流。"
              : "General screen found no model substitution or routing anomalies.";
      checklist.push({
        id,
        title: zh ? "综合健康摸底结论" : "Overall Screening Summary",
        status,
        summary,
        note: status === "clear" ? thinkingNote : undefined,
        affectedModels: [...swapped, ...unattr].map((m) => m.requestModelId),
      });
    }
  }

  // An item may only report a verdict when the evidence it needs was actually collected.
  // Without it the honest answer is "inconclusive", never "no anomaly".
  const weightEvidence = finished.filter((m) => m.status !== "blind_completed");
  const failedCount = modelOutcomes.length - finished.length;
  const noSampleSummary = zh
    ? failedCount > 0
      ? `本次 ${failedCount} 个模型的探测全部失败，没有可判定的样本，无法判断该项。`
      : "本次没有取得任何模型结果，无法判断该项。"
    : failedCount > 0
      ? `All ${failedCount} model probe(s) failed, so this item cannot be judged.`
      : "No model results were collected, so this item cannot be judged.";
  const blindOnlySummary = zh
    ? "已检模型均未收录于参考指纹库，无法比对底层权重；本次只能给出接入特征与混流类信号。"
    : "None of the checked models is in the reference library, so weights cannot be compared; only access and routing signals are available.";

  const gatedChecklist = running
    ? checklist
    : checklist.map((item) => {
        const needsWeight = item.id === "cheap_swap" || item.id === "unsure";
        const evidence = needsWeight ? weightEvidence : finished;
        if (evidence.length > 0) return item;
        return {
          ...item,
          status: "inconclusive" as const,
          summary: needsWeight && finished.length > 0 ? blindOnlySummary : noSampleSummary,
          note: undefined,
        };
      });

  const accessNotes = buildNeutralAccessNotes(allModelAnomalies, locale);
  return {
    checklist: applyRunningClearSummaries({
      checklist: gatedChecklist,
      running,
      isCompare: false,
      finishedCount: finished.length,
      hasCompareData: false,
      locale,
    }),
    accessNotes,
  };
}

function buildNeutralAccessNotes(
  items: readonly { modelId: string; anomaly: AnomalyItem }[],
  locale: Locale
): NeutralAccessNote[] {
  const zh = locale === "zh-CN";
  const codes: NeutralAccessNote["code"][] = [
    "forged_thinking_signature",
    "probe_interception_pong",
    "non_canonical_anthropic_id",
    "thinking_signature_size_anomaly",
    "injected_system_prompt",
    "input_token_variance",
    "reported_model_mismatch",
    "cross_gateway_surface_drift",
  ];
  const notes: NeutralAccessNote[] = [];

  for (const code of codes) {
    const matched = items.filter((x) => x.anomaly.code === code);
    if (matched.length === 0) continue;
    const affectedModels = Array.from(new Set(matched.map((x) => x.modelId)));
    const first = matched[0].anomaly;

    if (code === "injected_system_prompt") {
      notes.push({
        code,
        title: zh
          ? "检测到前置固定系统提示词（逆向 / 订阅号池常见接入特征）"
          : "Prepended Fixed System Prompt Observed (Common Relay Pool Trait)",
        detail: `${first.detail}${
          zh
            ? " 这类注入属于逆向/订阅号池的常见上游接入方式，本身不直接证明假模型，但会抬升常规探针偏移。"
            : " This is a normal trait of IDE/Codex OAuth pools; it does not prove a fake model on its own, though it biases standard color probes."
        }`,
        affectedModels,
      });
    } else if (code === "input_token_variance") {
      notes.push({
        code,
        title: zh
          ? "检测到同探针输入 Token 账单波动（疑似动态改写 system 或多套壳混接）"
          : "Fluctuating Input Tokens on Identical Prompts (Suspected Wrapper Mutation)",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "forged_thinking_signature") {
      notes.push({
        code,
        title: zh
          ? "检测到伪造 thinking 签名（UUID 假签名）"
          : "Forged Thinking Signature Detected (UUID)",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "probe_interception_pong") {
      notes.push({
        code,
        title: zh
          ? "检测到网关 msg_ping / pong 探针拦截桩"
          : "Gateway msg_ping / pong Interception Stubs Detected",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "non_canonical_anthropic_id") {
      notes.push({
        code,
        title: zh
          ? "Anthropic msg_01 响应 ID 违背官方 Base58 规范"
          : "Non-Canonical Anthropic msg_01 Response IDs",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "thinking_signature_size_anomaly") {
      notes.push({
        code,
        title: zh
          ? "零思考账单却伴随超大加密 thinking 签名"
          : "Oversized Thinking Signature with 0 Billed Thinking Tokens",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "reported_model_mismatch") {
      notes.push({
        code,
        title: zh ? "接口返回模型名字段与请求名不同" : "API Response Model Name Differs",
        detail: first.detail,
        affectedModels,
      });
    } else {
      notes.push({
        code,
        // The verdict can be "verified match" while this note is shown, so the title
        // has to say what the drift does *not* mean.
        title: zh
          ? "输出格式与基线略有差异（不影响模型身份结论）"
          : "Output Formatting Differs Slightly (Model Identity Unaffected)",
        detail: zh
          ? "接口在回答的书写格式上（如是否带 #、大小写）与基线不完全一致，但颜色分布本身仍然吻合。这通常是经由不同网关或中转路由造成的，不代表模型被替换或降级。"
          : "The endpoint's answer formatting (hash prefix, letter case) differs a little from the baseline, while the color distribution itself still matches. This is typical of a different gateway or relay route and does not indicate a model swap or downgrade.",
        affectedModels,
      });
    }
  }

  return notes;
}

export interface EasyExportOutcomeItem {
  requestModelId: string;
  plan: EasyModelPlan;
  status: EasyModelOutcome["status"];
  headline: string;
  explanation: string;
  standardReport?: AuditResultPayload["report"];
  stealthReport?: AuditResultPayload["report"];
  jointReport?: AuditResultPayload["report"];
  standardResult?: AuditResultPayload;
  stealthResult?: AuditResultPayload;
  jointResult?: AuditResultPayload;
  error?: string;
}

export interface EasySiteExportPayload {
  exportedAt: string;
  scenario: EasyScenario | "demo_replay";
  suspicions: (EasySingleSuspicion | EasyCompareSuspicion)[];
  evaluation: SuspicionEvaluation;
  outcomes: EasyExportOutcomeItem[];
  compareOutcome?: EasyCompareOutcome;
}

/**
 * Build the complete credential-free JSON export for Easy Mode, preserving full
 * per-round AuditResultPayload / CompareResultPayload (including raw samples,
 * token usage, reasoning traces, and 3D point clouds) alongside summary reports.
 */
export function buildEasySiteExportPayload(params: {
  scenario: EasyScenario | "demo_replay";
  suspicions: readonly (EasySingleSuspicion | EasyCompareSuspicion)[];
  evaluation: SuspicionEvaluation;
  modelOutcomes: readonly EasyModelOutcome[];
  compareOutcome?: EasyCompareOutcome | null;
  exportedAt?: string;
}): EasySiteExportPayload {
  return {
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    scenario: params.scenario,
    suspicions: [...params.suspicions],
    evaluation: params.evaluation,
    outcomes: params.modelOutcomes.map((m) => ({
      requestModelId: m.requestModelId,
      plan: m.plan,
      status: m.status,
      headline: m.headline,
      explanation: m.explanation,
      ...(m.standardResult ? { standardReport: m.standardResult.report } : {}),
      ...(m.stealthResult ? { stealthReport: m.stealthResult.report } : {}),
      ...(m.jointResult ? { jointReport: m.jointResult.report } : {}),
      ...(m.standardResult ? { standardResult: m.standardResult } : {}),
      ...(m.stealthResult ? { stealthResult: m.stealthResult } : {}),
      ...(m.jointResult ? { jointResult: m.jointResult } : {}),
      ...(m.error ? { error: m.error } : {}),
    })),
    ...(params.compareOutcome ? { compareOutcome: params.compareOutcome } : {}),
  };
}
