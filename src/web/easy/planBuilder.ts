import { computeDualTrackCompositeScore } from "../../core/verdict.js";
import {
  formatSignatureFValueSummary,
  isClaudeModelHint,
  summarizeSamplesSignatureFValues,
} from "../../core/signatureProto.js";
import type {
  AnomalyItem,
  Locale,
  ProbePreset,
  ProbeSample,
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
    case "recommended":
    case "recommended_stage2":
      return 72;
    case "quick":
    case "stage2":
      return 30;
    case "stage2_confirm":
      return 60;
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
  const allowDeepUpgrade = Boolean(params.upgradeToDeep) && uniqueModels.length === 1;

  const models: EasyModelPlan[] = uniqueModels.map((modelId) => {
    const meta = byId.get(modelId);
    const claimedModelId = meta?.claimedModelId ?? null;
    const blindOnly = claimedModelId === null;
    const hasImplicitCanary = Boolean(meta?.hasImplicitCanary);

    let primaryPreset: ProbePreset = "standard";
    let includeStealth = false;
    let autoStage2 = true;
    let stealthSkippedReason: "missing_baseline" | "unlisted_model" | undefined;

    if (blindOnly) {
      // Unlisted blind-test models use Standard (60 calls) and skip Stage-2.
      primaryPreset = "standard";
      autoStage2 = false;
      if (hasPrompt) stealthSkippedReason = "unlisted_model";
    } else if (hasPrompt && hasImplicitCanary) {
      primaryPreset = "standard";
      includeStealth = true;
      autoStage2 = true;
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
  compareMode?: import("../../core/types.js").CompareMode;
}): EasyComparePlan {
  const hasStealth = params.suspicions.includes("stealth_evasion");
  const hasDrift = params.suspicions.includes("silent_drift");
  const hasWeights = params.suspicions.includes("different_weights");

  let rounds: ProbePreset[];
  if (hasStealth && (hasDrift || hasWeights)) {
    rounds = ["standard", "stealth"];
  } else if (hasStealth) {
    rounds = ["stealth"];
  } else {
    // Always default to Standard (60/side, 20 bilingual prompts) rather than 30-call English-only quick.
    rounds = ["standard"];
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
      ? `观测到回答分散度偏高（Δ=${gate.excessDispersion.toFixed(3)} > 0.080），可能存在多供应商路由或混合渠道。`
      : `Observed elevated reply dispersion (Δ=${gate.excessDispersion.toFixed(3)} > 0.080), which may reflect multi-provider routing or mixed channels.`;
  }
  const cutoff = gate?.modeCutoff ?? 87;
  return zh
    ? `与模型库前 10 名匹配度均低于 ${cutoff} 分，可能是混用渠道、系统提示词干扰或未收录模型。`
    : `All Top-10 library matches scored below ${cutoff}, pointing to mixed channels, system-prompt interference, or an unlisted model.`;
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
      headline: zh ? "检测失败" : "Check Failed",
      explanation: error || (zh ? "请求失败，请检查接口地址与 API Key。" : "Request failed due to a network or auth error."),
      error,
    };
  }

  const stdRep = standardResult?.report;
  const stlRep = stealthResult?.report;
  const stdInsufficient = Boolean(stdRep?.insufficientData);
  const stlInsufficient = Boolean(stlRep?.insufficientData);
  if (
    (stdRep && !stlRep && stdInsufficient) ||
    (!stdRep && stlRep && stlInsufficient) ||
    (stdRep && stlRep && stdInsufficient && stlInsufficient)
  ) {
    const activeRep = stdRep ?? stlRep!;
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "insufficient_data",
      headline: activeRep.headline,
      explanation: activeRep.summary,
      standardResult,
      stealthResult,
      ...(jointResult ? { jointResult } : {}),
    };
  }

  const usableStdRep = stdInsufficient ? undefined : stdRep;
  const usableStlRep = stlInsufficient ? undefined : stlRep;
  const primaryRep = (jointResult?.report.insufficientData ? undefined : jointResult?.report)
    ?? usableStdRep ?? usableStlRep!;

  const attachComposite = (
    status: Exclude<EasyModelStatus, "insufficient_data" | "failed">
  ) => {
    const dual = computeDualTrackCompositeScore({
      status,
      standardReport: usableStdRep,
      stealthReport: usableStlRep,
      jointReport: jointResult?.report,
      locale,
    });
    return {
      compositeScore: dual.score,
      ...(dual.breakdown ? { scoreBreakdown: dual.breakdown } : {}),
    };
  };

  if (plan.blindOnly || usableStdRep?.verdict === "unknown") {
    const activeRep = primaryRep;
    const top = activeRep.topCandidate;
    const passed = !activeRep.attributionGate || activeRep.attributionGate.passed;
    const comp = attachComposite("blind_completed");
    const explanation = top && passed
      ? zh
        ? `盲测完成，最接近参考样本 ${top.modelId}（综合匹配度 ${comp.compositeScore}/100）。`
        : `Blind check complete. Closest reference is ${top.modelId} (Composite ${comp.compositeScore}/100).`
      : formatAbgRejectionReason(activeRep, locale);
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "blind_completed",
      ...comp,
      headline: zh ? "盲测完成" : "Blind Check Done",
      explanation,
      standardResult,
      stealthResult,
      ...(jointResult ? { jointResult } : {}),
    };
  }

  if (usableStdRep && usableStlRep) {
    if (usableStdRep.verdict === "match" && usableStlRep.verdict === "match") {
      const comp = attachComposite("verified_match");
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "verified_match",
        ...comp,
        headline: zh
          ? `与参考相符（综合 ${comp.compositeScore} 分，常规 ${usableStdRep.matchScore} / 隐蔽 ${usableStlRep.matchScore}）`
          : `Matches Reference (Composite ${comp.compositeScore}, Standard ${usableStdRep.matchScore} / Stealth ${usableStlRep.matchScore})`,
        explanation: zh
          ? "常规与隐蔽两组探测均与参考样本相符，未见明显分布偏离。"
          : "Both standard and stealth probes align with the reference profile, with no obvious distribution shift observed.",
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }

    if (usableStdRep.verdict !== "match" && usableStlRep.verdict === "match") {
      const comp = attachComposite("base_match_with_prompt_offset");
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "base_match_with_prompt_offset",
        ...comp,
        headline: zh
          ? `底座一致（综合 ${comp.compositeScore} 分，伪装 ${usableStlRep.matchScore} 分）`
          : `Base Model Verified via Stealth (Composite ${comp.compositeScore}, Stealth ${usableStlRep.matchScore}/100)`,
        explanation: zh
          ? `伪装测试与参考样本一致，常规测试有偏移（${usableStdRep.matchScore} 分）。额外系统提示词或参数差异都可能造成偏移，原因尚未确认。`
          : `Stealth matched the reference while Standard diverged (${usableStdRep.matchScore}/100). Prompt or parameter differences may explain the shift. The cause is unconfirmed.`,
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }

    if (usableStdRep.verdict === "match" && usableStlRep.verdict === "mismatch") {
      const comp = attachComposite("suspected_anti_probe");
      return {
        requestModelId: plan.requestModelId,
        plan,
        status: "suspected_anti_probe",
        ...comp,
        headline: zh ? "疑似针对常规测试做了特殊路由" : "Suspected Anti-Probe Routing",
        explanation: zh
          ? `常规测试表现一致（${usableStdRep.matchScore} 分），换用伪装测试后明显偏离（${usableStlRep.matchScore} 分）。`
          : `Standard tests matched (${usableStdRep.matchScore}/100) while Stealth tests diverged (${usableStlRep.matchScore}/100).`,
        standardResult,
        stealthResult,
        ...(jointResult ? { jointResult } : {}),
      };
    }
  }

  if (primaryRep.verdict === "match" || primaryRep.sameModelVariant) {
    const comp = attachComposite("verified_match");
    return {
      requestModelId: plan.requestModelId,
      plan,
      status: "verified_match",
      ...comp,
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
  const comp = attachComposite(status);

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
    ...comp,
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
        ? "首轮对比暂未发现异常，正在进行第二轮核验。"
        : "No anomaly in round 1; running follow-up round."
      : zh
        ? "等待两端采样完成后更新。"
        : "Waiting for endpoint comparison samples."
    : params.finishedCount > 0
      ? zh
        ? `已完成 ${params.finishedCount} 个模型，暂未发现异常，其余采样中。`
        : `No anomaly across ${params.finishedCount} completed model(s); remaining still running.`
      : zh
        ? "等待采样完成后更新。"
        : "Waiting for samples to complete.";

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
    const screeningNote = zh
      ? "仅供初筛，请在专业模式选择跨供应商深度对照（每侧 120 题）复核。"
      : "Screening only. Recheck with cross-provider Deep in Expert mode (120 probes per side).";
    const cmpStd = compareOutcome?.standardResult?.report;
    const cmpStl = compareOutcome?.stealthResult?.report;
    const allCmpAnom = [
      ...(cmpStd?.anomalies ?? []),
      ...(cmpStl?.anomalies ?? []),
    ];

    for (const rawId of suspicions) {
      const id = rawId as EasyCompareSuspicion;
      if (id === "different_weights") {
        const active =
          cmpStl && cmpStl.verdict !== "insufficient_data"
            ? cmpStl
            : cmpStd && cmpStd.verdict !== "insufficient_data"
              ? cmpStd
              : cmpStl ?? cmpStd;
        const isInsufficient = !active || active.verdict === "insufficient_data";
        const isLowBudgetCross = Boolean(active?.lowBudgetScreening);
        const status: SuspicionCheckStatus = isInsufficient
          ? running
            ? "clear"
            : "inconclusive"
          : active.verdict === "different_model"
            ? isLowBudgetCross
              ? "signal"
              : "confirmed"
            : active.verdict === "drifted"
              ? "signal"
              : isLowBudgetCross ? "inconclusive" : "clear";
        checklist.push({
          id,
          title: zh ? "底层模型一致性" : "Underlying Model Match",
          status,
          summary: active
            ? active.summary
            : zh
              ? "尚未取得有效对比结果。"
              : "Comparison result unavailable.",
          note: isLowBudgetCross
            ? screeningNote
            : status === "clear"
              ? zh
                ? "注：已自动区分思考与普通模式，但无法精确分辨同一模型调低思考预算档位的差异。"
                : "Note: Automatically distinguishes thinking vs. standard mode, but not fine-grained reasoning_effort tiers on the same model."
              : undefined,
          affectedModels: [],
        });
      } else if (id === "silent_drift") {
        const active =
          cmpStd && cmpStd.verdict !== "insufficient_data"
            ? cmpStd
            : cmpStl && cmpStl.verdict !== "insufficient_data"
              ? cmpStl
              : cmpStd ?? cmpStl;
        const isInsufficient = !active || active.verdict === "insufficient_data";
        const isLowBudgetCross = Boolean(active?.lowBudgetScreening);
        const drifted =
          !isInsufficient &&
          (active.verdict === "drifted" ||
            active.anomalies.some((a) => a.code === "cross_gateway_surface_drift"));
        const diff = !isInsufficient && active.verdict === "different_model";
        const status: SuspicionCheckStatus = isInsufficient
          ? running
            ? "clear"
            : "inconclusive"
          : diff
            ? isLowBudgetCross
              ? "signal"
              : "confirmed"
            : drifted
              ? "signal"
              : isLowBudgetCross ? "inconclusive" : "clear";
        checklist.push({
          id,
          title: zh ? "版本变化或线路偏差" : "Version or Route Shift",
          status,
          summary: active
            ? active.summary
            : zh
              ? "尚未取得有效对比结果。"
              : "Comparison result unavailable.",
          note: isLowBudgetCross ? screeningNote : undefined,
          affectedModels: [],
        });
      } else if (id === "stealth_evasion") {
        const anyInsufficient =
          cmpStd?.verdict === "insufficient_data" || cmpStl?.verdict === "insufficient_data";
        const hasLongInput = allCmpAnom.some((a) => a.code === "injected_system_prompt");
        const hasTokenMutation = allCmpAnom.some((a) => a.code === "input_token_variance");
        const divergent =
          !anyInsufficient && Boolean(cmpStd && cmpStl && cmpStd.verdict !== cmpStl.verdict);
        const status: SuspicionCheckStatus = anyInsufficient
          ? running
            ? "clear"
            : "inconclusive"
          : divergent
            ? cmpStd?.lowBudgetScreening || cmpStl?.lowBudgetScreening
              ? "signal"
              : "confirmed"
            : hasTokenMutation
              ? "signal"
              : hasLongInput ? "note" : "clear";
        checklist.push({
          id,
          title: zh ? "系统提示词与伪装交叉核对" : "System Prompt & Stealth Check",
          status,
          summary: anyInsufficient
            ? (cmpStl?.verdict === "insufficient_data" ? cmpStl.summary : cmpStd?.summary) ||
              (zh
                ? "有效采样不足，无法判断常规与伪装结果是否一致。"
                : "Valid samples were insufficient to compare Standard vs. Stealth rounds.")
            : divergent && cmpStd && cmpStl
              ? zh
                ? `常规对比为「${cmpStd.headline}」，伪装对比为「${cmpStl.headline}」，两侧结果不一致。`
                : `Standard compare found "${cmpStd.headline}" while Stealth found "${cmpStl.headline}".`
              : hasLongInput && !hasTokenMutation
                ? zh
                  ? "至少一侧的输入 Token 数偏高，仅凭长度无法确认额外的系统提示词。"
                  : "High input token counts on at least one side cannot establish prompt injection on their own."
                : hasTokenMutation
                  ? zh
                    ? "观测到相同题目的输入 Token 波动，可能存在动态系统提示词或路由变化。"
                    : "Observed input token variance across identical prompts, suggesting changing system prompts or routing."
                  : zh
                    ? "常规与伪装对比结果一致，未见明显系统提示词干扰。"
                    : "No divergence between Standard and Stealth tests.",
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
                ? "第二轮对比未完成，无法判断常规与伪装结果是否一致。"
                : "The follow-up round did not finish, so Standard vs. Stealth divergence cannot be judged.",
              note: undefined,
            };
          }
          return item;
        });

    const accessNotes = buildNeutralAccessNotes(
      allCmpAnom.map((a) => ({ modelId: "A / B", anomaly: a })),
      locale
    );
    const cmpSigNote = buildCompareSignatureFValueAccessNote(compareOutcome, locale);
    if (cmpSigNote) accessNotes.push(cmpSigNote);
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

  const finished = modelOutcomes.filter(
    (m) => m.status !== "failed" && m.status !== "insufficient_data"
  );
  const insufficientCount = modelOutcomes.filter(
    (m) => m.status === "insufficient_data"
  ).length;
  const allModelAnomalies = finished.flatMap((m) =>
    collectRoundAnomalies(m).map((anomaly) => ({ modelId: m.requestModelId, anomaly }))
  );

  const thinkingNote = zh
    ? "注：已自动区分思考与普通模式，但无法精确测出同一模型被调低思考预算档位。"
    : "Note: Automatically distinguishes thinking vs. standard mode, though not lower reasoning_effort tiers on the same model.";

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
                    ? `存在明显不符与线索：${unattributed.map((m) => `${m.requestModelId}（${m.headline}）`).join("、")}。`
                    : `Diverged with clues: ${unattributed.map((m) => `${m.requestModelId} (${m.headline})`).join(", ")}.`;
                }
                return zh
                  ? `${unattributed.map((m) => m.requestModelId).join("、")} 与参考样本不符，但未能锁定单一模型（可能混用渠道或未收录）。`
                  : `${unattributed.map((m) => m.requestModelId).join(", ")} diverged without matching a single library model.`;
              })()
            : promptOffset.length > 0
              ? zh
                ? `未发现明确替换。${promptOffset.map((m) => m.requestModelId).join("、")} 的伪装测试与参考一致，常规测试有偏移。`
                : `Stealth matched the reference despite a Standard shift on ${promptOffset.map((m) => m.requestModelId).join(", ")}.`
              : zh
                ? "已检模型的回答与各自参考样本相符，未见明显替换偏移。"
                : "Checked models align with their references, with no clear substitution shift observed.";
      checklist.push({
        id,
        title: zh ? "模型一致性 / 替换" : "Model Identity / Substitution",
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
      const mixedTeleModels = Array.from(new Set(mixedTele.map((x) => x.modelId)));
      const dispRejectedModels = Array.from(new Set(dispRejected.map((m) => m.requestModelId)));
      const tokenVarModels = Array.from(new Set(tokenVar.map((x) => x.modelId)));
      const lowCutoffModels = Array.from(new Set(lowCutoffMismatches.map((m) => m.requestModelId)));
      const affected = Array.from(
        new Set([
          ...mixedTeleModels,
          ...tokenVarModels,
          ...dispRejectedModels,
          ...lowCutoffModels,
        ])
      );
      const bothMixedAndDisp = mixedTeleModels.filter((m) => dispRejectedModels.includes(m));
      const onlyMixedModels = mixedTeleModels.filter((m) => !dispRejectedModels.includes(m));
      const onlyDispModels = dispRejectedModels.filter((m) => !mixedTeleModels.includes(m));
      const lowCutoffOnlyModels = lowCutoffModels.filter(
        (m) =>
          !mixedTeleModels.includes(m) &&
          !dispRejectedModels.includes(m) &&
          !tokenVarModels.includes(m)
      );
      const hasAnySignal =
        mixedTeleModels.length > 0 ||
        dispRejectedModels.length > 0 ||
        tokenVarModels.length > 0 ||
        lowCutoffModels.length > 0;
      const status: SuspicionCheckStatus = hasAnySignal ? "signal" : "clear";

      const clauses: string[] = [];
      if (bothMixedAndDisp.length > 0) {
        clauses.push(
          zh
            ? `在 ${bothMixedAndDisp.join("、")} 中观测到多种上游响应或计费特征，且颜色分布比参考更分散。`
            : `Observed multiple upstream response or billing patterns and wider color dispersion than reference on ${bothMixedAndDisp.join(", ")}.`
        );
      }
      if (onlyMixedModels.length > 0) {
        clauses.push(
          zh
            ? `在 ${onlyMixedModels.join("、")} 中观测到同一次检测出现多种上游响应或计费特征。`
            : `Observed multiple upstream response or billing patterns within one run on ${onlyMixedModels.join(", ")}.`
        );
      }
      if (onlyDispModels.length > 0) {
        clauses.push(
          zh
            ? `在 ${onlyDispModels.join("、")} 中观测到相同题目的颜色分布比参考基线更分散。`
            : `Observed wider within-prompt color dispersion than reference on ${onlyDispModels.join(", ")}.`
        );
      }
      if (tokenVarModels.length > 0) {
        clauses.push(
          zh
            ? `在 ${tokenVarModels.join("、")} 中观测到相同题目的输入 Token 账单上下波动。`
            : `Observed fluctuating input token counts on identical prompts for ${tokenVarModels.join(", ")}.`
        );
      }
      if (lowCutoffOnlyModels.length > 0) {
        clauses.push(
          zh
            ? `观测到 ${lowCutoffOnlyModels.join("、")} 偏离参考样本且未匹配到单一库内模型。`
            : `Observed divergence on ${lowCutoffOnlyModels.join(", ")} without a single close library match.`
        );
      }

      let summary: string;
      if (clauses.length === 0) {
        summary = zh
          ? "响应特征与回答稳定性正常，未观测到明显的渠道分裂迹象。"
          : "Response signatures and consistency look normal; no channel-splitting signals observed.";
      } else if (clauses.length === 1) {
        if (bothMixedAndDisp.length > 0) {
          summary =
            clauses[0] +
            (zh
              ? "可能存在多供应商路由或负载均衡，但不必然代表底层混入了不同模型。"
              : " This may reflect multi-provider routing or load balancing rather than proven mixing of different models.");
        } else if (onlyMixedModels.length > 0) {
          summary =
            clauses[0] +
            (zh
              ? "可能存在多供应商路由或渠道负载均衡，尚不能据此确认底层混入不同模型。"
              : " This may reflect multi-provider load balancing rather than mixed underlying models.");
        } else if (onlyDispModels.length > 0) {
          summary =
            clauses[0] +
            (zh
              ? "可能存在多供应商路由、参数波动或混合渠道，尚不能单凭此项确认混入不同模型。"
              : " This may reflect multi-provider routing, sampling variance, or mixed pools rather than confirmed model mixing.");
        } else if (tokenVarModels.length > 0) {
          summary =
            clauses[0] +
            (zh
              ? "可能存在动态系统提示词或跨渠道路由。"
              : " This may indicate dynamic system prompts or multi-channel routing.");
        } else {
          summary =
            clauses[0] +
            (zh
              ? "可能是未收录模型、系统提示词偏移或多渠道路由。"
              : " This could reflect an unlisted model, prompt offset, or multi-channel routing.");
        }
      } else {
        summary =
          clauses.join(zh ? "" : " ") +
          (zh
            ? "这些迹象可能反映多供应商路由、负载均衡、动态提示词或渠道波动，但不必然代表底层混入了不同模型，尚不能据此确认。"
            : " These signals may reflect multi-provider routing, load balancing, dynamic prompts, or channel variance rather than confirmed mixing of different models.");
      }
      checklist.push({
        id,
        title: zh ? "多渠道 / 路由分裂迹象" : "Multi-Channel / Routing Signals",
        status,
        summary,
        affectedModels: affected,
      });
    } else if (id === "prompt_injection") {
      const longInputs = allModelAnomalies.filter((x) => x.anomaly.code === "injected_system_prompt");
      const tokenVar = allModelAnomalies.filter((x) => x.anomaly.code === "input_token_variance");
      const leakedTag = allModelAnomalies.filter((x) => x.anomaly.code === "leaked_control_tag");
      const baseMatched = finished.filter((m) => m.status === "base_match_with_prompt_offset");
      const antiProbe = finished.filter((m) => m.status === "suspected_anti_probe");
      const affected = Array.from(
        new Set([
          ...longInputs.map((x) => x.modelId),
          ...tokenVar.map((x) => x.modelId),
          ...leakedTag.map((x) => x.modelId),
          ...baseMatched.map((m) => m.requestModelId),
          ...antiProbe.map((m) => m.requestModelId),
        ])
      );
      const status: SuspicionCheckStatus =
        antiProbe.length > 0
          ? "confirmed"
          : tokenVar.length > 0 || leakedTag.length > 0 || baseMatched.length > 0
            ? "signal"
            : longInputs.length > 0 ? "note" : "clear";
      const summary =
        antiProbe.length > 0
          ? zh
            ? `${antiProbe.map((m) => m.requestModelId).join("、")} 常规测试一致但伪装测试偏离，疑似专门应付测试题。`
            : `Standard matched while Stealth diverged on ${antiProbe.map((m) => m.requestModelId).join(", ")}.`
          : leakedTag.length > 0
            ? zh
              ? "回答中出现了非官方控制标签，可能来自中转模板。"
              : "Non-official control tags in the response may come from a relay template."
            : baseMatched.length > 0
              ? zh
                ? "伪装测试与参考样本一致，常规测试有偏移。系统提示词或参数差异可能影响结果。"
                : "Stealth matched while Standard diverged. System prompts or parameters may affect the result."
              : tokenVar.length > 0
                ? zh
                  ? "相同题目的输入 Token 数有波动，可能与系统提示词或渠道变化有关。"
                  : "Input token counts varied for identical prompts. System prompts or routing may have changed."
                : longInputs.length > 0
                  ? zh
                    ? "输入 Token 数偏高。仅凭长度无法确认系统提示词注入，本项不扣分。"
                    : "High input token counts alone do not establish prompt injection or reduce the score."
                  : zh
                    ? "未发现明显的提示词干扰或测试分歧。"
                    : "No clear signs of prompt interference or disagreement between tests.";
      checklist.push({
        id,
        title: zh ? "系统提示词与反侦察" : "System Prompt & Anti-Probe",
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
        title: zh ? "固定缓存与重复回答" : "Cached / Repetitive Replies",
        status: cacheHits.length > 0 ? "signal" : "clear",
        summary:
          cacheHits.length > 0
            ? zh
              ? `在 ${affected.join("、")} 观测到重复回答或多样性偏低：${cacheHits[0].anomaly.detail} 可能存在响应缓存或固定采样种子。`
              : `Observed repetitive replies or low color diversity on ${affected.join(", ")}: ${cacheHits[0].anomaly.detail} This may indicate response caching or locked sampling.`
            : zh
              ? "回答多样性与响应速度正常，未发现固定缓存。"
              : "Reply variety and speed look normal; no caching detected.",
        affectedModels: affected,
      });
    } else if (id === "billing_overhead") {
      const overheadHits = allModelAnomalies.filter(
        (x) =>
          x.anomaly.code === "hidden_token_overhead" ||
          x.anomaly.code === "unrequested_reasoning_traces" ||
          x.anomaly.code === "thinking_signature_size_anomaly" ||
          x.anomaly.code === "impossible_token_arithmetic" ||
          x.anomaly.code === "constant_pegged_output_tokens"
      );
      const affected = Array.from(new Set(overheadHits.map((x) => x.modelId)));
      checklist.push({
        id,
        title: zh ? "隐藏思考与输出消耗" : "Hidden Thinking & Token Usage",
        status: overheadHits.length > 0 ? "signal" : "clear",
        summary:
          overheadHits.length > 0
            ? zh
              ? `在 ${affected.join("、")} 发现额外消耗：${overheadHits[0].anomaly.detail}`
              : `Extra usage flagged on ${affected.join(", ")}: ${overheadHits[0].anomaly.detail}`
            : zh
              ? "输出 Token 与思考消耗均在正常范围内。"
              : "Output token and thinking usage stayed within normal range.",
        affectedModels: affected,
      });
    } else if (id === "unsure") {
      const swapped = finished.filter((m) => m.status === "mismatch_confirmed");
      const unattr = finished.filter((m) => m.status === "mismatch_unattributed");
      const notableAnoms = allModelAnomalies.filter(
        (x) => x.anomaly.code !== "cross_gateway_surface_drift" && x.anomaly.code !== "injected_system_prompt" &&
          x.anomaly.code !== "awq_deployment_label"
      );
      const status: SuspicionCheckStatus =
        swapped.length > 0
          ? "confirmed"
          : unattr.length > 0 || notableAnoms.length > 0
            ? "signal"
            : "clear";
      const summary =
        swapped.length > 0
          ? zh
            ? `发现 ${swapped.length} 个模型存在替换（${swapped.map((m) => m.requestModelId).join("、")}）。`
            : `Detected model swaps on ${swapped.map((m) => m.requestModelId).join(", ")}.`
          : unattr.length > 0
            ? zh
              ? `发现 ${unattr.length} 个模型异常且未归因，请查看下方详情。`
              : `Detected ${unattr.length} unattributed anomaly; see per-model cards below.`
            : notableAnoms.length > 0
              ? zh
                ? `回答与参考样本相符，但观测到渠道异常特征（${notableAnoms[0].anomaly.title}），请结合下方接口附加现象查看。`
                : `Responses match the reference, though endpoint anomalies were observed (${notableAnoms[0].anomaly.title}); check the observed notes below.`
              : zh
                ? "所选模型的回答与参考样本相符，未见明显的替换偏移或渠道分裂迹象。"
                : "Responses align with the references, with no clear substitution shift or channel-splitting signals observed.";
      checklist.push({
        id,
        title: zh ? "综合检测结论" : "Overall Summary",
        status,
        summary,
        note: status === "clear" ? thinkingNote : undefined,
        affectedModels: Array.from(
          new Set([
            ...swapped.map((m) => m.requestModelId),
            ...unattr.map((m) => m.requestModelId),
            ...(swapped.length === 0 && unattr.length === 0
              ? notableAnoms.map((x) => x.modelId)
              : []),
          ])
        ),
      });
    }
  }

  // An item may only report a verdict when the evidence it needs was actually collected.
  // Without it the honest answer is "inconclusive", never "no anomaly".
  const weightEvidence = finished.filter((m) => m.status !== "blind_completed");
  const failedCount = modelOutcomes.filter((m) => m.status === "failed").length;
  const noSampleSummary = zh
    ? insufficientCount > 0 && failedCount === 0
      ? `本次 ${insufficientCount} 个模型有效采样不足，无法判断该项。`
      : failedCount > 0 && insufficientCount > 0
        ? `本次有 ${failedCount} 个模型检测失败、${insufficientCount} 个模型有效采样不足，无法判断该项。`
        : failedCount > 0
          ? `本次 ${failedCount} 个模型全部检测失败，无法判断该项。`
          : "本次没有取得检测结果，无法判断该项。"
    : insufficientCount > 0 && failedCount === 0
      ? `Valid color samples were insufficient on ${insufficientCount} model(s), so this item cannot be judged.`
      : failedCount > 0 && insufficientCount > 0
        ? `${failedCount} model check(s) failed and ${insufficientCount} had insufficient valid samples, so this item cannot be judged.`
        : failedCount > 0
          ? `All ${failedCount} model check(s) failed, so this item cannot be judged.`
          : "No model results were collected, so this item cannot be judged.";
  const blindOnlySummary = zh
    ? "所选模型均未收录于模型库，无法比对底层模型，仅可查看接口附加现象。"
    : "None of the checked models is in the library, so only endpoint signals are available.";

  const limitedModels = weightEvidence
    .filter(m => m.scoreBreakdown?.standardScore?.reason === "coverage")
    .map(m => m.requestModelId);
  const onlyReferenceMatches = weightEvidence.length > 0 &&
    weightEvidence.every(m => m.status === "verified_match" && m.scoreBreakdown?.standardScore);
  const gatedChecklist = running
    ? checklist
    : checklist.map((item) => {
        const needsWeight = item.id === "cheap_swap" || item.id === "unsure";
        const evidence = needsWeight ? weightEvidence : finished;
        if (needsWeight && item.status === "clear" && limitedModels.length > 0) {
          return {
            ...item,
            status: "inconclusive" as const,
            summary: zh
              ? `${limitedModels.join("、")} 的可比题组有限，现有分数不足以排除相近型号替换。`
              : `Limited coverage for ${limitedModels.join(", ")}. The scores cannot rule out similar models.`,
            affectedModels: limitedModels,
            note: undefined,
          };
        }
        if (needsWeight && item.status === "clear" && onlyReferenceMatches) {
          return {
            ...item,
            summary: zh
              ? "这批回答与参考样本相符，但仅凭颜色无法排除相近型号替换。"
              : "The responses match the references. Color alone cannot rule out a switch to a similar model.",
            note: zh ? "颜色指纹也无法确认思考预算。" : "Color fingerprints cannot verify the reasoning budget either.",
          };
        }
        if (evidence.length > 0) return item;
        return {
          ...item,
          status: "inconclusive" as const,
          summary: needsWeight && finished.length > 0 ? blindOnlySummary : noSampleSummary,
          note: undefined,
        };
      });

  const accessNotes = buildNeutralAccessNotes(allModelAnomalies, locale);
  const sigFNote = buildModelsSignatureFValueAccessNote(modelOutcomes, locale);
  if (sigFNote) accessNotes.push(sigFNote);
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
    "leaked_control_tag",
    "forged_thinking_signature",
    "probe_interception_pong",
    "impossible_token_arithmetic",
    "constant_pegged_output_tokens",
    "non_canonical_anthropic_id",
    "thinking_signature_size_anomaly",
    "injected_system_prompt",
    "input_token_variance",
    "reported_model_mismatch",
    "awq_deployment_label",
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
        title: zh ? "输入 Token 数偏高" : "High input token count",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "input_token_variance") {
      notes.push({
        code,
        title: zh ? "相同题目的输入 Token 数有波动" : "Input token counts vary for identical prompts",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "leaked_control_tag") {
      notes.push({
        code,
        title: zh ? "正文漏出非官方控制标签" : "Non-Official Control Tags Leaked",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "impossible_token_arithmetic") {
      notes.push({
        code,
        title: zh ? "Token 计费算术异常" : "Impossible Token Billing Arithmetic",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "constant_pegged_output_tokens") {
      notes.push({
        code,
        title: zh ? "输出 Token 恒定锁死" : "Output Tokens Pegged to Constant",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "forged_thinking_signature") {
      notes.push({
        code,
        title: zh ? "疑似伪造 Claude 思考签名" : "Suspected Forged Claude Thinking Signature",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "probe_interception_pong") {
      notes.push({
        code,
        title: zh ? "接口拦截了测试" : "Probes Intercepted by Endpoint",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "non_canonical_anthropic_id") {
      notes.push({
        code,
        title: zh ? "Claude 响应编号异常" : "Abnormal Claude Response IDs",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "thinking_signature_size_anomaly") {
      notes.push({
        code,
        title: zh ? "存在未显示的思考消耗" : "Hidden Thinking Usage Suspected",
        detail: first.detail,
        affectedModels,
      });
    } else if (code === "awq_deployment_label") {
      notes.push({ code, title: first.title, detail: first.detail, affectedModels });
    } else if (code === "reported_model_mismatch") {
      notes.push({
        code,
        title: zh ? "接口返回的模型名不一致" : "Returned Model Name Differs",
        detail: first.detail,
        affectedModels,
      });
    } else {
      notes.push({
        code,
        // The verdict can be "verified match" while this note is shown, so the title
        // has to say what the drift does *not* mean.
        title: zh
          ? "精确色号分布略有抖动（不影响模型结论）"
          : "Exact Hex Distribution Jitter (Identity Unaffected)",
        detail: zh
          ? "精确十六进制色号出现轻微跨线路漂移（Hex JSD 偏高），但连续 RGB 色彩分布核心高度一致，通常源于跨供应商量化/推理栈或采样实现差异，不代表模型替换。"
          : "Exact hex-code frequencies drifted slightly across gateways (elevated Hex JSD), while the continuous RGB color distribution still matched. This typically reflects serving-stack or sampling differences rather than a model swap.",
        affectedModels,
      });
    }
  }

  return notes;
}

function dedupeOutcomeSamples(outcome: EasyModelOutcome): ProbeSample[] {
  const raw: ProbeSample[] = [];
  if (outcome.jointResult?.samples.length) {
    raw.push(...outcome.jointResult.samples);
  } else {
    if (outcome.standardResult?.samples.length) raw.push(...outcome.standardResult.samples);
    if (outcome.stealthResult?.samples.length) raw.push(...outcome.stealthResult.samples);
  }
  if (raw.length <= 1) return raw;
  const seen = new Set<string>();
  const out: ProbeSample[] = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    const key = s.trial_key
      ? `${s.trial_key}|${s.response_id ?? ""}|${s.rep}`
      : `idx:${i}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function isOutcomeClaudeContext(outcome: EasyModelOutcome, samples: readonly ProbeSample[]): boolean {
  const protocols = [
    outcome.standardResult?.protocolUsed,
    outcome.stealthResult?.protocolUsed,
    outcome.jointResult?.protocolUsed,
  ];
  if (protocols.some((p) => p === "anthropic-messages")) return true;
  if (samples.some((s) => Boolean(s.anthropic_telemetry))) return true;
  return isClaudeModelHint(
    outcome.requestModelId,
    outcome.plan.claimedModelId,
    outcome.standardResult?.report.claimedModelResolved?.modelId
  );
}

function buildModelsSignatureFValueAccessNote(
  modelOutcomes: readonly EasyModelOutcome[],
  locale: Locale
): NeutralAccessNote | null {
  const zh = locale === "zh-CN";
  const signedModels: Array<{
    modelId: string;
    summary: ReturnType<typeof summarizeSamplesSignatureFValues>;
  }> = [];
  const strippedModels: string[] = [];

  for (const outcome of modelOutcomes) {
    const samples = dedupeOutcomeSamples(outcome);
    if (samples.length === 0) continue;
    const summary = summarizeSamplesSignatureFValues(samples);
    if (summary.hasAnySignature) {
      signedModels.push({ modelId: outcome.requestModelId, summary });
    } else if (isOutcomeClaudeContext(outcome, samples)) {
      strippedModels.push(outcome.requestModelId);
    }
  }

  if (signedModels.length === 0 && strippedModels.length === 0) return null;

  const title = zh ? "Claude 思考签名 f 值" : "Claude Thinking Signature f-Value";

  if (signedModels.length === 1 && strippedModels.length === 0) {
    const single = signedModels[0];
    const formatted = formatSignatureFValueSummary(single.summary, locale);
    return {
      code: "anthropic_signature_f_values",
      title,
      detail: formatted.detail,
      affectedModels: [single.modelId],
    };
  }

  if (signedModels.length === 0) {
    return {
      code: "anthropic_signature_f_values",
      title,
      detail: zh
        ? "该接口未返回思考签名（签名可能已被剥离或未启用思考），无法解析 f 值。"
        : "No thinking signatures were returned by this endpoint (signatures may be stripped or thinking disabled); f-values cannot be decoded.",
      affectedModels: strippedModels,
    };
  }

  const perModelParts = signedModels.map(({ modelId, summary }) => {
    const formatted = formatSignatureFValueSummary(summary, locale);
    return zh ? `${modelId}：${formatted.compactText}` : `${modelId}: ${formatted.compactText}`;
  });
  if (strippedModels.length > 0) {
    perModelParts.push(
      zh
        ? `${strippedModels.join("、")} 未返回思考签名`
        : `${strippedModels.join(", ")} returned no thinking signatures`
    );
  }
  const anyNonOfficial = signedModels.some(
    (m) => m.summary.hasNonOfficialF1 || m.summary.forgedUuidSamples > 0
  );
  const tail = anyNonOfficial
    ? zh
      ? "Anthropic 官方 API 直连与 Vertex 实测恒为 f1=36，其余 f1 值或伪造 UUID 提示异构签发环或通道异常。"
      : "Official Anthropic API and Vertex consistently emit f1=36; other f1 values or forged UUIDs indicate a heterogeneous signing ring or channel anomaly."
    : zh
      ? "已解析模型均符合 f1=36 标准签发环特征。"
      : "All decoded models match the standard f1=36 signing ring.";

  return {
    code: "anthropic_signature_f_values",
    title,
    detail: `${perModelParts.join(zh ? "；" : "; ")}${zh ? "。" : ". "}${tail}`,
    affectedModels: [...signedModels.map((m) => m.modelId), ...strippedModels],
  };
}

function buildCompareSignatureFValueAccessNote(
  compareOutcome: EasyCompareOutcome | null | undefined,
  locale: Locale
): NeutralAccessNote | null {
  if (!compareOutcome) return null;
  const zh = locale === "zh-CN";
  const samplesA = [
    ...(compareOutcome.standardResult?.samplesA ?? []),
    ...(compareOutcome.stealthResult?.samplesA ?? []),
  ];
  const samplesB = [
    ...(compareOutcome.standardResult?.samplesB ?? []),
    ...(compareOutcome.stealthResult?.samplesB ?? []),
  ];
  if (samplesA.length === 0 && samplesB.length === 0) return null;

  const sumA = summarizeSamplesSignatureFValues(samplesA);
  const sumB = summarizeSamplesSignatureFValues(samplesB);
  const isClaudeA =
    samplesA.some((s) => Boolean(s.anthropic_telemetry)) ||
    isClaudeModelHint(samplesA[0]?.claimed_model, samplesA[0]?.reported_model);
  const isClaudeB =
    samplesB.some((s) => Boolean(s.anthropic_telemetry)) ||
    isClaudeModelHint(samplesB[0]?.claimed_model, samplesB[0]?.reported_model);

  if (!sumA.hasAnySignature && !sumB.hasAnySignature && !isClaudeA && !isClaudeB) {
    return null;
  }

  const labelA = zh ? "端点 A" : "Endpoint A";
  const labelB = zh ? "端点 B" : "Endpoint B";
  const parts: string[] = [];
  if (sumA.hasAnySignature || (isClaudeA && samplesA.length > 0)) {
    const fmtA = formatSignatureFValueSummary(sumA, locale);
    parts.push(zh ? `${labelA}：${fmtA.compactText}` : `${labelA}: ${fmtA.compactText}`);
  }
  if (sumB.hasAnySignature || (isClaudeB && samplesB.length > 0)) {
    const fmtB = formatSignatureFValueSummary(sumB, locale);
    parts.push(zh ? `${labelB}：${fmtB.compactText}` : `${labelB}: ${fmtB.compactText}`);
  }
  if (parts.length === 0) return null;

  return {
    code: "anthropic_signature_f_values",
    title: zh ? "Claude 思考签名 f 值" : "Claude Thinking Signature f-Value",
    detail: `${parts.join(zh ? "；" : "; ")}${zh ? "。" : "."}`,
    affectedModels: ["A / B"],
  };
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
