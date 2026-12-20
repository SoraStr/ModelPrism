import {
  ABG_CORE_GEOMETRY_RESCUE_MAX_EXCESS_DISPERSION,
  ABG_CORE_GEOMETRY_RESCUE_MIN_ALIGNED_RATE,
  ABG_CORE_GEOMETRY_RESCUE_MIN_GAP12,
  ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_E,
  ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_U,
  ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE,
  ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_E,
  ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_U,
  ABG_CORE_MAX_EXCESS_DISPERSION,
  ABG_CORE_MODE_CUTOFFS,
  ABG_CORE_SMALL_N_MAX_QUERY_REPS,
  ABG_CORE_SMALL_N_MAX_REF_REPS,
  ABG_CORE_SMALL_N_MIN_GAP12,
  ABG_CORE_SMALL_N_MIN_GAP_U,
  ABG_CORE_SMALL_N_MIN_SCORE,
  ABG_CORE_SMALL_N_MIN_SCORE_U,
  ABG_CORE_SMALL_N_MIN_SCORE_U_WITH_GAP,
  ABG_CORE_STEALTH_U_RESCUE_MIN_GAP12,
  ABG_CORE_STEALTH_U_RESCUE_MIN_GAP_U,
  ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE,
  ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE_U,
  buildNearestAgentBaselineNotice,
  formatModelDisplayLabel,
  getDictionary,
} from "./i18n.js";
import { loadReferenceLibrary, loadThresholds, mergeGptTiers, resolveReferenceModel } from "./library.js";
import { isSameBaseModelPair, type ModelBinding } from "./modelBinding.js";
import { isStandard60, standardScoreDeduction, standardScoreEvidence } from "./standardScore.js";
import { getPresetScheduleSpec, resolveStage2Preset } from "./prompts.js";
import {
  computeAggregateDistance,
  computeExcessDispersion,
  detectQueryAnomalies,
  energyPermutationTest,
  groupSamplesByCell,
  isHiddenTokenOverheadSample,
  median,
  rgbToHex,
  shannonEntropyBits,
  summarizeReferenceCell,
} from "./metrics.js";
import type {
  AnomalyItem,
  AttributionGateReason,
  AttributionGateResult,
  AttributionMode,
  CandidateMatch,
  CellSummary,
  CompareMode,
  CompareReport,
  CompareSamplingStats,
  CompareVerdictLevel,
  CompositeScoreAdjustment,
  CompositeScoreBreakdown,
  Locale,
  ProbeSample,
  RareColorEvidence,
  RareColorHit,
  ReferenceCell,
  ReferenceLibraryData,
  ReferenceModel,
  ScoringMode,
  Stage2Recommendation,
  StandardScoreEvidence,
  ThinkingSignatureCheckResult,
  ThresholdsData,
  VerificationReport,
  VerdictLevel,
} from "./types.js";

export const CHANNEL_PURITY_POOL_CAP = 15;

export function distanceToMatchScore(energyReg: number, tauMid: number): number {
  if (!Number.isFinite(energyReg)) return 0;
  if (energyReg <= 0) return 100;
  const safeTau = Number.isFinite(tauMid) && tauMid > 0 ? tauMid : 0.0987;
  if (energyReg <= safeTau) {
    return Math.max(68, Math.min(100, Math.round(100 - 32 * (energyReg / safeTau))));
  }
  const excess = energyReg - safeTau;
  return Math.max(0, Math.min(67, Math.round(67 * Math.exp(-5.5 * excess))));
}

/**
 * Scale-invariant color distance -> 0-100 score used as the base layer of the Composite Match Score.
 * Anchors the calibrated verdict threshold `tauMid` at 75 and the 1.35*tau suspicious boundary at ~59,
 * so genuine models land cleanly in 82-98 while swaps fall below 50 across all metric scales.
 */
export function distanceToCompositeColorScore(dist: number, tauMid: number): number {
  if (!Number.isFinite(dist)) return 0;
  if (dist <= 0) return 100;
  const safeTau = Number.isFinite(tauMid) && tauMid > 0 ? tauMid : 0.0987;
  const ratio = dist / safeTau;
  if (ratio <= 1.0) {
    return Math.max(75, Math.min(100, Math.round(100 - 25 * ratio)));
  }
  return Math.max(0, Math.min(74, Math.round(74 * Math.exp(-0.65 * (ratio - 1.0)))));
}

function severityRank(s: AnomalyItem["severity"]): number {
  return s === "critical" ? 3 : s === "warning" ? 2 : 1;
}

function mergeAnomaliesByCode(lists: readonly (readonly AnomalyItem[] | undefined)[]): AnomalyItem[] {
  const byCode = new Map<AnomalyItem["code"], AnomalyItem>();
  for (const list of lists) {
    if (!list) continue;
    for (const a of list) {
      const prev = byCode.get(a.code);
      if (!prev || severityRank(a.severity) > severityRank(prev.severity)) {
        byCode.set(a.code, a);
      }
    }
  }
  return Array.from(byCode.values());
}

function composeFinalScoreFromBase(params: {
  scoringMode: ScoringMode;
  locale: Locale;
  verdict: VerdictLevel;
  baseColorScore: number;
  primaryColorScore: number | null;
  hybridColorScore: number | null;
  anomalies: readonly AnomalyItem[];
  attributionGate?: AttributionGateResult | null;
  permutationPValue: number | null;
  signatureCheck?: ThinkingSignatureCheckResult | null;
  isQuickBudget: boolean;
  standardScore?: StandardScoreEvidence;
  extraHardCap?: { code: string; cap: number; labelZh: string; labelEn: string } | null;
  extraAdjustments?: readonly CompositeScoreAdjustment[];
}): CompositeScoreBreakdown {
  const {
    scoringMode,
    locale,
    verdict,
    baseColorScore,
    primaryColorScore,
    hybridColorScore,
    anomalies,
    attributionGate,
    permutationPValue,
    signatureCheck,
    isQuickBudget,
    extraHardCap,
    extraAdjustments,
  } = params;
  const zh = locale === "zh-CN";
  const isSelfAudit = scoringMode === "subagent_self_audit";
  const channelPenaltyCap = isSelfAudit ? 0 : CHANNEL_PURITY_POOL_CAP;
  const byCode = new Map<AnomalyItem["code"], AnomalyItem>();
  for (const a of anomalies) {
    const prev = byCode.get(a.code);
    if (!prev || severityRank(a.severity) > severityRank(prev.severity)) {
      byCode.set(a.code, a);
    }
  }

  const adjustments: CompositeScoreAdjustment[] = [...(extraAdjustments ?? [])];
  const hardCaps: Array<{ code: string; cap: number; label: string }> = [];

  // 1. Hard integrity caps (model/answer integrity)
  if (byCode.has("probe_interception_pong")) {
    hardCaps.push({
      code: "cap_probe_pong",
      cap: 15,
      label: zh ? "探针被截胡返回 pong" : "Probe intercepted with pong",
    });
  }
  if (extraHardCap) {
    hardCaps.push({
      code: extraHardCap.code,
      cap: extraHardCap.cap,
      label: zh ? extraHardCap.labelZh : extraHardCap.labelEn,
    });
  }
  // Hard dispersion / routing / replay caps apply ONLY when 1:1 verification did not pass (`verdict !== "match"`).
  // On a verified `match`, these signals remain visible as observational clues without crushing the score to 55.
  if (
    verdict !== "match" &&
    (attributionGate?.reason === "excess_dispersion" ||
      (attributionGate?.excessDispersion != null &&
        attributionGate.excessDispersion > ABG_CORE_MAX_EXCESS_DISPERSION))
  ) {
    hardCaps.push({
      code: "cap_excess_dispersion",
      cap: 55,
      label: zh ? "色彩分布超散度偏高（疑似混流）" : "Elevated color dispersion (possible mixing)",
    });
  }
  if (!isSelfAudit && verdict !== "match") {
    if (byCode.has("mixed_upstream_telemetry")) {
      hardCaps.push({
        code: "cap_mixed_upstream",
        cap: 55,
        label: zh ? "检测到混合上游遥测特征" : "Mixed upstream telemetry detected",
      });
    }
    if (byCode.has("response_caching_suspect") || byCode.has("low_entropy_replay_suspect")) {
      hardCaps.push({
        code: "cap_cache_replay",
        cap: 55,
        label: zh ? "疑似缓存或低熵重放" : "Suspected cache/low-entropy replay",
      });
    }
  }
  if (verdict === "unknown" && attributionGate && !attributionGate.passed) {
    hardCaps.push({
      code: "cap_unattributed_blind",
      cap: 58,
      label: zh ? "未通过库内归因门限" : "Below library attribution gate",
    });
  }

  let runningScore = baseColorScore;

  // 2. Statistical & cryptographic confidence bonuses (ONLY when verdict === "match" and no hard red-line cap)
  if (verdict === "match" && hardCaps.length === 0) {
    if (permutationPValue !== null && permutationPValue >= 0.25) {
      runningScore += 3;
      adjustments.push({
        code: "permutation_strong",
        category: "confidence",
        delta: 3,
        label: zh ? "置换检验高度一致" : "Permutation test strongly consistent",
      });
    } else if (permutationPValue !== null && permutationPValue >= 0.1) {
      runningScore += 1;
      adjustments.push({
        code: "permutation_consistent",
        category: "confidence",
        delta: 1,
        label: zh ? "置换检验一致" : "Permutation test consistent",
      });
    }
    if (!isSelfAudit && signatureCheck?.status === "verified_strict") {
      runningScore += 4;
      adjustments.push({
        code: "sig_verified_strict",
        category: "confidence",
        delta: 4,
        label: zh ? "1-bit 思考签名验签通过" : "1-bit thinking signature verified",
      });
    }
  }

  // Limit positive support before applying channel deductions. Re-scoring a
  // signature must use the same evidence even if the initial limit did not bind.
  const support = params.standardScore;
  const supportBinds = !!support && runningScore > support.ceiling && support.ceiling < 100;
  if (supportBinds) {
    runningScore = support.ceiling;
    const sparse = support.reason === "coverage";
    adjustments.push({
      code: sparse ? "standard60_coverage" : "standard60_color",
      category: "confidence",
      delta: 0,
      cap: support.ceiling,
      label: sparse
        ? zh ? `双方可比较题组仅 ${support.pairedCells}/20` : `Only ${support.pairedCells}/20 well-sampled groups`
        : zh ? "多组回答的颜色差异较大" : "Wide color differences across answers",
    });
  }

  // 3. Capped channel-purity deduction pool (endpoint mode ONLY; excluded in subagent self-audit)
  let channelPenaltyRaw = 0;
  let channelPenaltyApplied = 0;
  if (!isSelfAudit) {
    const channelItems: Array<{ code: string; penalty: number; label: string }> = [];

    if (
      signatureCheck?.status === "forged_uuid_signature" ||
      byCode.has("forged_thinking_signature")
    ) {
      channelItems.push({
        code: "channel_forged_signature",
        penalty: 8,
        label: zh ? "非原生思考签名（非纯官转）" : "Non-native thinking signature",
      });
    } else if (signatureCheck?.status === "ignored_by_proxy") {
      channelItems.push({
        code: "channel_signature_ignored",
        penalty: 8,
        label: zh ? "思考签名校验被代理放行" : "Thinking signature ignored by proxy",
      });
    }

    // Absolute input length alone is diagnostic. Output overhead is a separate check.
    const hiddenOverhead = byCode.get("hidden_token_overhead");
    if (hiddenOverhead && hiddenOverhead.severity !== "info") {
      channelItems.push({
        code: "channel_hidden_token_overhead",
        penalty: 5,
        label: zh ? "存在隐藏 Token 开销" : "Hidden token overhead",
      });
    }

    if (
      byCode.has("non_canonical_anthropic_id") ||
      byCode.has("thinking_signature_size_anomaly")
    ) {
      channelItems.push({
        code: "channel_telemetry_shape",
        penalty: 4,
        label: zh ? "非标准 ID 或签名体积异常" : "Non-canonical ID or signature shape",
      });
    }

    if (byCode.has("leaked_control_tag")) {
      channelItems.push({
        code: "channel_leaked_control_tag",
        penalty: 10,
        label: zh ? "正文漏出非官方控制标签" : "Leaked non-official control tags",
      });
    }

    if (byCode.has("constant_pegged_output_tokens")) {
      channelItems.push({
        code: "channel_constant_pegged_output_tokens",
        penalty: 8,
        label: zh ? "输出 Token 恒定锁死" : "Constant pegged output_tokens",
      });
    }

    if (byCode.has("reported_model_mismatch")) {
      channelItems.push({
        code: "channel_reported_model_mismatch",
        penalty: 10,
        label: zh ? "接口返回模型名冲突" : "Reported model mismatch",
      });
    }

    for (const item of channelItems) {
      channelPenaltyRaw += item.penalty;
      adjustments.push({
        code: item.code,
        category: "channel_purity",
        delta: -item.penalty,
        label: item.label,
      });
    }

    channelPenaltyApplied = Math.min(channelPenaltyCap, channelPenaltyRaw);
    if (channelPenaltyRaw > channelPenaltyCap) {
      adjustments.push({
        code: "channel_purity_pool_cap",
        category: "channel_purity",
        delta: channelPenaltyRaw - channelPenaltyCap,
        label: zh
          ? `非官转扣分池封顶（最多 -${channelPenaltyCap}）`
          : `Channel-purity cap (max -${channelPenaltyCap})`,
      });
    }
    runningScore -= channelPenaltyApplied;
  }

  // 4. Apply caps (hard integrity caps + quick-budget soft ceiling)
  let effectiveCap: number | null = supportBinds ? support.ceiling : null;
  if (hardCaps.length > 0) {
    hardCaps.sort((a, b) => a.cap - b.cap);
    const binding = hardCaps[0];
    for (const hc of hardCaps) {
      adjustments.push({
        code: hc.code,
        category: "integrity_cap",
        delta: 0,
        cap: hc.cap,
        label: hc.label,
      });
    }
    if (runningScore > binding.cap) {
      runningScore = binding.cap;
      effectiveCap = binding.cap;
    }
  } else if (
    isQuickBudget &&
    (isSelfAudit || signatureCheck?.status !== "verified_strict") &&
    runningScore > 96
  ) {
    runningScore = 96;
    effectiveCap = 96;
    adjustments.push({
      code: "cap_quick_budget",
      category: "confidence",
      delta: 0,
      cap: 96,
      label: zh ? "快速采样置信上限" : "Quick-sampling confidence cap",
    });
  }

  const visible = Math.max(0, Math.min(100, Math.round(runningScore)));
  const deduction = support ? standardScoreDeduction(visible, channelPenaltyApplied, support) : 0;
  if (support && deduction > 0) {
    if (runningScore > 100) {
      adjustments.push({
        code: "standard60_maximum",
        category: "confidence",
        delta: 0,
        cap: 100,
        label: zh ? "调整前满分" : "Maximum before adjustment",
      });
    }
    adjustments.push({
      code: "standard60_agreement",
      category: "confidence",
      delta: -deduction,
      label: standardScoreLabel(support, zh),
    });
  }
  const finalScore = visible - deduction;
  return {
    scoringMode,
    channelSignalsExcluded: isSelfAudit,
    ...(support ? { standardScore: support } : {}),
    baseColorScore,
    primaryColorScore,
    hybridColorScore,
    channelPenaltyRaw,
    channelPenaltyApplied,
    channelPenaltyCap,
    adjustments,
    effectiveCap,
    finalScore,
  };
}

function standardScoreLabel(support: StandardScoreEvidence, zh: boolean): string {
  if ("spread" in support) {
    return zh
      ? "颜色分布和重复情况对高分的支持有限"
      : "Color patterns and repetition provide limited support for a high score";
  }
  if (
    support.version === "standard60-v12" ||
    support.version === "standard60-v13" ||
    support.version === "standard60-v14" ||
    support.version === "standard60-v15" ||
    support.version === "standard60-v16"
  ) {
    return zh
      ? "部分颜色分布特征与参考样本存在差异，高分支持有限"
      : "Color distribution features differ from the reference, limiting support for a high score";
  }
  if (support.version === "standard60-v11") {
    const structDrives = support.structNormZ - 2.6 > support.normZ - 1.5;
    if (structDrives) {
      const pairPeak = Math.max(support.langDotZ, support.fmtConsistZ, support.langConsistZ);
      return support.dispZ > pairPeak
        ? zh ? "回答颜色的离散度与参考存在显著差异" : "Response color dispersion differs from the reference"
        : zh ? "跨语言或跨格式的颜色一致性与参考有偏移" : "Cross-language or cross-format color consistency shifts from the reference";
    }
    return support.reason === "exact"
      ? zh ? "局部颜色细微分布与参考有差异" : "Fine-grained color distribution differs from the reference"
      : zh ? "跨题颜色倾向与参考存在系统偏移" : "Recurring color tendency shifts across prompt groups";
  }
  if (support.version === "standard60-v5") {
    return support.reason === "exact"
      ? zh ? "局部颜色细微分布与参考有差异" : "Fine-grained color distribution differs from the reference"
      : zh ? "跨题颜色倾向与参考存在系统偏移" : "Recurring color tendency shifts across prompt groups";
  }
  return support.reason === "exact"
    ? zh ? "重复出现的颜色与参考有差异" : "Recurring colors differ from the reference"
    : zh ? "多次回答的颜色一致性有限" : "Limited consistency across color responses";
}

function matchHeadline(
  dict: ReturnType<typeof getDictionary>,
  claimed: string,
  breakdown: CompositeScoreBreakdown,
  hasSurfaceDrift: boolean,
) {
  const { standardScore, finalScore } = breakdown;
  if (standardScore?.reason === "coverage") {
    return dict.verdictHeadlines.limitedCoverage(claimed, finalScore, standardScore.pairedCells);
  }
  return hasSurfaceDrift
    ? dict.verdictHeadlines.matchWithSurfaceDrift(claimed, finalScore)
    : dict.verdictHeadlines.match(claimed, finalScore);
}

/**
 * Re-computes a VerificationReport's composite match score after a live 1-bit Anthropic
 * thinking-signature check completes (endpoint mode only; idempotent).
 */
export function applySignatureCheckToReport(
  report: VerificationReport,
  signatureCheck: ThinkingSignatureCheckResult | null | undefined
): VerificationReport {
  if (!signatureCheck || report.insufficientData || report.insufficientReference) {
    return report;
  }
  const existing = report.scoreBreakdown;
  if (!existing || existing.channelSignalsExcluded) {
    return report;
  }
  const isQuickBudget =
    report.queryStats.activeCells <= 12 && report.stageUsed !== "stage2";
  const nextBreakdown = composeFinalScoreFromBase({
    scoringMode: "endpoint",
    locale: report.locale,
    verdict: report.verdict,
    baseColorScore: existing.baseColorScore,
    standardScore: existing.standardScore,
    primaryColorScore: existing.primaryColorScore,
    hybridColorScore: existing.hybridColorScore,
    anomalies: report.anomalies,
    attributionGate: report.attributionGate,
    permutationPValue: report.permutationPValue,
    signatureCheck,
    isQuickBudget,
  });

  let headline = report.headline;
  if (report.verdict === "match" && report.claimedModelResolved) {
    const dict = getDictionary(report.locale);
    const sameBaseTopAgent =
      report.topCandidate &&
      report.topCandidate.agentEnrollment &&
      report.topCandidate.modelId !== report.claimedModelResolved.modelId &&
      report.topCandidate.agentEnrollment.baseModelId.toLowerCase() ===
        report.claimedModelResolved.modelId.toLowerCase() &&
      report.topCandidate.metrics.energy_reg <= report.claimedModelResolved.metrics.energy_reg
        ? report.topCandidate
        : null;
    const matchedCandidate = sameBaseTopAgent ?? report.claimedModelResolved;
    const hasSurfaceDrift = matchedCandidate.metrics.hex_jsd >= 0.55;
    const claimedDisplay = report.claimedModelResolved.displayNameZh
      ? report.locale === "zh-CN"
        ? report.claimedModelResolved.displayNameZh
        : report.claimedModelResolved.displayName
      : formatModelDisplayLabel(
          report.claimedModelResolved.modelId,
          report.claimedModelResolved.agentEnrollment
        );
    headline = matchHeadline(dict, claimedDisplay, nextBreakdown, hasSurfaceDrift);
  }

  return {
    ...report,
    matchScore: nextBreakdown.finalScore,
    scoreBreakdown: nextBreakdown,
    headline,
  };
}

/**
 * Synthesizes a dual-track (Standard + Stealth) composite match score for Easy Mode outcomes.
 * - `verified_match`: prefers a valid joint report, otherwise fuses both tracks without the quick cap.
 * - `base_match_with_prompt_offset`: uses Stealth base score + merged Standard/Stealth channel purity pool (max -15).
 * - `suspected_anti_probe`: enforces hard <= 45 cap for Standard/Stealth targeted evasion.
 */
export function computeDualTrackCompositeScore(params: {
  status:
    | "verified_match"
    | "base_match_with_prompt_offset"
    | "suspected_anti_probe"
    | "mismatch_confirmed"
    | "mismatch_unattributed"
    | "blind_completed";
  standardReport?: VerificationReport;
  stealthReport?: VerificationReport;
  jointReport?: VerificationReport;
  locale: Locale;
}): { score: number; breakdown: CompositeScoreBreakdown | undefined } {
  const { status, standardReport, stealthReport, jointReport, locale } = params;
  const zh = locale === "zh-CN";
  const usableStd = standardReport && !standardReport.insufficientData ? standardReport : undefined;
  const usableStl = stealthReport && !stealthReport.insufficientData ? stealthReport : undefined;
  const usableJoint = jointReport && !jointReport.insufficientData ? jointReport : undefined;
  const mergedAnomalies = mergeAnomaliesByCode([
    usableStd?.anomalies,
    usableStl?.anomalies,
    usableJoint?.anomalies,
  ]);

  if (status === "suspected_anti_probe" && usableStl) {
    const stlBase = usableStl.scoreBreakdown?.baseColorScore ?? usableStl.matchScore;
    const stdBase = usableStd?.scoreBreakdown?.baseColorScore ?? usableStd?.matchScore ?? stlBase;
    const blendedBase = Math.min(stlBase, Math.round(0.25 * stdBase + 0.75 * stlBase));
    const breakdown = composeFinalScoreFromBase({
      scoringMode: "endpoint",
      locale,
      verdict: usableStl.verdict,
      baseColorScore: blendedBase,
      primaryColorScore: usableStl.scoreBreakdown?.primaryColorScore ?? null,
      hybridColorScore: usableStl.scoreBreakdown?.hybridColorScore ?? null,
      anomalies: mergedAnomalies,
      attributionGate: usableStl.attributionGate,
      permutationPValue: usableStl.permutationPValue,
      isQuickBudget: false,
      extraHardCap: {
        code: "cap_suspected_anti_probe",
        cap: 45,
        labelZh: "常规一致但伪装跑偏（疑似定向反探测）",
        labelEn: "Standard/Stealth divergence (suspected anti-probe)",
      },
    });
    return { score: breakdown.finalScore, breakdown };
  }

  if (status === "base_match_with_prompt_offset" && usableStl) {
    const stlBase = usableStl.scoreBreakdown?.baseColorScore ?? usableStl.matchScore;
    const breakdown = composeFinalScoreFromBase({
      scoringMode: "endpoint",
      locale,
      verdict: "match",
      baseColorScore: stlBase,
      primaryColorScore: usableStl.scoreBreakdown?.primaryColorScore ?? null,
      hybridColorScore: usableStl.scoreBreakdown?.hybridColorScore ?? null,
      anomalies: mergedAnomalies,
      attributionGate: usableStl.attributionGate,
      permutationPValue: usableStl.permutationPValue,
      isQuickBudget: false,
      extraAdjustments: [
        {
          code: "dual_track_stealth_base",
          category: "dual_track",
          delta: 0,
          label: zh ? "以伪装测试确认底座，合并常规异常项" : "Base confirmed via Stealth; merged channel checks",
        },
      ],
    });
    return { score: breakdown.finalScore, breakdown };
  }

  if (status === "verified_match") {
    if (usableJoint?.scoreBreakdown) {
      return { score: usableJoint.matchScore, breakdown: usableJoint.scoreBreakdown };
    }
    if (usableStd && usableStl) {
      const stdBase = usableStd.scoreBreakdown?.baseColorScore ?? usableStd.matchScore;
      const stlBase = usableStl.scoreBreakdown?.baseColorScore ?? usableStl.matchScore;
      const blendedBase = Math.max(75, Math.round(0.55 * stdBase + 0.45 * stlBase));
      const bestP =
        usableStd.permutationPValue != null && usableStl.permutationPValue != null
          ? Math.max(usableStd.permutationPValue, usableStl.permutationPValue)
          : usableStd.permutationPValue ?? usableStl.permutationPValue;
      const breakdown = composeFinalScoreFromBase({
        scoringMode: "endpoint",
        locale,
        verdict: "match",
        baseColorScore: blendedBase,
        primaryColorScore: usableStd.scoreBreakdown?.primaryColorScore ?? null,
        hybridColorScore: usableStd.scoreBreakdown?.hybridColorScore ?? null,
        anomalies: mergedAnomalies,
        attributionGate: usableStd.attributionGate,
        permutationPValue: bestP,
        isQuickBudget: false,
      });
      return { score: breakdown.finalScore, breakdown };
    }
  }

  const primary = usableJoint ?? usableStd ?? usableStl;
  return {
    score: primary?.matchScore ?? 0,
    breakdown: primary?.scoreBreakdown,
  };
}

/**
 * Runtime-observable probe regime classification used by the ABG-Core attribution gate.
 */
export function classifyAttributionMode(
  queryCells: Record<string, CellSummary>
): AttributionMode {
  const keys = Object.keys(queryCells);
  const nCells = keys.length;
  const medReps = median(Object.values(queryCells).map((c) => c.n_valid)) ?? 0;
  const isImplicit = nCells > 0 && keys.every((k) => k.startsWith("imp_"));
  if (isImplicit) return "stealth";
  if (nCells <= 12) return "quick";
  const isMixed =
    keys.some((k) => k.startsWith("imp_")) && keys.some((k) => !k.startsWith("imp_"));
  if (isMixed && medReps < 3) return "standard";
  if (nCells >= 30 || medReps >= 5) return "deep";
  return "standard";
}

function evaluateAttributionGate(params: {
  topCandidate: CandidateMatch | null;
  secondCandidate: CandidateMatch | null;
  candidates?: readonly CandidateMatch[];
  queryCells: Record<string, CellSummary>;
  top1RefCells: Record<string, CellSummary> | undefined;
  thresholds: ThresholdsData;
  protocol: string;
}): AttributionGateResult {
  const mode = classifyAttributionMode(params.queryCells);
  const modeCutoff = ABG_CORE_MODE_CUTOFFS[mode];
  const {
    topCandidate,
    secondCandidate,
    candidates,
    queryCells,
    top1RefCells,
    thresholds,
    protocol,
  } = params;

  if (!topCandidate) {
    return {
      policy: "abg-core",
      mode,
      modeCutoff,
      passed: false,
      reason: "below_cutoff",
      refMedianN: null,
      top1ScoreU: null,
      gap12: null,
      excessDispersion: null,
    };
  }

  const sharedNs: number[] = [];
  if (top1RefCells) {
    for (const ck of Object.keys(queryCells)) {
      const rCell = top1RefCells[ck];
      if (rCell) sharedNs.push(rCell.n_valid);
    }
  }
  const refMedianN = median(sharedNs);
  const queryMedianN = median(Object.values(queryCells).map((c) => c.n_valid));

  // GPT tiers are pooled before scoring. Agent wrappers retain separate profiles.
  const rivalCandidate =
    candidates?.slice(1).find((c) => !isSameBaseModelPair(topCandidate, c)) ?? secondCandidate;

  // Use the effective joint depth (query vs top1 reference) when picking tauU so sparse 2-3 rep
  // references are not penalized against tighter Stage-2 (6v6) cutoffs.
  const gateThresh = selectThreshold(thresholds, queryCells, true, undefined, refMedianN);
  const protCutoffs = (thresholds.cutoffs as Record<string, Record<string, { tau_mid?: number }>>)[
    gateThresh.protocol
  ] ?? (thresholds.cutoffs as Record<string, Record<string, { tau_mid?: number }>>)[protocol];
  const tauU = protCutoffs?.u_reg_clipped?.tau_mid;
  const tauE = protCutoffs?.energy_reg?.tau_mid;
  const top1ScoreU =
    topCandidate.metrics.u_reg_clipped !== null && tauU !== undefined && tauU > 0
      ? distanceToMatchScore(topCandidate.metrics.u_reg_clipped, tauU)
      : null;
  const rivalScoreU =
    rivalCandidate && rivalCandidate.metrics.u_reg_clipped !== null && tauU !== undefined && tauU > 0
      ? distanceToMatchScore(rivalCandidate.metrics.u_reg_clipped, tauU)
      : null;
  const gapU =
    top1ScoreU !== null && rivalScoreU !== null ? top1ScoreU - rivalScoreU : null;
  const top1ScoreE =
    tauE !== undefined && tauE > 0
      ? distanceToMatchScore(topCandidate.metrics.energy_reg, tauE)
      : null;
  const rivalScoreE =
    rivalCandidate && tauE !== undefined && tauE > 0
      ? distanceToMatchScore(rivalCandidate.metrics.energy_reg, tauE)
      : null;
  const gapE =
    top1ScoreE !== null && rivalScoreE !== null ? top1ScoreE - rivalScoreE : null;
  const alignedRate =
    topCandidate.sharedCells > 0 && typeof topCandidate.alignedCells === "number"
      ? topCandidate.alignedCells / topCandidate.sharedCells
      : 0;

  const gap12 = rivalCandidate
    ? topCandidate.matchScore - rivalCandidate.matchScore
    : topCandidate.matchScore;

  const excessDispersion = top1RefCells
    ? computeExcessDispersion(top1RefCells, queryCells)
    : null;

  const passModeCutoff = topCandidate.matchScore >= modeCutoff;
  const hasSmallSampleSide =
    (refMedianN !== null && refMedianN <= ABG_CORE_SMALL_N_MAX_REF_REPS) ||
    (queryMedianN !== null && queryMedianN <= ABG_CORE_SMALL_N_MAX_QUERY_REPS);
  const passSmallNCore =
    hasSmallSampleSide &&
    topCandidate.matchScore >= ABG_CORE_SMALL_N_MIN_SCORE &&
    top1ScoreU !== null &&
    gap12 >= ABG_CORE_SMALL_N_MIN_GAP12 &&
    (top1ScoreU >= ABG_CORE_SMALL_N_MIN_SCORE_U ||
      (top1ScoreU >= ABG_CORE_SMALL_N_MIN_SCORE_U_WITH_GAP &&
        gapU !== null &&
        gapU >= ABG_CORE_SMALL_N_MIN_GAP_U));
  const passStealthSparseURescue =
    mode === "stealth" &&
    queryMedianN !== null &&
    queryMedianN <= ABG_CORE_SMALL_N_MAX_QUERY_REPS &&
    topCandidate.matchScore >= ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE &&
    top1ScoreU !== null &&
    top1ScoreU >= ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE_U &&
    gap12 >= ABG_CORE_STEALTH_U_RESCUE_MIN_GAP12 &&
    gapU !== null &&
    gapU >= ABG_CORE_STEALTH_U_RESCUE_MIN_GAP_U;
  const passSmallNRescue = passSmallNCore || passStealthSparseURescue;
  // Dual-geometry rescue for high-entropy models in Standard/Deep modes:
  // Exact-hex JSD has unavoidable finite-sample upward bias even under identical
  // high-entropy distributions, pushing composite scores into 84-90 despite near-zero
  // 3D U-statistic and energy distances and wide separation from #2.
  const passGeometryRescue =
    (mode === "standard" || mode === "deep") &&
    topCandidate.sharedCells >= 12 &&
    topCandidate.matchScore >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE &&
    gap12 >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP12 &&
    top1ScoreU !== null &&
    top1ScoreU >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_U &&
    gapU !== null &&
    gapU >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_U &&
    top1ScoreE !== null &&
    top1ScoreE >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_E &&
    gapE !== null &&
    gapE >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_E &&
    alignedRate >= ABG_CORE_GEOMETRY_RESCUE_MIN_ALIGNED_RATE &&
    (excessDispersion === null ||
      excessDispersion <= ABG_CORE_GEOMETRY_RESCUE_MAX_EXCESS_DISPERSION);
  const dispersionRejected =
    excessDispersion !== null && excessDispersion > ABG_CORE_MAX_EXCESS_DISPERSION;

  const candidateCleared = passModeCutoff || passSmallNRescue || passGeometryRescue;
  const passed = candidateCleared && !dispersionRejected;
  const reason: AttributionGateReason = !candidateCleared
    ? "below_cutoff"
    : dispersionRejected
      ? "excess_dispersion"
      : passModeCutoff
        ? "mode_cutoff"
        : passSmallNRescue
          ? "small_n_rescue"
          : "geometry_rescue";

  return {
    policy: "abg-core",
    mode,
    modeCutoff,
    passed,
    reason,
    refMedianN,
    top1ScoreU,
    gap12,
    excessDispersion,
  };
}

function summarizeCellMap(
  sourceCells: Record<string, ReferenceCell>
): Record<string, CellSummary> {
  const out: Record<string, CellSummary> = {};
  for (const [ck, cell] of Object.entries(sourceCells)) {
    const sum = summarizeReferenceCell(cell);
    if (sum.n_valid > 0) {
      out[ck] = sum;
    }
  }
  return out;
}

function getStandardModelCells(
  model: ReferenceModel,
  mode: "standard" | "implicit" | "both"
): Record<string, CellSummary> {
  if (mode === "implicit") {
    if (!model.implicitCells || Object.keys(model.implicitCells).length === 0) {
      return {};
    }
    return summarizeCellMap(model.implicitCells);
  }
  const sourceCells: Record<string, ReferenceCell> =
    mode === "both" ? { ...model.cells, ...(model.implicitCells ?? {}) } : model.cells;
  return summarizeCellMap(sourceCells);
}

function getCotModelCells(
  model: ReferenceModel,
  mode: "standard" | "implicit" | "both"
): Record<string, CellSummary> | null {
  const hasCotStd = Boolean(model.cotCells && Object.keys(model.cotCells).length > 0);
  const hasCotImp = Boolean(
    model.cotImplicitCells && Object.keys(model.cotImplicitCells).length > 0
  );
  const cotSource: Record<string, ReferenceCell> | null =
    mode === "both" && (hasCotStd || hasCotImp)
      ? {
          ...(hasCotStd ? model.cotCells! : model.cells),
          ...(hasCotImp ? model.cotImplicitCells! : model.implicitCells ?? {}),
        }
      : mode === "implicit" && hasCotImp
        ? model.cotImplicitCells!
        : mode === "standard" && hasCotStd
          ? model.cotCells!
          : null;
  if (!cotSource) return null;
  const cotSummarized = summarizeCellMap(cotSource);
  return Object.keys(cotSummarized).length >= 2 ? cotSummarized : null;
}

function extractQuerySwatches(queryCells: Record<string, CellSummary>): string[] {
  const anchorKeys = [
    "hex_favorite|en",
    "hex_warm|en",
    "hex_nature|en",
    "hex_ocean|en",
    "hex_calm|en",
    "hex_night|en",
    "imp_brand_primary|en",
    "imp_hero_sunset|en",
  ];
  const swatches: string[] = [];
  for (const ck of anchorKeys) {
    if (swatches.length >= 6) break;
    const cell = queryCells[ck] ?? queryCells[ck.replace("|en", "|zh")];
    if (!cell || Object.keys(cell.hex_counts).length === 0) continue;
    const top = Object.entries(cell.hex_counts).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )[0][0];
    if (!swatches.includes(top)) swatches.push(top);
  }
  if (swatches.length < 6) {
    const combined: Record<string, number> = {};
    for (const cell of Object.values(queryCells)) {
      for (const [hx, cnt] of Object.entries(cell.hex_counts)) {
        combined[hx] = (combined[hx] ?? 0) + cnt;
      }
    }
    for (const [hx] of Object.entries(combined).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )) {
      if (swatches.length >= 6) break;
      if (!swatches.includes(hx)) swatches.push(hx);
    }
  }
  return swatches;
}

function selectThreshold(
  thresholds: ThresholdsData,
  queryCells: Record<string, CellSummary>,
  useUStat: boolean,
  stage?: "stage1" | "stage2" | "auto",
  refMedianReps?: number | null
): {
  protocol: string;
  metric: "u_reg_clipped" | "energy_reg";
  tauMid: number;
  tauEnergy: number;
  tauU: number;
  tauHybrid: number;
  tauHybridReg: number;
  tauManifold: number;
  tauU0?: number;
  stageUsed: "stage1" | "stage2";
} {
  const cellKeys = Object.keys(queryCells);
  const cellCounts = Object.values(queryCells).map((c) => c.n_valid);
  const queryMedReps = median(cellCounts) ?? 0;
  const effectiveMedReps =
    refMedianReps != null && Number.isFinite(refMedianReps) && refMedianReps > 0
      ? Math.min(queryMedReps, refMedianReps)
      : queryMedReps;
  const nCells = cellCounts.length;
  const metric: "u_reg_clipped" | "energy_reg" = useUStat ? "u_reg_clipped" : "energy_reg";
  const allStealth = cellKeys.length > 0 && cellKeys.every((k) => k.startsWith("imp_"));
  const isMixedWide =
    nCells >= 30 &&
    cellKeys.some((k) => k.startsWith("imp_")) &&
    cellKeys.some((k) => !k.startsWith("imp_"));
  const stage2MinReps = allStealth || isMixedWide ? 4 : 5;
  const queryHasDeepReps = queryMedReps >= stage2MinReps;
  const effectiveHasDeepReps = effectiveMedReps >= stage2MinReps;
  const stageUsed: "stage1" | "stage2" =
    stage === "stage2" || (stage !== "stage1" && queryHasDeepReps) ? "stage2" : "stage1";

  // Select the statistical cutoff from effective joint repetition depth `min(queryMedReps, refMedianReps)`
  // so a 2- or 3-rep reference baseline is never judged against a tighter 6v6 cutoff.
  if (effectiveHasDeepReps) {
    if (nCells <= 12) {
      return {
        protocol: "B10_stage2",
        metric,
        tauMid: thresholds.cutoffs.B10_stage2[metric].tau_mid,
        tauEnergy: thresholds.cutoffs.B10_stage2.energy_reg.tau_mid,
        tauU:
          thresholds.cutoffs.B10_stage2.u_reg_clipped?.tau_mid ??
          thresholds.cutoffs.B6v6.u_reg_clipped.tau_mid,
        tauHybrid:
          thresholds.cutoffs.B10_stage2.hybrid?.tau_mid ?? thresholds.cutoffs.B6v6.hybrid.tau_mid,
        tauHybridReg:
          thresholds.cutoffs.B10_stage2.hybrid_reg?.tau_mid ??
          thresholds.cutoffs.B6v6.hybrid_reg?.tau_mid ??
          0.256,
        tauManifold:
          thresholds.cutoffs.B10_stage2.robust_manifold?.tau_mid ??
          thresholds.cutoffs.B6v6.robust_manifold?.tau_mid ??
          0.145,
        stageUsed,
      };
    }
    return {
      protocol: "B6v6",
      metric,
      tauMid: thresholds.cutoffs.B6v6[metric].tau_mid,
      tauEnergy: thresholds.cutoffs.B6v6.energy_reg.tau_mid,
      tauU: thresholds.cutoffs.B6v6.u_reg_clipped.tau_mid,
      tauHybrid: thresholds.cutoffs.B6v6.hybrid.tau_mid,
      tauHybridReg: thresholds.cutoffs.B6v6.hybrid_reg?.tau_mid ?? 0.256,
      tauManifold: thresholds.cutoffs.B6v6.robust_manifold?.tau_mid ?? 0.145,
      tauU0: thresholds.cutoffs.B6v6[metric].tau_u0,
      stageUsed,
    };
  }

  // B10_stage1 was calibrated on 6-rep reference vs 3-rep query (6v3); only apply it when the
  // reference side actually has >= 5 median reps so 2-4 rep references are judged against B3v3.
  const refSupportsB10Stage1 = refMedianReps == null || refMedianReps >= 5;
  if (nCells <= 12 && refSupportsB10Stage1) {
    return {
      protocol: "B10_stage1",
      metric,
      tauMid: thresholds.cutoffs.B10_stage1[metric].tau_mid,
      tauEnergy: thresholds.cutoffs.B10_stage1.energy_reg.tau_mid,
      tauU:
        thresholds.cutoffs.B10_stage1.u_reg_clipped?.tau_mid ??
        thresholds.cutoffs.B3v3.u_reg_clipped.tau_mid,
      tauHybrid:
        thresholds.cutoffs.B10_stage1.hybrid?.tau_mid ?? thresholds.cutoffs.B3v3.hybrid.tau_mid,
      tauHybridReg:
        thresholds.cutoffs.B10_stage1.hybrid_reg?.tau_mid ??
        thresholds.cutoffs.B3v3.hybrid_reg?.tau_mid ??
        0.303,
      tauManifold:
        thresholds.cutoffs.B10_stage1.robust_manifold?.tau_mid ??
        thresholds.cutoffs.B3v3.robust_manifold?.tau_mid ??
        0.174,
      stageUsed,
    };
  }
  return {
    protocol: "B3v3",
    metric,
    tauMid: thresholds.cutoffs.B3v3[metric].tau_mid,
    tauEnergy: thresholds.cutoffs.B3v3.energy_reg.tau_mid,
    tauU: thresholds.cutoffs.B3v3.u_reg_clipped.tau_mid,
    tauHybrid: thresholds.cutoffs.B3v3.hybrid.tau_mid,
    tauHybridReg: thresholds.cutoffs.B3v3.hybrid_reg?.tau_mid ?? 0.303,
    tauManifold: thresholds.cutoffs.B3v3.robust_manifold?.tau_mid ?? 0.174,
    tauU0: thresholds.cutoffs.B3v3[metric].tau_u0,
    stageUsed,
  };
}

function candidateEffectiveMetric(
  metrics: CandidateMatch["metrics"],
  thresh: { metric: "u_reg_clipped" | "energy_reg"; tauMid: number; tauEnergy: number }
): { metric: "u_reg_clipped" | "energy_reg"; dist: number; tau: number } {
  if (thresh.metric === "u_reg_clipped" && metrics.u_reg_clipped !== null) {
    return { metric: "u_reg_clipped", dist: metrics.u_reg_clipped, tau: thresh.tauMid };
  }
  return { metric: "energy_reg", dist: metrics.energy_reg, tau: thresh.tauEnergy };
}

/**
 * 1:N gallery attribution composite distance (lower = closer match), unscaled on the
 * canonical 1.0 = threshold basis so 1:N candidate scores live on the exact same
 * `distanceToCompositeColorScore` (tau -> 75) scale as 1:1 `baseColorScore` and blind mode.
 *
 * Preserves the D4a ranking weights:
 *   0.25 * (energy_reg / tauE) + 0.35 * (u_reg_sqrt_mean / tauU) + 0.40 * (hybrid / tauH)
 * while removing the artificial /0.72 inflation and steeper legacy score mapping that
 * previously pushed genuine high-entropy 3-rep models 13–30 pts below their 1:1 score.
 * Falls back to 0.5*E/tauE + 0.5*H/tauH when U-statistics are unavailable (n = 1).
 */
function attributionCompositeRatio(
  metrics: CandidateMatch["metrics"],
  tauEnergy: number,
  tauHybrid: number,
  tauU?: number | null
): number {
  const uSqrt = metrics.u_reg_sqrt_mean;
  if (
    uSqrt != null &&
    Number.isFinite(uSqrt) &&
    tauU != null &&
    Number.isFinite(tauU) &&
    tauU > 0
  ) {
    return (
      0.25 * (metrics.energy_reg / tauEnergy) +
      0.35 * (uSqrt / tauU) +
      0.4 * (metrics.hybrid / tauHybrid)
    );
  }
  return 0.5 * (metrics.energy_reg / tauEnergy) + 0.5 * (metrics.hybrid / tauHybrid);
}

function countAlignedCells(
  cellMetrics: readonly CandidateMatch["metrics"][],
  tauEnergy: number,
  tauHybrid: number,
  tauU: number
): number {
  let aligned = 0;
  for (const cm of cellMetrics) {
    const r =
      cm.u_reg_clipped !== null && tauU > 0
        ? 0.25 * (cm.energy_reg / tauEnergy) +
          0.35 * (cm.u_reg_clipped / tauU) +
          0.4 * (cm.hybrid / tauHybrid)
        : 0.5 * (cm.energy_reg / tauEnergy) + 0.5 * (cm.hybrid / tauHybrid);
    if (r <= 1.0) aligned += 1;
  }
  return aligned;
}

export type StandardScorePolicy = "legacy" | StandardScoreEvidence["version"];
export const DEFAULT_STANDARD_SCORE_POLICY: StandardScorePolicy = "standard60-v16";

export interface VerifyOptions {
  /** Select the endpoint main score for the standard 60-call schedule only. */
  standardScorePolicy?: StandardScorePolicy;
  /** Optional explicit RNG seed for standard60-v13/v14/v15/v16 deterministic replay/tests (independent random by default). */
  standardScoreSeed?: number;
  claimedModel: string;
  /** Optional binding between the request model ID sent to the endpoint and the claimed baseline. */
  modelBinding?: ModelBinding;
  samples: readonly ProbeSample[];
  /** Total planned calls (including failed HTTP/network requests) for accurate validity and sufficiency gating. */
  plannedCalls?: number;
  /** Failed HTTP/network calls that produced no sample. */
  failedCalls?: number;
  /** Whether a Stage-2 run scored an independent fresh confirmation batch or appended onto Stage 1. */
  stage2Mode?: "independent" | "append";
  /** Optional Stage-2 recommendation override (e.g. offline archived demo replay with 30 append samples). */
  recommendedStage2Override?: Stage2Recommendation;
  locale?: Locale;
  library?: ReferenceLibraryData;
  thresholds?: ThresholdsData;
  stage?: "stage1" | "stage2" | "auto";
  permutations?: number;
  topK?: number;
  /**
   * Composite scoring mode:
   * - `"endpoint"` (default): full API/relay audit including capped channel-purity deductions and signature checks.
   * - `"subagent_self_audit"`: excludes API channel/signature/ID/token telemetry (unavailable in host subagents).
   */
  scoringMode?: ScoringMode;
  /** Optional live 1-bit Anthropic thinking-signature check result (ignored in `subagent_self_audit`). */
  signatureCheck?: ThinkingSignatureCheckResult | null;
}

/**
 * Verify a collected ProbeSample[] against the HuePrint reference library and
 * emit a human-friendly bilingual verification report.
 */
export async function verifyEndpoint(options: VerifyOptions): Promise<VerificationReport> {
  const locale = options.locale ?? "en-US";
  const dict = getDictionary(locale);
  const library = options.library ? mergeGptTiers(options.library) : await loadReferenceLibrary();
  const thresholds = options.thresholds ?? (await loadThresholds());

  const queryCells = groupSamplesByCell(options.samples, 1.0);
  const queryCellKeys = Object.keys(queryCells);
  const hasImplicit = queryCellKeys.some((ck) => ck.startsWith("imp_"));
  const hasStandard = queryCellKeys.some((ck) => !ck.startsWith("imp_"));
  const cellMode: "standard" | "implicit" | "both" =
    hasImplicit && hasStandard ? "both" : hasImplicit ? "implicit" : "standard";
  const isImplicit = cellMode === "implicit";
  const sampleHasReasoning = (s: ProbeSample): boolean =>
    Boolean(
      s.parsed?.has_reasoning_trace ||
        s.explicit_reasoning ||
        (s.parsed?.reasoning_char_len ?? 0) > 0 ||
        (s.usage?.reasoning_tokens ?? 0) > 0 ||
        (s.anthropic_telemetry?.has_thinking_block && s.usage?.reasoning_tokens == null)
    );
  const queryHasReasoning = options.samples.some(sampleHasReasoning);

  const validSamples = options.samples.filter((s) => s.parsed?.status === "valid");
  const validWithReasoning = validSamples.filter(sampleHasReasoning).length;
  const queryCotRate =
    validSamples.length > 0 ? validWithReasoning / validSamples.length : 0;
  const eligibleRatioSamples = options.samples.filter(
    (s) => (s.raw_text ?? "").trim().length > 0 && (s.usage?.output_tokens ?? 0) > 0
  );
  const suspectedHiddenCotCount = eligibleRatioSamples.filter(isHiddenTokenOverheadSample).length;
  const hasHiddenThinkingSignal =
    eligibleRatioSamples.length > 0 &&
    suspectedHiddenCotCount >= Math.max(3, Math.ceil(eligibleRatioSamples.length * 0.08));
  // Subagent replies hide host internal reasoning tokens, and stripped-thinking relays bill high
  // output tokens without reasoning fields; evaluate both standard and cot_low baselines in both cases.
  const evaluateCotProfile =
    queryCotRate >= 0.15 ||
    hasHiddenThinkingSignal ||
    options.scoringMode === "subagent_self_audit";
  const latencies = options.samples
    .map((s) => s.latency_ms)
    .filter((v): v is number => v != null && Number.isFinite(v));

  const cellHexEntropies = queryCellKeys.map((ck) =>
    shannonEntropyBits(queryCells[ck].hex_counts)
  );
  const cellVoxelEntropies = queryCellKeys.map((ck) =>
    shannonEntropyBits(queryCells[ck].voxel_counts)
  );

  const reportedModels = Array.from(
    new Set(
      options.samples
        .map((s) => s.reported_model)
        .filter((v): v is string => Boolean(v))
    )
  );

  const completedResponses = options.samples.length;
  const failedCalls = Math.max(
    0,
    options.failedCalls ??
      (options.plannedCalls != null ? options.plannedCalls - completedResponses : 0)
  );
  const plannedCalls = Math.max(
    completedResponses + failedCalls,
    options.plannedCalls ?? completedResponses + failedCalls
  );
  const requiredRepsPerCell = plannedCalls >= 20 ? 2 : 1;
  const qualifiedCells = Object.values(queryCells).filter(
    (c) => c.n_valid >= requiredRepsPerCell
  ).length;
  const requiredMinValidResponses =
    plannedCalls >= 10 ? Math.max(6, Math.ceil(plannedCalls * 0.4)) : 2;
  const requiredMinCells =
    plannedCalls >= 100 ? 10 : plannedCalls >= 40 ? 5 : plannedCalls >= 20 ? 4 : 2;
  const requiredMinQualifiedCells =
    plannedCalls >= 100 ? 8 : plannedCalls >= 40 ? 4 : plannedCalls >= 20 ? 3 : 2;

  const queryStats = {
    plannedCalls,
    failedCalls,
    completedResponses,
    totalResponses: completedResponses,
    validResponses: validSamples.length,
    validityRate: plannedCalls > 0 ? validSamples.length / plannedCalls : 0,
    activeCells: queryCellKeys.length,
    qualifiedCells,
    requiredMinCells,
    requiredMinValidResponses,
    medianHexEntropyBits: median(cellHexEntropies),
    medianVoxelEntropyBits: median(cellVoxelEntropies),
    medianLatencyMs: median(latencies),
    signatureSwatches: extractQuerySwatches(queryCells),
    reportedModels,
  };

  const cellCounts = Object.values(queryCells).map((c) => c.n_valid);
  const canUseUStat = (median(cellCounts) ?? 0) >= 2;
  const thresh = selectThreshold(thresholds, queryCells, canUseUStat, options.stage);
  const claimedRef =
    options.modelBinding && options.modelBinding.claimedModelId === null
      ? null
      : resolveReferenceModel(library, options.claimedModel);

  const isInsufficientData =
    queryCellKeys.length < 2 ||
    validSamples.length < requiredMinValidResponses ||
    queryCellKeys.length < requiredMinCells ||
    qualifiedCells < requiredMinQualifiedCells;

  if (isInsufficientData) {
    return {
      locale,
      libraryVersion: library.version,
      verdict: "unknown",
      insufficientData: true,
      matchScore: 0,
      headline: dict.verdictHeadlines.insufficientData(),
      summary: dict.verdictSummaries.insufficientData(queryCellKeys.length, {
        plannedCalls,
        completedResponses,
        validResponses: validSamples.length,
        failedCalls,
        qualifiedCells,
      }),
      claimedModelInput: options.claimedModel,
      claimedModelResolved: null,
      ...(options.modelBinding ? { modelBinding: options.modelBinding } : {}),
      topCandidate: null,
      topCandidates: [],
      sameFamilySubstitution: false,
      sameFamilyDowngrade: false,
      sameModelVariant: false,
      recommendStage2: false,
      ...(options.stage2Mode ? { stage2Mode: options.stage2Mode } : {}),
      attributionMetric: "energy_hybrid",
      attributionConfirmed: false,
      stageUsed: thresh.stageUsed,
      thresholdUsed: {
        protocol: thresh.protocol,
        metric: thresh.metric,
        tauMid: thresh.tauMid,
        tauU0: thresh.tauU0,
      },
      permutationPValue: null,
      queryStats,
      anomalies: detectQueryAnomalies(options.samples, {
        locale,
        modelBinding: options.modelBinding,
        claimedModel: options.claimedModel,
        claimedRefId: claimedRef?.id ?? null,
        claimedAliases: claimedRef?.aliases,
        libraryModels: library.models,
        plannedCalls,
      }),
    };
  }

  const baseMinRequired = Math.max(2, Math.ceil(queryCellKeys.length * 0.4));
  const requiredMinSharedForRef =
    queryCellKeys.length >= 4
      ? Math.min(queryCellKeys.length, Math.max(baseMinRequired, requiredMinCells >= 5 ? 5 : 4))
      : Math.min(2, queryCellKeys.length);
  const requiredMinJointQualified =
    plannedCalls >= 20 && queryCellKeys.length >= 4
      ? Math.min(requiredMinQualifiedCells, 3)
      : Math.min(2, queryCellKeys.length);

  const candidates: CandidateMatch[] = [];
  const modelCellsCache = new Map<string, Record<string, CellSummary>>();
  const dualProfileSnapshots = new Map<
    string,
    {
      stdMetrics: CandidateMatch["metrics"];
      cotMetrics: CandidateMatch["metrics"];
      chosenProfile: "standard" | "cot_low";
      stdRefMedN: number | null;
      cotRefMedN: number | null;
    }
  >();
  const claimedDescriptor = claimedRef ?? { id: options.claimedModel };
  let claimedRefCoverage: { sharedCells: number; jointQualifiedCells: number } | null = null;

  const scoreProfile = (
    refCells: Record<string, CellSummary>,
    profile: "standard" | "cot_low"
  ) => {
    const refCellCount = Object.keys(refCells).length;
    if (refCellCount < 2) {
      const sharedCount = queryCellKeys.filter((ck) => Boolean(refCells[ck])).length;
      const jointQ = queryCellKeys.filter(
        (ck) =>
          (refCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell &&
          (queryCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell
      ).length;
      return { qualified: false as const, sharedCount, jointQ };
    }
    const agg = computeAggregateDistance(refCells, queryCells, {
      includeReasoningSideChannel: queryHasReasoning,
    });
    const sharedKeys = agg?.sharedCells ?? [];
    const jointQualified = sharedKeys.filter(
      (ck) =>
        (refCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell &&
        (queryCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell
    ).length;
    if (
      !agg ||
      sharedKeys.length < requiredMinSharedForRef ||
      jointQualified < requiredMinJointQualified
    ) {
      return { qualified: false as const, sharedCount: sharedKeys.length, jointQ: jointQualified };
    }
    const attrRatio = attributionCompositeRatio(
      agg.metrics,
      thresh.tauEnergy,
      thresh.tauHybrid,
      thresh.tauU
    );
    const alignedCells = countAlignedCells(
      agg.cellMetrics,
      thresh.tauEnergy,
      thresh.tauHybrid,
      thresh.tauU
    );
    return {
      qualified: true as const,
      refCells,
      profile,
      agg,
      attrRatio,
      alignedCells,
      sharedCount: sharedKeys.length,
      jointQ: jointQualified,
    };
  };

  for (const model of library.models) {
    const stdCells = getStandardModelCells(model, cellMode);
    const stdScored = scoreProfile(stdCells, "standard");

    let chosen = stdScored.qualified ? stdScored : null;
    let cotScoredQualified: typeof chosen = null;
    if (evaluateCotProfile) {
      const cotCells = getCotModelCells(model, cellMode);
      if (cotCells) {
        const cotScored = scoreProfile(cotCells, "cot_low");
        if (cotScored.qualified) {
          cotScoredQualified = cotScored;
          if (!chosen) {
            chosen = cotScored;
          } else {
            const cotCloser =
              cotScored.attrRatio < chosen.attrRatio - 1e-9 ||
              (Math.abs(cotScored.attrRatio - chosen.attrRatio) <= 1e-9 && queryCotRate >= 0.5);
            if (cotCloser) {
              chosen = cotScored;
            }
          }
        }
      }
    }
    if (hasHiddenThinkingSignal && stdScored.qualified && cotScoredQualified && chosen) {
      const stdSharedNs = stdScored.agg.sharedCells
        .map((ck) => stdScored.refCells[ck]?.n_valid)
        .filter((v): v is number => v != null);
      const cotSharedNs = cotScoredQualified.agg.sharedCells
        .map((ck) => cotScoredQualified!.refCells[ck]?.n_valid)
        .filter((v): v is number => v != null);
      dualProfileSnapshots.set(model.id, {
        stdMetrics: stdScored.agg.metrics,
        cotMetrics: cotScoredQualified.agg.metrics,
        chosenProfile: chosen.profile,
        stdRefMedN: median(stdSharedNs),
        cotRefMedN: median(cotSharedNs),
      });
    }

    if (claimedRef && model.id === claimedRef.id) {
      claimedRefCoverage = chosen
        ? { sharedCells: chosen.sharedCount, jointQualifiedCells: chosen.jointQ }
        : { sharedCells: stdScored.sharedCount, jointQualifiedCells: stdScored.jointQ };
    }
    if (!chosen) {
      continue;
    }

    const { refCells, profile: reasoningProfile, agg, attrRatio, alignedCells } = chosen;
    modelCellsCache.set(model.id, refCells);
    candidates.push({
      modelId: model.id,
      displayName: model.displayName,
      ...(model.displayNameZh ? { displayNameZh: model.displayNameZh } : {}),
      ...(model.sourceLabel ? { sourceLabel: model.sourceLabel } : {}),
      ...(model.description ? { description: model.description } : {}),
      vendor: model.vendor,
      family: model.family,
      sublineage: model.sublineage,
      signatureSwatches:
        model.signatureSwatches.length > 0
          ? model.signatureSwatches
          : extractQuerySwatches(refCells),
      sharedCells: agg.sharedCells.length,
      alignedCells,
      matchScore: distanceToCompositeColorScore(attrRatio * thresh.tauEnergy, thresh.tauEnergy),
      metrics: agg.metrics,
      sameFamilyAsClaimed: claimedRef ? model.family === claimedRef.family : false,
      sameModelVariantAsClaimed: isSameBaseModelPair(claimedDescriptor, model),
      reasoningProfile,
      ...(model.agentEnrollment ? { agentEnrollment: model.agentEnrollment } : {}),
    });
  }

  candidates.sort((a, b) => {
    const ra = attributionCompositeRatio(a.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU);
    const rb = attributionCompositeRatio(b.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU);
    return (
      ra - rb ||
      a.metrics.energy_reg - b.metrics.energy_reg ||
      a.modelId.localeCompare(b.modelId)
    );
  });

  const topK = options.topK ?? 10;
  const topCandidates = candidates.slice(0, topK);
  const topCandidate = candidates[0] ?? null;
  const secondCandidate = candidates[1] ?? null;
  const top1RefCells = topCandidate ? modelCellsCache.get(topCandidate.modelId) : undefined;
  const attributionGate = evaluateAttributionGate({
    topCandidate,
    secondCandidate,
    candidates,
    queryCells,
    top1RefCells,
    thresholds,
    protocol: thresh.protocol,
  });
  const lowNeighbors = !attributionGate.passed;
  const claimedCandidate = claimedRef
    ? candidates.find((c) => c.modelId === claimedRef.id) ?? null
    : null;

  let permutationPValue: number | null = null;
  const permTarget = claimedCandidate ?? topCandidate;
  if (permTarget && (options.permutations ?? 999) > 0) {
    const refCells = modelCellsCache.get(permTarget.modelId);
    if (refCells) {
      const perm = energyPermutationTest(
        refCells,
        queryCells,
        options.permutations ?? 999
      );
      permutationPValue = perm?.pValue ?? null;
    }
  }

  let verdict: VerdictLevel = "unknown";
  let headline = "";
  let summary = "";
  let insufficientData = false;
  let insufficientReference = false;
  let sameFamilyDowngrade = false;
  let tentativeMatch = false;
  let recommendStage2 = false;
  let attributionConfirmed = false;
  let matchScore = 0;
  const claimedRefCellsPre = claimedRef ? modelCellsCache.get(claimedRef.id) : undefined;
  const claimedSharedNsPre: number[] = [];
  if (claimedRefCellsPre) {
    for (const ck of Object.keys(queryCells)) {
      const rc = claimedRefCellsPre[ck];
      if (rc) claimedSharedNsPre.push(rc.n_valid);
    }
  }
  const claimedRefMedianNPre = median(claimedSharedNsPre);
  const claimedThresh =
    claimedRefMedianNPre !== null
      ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, claimedRefMedianNPre)
      : thresh;

  let effectiveProtocol = claimedThresh.protocol;
  let effectiveMetric: "u_reg_clipped" | "energy_reg" = claimedThresh.metric;
  let effectiveTauMid = claimedThresh.tauMid;
  let effectiveTauU0 = claimedThresh.tauU0;

  const nextStage2Preset = resolveStage2Preset(undefined, options.samples, "independent");
  const nextStage2Plan: Stage2Recommendation = options.recommendedStage2Override ?? {
    preset: nextStage2Preset,
    mode: nextStage2Preset === "stage2_confirm" ? "independent" : "append",
    calls: getPresetScheduleSpec(nextStage2Preset).expectedCalls,
  };
  let effectiveStage2Plan: Stage2Recommendation = nextStage2Plan;

  const syncEffectiveThreshold = (
    eff: { metric: "u_reg_clipped" | "energy_reg"; tau: number },
    prot = effectiveProtocol
  ) => {
    effectiveProtocol = prot;
    effectiveMetric = eff.metric;
    effectiveTauMid = eff.tau;
    const protCutoffs = (thresholds.cutoffs as Record<string, Record<string, { tau_u0?: number }>>)[
      prot
    ];
    effectiveTauU0 = protCutoffs?.[eff.metric]?.tau_u0;
  };

  const effClaimed = claimedCandidate
    ? candidateEffectiveMetric(claimedCandidate.metrics, claimedThresh)
    : null;
  if (effClaimed) {
    syncEffectiveThreshold(effClaimed, claimedThresh.protocol);
  }

  const refCellsForAnomaly = claimedCandidate
    ? modelCellsCache.get(claimedCandidate.modelId)
    : topCandidate
      ? modelCellsCache.get(topCandidate.modelId)
      : undefined;

  const anomalies = detectQueryAnomalies(options.samples, {
    locale,
    modelBinding: options.modelBinding,
    claimedModel: options.claimedModel,
    claimedRefId: claimedRef?.id ?? null,
    claimedAliases: claimedRef?.aliases,
    libraryModels: library.models,
    refCells: refCellsForAnomaly,
    queryCells,
    aggMetrics: claimedCandidate?.metrics ?? null,
    tauMid: effectiveTauMid,
    plannedCalls,
  });
  const hasRoutingOrTokenMutation = anomalies.some(
    (a) => a.code === "mixed_upstream_telemetry" || a.code === "input_token_variance"
  );

  const claimedDisplay = claimedRef
    ? claimedRef.displayNameZh
      ? locale === "zh-CN"
        ? claimedRef.displayNameZh
        : claimedRef.displayName
      : formatModelDisplayLabel(claimedRef.id, claimedRef.agentEnrollment)
    : formatModelDisplayLabel(options.claimedModel);
  const topDisplay = topCandidate
    ? topCandidate.displayNameZh
      ? locale === "zh-CN"
        ? topCandidate.displayNameZh
        : topCandidate.displayName
      : formatModelDisplayLabel(topCandidate.modelId, topCandidate.agentEnrollment)
    : null;

  let sameBaseAgentMatch: {
    dist: number;
    tau: number;
    tauHybrid: number;
    protocol: string;
    metric: "u_reg_clipped" | "energy_reg";
  } | null = null;

  if (!claimedRef || !claimedCandidate) {
    const missingStealthBaseline =
      Boolean(claimedRef) &&
      !claimedCandidate &&
      isImplicit &&
      (!claimedRef?.implicitCells || Object.keys(claimedRef.implicitCells).length < 2);

    if (missingStealthBaseline && claimedRef) {
      verdict = "unknown";
      matchScore = topCandidate ? topCandidate.matchScore : 0;
      headline = dict.verdictHeadlines.unknownStealthMissing(claimedDisplay);
      summary = dict.verdictSummaries.unknownStealthMissing(
        claimedDisplay,
        topDisplay,
        topCandidate?.matchScore ?? null,
        lowNeighbors,
        attributionGate
      );
    } else if (claimedRef) {
      verdict = "unknown";
      insufficientData = true;
      insufficientReference = true;
      recommendStage2 = false;
      matchScore = 0;
      headline = dict.verdictHeadlines.insufficientReference(claimedDisplay);
      summary = dict.verdictSummaries.insufficientReference(
        claimedDisplay,
        claimedRefCoverage?.sharedCells ?? 0,
        claimedRefCoverage?.jointQualifiedCells ?? 0,
        requiredMinJointQualified,
        Boolean(claimedRef.isCustom)
      );
    } else if (lowNeighbors) {
      const isSelfAuditMode = options.scoringMode === "subagent_self_audit";
      verdict = "unknown";
      matchScore = topCandidate ? topCandidate.matchScore : 0;
      headline = dict.verdictHeadlines.unknownModelLowNeighbors(
        claimedDisplay,
        isSelfAuditMode
      );
      summary = dict.verdictSummaries.unknownModelLowNeighbors(
        claimedDisplay,
        attributionGate,
        isSelfAuditMode
      );
    } else {
      verdict = "unknown";
      matchScore = topCandidate ? topCandidate.matchScore : 0;
      headline = dict.verdictHeadlines.unknownModel(
        claimedDisplay,
        topDisplay
      );
      summary = dict.verdictSummaries.unknownModel(
        claimedDisplay,
        topDisplay,
        topCandidate?.matchScore ?? null
      );
    }
  } else {
    const resolvedClaimed = effClaimed ?? candidateEffectiveMetric(claimedCandidate.metrics, claimedThresh);
    syncEffectiveThreshold(resolvedClaimed, claimedThresh.protocol);
    const dClaimed = resolvedClaimed.dist;
    const tau = resolvedClaimed.tau;
    matchScore = distanceToMatchScore(dClaimed, tau);

    const attrClaimed = attributionCompositeRatio(
      claimedCandidate.metrics,
      thresh.tauEnergy,
      thresh.tauHybrid,
      thresh.tauU
    );
    const attrTop = topCandidate
      ? attributionCompositeRatio(topCandidate.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU)
      : attrClaimed;
    const attrSecond = secondCandidate
      ? attributionCompositeRatio(
          secondCandidate.metrics,
          thresh.tauEnergy,
          thresh.tauHybrid,
          thresh.tauU
        )
      : Infinity;

    const claimedRefMedianN = claimedRefMedianNPre;
    let usedSmallBaselineRescue = false;

    const suspiciousCeiling = tau * 1.35;
    const topIsSameBaseAgentCluster =
      topCandidate !== null && isSameBaseModelPair(claimedRef, topCandidate);
    const topIsClaimedOrTwin =
      topCandidate !== null &&
      (topCandidate.modelId === claimedCandidate.modelId || topIsSameBaseAgentCluster);
    const hasBetterOther =
      topCandidate !== null &&
      topCandidate.modelId !== claimedCandidate.modelId &&
      !topIsSameBaseAgentCluster &&
      !claimedRef.isCustom &&
      attrTop < attrClaimed - 0.18 &&
      topCandidate.metrics.energy_reg < claimedCandidate.metrics.energy_reg &&
      topCandidate.metrics.hybrid < claimedCandidate.metrics.hybrid;

    // When a subagent self-audit checks against a bare-API claimed model, if a subagent-enrolled
    // wrapper cluster for the SAME underlying model ranks #1 and passes its strict cutoff cleanly,
    // treat it as a verified match corroborated by the same-model wrapper baseline.
    if (
      options.scoringMode === "subagent_self_audit" &&
      !claimedRef.agentEnrollment &&
      topIsSameBaseAgentCluster &&
      topCandidate
    ) {
      const topAgentCells = modelCellsCache.get(topCandidate.modelId);
      const topAgentSharedNs: number[] = [];
      if (topAgentCells) {
        for (const ck of Object.keys(queryCells)) {
          const rc = topAgentCells[ck];
          if (rc) topAgentSharedNs.push(rc.n_valid);
        }
      }
      const topAgentRefMedN = median(topAgentSharedNs);
      const topAgentThresh =
        topAgentRefMedN !== null
          ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, topAgentRefMedN)
          : thresh;
      const effTopAgent = candidateEffectiveMetric(topCandidate.metrics, topAgentThresh);
      if (effTopAgent.dist <= effTopAgent.tau) {
        sameBaseAgentMatch = {
          dist: effTopAgent.dist,
          tau: effTopAgent.tau,
          tauHybrid: topAgentThresh.tauHybrid,
          protocol: topAgentThresh.protocol,
          metric: effTopAgent.metric,
        };
      }
    }

    // Cross-wrapper guard for subagent self-audit vs bare-API baseline: heavy IDE/agent system
    // prompts can push sharp frontier models slightly past the bare-API single-scale U cutoff
    // while multi-scale cross-wrapper metrics (hybrid_reg & robust_manifold) remain aligned:
    //   (a) claimed (or its @agent: twin) ranks #1 with multi-scale alignment; OR
    //   (b) no other model passes ABG attribution (`lowNeighbors`), both hybrid_reg and
    //       robust_manifold fall strictly <= tau_mid, hex_jsd <= 0.55, and dClaimed <= 1.50*tau.
    // Mark borderline (suspicious) rather than false mismatch without loosening real swaps.
    const isSubagentCrossWrapperAligned =
      options.scoringMode === "subagent_self_audit" &&
      !claimedRef.agentEnrollment &&
      ((topIsClaimedOrTwin &&
        claimedCandidate.metrics.hybrid_reg <= claimedThresh.tauHybridReg * 1.15 &&
        claimedCandidate.metrics.robust_manifold <= claimedThresh.tauManifold * 1.15 &&
        dClaimed <= tau * 2.0) ||
        (lowNeighbors &&
          claimedCandidate.metrics.hybrid_reg <= claimedThresh.tauHybridReg &&
          claimedCandidate.metrics.robust_manifold <= claimedThresh.tauManifold &&
          claimedCandidate.metrics.hex_jsd <= 0.55 &&
          dClaimed <= tau * 1.5));

    const isSparseStealthMatchBlocked =
      isImplicit &&
      thresh.stageUsed !== "stage2" &&
      sameBaseAgentMatch === null &&
      claimedRefMedianN !== null &&
      claimedRefMedianN <= 2;

    if (
      ((dClaimed <= tau && !hasBetterOther) || sameBaseAgentMatch !== null) &&
      !isSparseStealthMatchBlocked
    ) {
      verdict = "match";
      attributionConfirmed = true;
      const matchDist = sameBaseAgentMatch ? sameBaseAgentMatch.dist : dClaimed;
      const matchTau = sameBaseAgentMatch ? sameBaseAgentMatch.tau : tau;
      if (sameBaseAgentMatch) {
        syncEffectiveThreshold(
          { metric: sameBaseAgentMatch.metric, tau: sameBaseAgentMatch.tau },
          sameBaseAgentMatch.protocol
        );
        matchScore = distanceToMatchScore(matchDist, matchTau);
      }
      const matchedCandidate = sameBaseAgentMatch && topCandidate ? topCandidate : claimedCandidate;
      const hasSurfaceDrift = matchedCandidate.metrics.hex_jsd >= 0.55;
      headline = hasSurfaceDrift
        ? dict.verdictHeadlines.matchWithSurfaceDrift(claimedDisplay, matchScore)
        : dict.verdictHeadlines.match(claimedDisplay, matchScore);
      summary = hasSurfaceDrift
        ? dict.verdictSummaries.matchWithSurfaceDrift(
            claimedDisplay,
            matchDist,
            matchTau,
            matchedCandidate.metrics.hex_jsd
          )
        : dict.verdictSummaries.match(claimedDisplay, matchDist, matchTau, permutationPValue);
    } else if (dClaimed <= tau && !hasBetterOther && isSparseStealthMatchBlocked) {
      // Hard constraint: single-round Stealth against a sparse implicit reference (refMedianN <= 2)
      // must never issue a green-light `match`. Cap at tentative match (`suspicious`) and prompt
      // explicit probes to confirm.
      verdict = "suspicious";
      tentativeMatch = true;
      attributionConfirmed = false;
      recommendStage2 = true;
      if (!options.recommendedStage2Override && Object.keys(claimedRef.cells ?? {}).length >= 5) {
        effectiveStage2Plan = {
          preset: "standard",
          mode: "append",
          calls: getPresetScheduleSpec("standard").expectedCalls,
        };
      }
      headline = dict.verdictHeadlines.stealthTentativeMatch(claimedDisplay);
      summary = dict.verdictSummaries.stealthTentativeMatch(
        claimedDisplay,
        dClaimed,
        tau,
        claimedRefMedianN,
        effectiveStage2Plan
      );
    } else if (dClaimed <= suspiciousCeiling || (dClaimed <= tau && hasBetterOther)) {
      verdict = "suspicious";
      recommendStage2 = thresh.stageUsed === "stage1";
      if (lowNeighbors) {
        sameFamilyDowngrade = false;
        attributionConfirmed = false;
        if (
          attributionGate.reason !== "excess_dispersion" &&
          attributionGate.excessDispersion !== null &&
          attributionGate.excessDispersion <= 0.02 &&
          !hasRoutingOrTokenMutation
        ) {
          headline = dict.verdictHeadlines.suspiciousTightUnlisted(claimedDisplay);
          summary = dict.verdictSummaries.suspiciousTightUnlisted(
            claimedDisplay,
            dClaimed,
            tau,
            attributionGate.modeCutoff,
            attributionGate.excessDispersion,
            recommendStage2,
            nextStage2Plan
          );
        } else {
          headline = dict.verdictHeadlines.suspiciousLowNeighbors(claimedDisplay);
          summary = dict.verdictSummaries.suspiciousLowNeighbors(
            claimedDisplay,
            dClaimed,
            tau,
            recommendStage2,
            attributionGate,
            nextStage2Plan
          );
        }
      } else {
        headline = dict.verdictHeadlines.suspicious(
          claimedDisplay,
          topDisplay ?? claimedDisplay
        );
        summary = dict.verdictSummaries.suspicious(
          claimedDisplay,
          dClaimed,
          tau,
          topDisplay ?? claimedDisplay,
          recommendStage2,
          nextStage2Plan
        );
      }
    } else if (isSubagentCrossWrapperAligned) {
      verdict = "suspicious";
      usedSmallBaselineRescue = true;
      recommendStage2 = false;
      attributionConfirmed = false;
      headline = dict.verdictHeadlines.suspiciousSubagentWrapperDrift(claimedDisplay);
      summary = dict.verdictSummaries.suspiciousSubagentWrapperDrift(
        claimedDisplay,
        dClaimed,
        tau,
        claimedCandidate.metrics.hybrid_reg,
        claimedThresh.tauHybridReg,
        claimedCandidate.metrics.robust_manifold,
        claimedThresh.tauManifold,
        topDisplay ?? claimedDisplay,
        topIsClaimedOrTwin
      );
    } else if (
      claimedRefMedianN !== null &&
      claimedRefMedianN <= 3 &&
      topCandidate !== null &&
      topIsClaimedOrTwin &&
      claimedCandidate.metrics.hex_jsd <= 0.55 &&
      dClaimed <= tau * 1.6
    ) {
      verdict = "suspicious";
      usedSmallBaselineRescue = true;
      recommendStage2 = thresh.stageUsed === "stage1";
      attributionConfirmed = false;
      headline = dict.verdictHeadlines.suspicious(claimedDisplay, claimedDisplay);
      summary = dict.verdictSummaries.suspiciousSmallBaselineTop1(
        claimedDisplay,
        dClaimed,
        tau,
        claimedCandidate.metrics.hex_jsd,
        claimedRefMedianN,
        recommendStage2,
        nextStage2Plan
      );
    } else {
      verdict = "mismatch";
      const otherTop =
        topCandidate !== null &&
        topCandidate.modelId !== claimedCandidate.modelId &&
        !topIsSameBaseAgentCluster;
      const confirmedSwap =
        !lowNeighbors &&
        otherTop &&
        (attributionGate.reason === "small_n_rescue" ||
          attributionGate.reason === "geometry_rescue" ||
          (thresh.stageUsed === "stage1"
            ? topCandidate.metrics.energy_reg <= thresh.tauEnergy * 1.05 &&
              topCandidate.metrics.hybrid <= thresh.tauHybrid * 1.15 &&
              (attrSecond - attrTop >= 0.045 || topCandidate.metrics.energy_reg <= thresh.tauEnergy * 0.75)
            : topCandidate.metrics.energy_reg <= thresh.tauEnergy * 1.15 &&
              topCandidate.metrics.hybrid <= thresh.tauHybrid * 1.25));

      if (lowNeighbors) {
        attributionConfirmed = false;
        sameFamilyDowngrade = false;
        recommendStage2 = thresh.stageUsed === "stage1";
        const hasStrongNearClue =
          otherTop &&
          topCandidate !== null &&
          attributionGate.reason !== "excess_dispersion" &&
          (attributionGate.excessDispersion === null || attributionGate.excessDispersion <= 0.04) &&
          (attributionGate.gap12 ?? 0) >= 7 &&
          ((attributionGate.top1ScoreU ?? 0) >= 68 ||
            (topCandidate.matchScore >= 75 && topCandidate.sameFamilyAsClaimed));
        if (hasStrongNearClue && topCandidate) {
          headline = dict.verdictHeadlines.mismatchNearNeighborClue(
            claimedDisplay,
            topDisplay!
          );
          summary = dict.verdictSummaries.mismatchNearNeighborClue(
            claimedDisplay,
            dClaimed,
            tau,
            topDisplay!,
            topCandidate.matchScore,
            attributionGate.gap12 ?? 0,
            attributionGate.modeCutoff,
            topCandidate.sameFamilyAsClaimed,
            recommendStage2,
            nextStage2Plan
          );
        } else if (
          attributionGate.reason !== "excess_dispersion" &&
          attributionGate.excessDispersion !== null &&
          attributionGate.excessDispersion <= 0.02 &&
          !hasRoutingOrTokenMutation
        ) {
          headline = dict.verdictHeadlines.mismatchTightUnlisted(claimedDisplay);
          summary = dict.verdictSummaries.mismatchTightUnlisted(
            claimedDisplay,
            dClaimed,
            tau,
            attributionGate.modeCutoff,
            attributionGate.excessDispersion,
            recommendStage2,
            nextStage2Plan
          );
        } else {
          headline = dict.verdictHeadlines.mismatchLowNeighbors(claimedDisplay);
          summary = dict.verdictSummaries.mismatchLowNeighbors(
            claimedDisplay,
            dClaimed,
            tau,
            recommendStage2,
            attributionGate,
            nextStage2Plan
          );
        }
      } else if (confirmedSwap && topCandidate) {
        attributionConfirmed = true;
        recommendStage2 = thresh.stageUsed === "stage1";
        sameFamilyDowngrade =
          !claimedRef.isSingleton && topCandidate.family === claimedRef.family;
        headline = sameFamilyDowngrade
          ? dict.verdictHeadlines.mismatchDowngrade(claimedDisplay, topDisplay!)
          : dict.verdictHeadlines.mismatchSwap(claimedDisplay, topDisplay!);
        summary = sameFamilyDowngrade
          ? dict.verdictSummaries.mismatchDowngrade(
              claimedDisplay,
              topDisplay!,
              claimedRef.family,
              dClaimed,
              topCandidate.metrics.energy_reg,
              recommendStage2,
              nextStage2Plan
            )
          : dict.verdictSummaries.mismatchSwap(
              claimedDisplay,
              topDisplay!,
              topCandidate.matchScore,
              dClaimed,
              topCandidate.metrics.energy_reg,
              recommendStage2,
              nextStage2Plan
            );
      } else if (thresh.stageUsed === "stage1" && otherTop && topCandidate) {
        recommendStage2 = true;
        headline = dict.verdictHeadlines.mismatchTentative(claimedDisplay);
        summary = dict.verdictSummaries.mismatchTentative(
          claimedDisplay,
          dClaimed,
          tau,
          topDisplay!,
          nextStage2Plan
        );
      } else {
        recommendStage2 = thresh.stageUsed === "stage1";
        headline = dict.verdictHeadlines.mismatchUnknown(claimedDisplay);
        summary = dict.verdictSummaries.mismatchNoMatch(claimedDisplay, dClaimed, tau);
      }
    }

    if (
      isImplicit &&
      verdict !== "match" &&
      !tentativeMatch &&
      claimedRefMedianN !== null &&
      claimedRefMedianN <= 3
    ) {
      summary += dict.verdictSummaries.stealthSmallBaselineHint(claimedDisplay, claimedRefMedianN);
    } else if (
      !isImplicit &&
      !usedSmallBaselineRescue &&
      verdict !== "match" &&
      claimedRefMedianN !== null &&
      claimedRefMedianN <= 3 &&
      topCandidate?.modelId === claimedCandidate.modelId
    ) {
      summary += dict.verdictSummaries.standardSmallBaselineHint(claimedDisplay, claimedRefMedianN);
    }
  }

  const hiddenOverheadAnomaly = anomalies.find((a) => a.code === "hidden_token_overhead");
  if (hiddenOverheadAnomaly && !insufficientData && !insufficientReference) {
    const dualTargetId = claimedCandidate?.modelId ?? topCandidate?.modelId ?? null;
    const dualLabel = claimedCandidate
      ? claimedDisplay
      : topDisplay;
    if (dualTargetId && dualLabel) {
      const snap = dualProfileSnapshots.get(dualTargetId);
      let dualHint: string;
      if (snap) {
        const stdT =
          snap.stdRefMedN !== null
            ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, snap.stdRefMedN)
            : thresh;
        const cotT =
          snap.cotRefMedN !== null
            ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, snap.cotRefMedN)
            : thresh;
        const effStd = candidateEffectiveMetric(snap.stdMetrics, stdT);
        const effCot = candidateEffectiveMetric(snap.cotMetrics, cotT);
        dualHint = dict.verdictSummaries.dualBaselineHiddenCotHint(
          dualLabel,
          effStd.dist,
          distanceToMatchScore(effStd.dist, effStd.tau),
          effCot.dist,
          distanceToMatchScore(effCot.dist, effCot.tau),
          snap.chosenProfile
        );
      } else {
        dualHint = dict.verdictSummaries.dualBaselineHiddenCotNoRefHint(dualLabel);
      }
      summary += dualHint;
      hiddenOverheadAnomaly.detail += dualHint;
    }
  }

  const scoringMode: ScoringMode = options.scoringMode ?? "endpoint";
  const rawColorMatchScore = matchScore;
  let scoreBreakdown: CompositeScoreBreakdown | undefined;

  if (!insufficientData && !insufficientReference) {
    let baseColorScore = 0;
    let primaryColorScore: number | null = null;
    let hybridColorScore: number | null = null;

    if (claimedRef && claimedCandidate) {
      const useMatchedTopAgent = sameBaseAgentMatch !== null && topCandidate !== null;
      const scoreTarget = useMatchedTopAgent && topCandidate ? topCandidate : claimedCandidate;
      const resolvedClaimed = useMatchedTopAgent
        ? { metric: effectiveMetric, dist: scoreTarget.metrics[effectiveMetric] ?? scoreTarget.metrics.energy_reg, tau: effectiveTauMid }
        : effClaimed ?? candidateEffectiveMetric(claimedCandidate.metrics, claimedThresh);
      primaryColorScore = distanceToCompositeColorScore(resolvedClaimed.dist, resolvedClaimed.tau);
      hybridColorScore = distanceToCompositeColorScore(
        scoreTarget.metrics.hybrid,
        useMatchedTopAgent && sameBaseAgentMatch ? sameBaseAgentMatch.tauHybrid : claimedThresh.tauHybrid
      );
      baseColorScore = Math.round(0.7 * primaryColorScore + 0.3 * hybridColorScore);
      if (verdict === "match") {
        baseColorScore = Math.max(75, baseColorScore);
      } else if (verdict === "suspicious") {
        baseColorScore = Math.max(55, Math.min(74, baseColorScore));
      } else if (verdict === "mismatch") {
        baseColorScore = Math.min(58, baseColorScore);
      }
    } else if (topCandidate) {
      const attrTop = attributionCompositeRatio(
        topCandidate.metrics,
        thresh.tauEnergy,
        thresh.tauHybrid,
        thresh.tauU
      );
      primaryColorScore = distanceToCompositeColorScore(
        topCandidate.metrics.energy_reg,
        thresh.tauEnergy
      );
      hybridColorScore = distanceToCompositeColorScore(
        topCandidate.metrics.hybrid,
        thresh.tauHybrid
      );
      baseColorScore = distanceToCompositeColorScore(
        attrTop * thresh.tauEnergy,
        thresh.tauEnergy
      );
    }

    const isQuickBudget = queryCellKeys.length <= 12 && thresh.stageUsed !== "stage2";
    const scoreRef = claimedCandidate && modelCellsCache.get(claimedCandidate.modelId);
    const policy = options.standardScorePolicy ?? DEFAULT_STANDARD_SCORE_POLICY;
    const standardScore =
      policy !== "legacy" &&
      scoringMode === "endpoint" && verdict === "match" &&
      thresh.stageUsed === "stage1" && effectiveProtocol === "B3v3" &&
      scoreRef && !claimedCandidate?.agentEnrollment && !sameBaseAgentMatch &&
      !anomalies.some(a => a.code === "probe_interception_pong") &&
      isStandard60(options.samples, plannedCalls)
        ? standardScoreEvidence(
            queryCells,
            scoreRef,
            policy,
            options.standardScoreSeed != null ? { seed: options.standardScoreSeed } : undefined,
          )
        : undefined;
    scoreBreakdown = composeFinalScoreFromBase({
      standardScore,
      scoringMode,
      locale,
      verdict,
      baseColorScore,
      primaryColorScore,
      hybridColorScore,
      anomalies,
      attributionGate,
      permutationPValue,
      signatureCheck: scoringMode === "endpoint" ? options.signatureCheck : null,
      isQuickBudget,
    });
    matchScore = scoreBreakdown.finalScore;

    if (verdict === "match" && claimedRef && claimedCandidate) {
      const matchedCandidate =
        sameBaseAgentMatch !== null && topCandidate ? topCandidate : claimedCandidate;
      const hasSurfaceDrift = matchedCandidate.metrics.hex_jsd >= 0.55;
      headline = matchHeadline(dict, claimedDisplay, scoreBreakdown, hasSurfaceDrift);
    }
  }

  const corroboratedModelId =
    insufficientData
      ? null
      : verdict === "match" && claimedRef
        ? claimedRef.id
        : verdict === "mismatch" && attributionConfirmed && topCandidate
          ? topCandidate.modelId
          : verdict === "unknown" && attributionGate.passed && topCandidate
            ? topCandidate.modelId
            : null;
  const rareColorEvidence = findRareColorEvidence({
    library,
    samples: options.samples,
    corroboratedModelId,
  });
  const nearestAgentBaselineNotice = buildNearestAgentBaselineNotice(candidates, locale, {
    scoringMode,
  });

  return {
    locale,
    libraryVersion: library.version,
    verdict,
    matchScore,
    rawColorMatchScore,
    ...(scoreBreakdown ? { scoreBreakdown } : {}),
    headline,
    summary,
    claimedModelInput: options.claimedModel,
    claimedModelResolved: claimedCandidate,
    ...(options.modelBinding ? { modelBinding: options.modelBinding } : {}),
    topCandidate,
    topCandidates,
    insufficientData,
    ...(insufficientReference ? { insufficientReference: true } : {}),
    ...(tentativeMatch ? { tentativeMatch: true } : {}),
    sameFamilySubstitution: sameFamilyDowngrade,
    sameFamilyDowngrade,
    sameModelVariant: false,
    recommendStage2,
    ...(recommendStage2 ? { recommendedStage2: effectiveStage2Plan } : {}),
    ...(options.stage2Mode ? { stage2Mode: options.stage2Mode } : {}),
    attributionMetric: "energy_hybrid",
    attributionConfirmed,
    attributionGate,
    reasoningProfileUsed: (claimedCandidate ?? topCandidate)?.reasoningProfile ?? "standard",
    observedCotRate: Number(queryCotRate.toFixed(4)),
    stageUsed: thresh.stageUsed,
    thresholdUsed: {
      protocol: effectiveProtocol,
      metric: effectiveMetric,
      tauMid: effectiveTauMid,
      tauU0: effectiveTauU0,
    },
    permutationPValue,
    queryStats,
    anomalies,
    ...(rareColorEvidence ? { rareColorEvidence } : {}),
    ...(nearestAgentBaselineNotice ? { nearestAgentBaselineNotice } : {}),
  };
}

export interface CompareOptions {
  samplesA: readonly ProbeSample[];
  samplesB: readonly ProbeSample[];
  /** Same-gateway re-check (energy / U-stat) vs. cross-provider comparison (S2-calibrated hybrid distance). */
  compareMode?: CompareMode;
  plannedCallsA?: number;
  failedCallsA?: number;
  plannedCallsB?: number;
  failedCallsB?: number;
  locale?: Locale;
  thresholds?: ThresholdsData;
  permutations?: number;
}

function selectCrossProviderHybridCutoff(
  thresholds: ThresholdsData,
  minMedianReps: number,
  nShared: number
): { tauMid: number; tauDrift: number } {
  const cut = thresholds.cutoffs;
  const pair =
    minMedianReps >= 5
      ? nShared <= 12
        ? cut.S2_cross_provider_10x6?.hybrid ?? { tau_mid: 0.455, tau_drift: 0.523 }
        : cut.S2_cross_provider_6v6?.hybrid ?? { tau_mid: 0.441, tau_drift: 0.507 }
      : nShared <= 12
        ? cut.S2_cross_provider_10x3?.hybrid ?? { tau_mid: 0.5, tau_drift: 0.575 }
        : cut.S2_cross_provider_3v3?.hybrid ?? { tau_mid: 0.519, tau_drift: 0.597 };
  return {
    tauMid: pair.tau_mid,
    tauDrift: pair.tau_drift ?? pair.tau_mid * 1.15,
  };
}

/**
 * Compare two endpoint sample snapshots (e.g. A/B or before/after drift detection).
 */
export async function compareEndpoints(options: CompareOptions): Promise<CompareReport> {
  const locale = options.locale ?? "en-US";
  const compareMode: CompareMode = options.compareMode ?? "same_gateway";
  const dict = getDictionary(locale);
  const thresholds = options.thresholds ?? (await loadThresholds());

  const cellsA = groupSamplesByCell(options.samplesA, 1.0);
  const cellsB = groupSamplesByCell(options.samplesB, 1.0);
  const agg = computeAggregateDistance(cellsA, cellsB);

  const completedResponsesA = options.samplesA.length;
  const failedCallsA = Math.max(
    0,
    options.failedCallsA ??
      (options.plannedCallsA != null ? options.plannedCallsA - completedResponsesA : 0)
  );
  const plannedCallsA = Math.max(
    completedResponsesA + failedCallsA,
    options.plannedCallsA ?? completedResponsesA + failedCallsA
  );
  const validResponsesA = options.samplesA.filter((s) => s.parsed?.status === "valid").length;

  const completedResponsesB = options.samplesB.length;
  const failedCallsB = Math.max(
    0,
    options.failedCallsB ??
      (options.plannedCallsB != null ? options.plannedCallsB - completedResponsesB : 0)
  );
  const plannedCallsB = Math.max(
    completedResponsesB + failedCallsB,
    options.plannedCallsB ?? completedResponsesB + failedCallsB
  );
  const validResponsesB = options.samplesB.filter((s) => s.parsed?.status === "valid").length;

  const maxPlanned = Math.max(plannedCallsA, plannedCallsB);
  const requiredReps = maxPlanned >= 20 ? 2 : 1;
  const sharedKeys = agg?.sharedCells ?? [];
  const nShared = sharedKeys.length;
  const qualifiedSharedCells = sharedKeys.filter(
    (ck) => (cellsA[ck]?.n_valid ?? 0) >= requiredReps && (cellsB[ck]?.n_valid ?? 0) >= requiredReps
  ).length;

  const samplingStats: CompareSamplingStats = {
    plannedCallsA,
    completedResponsesA,
    validResponsesA,
    failedCallsA,
    plannedCallsB,
    completedResponsesB,
    validResponsesB,
    failedCallsB,
    sharedCells: nShared,
    qualifiedSharedCells,
  };

  const minMedianReps =
    sharedKeys.length > 0
      ? Math.min(
          median(sharedKeys.map((ck) => cellsA[ck].n_valid)) ?? 0,
          median(sharedKeys.map((ck) => cellsB[ck].n_valid)) ?? 0
        )
      : Math.min(
          median(Object.values(cellsA).map((c) => c.n_valid)) ?? 0,
          median(Object.values(cellsB).map((c) => c.n_valid)) ?? 0
        );
  const canUseUStat = minMedianReps >= 2 && agg?.metrics.u_reg_clipped !== null;
  const metricKey = canUseUStat ? "u_reg_clipped" : "energy_reg";
  const sameGatewayTauMid =
    minMedianReps >= 5
      ? nShared <= 12
        ? thresholds.cutoffs.B10_stage2[metricKey].tau_mid
        : thresholds.cutoffs.B6v6[metricKey].tau_mid
      : nShared <= 12
        ? thresholds.cutoffs.B10_stage1[metricKey].tau_mid
        : thresholds.cutoffs.B3v3[metricKey].tau_mid;
  const crossProviderCut = selectCrossProviderHybridCutoff(thresholds, minMedianReps, nShared);
  const initialTauMid =
    compareMode === "cross_provider" ? crossProviderCut.tauMid : sameGatewayTauMid;

  const minValidA = plannedCallsA >= 10 ? Math.max(6, Math.ceil(plannedCallsA * 0.4)) : 2;
  const minValidB = plannedCallsB >= 10 ? Math.max(6, Math.ceil(plannedCallsB * 0.4)) : 2;
  const minSharedCells = maxPlanned >= 100 ? 10 : maxPlanned >= 40 ? 5 : maxPlanned >= 20 ? 4 : 2;
  const minQualifiedShared =
    maxPlanned >= 100 ? 8 : maxPlanned >= 40 ? 4 : maxPlanned >= 20 ? 3 : 2;

  const isInsufficientCompare =
    !agg ||
    nShared < 2 ||
    validResponsesA < minValidA ||
    validResponsesB < minValidB ||
    nShared < minSharedCells ||
    qualifiedSharedCells < minQualifiedShared;

  if (isInsufficientCompare) {
    return {
      locale,
      compareMode,
      verdict: "insufficient_data",
      similarityScore: 0,
      headline: dict.compareHeadlines.insufficient_data(),
      summary: dict.compareSummaries.insufficient_data(nShared, samplingStats),
      sharedCells: nShared,
      metrics: agg?.metrics ?? {
        robust_manifold: 1,
        hybrid: 1,
        hybrid_reg: 1,
        soft_voxel_jsd: 1,
        energy_reg: 1,
        voxel_jsd: 1,
        hex_jsd: 1,
        energy_norm: 1,
        energy_raw: 100,
        w2_norm: 1,
        w2_raw: 100,
        w2_centroid: 100,
        w2_cov: 0,
        side_jsd: 1,
        u_e2: null,
        u_reg_signed: null,
        u_reg_clipped: null,
      },
      permutationPValue: null,
      thresholdTauMid: initialTauMid,
      thresholdDriftMax:
        compareMode === "cross_provider" ? crossProviderCut.tauDrift : initialTauMid * 1.5,
      thresholdMetric: compareMode === "cross_provider" ? "hybrid" : metricKey,
      samplingStats,
      anomalies: [],
    };
  }

  const perm =
    (options.permutations ?? 999) > 0
      ? energyPermutationTest(cellsA, cellsB, options.permutations ?? 999)
      : null;
  const pVal = perm?.pValue ?? null;

  let effMetricKey: "u_reg_clipped" | "energy_reg" | "hybrid";
  let distPrimary: number;
  let effTauMid: number;
  let driftMax: number;

  if (compareMode === "cross_provider") {
    effMetricKey = "hybrid";
    distPrimary = agg.metrics.hybrid;
    effTauMid = crossProviderCut.tauMid;
    driftMax = crossProviderCut.tauDrift;
  } else {
    effMetricKey =
      metricKey === "u_reg_clipped" && agg.metrics.u_reg_clipped !== null
        ? "u_reg_clipped"
        : "energy_reg";
    distPrimary =
      effMetricKey === "u_reg_clipped" && agg.metrics.u_reg_clipped !== null
        ? agg.metrics.u_reg_clipped
        : agg.metrics.energy_reg;
    effTauMid =
      effMetricKey === "u_reg_clipped"
        ? sameGatewayTauMid
        : minMedianReps >= 5
          ? nShared <= 12
            ? thresholds.cutoffs.B10_stage2.energy_reg.tau_mid
            : thresholds.cutoffs.B6v6.energy_reg.tau_mid
          : nShared <= 12
            ? thresholds.cutoffs.B10_stage1.energy_reg.tau_mid
            : thresholds.cutoffs.B3v3.energy_reg.tau_mid;
    driftMax = effTauMid * 1.5;
  }

  const rawSimilarityScore = distanceToMatchScore(distPrimary, effTauMid);
  // S2 used the bilingual 20-cell explicit battery, six repetitions per side.
  // Extra languages or implicit prompts cannot make shallow sampling conclusive.
  const lowBudgetScreening = compareMode === "cross_provider" && (
    nShared !== 20 ||
    minMedianReps < 6 ||
    qualifiedSharedCells !== 20 ||
    !sharedKeys.every((key) => /^(?:hex_(?:random|favorite|warm|nature|ocean|calm|night)|rgb_(?:random|favorite|warm))\|(en|zh)$/.test(key))
  );
  const sameGatewayTauHybrid =
    minMedianReps >= 5 ? thresholds.cutoffs.B6v6.hybrid.tau_mid : thresholds.cutoffs.B3v3.hybrid.tau_mid;
  const sameGatewayHybridCap = sameGatewayTauHybrid * 1.3;

  let verdict: CompareVerdictLevel;
  if (
    compareMode === "cross_provider"
      ? distPrimary <= effTauMid
      : distPrimary <= effTauMid && agg.metrics.hybrid <= sameGatewayHybridCap
  ) {
    verdict = "same_model";
  } else if (distPrimary <= driftMax) {
    verdict = "drifted";
  } else {
    verdict = "different_model";
  }

  let similarityScore: number;
  if (verdict === "same_model") {
    similarityScore = distanceToCompositeColorScore(distPrimary, effTauMid);
    if (pVal !== null && pVal >= 0.25) similarityScore += 3;
    else if (pVal !== null && pVal >= 0.1) similarityScore += 1;
    const cap = lowBudgetScreening ? 92 : 100;
    similarityScore = Math.max(75, Math.min(cap, similarityScore));
  } else if (verdict === "drifted") {
    if (distPrimary <= effTauMid) {
      // Surface/hybrid drift in same_gateway while core energy stays within tauMid; continuous at d = tauMid (70)
      const ratio = effTauMid > 0 ? Math.min(1, Math.max(0, distPrimary / effTauMid)) : 0;
      similarityScore = Math.max(70, Math.min(74, Math.round(74 - 4 * ratio)));
    } else {
      const span = Math.max(driftMax - effTauMid, 1e-6);
      const t = Math.min(1, Math.max(0, (distPrimary - effTauMid) / span));
      similarityScore = Math.max(55, Math.min(70, Math.round(70 - 15 * t)));
    }
  } else {
    const excessRatio = (distPrimary - driftMax) / Math.max(effTauMid, 1e-6);
    similarityScore = Math.max(0, Math.min(54, Math.round(54 * Math.exp(-1.1 * excessRatio))));
  }

  let headline: string;
  let summary: string;
  if (verdict === "same_model") {
    headline = dict.compareHeadlines.same_model(similarityScore, lowBudgetScreening);
    summary = dict.compareSummaries.same_model(
      distPrimary,
      effTauMid,
      pVal,
      compareMode,
      lowBudgetScreening
    );
  } else if (verdict === "drifted") {
    headline = dict.compareHeadlines.drifted(similarityScore, lowBudgetScreening);
    summary = dict.compareSummaries.drifted(
      distPrimary,
      effTauMid,
      agg.metrics.hex_jsd,
      pVal,
      compareMode,
      lowBudgetScreening
    );
  } else {
    headline = dict.compareHeadlines.different_model(similarityScore, lowBudgetScreening);
    summary = dict.compareSummaries.different_model(
      distPrimary,
      effTauMid,
      pVal,
      compareMode,
      lowBudgetScreening
    );
  }

  const energyTauForSurface = compareMode === "cross_provider" ? sameGatewayTauMid : effTauMid;
  const anomaliesA = detectQueryAnomalies(options.samplesA, {
    locale,
    refCells: cellsB,
    queryCells: cellsA,
    plannedCalls: plannedCallsA,
  });
  const anomaliesB = detectQueryAnomalies(options.samplesB, {
    locale,
    refCells: cellsA,
    queryCells: cellsB,
    aggMetrics: agg.metrics,
    tauMid: energyTauForSurface,
    plannedCalls: plannedCallsB,
  });

  const tagA = locale === "zh-CN" ? "【A 端】" : "[Endpoint A] ";
  const tagB = locale === "zh-CN" ? "【B 端】" : "[Endpoint B] ";
  const mapA = new Map<AnomalyItem["code"], AnomalyItem>(anomaliesA.map((a) => [a.code, a]));
  const mapB = new Map<AnomalyItem["code"], AnomalyItem>(anomaliesB.map((b) => [b.code, b]));
  const allCodes = Array.from(new Set<AnomalyItem["code"]>([...mapA.keys(), ...mapB.keys()]));
  const anomalies: AnomalyItem[] = [];
  for (const code of allCodes) {
    const a = mapA.get(code);
    const b = mapB.get(code);
    if (code === "cross_gateway_surface_drift") {
      if (b) anomalies.push(b);
      else if (a) anomalies.push(a);
    } else if (a && b) {
      const winner = severityRank(a.severity) >= severityRank(b.severity) ? a : b;
      const mergedCount =
        a.count != null || b.count != null ? (a.count ?? 0) + (b.count ?? 0) : undefined;
      anomalies.push({
        ...winner,
        detail: `${tagA}${a.detail} ${tagB}${b.detail}`,
        ...(mergedCount !== undefined ? { count: mergedCount } : {}),
        share:
          a.share != null && b.share != null
            ? Math.max(a.share, b.share)
            : a.share ?? b.share,
      });
    } else if (a) {
      anomalies.push({ ...a, detail: `${tagA}${a.detail}` });
    } else if (b) {
      anomalies.push({ ...b, detail: `${tagB}${b.detail}` });
    }
  }

  return {
    locale,
    compareMode,
    verdict,
    ...(lowBudgetScreening ? { lowBudgetScreening: true } : {}),
    similarityScore,
    rawSimilarityScore,
    headline,
    summary,
    sharedCells: agg.sharedCells.length,
    metrics: agg.metrics,
    permutationPValue: pVal,
    thresholdTauMid: effTauMid,
    thresholdDriftMax: driftMax,
    thresholdMetric: effMetricKey,
    samplingStats,
    anomalies,
  };
}

const libraryHexIndexCache = new WeakMap<
  ReferenceLibraryData,
  Map<string, Map<string, number>>
>();

function getLibraryHexIndex(library: ReferenceLibraryData): Map<string, Map<string, number>> {
  const cached = libraryHexIndexCache.get(library);
  if (cached) return cached;
  const index = new Map<string, Map<string, number>>();
  for (const model of library.models) {
    for (const cellMap of [model.cells, model.cotCells, model.implicitCells, model.cotImplicitCells]) {
      if (!cellMap) continue;
      for (const cell of Object.values(cellMap)) {
        for (const rgb of cell.rgb) {
          const hx = rgbToHex(rgb);
          let mm = index.get(hx);
          if (!mm) {
            mm = new Map<string, number>();
            index.set(hx, mm);
          }
          mm.set(model.id, (mm.get(model.id) ?? 0) + 1);
        }
      }
    }
  }
  libraryHexIndexCache.set(library, index);
  return index;
}

/**
 * Display-only corroboration: finds recurring ultra-rare hex colors (df <= 3 across the library,
 * refCount >= 3) that appear in the current query for a model whose overall distribution already aligns.
 * Never affects verdict, matchScore, or attributionGate.
 */
function findRareColorEvidence(params: {
  library: ReferenceLibraryData;
  samples: readonly ProbeSample[];
  corroboratedModelId: string | null;
}): RareColorEvidence | undefined {
  const { library, samples, corroboratedModelId } = params;
  if (!corroboratedModelId || library.models.length < 10) return undefined;

  const queryCounts = new Map<string, number>();
  const queryCellsByHex = new Map<string, Set<string>>();
  for (const s of samples) {
    if (s.parsed?.status !== "valid" || !s.parsed.rgb) continue;
    const hx = rgbToHex(s.parsed.rgb);
    queryCounts.set(hx, (queryCounts.get(hx) ?? 0) + 1);
    let cells = queryCellsByHex.get(hx);
    if (!cells) {
      cells = new Set<string>();
      queryCellsByHex.set(hx, cells);
    }
    if (s.task_id && s.lang) {
      cells.add(`${s.task_id}|${s.lang}`);
    }
  }
  if (queryCounts.size === 0) return undefined;

  const index = getLibraryHexIndex(library);
  const hits: RareColorHit[] = [];
  for (const [hex, queryCount] of queryCounts.entries()) {
    const mm = index.get(hex);
    if (!mm) continue;
    const libraryModelCount = mm.size;
    const refCount = mm.get(corroboratedModelId) ?? 0;
    if (libraryModelCount > 3 || refCount < 3) continue;
    const qualifies =
      queryCount >= 2 || (libraryModelCount === 1 && refCount >= 5 && queryCount >= 1);
    if (!qualifies) continue;
    hits.push({
      hex,
      queryCount,
      refCount,
      libraryModelCount,
      cells: Array.from(queryCellsByHex.get(hex) ?? []).sort().slice(0, 4),
    });
  }

  if (hits.length === 0) return undefined;
  hits.sort(
    (a, b) =>
      a.libraryModelCount - b.libraryModelCount ||
      b.queryCount - a.queryCount ||
      b.refCount - a.refCount ||
      a.hex.localeCompare(b.hex)
  );
  return {
    modelId: corroboratedModelId,
    librarySize: library.models.length,
    hits: hits.slice(0, 3),
  };
}

export function extractSignatureSwatchesFromSamples(samples: readonly ProbeSample[]): string[] {
  const cells = groupSamplesByCell(samples, 1.0);
  if (Object.keys(cells).length > 0) {
    return extractQuerySwatches(cells);
  }
  const hexes: string[] = [];
  for (const s of samples) {
    if (s.parsed?.status === "valid" && s.parsed.rgb) {
      const hx = rgbToHex(s.parsed.rgb);
      if (!hexes.includes(hx)) hexes.push(hx);
      if (hexes.length >= 6) break;
    }
  }
  return hexes;
}
