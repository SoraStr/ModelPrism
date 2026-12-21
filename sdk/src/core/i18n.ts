import type {
  AgentEnrollmentMeta,
  ApiProtocol,
  AttributionGateResult,
  AttributionMode,
  CandidateMatch,
  CompareMode,
  CompareSamplingStats,
  CompareVerdictLevel,
  Locale,
  NearestAgentBaselineNotice,
  NormalizedProtocol,
  ScoringMode,
  Stage2Recommendation,
  VerdictLevel,
} from "./types.js";

function formatStage2Suffix(
  locale: Locale,
  recS2: boolean | undefined,
  plan?: Stage2Recommendation,
  actionWarning = false
): string {
  if (!recS2) return "";
  const mode = plan?.mode ?? (actionWarning ? "independent" : "append");
  const calls = plan?.calls ?? (mode === "independent" ? 60 : 30);
  if (locale === "zh-CN") {
    const verb = mode === "independent" ? "执行独立复核" : "加测复核";
    const tail = actionWarning ? "后再做停用或切换决策。" : "确认。";
    return `建议${verb}（+${calls} 题）${tail}`;
  }
  const verb = mode === "independent" ? "Run an independent re-check" : "Run a re-check";
  const tail = actionWarning ? "to confirm before taking action." : "to confirm.";
  return ` ${verb} (+${calls} calls) ${tail}`;
}

function formatCrossProviderLowBudgetSuffix(
  locale: Locale,
  mode?: CompareMode,
  lowBudget?: boolean
): string {
  if (mode !== "cross_provider" || !lowBudget) return "";
  return locale === "zh-CN"
    ? " 本次跨供应商对照仅供初筛。请用深度模式复核（中英 20 组，每侧每组 6 次），并核对有效回答数。"
    : " Cross-provider screening only. Recheck with Deep (20 English and Chinese groups × 6 per side) and verify response coverage.";
}

export interface I18nDictionary {
  locale: Locale;
  verdictLabels: Record<VerdictLevel, string>;
  sameModelVariantLabel: string;
  compareLabels: Record<CompareVerdictLevel, string>;
  verdictHeadlines: {
    match: (claimed: string, score: number) => string;
    matchWithSurfaceDrift: (claimed: string, score: number) => string;
    limitedCoverage: (claimed: string, score: number, groups: number) => string;
    stealthTentativeMatch: (claimed: string) => string;
    suspicious: (claimed: string, top: string) => string;
    suspiciousLowNeighbors: (claimed: string) => string;
    suspiciousSubagentWrapperDrift: (claimed: string) => string;
    sameModelVariant: (claimed: string, top: string) => string;
    mismatchSwap: (claimed: string, top: string) => string;
    mismatchDowngrade: (claimed: string, top: string) => string;
    mismatchNearNeighborClue: (claimed: string, top: string) => string;
    mismatchTightUnlisted: (claimed: string) => string;
    mismatchTentative: (claimed: string) => string;
    mismatchUnknown: (claimed: string) => string;
    mismatchLowNeighbors: (claimed: string) => string;
    suspiciousTightUnlisted: (claimed: string) => string;
    unknownModel: (claimed: string, top: string | null) => string;
    unknownModelLowNeighbors: (claimed: string, isSelfAudit?: boolean) => string;
    unknownStealthMissing: (claimed: string) => string;
    insufficientReference: (claimed: string) => string;
    insufficientData: () => string;
  };
  verdictSummaries: {
    match: (claimed: string, energy: number, tau: number, pVal: number | null) => string;
    matchWithSurfaceDrift: (claimed: string, energy: number, tau: number, hexJsd: number) => string;
    stealthTentativeMatch: (
      claimed: string,
      energy: number,
      tau: number,
      refMedianN: number,
      stage2Plan?: Stage2Recommendation
    ) => string;
    dualBaselineHiddenCotHint: (
      label: string,
      stdDist: number,
      stdScore: number,
      cotDist: number,
      cotScore: number,
      chosenProfile: "standard" | "cot_low"
    ) => string;
    dualBaselineHiddenCotNoRefHint: (label: string) => string;
    suspicious: (claimed: string, energy: number, tau: number, top: string, recommendStage2: boolean, stage2Plan?: Stage2Recommendation) => string;
    suspiciousLowNeighbors: (claimed: string, energy: number, tau: number, recommendStage2: boolean, gate?: AttributionGateResult, stage2Plan?: Stage2Recommendation) => string;
    suspiciousSubagentWrapperDrift: (
      claimed: string,
      energy: number,
      tau: number,
      hybridReg: number,
      tauHybridReg: number,
      manifold: number,
      tauManifold: number,
      topId: string,
      claimedIsTop1: boolean
    ) => string;
    suspiciousTightUnlisted: (claimed: string, energy: number, tau: number, cutoff: number, excessDispersion: number, recommendStage2: boolean, stage2Plan?: Stage2Recommendation) => string;
    sameModelVariant: (claimed: string, top: string, claimedDist: number, tau: number, topEnergy: number, recommendStage2: boolean, unlistedClaimed?: boolean, stage2Plan?: Stage2Recommendation) => string;
    mismatchSwap: (claimed: string, top: string, topScore: number, claimedEnergy: number, topEnergy: number, recommendStage2?: boolean, stage2Plan?: Stage2Recommendation) => string;
    mismatchDowngrade: (claimed: string, top: string, family: string, claimedEnergy: number, topEnergy: number, recommendStage2?: boolean, stage2Plan?: Stage2Recommendation) => string;
    mismatchNearNeighborClue: (claimed: string, claimedEnergy: number, tau: number, top: string, topScore: number, gap12: number, cutoff: number, sameFamily: boolean, recommendStage2: boolean, stage2Plan?: Stage2Recommendation) => string;
    mismatchTightUnlisted: (claimed: string, claimedEnergy: number, tau: number, cutoff: number, excessDispersion: number, recommendStage2: boolean, stage2Plan?: Stage2Recommendation) => string;
    mismatchTentative: (claimed: string, claimedEnergy: number, tau: number, top: string, stage2Plan?: Stage2Recommendation) => string;
    mismatchNoMatch: (claimed: string, claimedEnergy: number, tau: number) => string;
    mismatchLowNeighbors: (claimed: string, claimedEnergy: number, tau: number, recommendStage2: boolean, gate?: AttributionGateResult, stage2Plan?: Stage2Recommendation) => string;
    stealthSmallBaselineHint: (claimed: string, refMedianN: number) => string;
    standardSmallBaselineHint: (claimed: string, refMedianN: number) => string;
    suspiciousSmallBaselineTop1: (
      claimed: string,
      energy: number,
      tau: number,
      hexJsd: number,
      refMedianN: number,
      recommendStage2: boolean,
      stage2Plan?: Stage2Recommendation
    ) => string;
    unknownModel: (claimed: string, top: string | null, topScore: number | null) => string;
    unknownModelLowNeighbors: (claimed: string, gate?: AttributionGateResult, isSelfAudit?: boolean) => string;
    unknownStealthMissing: (claimed: string, top: string | null, topScore: number | null, lowNeighbors?: boolean, gate?: AttributionGateResult) => string;
    insufficientReference: (
      claimed: string,
      sharedCells: number,
      jointQualifiedCells: number,
      minRequiredCells: number,
      isCustom: boolean
    ) => string;
    insufficientData: (
      validCells: number,
      detail?: {
        plannedCalls: number;
        completedResponses: number;
        validResponses: number;
        failedCalls: number;
        qualifiedCells: number;
      }
    ) => string;
  };
  compareHeadlines: {
    same_model: (score: number, lowBudget?: boolean) => string;
    drifted: (score: number, lowBudget?: boolean) => string;
    different_model: (score: number, lowBudget?: boolean) => string;
    insufficient_data: () => string;
  };
  compareSummaries: {
    same_model: (energy: number, tau: number, pVal: number | null, mode?: CompareMode, lowBudget?: boolean) => string;
    drifted: (energy: number, tau: number, hexJsd: number, pVal: number | null, mode?: CompareMode, lowBudget?: boolean) => string;
    different_model: (energy: number, tau: number, pVal: number | null, mode?: CompareMode, lowBudget?: boolean) => string;
    insufficient_data: (shared: number, stats?: CompareSamplingStats) => string;
  };
  anomalies: {
    unrequested_reasoning_traces: { title: string; detail: (count: number, pct: string) => string };
    hidden_token_overhead: {
      title: string;
      detail: (count: number, pct: string, minTokens?: number, medOut?: number, medEst?: number) => string;
    };
    injected_system_prompt: {
      title: string;
      detail: (count: number, pct: string, medTokens: number, medCached: number | null) => string;
    };
    input_token_variance: {
      title: string;
      detail: (cellCount: number, totalCells: number, examples: string[]) => string;
    };
    mixed_upstream_telemetry: { title: string; detail: (reasons: string[]) => string };
    response_caching_suspect: { title: string; detail: (cells: string[]) => string };
    low_entropy_replay_suspect: { title: string; detail: (qEnt: string, rEnt: string) => string };
    t0_non_determinism: { title: string; detail: (cells: number) => string };
    low_validity_rate: { title: string; detail: (pct: string) => string };
    reported_model_mismatch: { title: string; detail: (claimed: string, reported: string[]) => string };
    awq_deployment_label: { title: string; detail: (claimed: string) => string };
    cross_gateway_surface_drift: { title: string; detail: (hexJsd: string, energyReg: string) => string };
    probe_interception_pong: { title: string; detail: (count: number, pct: string) => string };
    non_canonical_anthropic_id: {
      title: string;
      detail: (badCount: number, total: number, pct: string, badChars: string[]) => string;
    };
    forged_thinking_signature: { title: string; detail: (count: number, pct: string) => string };
    thinking_signature_size_anomaly: {
      title: string;
      detail: (count: number, pct: string, medianKb: string) => string;
    };
    leaked_control_tag: {
      title: string;
      detail: (count: number, pct: string, tags: string[]) => string;
    };
    impossible_token_arithmetic: {
      title: string;
      detail: (count: number, pct: string, example: string) => string;
    };
    constant_pegged_output_tokens: {
      title: string;
      detail: (peggedTokens: number, count: number, total: number, distinctOutputs: number) => string;
    };
  };
  ui: {
    appName: string;
    tagline: string;
    stage1Label: string;
    stage2Label: string;
    customLabel: string;
    recommendStage2Banner: string;
    metrics: {
      energy_reg: string;
      u_reg_clipped: string;
      hybrid: string;
      robust_manifold: string;
      voxel_jsd: string;
      hex_jsd: string;
      w2_raw: string;
      side_jsd: string;
    };
  };
}

const EN_US: I18nDictionary = {
  locale: "en-US",
  verdictLabels: {
    match: "Verified Match",
    suspicious: "Suspicious / Borderline",
    mismatch: "Mismatch Detected",
    unknown: "Unverified / Unknown",
  },
  sameModelVariantLabel: "Same Model (Suspected Variant)",
  compareLabels: {
    same_model: "Same Model",
    drifted: "Behavioral Drift",
    different_model: "Different Model",
    insufficient_data: "Insufficient Data",
  },
  verdictHeadlines: {
    limitedCoverage: (claimed, score, groups) =>
      `Limited coverage for ${claimed} (${groups}/20 comparable groups, ${score}/100)`,
    match: (claimed, score) => `Matches ${claimed} (${score}/100)`,
    matchWithSurfaceDrift: (claimed, score) =>
      `Matches ${claimed} — output format differs slightly (${score}/100)`,
    stealthTentativeMatch: (claimed) =>
      `Tentative match for ${claimed} — sparse Stealth reference (explicit confirmation required)`,
    suspicious: (claimed) => `Borderline match for ${claimed}`,
    suspiciousLowNeighbors: (claimed) =>
      `Borderline match for ${claimed} — Attribution inconclusive, cause unknown`,
    suspiciousSubagentWrapperDrift: (claimed) =>
      `Aligned with ${claimed} under host wrapper shift (borderline vs bare-API baseline)`,
    sameModelVariant: (_claimed, top) => `Same model (suspected variant): closer to ${top}`,
    mismatchSwap: (claimed, top) => `Likely swapped to ${top} (declared ${claimed})`,
    mismatchDowngrade: (claimed, top) => `Likely substituted with same-family ${top} (declared ${claimed})`,
    mismatchNearNeighborClue: (claimed, top) =>
      `Does not match ${claimed} — Core palette close to ${top} (below hard gate)`,
    mismatchTightUnlisted: (claimed) =>
      `Does not match ${claimed} — No matching baseline in library (single-model distribution)`,
    mismatchTentative: (claimed) => `Does not match ${claimed}`,
    mismatchUnknown: (claimed) => `Does not match ${claimed}`,
    mismatchLowNeighbors: (claimed) =>
      `Does not match ${claimed} — Attribution inconclusive, cause unknown`,
    suspiciousTightUnlisted: (claimed) =>
      `Borderline match for ${claimed} — No close baseline in library (single-model distribution)`,
    unknownModel: (claimed, top) =>
      claimed.trim()
        ? `Unlisted model: ${claimed}`
        : top
          ? `Blind check complete — closest to ${top}`
          : "Blind check complete",
    unknownModelLowNeighbors: (claimed, isSelfAudit) => {
      const clean = claimed.trim();
      if (isSelfAudit) {
        return clean
          ? `Unlisted model: ${clean} — No high-confidence library match (or shifted by host harness)`
          : "Blind self-audit — No high-confidence library match (unlisted model or host harness shift)";
      }
      return clean
        ? `Unlisted model: ${clean} — Attribution inconclusive, cause unknown`
        : "Blind check — Attribution inconclusive, cause unknown";
    },
    unknownStealthMissing: (claimed) => `No Stealth baseline for ${claimed}`,
    insufficientReference: (claimed) => `Reference baseline has too few samples: ${claimed}`,
    insufficientData: () => "Insufficient valid responses to verify",
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) =>
      `Color distribution aligns with ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}).`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) =>
      `Core colors match ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}), with minor gateway formatting drift (Hex JSD ${hexJsd.toFixed(3)}).`,
    stealthTentativeMatch: (claimed, energy, tau, refMedianN, stage2Plan) =>
      `Single-round Stealth colors sit within threshold τ for ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}), but its Stealth reference has only ~${Math.round(refMedianN)} samples/prompt (<=2), which is too sparse for a definitive green-light match. Supplement explicit probes (${stage2Plan?.preset === "standard" ? `+${stage2Plan.calls} Standard` : "Standard or Recommended mode"}) to confirm.`,
    dualBaselineHiddenCotHint: (label, stdDist, stdScore, cotDist, cotScore, chosenProfile) =>
      ` Dual-baseline check (suspected stripped thinking): ${label} standard ${stdDist.toFixed(4)} (${stdScore}/100) vs cot_low ${cotDist.toFixed(4)} (${cotScore}/100); scored against the closer ${chosenProfile} baseline.`,
    dualBaselineHiddenCotNoRefHint: (label) =>
      ` Dual-baseline note (suspected stripped thinking): no cot_low baseline on file for ${label}; scored against standard only, and hidden reasoning may shift colors slightly.`,
    suspicious: (claimed, energy, tau, top, recS2, stage2Plan) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}); closest match is ${top}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate, stage2Plan) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    suspiciousSubagentWrapperDrift: (
      claimed,
      energy,
      tau,
      hybridReg,
      tauHybridReg,
      manifold,
      tauManifold,
      topId,
      claimedIsTop1
    ) =>
      `Single-scale distance to bare-API ${claimed} (${energy.toFixed(4)} > τ ${tau.toFixed(4)}) is slightly elevated by host Agent system-prompt wrapping, while cross-wrapper multi-scale metrics remain aligned (hybrid_reg ${hybridReg.toFixed(4)} vs ${tauHybridReg.toFixed(4)}, manifold ${manifold.toFixed(4)} vs ${tauManifold.toFixed(4)})${claimedIsTop1 ? ` and ${topId} ranks #1` : " with no other library model passing attribution"}. This does not prove model substitution; enroll a same-agent baseline or run same-harness A/B comparison to verify cleanly.`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2, stage2Plan) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while answers stayed consistent (Δ=${disp.toFixed(3)}).${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted, stage2Plan) =>
      unlisted
        ? `No separate reference for ${claimed}; results align with its same-family variant ${top} (${claimedDist.toFixed(4)} vs τ ${tau.toFixed(4)}).${formatStage2Suffix("en-US", recS2, stage2Plan)}`
        : `Closer to ${top} (${topEnergy.toFixed(4)}) than ${claimed} (${claimedDist.toFixed(4)} vs τ ${tau.toFixed(4)}); both share the same base model variant.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy, recS2, stage2Plan) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)}) and closely matches ${top} (${topEnergy.toFixed(4)}, ${topScore}/100).${formatStage2Suffix("en-US", recS2, stage2Plan, true)}`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy, recS2, stage2Plan) =>
      `Declared ${claimed} (${claimedEnergy.toFixed(4)}), but replies align closer to same-family (${family}) ${top} (${topEnergy.toFixed(4)}).${formatStage2Suffix("en-US", recS2, stage2Plan, true)}`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2, stage2Plan) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). Replies are consistent and closest to ${sameFamily ? "same-family " : ""}${top} (${topScore}/100, +${gap12} ahead of #2), but stayed below the ${cutoff} confirmation bar.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2, stage2Plan) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while replies stayed consistent (Δ=${disp.toFixed(3)}), pointing to an unlisted model or system-prompt shift.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchTentative: (claimed, claimedEnergy, tau, _top, stage2Plan) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). Too few samples to identify the exact model yet.${formatStage2Suffix("en-US", true, stage2Plan)}`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}), with no close match in the library.`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate, stage2Plan) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    stealthSmallBaselineHint: (claimed, refMedianN) =>
      ` Note: ${claimed} has a small Stealth reference (~${Math.round(refMedianN)} samples/prompt); run Standard or Deep mode to confirm.`,
    standardSmallBaselineHint: (claimed, refMedianN) =>
      ` Note: ${claimed} has a small reference (~${Math.round(refMedianN)} samples/prompt), which can make the distance reading noisier.`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2, stage2Plan) =>
      `${claimed} still ranks #1 across the library with matching colors (Hex JSD ${hexJsd.toFixed(3)}), though distance (${energy.toFixed(4)}) slightly exceeds τ (${tau.toFixed(4)}). Because its reference is small (~${Math.round(refMedianN)} samples/prompt), this is marked borderline instead of mismatch.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    unknownModel: (claimed, top, topScore) => {
      const clean = claimed.trim();
      if (!clean) {
        return top
          ? `Blind 1:N check (no claimed model). Closest reference: ${top} (${topScore}/100).`
          : "Blind 1:N check (no claimed model), with no close match in the library.";
      }
      return top
        ? `No reference on file for "${clean}". Closest match: ${top} (${topScore}/100).`
        : `No reference on file for "${clean}". You can save this run as your own reference.`;
    },
    unknownModelLowNeighbors: (claimed, gate, isSelfAudit) => {
      const clean = claimed.trim();
      const reason = isSelfAudit
        ? formatSelfAuditLowNeighborReason("en-US", gate)
        : formatLowNeighborReason("en-US", gate);
      return clean
        ? `No reference on file for "${clean}", and ${reason}.`
        : `${isSelfAudit ? "Blind self-audit" : "Blind 1:N check"} (no claimed model), and ${reason}.`;
    },
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) => {
      const reason = formatLowNeighborReason("en-US", gate);
      const capReason = reason.charAt(0).toUpperCase() + reason.slice(1);
      return `"${claimed}" has no Stealth reference yet. Switch to Quick, Standard, or Deep mode instead.${lowNeighbors ? ` ${capReason}.` : top ? ` Closest Stealth model: ${top} (${topScore}/100).` : ""}`;
    },
    insufficientReference: (claimed, shared, qualified, minRequired, isCustom) =>
      `Reference baseline (${claimed}) overlaps on only ${shared} prompt group(s), with ${qualified} meeting repeat requirements on both sides (need at least ${minRequired}). ${
        isCustom
          ? "Too few reference samples — enroll more samples into this baseline before verifying."
          : "Too few reference samples on file to verify reliably."
      }`,
    insufficientData: (validCells, detail) =>
      detail && detail.plannedCalls > 0
        ? `Only ${detail.validResponses} of ${detail.plannedCalls} planned calls produced a valid color (${detail.completedResponses} responded${detail.failedCalls > 0 ? `, ${detail.failedCalls} failed` : ""}, ${detail.qualifiedCells} prompt group(s) reached required repeats); unable to verify.`
        : `Only ${validCells} valid prompt group(s) collected; at least 2 are required.`,
  },
  compareHeadlines: {
    same_model: (score, lowBudget) =>
      lowBudget
        ? `Preliminary match — low-budget screening (${score}/100)`
        : `Consistent behavior — likely the same model (${score}/100)`,
    drifted: (score, lowBudget) =>
      lowBudget
        ? `Preliminary drift — low-budget screening (${score}/100)`
        : `Moderate drift detected between endpoints (${score}/100)`,
    different_model: (score, lowBudget) =>
      lowBudget
        ? `Preliminary divergence — low-budget screening (${score}/100)`
        : `Different underlying model behavior (${score}/100)`,
    insufficient_data: () => "Insufficient valid samples to compare",
  },
  compareSummaries: {
    same_model: (dist, tau, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `Cross-provider color distributions align under the calibrated hybrid distance (${dist.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}).`
        : `Both snapshots share compatible color geometry (energy ${dist.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}).`) +
      formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    drifted: (dist, tau, hexJsd, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `Cross-provider hybrid distance (${dist.toFixed(4)} vs ${tau.toFixed(4)}) sits in the borderline cross-host band (Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}), which can reflect serving precision, quantization, or backend differences rather than different weights.`
        : `Color geometry stays near the threshold (energy ${dist.toFixed(4)} vs ${tau.toFixed(4)}), with discrete drift (Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}), consistent with cross-gateway routing, sampling parameters, or minor checkpoint shifts.`) +
      formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    different_model: (dist, tau, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `Cross-provider hybrid distance exceeds the cross-host band (${dist.toFixed(4)} vs ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}), which may reflect serving, model or version differences.`
        : `Color distributions differ (energy ${dist.toFixed(4)} > ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}), indicating different model weights or checkpoint changes.`) +
      formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    insufficient_data: (shared, stats) =>
      stats
        ? `Of ${stats.plannedCallsA}/${stats.plannedCallsB} planned calls, Endpoint A yielded ${stats.validResponsesA} valid color(s) (${stats.completedResponsesA} responded) and Endpoint B yielded ${stats.validResponsesB} (${stats.completedResponsesB} responded), with ${stats.qualifiedSharedCells} qualified overlapping group(s) (${shared} total shared); unable to compare.`
        : `Only ${shared} overlapping valid cell(s) found between the two snapshots.`,
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "Thinking mode active",
      detail: (count, pct) => `${count} response(s) (${pct}) included thinking traces.`,
    },
    hidden_token_overhead: {
      title: "Suspected stripped / hidden thinking tokens",
      detail: (count, pct, minTokens = 35, medOut, medEst) =>
        medOut != null && medEst != null
          ? `${count} response(s) (${pct}) exposed no reasoning field yet billed far more output tokens than visible text (median ${medOut} billed vs ~${medEst} estimated visible tokens, exceeding 2.2×+25), suggesting upstream thinking with stripped reasoning blocks.`
          : `${count} response(s) (${pct}) billed over ${minTokens} output tokens for a short color reply, suggesting hidden or stripped reasoning.`,
    },
    injected_system_prompt: {
      title: "High input token count",
      detail: (count, pct, medTokens, medCached) =>
        `The median billed input for ${count} flagged calls (${pct}) was ${medTokens} tokens${medCached != null ? ` (~${medCached} cached)` : ""}. Templates, extra context or billing conventions can affect length. Length alone cannot establish prompt injection and does not lower the score.`,
    },
    input_token_variance: {
      title: "Input token counts vary for identical prompts",
      detail: (cellCount, totalCells, examples) =>
        `Identical questions billed different input token counts in ${cellCount}/${totalCells} groups (${examples.join("; ")}), which can reflect differences in templates, system prompts or routing.`,
    },
    mixed_upstream_telemetry: {
      title: "Multiple upstream response or billing patterns observed",
      detail: (reasons) =>
        `Observed multiple upstream response or billing patterns within this run (${reasons.join("; ")}). This may reflect multi-provider load balancing or mixed routing.`,
    },
    response_caching_suspect: {
      title: "Cached replies suspected",
      detail: (cells) => `Returned the exact same color far faster than normal in: ${cells.join(", ")}.`,
    },
    low_entropy_replay_suspect: {
      title: "Overly repetitive replies",
      detail: (qEnt, rEnt) => `Color variety (${qEnt} bits) dropped below 25% of the reference (${rEnt} bits), suggesting caching or locked sampling.`,
    },
    t0_non_determinism: {
      title: "Inconsistent replies at T=0",
      detail: (cells) => `${cells} prompt group(s) returned different colors even when temperature was set to 0.`,
    },
    low_validity_rate: {
      title: "Many replies failed to parse",
      detail: (pct) => `Only ${pct} of replies contained a recognizable color.`,
    },
    reported_model_mismatch: {
      title: "Returned model name differs",
      detail: (claimed, reported) => `The selected reference is "${claimed}". The recorded model names differ (${reported.join(", ")}).`,
    },
    awq_deployment_label: {
      title: "AWQ deployment label",
      detail: (claimed) => `The recorded request and response names match and add an AWQ suffix to "${claimed}". No name penalty applies. The label alone cannot verify the model or quantization.`,
    },
    cross_gateway_surface_drift: {
      title: "Slight formatting difference",
      detail: (hexJsd, energyReg) =>
        `Color formatting differed slightly (Hex JSD ${hexJsd}) while the underlying colors still matched (distance ${energyReg}) — typical of relay routing.`,
    },
    probe_interception_pong: {
      title: "Probes intercepted",
      detail: (count, pct) =>
        `${count} call(s) (${pct}) returned a canned placeholder reply ("pong") instead of reaching the model. Retry with Stealth mode or the alternate prompt format.`,
    },
    non_canonical_anthropic_id: {
      title: "Abnormal Claude response IDs",
      detail: (badCount, total, pct, badChars) =>
        `${badCount}/${total} (${pct}) Claude response IDs did not follow Anthropic's standard format${badChars.length > 0 ? ` (unexpected characters: ${badChars.join(", ")})` : ""}, suggesting relay-rewritten responses.`,
    },
    forged_thinking_signature: {
      title: "Suspected forged Claude thinking signature",
      detail: (count, pct) =>
        `${count} response(s) (${pct}) returned a non-official signature format instead of Anthropic's signed thinking block.`,
    },
    thinking_signature_size_anomaly: {
      title: "Hidden thinking usage suspected",
      detail: (count, pct, medianKb) =>
        `${count} response(s) (${pct}) reported 0 thinking tokens while returning ~${medianKb} KB of encrypted thinking data.`,
    },
    leaked_control_tag: {
      title: "Non-official control tags leaked in reply",
      detail: (count, pct, tags) =>
        `${count} response(s) (${pct}) leaked internal/proxy control tags (${tags.join(", ")}) directly in raw output, pointing to a reverse-proxy or custom template wrapper.`,
    },
    impossible_token_arithmetic: {
      title: "Impossible output token arithmetic",
      detail: (count, pct, example) =>
        `${count} valid color reply/replies (${pct}) reported fewer visible output tokens than physically required to encode the color (${example}), suggesting local relay usage estimation or billing distortion.`,
    },
    constant_pegged_output_tokens: {
      title: "Output tokens pegged to a constant value",
      detail: (peggedTokens, count, total, distinctOutputs) =>
        `${count}/${total} non-truncated calls billed an identical ${peggedTokens} output tokens across ${distinctOutputs} distinct color replies, pointing to synthetic or fixed-cap usage reporting.`,
    },
  },
  ui: {
    appName: "ModelPrism",
    tagline: "Color-Fingerprint Model Verification Tool",
    stage1Label: "Initial Check",
    stage2Label: "Re-check",
    customLabel: "Custom Check",
    recommendStage2Banner: "Borderline result — run a re-check (+30 calls) to confirm.",
    metrics: {
      energy_reg: "Regularized Energy",
      u_reg_clipped: "Unbiased U-Energy",
      hybrid: "Hybrid Composite",
      robust_manifold: "Robust Manifold",
      voxel_jsd: "Voxel JSD (8x8x8)",
      hex_jsd: "Exact Hex JSD",
      w2_raw: "Bures-Wasserstein W2",
      side_jsd: "Syntax & Thinking JSD",
    },
  },
};

const ZH_CN: I18nDictionary = {
  locale: "zh-CN",
  verdictLabels: {
    match: "验证一致",
    suspicious: "可疑 / 临界",
    mismatch: "检测到模型不符",
    unknown: "未知 / 未收录",
  },
  sameModelVariantLabel: "同模型（疑似变体）",
  compareLabels: {
    same_model: "同一模型",
    drifted: "行为漂移",
    different_model: "不同模型",
    insufficient_data: "数据不足",
  },
  verdictHeadlines: {
    limitedCoverage: (claimed, score, groups) =>
      `与 ${claimed} 可比较的题组仅 ${groups}/20（${score}/100）`,
    match: (claimed, score) => `与 ${claimed} 一致（${score}/100）`,
    matchWithSurfaceDrift: (claimed, score) =>
      `与 ${claimed} 一致，仅输出格式略有差异（${score}/100）`,
    stealthTentativeMatch: (claimed) => `暂定吻合 ${claimed}（伪装参考样本过少，须补显式题复核）`,
    suspicious: (claimed) => `与 ${claimed} 差异临界`,
    suspiciousLowNeighbors: (claimed) =>
      `与 ${claimed} 差异临界，未能可靠归因，原因待核实`,
    suspiciousSubagentWrapperDrift: (claimed) =>
      `核心特征贴合 ${claimed}，存在宿主封装偏移（对照裸 API 临界）`,
    sameModelVariant: (_claimed, top) => `同模型（疑似变体）：更接近 ${top}`,
    mismatchSwap: (claimed, top) => `声明 ${claimed}，实测更接近 ${top}`,
    mismatchDowngrade: (claimed, top) => `声明 ${claimed}，实测更接近同家族模型 ${top}`,
    mismatchNearNeighborClue: (claimed, top) =>
      `与 ${claimed} 不符，核心色板接近 ${top}（未达硬归因门槛）`,
    mismatchTightUnlisted: (claimed) =>
      `与 ${claimed} 不符，指纹库无匹配基线（单模型收敛分布）`,
    mismatchTentative: (claimed) => `与 ${claimed} 不符`,
    mismatchUnknown: (claimed) => `与 ${claimed} 不符`,
    mismatchLowNeighbors: (claimed) =>
      `与 ${claimed} 不符，未能可靠归因，原因待核实`,
    suspiciousTightUnlisted: (claimed) =>
      `与 ${claimed} 差异临界，指纹库无匹配基线（单模型收敛分布）`,
    unknownModel: (claimed, top) =>
      claimed.trim()
        ? `未收录模型：${claimed}`
        : top
          ? `全库盲测完成，最接近 ${top}`
          : "全库盲测完成",
    unknownModelLowNeighbors: (claimed, isSelfAudit) => {
      const clean = claimed.trim();
      if (isSelfAudit) {
        return clean
          ? `未收录模型：${clean}，指纹库无高置信匹配（或受宿主提示词/参数偏移影响）`
          : "全库盲测自检：指纹库无高置信匹配（未收录模型或受宿主提示词/参数偏移影响）";
      }
      return clean
        ? `未收录模型：${clean}，未能可靠归因，原因待核实`
        : "全库盲测：未能可靠归因，原因待核实";
    },
    unknownStealthMissing: (claimed) => `${claimed} 缺少隐蔽探针基线`,
    insufficientReference: (claimed) => `参考样本不足，无法核验：${claimed}`,
    insufficientData: () => "有效颜色样本不足，无法完成校验",
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) =>
      `色彩分布与 ${claimed} 参考样本吻合（能量距离 ${energy.toFixed(4)} <= 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}）。`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) =>
      `核心色彩与 ${claimed} 一致（能量距离 ${energy.toFixed(4)} <= ${tau.toFixed(4)}），仅输出格式略有差异（Hex JSD ${hexJsd.toFixed(3)}）。`,
    stealthTentativeMatch: (claimed, energy, tau, refMedianN, stage2Plan) =>
      `单轮伪装探针结果落在 ${claimed} 阈值 τ 内（能量距离 ${energy.toFixed(4)} <= ${tau.toFixed(4)}），但该模型伪装参考库每题仅约 ${Math.round(refMedianN)} 个样本（≤2），单轮伪装不足以直接出具绿灯一致结论；必须补跑显式探针（${stage2Plan?.preset === "standard" ? `追加 ${stage2Plan.calls} 题标准显式复核` : "标准或推荐模式"}）确认。`,
    dualBaselineHiddenCotHint: (label, stdDist, stdScore, cotDist, cotScore, chosenProfile) =>
      ` 双基线对照（疑似剥离思考块）：${label} standard 距离 ${stdDist.toFixed(4)}（${stdScore}/100）vs cot_low 距离 ${cotDist.toFixed(4)}（${cotScore}/100），当前已按更贴合的 ${chosenProfile} 基线计分。`,
    dualBaselineHiddenCotNoRefHint: (label) =>
      ` 双基线提示（疑似剥离思考块）：库中暂无 ${label} 的 cot_low 基线，当前仅按 standard 基线比对，隐形思考可能导致色彩轻微偏移。`,
    suspicious: (claimed, energy, tau, top, recS2, stage2Plan) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}），目前最接近 ${top}。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate, stage2Plan) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}），且${formatLowNeighborReason("zh-CN", gate)}。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    suspiciousSubagentWrapperDrift: (
      claimed,
      energy,
      tau,
      hybridReg,
      tauHybridReg,
      manifold,
      tauManifold,
      topId,
      claimedIsTop1
    ) =>
      `对照裸 API 基线 ${claimed} 时，单尺度无偏距离（${energy.toFixed(4)} > τ ${tau.toFixed(4)}）受宿主系统提示词封装偏移略超阈值，但抗封装多尺度指标仍贴合（hybrid_reg ${hybridReg.toFixed(4)} vs ${tauHybridReg.toFixed(4)}，流形 ${manifold.toFixed(4)} vs ${tauManifold.toFixed(4)}）${claimedIsTop1 ? `且 ${topId} 仍居全库第 1` : "且库内无其他模型通过高置信归因门限"}，不构成换芯证据；建议在当前 Agent 下录入同封装基准或运行同宿主 A/B 对照确认。`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2, stage2Plan) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}）。模型库前 10 名均低于 ${cutoff} 分，但回答稳定收敛（Δ=${disp.toFixed(3)}）。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted, stage2Plan) =>
      unlisted
        ? `模型库暂无 ${claimed} 的单独样本，实测结果与同系列变体 ${top} 高度接近（能量距离 ${claimedDist.toFixed(4)} vs 阈值 ${tau.toFixed(4)}）。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`
        : `实测更接近 ${top}（能量距离 ${topEnergy.toFixed(4)}），与 ${claimed}（${claimedDist.toFixed(4)} vs 阈值 ${tau.toFixed(4)}）属于同一底座的不同变体。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy, recS2, stage2Plan) =>
      `声明为 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)}），实测更接近 ${top}（${topEnergy.toFixed(4)}，匹配度 ${topScore}/100）。${formatStage2Suffix("zh-CN", recS2, stage2Plan, true)}`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy, recS2, stage2Plan) =>
      `声明为 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)}），实测更接近同系列（${family}）的 ${top}（${topEnergy.toFixed(4)}）。${formatStage2Suffix("zh-CN", recS2, stage2Plan, true)}`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2, stage2Plan) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。回答稳定，最接近${sameFamily ? "同系列 " : ""}${top}（${topScore}/100，领先第 2 名 ${gap12} 分），但未达 ${cutoff} 分确认线。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2, stage2Plan) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。模型库前 10 名均低于 ${cutoff} 分，但回答稳定收敛（Δ=${disp.toFixed(3)}），可能是未收录模型或系统提示词改写导致。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchTentative: (claimed, claimedEnergy, tau, _top, stage2Plan) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。当前题数较少，${formatStage2Suffix("zh-CN", true, stage2Plan)}`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}），模型库中暂无接近的参考样本。`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate, stage2Plan) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}），且${formatLowNeighborReason("zh-CN", gate)}。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    stealthSmallBaselineHint: (claimed, refMedianN) =>
      ` 注：${claimed} 的伪装参考样本较少（每题约 ${Math.round(refMedianN)} 次），建议补跑标准或深度模式确认。`,
    standardSmallBaselineHint: (claimed, refMedianN) =>
      ` 注：${claimed} 的参考样本偏少（每题约 ${Math.round(refMedianN)} 次），结果波动可能偏大。`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2, stage2Plan) =>
      `${claimed} 在全库仍排第 1 且颜色高度吻合（Hex JSD ${hexJsd.toFixed(3)}），仅能量距离（${energy.toFixed(4)}）略超阈值 τ（${tau.toFixed(4)}）。因该模型参考样本偏少（每题约 ${Math.round(refMedianN)} 次），暂按临界处理而非直接判不符。${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    unknownModel: (claimed, top, topScore) => {
      const clean = claimed.trim();
      if (!clean) {
        return top
          ? `未指定标称模型（全库盲测 1:N），最接近参考样本 ${top}（${topScore}/100）。`
          : "未指定标称模型（全库盲测 1:N），模型库中暂无接近的参考样本。";
      }
      return top
        ? `模型库暂无 "${clean}" 的参考样本，最接近 ${top}（${topScore}/100）。`
        : `模型库暂无 "${clean}" 的参考样本，可保存为我的样本。`;
    },
    unknownModelLowNeighbors: (claimed, gate, isSelfAudit) => {
      const clean = claimed.trim();
      const reason = isSelfAudit
        ? formatSelfAuditLowNeighborReason("zh-CN", gate)
        : formatLowNeighborReason("zh-CN", gate);
      return clean
        ? `模型库暂无 "${clean}" 的参考样本，且${reason}。`
        : `${isSelfAudit ? "未指定标称模型（全库盲测自检）" : "未指定标称模型（全库盲测 1:N）"}，且${reason}。`;
    },
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) =>
      `"${claimed}" 暂无伪装模式参考样本，请改用快速、标准或深度模式检测。${lowNeighbors ? `${formatLowNeighborReason("zh-CN", gate)}。` : top ? `最接近的伪装模型：${top}（${topScore}/100）。` : ""}`,
    insufficientReference: (claimed, shared, qualified, minRequired, isCustom) =>
      `参考侧（${claimed}）仅匹配到 ${shared} 组共同题目、其中 ${qualified} 组双方均达到重复数要求（至少需 ${minRequired} 组）。${
        isCustom
          ? "参考样本太少，请补录基线后再核验。"
          : "参考样本太少，暂时无法可靠核验。"
      }`,
    insufficientData: (validCells, detail) =>
      detail && detail.plannedCalls > 0
        ? `计划 ${detail.plannedCalls} 次中仅 ${detail.validResponses} 次取得有效颜色（成功响应 ${detail.completedResponses} 次${detail.failedCalls > 0 ? `，失败 ${detail.failedCalls} 次` : ""}，达到所需重复数的题目 ${detail.qualifiedCells} 组），无法核验。`
        : `仅收集到 ${validCells} 组有效回答，至少需要 2 组才能比对。`,
  },
  compareHeadlines: {
    same_model: (score, lowBudget) =>
      lowBudget
        ? `初筛行为接近，低预算待复核（${score}/100）`
        : `两个接口行为一致，倾向为同一模型（${score}/100）`,
    drifted: (score, lowBudget) =>
      lowBudget
        ? `初筛检测到行为漂移，低预算待复核（${score}/100）`
        : `检测到中等程度的行为漂移（${score}/100）`,
    different_model: (score, lowBudget) =>
      lowBudget
        ? `初筛差异较大，低预算待复核（${score}/100）`
        : `底层模型行为差异明显（${score}/100）`,
    insufficient_data: () => "有效采样不足，无法对比",
  },
  compareSummaries: {
    same_model: (dist, tau, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `按跨供应商混合距离校准判定，两端色彩分布一致（混合距离 ${dist.toFixed(4)} <= 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}）。`
        : `两端色彩分布一致（能量距离 ${dist.toFixed(4)} <= 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}）。`) +
      formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    drifted: (dist, tau, hexJsd, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `跨供应商混合距离（${dist.toFixed(4)} vs ${tau.toFixed(4)}）落入跨机房临界区间（Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），可能由不同推理精度、量化或服务栈差异引起，尚不能据此判定为不同模型。`
        : `两端能量距离接近阈值 τ（${dist.toFixed(4)} vs ${tau.toFixed(4)}），离散颜色有轻微偏移（Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），常见于不同中转线路或参数差异。`) +
      formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    different_model: (dist, tau, pVal, mode, lowBudget) =>
      (mode === "cross_provider"
        ? `跨供应商混合距离超出跨机房容差区间（${dist.toFixed(4)} vs 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），可能与推理环境、模型或版本差异有关。`
        : `两端色彩分布差异明显（能量距离 ${dist.toFixed(4)} > 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），底层不是同一个模型或版本不同。`) +
      formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    insufficient_data: (shared, stats) =>
      stats
        ? `计划调用 A ${stats.plannedCallsA} 次 / B ${stats.plannedCallsB} 次，分别取得有效颜色 ${stats.validResponsesA} 次（响应 ${stats.completedResponsesA} 次）与 ${stats.validResponsesB} 次（响应 ${stats.completedResponsesB} 次），达到所需重复数的共同题目仅 ${stats.qualifiedSharedCells} 组（总重合 ${shared} 组），无法对比。`
        : `两端仅重合 ${shared} 组有效回答，暂时无法对比。`,
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "已开启思考模式",
      detail: (count, pct) => `共 ${count} 条回答（${pct}）包含思考过程。`,
    },
    hidden_token_overhead: {
      title: "疑似剥离思考块（输出 Token 异常偏高）",
      detail: (count, pct, minTokens = 35, medOut, medEst) =>
        medOut != null && medEst != null
          ? `共 ${count} 条回答（${pct}）未返回思考字段，但账单输出 Token 显著高于可见文本估算（中位账单 ${medOut} vs 可见估算约 ${medEst} tokens，超过 2.2×+25 阈值），疑似上游开启思考但剥离了思考块。`
          : `共 ${count} 条简短色彩回答（${pct}）消耗了超过 ${minTokens} 个输出 Token，疑似存在隐藏或被剥离的思考开销。`,
    },
    injected_system_prompt: {
      title: "输入 Token 数偏高",
      detail: (count, pct, medTokens, medCached) =>
        `共 ${count} 次请求（${pct}）的计费输入偏长，中位数为 ${medTokens} 个 Token${medCached != null ? `（缓存约 ${medCached} 个）` : ""}。模板、额外上下文或计费方式都可能影响长度。仅凭长度无法确认提示词注入，本项不扣分。`,
    },
    input_token_variance: {
      title: "相同题目的输入 Token 数有波动",
      detail: (cellCount, totalCells, examples) =>
        `有 ${cellCount}/${totalCells} 组完全相同的题目，账单显示的输入 Token 却上下波动（如 ${examples.join("；")}），可能与模板、系统提示词或渠道变化有关。`,
    },
    mixed_upstream_telemetry: {
      title: "观测到多种上游响应或计费特征",
      detail: (reasons) =>
        `同一次检测中观测到多种上游响应或计费特征（${reasons.join("；")}）。可能存在多供应商负载均衡或混合路由。`,
    },
    response_caching_suspect: {
      title: "疑似返回固定缓存",
      detail: (cells) => `以下题目每次都返回完全相同的颜色，且速度反常偏快：${cells.join(", ")}。`,
    },
    low_entropy_replay_suspect: {
      title: "回答过于单一，疑似返回缓存",
      detail: (qEnt, rEnt) => `回答颜色多样性（${qEnt} bits）低于正常水平（${rEnt} bits）的 25%，可能开启了缓存或锁死随机性。`,
    },
    t0_non_determinism: {
      title: "固定随机性下回答仍不一致",
      detail: (cells) => `有 ${cells} 组题目在 temperature=0 下仍返回了不同颜色。`,
    },
    low_validity_rate: {
      title: "有效颜色回答偏少",
      detail: (pct) => `仅 ${pct} 的回答能正确解析出颜色。`,
    },
    reported_model_mismatch: {
      title: "接口返回的模型名不一致",
      detail: (claimed, reported) => `参考型号为「${claimed}」，记录的返回型号为「${reported.join("、")}」，两者不一致。`,
    },
    awq_deployment_label: {
      title: "部署名称带有 AWQ 后缀",
      detail: (claimed) => `记录的请求名与返回名一致，相比参考型号「${claimed}」多了 AWQ 后缀。该后缀不扣分，单凭名称无法确认模型身份或量化方式。`,
    },
    cross_gateway_surface_drift: {
      title: "输出格式略有差异",
      detail: (hexJsd, energyReg) =>
        `回答写法略有差别（Hex JSD ${hexJsd}），但核心颜色分布仍吻合（能量距离 ${energyReg}），常见于不同中转线路。`,
    },
    probe_interception_pong: {
      title: "接口拦截了测试",
      detail: (count, pct) =>
        `共 ${count} 次请求（${pct}）未送达模型，而是直接返回了固定的敷衍内容（pong）。建议切换伪装模式或换种问法重测。`,
    },
    non_canonical_anthropic_id: {
      title: "Claude 响应编号异常",
      detail: (badCount, total, pct, badChars) =>
        `共 ${badCount}/${total}（${pct}）条响应编号不符合 Claude 官方格式${badChars.length > 0 ? `（含异常字符：${badChars.join("、")}）` : ""}，疑似经过中转改写。`,
    },
    forged_thinking_signature: {
      title: "疑似伪造 Claude 思考签名",
      detail: (count, pct) =>
        `共 ${count} 条回答（${pct}）返回的思考签名不是官方格式，高度疑似非官方中转伪造。`,
    },
    thinking_signature_size_anomaly: {
      title: "存在未显示的思考消耗",
      detail: (count, pct, medianKb) =>
        `共 ${count} 条回答（${pct}）账单未显示思考 Token，却返回了约 ${medianKb} KB 的加密思考内容。`,
    },
    leaked_control_tag: {
      title: "正文漏出非官方控制标签",
      detail: (count, pct, tags) =>
        `共 ${count} 条回答（${pct}）的正文直接出现非官方控制标签（${tags.join("、")}），高度指向逆向桥接或自定义模板中转层。`,
    },
    impossible_token_arithmetic: {
      title: "Token 计费算术异常",
      detail: (count, pct, example) =>
        `共 ${count} 条有效色值回答（${pct}）扣除思考后剩余可见输出 Token 低于编码该色值的物理下限（如 ${example}），疑似中转本地估算或账单失真。`,
    },
    constant_pegged_output_tokens: {
      title: "输出 Token 恒定锁死",
      detail: (peggedTokens, count, total, distinctOutputs) =>
        `共 ${count}/${total} 条未截断回答在产出 ${distinctOutputs} 种不同色值文本时，却一律上报恒定的 ${peggedTokens} 个输出 Token，疑似中转伪造或按上限固定计费。`,
    },
  },
  ui: {
    appName: "棱镜 ModelPrism",
    tagline: "基于色彩偏好的模型检测工具",
    stage1Label: "初检",
    stage2Label: "加测复核",
    customLabel: "自定义检测",
    recommendStage2Banner: "结果接近临界值，建议加测 30 题复核确认。",
    metrics: {
      energy_reg: "正则化能量距离",
      u_reg_clipped: "无偏 U 统计量",
      hybrid: "混合综合距离",
      robust_manifold: "鲁棒流形距离",
      voxel_jsd: "体素 JSD (8×8×8)",
      hex_jsd: "精确 Hex JSD",
      w2_raw: "Bures-Wasserstein W2",
      side_jsd: "语法与思考链 JSD",
    },
  },
};

export function getDictionary(locale: Locale = "en-US"): I18nDictionary {
  return locale === "zh-CN" ? ZH_CN : EN_US;
}

export function normalizeLocale(input?: string | null): Locale {
  if (!input) return "en-US";
  const lower = input.toLowerCase();
  if (lower.startsWith("zh")) return "zh-CN";
  return "en-US";
}

/**
 * Reference models suspected to be different quantizations of the same checkpoint.
 * Their color fingerprints overlap, so attribution between them is not always reliable.
 */
export const QUANT_TWIN_MODEL_IDS: readonly string[] = ["openai/gpt-6.1-sol", "openai/gpt-6-astra"];

/** Optional leaderboard caveat segments; `strong` segments are the model names to emphasize. */
export interface QuantTwinNoticeSegment {
  text: string;
  strong?: boolean;
}

export function isQuantTwinModel(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  return QUANT_TWIN_MODEL_IDS.includes(modelId.trim().toLowerCase());
}

/**
 * Returns the quantization-twin caveat when GPT-6.1 Sol or GPT-6 Astra appears
 * within the Top-N (default 10) candidates; otherwise `null`.
 */
export function getQuantTwinNotice(
  candidates: readonly { modelId: string }[],
  locale: Locale = "en-US",
  topN = 10
): QuantTwinNoticeSegment[] | null {
  if (!candidates.slice(0, topN).some((c) => isQuantTwinModel(c.modelId))) return null;
  return locale === "zh-CN"
    ? [
        { text: "因 " },
        { text: "GPT-6.1 Sol", strong: true },
        { text: " 和 " },
        { text: "GPT-6 Astra", strong: true },
        { text: " 疑似同属相同 Checkpoint 的不同量化版本，故有时无法区分二者。" },
      ]
    : [
        { text: "" },
        { text: "GPT-6.1 Sol", strong: true },
        { text: " and " },
        { text: "GPT-6 Astra", strong: true },
        { text: " appear to be different quantizations of the same checkpoint, so they sometimes cannot be told apart." },
      ];
}

/**
 * Default legacy score cutoff when evaluating Top-N neighbors without ABG-Core context.
 */
export const LOW_NEIGHBOR_SCORE_CUTOFF = 90;

/** Mode-aware ABG-Core attribution cutoffs calibrated on the unified 0-100 composite color scale (tau -> 75). */
export const ABG_CORE_MODE_CUTOFFS: Record<AttributionMode, number> = {
  quick: 87,
  stealth: 88,
  standard: 90,
  deep: 91,
};
export const ABG_CORE_SMALL_N_MAX_REF_REPS = 3;
export const ABG_CORE_SMALL_N_MAX_QUERY_REPS = 2;
export const ABG_CORE_SMALL_N_MIN_SCORE = 84;
export const ABG_CORE_SMALL_N_MIN_SCORE_U = 80;
export const ABG_CORE_SMALL_N_MIN_SCORE_U_WITH_GAP = 76;
export const ABG_CORE_SMALL_N_MIN_GAP_U = 6;
export const ABG_CORE_SMALL_N_MIN_GAP12 = 3;
export const ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE = 74;
export const ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE_U = 86;
export const ABG_CORE_STEALTH_U_RESCUE_MIN_GAP12 = 5;
export const ABG_CORE_STEALTH_U_RESCUE_MIN_GAP_U = 12;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE = 84;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_GAP12 = 10;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_U = 82;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_U = 12;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_E = 83;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_E = 12;
export const ABG_CORE_GEOMETRY_RESCUE_MIN_ALIGNED_RATE = 0.7;
export const ABG_CORE_GEOMETRY_RESCUE_MAX_EXCESS_DISPERSION = 0.05;
export const ABG_CORE_MAX_EXCESS_DISPERSION = 0.08;

export const LOW_NEIGHBOR_COPY_ZH = "未能可靠归因，原因待核实";
export const LOW_NEIGHBOR_COPY_EN = "Attribution inconclusive, cause unknown";

function formatLowNeighborReason(locale: Locale, gate?: AttributionGateResult): string {
  if (gate && !gate.passed && gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
    return locale === "zh-CN"
      ? `样本内超散度偏高（Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}）：${LOW_NEIGHBOR_COPY_ZH}`
      : `within-cell excess dispersion is elevated (Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}): ${LOW_NEIGHBOR_COPY_EN}`;
  }
  const cutoff = gate?.modeCutoff ?? LOW_NEIGHBOR_SCORE_CUTOFF;
  if (gate && !gate.passed && gate.excessDispersion !== null && gate.excessDispersion <= 0.02) {
    return locale === "zh-CN"
      ? `Top-10 最近邻得分均低于 ${cutoff}，但样本内分布收敛（Δ=${gate.excessDispersion.toFixed(3)}，非色彩混流）：疑似未收录模型或受提示词改写偏移`
      : `all Top-10 nearest neighbors scored below ${cutoff} with tight within-cell dispersion (Δ=${gate.excessDispersion.toFixed(3)}, non-mixed palette): likely an unlisted model or prompt-mutated baseline`;
  }
  return locale === "zh-CN"
    ? `Top-10 最近邻得分均低于 ${cutoff}：${LOW_NEIGHBOR_COPY_ZH}`
    : `all Top-10 nearest neighbors scored below ${cutoff}: ${LOW_NEIGHBOR_COPY_EN}`;
}

function formatSelfAuditLowNeighborReason(locale: Locale, gate?: AttributionGateResult): string {
  if (gate && gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
    return locale === "zh-CN"
      ? `样本内超散度偏高（Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}），可能由宿主默认采样温度、长系统提示词干扰或模型不在库内所致`
      : `within-cell excess dispersion is elevated (Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}), which can reflect host temperature defaults, system-prompt shift, or an unlisted model`;
  }
  const cutoff = gate?.modeCutoff ?? LOW_NEIGHBOR_SCORE_CUTOFF;
  if (gate && !gate.passed && gate.excessDispersion !== null && gate.excessDispersion <= 0.02) {
    return locale === "zh-CN"
      ? `Top-10 最近邻得分均低于 ${cutoff}，但回答分布稳定收敛（Δ=${gate.excessDispersion.toFixed(3)}），可能为未收录模型或受宿主系统提示词偏移影响`
      : `all Top-10 nearest neighbors scored below ${cutoff} with tight within-cell dispersion (Δ=${gate.excessDispersion.toFixed(3)}), pointing to an unlisted model or host system-prompt shift`;
  }
  return locale === "zh-CN"
    ? `Top-10 最近邻得分均低于 ${cutoff}，可能是未收录模型或受宿主提示词与采样参数偏移影响`
    : `all Top-10 nearest neighbors scored below ${cutoff}, which may reflect an unlisted model or host harness prompt/sampling shift`;
}

/**
 * Returns `true` when every candidate within Top-N (default 10) scored strictly below `cutoff` (default 82).
 */
export function isTopNeighborsBelowCutoff(
  candidates: readonly { matchScore: number }[],
  topN = 10,
  cutoff = LOW_NEIGHBOR_SCORE_CUTOFF
): boolean {
  const slice = candidates.slice(0, topN);
  if (slice.length === 0) return true;
  return slice.every((c) => c.matchScore < cutoff);
}

/**
 * Returns the leaderboard caveat when 1:1 verification did not pass (`verdict !== "match"`)
 * and the ABG-Core gate (or Top-N < cutoff fallback) rejected attribution; otherwise `null`.
 */
export function getLowNeighborNotice(
  candidates: readonly { matchScore: number }[],
  locale: Locale = "en-US",
  options: {
    verdict?: VerdictLevel;
    topN?: number;
    cutoff?: number;
    attributionGate?: AttributionGateResult;
  } = {}
): string | null {
  if (candidates.length === 0) return null;
  if (options.verdict === "match") return null;
  const topN = options.topN ?? 10;
  const shownN = Math.min(topN, candidates.length);
  const gate = options.attributionGate;
  if (gate) {
    if (gate.passed) return null;
    if (gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
      return locale === "zh-CN"
        ? `样本内超散度偏高（Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}）：${LOW_NEIGHBOR_COPY_ZH}。`
        : `Elevated within-cell dispersion (Δ=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}): ${LOW_NEIGHBOR_COPY_EN}.`;
    }
    if (gate.excessDispersion !== null && gate.excessDispersion <= 0.02) {
      return locale === "zh-CN"
        ? `Top-${shownN} 最近邻均低于 ${gate.modeCutoff} 分，但样本内分布收敛（Δ=${gate.excessDispersion.toFixed(3)}，非色彩混流）：疑似未收录模型或受提示词改写偏移。`
        : `All Top-${shownN} nearest neighbors < ${gate.modeCutoff} with tight within-cell dispersion (Δ=${gate.excessDispersion.toFixed(3)}, non-mixed palette): likely an unlisted model or prompt-mutated baseline.`;
    }
    return locale === "zh-CN"
      ? `Top-${shownN} 最近邻均低于 ${gate.modeCutoff} 分：${LOW_NEIGHBOR_COPY_ZH}。`
      : `All Top-${shownN} nearest neighbors < ${gate.modeCutoff}: ${LOW_NEIGHBOR_COPY_EN}.`;
  }
  const cutoff = options.cutoff ?? LOW_NEIGHBOR_SCORE_CUTOFF;
  if (!isTopNeighborsBelowCutoff(candidates, topN, cutoff)) return null;
  return locale === "zh-CN"
    ? `Top-${shownN} 最近邻均低于 ${cutoff} 分：${LOW_NEIGHBOR_COPY_ZH}。`
    : `All Top-${shownN} nearest neighbors < ${cutoff}: ${LOW_NEIGHBOR_COPY_EN}.`;
}

const DISPLAY_ACRONYMS: Record<string, string> = {
  ai: "AI",
  api: "API",
  cli: "CLI",
  ide: "IDE",
  gpt: "GPT",
  llm: "LLM",
  ui: "UI",
  vs: "VS",
  xhigh: "Extra High",
};

function humanizeSlugSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower in DISPLAY_ACRONYMS) return DISPLAY_ACRONYMS[lower];
      if (/^\d+x$/i.test(word)) return lower;
      if (/^v\d/i.test(word)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function formatEffortDisplay(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.toLowerCase() === "default") return null;
  return humanizeSlugSegment(s);
}

function compactAgentDisplayName(agentName: string): string {
  const trimmed = agentName.trim();
  const stripped = trimmed.replace(/\s+desktop$/i, "").trim();
  return stripped || trimmed;
}

function compactSubscriptionLabel(sub: string, baseModelId: string): string {
  const trimmed = sub.trim();
  if (!trimmed) return "";
  const vendor = baseModelId.includes("/") ? baseModelId.split("/")[0].toLowerCase() : "";
  if (vendor) {
    const escaped = vendor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = trimmed.replace(new RegExp(`^${escaped}\\s+`, "i"), "").trim();
    if (stripped.length >= 2) return stripped;
  }
  return trimmed;
}

export interface ModelDisplayParts {
  /** Underlying model ID without any `@agent:...` wrapper suffix, e.g. `google/gemini-4-neon`. */
  baseModelId: string;
  /** True when the entry is a subagent-enrolled wrapper cluster. */
  isAgentBaseline: boolean;
  /** Compact agent label for badges, e.g. `Antigravity` or `Claude Code`. */
  agentShort: string | null;
  /** Full agent name + optional version, e.g. `Antigravity Desktop v2.38.0`. */
  agentFull: string | null;
  /** Compact subscription label (redundant leading vendor stripped), e.g. `AI Ultra 5x`. */
  subscriptionShort: string | null;
  /** Full subscription tier, e.g. `Google AI Ultra 5x`. */
  subscriptionFull: string | null;
  /** Human-readable reasoning effort label, e.g. `Extra High` (null for empty/default). */
  effortLabel: string | null;
  /** Enrolled date (YYYY-MM-DD) when present on metadata. */
  enrolledDate: string | null;
  /** Ordered compact provenance chips, e.g. `["Antigravity", "AI Ultra 5x", "Extra High"]`. */
  compactChips: string[];
  /** Joined compact summary, e.g. `"Antigravity / AI Ultra 5x / Extra High"`. */
  compactSummary: string | null;
}

/**
 * Split a model ID (and optional `agentEnrollment` metadata) into a clean underlying
 * model name plus compact human-readable Agent provenance chips, so UI views and reports
 * never display raw `@agent:...` storage slugs.
 */
export function parseAgentDisplayParts(
  modelId: string,
  meta?: AgentEnrollmentMeta | null
): ModelDisplayParts {
  const trimmedId = (modelId ?? "").trim();
  const atIdx = trimmedId.toLowerCase().indexOf("@agent:");
  const hasSlug = atIdx >= 0;

  if (!meta && !hasSlug) {
    return {
      baseModelId: trimmedId,
      isAgentBaseline: false,
      agentShort: null,
      agentFull: null,
      subscriptionShort: null,
      subscriptionFull: null,
      effortLabel: null,
      enrolledDate: null,
      compactChips: [],
      compactSummary: null,
    };
  }

  const baseModelId =
    meta?.baseModelId?.trim() || (hasSlug ? trimmedId.slice(0, atIdx).trim() : trimmedId);

  let agentName = meta?.agentName?.trim() || "";
  let subscriptionTier = meta?.subscriptionTier?.trim() || "";
  let reasoningEffort = meta?.reasoningEffort?.trim() || "";

  if (hasSlug && (!agentName || !subscriptionTier)) {
    const segs = trimmedId
      .slice(atIdx + "@agent:".length)
      .split(":")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!agentName && segs[0]) agentName = humanizeSlugSegment(segs[0]);
    if (!subscriptionTier && segs[1]) subscriptionTier = humanizeSlugSegment(segs[1]);
    if (!reasoningEffort && segs[2]) reasoningEffort = segs[2];
  }

  const agentFull = agentName
    ? meta?.agentVersion
      ? `${agentName} v${meta.agentVersion}`
      : agentName
    : null;
  const agentShort = agentName ? compactAgentDisplayName(agentName) : null;
  const subscriptionFull = subscriptionTier || null;
  const subscriptionShort = subscriptionTier
    ? compactSubscriptionLabel(subscriptionTier, baseModelId)
    : null;
  const effortLabel = formatEffortDisplay(reasoningEffort);
  const enrolledDate = meta?.enrolledAt ? meta.enrolledAt.slice(0, 10) : null;
  const compactChips = [agentShort, subscriptionShort, effortLabel].filter(
    (x): x is string => Boolean(x)
  );
  const compactSummary = compactChips.length > 0 ? compactChips.join(" / ") : null;

  return {
    baseModelId,
    isAgentBaseline: true,
    agentShort,
    agentFull,
    subscriptionShort,
    subscriptionFull,
    effortLabel,
    enrolledDate,
    compactChips,
    compactSummary,
  };
}

/**
 * Format a model ID cleanly for single-line text slots (dropdowns, report headlines,
 * tooltips, Markdown summaries): strips raw `@agent:...` slugs into
 * `<baseModelId> (<Agent> / <Subscription> / <Effort>)`.
 */
export function formatModelDisplayLabel(
  modelId: string,
  meta?: AgentEnrollmentMeta | null
): string {
  const parts = parseAgentDisplayParts(modelId, meta);
  if (!parts.isAgentBaseline || !parts.compactSummary) return parts.baseModelId;
  return `${parts.baseModelId} (${parts.compactSummary})`;
}

/** Format compact metadata summary for a subagent-enrolled baseline cluster. */
export function formatAgentEnrollmentBadge(
  meta: AgentEnrollmentMeta,
  locale: Locale = "zh-CN"
): string {
  const agentPart = meta.agentVersion ? `${meta.agentName} v${meta.agentVersion}` : meta.agentName;
  const parts = [agentPart, meta.subscriptionTier];
  const effort = formatEffortDisplay(meta.reasoningEffort);
  if (effort) {
    parts.push(locale === "zh-CN" ? `思考 ${effort}` : `Effort ${effort}`);
  }
  return parts.join(" / ");
}

/**
 * Build a neutral informational notice whenever the Top-1 nearest neighbor is a
 * subagent-enrolled wrapper cluster. Subscription tier is stated matter-of-factly
 * as provenance context (never raised as an alarm).
 */
export function buildNearestAgentBaselineNotice(
  candidates: readonly Pick<CandidateMatch, "modelId" | "matchScore" | "agentEnrollment">[],
  locale: Locale = "zh-CN",
  options: { scoringMode?: ScoringMode } = {}
): NearestAgentBaselineNotice | null {
  const top = candidates[0];
  if (!top?.agentEnrollment) return null;

  const e = top.agentEnrollment;
  const isSelfAuditMode = options.scoringMode === "subagent_self_audit";
  const closestRaw = candidates.find((c) => !c.agentEnrollment) ?? null;
  const agentLabel = e.agentVersion ? `${e.agentName} v${e.agentVersion}` : e.agentName;
  const enrolledDate = (e.enrolledAt || "").slice(0, 10) || "unknown";
  const effortZh = e.reasoningEffort ? ` ｜ 思考档位：${e.reasoningEffort}` : "";
  const effortEn = e.reasoningEffort ? ` | Reasoning: ${e.reasoningEffort}` : "";
  const rawRefZh = closestRaw
    ? `（最近邻纯裸 API 参考：${closestRaw.modelId}，${closestRaw.matchScore}/100）`
    : "";
  const rawRefEn = closestRaw
    ? ` (closest bare-API reference: ${closestRaw.modelId}, ${closestRaw.matchScore}/100)`
    : "";

  const message =
    locale === "zh-CN"
      ? isSelfAuditMode
        ? `提示：最近邻命中子代理封装样本簇（模型：${e.baseModelId} ｜ Agent：${agentLabel} ｜ 订阅：${e.subscriptionTier}${effortZh}，采集于 ${enrolledDate}），可作为 Agent 封装环境参考${rawRefZh}。`
        : `提示：最近邻命中子代理封装样本簇（模型：${e.baseModelId} ｜ Agent：${agentLabel} ｜ 订阅：${e.subscriptionTier}${effortZh}，采集于 ${enrolledDate}）。该基准包含宿主机 Agent 系统提示词封装，非纯裸 API 基准${rawRefZh}。`
      : isSelfAuditMode
        ? `Note: Nearest neighbor matched a subagent-enrolled wrapper cluster (Model: ${e.baseModelId} | Agent: ${agentLabel} | Subscription: ${e.subscriptionTier}${effortEn}, enrolled ${enrolledDate}), serving as a wrapped-Agent reference${rawRefEn}.`
        : `Note: Nearest neighbor matched a subagent-enrolled wrapper cluster (Model: ${e.baseModelId} | Agent: ${agentLabel} | Subscription: ${e.subscriptionTier}${effortEn}, enrolled ${enrolledDate}). This cluster reflects host Agent system-prompt wrapping rather than a bare API call${rawRefEn}.`;

  return {
    candidateModelId: top.modelId,
    enrollment: e,
    closestRawApiModelId: closestRaw?.modelId ?? null,
    closestRawApiMatchScore: closestRaw?.matchScore ?? null,
    isSelfAuditMode,
    message,
  };
}

export const SELECTABLE_PROTOCOLS: readonly ApiProtocol[] = [
  "auto",
  "openai-chat",
  "openai-responses",
  "anthropic-messages",
  "cloudflare",
];

/**
 * Format a protocol identifier into its full human-readable name across CLI, TUI, and WebUI.
 */
export function formatProtocolLabel(
  protocol: ApiProtocol | NormalizedProtocol | string | undefined,
  locale: Locale = "en-US"
): string {
  const raw = (protocol ?? "auto").trim().toLowerCase().replace(/_/g, "-");
  if (raw === "" || raw === "auto") {
    return locale === "zh-CN" ? "自动识别 (Auto)" : "Auto Detect";
  }
  if (
    raw === "openai-chat" ||
    raw === "openai" ||
    raw === "cc" ||
    raw === "chat-completions" ||
    raw === "openai-cc" ||
    raw === "chat"
  ) {
    return "OpenAI Chat Completions";
  }
  if (
    raw === "openai-responses" ||
    raw === "responses" ||
    raw === "openai-resp" ||
    raw === "resp"
  ) {
    return "OpenAI Responses";
  }
  if (
    raw === "anthropic-messages" ||
    raw === "anthropic" ||
    raw === "messages" ||
    raw === "claude-code" ||
    raw === "cc-anthropic" ||
    raw === "claude-code-messages"
  ) {
    return "Anthropic Messages";
  }
  if (
    raw === "cloudflare" ||
    raw === "cf" ||
    raw === "workers-ai" ||
    raw === "cloudflare-workers-ai" ||
    raw === "cloudflare-rest"
  ) {
    return "Cloudflare Workers AI";
  }
  if (
    raw === "cloudflare-gateway" ||
    raw === "cf-gateway" ||
    raw === "cf-ai-v1" ||
    raw === "ai-gateway"
  ) {
    return "Cloudflare AI Gateway";
  }
  return String(protocol);
}
