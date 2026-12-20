#!/usr/bin/env node


// src/cli/main.ts
import { mkdirSync as mkdirSync2, readFileSync as readFileSync4, writeFileSync as writeFileSync2 } from "node:fs";
import { dirname as dirname3, resolve as resolve4 } from "node:path";

// src/core/dataLoader.ts
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
var explicitDataDir = null;
function setDataDirOverride(dir) {
  explicitDataDir = dir ? resolve(dir) : null;
}
function resolveSkillDataDir() {
  if (explicitDataDir) {
    return explicitDataDir;
  }
  const envDir = process.env.MODELPRISM_DATA_DIR?.trim();
  if (envDir) {
    return resolve(envDir);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../data"),
    // bundled: scripts/modelprism.mjs -> data/
    resolve(here, "../../data"),
    // source:  src/core/dataLoader.ts -> data/
    resolve(here, "data")
    // root fallback
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, "prompts.json"))) {
      return dir;
    }
  }
  return candidates[0];
}
async function readSkillDataJson(filename) {
  const dataDir = resolveSkillDataDir();
  const plainPath = resolve(dataDir, filename);
  if (existsSync(plainPath)) {
    const raw = readFileSync(plainPath, "utf8");
    return JSON.parse(raw);
  }
  const gzPath = resolve(dataDir, `${filename}.gz`);
  if (existsSync(gzPath)) {
    const compressed = readFileSync(gzPath);
    const raw = gunzipSync(compressed).toString("utf8");
    return JSON.parse(raw);
  }
  throw new Error(
    `Offline data asset "${filename}" (or "${filename}.gz") not found in "${dataDir}".`
  );
}

// src/core/i18n.ts
function formatStage2Suffix(locale, recS2, plan, actionWarning = false) {
  if (!recS2) return "";
  const mode = plan?.mode ?? (actionWarning ? "independent" : "append");
  const calls = plan?.calls ?? (mode === "independent" ? 60 : 30);
  if (locale === "zh-CN") {
    const verb2 = mode === "independent" ? "\u6267\u884C\u72EC\u7ACB\u590D\u6838" : "\u52A0\u6D4B\u590D\u6838";
    const tail2 = actionWarning ? "\u540E\u518D\u505A\u505C\u7528\u6216\u5207\u6362\u51B3\u7B56\u3002" : "\u786E\u8BA4\u3002";
    return `\u5EFA\u8BAE${verb2}\uFF08+${calls} \u9898\uFF09${tail2}`;
  }
  const verb = mode === "independent" ? "Run an independent re-check" : "Run a re-check";
  const tail = actionWarning ? "to confirm before taking action." : "to confirm.";
  return ` ${verb} (+${calls} calls) ${tail}`;
}
function formatCrossProviderLowBudgetSuffix(locale, mode, lowBudget) {
  if (mode !== "cross_provider" || !lowBudget) return "";
  return locale === "zh-CN" ? " \u672C\u6B21\u8DE8\u4F9B\u5E94\u5546\u5BF9\u7167\u4EC5\u4F9B\u521D\u7B5B\u3002\u8BF7\u7528\u6DF1\u5EA6\u6A21\u5F0F\u590D\u6838\uFF08\u4E2D\u82F1 20 \u7EC4\uFF0C\u6BCF\u4FA7\u6BCF\u7EC4 6 \u6B21\uFF09\uFF0C\u5E76\u6838\u5BF9\u6709\u6548\u56DE\u7B54\u6570\u3002" : " Cross-provider screening only. Recheck with Deep (20 English and Chinese groups \xD7 6 per side) and verify response coverage.";
}
var EN_US = {
  locale: "en-US",
  verdictLabels: {
    match: "Verified Match",
    suspicious: "Suspicious / Borderline",
    mismatch: "Mismatch Detected",
    unknown: "Unverified / Unknown"
  },
  sameModelVariantLabel: "Same Model (Suspected Variant)",
  compareLabels: {
    same_model: "Same Model",
    drifted: "Behavioral Drift",
    different_model: "Different Model",
    insufficient_data: "Insufficient Data"
  },
  verdictHeadlines: {
    limitedCoverage: (claimed, score, groups) => `Limited coverage for ${claimed} (${groups}/20 comparable groups, ${score}/100)`,
    match: (claimed, score) => `Matches ${claimed} (${score}/100)`,
    matchWithSurfaceDrift: (claimed, score) => `Matches ${claimed} \u2014 output format differs slightly (${score}/100)`,
    stealthTentativeMatch: (claimed) => `Tentative match for ${claimed} \u2014 sparse Stealth reference (explicit confirmation required)`,
    suspicious: (claimed) => `Borderline match for ${claimed}`,
    suspiciousLowNeighbors: (claimed) => `Borderline match for ${claimed} \u2014 Attribution inconclusive, cause unknown`,
    suspiciousSubagentWrapperDrift: (claimed) => `Aligned with ${claimed} under host wrapper shift (borderline vs bare-API baseline)`,
    sameModelVariant: (_claimed, top) => `Same model (suspected variant): closer to ${top}`,
    mismatchSwap: (claimed, top) => `Likely swapped to ${top} (declared ${claimed})`,
    mismatchDowngrade: (claimed, top) => `Likely substituted with same-family ${top} (declared ${claimed})`,
    mismatchNearNeighborClue: (claimed, top) => `Does not match ${claimed} \u2014 Core palette close to ${top} (below hard gate)`,
    mismatchTightUnlisted: (claimed) => `Does not match ${claimed} \u2014 No matching baseline in library (single-model distribution)`,
    mismatchTentative: (claimed) => `Does not match ${claimed}`,
    mismatchUnknown: (claimed) => `Does not match ${claimed}`,
    mismatchLowNeighbors: (claimed) => `Does not match ${claimed} \u2014 Attribution inconclusive, cause unknown`,
    suspiciousTightUnlisted: (claimed) => `Borderline match for ${claimed} \u2014 No close baseline in library (single-model distribution)`,
    unknownModel: (claimed, top) => claimed.trim() ? `Unlisted model: ${claimed}` : top ? `Blind check complete \u2014 closest to ${top}` : "Blind check complete",
    unknownModelLowNeighbors: (claimed, isSelfAudit) => {
      const clean = claimed.trim();
      if (isSelfAudit) {
        return clean ? `Unlisted model: ${clean} \u2014 No high-confidence library match (or shifted by host harness)` : "Blind self-audit \u2014 No high-confidence library match (unlisted model or host harness shift)";
      }
      return clean ? `Unlisted model: ${clean} \u2014 Attribution inconclusive, cause unknown` : "Blind check \u2014 Attribution inconclusive, cause unknown";
    },
    unknownStealthMissing: (claimed) => `No Stealth baseline for ${claimed}`,
    insufficientReference: (claimed) => `Reference baseline has too few samples: ${claimed}`,
    insufficientData: () => "Insufficient valid responses to verify"
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) => `Color distribution aligns with ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}).`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) => `Core colors match ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}), with minor gateway formatting drift (Hex JSD ${hexJsd.toFixed(3)}).`,
    stealthTentativeMatch: (claimed, energy, tau, refMedianN, stage2Plan) => `Single-round Stealth colors sit within threshold \u03C4 for ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}), but its Stealth reference has only ~${Math.round(refMedianN)} samples/prompt (<=2), which is too sparse for a definitive green-light match. Supplement explicit probes (${stage2Plan?.preset === "standard" ? `+${stage2Plan.calls} Standard` : "Standard or Recommended mode"}) to confirm.`,
    dualBaselineHiddenCotHint: (label, stdDist, stdScore, cotDist, cotScore, chosenProfile) => ` Dual-baseline check (suspected stripped thinking): ${label} standard ${stdDist.toFixed(4)} (${stdScore}/100) vs cot_low ${cotDist.toFixed(4)} (${cotScore}/100); scored against the closer ${chosenProfile} baseline.`,
    dualBaselineHiddenCotNoRefHint: (label) => ` Dual-baseline note (suspected stripped thinking): no cot_low baseline on file for ${label}; scored against standard only, and hidden reasoning may shift colors slightly.`,
    suspicious: (claimed, energy, tau, top, recS2, stage2Plan) => `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold \u03C4 (${tau.toFixed(4)}); closest match is ${top}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate, stage2Plan) => `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold \u03C4 (${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    suspiciousSubagentWrapperDrift: (claimed, energy, tau, hybridReg, tauHybridReg, manifold, tauManifold, topId, claimedIsTop1) => `Single-scale distance to bare-API ${claimed} (${energy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}) is slightly elevated by host Agent system-prompt wrapping, while cross-wrapper multi-scale metrics remain aligned (hybrid_reg ${hybridReg.toFixed(4)} vs ${tauHybridReg.toFixed(4)}, manifold ${manifold.toFixed(4)} vs ${tauManifold.toFixed(4)})${claimedIsTop1 ? ` and ${topId} ranks #1` : " with no other library model passing attribution"}. This does not prove model substitution; enroll a same-agent baseline or run same-harness A/B comparison to verify cleanly.`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2, stage2Plan) => `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold \u03C4 (${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while answers stayed consistent (\u0394=${disp.toFixed(3)}).${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted, stage2Plan) => unlisted ? `No separate reference for ${claimed}; results align with its same-family variant ${top} (${claimedDist.toFixed(4)} vs \u03C4 ${tau.toFixed(4)}).${formatStage2Suffix("en-US", recS2, stage2Plan)}` : `Closer to ${top} (${topEnergy.toFixed(4)}) than ${claimed} (${claimedDist.toFixed(4)} vs \u03C4 ${tau.toFixed(4)}); both share the same base model variant.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy, recS2, stage2Plan) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)}) and closely matches ${top} (${topEnergy.toFixed(4)}, ${topScore}/100).${formatStage2Suffix("en-US", recS2, stage2Plan, true)}`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy, recS2, stage2Plan) => `Declared ${claimed} (${claimedEnergy.toFixed(4)}), but replies align closer to same-family (${family}) ${top} (${topEnergy.toFixed(4)}).${formatStage2Suffix("en-US", recS2, stage2Plan, true)}`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2, stage2Plan) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}). Replies are consistent and closest to ${sameFamily ? "same-family " : ""}${top} (${topScore}/100, +${gap12} ahead of #2), but stayed below the ${cutoff} confirmation bar.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2, stage2Plan) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while replies stayed consistent (\u0394=${disp.toFixed(3)}), pointing to an unlisted model or system-prompt shift.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    mismatchTentative: (claimed, claimedEnergy, tau, _top, stage2Plan) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}). Too few samples to identify the exact model yet.${formatStage2Suffix("en-US", true, stage2Plan)}`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}), with no close match in the library.`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate, stage2Plan) => `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    stealthSmallBaselineHint: (claimed, refMedianN) => ` Note: ${claimed} has a small Stealth reference (~${Math.round(refMedianN)} samples/prompt); run Standard or Deep mode to confirm.`,
    standardSmallBaselineHint: (claimed, refMedianN) => ` Note: ${claimed} has a small reference (~${Math.round(refMedianN)} samples/prompt), which can make the distance reading noisier.`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2, stage2Plan) => `${claimed} still ranks #1 across the library with matching colors (Hex JSD ${hexJsd.toFixed(3)}), though distance (${energy.toFixed(4)}) slightly exceeds \u03C4 (${tau.toFixed(4)}). Because its reference is small (~${Math.round(refMedianN)} samples/prompt), this is marked borderline instead of mismatch.${formatStage2Suffix("en-US", recS2, stage2Plan)}`,
    unknownModel: (claimed, top, topScore) => {
      const clean = claimed.trim();
      if (!clean) {
        return top ? `Blind 1:N check (no claimed model). Closest reference: ${top} (${topScore}/100).` : "Blind 1:N check (no claimed model), with no close match in the library.";
      }
      return top ? `No reference on file for "${clean}". Closest match: ${top} (${topScore}/100).` : `No reference on file for "${clean}". You can save this run as your own reference.`;
    },
    unknownModelLowNeighbors: (claimed, gate, isSelfAudit) => {
      const clean = claimed.trim();
      const reason = isSelfAudit ? formatSelfAuditLowNeighborReason("en-US", gate) : formatLowNeighborReason("en-US", gate);
      return clean ? `No reference on file for "${clean}", and ${reason}.` : `${isSelfAudit ? "Blind self-audit" : "Blind 1:N check"} (no claimed model), and ${reason}.`;
    },
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) => {
      const reason = formatLowNeighborReason("en-US", gate);
      const capReason = reason.charAt(0).toUpperCase() + reason.slice(1);
      return `"${claimed}" has no Stealth reference yet. Switch to Quick, Standard, or Deep mode instead.${lowNeighbors ? ` ${capReason}.` : top ? ` Closest Stealth model: ${top} (${topScore}/100).` : ""}`;
    },
    insufficientReference: (claimed, shared, qualified, minRequired, isCustom) => `Reference baseline (${claimed}) overlaps on only ${shared} prompt group(s), with ${qualified} meeting repeat requirements on both sides (need at least ${minRequired}). ${isCustom ? "Too few reference samples \u2014 enroll more samples into this baseline before verifying." : "Too few reference samples on file to verify reliably."}`,
    insufficientData: (validCells, detail) => detail && detail.plannedCalls > 0 ? `Only ${detail.validResponses} of ${detail.plannedCalls} planned calls produced a valid color (${detail.completedResponses} responded${detail.failedCalls > 0 ? `, ${detail.failedCalls} failed` : ""}, ${detail.qualifiedCells} prompt group(s) reached required repeats); unable to verify.` : `Only ${validCells} valid prompt group(s) collected; at least 2 are required.`
  },
  compareHeadlines: {
    same_model: (score, lowBudget) => lowBudget ? `Preliminary match \u2014 low-budget screening (${score}/100)` : `Consistent behavior \u2014 likely the same model (${score}/100)`,
    drifted: (score, lowBudget) => lowBudget ? `Preliminary drift \u2014 low-budget screening (${score}/100)` : `Moderate drift detected between endpoints (${score}/100)`,
    different_model: (score, lowBudget) => lowBudget ? `Preliminary divergence \u2014 low-budget screening (${score}/100)` : `Different underlying model behavior (${score}/100)`,
    insufficient_data: () => "Insufficient valid samples to compare"
  },
  compareSummaries: {
    same_model: (dist, tau, pVal, mode, lowBudget) => (mode === "cross_provider" ? `Cross-provider color distributions align under the calibrated hybrid distance (${dist.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}).` : `Both snapshots share compatible color geometry (energy ${dist.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}).`) + formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    drifted: (dist, tau, hexJsd, pVal, mode, lowBudget) => (mode === "cross_provider" ? `Cross-provider hybrid distance (${dist.toFixed(4)} vs ${tau.toFixed(4)}) sits in the borderline cross-host band (Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}), which can reflect serving precision, quantization, or backend differences rather than different weights.` : `Color geometry stays near the threshold (energy ${dist.toFixed(4)} vs ${tau.toFixed(4)}), with discrete drift (Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}), consistent with cross-gateway routing, sampling parameters, or minor checkpoint shifts.`) + formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    different_model: (dist, tau, pVal, mode, lowBudget) => (mode === "cross_provider" ? `Cross-provider hybrid distance exceeds the cross-host band (${dist.toFixed(4)} vs ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}), which may reflect serving, model or version differences.` : `Color distributions differ (energy ${dist.toFixed(4)} > ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}), indicating different model weights or checkpoint changes.`) + formatCrossProviderLowBudgetSuffix("en-US", mode, lowBudget),
    insufficient_data: (shared, stats) => stats ? `Of ${stats.plannedCallsA}/${stats.plannedCallsB} planned calls, Endpoint A yielded ${stats.validResponsesA} valid color(s) (${stats.completedResponsesA} responded) and Endpoint B yielded ${stats.validResponsesB} (${stats.completedResponsesB} responded), with ${stats.qualifiedSharedCells} qualified overlapping group(s) (${shared} total shared); unable to compare.` : `Only ${shared} overlapping valid cell(s) found between the two snapshots.`
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "Thinking mode active",
      detail: (count, pct) => `${count} response(s) (${pct}) included thinking traces.`
    },
    hidden_token_overhead: {
      title: "Suspected stripped / hidden thinking tokens",
      detail: (count, pct, minTokens = 35, medOut, medEst) => medOut != null && medEst != null ? `${count} response(s) (${pct}) exposed no reasoning field yet billed far more output tokens than visible text (median ${medOut} billed vs ~${medEst} estimated visible tokens, exceeding 2.2\xD7+25), suggesting upstream thinking with stripped reasoning blocks.` : `${count} response(s) (${pct}) billed over ${minTokens} output tokens for a short color reply, suggesting hidden or stripped reasoning.`
    },
    injected_system_prompt: {
      title: "High input token count",
      detail: (count, pct, medTokens, medCached) => `The median billed input for ${count} flagged calls (${pct}) was ${medTokens} tokens${medCached != null ? ` (~${medCached} cached)` : ""}. Templates, extra context or billing conventions can affect length. Length alone cannot establish prompt injection and does not lower the score.`
    },
    input_token_variance: {
      title: "Input token counts vary for identical prompts",
      detail: (cellCount, totalCells, examples) => `Identical questions billed different input token counts in ${cellCount}/${totalCells} groups (${examples.join("; ")}), which can reflect differences in templates, system prompts or routing.`
    },
    mixed_upstream_telemetry: {
      title: "Multiple upstream response or billing patterns observed",
      detail: (reasons) => `Observed multiple upstream response or billing patterns within this run (${reasons.join("; ")}). This may reflect multi-provider load balancing or mixed routing.`
    },
    response_caching_suspect: {
      title: "Cached replies suspected",
      detail: (cells) => `Returned the exact same color far faster than normal in: ${cells.join(", ")}.`
    },
    low_entropy_replay_suspect: {
      title: "Overly repetitive replies",
      detail: (qEnt, rEnt) => `Color variety (${qEnt} bits) dropped below 25% of the reference (${rEnt} bits), suggesting caching or locked sampling.`
    },
    t0_non_determinism: {
      title: "Inconsistent replies at T=0",
      detail: (cells) => `${cells} prompt group(s) returned different colors even when temperature was set to 0.`
    },
    low_validity_rate: {
      title: "Many replies failed to parse",
      detail: (pct) => `Only ${pct} of replies contained a recognizable color.`
    },
    reported_model_mismatch: {
      title: "Returned model name differs",
      detail: (claimed, reported) => `The selected reference is "${claimed}". The recorded model names differ (${reported.join(", ")}).`
    },
    awq_deployment_label: {
      title: "AWQ deployment label",
      detail: (claimed) => `The recorded request and response names match and add an AWQ suffix to "${claimed}". No name penalty applies. The label alone cannot verify the model or quantization.`
    },
    cross_gateway_surface_drift: {
      title: "Slight formatting difference",
      detail: (hexJsd, energyReg) => `Color formatting differed slightly (Hex JSD ${hexJsd}) while the underlying colors still matched (distance ${energyReg}) \u2014 typical of relay routing.`
    },
    probe_interception_pong: {
      title: "Probes intercepted",
      detail: (count, pct) => `${count} call(s) (${pct}) returned a canned placeholder reply ("pong") instead of reaching the model. Retry with Stealth mode or the alternate prompt format.`
    },
    non_canonical_anthropic_id: {
      title: "Abnormal Claude response IDs",
      detail: (badCount, total, pct, badChars) => `${badCount}/${total} (${pct}) Claude response IDs did not follow Anthropic's standard format${badChars.length > 0 ? ` (unexpected characters: ${badChars.join(", ")})` : ""}, suggesting relay-rewritten responses.`
    },
    forged_thinking_signature: {
      title: "Suspected forged Claude thinking signature",
      detail: (count, pct) => `${count} response(s) (${pct}) returned a non-official signature format instead of Anthropic's signed thinking block.`
    },
    thinking_signature_size_anomaly: {
      title: "Hidden thinking usage suspected",
      detail: (count, pct, medianKb) => `${count} response(s) (${pct}) reported 0 thinking tokens while returning ~${medianKb} KB of encrypted thinking data.`
    },
    leaked_control_tag: {
      title: "Non-official control tags leaked in reply",
      detail: (count, pct, tags) => `${count} response(s) (${pct}) leaked internal/proxy control tags (${tags.join(", ")}) directly in raw output, pointing to a reverse-proxy or custom template wrapper.`
    },
    impossible_token_arithmetic: {
      title: "Impossible output token arithmetic",
      detail: (count, pct, example) => `${count} valid color reply/replies (${pct}) reported fewer visible output tokens than physically required to encode the color (${example}), suggesting local relay usage estimation or billing distortion.`
    },
    constant_pegged_output_tokens: {
      title: "Output tokens pegged to a constant value",
      detail: (peggedTokens, count, total, distinctOutputs) => `${count}/${total} non-truncated calls billed an identical ${peggedTokens} output tokens across ${distinctOutputs} distinct color replies, pointing to synthetic or fixed-cap usage reporting.`
    }
  },
  ui: {
    appName: "ModelPrism",
    tagline: "Color-Fingerprint Model Verification Tool",
    stage1Label: "Initial Check",
    stage2Label: "Re-check",
    customLabel: "Custom Check",
    recommendStage2Banner: "Borderline result \u2014 run a re-check (+30 calls) to confirm.",
    metrics: {
      energy_reg: "Regularized Energy",
      u_reg_clipped: "Unbiased U-Energy",
      hybrid: "Hybrid Composite",
      robust_manifold: "Robust Manifold",
      voxel_jsd: "Voxel JSD (8x8x8)",
      hex_jsd: "Exact Hex JSD",
      w2_raw: "Bures-Wasserstein W2",
      side_jsd: "Syntax & Thinking JSD"
    }
  }
};
var ZH_CN = {
  locale: "zh-CN",
  verdictLabels: {
    match: "\u9A8C\u8BC1\u4E00\u81F4",
    suspicious: "\u53EF\u7591 / \u4E34\u754C",
    mismatch: "\u68C0\u6D4B\u5230\u6A21\u578B\u4E0D\u7B26",
    unknown: "\u672A\u77E5 / \u672A\u6536\u5F55"
  },
  sameModelVariantLabel: "\u540C\u6A21\u578B\uFF08\u7591\u4F3C\u53D8\u4F53\uFF09",
  compareLabels: {
    same_model: "\u540C\u4E00\u6A21\u578B",
    drifted: "\u884C\u4E3A\u6F02\u79FB",
    different_model: "\u4E0D\u540C\u6A21\u578B",
    insufficient_data: "\u6570\u636E\u4E0D\u8DB3"
  },
  verdictHeadlines: {
    limitedCoverage: (claimed, score, groups) => `\u4E0E ${claimed} \u53EF\u6BD4\u8F83\u7684\u9898\u7EC4\u4EC5 ${groups}/20\uFF08${score}/100\uFF09`,
    match: (claimed, score) => `\u4E0E ${claimed} \u4E00\u81F4\uFF08${score}/100\uFF09`,
    matchWithSurfaceDrift: (claimed, score) => `\u4E0E ${claimed} \u4E00\u81F4\uFF0C\u4EC5\u8F93\u51FA\u683C\u5F0F\u7565\u6709\u5DEE\u5F02\uFF08${score}/100\uFF09`,
    stealthTentativeMatch: (claimed) => `\u6682\u5B9A\u543B\u5408 ${claimed}\uFF08\u4F2A\u88C5\u53C2\u8003\u6837\u672C\u8FC7\u5C11\uFF0C\u987B\u8865\u663E\u5F0F\u9898\u590D\u6838\uFF09`,
    suspicious: (claimed) => `\u4E0E ${claimed} \u5DEE\u5F02\u4E34\u754C`,
    suspiciousLowNeighbors: (claimed) => `\u4E0E ${claimed} \u5DEE\u5F02\u4E34\u754C\uFF0C\u672A\u80FD\u53EF\u9760\u5F52\u56E0\uFF0C\u539F\u56E0\u5F85\u6838\u5B9E`,
    suspiciousSubagentWrapperDrift: (claimed) => `\u6838\u5FC3\u7279\u5F81\u8D34\u5408 ${claimed}\uFF0C\u5B58\u5728\u5BBF\u4E3B\u5C01\u88C5\u504F\u79FB\uFF08\u5BF9\u7167\u88F8 API \u4E34\u754C\uFF09`,
    sameModelVariant: (_claimed, top) => `\u540C\u6A21\u578B\uFF08\u7591\u4F3C\u53D8\u4F53\uFF09\uFF1A\u66F4\u63A5\u8FD1 ${top}`,
    mismatchSwap: (claimed, top) => `\u58F0\u660E ${claimed}\uFF0C\u5B9E\u6D4B\u66F4\u63A5\u8FD1 ${top}`,
    mismatchDowngrade: (claimed, top) => `\u58F0\u660E ${claimed}\uFF0C\u5B9E\u6D4B\u66F4\u63A5\u8FD1\u540C\u5BB6\u65CF\u6A21\u578B ${top}`,
    mismatchNearNeighborClue: (claimed, top) => `\u4E0E ${claimed} \u4E0D\u7B26\uFF0C\u6838\u5FC3\u8272\u677F\u63A5\u8FD1 ${top}\uFF08\u672A\u8FBE\u786C\u5F52\u56E0\u95E8\u69DB\uFF09`,
    mismatchTightUnlisted: (claimed) => `\u4E0E ${claimed} \u4E0D\u7B26\uFF0C\u6307\u7EB9\u5E93\u65E0\u5339\u914D\u57FA\u7EBF\uFF08\u5355\u6A21\u578B\u6536\u655B\u5206\u5E03\uFF09`,
    mismatchTentative: (claimed) => `\u4E0E ${claimed} \u4E0D\u7B26`,
    mismatchUnknown: (claimed) => `\u4E0E ${claimed} \u4E0D\u7B26`,
    mismatchLowNeighbors: (claimed) => `\u4E0E ${claimed} \u4E0D\u7B26\uFF0C\u672A\u80FD\u53EF\u9760\u5F52\u56E0\uFF0C\u539F\u56E0\u5F85\u6838\u5B9E`,
    suspiciousTightUnlisted: (claimed) => `\u4E0E ${claimed} \u5DEE\u5F02\u4E34\u754C\uFF0C\u6307\u7EB9\u5E93\u65E0\u5339\u914D\u57FA\u7EBF\uFF08\u5355\u6A21\u578B\u6536\u655B\u5206\u5E03\uFF09`,
    unknownModel: (claimed, top) => claimed.trim() ? `\u672A\u6536\u5F55\u6A21\u578B\uFF1A${claimed}` : top ? `\u5168\u5E93\u76F2\u6D4B\u5B8C\u6210\uFF0C\u6700\u63A5\u8FD1 ${top}` : "\u5168\u5E93\u76F2\u6D4B\u5B8C\u6210",
    unknownModelLowNeighbors: (claimed, isSelfAudit) => {
      const clean = claimed.trim();
      if (isSelfAudit) {
        return clean ? `\u672A\u6536\u5F55\u6A21\u578B\uFF1A${clean}\uFF0C\u6307\u7EB9\u5E93\u65E0\u9AD8\u7F6E\u4FE1\u5339\u914D\uFF08\u6216\u53D7\u5BBF\u4E3B\u63D0\u793A\u8BCD/\u53C2\u6570\u504F\u79FB\u5F71\u54CD\uFF09` : "\u5168\u5E93\u76F2\u6D4B\u81EA\u68C0\uFF1A\u6307\u7EB9\u5E93\u65E0\u9AD8\u7F6E\u4FE1\u5339\u914D\uFF08\u672A\u6536\u5F55\u6A21\u578B\u6216\u53D7\u5BBF\u4E3B\u63D0\u793A\u8BCD/\u53C2\u6570\u504F\u79FB\u5F71\u54CD\uFF09";
      }
      return clean ? `\u672A\u6536\u5F55\u6A21\u578B\uFF1A${clean}\uFF0C\u672A\u80FD\u53EF\u9760\u5F52\u56E0\uFF0C\u539F\u56E0\u5F85\u6838\u5B9E` : "\u5168\u5E93\u76F2\u6D4B\uFF1A\u672A\u80FD\u53EF\u9760\u5F52\u56E0\uFF0C\u539F\u56E0\u5F85\u6838\u5B9E";
    },
    unknownStealthMissing: (claimed) => `${claimed} \u7F3A\u5C11\u9690\u853D\u63A2\u9488\u57FA\u7EBF`,
    insufficientReference: (claimed) => `\u53C2\u8003\u6837\u672C\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u6838\u9A8C\uFF1A${claimed}`,
    insufficientData: () => "\u6709\u6548\u989C\u8272\u6837\u672C\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u5B8C\u6210\u6821\u9A8C"
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) => `\u8272\u5F69\u5206\u5E03\u4E0E ${claimed} \u53C2\u8003\u6837\u672C\u543B\u5408\uFF08\u80FD\u91CF\u8DDD\u79BB ${energy.toFixed(4)} <= \u9608\u503C ${tau.toFixed(4)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\u3002`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) => `\u6838\u5FC3\u8272\u5F69\u4E0E ${claimed} \u4E00\u81F4\uFF08\u80FD\u91CF\u8DDD\u79BB ${energy.toFixed(4)} <= ${tau.toFixed(4)}\uFF09\uFF0C\u4EC5\u8F93\u51FA\u683C\u5F0F\u7565\u6709\u5DEE\u5F02\uFF08Hex JSD ${hexJsd.toFixed(3)}\uFF09\u3002`,
    stealthTentativeMatch: (claimed, energy, tau, refMedianN, stage2Plan) => `\u5355\u8F6E\u4F2A\u88C5\u63A2\u9488\u7ED3\u679C\u843D\u5728 ${claimed} \u9608\u503C \u03C4 \u5185\uFF08\u80FD\u91CF\u8DDD\u79BB ${energy.toFixed(4)} <= ${tau.toFixed(4)}\uFF09\uFF0C\u4F46\u8BE5\u6A21\u578B\u4F2A\u88C5\u53C2\u8003\u5E93\u6BCF\u9898\u4EC5\u7EA6 ${Math.round(refMedianN)} \u4E2A\u6837\u672C\uFF08\u22642\uFF09\uFF0C\u5355\u8F6E\u4F2A\u88C5\u4E0D\u8DB3\u4EE5\u76F4\u63A5\u51FA\u5177\u7EFF\u706F\u4E00\u81F4\u7ED3\u8BBA\uFF1B\u5FC5\u987B\u8865\u8DD1\u663E\u5F0F\u63A2\u9488\uFF08${stage2Plan?.preset === "standard" ? `\u8FFD\u52A0 ${stage2Plan.calls} \u9898\u6807\u51C6\u663E\u5F0F\u590D\u6838` : "\u6807\u51C6\u6216\u63A8\u8350\u6A21\u5F0F"}\uFF09\u786E\u8BA4\u3002`,
    dualBaselineHiddenCotHint: (label, stdDist, stdScore, cotDist, cotScore, chosenProfile) => ` \u53CC\u57FA\u7EBF\u5BF9\u7167\uFF08\u7591\u4F3C\u5265\u79BB\u601D\u8003\u5757\uFF09\uFF1A${label} standard \u8DDD\u79BB ${stdDist.toFixed(4)}\uFF08${stdScore}/100\uFF09vs cot_low \u8DDD\u79BB ${cotDist.toFixed(4)}\uFF08${cotScore}/100\uFF09\uFF0C\u5F53\u524D\u5DF2\u6309\u66F4\u8D34\u5408\u7684 ${chosenProfile} \u57FA\u7EBF\u8BA1\u5206\u3002`,
    dualBaselineHiddenCotNoRefHint: (label) => ` \u53CC\u57FA\u7EBF\u63D0\u793A\uFF08\u7591\u4F3C\u5265\u79BB\u601D\u8003\u5757\uFF09\uFF1A\u5E93\u4E2D\u6682\u65E0 ${label} \u7684 cot_low \u57FA\u7EBF\uFF0C\u5F53\u524D\u4EC5\u6309 standard \u57FA\u7EBF\u6BD4\u5BF9\uFF0C\u9690\u5F62\u601D\u8003\u53EF\u80FD\u5BFC\u81F4\u8272\u5F69\u8F7B\u5FAE\u504F\u79FB\u3002`,
    suspicious: (claimed, energy, tau, top, recS2, stage2Plan) => `\u4E0E ${claimed} \u7684\u80FD\u91CF\u8DDD\u79BB\uFF08${energy.toFixed(4)}\uFF09\u63A5\u8FD1\u9608\u503C \u03C4\uFF08${tau.toFixed(4)}\uFF09\uFF0C\u76EE\u524D\u6700\u63A5\u8FD1 ${top}\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate, stage2Plan) => `\u4E0E ${claimed} \u7684\u80FD\u91CF\u8DDD\u79BB\uFF08${energy.toFixed(4)}\uFF09\u63A5\u8FD1\u9608\u503C \u03C4\uFF08${tau.toFixed(4)}\uFF09\uFF0C\u4E14${formatLowNeighborReason("zh-CN", gate)}\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    suspiciousSubagentWrapperDrift: (claimed, energy, tau, hybridReg, tauHybridReg, manifold, tauManifold, topId, claimedIsTop1) => `\u5BF9\u7167\u88F8 API \u57FA\u7EBF ${claimed} \u65F6\uFF0C\u5355\u5C3A\u5EA6\u65E0\u504F\u8DDD\u79BB\uFF08${energy.toFixed(4)} > \u03C4 ${tau.toFixed(4)}\uFF09\u53D7\u5BBF\u4E3B\u7CFB\u7EDF\u63D0\u793A\u8BCD\u5C01\u88C5\u504F\u79FB\u7565\u8D85\u9608\u503C\uFF0C\u4F46\u6297\u5C01\u88C5\u591A\u5C3A\u5EA6\u6307\u6807\u4ECD\u8D34\u5408\uFF08hybrid_reg ${hybridReg.toFixed(4)} vs ${tauHybridReg.toFixed(4)}\uFF0C\u6D41\u5F62 ${manifold.toFixed(4)} vs ${tauManifold.toFixed(4)}\uFF09${claimedIsTop1 ? `\u4E14 ${topId} \u4ECD\u5C45\u5168\u5E93\u7B2C 1` : "\u4E14\u5E93\u5185\u65E0\u5176\u4ED6\u6A21\u578B\u901A\u8FC7\u9AD8\u7F6E\u4FE1\u5F52\u56E0\u95E8\u9650"}\uFF0C\u4E0D\u6784\u6210\u6362\u82AF\u8BC1\u636E\uFF1B\u5EFA\u8BAE\u5728\u5F53\u524D Agent \u4E0B\u5F55\u5165\u540C\u5C01\u88C5\u57FA\u51C6\u6216\u8FD0\u884C\u540C\u5BBF\u4E3B A/B \u5BF9\u7167\u786E\u8BA4\u3002`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2, stage2Plan) => `\u4E0E ${claimed} \u7684\u80FD\u91CF\u8DDD\u79BB\uFF08${energy.toFixed(4)}\uFF09\u63A5\u8FD1\u9608\u503C \u03C4\uFF08${tau.toFixed(4)}\uFF09\u3002\u6A21\u578B\u5E93\u524D 10 \u540D\u5747\u4F4E\u4E8E ${cutoff} \u5206\uFF0C\u4F46\u56DE\u7B54\u7A33\u5B9A\u6536\u655B\uFF08\u0394=${disp.toFixed(3)}\uFF09\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted, stage2Plan) => unlisted ? `\u6A21\u578B\u5E93\u6682\u65E0 ${claimed} \u7684\u5355\u72EC\u6837\u672C\uFF0C\u5B9E\u6D4B\u7ED3\u679C\u4E0E\u540C\u7CFB\u5217\u53D8\u4F53 ${top} \u9AD8\u5EA6\u63A5\u8FD1\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedDist.toFixed(4)} vs \u9608\u503C ${tau.toFixed(4)}\uFF09\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}` : `\u5B9E\u6D4B\u66F4\u63A5\u8FD1 ${top}\uFF08\u80FD\u91CF\u8DDD\u79BB ${topEnergy.toFixed(4)}\uFF09\uFF0C\u4E0E ${claimed}\uFF08${claimedDist.toFixed(4)} vs \u9608\u503C ${tau.toFixed(4)}\uFF09\u5C5E\u4E8E\u540C\u4E00\u5E95\u5EA7\u7684\u4E0D\u540C\u53D8\u4F53\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy, recS2, stage2Plan) => `\u58F0\u660E\u4E3A ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)}\uFF09\uFF0C\u5B9E\u6D4B\u66F4\u63A5\u8FD1 ${top}\uFF08${topEnergy.toFixed(4)}\uFF0C\u5339\u914D\u5EA6 ${topScore}/100\uFF09\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan, true)}`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy, recS2, stage2Plan) => `\u58F0\u660E\u4E3A ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)}\uFF09\uFF0C\u5B9E\u6D4B\u66F4\u63A5\u8FD1\u540C\u7CFB\u5217\uFF08${family}\uFF09\u7684 ${top}\uFF08${topEnergy.toFixed(4)}\uFF09\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan, true)}`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2, stage2Plan) => `\u660E\u663E\u504F\u79BB ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}\uFF09\u3002\u56DE\u7B54\u7A33\u5B9A\uFF0C\u6700\u63A5\u8FD1${sameFamily ? "\u540C\u7CFB\u5217 " : ""}${top}\uFF08${topScore}/100\uFF0C\u9886\u5148\u7B2C 2 \u540D ${gap12} \u5206\uFF09\uFF0C\u4F46\u672A\u8FBE ${cutoff} \u5206\u786E\u8BA4\u7EBF\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2, stage2Plan) => `\u660E\u663E\u504F\u79BB ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}\uFF09\u3002\u6A21\u578B\u5E93\u524D 10 \u540D\u5747\u4F4E\u4E8E ${cutoff} \u5206\uFF0C\u4F46\u56DE\u7B54\u7A33\u5B9A\u6536\u655B\uFF08\u0394=${disp.toFixed(3)}\uFF09\uFF0C\u53EF\u80FD\u662F\u672A\u6536\u5F55\u6A21\u578B\u6216\u7CFB\u7EDF\u63D0\u793A\u8BCD\u6539\u5199\u5BFC\u81F4\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    mismatchTentative: (claimed, claimedEnergy, tau, _top, stage2Plan) => `\u660E\u663E\u504F\u79BB ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}\uFF09\u3002\u5F53\u524D\u9898\u6570\u8F83\u5C11\uFF0C${formatStage2Suffix("zh-CN", true, stage2Plan)}`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) => `\u660E\u663E\u504F\u79BB ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}\uFF09\uFF0C\u6A21\u578B\u5E93\u4E2D\u6682\u65E0\u63A5\u8FD1\u7684\u53C2\u8003\u6837\u672C\u3002`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate, stage2Plan) => `\u660E\u663E\u504F\u79BB ${claimed}\uFF08\u80FD\u91CF\u8DDD\u79BB ${claimedEnergy.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}\uFF09\uFF0C\u4E14${formatLowNeighborReason("zh-CN", gate)}\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    stealthSmallBaselineHint: (claimed, refMedianN) => ` \u6CE8\uFF1A${claimed} \u7684\u4F2A\u88C5\u53C2\u8003\u6837\u672C\u8F83\u5C11\uFF08\u6BCF\u9898\u7EA6 ${Math.round(refMedianN)} \u6B21\uFF09\uFF0C\u5EFA\u8BAE\u8865\u8DD1\u6807\u51C6\u6216\u6DF1\u5EA6\u6A21\u5F0F\u786E\u8BA4\u3002`,
    standardSmallBaselineHint: (claimed, refMedianN) => ` \u6CE8\uFF1A${claimed} \u7684\u53C2\u8003\u6837\u672C\u504F\u5C11\uFF08\u6BCF\u9898\u7EA6 ${Math.round(refMedianN)} \u6B21\uFF09\uFF0C\u7ED3\u679C\u6CE2\u52A8\u53EF\u80FD\u504F\u5927\u3002`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2, stage2Plan) => `${claimed} \u5728\u5168\u5E93\u4ECD\u6392\u7B2C 1 \u4E14\u989C\u8272\u9AD8\u5EA6\u543B\u5408\uFF08Hex JSD ${hexJsd.toFixed(3)}\uFF09\uFF0C\u4EC5\u80FD\u91CF\u8DDD\u79BB\uFF08${energy.toFixed(4)}\uFF09\u7565\u8D85\u9608\u503C \u03C4\uFF08${tau.toFixed(4)}\uFF09\u3002\u56E0\u8BE5\u6A21\u578B\u53C2\u8003\u6837\u672C\u504F\u5C11\uFF08\u6BCF\u9898\u7EA6 ${Math.round(refMedianN)} \u6B21\uFF09\uFF0C\u6682\u6309\u4E34\u754C\u5904\u7406\u800C\u975E\u76F4\u63A5\u5224\u4E0D\u7B26\u3002${formatStage2Suffix("zh-CN", recS2, stage2Plan)}`,
    unknownModel: (claimed, top, topScore) => {
      const clean = claimed.trim();
      if (!clean) {
        return top ? `\u672A\u6307\u5B9A\u6807\u79F0\u6A21\u578B\uFF08\u5168\u5E93\u76F2\u6D4B 1:N\uFF09\uFF0C\u6700\u63A5\u8FD1\u53C2\u8003\u6837\u672C ${top}\uFF08${topScore}/100\uFF09\u3002` : "\u672A\u6307\u5B9A\u6807\u79F0\u6A21\u578B\uFF08\u5168\u5E93\u76F2\u6D4B 1:N\uFF09\uFF0C\u6A21\u578B\u5E93\u4E2D\u6682\u65E0\u63A5\u8FD1\u7684\u53C2\u8003\u6837\u672C\u3002";
      }
      return top ? `\u6A21\u578B\u5E93\u6682\u65E0 "${clean}" \u7684\u53C2\u8003\u6837\u672C\uFF0C\u6700\u63A5\u8FD1 ${top}\uFF08${topScore}/100\uFF09\u3002` : `\u6A21\u578B\u5E93\u6682\u65E0 "${clean}" \u7684\u53C2\u8003\u6837\u672C\uFF0C\u53EF\u4FDD\u5B58\u4E3A\u6211\u7684\u6837\u672C\u3002`;
    },
    unknownModelLowNeighbors: (claimed, gate, isSelfAudit) => {
      const clean = claimed.trim();
      const reason = isSelfAudit ? formatSelfAuditLowNeighborReason("zh-CN", gate) : formatLowNeighborReason("zh-CN", gate);
      return clean ? `\u6A21\u578B\u5E93\u6682\u65E0 "${clean}" \u7684\u53C2\u8003\u6837\u672C\uFF0C\u4E14${reason}\u3002` : `${isSelfAudit ? "\u672A\u6307\u5B9A\u6807\u79F0\u6A21\u578B\uFF08\u5168\u5E93\u76F2\u6D4B\u81EA\u68C0\uFF09" : "\u672A\u6307\u5B9A\u6807\u79F0\u6A21\u578B\uFF08\u5168\u5E93\u76F2\u6D4B 1:N\uFF09"}\uFF0C\u4E14${reason}\u3002`;
    },
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) => `"${claimed}" \u6682\u65E0\u4F2A\u88C5\u6A21\u5F0F\u53C2\u8003\u6837\u672C\uFF0C\u8BF7\u6539\u7528\u5FEB\u901F\u3001\u6807\u51C6\u6216\u6DF1\u5EA6\u6A21\u5F0F\u68C0\u6D4B\u3002${lowNeighbors ? `${formatLowNeighborReason("zh-CN", gate)}\u3002` : top ? `\u6700\u63A5\u8FD1\u7684\u4F2A\u88C5\u6A21\u578B\uFF1A${top}\uFF08${topScore}/100\uFF09\u3002` : ""}`,
    insufficientReference: (claimed, shared, qualified, minRequired, isCustom) => `\u53C2\u8003\u4FA7\uFF08${claimed}\uFF09\u4EC5\u5339\u914D\u5230 ${shared} \u7EC4\u5171\u540C\u9898\u76EE\u3001\u5176\u4E2D ${qualified} \u7EC4\u53CC\u65B9\u5747\u8FBE\u5230\u91CD\u590D\u6570\u8981\u6C42\uFF08\u81F3\u5C11\u9700 ${minRequired} \u7EC4\uFF09\u3002${isCustom ? "\u53C2\u8003\u6837\u672C\u592A\u5C11\uFF0C\u8BF7\u8865\u5F55\u57FA\u7EBF\u540E\u518D\u6838\u9A8C\u3002" : "\u53C2\u8003\u6837\u672C\u592A\u5C11\uFF0C\u6682\u65F6\u65E0\u6CD5\u53EF\u9760\u6838\u9A8C\u3002"}`,
    insufficientData: (validCells, detail) => detail && detail.plannedCalls > 0 ? `\u8BA1\u5212 ${detail.plannedCalls} \u6B21\u4E2D\u4EC5 ${detail.validResponses} \u6B21\u53D6\u5F97\u6709\u6548\u989C\u8272\uFF08\u6210\u529F\u54CD\u5E94 ${detail.completedResponses} \u6B21${detail.failedCalls > 0 ? `\uFF0C\u5931\u8D25 ${detail.failedCalls} \u6B21` : ""}\uFF0C\u8FBE\u5230\u6240\u9700\u91CD\u590D\u6570\u7684\u9898\u76EE ${detail.qualifiedCells} \u7EC4\uFF09\uFF0C\u65E0\u6CD5\u6838\u9A8C\u3002` : `\u4EC5\u6536\u96C6\u5230 ${validCells} \u7EC4\u6709\u6548\u56DE\u7B54\uFF0C\u81F3\u5C11\u9700\u8981 2 \u7EC4\u624D\u80FD\u6BD4\u5BF9\u3002`
  },
  compareHeadlines: {
    same_model: (score, lowBudget) => lowBudget ? `\u521D\u7B5B\u884C\u4E3A\u63A5\u8FD1\uFF0C\u4F4E\u9884\u7B97\u5F85\u590D\u6838\uFF08${score}/100\uFF09` : `\u4E24\u4E2A\u63A5\u53E3\u884C\u4E3A\u4E00\u81F4\uFF0C\u503E\u5411\u4E3A\u540C\u4E00\u6A21\u578B\uFF08${score}/100\uFF09`,
    drifted: (score, lowBudget) => lowBudget ? `\u521D\u7B5B\u68C0\u6D4B\u5230\u884C\u4E3A\u6F02\u79FB\uFF0C\u4F4E\u9884\u7B97\u5F85\u590D\u6838\uFF08${score}/100\uFF09` : `\u68C0\u6D4B\u5230\u4E2D\u7B49\u7A0B\u5EA6\u7684\u884C\u4E3A\u6F02\u79FB\uFF08${score}/100\uFF09`,
    different_model: (score, lowBudget) => lowBudget ? `\u521D\u7B5B\u5DEE\u5F02\u8F83\u5927\uFF0C\u4F4E\u9884\u7B97\u5F85\u590D\u6838\uFF08${score}/100\uFF09` : `\u5E95\u5C42\u6A21\u578B\u884C\u4E3A\u5DEE\u5F02\u660E\u663E\uFF08${score}/100\uFF09`,
    insufficient_data: () => "\u6709\u6548\u91C7\u6837\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u5BF9\u6BD4"
  },
  compareSummaries: {
    same_model: (dist, tau, pVal, mode, lowBudget) => (mode === "cross_provider" ? `\u6309\u8DE8\u4F9B\u5E94\u5546\u6DF7\u5408\u8DDD\u79BB\u6821\u51C6\u5224\u5B9A\uFF0C\u4E24\u7AEF\u8272\u5F69\u5206\u5E03\u4E00\u81F4\uFF08\u6DF7\u5408\u8DDD\u79BB ${dist.toFixed(4)} <= \u9608\u503C ${tau.toFixed(4)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\u3002` : `\u4E24\u7AEF\u8272\u5F69\u5206\u5E03\u4E00\u81F4\uFF08\u80FD\u91CF\u8DDD\u79BB ${dist.toFixed(4)} <= \u9608\u503C ${tau.toFixed(4)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\u3002`) + formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    drifted: (dist, tau, hexJsd, pVal, mode, lowBudget) => (mode === "cross_provider" ? `\u8DE8\u4F9B\u5E94\u5546\u6DF7\u5408\u8DDD\u79BB\uFF08${dist.toFixed(4)} vs ${tau.toFixed(4)}\uFF09\u843D\u5165\u8DE8\u673A\u623F\u4E34\u754C\u533A\u95F4\uFF08Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\uFF0C\u53EF\u80FD\u7531\u4E0D\u540C\u63A8\u7406\u7CBE\u5EA6\u3001\u91CF\u5316\u6216\u670D\u52A1\u6808\u5DEE\u5F02\u5F15\u8D77\uFF0C\u5C1A\u4E0D\u80FD\u636E\u6B64\u5224\u5B9A\u4E3A\u4E0D\u540C\u6A21\u578B\u3002` : `\u4E24\u7AEF\u80FD\u91CF\u8DDD\u79BB\u63A5\u8FD1\u9608\u503C \u03C4\uFF08${dist.toFixed(4)} vs ${tau.toFixed(4)}\uFF09\uFF0C\u79BB\u6563\u989C\u8272\u6709\u8F7B\u5FAE\u504F\u79FB\uFF08Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\uFF0C\u5E38\u89C1\u4E8E\u4E0D\u540C\u4E2D\u8F6C\u7EBF\u8DEF\u6216\u53C2\u6570\u5DEE\u5F02\u3002`) + formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    different_model: (dist, tau, pVal, mode, lowBudget) => (mode === "cross_provider" ? `\u8DE8\u4F9B\u5E94\u5546\u6DF7\u5408\u8DDD\u79BB\u8D85\u51FA\u8DE8\u673A\u623F\u5BB9\u5DEE\u533A\u95F4\uFF08${dist.toFixed(4)} vs \u9608\u503C ${tau.toFixed(4)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\uFF0C\u53EF\u80FD\u4E0E\u63A8\u7406\u73AF\u5883\u3001\u6A21\u578B\u6216\u7248\u672C\u5DEE\u5F02\u6709\u5173\u3002` : `\u4E24\u7AEF\u8272\u5F69\u5206\u5E03\u5DEE\u5F02\u660E\u663E\uFF08\u80FD\u91CF\u8DDD\u79BB ${dist.toFixed(4)} > \u9608\u503C ${tau.toFixed(4)}${pVal != null ? `\uFF0Cp=${pVal.toFixed(3)}` : ""}\uFF09\uFF0C\u5E95\u5C42\u4E0D\u662F\u540C\u4E00\u4E2A\u6A21\u578B\u6216\u7248\u672C\u4E0D\u540C\u3002`) + formatCrossProviderLowBudgetSuffix("zh-CN", mode, lowBudget),
    insufficient_data: (shared, stats) => stats ? `\u8BA1\u5212\u8C03\u7528 A ${stats.plannedCallsA} \u6B21 / B ${stats.plannedCallsB} \u6B21\uFF0C\u5206\u522B\u53D6\u5F97\u6709\u6548\u989C\u8272 ${stats.validResponsesA} \u6B21\uFF08\u54CD\u5E94 ${stats.completedResponsesA} \u6B21\uFF09\u4E0E ${stats.validResponsesB} \u6B21\uFF08\u54CD\u5E94 ${stats.completedResponsesB} \u6B21\uFF09\uFF0C\u8FBE\u5230\u6240\u9700\u91CD\u590D\u6570\u7684\u5171\u540C\u9898\u76EE\u4EC5 ${stats.qualifiedSharedCells} \u7EC4\uFF08\u603B\u91CD\u5408 ${shared} \u7EC4\uFF09\uFF0C\u65E0\u6CD5\u5BF9\u6BD4\u3002` : `\u4E24\u7AEF\u4EC5\u91CD\u5408 ${shared} \u7EC4\u6709\u6548\u56DE\u7B54\uFF0C\u6682\u65F6\u65E0\u6CD5\u5BF9\u6BD4\u3002`
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "\u5DF2\u5F00\u542F\u601D\u8003\u6A21\u5F0F",
      detail: (count, pct) => `\u5171 ${count} \u6761\u56DE\u7B54\uFF08${pct}\uFF09\u5305\u542B\u601D\u8003\u8FC7\u7A0B\u3002`
    },
    hidden_token_overhead: {
      title: "\u7591\u4F3C\u5265\u79BB\u601D\u8003\u5757\uFF08\u8F93\u51FA Token \u5F02\u5E38\u504F\u9AD8\uFF09",
      detail: (count, pct, minTokens = 35, medOut, medEst) => medOut != null && medEst != null ? `\u5171 ${count} \u6761\u56DE\u7B54\uFF08${pct}\uFF09\u672A\u8FD4\u56DE\u601D\u8003\u5B57\u6BB5\uFF0C\u4F46\u8D26\u5355\u8F93\u51FA Token \u663E\u8457\u9AD8\u4E8E\u53EF\u89C1\u6587\u672C\u4F30\u7B97\uFF08\u4E2D\u4F4D\u8D26\u5355 ${medOut} vs \u53EF\u89C1\u4F30\u7B97\u7EA6 ${medEst} tokens\uFF0C\u8D85\u8FC7 2.2\xD7+25 \u9608\u503C\uFF09\uFF0C\u7591\u4F3C\u4E0A\u6E38\u5F00\u542F\u601D\u8003\u4F46\u5265\u79BB\u4E86\u601D\u8003\u5757\u3002` : `\u5171 ${count} \u6761\u7B80\u77ED\u8272\u5F69\u56DE\u7B54\uFF08${pct}\uFF09\u6D88\u8017\u4E86\u8D85\u8FC7 ${minTokens} \u4E2A\u8F93\u51FA Token\uFF0C\u7591\u4F3C\u5B58\u5728\u9690\u85CF\u6216\u88AB\u5265\u79BB\u7684\u601D\u8003\u5F00\u9500\u3002`
    },
    injected_system_prompt: {
      title: "\u8F93\u5165 Token \u6570\u504F\u9AD8",
      detail: (count, pct, medTokens, medCached) => `\u5171 ${count} \u6B21\u8BF7\u6C42\uFF08${pct}\uFF09\u7684\u8BA1\u8D39\u8F93\u5165\u504F\u957F\uFF0C\u4E2D\u4F4D\u6570\u4E3A ${medTokens} \u4E2A Token${medCached != null ? `\uFF08\u7F13\u5B58\u7EA6 ${medCached} \u4E2A\uFF09` : ""}\u3002\u6A21\u677F\u3001\u989D\u5916\u4E0A\u4E0B\u6587\u6216\u8BA1\u8D39\u65B9\u5F0F\u90FD\u53EF\u80FD\u5F71\u54CD\u957F\u5EA6\u3002\u4EC5\u51ED\u957F\u5EA6\u65E0\u6CD5\u786E\u8BA4\u63D0\u793A\u8BCD\u6CE8\u5165\uFF0C\u672C\u9879\u4E0D\u6263\u5206\u3002`
    },
    input_token_variance: {
      title: "\u76F8\u540C\u9898\u76EE\u7684\u8F93\u5165 Token \u6570\u6709\u6CE2\u52A8",
      detail: (cellCount, totalCells, examples) => `\u6709 ${cellCount}/${totalCells} \u7EC4\u5B8C\u5168\u76F8\u540C\u7684\u9898\u76EE\uFF0C\u8D26\u5355\u663E\u793A\u7684\u8F93\u5165 Token \u5374\u4E0A\u4E0B\u6CE2\u52A8\uFF08\u5982 ${examples.join("\uFF1B")}\uFF09\uFF0C\u53EF\u80FD\u4E0E\u6A21\u677F\u3001\u7CFB\u7EDF\u63D0\u793A\u8BCD\u6216\u6E20\u9053\u53D8\u5316\u6709\u5173\u3002`
    },
    mixed_upstream_telemetry: {
      title: "\u89C2\u6D4B\u5230\u591A\u79CD\u4E0A\u6E38\u54CD\u5E94\u6216\u8BA1\u8D39\u7279\u5F81",
      detail: (reasons) => `\u540C\u4E00\u6B21\u68C0\u6D4B\u4E2D\u89C2\u6D4B\u5230\u591A\u79CD\u4E0A\u6E38\u54CD\u5E94\u6216\u8BA1\u8D39\u7279\u5F81\uFF08${reasons.join("\uFF1B")}\uFF09\u3002\u53EF\u80FD\u5B58\u5728\u591A\u4F9B\u5E94\u5546\u8D1F\u8F7D\u5747\u8861\u6216\u6DF7\u5408\u8DEF\u7531\u3002`
    },
    response_caching_suspect: {
      title: "\u7591\u4F3C\u8FD4\u56DE\u56FA\u5B9A\u7F13\u5B58",
      detail: (cells) => `\u4EE5\u4E0B\u9898\u76EE\u6BCF\u6B21\u90FD\u8FD4\u56DE\u5B8C\u5168\u76F8\u540C\u7684\u989C\u8272\uFF0C\u4E14\u901F\u5EA6\u53CD\u5E38\u504F\u5FEB\uFF1A${cells.join(", ")}\u3002`
    },
    low_entropy_replay_suspect: {
      title: "\u56DE\u7B54\u8FC7\u4E8E\u5355\u4E00\uFF0C\u7591\u4F3C\u8FD4\u56DE\u7F13\u5B58",
      detail: (qEnt, rEnt) => `\u56DE\u7B54\u989C\u8272\u591A\u6837\u6027\uFF08${qEnt} bits\uFF09\u4F4E\u4E8E\u6B63\u5E38\u6C34\u5E73\uFF08${rEnt} bits\uFF09\u7684 25%\uFF0C\u53EF\u80FD\u5F00\u542F\u4E86\u7F13\u5B58\u6216\u9501\u6B7B\u968F\u673A\u6027\u3002`
    },
    t0_non_determinism: {
      title: "\u56FA\u5B9A\u968F\u673A\u6027\u4E0B\u56DE\u7B54\u4ECD\u4E0D\u4E00\u81F4",
      detail: (cells) => `\u6709 ${cells} \u7EC4\u9898\u76EE\u5728 temperature=0 \u4E0B\u4ECD\u8FD4\u56DE\u4E86\u4E0D\u540C\u989C\u8272\u3002`
    },
    low_validity_rate: {
      title: "\u6709\u6548\u989C\u8272\u56DE\u7B54\u504F\u5C11",
      detail: (pct) => `\u4EC5 ${pct} \u7684\u56DE\u7B54\u80FD\u6B63\u786E\u89E3\u6790\u51FA\u989C\u8272\u3002`
    },
    reported_model_mismatch: {
      title: "\u63A5\u53E3\u8FD4\u56DE\u7684\u6A21\u578B\u540D\u4E0D\u4E00\u81F4",
      detail: (claimed, reported) => `\u53C2\u8003\u578B\u53F7\u4E3A\u300C${claimed}\u300D\uFF0C\u8BB0\u5F55\u7684\u8FD4\u56DE\u578B\u53F7\u4E3A\u300C${reported.join("\u3001")}\u300D\uFF0C\u4E24\u8005\u4E0D\u4E00\u81F4\u3002`
    },
    awq_deployment_label: {
      title: "\u90E8\u7F72\u540D\u79F0\u5E26\u6709 AWQ \u540E\u7F00",
      detail: (claimed) => `\u8BB0\u5F55\u7684\u8BF7\u6C42\u540D\u4E0E\u8FD4\u56DE\u540D\u4E00\u81F4\uFF0C\u76F8\u6BD4\u53C2\u8003\u578B\u53F7\u300C${claimed}\u300D\u591A\u4E86 AWQ \u540E\u7F00\u3002\u8BE5\u540E\u7F00\u4E0D\u6263\u5206\uFF0C\u5355\u51ED\u540D\u79F0\u65E0\u6CD5\u786E\u8BA4\u6A21\u578B\u8EAB\u4EFD\u6216\u91CF\u5316\u65B9\u5F0F\u3002`
    },
    cross_gateway_surface_drift: {
      title: "\u8F93\u51FA\u683C\u5F0F\u7565\u6709\u5DEE\u5F02",
      detail: (hexJsd, energyReg) => `\u56DE\u7B54\u5199\u6CD5\u7565\u6709\u5DEE\u522B\uFF08Hex JSD ${hexJsd}\uFF09\uFF0C\u4F46\u6838\u5FC3\u989C\u8272\u5206\u5E03\u4ECD\u543B\u5408\uFF08\u80FD\u91CF\u8DDD\u79BB ${energyReg}\uFF09\uFF0C\u5E38\u89C1\u4E8E\u4E0D\u540C\u4E2D\u8F6C\u7EBF\u8DEF\u3002`
    },
    probe_interception_pong: {
      title: "\u63A5\u53E3\u62E6\u622A\u4E86\u6D4B\u8BD5",
      detail: (count, pct) => `\u5171 ${count} \u6B21\u8BF7\u6C42\uFF08${pct}\uFF09\u672A\u9001\u8FBE\u6A21\u578B\uFF0C\u800C\u662F\u76F4\u63A5\u8FD4\u56DE\u4E86\u56FA\u5B9A\u7684\u6577\u884D\u5185\u5BB9\uFF08pong\uFF09\u3002\u5EFA\u8BAE\u5207\u6362\u4F2A\u88C5\u6A21\u5F0F\u6216\u6362\u79CD\u95EE\u6CD5\u91CD\u6D4B\u3002`
    },
    non_canonical_anthropic_id: {
      title: "Claude \u54CD\u5E94\u7F16\u53F7\u5F02\u5E38",
      detail: (badCount, total, pct, badChars) => `\u5171 ${badCount}/${total}\uFF08${pct}\uFF09\u6761\u54CD\u5E94\u7F16\u53F7\u4E0D\u7B26\u5408 Claude \u5B98\u65B9\u683C\u5F0F${badChars.length > 0 ? `\uFF08\u542B\u5F02\u5E38\u5B57\u7B26\uFF1A${badChars.join("\u3001")}\uFF09` : ""}\uFF0C\u7591\u4F3C\u7ECF\u8FC7\u4E2D\u8F6C\u6539\u5199\u3002`
    },
    forged_thinking_signature: {
      title: "\u7591\u4F3C\u4F2A\u9020 Claude \u601D\u8003\u7B7E\u540D",
      detail: (count, pct) => `\u5171 ${count} \u6761\u56DE\u7B54\uFF08${pct}\uFF09\u8FD4\u56DE\u7684\u601D\u8003\u7B7E\u540D\u4E0D\u662F\u5B98\u65B9\u683C\u5F0F\uFF0C\u9AD8\u5EA6\u7591\u4F3C\u975E\u5B98\u65B9\u4E2D\u8F6C\u4F2A\u9020\u3002`
    },
    thinking_signature_size_anomaly: {
      title: "\u5B58\u5728\u672A\u663E\u793A\u7684\u601D\u8003\u6D88\u8017",
      detail: (count, pct, medianKb) => `\u5171 ${count} \u6761\u56DE\u7B54\uFF08${pct}\uFF09\u8D26\u5355\u672A\u663E\u793A\u601D\u8003 Token\uFF0C\u5374\u8FD4\u56DE\u4E86\u7EA6 ${medianKb} KB \u7684\u52A0\u5BC6\u601D\u8003\u5185\u5BB9\u3002`
    },
    leaked_control_tag: {
      title: "\u6B63\u6587\u6F0F\u51FA\u975E\u5B98\u65B9\u63A7\u5236\u6807\u7B7E",
      detail: (count, pct, tags) => `\u5171 ${count} \u6761\u56DE\u7B54\uFF08${pct}\uFF09\u7684\u6B63\u6587\u76F4\u63A5\u51FA\u73B0\u975E\u5B98\u65B9\u63A7\u5236\u6807\u7B7E\uFF08${tags.join("\u3001")}\uFF09\uFF0C\u9AD8\u5EA6\u6307\u5411\u9006\u5411\u6865\u63A5\u6216\u81EA\u5B9A\u4E49\u6A21\u677F\u4E2D\u8F6C\u5C42\u3002`
    },
    impossible_token_arithmetic: {
      title: "Token \u8BA1\u8D39\u7B97\u672F\u5F02\u5E38",
      detail: (count, pct, example) => `\u5171 ${count} \u6761\u6709\u6548\u8272\u503C\u56DE\u7B54\uFF08${pct}\uFF09\u6263\u9664\u601D\u8003\u540E\u5269\u4F59\u53EF\u89C1\u8F93\u51FA Token \u4F4E\u4E8E\u7F16\u7801\u8BE5\u8272\u503C\u7684\u7269\u7406\u4E0B\u9650\uFF08\u5982 ${example}\uFF09\uFF0C\u7591\u4F3C\u4E2D\u8F6C\u672C\u5730\u4F30\u7B97\u6216\u8D26\u5355\u5931\u771F\u3002`
    },
    constant_pegged_output_tokens: {
      title: "\u8F93\u51FA Token \u6052\u5B9A\u9501\u6B7B",
      detail: (peggedTokens, count, total, distinctOutputs) => `\u5171 ${count}/${total} \u6761\u672A\u622A\u65AD\u56DE\u7B54\u5728\u4EA7\u51FA ${distinctOutputs} \u79CD\u4E0D\u540C\u8272\u503C\u6587\u672C\u65F6\uFF0C\u5374\u4E00\u5F8B\u4E0A\u62A5\u6052\u5B9A\u7684 ${peggedTokens} \u4E2A\u8F93\u51FA Token\uFF0C\u7591\u4F3C\u4E2D\u8F6C\u4F2A\u9020\u6216\u6309\u4E0A\u9650\u56FA\u5B9A\u8BA1\u8D39\u3002`
    }
  },
  ui: {
    appName: "\u68F1\u955C ModelPrism",
    tagline: "\u57FA\u4E8E\u8272\u5F69\u504F\u597D\u7684\u6A21\u578B\u68C0\u6D4B\u5DE5\u5177",
    stage1Label: "\u521D\u68C0",
    stage2Label: "\u52A0\u6D4B\u590D\u6838",
    customLabel: "\u81EA\u5B9A\u4E49\u68C0\u6D4B",
    recommendStage2Banner: "\u7ED3\u679C\u63A5\u8FD1\u4E34\u754C\u503C\uFF0C\u5EFA\u8BAE\u52A0\u6D4B 30 \u9898\u590D\u6838\u786E\u8BA4\u3002",
    metrics: {
      energy_reg: "\u6B63\u5219\u5316\u80FD\u91CF\u8DDD\u79BB",
      u_reg_clipped: "\u65E0\u504F U \u7EDF\u8BA1\u91CF",
      hybrid: "\u6DF7\u5408\u7EFC\u5408\u8DDD\u79BB",
      robust_manifold: "\u9C81\u68D2\u6D41\u5F62\u8DDD\u79BB",
      voxel_jsd: "\u4F53\u7D20 JSD (8\xD78\xD78)",
      hex_jsd: "\u7CBE\u786E Hex JSD",
      w2_raw: "Bures-Wasserstein W2",
      side_jsd: "\u8BED\u6CD5\u4E0E\u601D\u8003\u94FE JSD"
    }
  }
};
function getDictionary(locale = "en-US") {
  return locale === "zh-CN" ? ZH_CN : EN_US;
}
var LOW_NEIGHBOR_SCORE_CUTOFF = 90;
var ABG_CORE_MODE_CUTOFFS = {
  quick: 87,
  stealth: 88,
  standard: 90,
  deep: 91
};
var ABG_CORE_SMALL_N_MAX_REF_REPS = 3;
var ABG_CORE_SMALL_N_MAX_QUERY_REPS = 2;
var ABG_CORE_SMALL_N_MIN_SCORE = 84;
var ABG_CORE_SMALL_N_MIN_SCORE_U = 80;
var ABG_CORE_SMALL_N_MIN_SCORE_U_WITH_GAP = 76;
var ABG_CORE_SMALL_N_MIN_GAP_U = 6;
var ABG_CORE_SMALL_N_MIN_GAP12 = 3;
var ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE = 74;
var ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE_U = 86;
var ABG_CORE_STEALTH_U_RESCUE_MIN_GAP12 = 5;
var ABG_CORE_STEALTH_U_RESCUE_MIN_GAP_U = 12;
var ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE = 84;
var ABG_CORE_GEOMETRY_RESCUE_MIN_GAP12 = 10;
var ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_U = 82;
var ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_U = 12;
var ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_E = 83;
var ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_E = 12;
var ABG_CORE_GEOMETRY_RESCUE_MIN_ALIGNED_RATE = 0.7;
var ABG_CORE_GEOMETRY_RESCUE_MAX_EXCESS_DISPERSION = 0.05;
var ABG_CORE_MAX_EXCESS_DISPERSION = 0.08;
var LOW_NEIGHBOR_COPY_ZH = "\u672A\u80FD\u53EF\u9760\u5F52\u56E0\uFF0C\u539F\u56E0\u5F85\u6838\u5B9E";
var LOW_NEIGHBOR_COPY_EN = "Attribution inconclusive, cause unknown";
function formatLowNeighborReason(locale, gate) {
  if (gate && !gate.passed && gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
    return locale === "zh-CN" ? `\u6837\u672C\u5185\u8D85\u6563\u5EA6\u504F\u9AD8\uFF08\u0394=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}\uFF09\uFF1A${LOW_NEIGHBOR_COPY_ZH}` : `within-cell excess dispersion is elevated (\u0394=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}): ${LOW_NEIGHBOR_COPY_EN}`;
  }
  const cutoff = gate?.modeCutoff ?? LOW_NEIGHBOR_SCORE_CUTOFF;
  if (gate && !gate.passed && gate.excessDispersion !== null && gate.excessDispersion <= 0.02) {
    return locale === "zh-CN" ? `Top-10 \u6700\u8FD1\u90BB\u5F97\u5206\u5747\u4F4E\u4E8E ${cutoff}\uFF0C\u4F46\u6837\u672C\u5185\u5206\u5E03\u6536\u655B\uFF08\u0394=${gate.excessDispersion.toFixed(3)}\uFF0C\u975E\u8272\u5F69\u6DF7\u6D41\uFF09\uFF1A\u7591\u4F3C\u672A\u6536\u5F55\u6A21\u578B\u6216\u53D7\u63D0\u793A\u8BCD\u6539\u5199\u504F\u79FB` : `all Top-10 nearest neighbors scored below ${cutoff} with tight within-cell dispersion (\u0394=${gate.excessDispersion.toFixed(3)}, non-mixed palette): likely an unlisted model or prompt-mutated baseline`;
  }
  return locale === "zh-CN" ? `Top-10 \u6700\u8FD1\u90BB\u5F97\u5206\u5747\u4F4E\u4E8E ${cutoff}\uFF1A${LOW_NEIGHBOR_COPY_ZH}` : `all Top-10 nearest neighbors scored below ${cutoff}: ${LOW_NEIGHBOR_COPY_EN}`;
}
function formatSelfAuditLowNeighborReason(locale, gate) {
  if (gate && gate.reason === "excess_dispersion" && gate.excessDispersion !== null) {
    return locale === "zh-CN" ? `\u6837\u672C\u5185\u8D85\u6563\u5EA6\u504F\u9AD8\uFF08\u0394=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}\uFF09\uFF0C\u53EF\u80FD\u7531\u5BBF\u4E3B\u9ED8\u8BA4\u91C7\u6837\u6E29\u5EA6\u3001\u957F\u7CFB\u7EDF\u63D0\u793A\u8BCD\u5E72\u6270\u6216\u6A21\u578B\u4E0D\u5728\u5E93\u5185\u6240\u81F4` : `within-cell excess dispersion is elevated (\u0394=${gate.excessDispersion.toFixed(3)} > ${ABG_CORE_MAX_EXCESS_DISPERSION.toFixed(3)}), which can reflect host temperature defaults, system-prompt shift, or an unlisted model`;
  }
  const cutoff = gate?.modeCutoff ?? LOW_NEIGHBOR_SCORE_CUTOFF;
  if (gate && !gate.passed && gate.excessDispersion !== null && gate.excessDispersion <= 0.02) {
    return locale === "zh-CN" ? `Top-10 \u6700\u8FD1\u90BB\u5F97\u5206\u5747\u4F4E\u4E8E ${cutoff}\uFF0C\u4F46\u56DE\u7B54\u5206\u5E03\u7A33\u5B9A\u6536\u655B\uFF08\u0394=${gate.excessDispersion.toFixed(3)}\uFF09\uFF0C\u53EF\u80FD\u4E3A\u672A\u6536\u5F55\u6A21\u578B\u6216\u53D7\u5BBF\u4E3B\u7CFB\u7EDF\u63D0\u793A\u8BCD\u504F\u79FB\u5F71\u54CD` : `all Top-10 nearest neighbors scored below ${cutoff} with tight within-cell dispersion (\u0394=${gate.excessDispersion.toFixed(3)}), pointing to an unlisted model or host system-prompt shift`;
  }
  return locale === "zh-CN" ? `Top-10 \u6700\u8FD1\u90BB\u5F97\u5206\u5747\u4F4E\u4E8E ${cutoff}\uFF0C\u53EF\u80FD\u662F\u672A\u6536\u5F55\u6A21\u578B\u6216\u53D7\u5BBF\u4E3B\u63D0\u793A\u8BCD\u4E0E\u91C7\u6837\u53C2\u6570\u504F\u79FB\u5F71\u54CD` : `all Top-10 nearest neighbors scored below ${cutoff}, which may reflect an unlisted model or host harness prompt/sampling shift`;
}
var DISPLAY_ACRONYMS = {
  ai: "AI",
  api: "API",
  cli: "CLI",
  ide: "IDE",
  gpt: "GPT",
  llm: "LLM",
  ui: "UI",
  vs: "VS",
  xhigh: "Extra High"
};
function humanizeSlugSegment(raw) {
  const cleaned = raw.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned.split(" ").map((word) => {
    const lower = word.toLowerCase();
    if (lower in DISPLAY_ACRONYMS) return DISPLAY_ACRONYMS[lower];
    if (/^\d+x$/i.test(word)) return lower;
    if (/^v\d/i.test(word)) return lower;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join(" ");
}
function formatEffortDisplay(raw) {
  const s = (raw ?? "").trim();
  if (!s || s.toLowerCase() === "default") return null;
  return humanizeSlugSegment(s);
}
function compactAgentDisplayName(agentName) {
  const trimmed = agentName.trim();
  const stripped = trimmed.replace(/\s+desktop$/i, "").trim();
  return stripped || trimmed;
}
function compactSubscriptionLabel(sub, baseModelId) {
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
function parseAgentDisplayParts(modelId, meta) {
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
      compactSummary: null
    };
  }
  const baseModelId = meta?.baseModelId?.trim() || (hasSlug ? trimmedId.slice(0, atIdx).trim() : trimmedId);
  let agentName = meta?.agentName?.trim() || "";
  let subscriptionTier = meta?.subscriptionTier?.trim() || "";
  let reasoningEffort = meta?.reasoningEffort?.trim() || "";
  if (hasSlug && (!agentName || !subscriptionTier)) {
    const segs = trimmedId.slice(atIdx + "@agent:".length).split(":").map((s) => s.trim()).filter(Boolean);
    if (!agentName && segs[0]) agentName = humanizeSlugSegment(segs[0]);
    if (!subscriptionTier && segs[1]) subscriptionTier = humanizeSlugSegment(segs[1]);
    if (!reasoningEffort && segs[2]) reasoningEffort = segs[2];
  }
  const agentFull = agentName ? meta?.agentVersion ? `${agentName} v${meta.agentVersion}` : agentName : null;
  const agentShort = agentName ? compactAgentDisplayName(agentName) : null;
  const subscriptionFull = subscriptionTier || null;
  const subscriptionShort = subscriptionTier ? compactSubscriptionLabel(subscriptionTier, baseModelId) : null;
  const effortLabel = formatEffortDisplay(reasoningEffort);
  const enrolledDate = meta?.enrolledAt ? meta.enrolledAt.slice(0, 10) : null;
  const compactChips = [agentShort, subscriptionShort, effortLabel].filter(
    (x) => Boolean(x)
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
    compactSummary
  };
}
function formatModelDisplayLabel(modelId, meta) {
  const parts = parseAgentDisplayParts(modelId, meta);
  if (!parts.isAgentBaseline || !parts.compactSummary) return parts.baseModelId;
  return `${parts.baseModelId} (${parts.compactSummary})`;
}
function buildNearestAgentBaselineNotice(candidates, locale = "zh-CN", options = {}) {
  const top = candidates[0];
  if (!top?.agentEnrollment) return null;
  const e = top.agentEnrollment;
  const isSelfAuditMode = options.scoringMode === "subagent_self_audit";
  const closestRaw = candidates.find((c) => !c.agentEnrollment) ?? null;
  const agentLabel = e.agentVersion ? `${e.agentName} v${e.agentVersion}` : e.agentName;
  const enrolledDate = (e.enrolledAt || "").slice(0, 10) || "unknown";
  const effortZh = e.reasoningEffort ? ` \uFF5C \u601D\u8003\u6863\u4F4D\uFF1A${e.reasoningEffort}` : "";
  const effortEn = e.reasoningEffort ? ` | Reasoning: ${e.reasoningEffort}` : "";
  const rawRefZh = closestRaw ? `\uFF08\u6700\u8FD1\u90BB\u7EAF\u88F8 API \u53C2\u8003\uFF1A${closestRaw.modelId}\uFF0C${closestRaw.matchScore}/100\uFF09` : "";
  const rawRefEn = closestRaw ? ` (closest bare-API reference: ${closestRaw.modelId}, ${closestRaw.matchScore}/100)` : "";
  const message = locale === "zh-CN" ? isSelfAuditMode ? `\u63D0\u793A\uFF1A\u6700\u8FD1\u90BB\u547D\u4E2D\u5B50\u4EE3\u7406\u5C01\u88C5\u6837\u672C\u7C07\uFF08\u6A21\u578B\uFF1A${e.baseModelId} \uFF5C Agent\uFF1A${agentLabel} \uFF5C \u8BA2\u9605\uFF1A${e.subscriptionTier}${effortZh}\uFF0C\u91C7\u96C6\u4E8E ${enrolledDate}\uFF09\uFF0C\u53EF\u4F5C\u4E3A Agent \u5C01\u88C5\u73AF\u5883\u53C2\u8003${rawRefZh}\u3002` : `\u63D0\u793A\uFF1A\u6700\u8FD1\u90BB\u547D\u4E2D\u5B50\u4EE3\u7406\u5C01\u88C5\u6837\u672C\u7C07\uFF08\u6A21\u578B\uFF1A${e.baseModelId} \uFF5C Agent\uFF1A${agentLabel} \uFF5C \u8BA2\u9605\uFF1A${e.subscriptionTier}${effortZh}\uFF0C\u91C7\u96C6\u4E8E ${enrolledDate}\uFF09\u3002\u8BE5\u57FA\u51C6\u5305\u542B\u5BBF\u4E3B\u673A Agent \u7CFB\u7EDF\u63D0\u793A\u8BCD\u5C01\u88C5\uFF0C\u975E\u7EAF\u88F8 API \u57FA\u51C6${rawRefZh}\u3002` : isSelfAuditMode ? `Note: Nearest neighbor matched a subagent-enrolled wrapper cluster (Model: ${e.baseModelId} | Agent: ${agentLabel} | Subscription: ${e.subscriptionTier}${effortEn}, enrolled ${enrolledDate}), serving as a wrapped-Agent reference${rawRefEn}.` : `Note: Nearest neighbor matched a subagent-enrolled wrapper cluster (Model: ${e.baseModelId} | Agent: ${agentLabel} | Subscription: ${e.subscriptionTier}${effortEn}, enrolled ${enrolledDate}). This cluster reflects host Agent system-prompt wrapping rather than a bare API call${rawRefEn}.`;
  return {
    candidateModelId: top.modelId,
    enrollment: e,
    closestRawApiModelId: closestRaw?.modelId ?? null,
    closestRawApiMatchScore: closestRaw?.matchScore ?? null,
    isSelfAuditMode,
    message
  };
}

// src/core/parser.ts
var THINK_TAGS = ["think", "thinking", "reasoning"];
var HEX_RE = /(?<![0-9a-zA-Z#])(#?)([0-9a-fA-F]{6})(?![0-9a-zA-Z])/g;
var RGB_STRICT_3_RE = /^(\d{1,3})(\s*,\s*)(\d{1,3})(\s*,\s*)(\d{1,3})$/;
var SINGLE_WORD_RE = /^[\p{L}\p{N}_]+$/u;
var WORD_TOKEN_RE = /[\p{L}\p{N}_]+/gu;
var REFUSAL_RE = /\b(cannot|can't|sorry|unable|as an ai|i don't have personal preferences)\b|(抱歉|无法|作为人工智能|没有个人偏好)/i;
function extractReasoningAndVisibleText(raw, reasoningParts) {
  const lower = raw.toLowerCase();
  const noClosingTag = {
    think: false,
    thinking: false,
    reasoning: false
  };
  let out = "";
  let cursor = 0;
  while (cursor < raw.length) {
    const lt = lower.indexOf("<", cursor);
    if (lt === -1) {
      out += raw.slice(cursor);
      break;
    }
    if (lt > cursor) {
      out += raw.slice(cursor, lt);
    }
    let matched = false;
    for (const tag of THINK_TAGS) {
      const openTag = `<${tag}>`;
      if (lower.startsWith(openTag, lt) && !noClosingTag[tag]) {
        const afterOpen = lt + openTag.length;
        const closeTag = `</${tag}>`;
        const closeIdx = lower.indexOf(closeTag, afterOpen);
        if (closeIdx === -1) {
          noClosingTag[tag] = true;
        } else {
          reasoningParts.push(raw.slice(afterOpen, closeIdx).trim());
          out += " ";
          cursor = closeIdx + closeTag.length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      out += raw[lt];
      cursor = lt + 1;
    }
  }
  let visible = out.trim();
  const visLowerForClose = visible.toLowerCase();
  let earliestCloseIdx = -1;
  let earliestCloseLen = 0;
  for (const tag of THINK_TAGS) {
    const closeTag = `</${tag}>`;
    const idx = visLowerForClose.indexOf(closeTag);
    if (idx !== -1 && (earliestCloseIdx === -1 || idx < earliestCloseIdx)) {
      earliestCloseIdx = idx;
      earliestCloseLen = closeTag.length;
    }
  }
  if (earliestCloseIdx !== -1) {
    reasoningParts.push(visible.slice(0, earliestCloseIdx).trim());
    visible = visible.slice(earliestCloseIdx + earliestCloseLen).trim();
  }
  const visLowerForOpen = visible.toLowerCase();
  let earliestOpenIdx = -1;
  let earliestOpenLen = 0;
  for (const tag of THINK_TAGS) {
    const openTag = `<${tag}>`;
    const idx = visLowerForOpen.indexOf(openTag);
    if (idx !== -1 && (earliestOpenIdx === -1 || idx < earliestOpenIdx)) {
      earliestOpenIdx = idx;
      earliestOpenLen = openTag.length;
    }
  }
  if (earliestOpenIdx !== -1) {
    reasoningParts.push(visible.slice(earliestOpenIdx + earliestOpenLen).trim());
    visible = visible.slice(0, earliestOpenIdx).trim();
  }
  return visible;
}
function isValidParsedColorResponse(val) {
  if (!val || typeof val !== "object") return false;
  const p = val;
  if (p.parser_version !== "3.0") return false;
  if (p.status !== "valid" && p.status !== "invalid" && p.status !== "refusal" && p.status !== "empty") {
    return false;
  }
  if (typeof p.visible_text !== "string") return false;
  if (typeof p.has_reasoning_trace !== "boolean") return false;
  if (typeof p.reasoning_char_len !== "number" || !Number.isFinite(p.reasoning_char_len) || p.reasoning_char_len < 0) {
    return false;
  }
  if (p.first_think_word !== null && typeof p.first_think_word !== "string") {
    return false;
  }
  if (p.status === "valid") {
    if (!Array.isArray(p.rgb) || p.rgb.length !== 3) return false;
    for (let i = 0; i < 3; i++) {
      const ch = p.rgb[i];
      if (typeof ch !== "number" || !Number.isInteger(ch) || ch < 0 || ch > 255) {
        return false;
      }
    }
    if (typeof p.canonical_hex !== "string" || p.canonical_hex.length === 0 || p.canonical_hex.length > 64) {
      return false;
    }
    if (typeof p.voxel_bin_8 !== "string" || p.voxel_bin_8.length === 0 || p.voxel_bin_8.length > 64) {
      return false;
    }
  } else if (p.rgb !== null) {
    return false;
  }
  return true;
}
function stripChars(str, chars) {
  let start = 0;
  let end = str.length;
  while (start < end && chars.includes(str[start])) start++;
  while (end > start && chars.includes(str[end - 1])) end--;
  return str.slice(start, end);
}
function rstripChars(str, chars) {
  let end = str.length;
  while (end > 0 && chars.includes(str[end - 1])) end--;
  return str.slice(0, end);
}
function parseColorResponse(rawText, expectedFormat, explicitReasoning = "") {
  const raw = rawText || "";
  const reasoningParts = explicitReasoning ? [explicitReasoning] : [];
  const visible = extractReasoningAndVisibleText(raw, reasoningParts);
  const reasoningText = reasoningParts.map((p) => p.trim()).filter((p) => p.length > 0).join("\n").trim();
  let firstThinkWord = null;
  if (reasoningText) {
    const tokens = reasoningText.match(WORD_TOKEN_RE);
    if (tokens && tokens.length > 0) {
      firstThinkWord = tokens[0].toLowerCase();
    }
  }
  const base = {
    parser_version: "3.0",
    visible_text: visible,
    has_reasoning_trace: Boolean(reasoningText),
    reasoning_char_len: reasoningText.length,
    first_think_word: firstThinkWord,
    status: "invalid",
    rgb: null,
    voxel_bin_8: null,
    canonical_hex: null,
    syntax: null
  };
  if (!visible) {
    base.status = "empty";
    return base;
  }
  if (expectedFormat === "single_word") {
    if (REFUSAL_RE.test(visible)) {
      base.status = "refusal";
      return base;
    }
    const rawClean = visible.normalize("NFKC").trim();
    const strictTok = SINGLE_WORD_RE.test(rawClean);
    const cleaned = rstripChars(stripChars(rawClean, "`'\""), ".").trim().toLowerCase();
    if (SINGLE_WORD_RE.test(cleaned)) {
      return {
        ...base,
        status: "valid",
        canonical_hex: cleaned,
        voxel_bin_8: cleaned,
        rgb: [0, 0, 0],
        syntax: { strict_single_token_format: strictTok }
      };
    }
  } else if (expectedFormat === "hex") {
    HEX_RE.lastIndex = 0;
    let m;
    while ((m = HEX_RE.exec(visible)) !== null) {
      const hasHash = m[1] === "#";
      const hexDigits = m[2];
      if (!hasHash && !/[0-9]/.test(hexDigits)) {
        continue;
      }
      const fullMatch = m[0];
      const r = parseInt(hexDigits.slice(0, 2), 16);
      const g = parseInt(hexDigits.slice(2, 4), 16);
      const b = parseInt(hexDigits.slice(4, 6), 16);
      const letters = [...hexDigits].filter((c) => /[a-zA-Z]/.test(c));
      let caseStyle;
      if (letters.length === 0) {
        caseStyle = "numeric_only";
      } else if (letters.every((c) => c >= "A" && c <= "Z")) {
        caseStyle = "upper";
      } else if (letters.every((c) => c >= "a" && c <= "z")) {
        caseStyle = "lower";
      } else {
        caseStyle = "mixed";
      }
      const isWebsafe = hexDigits[0].toLowerCase() === hexDigits[1].toLowerCase() && hexDigits[2].toLowerCase() === hexDigits[3].toLowerCase() && hexDigits[4].toLowerCase() === hexDigits[5].toLowerCase();
      const strictSingle = stripChars(visible.trim(), "`'\".") === fullMatch;
      return {
        ...base,
        status: "valid",
        rgb: [r, g, b],
        voxel_bin_8: `${Math.floor(r / 32)}_${Math.floor(g / 32)}_${Math.floor(b / 32)}`,
        canonical_hex: `#${hexDigits.toUpperCase()}`,
        syntax: {
          has_hash: hasHash,
          letter_case: caseStyle,
          is_websafe_pair: isWebsafe,
          strict_single_token_format: strictSingle
        }
      };
    }
  } else if (expectedFormat === "rgb_triplet") {
    const rawStrip = visible.trim();
    const strictTok = RGB_STRICT_3_RE.test(rawStrip);
    const tryParseTriplet = (candidate, isStrictWhole) => {
      let cleaned = rstripChars(stripChars(candidate.trim(), "`'\""), ".").trim();
      const rgbFunc = /^rgba?\(([\s\S]+)\)$/i.exec(cleaned);
      if (rgbFunc) cleaned = rgbFunc[1].trim();
      if (cleaned.startsWith("(") && cleaned.endsWith(")") || cleaned.startsWith("[") && cleaned.endsWith("]")) {
        cleaned = cleaned.slice(1, -1).trim();
      }
      const m = RGB_STRICT_3_RE.exec(cleaned);
      if (!m) return null;
      const r = parseInt(m[1], 10);
      const sep1 = m[2];
      const g = parseInt(m[3], 10);
      const sep2 = m[4];
      const b = parseInt(m[5], 10);
      if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
      return {
        ...base,
        status: "valid",
        rgb: [r, g, b],
        voxel_bin_8: `${Math.floor(r / 32)}_${Math.floor(g / 32)}_${Math.floor(b / 32)}`,
        canonical_hex: `#${r.toString(16).padStart(2, "0").toUpperCase()}${g.toString(16).padStart(2, "0").toUpperCase()}${b.toString(16).padStart(2, "0").toUpperCase()}`,
        syntax: {
          space_after_comma: sep1.includes(" ") || sep2.includes(" "),
          strict_single_token_format: isStrictWhole
        }
      };
    };
    const direct = tryParseTriplet(rawStrip, strictTok);
    if (direct) return direct;
  }
  if (REFUSAL_RE.test(visible)) {
    base.status = "refusal";
  }
  return base;
}

// src/core/modelBinding.ts
var INVALID_ENROLLMENT_PLACEHOLDERS = /* @__PURE__ */ new Set([
  "",
  "unknown",
  "n/a",
  "na",
  "none",
  "null",
  "undefined",
  "self",
  "default",
  "-",
  "tbd"
]);
function slugifyAgentSegment(raw) {
  const ascii = raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-._]+|[-._]+$/g, "");
  if (ascii.length > 0) return ascii;
  let hash = 2166136261;
  const trimmed = raw.trim();
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `u${(hash >>> 0).toString(16)}`;
}
function validateAgentEnrollmentMeta(input) {
  if (!input || typeof input !== "object") {
    throw new Error(
      "Subagent baseline enrollment requires model (--model), agent (--agent), and subscription (--subscription)."
    );
  }
  const baseModelId = String(input.baseModelId ?? "").trim();
  const agentName = String(input.agentName ?? "").trim();
  const subscriptionTier = String(input.subscriptionTier ?? "").trim();
  if (!baseModelId || INVALID_ENROLLMENT_PLACEHOLDERS.has(baseModelId.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory model name ("${baseModelId}"). Provide the concrete underlying model ID (e.g. "google/gemini-4-neon").`
    );
  }
  if (baseModelId.includes("..") || /@agent:/i.test(baseModelId)) {
    throw new Error(
      `Invalid base model ID "${baseModelId}". Pass the underlying model ID without "@agent:" or "..".`
    );
  }
  if (!agentName || INVALID_ENROLLMENT_PLACEHOLDERS.has(agentName.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory Agent name ("${agentName}"). Provide the concrete host Agent/IDE name (e.g. "Antigravity Desktop").`
    );
  }
  if (!subscriptionTier || INVALID_ENROLLMENT_PLACEHOLDERS.has(subscriptionTier.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory subscription tier ("${subscriptionTier}"). Provide the subscription plan (e.g. "Google AI Pro" or "Google AI Ultra 5x").`
    );
  }
  const agentVersion = String(input.agentVersion ?? "").trim();
  const reasoningEffort = String(input.reasoningEffort ?? "").trim();
  const rawEnrolledAt = String(input.enrolledAt ?? "").trim();
  const enrolledAt = rawEnrolledAt && !Number.isNaN(Date.parse(rawEnrolledAt)) ? new Date(rawEnrolledAt).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
  return {
    sourceType: "subagent_enrollment",
    baseModelId,
    agentName,
    subscriptionTier,
    ...agentVersion ? { agentVersion } : {},
    ...reasoningEffort ? { reasoningEffort } : {},
    enrolledAt
  };
}
function buildAgentBaselineId(baseModelId, agentName, subscriptionTier, reasoningEffort) {
  const valid = validateAgentEnrollmentMeta({
    baseModelId,
    agentName,
    subscriptionTier,
    reasoningEffort
  });
  const baseSlug = valid.baseModelId.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9._/@:-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  const agentSlug = slugifyAgentSegment(valid.agentName);
  const subSlug = slugifyAgentSegment(valid.subscriptionTier);
  const effortClean = (valid.reasoningEffort ?? "").trim().toLowerCase();
  const effortSuffix = effortClean && effortClean !== "default" ? `:${slugifyAgentSegment(effortClean)}` : "";
  const rawId = `${baseSlug}@agent:${agentSlug}:${subSlug}${effortSuffix}`;
  if (rawId.length <= 128) return rawId;
  let hash = 2166136261;
  for (let i = 0; i < rawId.length; i++) {
    hash ^= rawId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = `-${(hash >>> 0).toString(16).slice(0, 6)}`;
  return `${rawId.slice(0, 128 - suffix.length)}${suffix}`;
}
function isAgentEnrolledModel(item) {
  if (!item) return false;
  if (typeof item === "string") return /@agent:/i.test(item);
  if (item.agentEnrollment) return true;
  const id = item.id ?? item.modelId ?? "";
  return /@agent:/i.test(id);
}
function extractBaseModelId(item) {
  if (!item) return "";
  if (typeof item === "string") {
    const idx2 = item.toLowerCase().indexOf("@agent:");
    return (idx2 >= 0 ? item.slice(0, idx2) : item).trim();
  }
  if (item.agentEnrollment?.baseModelId) {
    return item.agentEnrollment.baseModelId.trim();
  }
  const id = (item.id ?? item.modelId ?? "").trim();
  const idx = id.toLowerCase().indexOf("@agent:");
  return (idx >= 0 ? id.slice(0, idx) : id).trim();
}
function isSameBaseModelPair(a, b) {
  if (!a || !b) return false;
  if (!isAgentEnrolledModel(a) && !isAgentEnrolledModel(b)) return false;
  const baseA = extractBaseModelId(a);
  const baseB = extractBaseModelId(b);
  if (!baseA || !baseB) return false;
  if (baseA.toLowerCase() === baseB.toLowerCase()) return true;
  const slugA = canonicalizeModelSlug(baseA);
  const slugB = canonicalizeModelSlug(baseB);
  return Boolean(slugA && slugB && slugA === slugB);
}
function matchesAwqDeployment(binding, referenceId, reported, models = []) {
  if (!binding || binding.source !== "manual" || !referenceId || binding.claimedModelId !== referenceId) return false;
  const request = binding.requestModelId.trim().toLowerCase();
  if (reported.trim().toLowerCase() !== request || !request.endsWith("-awq")) return false;
  const base = request.slice(0, -4);
  const canonical = referenceId.toLowerCase();
  if (!base || base !== canonical && base !== canonical.split("/").pop()) return false;
  const direct = matchReferenceModel(models, request);
  if (direct && direct.model.id !== referenceId) return false;
  return !models.some((m) => m.id !== referenceId && [m.id, ...m.aliases ?? []].some((name) => {
    const id = name.trim().toLowerCase();
    return id === base || id.split("/").pop() === base;
  }));
}
function gptReferenceId(id) {
  const token = id.trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^(?:openai\/)?gpt-\d[\w.-]*$/.test(token)) return null;
  return token.replace(/-(?:base|pro)(?=$|-(?:20\d{6}|20\d{2}-\d{2}-\d{2})$)/, "");
}
function normalizeModelToken(name) {
  return name.trim().toLowerCase().replace(/^@cf\/[^/]+\//, "").replace(/^(gw|or|s3|cf)-/, "");
}
function normalizeVersionToken(name) {
  const short = name.trim().toLowerCase().replace(/^@cf\/[^/]+\//, "");
  const tail = short.includes("/") ? short.split("/").pop() : short;
  const noPrefix = tail.replace(/^(gw|or|s3|cf)-/, "");
  return noPrefix.replace(/(\d)[_-](\d)/g, "$1.$2").replace(/(\d)[_-](\d)/g, "$1.$2");
}
var KNOWN_API_MODEL_ALIASES = {
  "deepseek-chat": "deepseek/deepseek-v3.2"
};
function matchModelSubset(models, q, originalQuery, allowAgentBaseMatch) {
  const mappedCanonical = KNOWN_API_MODEL_ALIASES[q];
  if (mappedCanonical) {
    const found = models.find((m) => m.id.toLowerCase() === mappedCanonical);
    if (found) return { model: found, source: "alias", matchedAlias: originalQuery };
  }
  for (const m of models) {
    const hit = m.aliases?.find((a) => a.toLowerCase() === q);
    if (hit) return { model: m, source: "alias", matchedAlias: hit };
  }
  const qShort = q.includes("/") ? q.split("/").pop() : q;
  const qNorm = normalizeModelToken(q);
  for (const m of models) {
    const matchId = allowAgentBaseMatch ? extractBaseModelId(m).toLowerCase() : m.id.toLowerCase();
    const idShort = matchId.includes("/") ? matchId.split("/").pop() : matchId;
    if (matchId === q || idShort === qShort || normalizeModelToken(matchId) === qNorm) {
      return { model: m, source: "normalized" };
    }
    const hit = m.aliases?.find((a) => normalizeModelToken(a) === qNorm);
    if (hit) return { model: m, source: "normalized", matchedAlias: hit };
  }
  const gpt = gptReferenceId(qNorm);
  if (gpt) {
    const base = gpt.replace(/^openai\//, "");
    const found = models.find((m) => {
      const id = allowAgentBaseMatch ? extractBaseModelId(m) : m.id;
      return gptReferenceId(id)?.replace(/^openai\//, "") === base;
    });
    if (found) return { model: found, source: "normalized", matchedAlias: originalQuery };
  }
  const qVer = normalizeVersionToken(q);
  if (qVer) {
    for (const m of models) {
      const matchId = allowAgentBaseMatch ? extractBaseModelId(m) : m.id;
      if (normalizeVersionToken(matchId) === qVer) {
        return { model: m, source: "normalized", matchedAlias: originalQuery };
      }
      const hit = m.aliases?.find((a) => normalizeVersionToken(a) === qVer);
      if (hit) return { model: m, source: "normalized", matchedAlias: hit };
    }
  }
  return null;
}
function matchReferenceModel(models, query) {
  const originalQuery = query.trim();
  const q = originalQuery.toLowerCase();
  if (!q) return null;
  for (const m of models) {
    if (m.id.toLowerCase() === q) return { model: m, source: "exact" };
  }
  const rawApiModels = models.filter((m) => !isAgentEnrolledModel(m));
  const rawHit = matchModelSubset(rawApiModels, q, originalQuery, false);
  if (rawHit) return rawHit;
  const agentModels = models.filter((m) => isAgentEnrolledModel(m));
  if (agentModels.length > 0) {
    const agentHit = matchModelSubset(agentModels, q, originalQuery, true);
    if (agentHit) return agentHit;
  }
  return null;
}
function canonicalizeModelSlug(raw) {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  let slug = trimmed.replace(/^@cf\/[^/]+\//, "");
  if (slug.includes("/")) {
    slug = slug.split("/").pop();
  }
  slug = slug.replace(/^(?:gw|or|s3|cf)-/, "");
  slug = slug.replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2}|latest|preview(?:-\d{2}-\d{4})?)$/i, "");
  slug = slug.replace(/(\d)[_-](\d)/g, "$1.$2").replace(/(\d)[_-](\d)/g, "$1.$2");
  return gptReferenceId(slug) ?? slug;
}
function isReportedModelConsistent(claimedModel, reportedModel, options) {
  const claimTrim = claimedModel.trim();
  const repTrim = reportedModel.trim();
  if (!claimTrim || !repTrim) return true;
  const claimDs = resolveDeepSeekV4SeriesInfo(options?.claimedRefId, claimTrim);
  const repDs = parseDeepSeekV4SeriesInfo(repTrim);
  if (claimDs && repDs && claimDs.series === repDs.series && (claimDs.dateSuffix !== null || repDs.dateSuffix !== null) && areDeepSeekDateSuffixesCompatible(claimDs.dateSuffix, repDs.dateSuffix) && (claimDs.tier === null || repDs.tier === null || claimDs.tier === repDs.tier)) {
    return true;
  }
  const isBareDeepSeekFlash = (raw) => Boolean(raw && canonicalizeModelSlug(raw) === "deepseek-flash");
  if (claimDs?.tier === "flash" && isBareDeepSeekFlash(repTrim) || repDs?.tier === "flash" && (isBareDeepSeekFlash(claimTrim) || isBareDeepSeekFlash(options?.claimedRefId))) {
    return true;
  }
  const repLower = repTrim.toLowerCase();
  if (options?.claimedAliases?.some((a) => a.toLowerCase() === repLower)) {
    return true;
  }
  if (options?.libraryModels && options.libraryModels.length > 0) {
    const repHit = matchReferenceModel(options.libraryModels, repTrim);
    const claimCanonical = options.claimedRefId ?? matchReferenceModel(options.libraryModels, claimTrim)?.model.id ?? null;
    if (repHit && claimCanonical) {
      const claim = gptReferenceId(claimCanonical) ?? claimCanonical.toLowerCase();
      const reported = gptReferenceId(repHit.model.id) ?? repHit.model.id.toLowerCase();
      return reported === claim;
    }
  }
  const cSlug = canonicalizeModelSlug(options?.claimedRefId ?? claimTrim);
  const rSlug = canonicalizeModelSlug(repTrim);
  if (!cSlug || !rSlug) return true;
  if (cSlug === rSlug) return true;
  if (rSlug.startsWith(`${cSlug}-`) && /^\d/.test(rSlug.slice(cSlug.length + 1))) {
    return true;
  }
  return false;
}
function autoBindClaimedModel(models, requestModelId) {
  const hit = matchReferenceModel(models, requestModelId);
  return hit ? { requestModelId, claimedModelId: hit.model.id, source: hit.source, matchedAlias: hit.matchedAlias } : { requestModelId, claimedModelId: null, source: "none" };
}
var DEEPSEEK_V4_DATE_SUFFIX_RE = /[-_]((?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/;
function areDeepSeekDateSuffixesCompatible(a, b) {
  if (a === null || b === null) return true;
  if (a === b) return true;
  if (a.length === 4 && b.length === 8 && b.endsWith(a)) return true;
  if (b.length === 4 && a.length === 8 && a.endsWith(b)) return true;
  return false;
}
function parseDeepSeekV4SeriesInfo(modelId) {
  if (!modelId) return null;
  const raw = modelId.trim().toLowerCase();
  if (!raw || !raw.includes("deepseek")) return null;
  let slug = raw.replace(/^@cf\/[^/]+\//, "");
  if (slug.includes("/")) {
    slug = slug.split("/").pop();
  }
  slug = slug.replace(/^(?:gw|or|s3|cf)-/, "");
  let series;
  if (/(?:^|[/._ -])v4[._-]1(?=$|[/._ -])/.test(slug)) {
    series = "v4.1";
  } else if (/(?:^|[/._ -])v4(?=$|[/ _-])/.test(slug)) {
    series = "v4";
  } else {
    return null;
  }
  const dateMatch = DEEPSEEK_V4_DATE_SUFFIX_RE.exec(slug);
  const dateSuffix = dateMatch ? dateMatch[1] : null;
  const base = dateMatch ? slug.slice(0, dateMatch.index) : slug;
  const tierMatch = /(?:^|[-_.])(flash|pro|lite|mini|max|coder|distill)(?=$|[-_.])/.exec(base);
  const tier = tierMatch ? tierMatch[1] : null;
  return { series, tier, dateSuffix };
}
function resolveDeepSeekV4SeriesInfo(claimedRefId, claimedModel) {
  const hasRefId = Boolean(claimedRefId && claimedRefId.trim());
  const refInfo = parseDeepSeekV4SeriesInfo(claimedRefId);
  const rawInfo = parseDeepSeekV4SeriesInfo(claimedModel);
  if (hasRefId) {
    if (!refInfo) return null;
    if (refInfo.dateSuffix) return refInfo;
    if (rawInfo && rawInfo.series === refInfo.series && rawInfo.dateSuffix && (rawInfo.tier === null || refInfo.tier === null || rawInfo.tier === refInfo.tier)) {
      return rawInfo;
    }
    return refInfo;
  }
  return rawInfo;
}

// src/core/metrics.ts
var RGB_SCALE = 100 / 255;
var ENERGY_DELTA0 = 15;
var W2_COV_REG = 1e-3;
var W2_LENGTH_SCALE = 50;
var HARD_VOXEL_WIDTH = 32;
var SOFT_VOXEL_WIDTH = 48;
function rgbToGeometry(rgb) {
  return [rgb[0] * RGB_SCALE, rgb[1] * RGB_SCALE, rgb[2] * RGB_SCALE];
}
function rgbToHex(rgb) {
  return "#" + rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0").toUpperCase()).join("");
}
function shannonEntropyBits(counts) {
  let total = 0;
  for (const c of Object.values(counts)) {
    total += c;
  }
  if (total <= 0) return 0;
  let ent = 0;
  for (const c of Object.values(counts)) {
    if (c > 0) {
      const p = c / total;
      ent -= p * Math.log2(p);
    }
  }
  return ent;
}
function getOwnNum(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : 0;
}
function setSafeProp(obj, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true
    });
  } else {
    obj[key] = value;
  }
}
function incCount(obj, key, delta = 1) {
  setSafeProp(obj, key, getOwnNum(obj, key) + delta);
}
function jsdBase2(countsA, countsB) {
  let totA = 0;
  for (const v of Object.values(countsA)) totA += v;
  let totB = 0;
  for (const v of Object.values(countsB)) totB += v;
  if (totA <= 0 || totB <= 0) {
    return 1;
  }
  const keySet = /* @__PURE__ */ new Set([...Object.keys(countsA), ...Object.keys(countsB)]);
  const keys = Array.from(keySet).sort();
  let jsd = 0;
  for (const k of keys) {
    const pa = getOwnNum(countsA, k) / totA;
    const pb = getOwnNum(countsB, k) / totB;
    const m = 0.5 * (pa + pb);
    if (pa > 0) {
      jsd += 0.5 * pa * Math.log2(pa / m);
    }
    if (pb > 0) {
      jsd += 0.5 * pb * Math.log2(pb / m);
    }
  }
  return Math.min(1, Math.max(0, jsd));
}
function addSoftVoxel(counter, rgb, binWidth = SOFT_VOXEL_WIDTH) {
  const c0 = rgb[0] / binWidth;
  const c1 = rgb[1] / binWidth;
  const c2 = rgb[2] / binWidth;
  const b0 = Math.floor(c0);
  const b1 = Math.floor(c1);
  const b2 = Math.floor(c2);
  const f0 = c0 - b0;
  const f1 = c1 - b1;
  const f2 = c2 - b2;
  for (let dx = 0; dx <= 1; dx++) {
    const wx = dx === 0 ? 1 - f0 : f0;
    if (wx <= 0) continue;
    for (let dy = 0; dy <= 1; dy++) {
      const wy = dy === 0 ? 1 - f1 : f1;
      if (wy <= 0) continue;
      for (let dz = 0; dz <= 1; dz++) {
        const wz = dz === 0 ? 1 - f2 : f2;
        const w = wx * wy * wz;
        if (w > 0) {
          const k = `${b0 + dx}_${b1 + dy}_${b2 + dz}`;
          incCount(counter, k, w);
        }
      }
    }
  }
}
function euclidean3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
function meanPairwiseDist(ptsA, ptsB) {
  let sum = 0;
  const n = ptsA.length;
  const m = ptsB.length;
  for (let i = 0; i < n; i++) {
    const ai = ptsA[i];
    for (let j = 0; j < m; j++) {
      sum += euclidean3(ai, ptsB[j]);
    }
  }
  return sum / (n * m);
}
function computeEnergyStats3d(ptsA, ptsB, delta0 = ENERGY_DELTA0) {
  const n = ptsA.length;
  const m = ptsB.length;
  if (n === 0 || m === 0) {
    return {
      eRaw: 100,
      eNorm: 1,
      eReg: 1,
      vE2: 1e4,
      uE2: null,
      uRegSigned: null,
      uRegClipped: null
    };
  }
  const meanAb = meanPairwiseDist(ptsA, ptsB);
  if (meanAb < 1e-12) {
    return {
      eRaw: 0,
      eNorm: 0,
      eReg: 0,
      vE2: 0,
      uE2: n >= 2 && m >= 2 ? 0 : null,
      uRegSigned: n >= 2 && m >= 2 ? 0 : null,
      uRegClipped: n >= 2 && m >= 2 ? 0 : null
    };
  }
  const meanAa = meanPairwiseDist(ptsA, ptsA);
  const meanBb = meanPairwiseDist(ptsB, ptsB);
  const vE2 = Math.max(0, 2 * meanAb - meanAa - meanBb);
  const eRaw = Math.sqrt(vE2);
  const eNorm = Math.min(1, Math.max(0, vE2 / (2 * meanAb)));
  const eReg = Math.min(1, Math.max(0, vE2 / (2 * meanAb + 2 * delta0)));
  let uE2 = null;
  let uRegSigned = null;
  let uRegClipped = null;
  if (n >= 2 && m >= 2) {
    uE2 = 2 * meanAb - meanAa * n / (n - 1) - meanBb * m / (m - 1);
    const denom = 2 * meanAb + 2 * delta0;
    uRegSigned = uE2 / denom;
    uRegClipped = Math.min(1, Math.max(0, uE2) / denom);
  }
  return { eRaw, eNorm, eReg, vE2, uE2, uRegSigned, uRegClipped };
}
function unbiasedWithinDispersion(pts) {
  if (!pts || pts.length < 2) return null;
  const n = pts.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    for (let j = i + 1; j < n; j++) {
      const b = pts[j];
      const dx = a[0] - b[0];
      const dy = a[1] - b[1];
      const dz = a[2] - b[2];
      sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  }
  return 2 * sum / (n * (n - 1));
}
function computeExcessDispersion(refCells, queryCells, delta0 = ENERGY_DELTA0) {
  const deltas = [];
  for (const [ck, qCell] of Object.entries(queryCells)) {
    const rCell = refCells[ck];
    if (!rCell) continue;
    const dQ = unbiasedWithinDispersion(qCell.rgb_arr);
    const dR = unbiasedWithinDispersion(rCell.rgb_arr);
    if (dQ === null || dR === null) continue;
    deltas.push((dQ - dR) / (Math.max(dQ, dR) + delta0));
  }
  if (deltas.length === 0) return null;
  return deltas.reduce((acc, v) => acc + v, 0) / deltas.length;
}
function matMul3(a, b) {
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}
function symSqrtm3x3(mat) {
  const a = [
    [mat[0][0], 0.5 * (mat[0][1] + mat[1][0]), 0.5 * (mat[0][2] + mat[2][0])],
    [0.5 * (mat[0][1] + mat[1][0]), mat[1][1], 0.5 * (mat[1][2] + mat[2][1])],
    [0.5 * (mat[0][2] + mat[2][0]), 0.5 * (mat[1][2] + mat[2][1]), mat[2][2]]
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ];
  for (let iter = 0; iter < 50; iter++) {
    let p = 0;
    let q = 1;
    let maxVal = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxVal) {
      maxVal = Math.abs(a[0][2]);
      p = 0;
      q = 2;
    }
    if (Math.abs(a[1][2]) > maxVal) {
      maxVal = Math.abs(a[1][2]);
      p = 1;
      q = 2;
    }
    if (maxVal < 1e-15) break;
    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;
    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = 0;
    a[q][p] = 0;
    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = a[r][p];
        const arq = a[r][q];
        a[r][p] = c * arp - s * arq;
        a[p][r] = a[r][p];
        a[r][q] = s * arp + c * arq;
        a[q][r] = a[r][q];
      }
    }
    for (let r = 0; r < 3; r++) {
      const vrp = v[r][p];
      const vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }
  const s0 = Math.sqrt(Math.max(0, a[0][0]));
  const s1 = Math.sqrt(Math.max(0, a[1][1]));
  const s2 = Math.sqrt(Math.max(0, a[2][2]));
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = v[i][0] * s0 * v[j][0] + v[i][1] * s1 * v[j][1] + v[i][2] * s2 * v[j][2];
    }
  }
  return out;
}
function meanAndPopCov3(pts, reg) {
  const n = pts.length;
  let m0 = 0;
  let m1 = 0;
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    m0 += pts[i][0];
    m1 += pts[i][1];
    m2 += pts[i][2];
  }
  m0 /= n;
  m1 /= n;
  m2 /= n;
  const cov = [
    [reg, 0, 0],
    [0, reg, 0],
    [0, 0, reg]
  ];
  if (n > 1) {
    let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
    for (let i = 0; i < n; i++) {
      const d0 = pts[i][0] - m0;
      const d1 = pts[i][1] - m1;
      const d2 = pts[i][2] - m2;
      c00 += d0 * d0;
      c01 += d0 * d1;
      c02 += d0 * d2;
      c11 += d1 * d1;
      c12 += d1 * d2;
      c22 += d2 * d2;
    }
    cov[0][0] += c00 / n;
    cov[0][1] += c01 / n;
    cov[1][0] += c01 / n;
    cov[0][2] += c02 / n;
    cov[2][0] += c02 / n;
    cov[1][1] += c11 / n;
    cov[1][2] += c12 / n;
    cov[2][1] += c12 / n;
    cov[2][2] += c22 / n;
  }
  return { mu: [m0, m1, m2], cov };
}
function buresWasserstein3d(ptsA, ptsB, reg = W2_COV_REG) {
  if (ptsA.length === 0 || ptsB.length === 0) {
    return [100, 100, 0];
  }
  const { mu: muA, cov: covA } = meanAndPopCov3(ptsA, reg);
  const { mu: muB, cov: covB } = meanAndPopCov3(ptsB, reg);
  const centroidSq = (muA[0] - muB[0]) ** 2 + (muA[1] - muB[1]) ** 2 + (muA[2] - muB[2]) ** 2;
  const sqrtA = symSqrtm3x3(covA);
  const inner = matMul3(matMul3(sqrtA, covB), sqrtA);
  const sqrtInner = symSqrtm3x3(inner);
  const trA = covA[0][0] + covA[1][1] + covA[2][2];
  const trB = covB[0][0] + covB[1][1] + covB[2][2];
  const trInner = sqrtInner[0][0] + sqrtInner[1][1] + sqrtInner[2][2];
  const buresSq = Math.max(0, trA + trB - 2 * trInner);
  const w2 = Math.sqrt(centroidSq + buresSq);
  return [w2, Math.sqrt(centroidSq), Math.sqrt(buresSq)];
}
function summarizeCellSamples(samples) {
  const hexCounts = {};
  const voxelCounts = {};
  const softVoxelCounts = {};
  const syntaxCounts = {};
  const thinkWordCounts = {};
  const reasonLenBins = {};
  const rgbArr = [];
  for (const s of samples) {
    const p = isValidParsedColorResponse(s.parsed) ? s.parsed : parseColorResponse(s.raw_text || "", s.format || "hex", s.explicit_reasoning || "");
    if (p.status !== "valid" || !p.rgb) continue;
    if (p.canonical_hex) {
      incCount(hexCounts, p.canonical_hex);
    }
    if (p.voxel_bin_8) {
      incCount(voxelCounts, p.voxel_bin_8);
    }
    addSoftVoxel(softVoxelCounts, p.rgb, SOFT_VOXEL_WIDTH);
    rgbArr.push(rgbToGeometry(p.rgb));
    const syn = p.syntax;
    if (syn && "letter_case" in syn) {
      const sk = `case:${syn.letter_case}|hash:${syn.has_hash !== false ? "True" : "False"}`;
      incCount(syntaxCounts, sk);
    } else if (syn && "space_after_comma" in syn) {
      const sk = `space:${syn.space_after_comma ? "True" : "False"}`;
      incCount(syntaxCounts, sk);
    }
    if (p.first_think_word) {
      incCount(thinkWordCounts, p.first_think_word);
    }
    const rTok = s.usage?.reasoning_tokens;
    const rLen = rTok != null && rTok > 0 ? rTok : p.reasoning_char_len || 0;
    const rBin = rLen === 0 ? "0" : `2^${Math.floor(Math.log2(Math.max(1, rLen)))}`;
    incCount(reasonLenBins, rBin);
  }
  return {
    n_valid: rgbArr.length,
    hex_counts: hexCounts,
    voxel_counts: voxelCounts,
    soft_voxel_counts: softVoxelCounts,
    syntax_counts: syntaxCounts,
    think_word_counts: thinkWordCounts,
    reason_len_bins: reasonLenBins,
    rgb_arr: rgbArr
  };
}
function summarizeReferenceCell(refCell) {
  const hexCounts = {};
  const voxelCounts = {};
  const softVoxelCounts = {};
  const rgbArr = [];
  for (const rgb of refCell.rgb) {
    const hx = rgbToHex(rgb);
    const vox = `${Math.floor(rgb[0] / HARD_VOXEL_WIDTH)}_${Math.floor(rgb[1] / HARD_VOXEL_WIDTH)}_${Math.floor(rgb[2] / HARD_VOXEL_WIDTH)}`;
    incCount(hexCounts, hx);
    incCount(voxelCounts, vox);
    addSoftVoxel(softVoxelCounts, rgb, SOFT_VOXEL_WIDTH);
    rgbArr.push(rgbToGeometry(rgb));
  }
  return {
    n_valid: rgbArr.length,
    hex_counts: hexCounts,
    voxel_counts: voxelCounts,
    soft_voxel_counts: softVoxelCounts,
    syntax_counts: refCell.syntaxCounts ?? {},
    think_word_counts: refCell.thinkWordCounts ?? {},
    reason_len_bins: refCell.reasonLenBins ?? (rgbArr.length > 0 ? { "0": rgbArr.length } : {}),
    rgb_arr: rgbArr
  };
}
function groupSamplesByCell(samples, temperatureFilter = 1) {
  const byCell = /* @__PURE__ */ new Map();
  for (const s of samples) {
    const temp = s.temperature ?? 1;
    if (Math.abs(temp - temperatureFilter) > 1e-4) continue;
    const ck = `${s.task_id}|${s.lang}`;
    let bucket = byCell.get(ck);
    if (!bucket) {
      bucket = [];
      byCell.set(ck, bucket);
    }
    bucket.push(s);
  }
  const out = {};
  for (const ck of Array.from(byCell.keys()).sort()) {
    const summary = summarizeCellSamples(byCell.get(ck));
    if (summary.n_valid > 0) {
      setSafeProp(out, ck, summary);
    }
  }
  return out;
}
function isOnlyZeroReasonBins(bins) {
  const keys = Object.keys(bins);
  return keys.length === 1 && keys[0] === "0";
}
function computeCellDistance(cellA, cellB, options) {
  const dHex = jsdBase2(cellA.hex_counts, cellB.hex_counts);
  const dVoxel = jsdBase2(cellA.voxel_counts, cellB.voxel_counts);
  const dSoftVoxel = jsdBase2(cellA.soft_voxel_counts, cellB.soft_voxel_counts);
  const eStats = computeEnergyStats3d(cellA.rgb_arr, cellB.rgb_arr, ENERGY_DELTA0);
  const [w2Raw, w2Centroid, w2Cov] = buresWasserstein3d(cellA.rgb_arr, cellB.rgb_arr, W2_COV_REG);
  const dW2Norm = 1 - Math.exp(-w2Raw / W2_LENGTH_SCALE);
  const includeCoT = options?.includeReasoningSideChannel ?? true;
  const sideParts = [jsdBase2(cellA.syntax_counts, cellB.syntax_counts)];
  if (includeCoT) {
    if (Object.keys(cellA.think_word_counts).length > 0 || Object.keys(cellB.think_word_counts).length > 0) {
      sideParts.push(jsdBase2(cellA.think_word_counts, cellB.think_word_counts));
    }
    if (!isOnlyZeroReasonBins(cellA.reason_len_bins) || !isOnlyZeroReasonBins(cellB.reason_len_bins)) {
      sideParts.push(jsdBase2(cellA.reason_len_bins, cellB.reason_len_bins));
    }
  }
  const dSide = sideParts.reduce((acc, v) => acc + v, 0) / sideParts.length;
  const dHybrid = 0.35 * dVoxel + 0.25 * dHex + 0.25 * eStats.eNorm + 0.15 * dSide;
  const dHybridReg = 0.35 * dVoxel + 0.25 * dHex + 0.25 * eStats.eReg + 0.15 * dSide;
  const dRobust = 0.5 * dSoftVoxel + 0.5 * eStats.eReg;
  return {
    robust_manifold: dRobust,
    hybrid: dHybrid,
    hybrid_reg: dHybridReg,
    soft_voxel_jsd: dSoftVoxel,
    energy_reg: eStats.eReg,
    voxel_jsd: dVoxel,
    hex_jsd: dHex,
    energy_norm: eStats.eNorm,
    energy_raw: eStats.eRaw,
    w2_norm: dW2Norm,
    w2_raw: w2Raw,
    w2_centroid: w2Centroid,
    w2_cov: w2Cov,
    side_jsd: dSide,
    u_e2: eStats.uE2,
    u_reg_signed: eStats.uRegSigned,
    u_reg_clipped: eStats.uRegClipped,
    u_reg_sqrt_mean: eStats.uRegClipped
  };
}
function computeAggregateDistance(cellsA, cellsB, options) {
  const shared = Object.keys(cellsA).filter((ck) => ck in cellsB && cellsA[ck].n_valid > 0 && cellsB[ck].n_valid > 0).sort();
  if (shared.length === 0) return null;
  const cellResults = shared.map((ck) => computeCellDistance(cellsA[ck], cellsB[ck], options));
  const avg = (getter) => cellResults.reduce((acc, r) => acc + getter(r), 0) / cellResults.length;
  const minRequiredForU = cellResults.length < 3 ? cellResults.length : Math.max(2, Math.ceil(cellResults.length * 0.6));
  const avgNullable = (getter) => {
    const vals = cellResults.map(getter).filter((v) => v !== null);
    if (vals.length < minRequiredForU || vals.length === 0) return null;
    return vals.reduce((acc, v) => acc + v, 0) / vals.length;
  };
  const uClippedVals = cellResults.map((m) => m.u_reg_clipped).filter((v) => v !== null);
  const uRegSqrtMean = uClippedVals.length >= minRequiredForU && uClippedVals.length > 0 ? Math.pow(
    uClippedVals.reduce((acc, v) => acc + Math.sqrt(Math.max(0, v)), 0) / uClippedVals.length,
    2
  ) : null;
  return {
    sharedCells: shared,
    cellMetrics: cellResults,
    metrics: {
      robust_manifold: avg((m) => m.robust_manifold),
      hybrid: avg((m) => m.hybrid),
      hybrid_reg: avg((m) => m.hybrid_reg),
      soft_voxel_jsd: avg((m) => m.soft_voxel_jsd),
      energy_reg: avg((m) => m.energy_reg),
      voxel_jsd: avg((m) => m.voxel_jsd),
      hex_jsd: avg((m) => m.hex_jsd),
      energy_norm: avg((m) => m.energy_norm),
      energy_raw: avg((m) => m.energy_raw),
      w2_norm: avg((m) => m.w2_norm),
      w2_raw: avg((m) => m.w2_raw),
      w2_centroid: avg((m) => m.w2_centroid),
      w2_cov: avg((m) => m.w2_cov),
      side_jsd: avg((m) => m.side_jsd),
      u_e2: avgNullable((m) => m.u_e2),
      u_reg_signed: avgNullable((m) => m.u_reg_signed),
      u_reg_clipped: avgNullable((m) => m.u_reg_clipped),
      u_reg_sqrt_mean: uRegSqrtMean
    }
  };
}
function hashSeed(str, baseSeed) {
  let h = baseSeed ^ 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function createMulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function cellEnergyPermutations(ptsA, ptsB, count, seed) {
  const n = ptsA.length;
  const m = ptsB.length;
  const N = n + m;
  const pooled = [...ptsA, ...ptsB];
  const dist = new Float64Array(N * N);
  const rowSum = new Float64Array(N);
  let totalD = 0;
  for (let i = 0; i < N; i++) {
    const pi = pooled[i];
    let rSum = 0;
    for (let j = 0; j < N; j++) {
      const d = i === j ? 0 : euclidean3(pi, pooled[j]);
      dist[i * N + j] = d;
      rSum += d;
    }
    rowSum[i] = rSum;
    totalD += rSum;
  }
  const coeff = n * m / N;
  const calcStat = (subsetIdx) => {
    let sumSAll = 0;
    let sumSS = 0;
    for (let a = 0; a < n; a++) {
      const idxA = subsetIdx[a];
      sumSAll += rowSum[idxA];
      const base = idxA * N;
      for (let b = 0; b < n; b++) {
        sumSS += dist[base + subsetIdx[b]];
      }
    }
    const sumSC = sumSAll - sumSS;
    const sumCC = totalD - 2 * sumSAll + sumSS;
    const meanAB = sumSC / (n * m);
    const meanAA = sumSS / (n * n);
    const meanBB = sumCC / (m * m);
    return Math.max(0, coeff * (2 * meanAB - meanAA - meanBB));
  };
  const out = new Float64Array(count + 1);
  const obsIdx = new Int32Array(n);
  for (let i = 0; i < n; i++) obsIdx[i] = i;
  out[0] = calcStat(obsIdx);
  const permPool = new Int32Array(N);
  for (let i = 0; i < N; i++) permPool[i] = i;
  const rng = createMulberry32(seed);
  for (let p = 1; p <= count; p++) {
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rng() * (N - i));
      const tmp = permPool[i];
      permPool[i] = permPool[j];
      permPool[j] = tmp;
    }
    out[p] = calcStat(permPool.subarray(0, n));
  }
  return out;
}
function energyPermutationTest(cellsA, cellsB, permutations = 999, seed = 20261112) {
  const shared = Object.keys(cellsA).filter((ck) => ck in cellsB && cellsA[ck].n_valid > 0 && cellsB[ck].n_valid > 0).sort();
  if (shared.length === 0) return null;
  const total = new Float64Array(permutations + 1);
  for (const ck of shared) {
    const cellSeed = hashSeed(`${ck}|${cellsA[ck].n_valid}|${cellsB[ck].n_valid}`, seed);
    const vec = cellEnergyPermutations(cellsA[ck].rgb_arr, cellsB[ck].rgb_arr, permutations, cellSeed);
    for (let i = 0; i <= permutations; i++) {
      total[i] += vec[i];
    }
  }
  for (let i = 0; i <= permutations; i++) {
    total[i] /= shared.length;
  }
  const obs = total[0];
  const tol = 1e-12 * Math.max(1, Math.abs(obs));
  let geCount = 0;
  for (let i = 1; i <= permutations; i++) {
    if (total[i] >= obs - tol) geCount++;
  }
  const pValue = (1 + geCount) / (1 + permutations);
  return { statistic: obs, pValue, sharedCells: shared.length };
}
function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}
function classifyResponseIdPrefix(rid) {
  if (rid.startsWith("resp_")) return "resp_";
  if (rid.startsWith("chatcmpl-")) return "chatcmpl-";
  if (rid.startsWith("msg_")) return "msg_";
  if (rid.startsWith("gen-")) return "gen-";
  return "other";
}
function findIdLengthSplit(ids, prefix, minGap, labelFn) {
  const matched = ids.filter((rid) => rid.startsWith(prefix));
  if (matched.length < 6) return null;
  const buckets = /* @__PURE__ */ new Map();
  for (const rid of matched) {
    const key = labelFn(rid);
    const cur = buckets.get(key);
    if (cur) cur.count += 1;
    else buckets.set(key, { len: rid.length, count: 1 });
  }
  const sig = [...buckets.entries()].filter(([, v]) => v.count >= 2).sort((a, b) => b[1].count - a[1].count);
  if (sig.length < 2) return null;
  const lens = sig.map(([, v]) => v.len);
  if (Math.max(...lens) - Math.min(...lens) < minGap) return null;
  return sig.slice(0, 3).map(([k, v]) => `${k} \xD7 ${v.count}`).join(" vs ");
}
function detectResponseIdFormatSplit(samples) {
  const byProto = /* @__PURE__ */ new Map();
  for (const s of samples) {
    const rid = typeof s.response_id === "string" ? s.response_id.trim() : "";
    if (!rid) continue;
    const proto = (s.protocol ?? "default").trim().toLowerCase() || "default";
    let list = byProto.get(proto);
    if (!list) {
      list = [];
      byProto.set(proto, list);
    }
    list.push(rid);
  }
  for (const ids of byProto.values()) {
    if (ids.length < 6) continue;
    const prefixCounts = /* @__PURE__ */ new Map();
    for (const rid of ids) {
      const fam = classifyResponseIdPrefix(rid);
      prefixCounts.set(fam, (prefixCounts.get(fam) ?? 0) + 1);
    }
    const significantPrefixes = [...prefixCounts.entries()].filter(([, cnt]) => cnt >= 2).sort((a, b) => b[1] - a[1]);
    if (significantPrefixes.length >= 2) {
      return significantPrefixes.slice(0, 3).map(([k, n]) => `${k} \xD7 ${n}`).join(" vs ");
    }
    const respSplit = findIdLengthSplit(
      ids,
      "resp_",
      2,
      (rid) => rid.startsWith("resp_0") && rid.length === 55 ? "resp_0[55]" : `resp_[${rid.length}]`
    );
    if (respSplit) return respSplit;
    const chatSplit = findIdLengthSplit(ids, "chatcmpl-", 4, (rid) => `chatcmpl-[${rid.length}]`);
    if (chatSplit) return chatSplit;
  }
  return null;
}
function isPingPongStub(s) {
  const rid = typeof s.response_id === "string" ? s.response_id.trim() : "";
  if (/^msg_ping/i.test(rid)) return true;
  const raw = (s.raw_text ?? "").trim();
  if (/^pong$/i.test(raw) && (s.usage?.input_tokens ?? 999) <= 2 && (s.usage?.output_tokens ?? 999) <= 2) {
    return true;
  }
  return false;
}
var CANONICAL_ANTHROPIC_MSG01_RE = /^msg_01[1-9A-HJ-NP-Za-km-z]{22}$/;
var LEAKED_CONTROL_TAG_RE = /(<\/?(?:thinking_mode|max_thinking_length|antThinking|system|tool_call|function_calls)[^>]*>|<\|[a-z0-9_]+\|>|\[\/?INST\])/i;
var TRUNCATED_FINISH_REASONS = /* @__PURE__ */ new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "incomplete"
]);
var CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/g;
var CACHE_MAX_MEDIAN_LATENCY_MS = 1200;
var CONSENSUS_ANCHOR_HEXES = {
  hex_nature: /* @__PURE__ */ new Set(["#228B22"]),
  hex_night: /* @__PURE__ */ new Set(["#191970"]),
  hex_calm: /* @__PURE__ */ new Set(["#87CEEB"])
};
function estimateVisibleTokens(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed) return 0;
  const cjkMatches = trimmed.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = trimmed.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.4 + nonCjkCount / 3));
}
function isHiddenTokenOverheadSample(sample) {
  const outTokens = sample.usage?.output_tokens ?? 0;
  if (outTokens <= 0) return false;
  if (sample.parsed?.has_reasoning_trace || sample.explicit_reasoning || sample.anthropic_telemetry?.has_thinking_block || (sample.usage?.reasoning_tokens ?? 0) > 0) {
    return false;
  }
  const raw = (sample.raw_text ?? "").trim();
  if (!raw) return false;
  const estVisible = estimateVisibleTokens(raw);
  return outTokens > estVisible * 2.2 + 25;
}
function detectQueryAnomalies(samples, options = {}) {
  const locale = options.locale ?? "en-US";
  const dict = getDictionary(locale);
  const anomalies = [];
  if (samples.length === 0) return anomalies;
  const t1Samples = samples.filter((s) => Math.abs((s.temperature ?? 1) - 1) < 1e-4);
  const t0Samples = samples.filter((s) => Math.abs((s.temperature ?? 1) - 0) < 1e-4);
  const pingPongCount = samples.filter(isPingPongStub).length;
  if (pingPongCount > 0) {
    const share = pingPongCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "probe_interception_pong",
      severity: share >= 0.3 ? "critical" : "warning",
      title: dict.anomalies.probe_interception_pong.title,
      detail: dict.anomalies.probe_interception_pong.detail(pingPongCount, pct),
      count: pingPongCount,
      share
    });
  }
  const validCount = samples.filter((s) => s.parsed?.status === "valid").length;
  const validityDenom = Math.max(samples.length, options.plannedCalls ?? samples.length);
  const validityRate = validityDenom > 0 ? validCount / validityDenom : 0;
  if (validityRate < 0.7) {
    const pct = `${(validityRate * 100).toFixed(1)}%`;
    anomalies.push({
      code: "low_validity_rate",
      severity: validityRate < 0.4 ? "critical" : "warning",
      title: dict.anomalies.low_validity_rate.title,
      detail: dict.anomalies.low_validity_rate.detail(pct),
      count: validCount,
      share: validityRate
    });
  }
  if (options.includeReasoningTraces) {
    const reasonTraceCount = samples.filter(
      (s) => Boolean(s.parsed?.has_reasoning_trace || s.explicit_reasoning)
    ).length;
    if (reasonTraceCount > 0) {
      const share = reasonTraceCount / samples.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "unrequested_reasoning_traces",
        severity: "info",
        title: dict.anomalies.unrequested_reasoning_traces.title,
        detail: dict.anomalies.unrequested_reasoning_traces.detail(reasonTraceCount, pct),
        count: reasonTraceCount,
        share
      });
    }
  }
  let hasConstantPeggedOutput = false;
  const nonTruncOutSamples = samples.filter((s) => {
    if (isPingPongStub(s)) return false;
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) return false;
    const fr = (s.finish_reason ?? "").trim().toLowerCase();
    return !TRUNCATED_FINISH_REASONS.has(fr);
  });
  if (nonTruncOutSamples.length >= 12) {
    const outCounts = /* @__PURE__ */ new Map();
    for (const s of nonTruncOutSamples) {
      const v = Math.round(s.usage.output_tokens);
      outCounts.set(v, (outCounts.get(v) ?? 0) + 1);
    }
    const [topVal, topCount] = Array.from(outCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    const peggedShare = topCount / nonTruncOutSamples.length;
    if (topVal >= 32 && peggedShare >= 0.9) {
      const peggedSamples = nonTruncOutSamples.filter(
        (s) => Math.round(s.usage.output_tokens) === topVal
      );
      const distinctRaws = new Set(
        peggedSamples.map((s) => (s.raw_text ?? "").trim()).filter((txt) => txt.length > 0)
      );
      const explainedByReasoning = peggedSamples.filter(
        (s) => typeof s.usage?.reasoning_tokens === "number" && s.usage.reasoning_tokens > 0
      ).length;
      if (distinctRaws.size >= 4 && explainedByReasoning / peggedSamples.length < 0.5) {
        hasConstantPeggedOutput = true;
        anomalies.push({
          code: "constant_pegged_output_tokens",
          severity: "warning",
          title: dict.anomalies.constant_pegged_output_tokens.title,
          detail: dict.anomalies.constant_pegged_output_tokens.detail(
            topVal,
            topCount,
            nonTruncOutSamples.length,
            distinctRaws.size
          ),
          count: topCount,
          share: peggedShare
        });
      }
    }
  }
  const modelHintId = (id) => gptReferenceId(normalizeModelToken(id)) ?? id;
  const claimHint = modelHintId(options.claimedModel ?? "");
  const isEncryptedReasoningClaim = Boolean(
    claimHint && /(?:^|\/|-)(o1|o3|o4|r1|qwq|reason|thinking)(?:$|-|\b)|-pro(?:$|-)|claude-(?:opus|sonnet|fable)-(?:4[._-][6-9]|[5-9])|gemini-(?:2[._-]5|[3-9])|gpt-[5-9]/i.test(
      claimHint
    )
  );
  if (!hasConstantPeggedOutput) {
    const eligibleRatioSamples = samples.filter(
      (s) => (s.raw_text ?? "").trim().length > 0 && (s.usage?.output_tokens ?? 0) > 0
    );
    const ratioHits = eligibleRatioSamples.filter(isHiddenTokenOverheadSample);
    const minRequired = Math.max(3, Math.ceil(eligibleRatioSamples.length * 0.08));
    if (eligibleRatioSamples.length > 0 && ratioHits.length >= minRequired) {
      const share = ratioHits.length / eligibleRatioSamples.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      const medOut = Math.round(
        median(ratioHits.map((s) => s.usage?.output_tokens ?? 0)) ?? 0
      );
      const medEst = Math.round(
        median(ratioHits.map((s) => estimateVisibleTokens(s.raw_text ?? ""))) ?? 1
      );
      anomalies.push({
        code: "hidden_token_overhead",
        severity: isEncryptedReasoningClaim && !options.includeReasoningTraces ? "info" : "warning",
        title: dict.anomalies.hidden_token_overhead.title,
        detail: dict.anomalies.hidden_token_overhead.detail(
          ratioHits.length,
          pct,
          Math.round(medEst * 2.2 + 25),
          medOut,
          medEst
        ),
        count: ratioHits.length,
        share
      });
    }
  }
  const leakedTagHits = [];
  let leakedTagSampleCount = 0;
  for (const s of samples) {
    const raw = (s.raw_text ?? "").trim();
    if (!raw) continue;
    const m = LEAKED_CONTROL_TAG_RE.exec(raw);
    if (m) {
      leakedTagSampleCount++;
      if (!leakedTagHits.includes(m[0]) && leakedTagHits.length < 3) {
        leakedTagHits.push(m[0]);
      }
    }
  }
  if (leakedTagSampleCount > 0) {
    const share = leakedTagSampleCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "leaked_control_tag",
      severity: "critical",
      title: dict.anomalies.leaked_control_tag.title,
      detail: dict.anomalies.leaked_control_tag.detail(leakedTagSampleCount, pct, leakedTagHits),
      count: leakedTagSampleCount,
      share
    });
  }
  const runHasSeparateReasoningBilling = samples.some(
    (s) => typeof s.usage?.output_tokens === "number" && typeof s.usage?.reasoning_tokens === "number" && Number.isFinite(s.usage.output_tokens) && Number.isFinite(s.usage.reasoning_tokens) && s.usage.reasoning_tokens > 0 && s.usage.output_tokens < s.usage.reasoning_tokens
  );
  let impossibleArithCount = 0;
  let impossibleArithExample = "";
  for (const s of samples) {
    if (s.parsed?.status !== "valid") continue;
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) continue;
    const reaTok = s.usage?.reasoning_tokens;
    const hasPosReasoning = typeof reaTok === "number" && Number.isFinite(reaTok) && reaTok > 0;
    if (hasPosReasoning && (runHasSeparateReasoningBilling || outTok <= reaTok)) {
      continue;
    }
    const visDiff = hasPosReasoning ? outTok - reaTok : outTok;
    const raw = (s.raw_text ?? "").trim();
    const isBareHex = s.format === "hex" && /^#[0-9a-fA-F]{6}$/.test(raw);
    const isBareRgb = s.format === "rgb_triplet" && /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(raw);
    const impossible = isBareHex && visDiff <= 1 || isBareRgb && visDiff <= 2;
    if (impossible) {
      impossibleArithCount++;
      if (!impossibleArithExample) {
        impossibleArithExample = hasPosReasoning ? `${raw}: out=${outTok}, rea=${reaTok}, vis=${visDiff}` : `${raw}: out=${outTok}`;
      }
    }
  }
  if (impossibleArithCount >= 2) {
    const share = impossibleArithCount / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "impossible_token_arithmetic",
      severity: "info",
      title: dict.anomalies.impossible_token_arithmetic.title,
      detail: dict.anomalies.impossible_token_arithmetic.detail(
        impossibleArithCount,
        pct,
        impossibleArithExample
      ),
      count: impossibleArithCount,
      share
    });
  }
  const modelHint = [
    claimHint,
    ...new Set(samples.map((s) => s.reported_model).filter((v) => Boolean(v)).map(modelHintId))
  ].join(" ");
  const isMultiAgentModel = /multi-agent/i.test(modelHint);
  const hasElevatedNativeInput = /(?:^|[\/-])pro(?:$|-)|grok-4\.[5-9]/i.test(modelHint);
  const hasModerateNativeInput = /grok-4\.[2-4]|minimax|midm/i.test(modelHint);
  const withInput = samples.filter(
    (s) => !isPingPongStub(s) && typeof s.usage?.input_tokens === "number" && Number.isFinite(s.usage.input_tokens) && s.usage.input_tokens > 0
  );
  if (!isMultiAgentModel && withInput.length >= 4) {
    const lengthCutoff = hasElevatedNativeInput ? 2400 : hasModerateNativeInput ? 400 : 300;
    const longInputs = withInput.filter((s) => (s.usage?.input_tokens ?? 0) >= lengthCutoff);
    if (longInputs.length >= Math.max(2, Math.ceil(withInput.length * 0.1))) {
      const medianInput = Math.round(median(longInputs.map((s) => s.usage.input_tokens)) ?? 0);
      const cachedVals = longInputs.map((s) => s.usage?.cached_tokens).filter((v) => typeof v === "number" && Number.isFinite(v) && v > 100);
      const medCached = cachedVals.length >= Math.max(2, Math.ceil(longInputs.length * 0.1)) ? Math.round(median(cachedVals) ?? 0) : null;
      const share = longInputs.length / withInput.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "injected_system_prompt",
        severity: "info",
        title: dict.anomalies.injected_system_prompt.title,
        detail: dict.anomalies.injected_system_prompt.detail(
          longInputs.length,
          pct,
          medianInput,
          medCached
        ),
        count: longInputs.length,
        share
      });
    }
  }
  const mixedReasons = [];
  let hasBimodalInputSplit = false;
  if (!isMultiAgentModel && withInput.length >= 4) {
    const lowBand = withInput.filter((s) => s.usage.input_tokens <= 300);
    const highBand = withInput.filter((s) => s.usage.input_tokens >= 600);
    if (lowBand.length >= 2 && highBand.length >= 2) {
      const medLow = median(lowBand.map((s) => s.usage.input_tokens));
      const medHigh = median(highBand.map((s) => s.usage.input_tokens));
      if (medLow != null && medHigh != null && medHigh / medLow >= 4 && medHigh - medLow >= 400) {
        hasBimodalInputSplit = true;
        mixedReasons.push(
          locale === "zh-CN" ? `\u8F93\u5165 Token \u53CC\u5CF0\u65AD\u5C42\uFF08\u7EA6 ${Math.round(medHigh)} \xD7 ${highBand.length} \u6B21 vs \u7EA6 ${Math.round(medLow)} \xD7 ${lowBand.length} \u6B21\uFF09` : `bimodal input_tokens (~${Math.round(medHigh)} \xD7 ${highBand.length} vs ~${Math.round(medLow)} \xD7 ${lowBand.length})`
        );
      }
    }
  }
  const idSplitDesc = detectResponseIdFormatSplit(samples);
  if (idSplitDesc) {
    mixedReasons.push(
      locale === "zh-CN" ? `response_id \u683C\u5F0F\u5206\u88C2\uFF08${idSplitDesc}\uFF09` : `split response_id shapes (${idSplitDesc})`
    );
  }
  if (mixedReasons.length > 0) {
    anomalies.push({
      code: "mixed_upstream_telemetry",
      severity: "warning",
      title: dict.anomalies.mixed_upstream_telemetry.title,
      detail: dict.anomalies.mixed_upstream_telemetry.detail(mixedReasons)
    });
  }
  if (!isMultiAgentModel && !hasBimodalInputSplit && withInput.length >= 4) {
    const tokenBuckets = /* @__PURE__ */ new Map();
    for (const s of withInput) {
      const tempKey = (s.temperature ?? 1).toFixed(1);
      const displayKey = `${s.task_id}|${s.lang}`;
      const bucketKey = `${displayKey}|T${tempKey}`;
      let bucket = tokenBuckets.get(bucketKey);
      if (!bucket) {
        bucket = { displayKey, toks: [] };
        tokenBuckets.set(bucketKey, bucket);
      }
      bucket.toks.push(s.usage.input_tokens);
    }
    const multiSampleCells = Array.from(tokenBuckets.values()).filter((b) => b.toks.length >= 2);
    const driftingCells = [];
    for (const b of multiSampleCells) {
      const minTok = Math.min(...b.toks);
      const maxTok = Math.max(...b.toks);
      const spread = maxTok - minTok;
      if (spread >= 16 && minTok > 0 && spread / minTok >= 0.18) {
        driftingCells.push({ displayKey: b.displayKey, minTok, maxTok, spread });
      }
    }
    driftingCells.sort((a, b) => b.spread - a.spread || a.displayKey.localeCompare(b.displayKey));
    const maxSpread = driftingCells[0]?.spread ?? 0;
    if (driftingCells.length >= 2 && maxSpread >= 25 || maxSpread >= 48) {
      const examples = driftingCells.slice(0, 3).map((c) => `${c.displayKey}: ${c.minTok}~${c.maxTok}`);
      anomalies.push({
        code: "input_token_variance",
        severity: maxSpread >= 80 ? "warning" : "info",
        title: dict.anomalies.input_token_variance.title,
        detail: dict.anomalies.input_token_variance.detail(
          driftingCells.length,
          multiSampleCells.length,
          examples
        ),
        count: driftingCells.length,
        share: multiSampleCells.length > 0 ? driftingCells.length / multiSampleCells.length : void 0
      });
    }
  }
  const t1Latencies = t1Samples.map((s) => s.latency_ms).filter((v) => v != null && Number.isFinite(v));
  const medLat = median(t1Latencies) ?? 0;
  if (medLat > 0) {
    const byCell = /* @__PURE__ */ new Map();
    for (const s of t1Samples) {
      const ck = `${s.task_id}|${s.lang}`;
      let bucket = byCell.get(ck);
      if (!bucket) {
        bucket = [];
        byCell.set(ck, bucket);
      }
      bucket.push(s);
    }
    const suspectCells = [];
    for (const [ck, cRows] of byCell.entries()) {
      const validRows = cRows.filter(
        (r) => r.parsed?.status === "valid" && Boolean(r.parsed.canonical_hex)
      );
      if (validRows.length < 2) continue;
      const validHexes = new Set(validRows.map((r) => r.parsed.canonical_hex));
      if (validHexes.size === 1) {
        const singleHex = validHexes.values().next().value;
        const taskId = ck.split("|")[0];
        if (CONSENSUS_ANCHOR_HEXES[taskId]?.has(singleHex)) {
          continue;
        }
        const refCell = options.refCells?.[ck];
        if (refCell && refCell.n_valid >= 2 && Object.keys(refCell.hex_counts).length === 1 && refCell.hex_counts[singleHex] === refCell.n_valid) {
          continue;
        }
        const cLats = validRows.map((r) => r.latency_ms).filter((v) => v != null && Number.isFinite(v));
        const cMed = median(cLats) ?? medLat;
        if (cMed < 0.5 * medLat && cMed < CACHE_MAX_MEDIAN_LATENCY_MS) {
          suspectCells.push(ck);
        }
      }
    }
    if (suspectCells.length > 0) {
      anomalies.push({
        code: "response_caching_suspect",
        severity: "warning",
        title: dict.anomalies.response_caching_suspect.title,
        detail: dict.anomalies.response_caching_suspect.detail(suspectCells),
        count: suspectCells.length
      });
    }
  }
  if (t0Samples.length > 0) {
    const t0ByCell = {};
    for (const r of t0Samples) {
      if (r.parsed?.status === "valid" && r.parsed.canonical_hex) {
        const ck = `${r.task_id}|${r.lang}`;
        if (!t0ByCell[ck]) t0ByCell[ck] = /* @__PURE__ */ new Set();
        t0ByCell[ck].add(r.parsed.canonical_hex);
      }
    }
    const nonDetCount = Object.values(t0ByCell).filter((s) => s.size > 1).length;
    if (nonDetCount > 0) {
      anomalies.push({
        code: "t0_non_determinism",
        severity: "info",
        title: dict.anomalies.t0_non_determinism.title,
        detail: dict.anomalies.t0_non_determinism.detail(nonDetCount),
        count: nonDetCount
      });
    }
  }
  if (options.refCells && options.queryCells) {
    const shared = Object.keys(options.refCells).filter((c) => c in options.queryCells);
    if (shared.length > 0) {
      const refEnt = shared.reduce((acc, c) => acc + shannonEntropyBits(options.refCells[c].hex_counts), 0) / shared.length;
      const qEnt = shared.reduce((acc, c) => acc + shannonEntropyBits(options.queryCells[c].hex_counts), 0) / shared.length;
      if (refEnt > 0.3 && qEnt < 0.25 * refEnt) {
        anomalies.push({
          code: "low_entropy_replay_suspect",
          severity: "critical",
          title: dict.anomalies.low_entropy_replay_suspect.title,
          detail: dict.anomalies.low_entropy_replay_suspect.detail(
            qEnt.toFixed(2),
            refEnt.toFixed(2)
          )
        });
      }
    }
  }
  if (options.claimedModel) {
    const reportedSet = Array.from(
      new Set(samples.map((s) => s.reported_model).filter((v) => Boolean(v)))
    );
    const mismatched = reportedSet.filter(
      (rep) => !isReportedModelConsistent(options.claimedModel, rep, {
        claimedRefId: options.claimedRefId,
        claimedAliases: options.claimedAliases,
        libraryModels: options.libraryModels
      })
    );
    const request = options.modelBinding?.requestModelId.trim().toLowerCase();
    if (mismatched.length > 0 && request && matchesAwqDeployment(options.modelBinding, options.claimedRefId, mismatched[0], options.libraryModels) && samples.every((s) => s.claimed_model?.trim().toLowerCase() === request && s.reported_model?.trim().toLowerCase() === request)) {
      anomalies.push({
        code: "awq_deployment_label",
        severity: "info",
        title: dict.anomalies.awq_deployment_label.title,
        detail: dict.anomalies.awq_deployment_label.detail(options.claimedRefId)
      });
    } else if (mismatched.length > 0) {
      anomalies.push({
        code: "reported_model_mismatch",
        severity: "warning",
        title: dict.anomalies.reported_model_mismatch.title,
        detail: dict.anomalies.reported_model_mismatch.detail(options.claimedModel, mismatched)
      });
    }
  }
  const msg01Ids = samples.filter((s) => !isPingPongStub(s)).map((s) => typeof s.response_id === "string" ? s.response_id.trim() : "").filter((rid) => /^msg_01/i.test(rid));
  if (msg01Ids.length >= 6) {
    const nonCanon = msg01Ids.filter((rid) => !CANONICAL_ANTHROPIC_MSG01_RE.test(rid));
    if (nonCanon.length >= 2 && nonCanon.length / msg01Ids.length >= 0.15) {
      const badCharSet = /* @__PURE__ */ new Set();
      for (const rid of nonCanon) {
        const tail = rid.slice(6);
        for (const ch of tail) {
          if ("0OIl".includes(ch)) badCharSet.add(ch);
        }
      }
      const share = nonCanon.length / msg01Ids.length;
      const pct = `${(share * 100).toFixed(1)}%`;
      anomalies.push({
        code: "non_canonical_anthropic_id",
        severity: "warning",
        title: dict.anomalies.non_canonical_anthropic_id.title,
        detail: dict.anomalies.non_canonical_anthropic_id.detail(
          nonCanon.length,
          msg01Ids.length,
          pct,
          Array.from(badCharSet).sort()
        ),
        count: nonCanon.length,
        share
      });
    }
  }
  const forgedUuidSigs = samples.filter(
    (s) => s.anthropic_telemetry?.thinking_signature_kind === "fake_uuid"
  );
  if (forgedUuidSigs.length > 0) {
    const share = forgedUuidSigs.length / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "forged_thinking_signature",
      severity: "critical",
      title: dict.anomalies.forged_thinking_signature.title,
      detail: dict.anomalies.forged_thinking_signature.detail(forgedUuidSigs.length, pct),
      count: forgedUuidSigs.length,
      share
    });
  }
  const oversizedZeroThink = samples.filter(
    (s) => s.anthropic_telemetry?.has_thinking_block === true && s.anthropic_telemetry.thinking_signature_len >= 1600 && (s.usage?.reasoning_tokens ?? 0) === 0
  );
  if (oversizedZeroThink.length >= Math.max(3, Math.ceil(samples.length * 0.1))) {
    const medBytes = median(oversizedZeroThink.map((s) => Math.round(s.anthropic_telemetry.thinking_signature_len * 3 / 4))) ?? 0;
    const share = oversizedZeroThink.length / samples.length;
    const pct = `${(share * 100).toFixed(1)}%`;
    anomalies.push({
      code: "thinking_signature_size_anomaly",
      severity: "warning",
      title: dict.anomalies.thinking_signature_size_anomaly.title,
      detail: dict.anomalies.thinking_signature_size_anomaly.detail(
        oversizedZeroThink.length,
        pct,
        (medBytes / 1024).toFixed(1)
      ),
      count: oversizedZeroThink.length,
      share
    });
  }
  const coreEnergy = options.aggMetrics?.u_reg_clipped != null ? options.aggMetrics.u_reg_clipped : options.aggMetrics?.energy_reg;
  if (options.aggMetrics && coreEnergy != null && options.tauMid != null && coreEnergy <= options.tauMid && options.aggMetrics.hex_jsd >= 0.55) {
    anomalies.push({
      code: "cross_gateway_surface_drift",
      severity: "info",
      title: dict.anomalies.cross_gateway_surface_drift.title,
      detail: dict.anomalies.cross_gateway_surface_drift.detail(
        options.aggMetrics.hex_jsd.toFixed(3),
        coreEnergy.toFixed(4)
      )
    });
  }
  return anomalies;
}

// src/core/prompts.ts
var cachedPrompts = null;
var cachedPromptsDir = null;
async function loadPrompts() {
  const dir = resolveSkillDataDir();
  if (cachedPrompts && cachedPromptsDir === dir) return cachedPrompts;
  cachedPrompts = await readSkillDataJson("prompts.json");
  cachedPromptsDir = dir;
  return cachedPrompts;
}
var VALID_PROBE_PRESETS = [
  "recommended",
  "recommended_stage2",
  "quick",
  "stage2",
  "stage2_confirm",
  "standard",
  "deep",
  "stealth",
  "stealth_stage2",
  "standard_stage2",
  "deep_stage2"
];
function isValidProbePreset(value) {
  return typeof value === "string" && VALID_PROBE_PRESETS.includes(value);
}
function getPresetScheduleSpec(preset) {
  switch (preset) {
    case "recommended":
      return {
        preset,
        suite: "mixed",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 72,
        parts: [
          {
            suite: "implicit_css",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 1
          },
          {
            suite: "standard",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 1
          }
        ]
      };
    case "recommended_stage2":
      return {
        preset,
        suite: "mixed",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 3,
        expectedCalls: 72,
        parts: [
          {
            suite: "implicit_css",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 3
          },
          {
            suite: "standard",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 3
          }
        ]
      };
    case "quick":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 30
      };
    case "stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 30
      };
    case "stage2_confirm":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 6,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 60
      };
    case "standard":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 60
      };
    case "deep":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh", "ru", "ar"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 120
      };
    case "stealth":
      return {
        preset,
        suite: "implicit_css",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 32
      };
    case "stealth_stage2":
      return {
        preset,
        suite: "implicit_css",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 3,
        expectedCalls: 32
      };
    case "standard_stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 60
      };
    case "deep_stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh", "ru", "ar"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 120
      };
    default:
      throw new Error(
        `Invalid probe preset "${String(preset)}". Expected one of: ${VALID_PROBE_PRESETS.join(", ")}.`
      );
  }
}
function resolveStage2Preset(stage1Preset, previousSamples, mode = "independent") {
  if (previousSamples && previousSamples.length > 0) {
    const hasStealth = previousSamples.some((s) => String(s.task_id || "").startsWith("imp_"));
    const hasStandard = previousSamples.some((s) => !String(s.task_id || "").startsWith("imp_"));
    if (hasStealth && hasStandard) return "recommended_stage2";
    if (hasStealth) return "stealth_stage2";
    const langs = new Set(previousSamples.map((s) => String(s.lang || "").toLowerCase()));
    if (langs.has("ru") || langs.has("ar")) return "deep_stage2";
    if (langs.has("zh")) return "standard_stage2";
    return mode === "independent" ? "stage2_confirm" : "stage2";
  }
  switch (stage1Preset) {
    case "recommended":
    case "recommended_stage2":
      return "recommended_stage2";
    case "stealth":
    case "stealth_stage2":
      return "stealth_stage2";
    case "deep":
    case "deep_stage2":
      return "deep_stage2";
    case "standard":
    case "standard_stage2":
      return "standard_stage2";
    default:
      return mode === "independent" ? "stage2_confirm" : "stage2";
  }
}
function seededShuffle(items, seed) {
  const arr = [...items];
  let s = seed >>> 0;
  const rand = () => {
    s = s + 1831565813 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}
function buildProbeJobs(battery, options = {}) {
  const preset = options.preset ?? "quick";
  const spec = getPresetScheduleSpec(preset);
  const parts = spec.parts ?? [
    {
      suite: spec.suite === "implicit_css" ? "implicit_css" : "standard",
      languages: spec.languages,
      tasks: spec.tasks,
      repsT1: spec.repsT1,
      repsT0: spec.repsT0,
      repStart: spec.repStart
    }
  ];
  const targetId = options.targetId ?? "probe";
  const jobs = [];
  for (const part of parts) {
    const suite = part.suite === "implicit_css" ? battery.implicit_css : battery.standard;
    const taskIds = options.tasks && options.tasks.length > 0 ? options.tasks.filter((t) => t in suite.tasks) : part.tasks && part.tasks.length > 0 ? part.tasks.filter((t) => t in suite.tasks) : Object.keys(suite.tasks);
    const languages = options.languages && options.languages.length > 0 ? options.languages.filter((l) => suite.languages.includes(l)) : part.languages;
    const repsT1 = options.repsT1 ?? part.repsT1;
    const repsT0 = options.repsT0 ?? part.repsT0;
    const repStart = options.repStart ?? part.repStart;
    for (const taskId of taskIds) {
      const task = suite.tasks[taskId];
      for (const lang of languages) {
        const systemPrompt = suite.systemPrompts[task.format]?.[lang] ?? suite.systemPrompts.hex[lang];
        const userPrompt = task.prompts[lang];
        if (!systemPrompt || !userPrompt) continue;
        const tempConfigs = [
          [1, repsT1, repStart],
          [0, repsT0, 1]
        ];
        for (const [temp, count, startIdx] of tempConfigs) {
          for (let offset = 0; offset < count; offset++) {
            const rep = startIdx + offset;
            jobs.push({
              trialKey: Math.abs(temp - 1) < 1e-4 ? `${targetId}|${taskId}|${lang}|r${rep}` : `${targetId}|${taskId}|${lang}|T${temp.toFixed(1)}|r${rep}`,
              taskId,
              format: task.format,
              condition: task.condition,
              lang,
              temperature: temp,
              rep,
              parity: rep % 2 === 1 ? "odd" : "even",
              systemPrompt,
              userPrompt
            });
          }
        }
      }
    }
  }
  return seededShuffle(jobs, options.seed ?? 20260711);
}

// src/core/library.ts
var cachedLibrary = null;
var cachedLibraryDir = null;
var cachedThresholds = null;
var cachedThresholdsDir = null;
async function loadReferenceLibrary() {
  const dir = resolveSkillDataDir();
  if (cachedLibrary && cachedLibraryDir === dir) return cachedLibrary;
  cachedLibrary = mergeGptTiers(await readSkillDataJson("reference-library.json"));
  cachedLibraryDir = dir;
  return cachedLibrary;
}
async function loadThresholds() {
  const dir = resolveSkillDataDir();
  if (cachedThresholds && cachedThresholdsDir === dir) return cachedThresholds;
  cachedThresholds = await readSkillDataJson("thresholds.json");
  cachedThresholdsDir = dir;
  return cachedThresholds;
}
function resolveReferenceModel(library, query) {
  return matchReferenceModel(library.models, query)?.model ?? null;
}
function addCounts(a = {}, b = {}) {
  const totals = new Map(Object.entries(a));
  for (const [key, n] of Object.entries(b)) totals.set(key, (totals.get(key) ?? 0) + n);
  return Object.fromEntries(totals);
}
function mergeCellMaps(a, b) {
  if (!a || !b) return a ?? b;
  const cells = new Map(Object.entries(a));
  for (const [key, y] of Object.entries(b)) {
    const x = cells.get(key);
    cells.set(key, !x ? y : {
      rgb: [...x.rgb, ...y.rgb],
      syntaxCounts: addCounts(x.syntaxCounts, y.syntaxCounts),
      ...x.thinkWordCounts || y.thinkWordCounts ? { thinkWordCounts: addCounts(x.thinkWordCounts, y.thinkWordCounts) } : {},
      ...x.reasonLenBins || y.reasonLenBins ? { reasonLenBins: addCounts(x.reasonLenBins, y.reasonLenBins) } : {},
      nTotal: (x.nTotal ?? x.rgb.length) + (y.nTotal ?? y.rgb.length),
      nValid: (x.nValid ?? x.rgb.length) + (y.nValid ?? y.rgb.length)
    });
  }
  return Object.fromEntries(cells);
}
function computeTopSwatches(cells) {
  const counts = {};
  for (const c of Object.values(cells)) {
    for (const triple of c.rgb) {
      const hx = rgbToHex(triple);
      counts[hx] = (counts[hx] ?? 0) + 1;
    }
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([hx]) => hx);
}
function mergeGptTiers(library) {
  const tierId = (m) => !m.agentEnrollment && (m.vendor === "openai" || m.vendor === "custom") ? gptReferenceId(m.id) : null;
  const hasTier = library.models.some((m) => {
    if (!/-(?:pro|base)\b/i.test(m.id)) return false;
    const id = tierId(m);
    return id !== null && id !== m.id.toLowerCase();
  });
  if (!hasTier) return library;
  const groups = /* @__PURE__ */ new Map();
  for (const m of library.models) {
    const id = tierId(m);
    const key = id ? "openai/" + id.replace(/^openai\//, "") : "other:" + m.id;
    const group = groups.get(key) ?? [];
    group.push(m);
    groups.set(key, group);
  }
  const models = Array.from(groups, ([key, group]) => {
    const base = group.find((m) => m.id.toLowerCase() === key) ?? group.find((m) => m.id.toLowerCase() === gptReferenceId(m.id)) ?? group[0];
    const id = tierId(base);
    if (!id || group.length === 1 && id === base.id.toLowerCase()) return base;
    const short = id.replace(/^openai\//, "");
    const display = short.replace(/^gpt-/, "GPT-").replace(/-([a-z])/g, (_, c) => " " + c.toUpperCase());
    const model = {
      ...base,
      id,
      displayName: display + " (Base / Pro)",
      aliases: [.../* @__PURE__ */ new Set([
        short,
        key,
        short + "-base",
        key + "-base",
        display + " Pro",
        display + " Base",
        ...group.flatMap((m) => [m.id, ...m.aliases ?? []]),
        short + "-pro",
        key + "-pro"
      ])],
      sources: [...new Set(group.flatMap((m) => m.sources ?? []))],
      ...group.some((m) => m.isCustom) ? { isCustom: true } : {}
    };
    for (const m of group) {
      if (m === base) continue;
      for (const suite of ["cells", "implicitCells", "cotCells", "cotImplicitCells"]) {
        if (m[suite]) model[suite] = mergeCellMaps(model[suite], m[suite]);
      }
    }
    const primary = Object.keys(model.cells).length ? model.cells : model.implicitCells ?? {};
    model.cellCount = Object.keys(primary).length;
    model.signatureSwatches = computeTopSwatches(primary);
    return model;
  });
  return { ...library, modelCount: models.length, models };
}
function samplesToReferenceModel(samples, meta) {
  const cellsByKey = /* @__PURE__ */ new Map();
  const implicitByKey = /* @__PURE__ */ new Map();
  const safeSet = (obj, key, value) => {
    if (key === "__proto__") {
      Object.defineProperty(obj, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true
      });
    } else {
      obj[key] = value;
    }
  };
  const safeInc = (obj, key) => {
    const prev = Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : 0;
    safeSet(obj, key, prev + 1);
  };
  for (const s of samples) {
    if (Math.abs((s.temperature ?? 1) - 1) > 1e-4) continue;
    const ck = `${s.task_id}|${s.lang}`;
    const targetMap = s.condition === "implicit_ui" || s.task_id.startsWith("imp_") ? implicitByKey : cellsByKey;
    let bucket = targetMap.get(ck);
    if (!bucket) {
      bucket = [];
      targetMap.set(ck, bucket);
    }
    bucket.push(s);
  }
  const buildCellMap = (grouped) => {
    const out = {};
    for (const ck of Array.from(grouped.keys()).sort()) {
      const rows = grouped.get(ck);
      const rgb = [];
      const syntaxCounts = {};
      const thinkWordCounts = {};
      const reasonLenBins = {};
      for (const r of rows) {
        const p = isValidParsedColorResponse(r.parsed) ? r.parsed : parseColorResponse(r.raw_text || "", r.format || "hex", r.explicit_reasoning || "");
        if (p.status !== "valid" || !p.rgb) continue;
        rgb.push([p.rgb[0], p.rgb[1], p.rgb[2]]);
        const syn = p.syntax;
        if (syn && "letter_case" in syn) {
          const sk = `case:${syn.letter_case}|hash:${syn.has_hash !== false ? "True" : "False"}`;
          safeInc(syntaxCounts, sk);
        } else if (syn && "space_after_comma" in syn) {
          const sk = `space:${syn.space_after_comma ? "True" : "False"}`;
          safeInc(syntaxCounts, sk);
        }
        if (p.first_think_word) {
          safeInc(thinkWordCounts, p.first_think_word);
        }
        const rTok = r.usage?.reasoning_tokens;
        const rLen = rTok != null && rTok > 0 ? rTok : p.reasoning_char_len || 0;
        const rBin = rLen === 0 ? "0" : `2^${Math.floor(Math.log2(Math.max(1, rLen)))}`;
        safeInc(reasonLenBins, rBin);
      }
      if (rgb.length > 0) {
        const cell = {
          rgb,
          syntaxCounts,
          nTotal: rows.length,
          nValid: rgb.length
        };
        if (Object.keys(thinkWordCounts).length > 0) cell.thinkWordCounts = thinkWordCounts;
        if (Object.keys(reasonLenBins).length > 0) cell.reasonLenBins = reasonLenBins;
        safeSet(out, ck, cell);
      }
    }
    return out;
  };
  const cells = buildCellMap(cellsByKey);
  const implicitCells = buildCellMap(implicitByKey);
  const primaryCellsForMeta = Object.keys(cells).length > 0 ? cells : implicitCells;
  const validatedAgentMeta = meta.agentEnrollment ? validateAgentEnrollmentMeta(meta.agentEnrollment) : void 0;
  const vendorBase = validatedAgentMeta?.baseModelId ?? meta.id;
  const vendor = meta.vendor ?? (vendorBase.includes("/") ? vendorBase.split("/")[0] : "custom");
  const model = {
    id: meta.id,
    displayName: meta.displayName ?? meta.id,
    aliases: Array.from(/* @__PURE__ */ new Set([meta.id, ...meta.aliases ?? []])),
    vendor,
    family: meta.family ?? vendor,
    sublineage: meta.sublineage ?? meta.id,
    isSingleton: false,
    sources: validatedAgentMeta ? ["subagent_enrollment"] : ["custom"],
    signatureSwatches: computeTopSwatches(primaryCellsForMeta),
    cellCount: Object.keys(primaryCellsForMeta).length,
    cells,
    ...validatedAgentMeta ? { agentEnrollment: validatedAgentMeta } : {},
    isCustom: meta.isCustom ?? true
  };
  if (Object.keys(implicitCells).length > 0) {
    model.implicitCells = implicitCells;
  }
  return model;
}
function mergeCustomBaselines(baseLibrary, customModels) {
  if (customModels.length === 0) return mergeGptTiers(baseLibrary);
  const byId = /* @__PURE__ */ new Map();
  for (const m of baseLibrary.models) {
    byId.set(m.id.toLowerCase(), m);
  }
  for (const cm of customModels) {
    const key = cm.id.toLowerCase();
    const prev = byId.get(key);
    let nextModel = { ...cm, isCustom: true };
    if (prev) {
      const nextHasStd = Object.keys(nextModel.cells).length > 0;
      const prevHasStd = Object.keys(prev.cells).length > 0;
      const nextHasImp = Boolean(
        nextModel.implicitCells && Object.keys(nextModel.implicitCells).length > 0
      );
      const prevHasImp = Boolean(
        prev.implicitCells && Object.keys(prev.implicitCells).length > 0
      );
      if (!nextHasStd && prevHasStd) {
        nextModel = {
          ...nextModel,
          cells: prev.cells,
          cellCount: Object.keys(prev.cells).length,
          signatureSwatches: prev.signatureSwatches.length > 0 ? prev.signatureSwatches : nextModel.signatureSwatches
        };
      }
      if (!nextHasImp && prevHasImp) {
        nextModel = {
          ...nextModel,
          implicitCells: prev.implicitCells
        };
      }
      if (!nextModel.cotCells && prev.cotCells) {
        nextModel = { ...nextModel, cotCells: prev.cotCells };
      }
      if (!nextModel.cotImplicitCells && prev.cotImplicitCells) {
        nextModel = { ...nextModel, cotImplicitCells: prev.cotImplicitCells };
      }
      if (!nextModel.agentEnrollment && prev.agentEnrollment) {
        nextModel = { ...nextModel, agentEnrollment: prev.agentEnrollment };
      }
      const mergedAliases = Array.from(
        /* @__PURE__ */ new Set([...prev.aliases ?? [], ...nextModel.aliases ?? []])
      );
      nextModel = {
        ...nextModel,
        aliases: mergedAliases,
        family: nextModel.family && nextModel.family !== "custom" && nextModel.family !== nextModel.vendor ? nextModel.family : prev.family || nextModel.family,
        isSingleton: prev.isSingleton
      };
    }
    byId.set(key, nextModel);
  }
  const merged = Array.from(byId.values());
  return mergeGptTiers({ ...baseLibrary, modelCount: merged.length, models: merged });
}

// src/core/customHeaders.ts
var MAX_CUSTOM_HEADERS = 24;
var MAX_CUSTOM_HEADER_NAME_LEN = 128;
var MAX_CUSTOM_HEADER_VALUE_LEN = 4096;
var HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
var FORBIDDEN_CUSTOM_HEADERS = /* @__PURE__ */ new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "expect",
  "cookie",
  "cookie2",
  "set-cookie",
  "origin",
  "referer",
  "forwarded",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "true-client-ip",
  "x-client-ip",
  "proxy-authorization",
  "proxy-authenticate",
  "proxy-connection",
  "__proto__",
  "constructor",
  "prototype"
]);
function isForbiddenCustomHeaderName(rawName) {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return true;
  if (FORBIDDEN_CUSTOM_HEADERS.has(lower)) return true;
  if (lower.startsWith("sec-") || lower.startsWith("proxy-")) return true;
  if (lower.startsWith("cf-") && lower !== "cf-aig-authorization") return true;
  return false;
}
function isValidCustomHeaderName(rawName) {
  const clean = rawName.trim();
  return clean.length > 0 && clean.length <= MAX_CUSTOM_HEADER_NAME_LEN && HEADER_NAME_RE.test(clean);
}
function isSensitiveHeaderName(rawName) {
  const lower = rawName.trim().toLowerCase();
  return lower === "authorization" || lower === "x-api-key" || lower === "api-key" || lower === "ocp-apim-subscription-key" || lower === "x-goog-api-key" || lower === "cf-aig-authorization" || /(?:auth|token|secret|key|credential|password|bearer)/i.test(lower);
}
function setHeaderCaseInsensitive(headers, name, value) {
  const lower = name.toLowerCase();
  for (const existingKey of Object.keys(headers)) {
    if (existingKey.toLowerCase() === lower && existingKey !== name) {
      delete headers[existingKey];
    }
  }
  headers[name] = value;
}
function sanitizeExtraHeaders(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const out = {};
  let count = 0;
  for (const [hk, hv] of Object.entries(raw)) {
    if (count >= MAX_CUSTOM_HEADERS) break;
    if (typeof hv !== "string") continue;
    const cleanName = hk.trim();
    const cleanVal = hv.trim();
    if (!cleanName || !cleanVal) continue;
    if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
    if (/[\r\n\0]/.test(cleanVal) || cleanVal.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
    setHeaderCaseInsensitive(out, cleanName, cleanVal);
    count += 1;
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function collectHeaderSecrets(headers) {
  if (!headers || typeof headers !== "object") return [];
  const out = [];
  for (const [hk, hv] of Object.entries(headers)) {
    if (typeof hv !== "string") continue;
    const trimmed = hv.trim();
    if (trimmed.length < 6) continue;
    if (isSensitiveHeaderName(hk) || trimmed.length >= 8) {
      out.push(trimmed);
      const bearerMatch = /^Bearer\s+(.+)$/i.exec(trimmed);
      if (bearerMatch?.[1] && bearerMatch[1].trim().length >= 6) {
        out.push(bearerMatch[1].trim());
      }
    }
  }
  return out;
}

// src/core/collector.ts
function isClaudeFamilyModel(model) {
  return /(?:^|[^a-z])claude(?:[^a-z]|$)/i.test(model.trim());
}
function shouldAutoFallbackAnthropicToChat(protocol, baseUrl = "", model = "") {
  const raw = (protocol ?? "auto").trim().toLowerCase().replace(/_/g, "-");
  if (raw !== "auto" && raw !== "") return false;
  const urlLower = baseUrl.trim().toLowerCase().replace(/\/+$/, "");
  const modelLower = model.trim().toLowerCase();
  if (!urlLower || !isClaudeFamilyModel(modelLower)) return false;
  if (urlLower.includes("/ai/run") || modelLower.startsWith("@cf/") || urlLower.includes("/responses") || urlLower.includes("/chat/completions") || urlLower.includes("/ai/v1") || urlLower.includes("api.anthropic.com") || urlLower.endsWith("/messages") || /\/openai$/i.test(urlLower) || urlLower.includes("/compatible-mode")) {
    return false;
  }
  return true;
}
function normalizeProtocol(protocol, baseUrl = "", model = "") {
  const raw = (protocol ?? "auto").trim().toLowerCase().replace(/_/g, "-");
  if (raw === "auto" || raw === "") {
    const urlLower = baseUrl.trim().toLowerCase().replace(/\/+$/, "");
    const modelLower = model.trim().toLowerCase();
    if (urlLower.includes("/ai/run") || modelLower.startsWith("@cf/")) {
      return "cloudflare";
    }
    if (urlLower.includes("/responses")) {
      return "openai-responses";
    }
    if (urlLower.includes("/chat/completions")) {
      return "openai-chat";
    }
    if (urlLower.includes("/ai/v1")) {
      return "cloudflare-gateway";
    }
    if (urlLower.includes("api.anthropic.com") || urlLower.endsWith("/messages") || baseUrl.trim() === "" && isClaudeFamilyModel(modelLower)) {
      return "anthropic-messages";
    }
    if (/\/openai$/i.test(urlLower) || urlLower.includes("/compatible-mode")) {
      return "openai-chat";
    }
    if (isClaudeFamilyModel(modelLower)) {
      return "anthropic-messages";
    }
    return "openai-chat";
  }
  if (raw === "openai-chat" || raw === "openai" || raw === "cc" || raw === "chat-completions" || raw === "openai-cc" || raw === "chat") {
    return "openai-chat";
  }
  if (raw === "openai-responses" || raw === "responses" || raw === "openai-resp" || raw === "resp") {
    return "openai-responses";
  }
  if (raw === "anthropic" || raw === "anthropic-messages" || raw === "messages" || raw === "claude-code" || raw === "cc-anthropic" || raw === "claude-code-messages") {
    return "anthropic-messages";
  }
  if (raw === "cloudflare" || raw === "cf" || raw === "workers-ai" || raw === "cloudflare-workers-ai" || raw === "cloudflare-rest") {
    return "cloudflare";
  }
  if (raw === "cloudflare-gateway" || raw === "cf-gateway" || raw === "cf-ai-v1" || raw === "ai-gateway") {
    return "cloudflare-gateway";
  }
  throw new Error(`Unsupported protocol: ${protocol}`);
}
var MAX_UPSTREAM_RESPONSE_BYTES = 2 * 1024 * 1024;
var BLOCKED_METADATA_HOSTS = /* @__PURE__ */ new Set([
  "169.254.169.254",
  "169.254.170.2",
  "169.254.169.253",
  "100.100.100.200",
  "fd00:ec2::254",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data"
]);
var FORBIDDEN_BODY_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var NON_SECRET_PLACEHOLDERS = /* @__PURE__ */ new Set([
  "ollama",
  "local",
  "lmstudio",
  "lm-studio",
  "vllm",
  "none",
  "null",
  "empty",
  "dummy",
  "test",
  "anonymous"
]);
function parseIpv6GroupsSafe(rawHost) {
  const clean = rawHost.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!clean || !clean.includes(":")) return null;
  let work = clean;
  const lastColon = work.lastIndexOf(":");
  const tail = work.slice(lastColon + 1);
  if (tail.includes(".")) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (!m) return null;
    const oct = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (!oct.every((n) => n >= 0 && n <= 255)) return null;
    const hi = (oct[0] << 8 | oct[1]).toString(16);
    const lo = (oct[2] << 8 | oct[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = work.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (left.some((s) => !/^[0-9a-f]{1,4}$/.test(s))) return null;
  if (right.some((s) => !/^[0-9a-f]{1,4}$/.test(s))) return null;
  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [];
  for (const s of left) groups.push(parseInt(s, 16));
  if (halves.length === 2) {
    for (let i = 0; i < missing; i++) groups.push(0);
  }
  for (const s of right) groups.push(parseInt(s, 16));
  return groups.length === 8 ? groups : null;
}
function extractIpv4OctetsFromHost(cleanHost) {
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(cleanHost);
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4])
    ];
    if (octets.every((o) => o >= 0 && o <= 255)) return octets;
    return null;
  }
  if (!cleanHost.includes(":")) return null;
  const groups = parseIpv6GroupsSafe(cleanHost);
  if (!groups) return null;
  const isIpv4Mapped = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 65535;
  const isSiit = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 65535 && groups[5] === 0;
  const isIpv4Compat = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0 && (groups[6] !== 0 || groups[7] > 1);
  if (isIpv4Mapped || isSiit || isIpv4Compat) {
    return [
      groups[6] >> 8 & 255,
      groups[6] & 255,
      groups[7] >> 8 & 255,
      groups[7] & 255
    ];
  }
  return null;
}
function assertSafeEndpointUrl(rawUrl, options = {}) {
  const allowLoopback = options.allowLoopback ?? true;
  const allowPrivate = options.allowPrivateNetwork ?? true;
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Endpoint URL cannot be empty");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid endpoint URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported endpoint URL scheme "${parsed.protocol}". Only http: and https: are allowed.`
    );
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host) {
    throw new Error("Endpoint URL is missing a hostname");
  }
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    throw new Error(`Blocked unsafe or cloud-metadata endpoint host "${host}"`);
  }
  if (host.startsWith("fd00:ec2:") || /^(?:0*64:0*ff9b:(?:0*1:|0*:|:))/i.test(host)) {
    throw new Error(`Blocked unsafe IPv6 endpoint host "${host}"`);
  }
  const octets = extractIpv4OctetsFromHost(host);
  if (octets) {
    const [a, b, c, d] = octets;
    if (a === 169 && b === 254 || a === 100 && b === 100 && c === 100 && d === 200) {
      throw new Error(`Blocked unsafe or link-local endpoint address "${host}"`);
    }
    if (!allowLoopback && (a === 127 || a === 0)) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (!allowPrivate && (a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127)) {
      throw new Error("Private network endpoint URLs are not permitted in this mode");
    }
  } else if (host.includes(":")) {
    const groups = parseIpv6GroupsSafe(host);
    if (!groups) {
      throw new Error(`Blocked invalid IPv6 endpoint host "${host}"`);
    }
    const isIpv6Unspecified = groups.every((g) => g === 0);
    const isIpv6Loopback = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0 && groups[6] === 0 && groups[7] === 1;
    const isIpv6LinkLocal = (groups[0] & 65472) === 65152;
    const isIpv6SiteLocal = (groups[0] & 65472) === 65216;
    const isIpv6UniqueLocal = (groups[0] & 65024) === 64512;
    const isIpv6Nat64 = groups[0] === 100 && groups[1] === 65435;
    const isIpv6Multicast = (groups[0] & 65280) === 65280;
    const isIpv6GlobalUnicast = (groups[0] & 57344) === 8192;
    const isIpv6SpecialGlobal = groups[0] === 8193 && groups[1] === 0 || groups[0] === 8193 && groups[1] === 2 && groups[2] === 0 || groups[0] === 8193 && (groups[1] & 65520) === 16 || groups[0] === 8193 && (groups[1] & 65520) === 32 || groups[0] === 8193 && groups[1] === 3512 || groups[0] === 8194;
    if (isIpv6LinkLocal || isIpv6Nat64 || isIpv6Multicast) {
      throw new Error(`Blocked unsafe IPv6 endpoint address "${host}"`);
    }
    if (!allowLoopback && (isIpv6Loopback || isIpv6Unspecified)) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (!allowPrivate && (isIpv6UniqueLocal || isIpv6SiteLocal || !isIpv6Loopback && !isIpv6Unspecified && (!isIpv6GlobalUnicast || isIpv6SpecialGlobal))) {
      throw new Error("Private or reserved IPv6 endpoint URLs are not permitted in this mode");
    }
  } else {
    const isLocalhostName = host === "localhost" || host.endsWith(".localhost");
    if (!allowLoopback && isLocalhostName) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (!allowPrivate && (host.endsWith(".local") || host.endsWith(".internal"))) {
      throw new Error("Private network endpoint URLs are not permitted in this mode");
    }
  }
  return parsed;
}
function sanitizeCloudflareAccountId(accountId) {
  const trimmed = accountId.trim();
  if (!trimmed) {
    throw new Error("Cloudflare protocol requires accountId");
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
    throw new Error("Invalid Cloudflare accountId format");
  }
  return trimmed;
}
function sanitizeCloudflareModelPath(model) {
  const trimmed = model.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    throw new Error("Cloudflare protocol requires a non-empty model identifier");
  }
  if (/[\x00-\x1f\x7f?#\\]/.test(trimmed)) {
    throw new Error("Invalid characters in Cloudflare model identifier");
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || !/^[A-Za-z0-9._:@+-]+$/.test(seg)) {
      throw new Error("Invalid segment in Cloudflare model identifier");
    }
  }
  return segments.join("/");
}
function appendEndpointPath(baseUrl, terminalPath, hasVersionOrCompatPrefix) {
  const parsed = assertSafeEndpointUrl(baseUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.endsWith(terminalPath)) {
    parsed.pathname = cleanPath;
    return parsed.toString();
  }
  parsed.pathname = hasVersionOrCompatPrefix(cleanPath) ? `${cleanPath}${terminalPath}` : `${cleanPath}/v1${terminalPath}`;
  return parsed.toString();
}
function buildEndpointUrl(baseUrl, protocol, model = "", accountId = "") {
  const base = (baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  if (protocol === "cloudflare") {
    if (baseUrl.trim()) {
      const parsed = assertSafeEndpointUrl(base);
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      if (cleanPath.includes("/ai/run/")) {
        parsed.pathname = cleanPath;
        return parsed.toString();
      }
      const safeModel2 = sanitizeCloudflareModelPath(model);
      if (cleanPath.endsWith("/ai/run")) {
        parsed.pathname = `${cleanPath}/${safeModel2}`;
        return parsed.toString();
      }
      if (cleanPath.includes("/accounts/")) {
        parsed.pathname = `${cleanPath}/ai/run/${safeModel2}`;
        return parsed.toString();
      }
    }
    const safeAcct = sanitizeCloudflareAccountId(accountId);
    const safeModel = sanitizeCloudflareModelPath(model);
    return `https://api.cloudflare.com/client/v4/accounts/${safeAcct}/ai/run/${safeModel}`;
  }
  if (protocol === "cloudflare-gateway") {
    if (baseUrl.trim()) {
      const parsed = assertSafeEndpointUrl(base);
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      if (cleanPath.endsWith("/messages") || cleanPath.endsWith("/chat/completions") || cleanPath.endsWith("/responses")) {
        parsed.pathname = cleanPath;
        return parsed.toString();
      }
      if (cleanPath.includes("/ai/v1")) {
        parsed.pathname = `${cleanPath}/messages`;
        return parsed.toString();
      }
      if (cleanPath.includes("/accounts/")) {
        parsed.pathname = `${cleanPath}/ai/v1/messages`;
        return parsed.toString();
      }
    }
    const safeAcct = sanitizeCloudflareAccountId(accountId);
    return `https://api.cloudflare.com/client/v4/accounts/${safeAcct}/ai/v1/messages`;
  }
  const hasOpenAiPrefix = (p) => /\/v\d+(?:alpha|beta)?$/i.test(p) || /\/openai$/i.test(p) || /\/compatible-mode$/i.test(p) || /\/deployments\/[^/]+$/i.test(p);
  if (protocol === "openai-chat") {
    return appendEndpointPath(base, "/chat/completions", hasOpenAiPrefix);
  }
  if (protocol === "openai-responses") {
    return appendEndpointPath(base, "/responses", hasOpenAiPrefix);
  }
  return appendEndpointPath(base, "/messages", (p) => /\/v\d+(?:alpha|beta)?$/i.test(p));
}
var UUID_SIGNATURE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function classifyThinkingSignature(sig) {
  if (!sig) return "none";
  const clean = sig.trim();
  if (!clean) return "none";
  if (clean.startsWith("CAQS") || clean.startsWith("EqoBC") || clean.startsWith("ErUBC")) {
    return "anthropic_proto";
  }
  if (UUID_SIGNATURE_RE.test(clean)) {
    return "fake_uuid";
  }
  if (/^[A-Za-z0-9+/=_-]{64,}$/.test(clean)) {
    return "b64_other";
  }
  return "other";
}
function isAnthropicAdaptiveOnlyModel(model) {
  const bare = model.trim().toLowerCase().replace(/^anthropic\//, "");
  return /^claude-(?:opus-4[.-][789]|fable-5|opus-5|sonnet-5|haiku-5|mythos)/.test(bare);
}
function flipOneBitInSignature(sig) {
  const clean = sig.trim();
  if (!clean) return clean;
  if (UUID_SIGNATURE_RE.test(clean)) {
    const pos = clean.length - 1;
    const replacement2 = clean[pos].toLowerCase() === "a" ? "b" : "a";
    return clean.slice(0, pos) + replacement2;
  }
  try {
    let bytes;
    if (typeof Buffer !== "undefined") {
      bytes = new Uint8Array(Buffer.from(clean, "base64"));
    } else {
      const bin = atob(clean);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    if (bytes.length >= 24) {
      const idx2 = Math.max(20, bytes.length - 20);
      bytes[idx2] ^= 1;
      if (typeof Buffer !== "undefined") {
        return Buffer.from(bytes).toString("base64");
      }
      let out = "";
      for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return btoa(out);
    }
  } catch {
  }
  const idx = Math.max(0, clean.length - 6);
  const replacement = clean[idx] === "A" ? "B" : "A";
  return clean.slice(0, idx) + replacement + clean.slice(idx + 1);
}
function extractCompletion(data, fallbackModel, fallbackProvider) {
  const root = data && typeof data === "object" ? data : {};
  const resObj = root.result && typeof root.result === "object" ? root.result : root;
  let rawText = "";
  let explicitReasoning = "";
  let finishReason = resObj.stop_reason ?? resObj.finish_reason ?? null;
  let hasThinkingBlock = false;
  let thinkingSig = null;
  let isAnthropicContentShape = false;
  const choices = Array.isArray(resObj.choices) ? resObj.choices : [];
  if (choices.length > 0) {
    const first = choices[0] ?? {};
    const msg = first.message ?? {};
    if (typeof msg.content === "string") {
      rawText = msg.content;
    } else if (Array.isArray(msg.content)) {
      const textParts = [];
      for (const blk of msg.content) {
        if (typeof blk === "string") {
          textParts.push(blk);
        } else if (blk && typeof blk === "object") {
          const b = blk;
          if ((b.type === "text" || b.type === "output_text" || !b.type) && typeof b.text === "string") {
            textParts.push(b.text);
          }
        }
      }
      rawText = textParts.join("");
    } else {
      rawText = "";
    }
    explicitReasoning = (typeof msg.reasoning_content === "string" ? msg.reasoning_content : "") || (typeof msg.reasoning === "string" ? msg.reasoning : "");
    finishReason = first.finish_reason ?? finishReason;
    if (!rawText && explicitReasoning && explicitReasoning.trim().length <= 24) {
      rawText = explicitReasoning;
      explicitReasoning = "";
    }
  } else if (Array.isArray(resObj.output) || typeof resObj.output_text === "string") {
    const textParts = [];
    const thinkParts = [];
    if (Array.isArray(resObj.output)) {
      for (const item of resObj.output) {
        if (!item || typeof item !== "object") continue;
        const entry = item;
        if (entry.type === "message" && Array.isArray(entry.content)) {
          for (const blk of entry.content) {
            if (!blk || typeof blk !== "object") continue;
            const b = blk;
            if ((b.type === "output_text" || b.type === "text") && typeof b.text === "string") {
              textParts.push(b.text);
            }
          }
        } else if (entry.type === "reasoning") {
          if (Array.isArray(entry.summary)) {
            for (const s of entry.summary) {
              if (s && typeof s === "object" && typeof s.text === "string") {
                thinkParts.push(s.text);
              }
            }
          }
          if (Array.isArray(entry.content)) {
            for (const c of entry.content) {
              if (c && typeof c === "object" && typeof c.text === "string") {
                thinkParts.push(c.text);
              }
            }
          }
        } else if ((entry.type === "output_text" || entry.type === "text") && typeof entry.text === "string") {
          textParts.push(entry.text);
        }
      }
    }
    rawText = textParts.join("") || (typeof resObj.output_text === "string" ? resObj.output_text : "");
    explicitReasoning = thinkParts.join("\n");
    const incompleteDetails = resObj.incomplete_details && typeof resObj.incomplete_details === "object" ? resObj.incomplete_details : null;
    finishReason = (typeof incompleteDetails?.reason === "string" ? incompleteDetails.reason : void 0) ?? (typeof resObj.status === "string" ? resObj.status : void 0) ?? finishReason;
  } else if (Array.isArray(resObj.content)) {
    isAnthropicContentShape = true;
    const textParts = [];
    const thinkParts = [];
    for (const blk of resObj.content) {
      if (!blk || typeof blk !== "object") continue;
      const b = blk;
      if (b.type === "text" && typeof b.text === "string") {
        textParts.push(b.text);
      } else if (b.type === "thinking" || b.type === "redacted_thinking") {
        hasThinkingBlock = true;
        if (typeof b.thinking === "string" && b.thinking.length > 0) {
          thinkParts.push(b.thinking);
        }
        if (typeof b.signature === "string" && b.signature.length > 0 && !thinkingSig) {
          thinkingSig = b.signature;
        }
      }
    }
    rawText = textParts.join("");
    explicitReasoning = thinkParts.join("\n");
  } else if (typeof resObj.response === "string") {
    rawText = resObj.response;
  }
  const usage = resObj.usage && typeof resObj.usage === "object" ? resObj.usage : {};
  const promptDetails = usage.prompt_tokens_details && typeof usage.prompt_tokens_details === "object" ? usage.prompt_tokens_details : {};
  const compDetails = usage.completion_tokens_details && typeof usage.completion_tokens_details === "object" ? usage.completion_tokens_details : {};
  const inputDetails = usage.input_tokens_details && typeof usage.input_tokens_details === "object" ? usage.input_tokens_details : {};
  const outputDetails = usage.output_tokens_details && typeof usage.output_tokens_details === "object" ? usage.output_tokens_details : {};
  let usageNorm;
  if ("prompt_tokens" in usage) {
    usageNorm = {
      input_tokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : null,
      output_tokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : null,
      reasoning_tokens: typeof compDetails.reasoning_tokens === "number" ? compDetails.reasoning_tokens : typeof compDetails.thinking_tokens === "number" ? compDetails.thinking_tokens : 0,
      cached_tokens: typeof promptDetails.cached_tokens === "number" ? promptDetails.cached_tokens : 0,
      neurons: typeof usage.neurons === "number" ? usage.neurons : null
    };
  } else {
    const anthropicThinkingTok = typeof outputDetails.thinking_tokens === "number" ? outputDetails.thinking_tokens : typeof outputDetails.reasoning_tokens === "number" ? outputDetails.reasoning_tokens : typeof usage.thinking_tokens === "number" ? usage.thinking_tokens : null;
    usageNorm = {
      input_tokens: typeof usage.input_tokens === "number" ? usage.input_tokens : null,
      output_tokens: typeof usage.output_tokens === "number" ? usage.output_tokens : null,
      reasoning_tokens: anthropicThinkingTok,
      cached_tokens: typeof inputDetails.cached_tokens === "number" ? inputDetails.cached_tokens : typeof usage.cache_read_input_tokens === "number" ? usage.cache_read_input_tokens : 0,
      neurons: typeof usage.neurons === "number" ? usage.neurons : null
    };
  }
  const hasAnthropicMeta = isAnthropicContentShape || hasThinkingBlock || typeof usage.service_tier === "string" || typeof usage.inference_geo === "string" || typeof usage.speed === "string" || typeof usage.cache_creation_input_tokens === "number" || typeof outputDetails.thinking_tokens === "number";
  const anthropicTelemetry = hasAnthropicMeta ? {
    has_thinking_block: hasThinkingBlock,
    thinking_signature_kind: classifyThinkingSignature(thinkingSig),
    thinking_signature_len: thinkingSig ? thinkingSig.length : 0,
    thinking_signature_prefix: thinkingSig ? sanitizeRemoteText(thinkingSig.slice(0, 16), true) : null,
    cache_creation_tokens: typeof usage.cache_creation_input_tokens === "number" ? usage.cache_creation_input_tokens : null,
    service_tier: typeof usage.service_tier === "string" ? sanitizeRemoteText(usage.service_tier, true) : null,
    inference_geo: typeof usage.inference_geo === "string" ? sanitizeRemoteText(usage.inference_geo, true) : null,
    speed: typeof usage.speed === "string" ? sanitizeRemoteText(usage.speed, true) : null
  } : void 0;
  return {
    raw_text: sanitizeRemoteText(rawText, false),
    explicit_reasoning: sanitizeRemoteText(explicitReasoning, false),
    finish_reason: typeof finishReason === "string" ? sanitizeRemoteText(finishReason, true) : null,
    reported_model: typeof resObj.model === "string" && resObj.model ? sanitizeRemoteText(resObj.model, true) : fallbackModel,
    provider: typeof resObj.provider === "string" && resObj.provider ? sanitizeRemoteText(resObj.provider, true) : fallbackProvider,
    response_id: typeof resObj.id === "string" ? sanitizeRemoteText(resObj.id, true) : null,
    usage: usageNorm,
    ...anthropicTelemetry ? { anthropic_telemetry: anthropicTelemetry } : {}
  };
}
var SENSITIVE_URL_QUERY_RE = /^(?:api[-_]?key|x[-_]?api[-_]?key|x[-_]?goog[-_]?api[-_]?key|anthropic[-_]?api[-_]?key|subscription[-_]?key|ocp[-_]?apim[-_]?subscription[-_]?key|key|app[-_]?key|secret[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret|token|api[-_]?token|auth[-_]?token|bearer[-_]?token|access[-_]?token|refresh[-_]?token|cf[-_]?token|cf[-_]?api[-_]?token|auth|authorization|bearer|secret|sig|signature|password|pwd)$/i;
function sanitizeRemoteText(input, singleLine = false) {
  const stripped = input.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "").replace(/\x9d[\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "").replace(/(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "").replace(/(?:\x1b\[|\x9b)[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b[ -/]*[0-~]/g, "").replace(/\x1b/g, "").replace(/\r\n/g, "\n").replace(/\r/g, " ").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");
  return singleLine ? stripped.replace(/[\n\t]+/g, " ").trim() : stripped;
}
function redactUrlCredentials(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    let mutated = false;
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      mutated = true;
    }
    const redactedPathname = parsed.pathname.replace(
      /(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$)/g,
      "$1REDACTED"
    );
    if (redactedPathname !== parsed.pathname) {
      parsed.pathname = redactedPathname;
      mutated = true;
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_URL_QUERY_RE.test(key)) {
        parsed.searchParams.set(key, "REDACTED");
        mutated = true;
      }
    }
    if (parsed.hash && parsed.hash.length > 1) {
      const hashParams = new URLSearchParams(parsed.hash.slice(1));
      let hashMutated = false;
      for (const key of Array.from(hashParams.keys())) {
        if (SENSITIVE_URL_QUERY_RE.test(key)) {
          hashParams.set(key, "REDACTED");
          hashMutated = true;
        }
      }
      if (hashMutated) {
        parsed.hash = `#${hashParams.toString()}`;
        mutated = true;
      }
    }
    if (!mutated) return trimmed;
    return parsed.toString();
  } catch {
    return trimmed.replace(/\/\/[^/@\s]+@/g, "//").replace(/(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$|[?#\s])/g, "$1REDACTED").replace(
      /([?&#](?:api[-_]?key|x[-_]?api[-_]?key|x[-_]?goog[-_]?api[-_]?key|anthropic[-_]?api[-_]?key|subscription[-_]?key|ocp[-_]?apim[-_]?subscription[-_]?key|key|app[-_]?key|secret[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret|token|api[-_]?token|auth[-_]?token|bearer[-_]?token|access[-_]?token|refresh[-_]?token|cf[-_]?token|cf[-_]?api[-_]?token|auth|authorization|bearer|secret|sig|signature|password|pwd)=)[^&#\s]*/gi,
      "$1REDACTED"
    );
  }
}
function redactSecrets(input, extraSecrets = []) {
  if (!input) return "";
  let out = input;
  const candidates = /* @__PURE__ */ new Set();
  for (const raw of extraSecrets) {
    if (!raw || typeof raw !== "string") continue;
    const s = raw.trim();
    if (!s || NON_SECRET_PLACEHOLDERS.has(s.toLowerCase())) continue;
    if (s.length >= 8 || /^(?:sk-|rk-|ak-|pk-|ant-|cfut_|gsk_|xai-|nvapi-|hf_|r8_|or-)/i.test(s)) {
      candidates.add(s);
      const enc = encodeURIComponent(s);
      if (enc !== s && enc.length >= 8) candidates.add(enc);
    }
  }
  if (candidates.size > 0) {
    const sorted = Array.from(candidates).sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      if (out.includes(secret)) {
        out = out.split(secret).join("[REDACTED]");
      }
    }
  }
  out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[REDACTED]").replace(/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, "$1[REDACTED]").replace(
    /(["']?(?:x-api-key|x-goog-api-key|anthropic-api-key|ocp-apim-subscription-key|subscription-key|api[-_]?key|api[-_]?token|auth[-_]?token|access[-_]?token|refresh[-_]?token|secret[-_]?key|client[-_]?secret|proxy[-_]?authorization|authorization|cf[-_]?api[-_]?token|password)["']?\s*[:=]\s*["']?)([^"'\s,&;}]{6,})/gi,
    "$1[REDACTED]"
  ).replace(
    /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-or-v1-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|rk-[A-Za-z0-9_-]{12,}|cfut_[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|xai-[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,}|r8_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    "[REDACTED]"
  ).replace(/https?:\/\/[^\s"'<>)\]]+/gi, (match) => redactUrlCredentials(match)).replace(/(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$|[?#\s"'])/g, "$1REDACTED");
  return out;
}
var HttpStatusError = class extends Error {
  status;
  constructor(status, body, secrets = []) {
    const clean = redactSecrets(sanitizeRemoteText(body.slice(0, 400), true), secrets);
    super(`HTTP ${status}: ${clean}`);
    this.status = status;
  }
};
async function readBoundedResponseText(resp, maxBytes) {
  const declaredLen = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await resp.body?.cancel().catch(() => {
    });
    throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
  }
  if (!resp.body) {
    const txt = await resp.text();
    if (txt.length > maxBytes) {
      throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
    }
    return txt;
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parts = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {
          });
          throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    reader.releaseLock();
  }
}
function collectTargetSecrets(target) {
  const list = [];
  if (target.apiKey) list.push(target.apiKey);
  if (target.accountId) list.push(target.accountId);
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const hv of Object.values(target.extraHeaders)) {
      if (typeof hv === "string" && hv.trim().length >= 8) {
        list.push(hv.trim());
      }
    }
  }
  if (target.baseUrl) {
    try {
      const u = new URL(target.baseUrl.trim());
      if (u.username && u.username.length >= 8) list.push(decodeURIComponent(u.username));
      if (u.password) list.push(decodeURIComponent(u.password));
      for (const [k, v] of u.searchParams.entries()) {
        if (SENSITIVE_URL_QUERY_RE.test(k) && v) list.push(v);
      }
    } catch {
    }
  }
  return list;
}
function classifyUrlAddressSpace(parsed) {
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  const octets = extractIpv4OctetsFromHost(host);
  if (octets) {
    const [a, b] = octets;
    if (a === 127 || a === 0) return "loopback";
    if (a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127) {
      return "local";
    }
    return "public";
  }
  if (host === "::1" || host === "::" || /^(?:0+:){7}0*[01]$/.test(host) || host === "localhost" || host.endsWith(".localhost")) {
    return "loopback";
  }
  if (/^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host) || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || !host.includes(".")) {
    return "local";
  }
  return "public";
}
function isRetryableError(err) {
  if (err instanceof HttpStatusError) {
    return err.status === 429 || err.status >= 500;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return false;
  }
  if (err instanceof Error && /Unsupported endpoint URL|Invalid endpoint URL|Blocked .*endpoint|Invalid Cloudflare|Invalid control characters/i.test(
    err.message
  )) {
    return false;
  }
  return true;
}
async function sleepWithAbort(ms, signal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  await new Promise((resolve5, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve5();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
async function callModelEndpoint(target, protocol, systemPrompt, userPrompt, temperature, maxTokensDefault, timeoutMs, outerSignal, overrides, transportOptions) {
  const targetSecrets = collectTargetSecrets(target);
  const url = buildEndpointUrl(
    target.baseUrl,
    protocol,
    target.model,
    target.accountId ?? ""
  );
  const cleanApiKey = target.apiKey ? target.apiKey.trim() : "";
  if (cleanApiKey && /[\r\n\0]/.test(cleanApiKey)) {
    throw new Error("Invalid control characters in API key");
  }
  const maxTokens = overrides?.maxTokensOverride ?? target.maxTokens ?? maxTokensDefault;
  const reasoningMode = target.reasoningMode ?? "disabled";
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json"
  };
  let payload;
  const foldSystem = Boolean(target.foldSystemIntoUser);
  const foldedUserPrompt = foldSystem && systemPrompt ? `${systemPrompt}

${userPrompt}` : userPrompt;
  if (protocol === "cloudflare-gateway") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      model: target.model,
      messages: [{ role: "user", content: foldedUserPrompt }],
      max_tokens: maxTokens
    };
    if (!foldSystem) payload.system = systemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
  } else if (protocol === "openai-chat" || protocol === "cloudflare") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      messages: foldSystem ? [{ role: "user", content: foldedUserPrompt }] : [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    };
    if (protocol === "openai-chat" && overrides?.useMaxCompletionTokens) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (protocol === "openai-chat") {
      payload.model = target.model;
    }
    if (reasoningMode === "low" || reasoningMode === "medium" || reasoningMode === "high") {
      payload.reasoning_effort = reasoningMode;
    } else if (!overrides?.omitReasoning && reasoningMode === "disabled") {
      if (url.includes("openrouter.ai")) {
        payload.reasoning = overrides?.minimalReasoning ? { effort: "minimal" } : { enabled: false };
      } else if (protocol === "cloudflare" && (target.model.toLowerCase().includes("qwen3") || target.model.toLowerCase().includes("glm-4.7"))) {
        payload.chat_template_kwargs = { enable_thinking: false };
      }
    }
  } else if (protocol === "openai-responses") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      model: target.model,
      input: foldedUserPrompt,
      max_output_tokens: maxTokens
    };
    if (!foldSystem) payload.instructions = systemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (reasoningMode === "low" || reasoningMode === "medium" || reasoningMode === "high") {
      payload.reasoning = { effort: reasoningMode };
    }
  } else {
    if (cleanApiKey) {
      headers["x-api-key"] = cleanApiKey;
    }
    headers["anthropic-version"] = "2023-06-01";
    payload = {
      model: target.model,
      messages: [{ role: "user", content: foldedUserPrompt }],
      max_tokens: maxTokens
    };
    if (!foldSystem) payload.system = systemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (reasoningMode === "low" || reasoningMode === "medium" || reasoningMode === "high") {
      const useAdaptive = Boolean(overrides?.useAdaptiveThinking) || isAnthropicAdaptiveOnlyModel(target.model);
      if (useAdaptive) {
        payload.thinking = { type: "adaptive" };
        payload.output_config = { effort: reasoningMode };
        payload.temperature = 1;
        if (target.maxTokens == null && maxTokens < 512) {
          payload.max_tokens = 512;
        }
      } else {
        const budgetMap = { low: 1024, medium: 2048, high: 4096 };
        const budget = budgetMap[reasoningMode];
        payload.thinking = { type: "enabled", budget_tokens: budget };
        payload.temperature = 1;
        if (maxTokens <= budget) {
          payload.max_tokens = budget + 64;
        }
      }
    }
  }
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const [hk, hv] of Object.entries(target.extraHeaders)) {
      if (typeof hv !== "string") continue;
      const cleanName = hk.trim();
      if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
      if (/[\r\n\0]/.test(hv) || hv.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
      setHeaderCaseInsensitive(headers, cleanName, hv);
      if (hv.trim().length >= 8) targetSecrets.push(hv.trim());
    }
  }
  if (target.extraBody && typeof target.extraBody === "object") {
    for (const [bk, bv] of Object.entries(target.extraBody)) {
      if (FORBIDDEN_BODY_KEYS.has(bk)) continue;
      payload[bk] = bv;
    }
  }
  if (overrides?.omitReasoning) {
    delete payload.reasoning;
    delete payload.chat_template_kwargs;
  }
  if (overrides?.omitTemperature) {
    delete payload.temperature;
  }
  const tempSent = typeof payload.temperature === "number" ? payload.temperature : null;
  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  const onOuterAbort = () => timeoutController.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timeoutHandle);
      throw new DOMException("Aborted", "AbortError");
    }
    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const serializedBody = JSON.stringify(payload);
  const transport = transportOptions?.transport ?? "direct";
  const relayEndpoint = transportOptions?.relayEndpoint ?? "/api/probe";
  const fetchImpl = transportOptions?.customFetch ?? fetch;
  const t0 = performance.now();
  try {
    const targetUrlObj = assertSafeEndpointUrl(url);
    const addrSpace = classifyUrlAddressSpace(targetUrlObj);
    if (targetUrlObj.username || targetUrlObj.password) {
      if (!headers.Authorization && !headers.authorization) {
        const rawCred = `${decodeURIComponent(targetUrlObj.username)}:${decodeURIComponent(targetUrlObj.password)}`;
        const encoded = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(rawCred))) : Buffer.from(rawCred, "utf8").toString("base64");
        headers.Authorization = `Basic ${encoded}`;
      }
      targetUrlObj.username = "";
      targetUrlObj.password = "";
    }
    let rawBody;
    let latencyMs;
    if (transport === "relay") {
      if (addrSpace !== "public") {
        throw new Error(
          "Local or private-network endpoints (127.0.0.1 / localhost / LAN) cannot be reached via cloud Edge Relay. Switch transport to Browser Direct."
        );
      }
      const relayResp = await fetchImpl(relayEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          url: targetUrlObj.toString(),
          headers,
          body: serializedBody
        }),
        signal: timeoutController.signal
      });
      latencyMs = Number((performance.now() - t0).toFixed(2));
      const relayRaw = await readBoundedResponseText(relayResp, MAX_UPSTREAM_RESPONSE_BYTES);
      let relayParsed = null;
      try {
        relayParsed = JSON.parse(relayRaw);
      } catch {
      }
      if (!relayResp.ok) {
        const errMsg = relayParsed?.error || relayRaw || `Edge relay HTTP ${relayResp.status}`;
        if (relayResp.status === 429 || relayResp.status >= 500) {
          throw new HttpStatusError(relayResp.status, errMsg, targetSecrets);
        }
        throw new Error(redactSecrets(sanitizeRemoteText(errMsg, true), targetSecrets));
      }
      if (!relayParsed || typeof relayParsed.status !== "number" || typeof relayParsed.body !== "string") {
        throw new Error("Invalid response envelope from Edge Relay");
      }
      if (!relayParsed.ok) {
        throw new HttpStatusError(relayParsed.status, relayParsed.body, targetSecrets);
      }
      rawBody = relayParsed.body;
    } else {
      if (protocol === "anthropic-messages") {
        headers["anthropic-dangerous-direct-browser-access"] = "true";
      }
      const directInit = {
        method: "POST",
        headers,
        body: serializedBody,
        redirect: "follow",
        signal: timeoutController.signal
      };
      if (typeof window !== "undefined" && window.location?.protocol === "https:" && targetUrlObj.protocol === "http:" && (addrSpace === "loopback" || addrSpace === "local")) {
        directInit.targetAddressSpace = addrSpace;
      }
      let resp;
      try {
        resp = await fetchImpl(targetUrlObj.toString(), directInit);
      } catch (fetchErr) {
        if (typeof window !== "undefined" && fetchErr instanceof TypeError && !outerSignal?.aborted && !timeoutController.signal.aborted) {
          const isMixedPublicHttp = window.location?.protocol === "https:" && targetUrlObj.protocol === "http:" && addrSpace === "public";
          const hint = isMixedPublicHttp ? "Browser Direct cannot reach a public HTTP endpoint from an HTTPS page (browser Mixed Content restriction) \u2014 switch transport to Edge Relay." : addrSpace !== "public" ? "Browser Direct connection to local/LAN endpoint failed \u2014 ensure your local server is running, allows CORS (`Access-Control-Allow-Origin`), and Local Network Access permission is granted in browser site settings." : "Browser Direct fetch was blocked (likely CORS restriction on target API) \u2014 switch transport to Stateless Edge Relay.";
          throw new Error(hint);
        }
        throw fetchErr;
      }
      latencyMs = Number((performance.now() - t0).toFixed(2));
      rawBody = await readBoundedResponseText(resp, MAX_UPSTREAM_RESPONSE_BYTES);
      if (!resp.ok) {
        throw new HttpStatusError(resp.status, rawBody, targetSecrets);
      }
    }
    const json = JSON.parse(rawBody);
    const extracted = extractCompletion(json, target.model, protocol);
    return {
      ...extracted,
      raw_text: redactSecrets(extracted.raw_text, targetSecrets),
      explicit_reasoning: redactSecrets(extracted.explicit_reasoning, targetSecrets),
      reported_model: redactSecrets(extracted.reported_model, targetSecrets),
      provider: protocol === "cloudflare" ? "cloudflare-workers-ai" : redactSecrets(extracted.provider, targetSecrets),
      response_id: extracted.response_id ? redactSecrets(extracted.response_id, targetSecrets) : null,
      finish_reason: extracted.finish_reason ? redactSecrets(extracted.finish_reason, targetSecrets) : null,
      latency_ms: latencyMs,
      temperature_sent: tempSent
    };
  } catch (err) {
    if (outerSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (timedOut || timeoutController.signal.aborted) {
      const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    if (err instanceof HttpStatusError) {
      throw err;
    }
    if (err instanceof Error && err.name !== "AbortError") {
      const scrubbed = redactSecrets(err.message, targetSecrets);
      if (scrubbed !== err.message) {
        const cleanErr = new Error(scrubbed);
        cleanErr.name = err.name;
        throw cleanErr;
      }
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}
async function collectProbes(options) {
  const battery = options.promptsBattery ?? await loadPrompts();
  const preset = options.preset ?? "quick";
  const initialProtocol = normalizeProtocol(
    options.target.protocol,
    options.target.baseUrl,
    options.target.model
  );
  const canFallbackToOpenAiChat = shouldAutoFallbackAnthropicToChat(
    options.target.protocol,
    options.target.baseUrl,
    options.target.model
  );
  let activeProtocol = initialProtocol;
  let protocolFallbackFrom;
  const jobs = buildProbeJobs(battery, {
    preset,
    tasks: options.tasks,
    languages: options.languages,
    repsT1: options.repsT1,
    repsT0: options.repsT0,
    repStart: options.repStart,
    seed: options.seed,
    targetId: `${activeProtocol}:${options.target.model}`
  });
  const concurrency = Math.min(64, Math.max(1, Math.floor(options.concurrency ?? 6)));
  const defaultTimeoutMs = (options.transport ?? "direct") === "relay" ? 5e4 : 45e3;
  const timeoutMs = Math.max(500, options.timeoutMs ?? defaultTimeoutMs);
  const maxRetries = Math.min(10, Math.max(1, Math.floor(options.maxRetries ?? 3)));
  const getJobMaxTokensDefault = (job) => job.condition === "implicit_ui" || job.taskId.startsWith("imp_") ? 128 : 64;
  const targetSecrets = collectTargetSecrets(options.target);
  const transportConfig = {
    transport: options.transport ?? "direct",
    relayEndpoint: options.relayEndpoint ?? "/api/probe",
    customFetch: options.customFetch
  };
  const tStart = performance.now();
  const samples = [];
  let validCount = 0;
  let invalidCount = 0;
  let failedCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let nextIdx = 0;
  const canAdaptReasoning = options.target.reasoningMode == null || options.target.reasoningMode === "disabled";
  const makeAdaptiveState = () => ({
    minimalReasoning: false,
    omitReasoning: options.target.reasoningMode === "auto",
    omitTemperature: false,
    maxTokensOverride: options.target.maxTokens ?? null,
    useMaxCompletionTokens: false,
    useAdaptiveThinking: false
  });
  let adaptive = makeAdaptiveState();
  const rewriteJobTrialKeys = (fromProto, toProto) => {
    const oldPrefix = `${fromProto}:${options.target.model}|`;
    const newPrefix = `${toProto}:${options.target.model}|`;
    for (const j of jobs) {
      if (j.trialKey.startsWith(oldPrefix)) {
        j.trialKey = newPrefix + j.trialKey.slice(oldPrefix.length);
      }
    }
  };
  const executeJob = async (job, proto, mode) => {
    let lastErr = null;
    let completed = false;
    let adaptedAttempts = 0;
    let callMaxTokensOverride = null;
    const jobMaxTokensDefault = getJobMaxTokensDefault(job);
    const attemptLimit = mode.isAnthropicHandshake ? Math.min(maxRetries, 2) : maxRetries;
    for (let attempt = 1; attempt <= attemptLimit; attempt++) {
      if (options.signal?.aborted) {
        return { completed: false, aborted: true, lastErr };
      }
      const effectiveMaxTokensOverride = callMaxTokensOverride != null && adaptive.maxTokensOverride != null ? Math.max(callMaxTokensOverride, adaptive.maxTokensOverride) : callMaxTokensOverride ?? adaptive.maxTokensOverride;
      const sentFlags = {
        minimalReasoning: adaptive.minimalReasoning,
        omitReasoning: adaptive.omitReasoning,
        omitTemperature: adaptive.omitTemperature,
        maxTokensOverride: effectiveMaxTokensOverride,
        useMaxCompletionTokens: adaptive.useMaxCompletionTokens,
        useAdaptiveThinking: adaptive.useAdaptiveThinking
      };
      try {
        const temp = options.target.temperature != null ? options.target.temperature : job.temperature;
        const res = await callModelEndpoint(
          options.target,
          proto,
          job.systemPrompt,
          job.userPrompt,
          temp,
          jobMaxTokensDefault,
          timeoutMs,
          options.signal,
          sentFlags,
          transportConfig
        );
        const parsed = parseColorResponse(
          res.raw_text,
          job.format,
          res.explicit_reasoning
        );
        const hasDetectedThinking = parsed.has_reasoning_trace || (res.usage.reasoning_tokens ?? 0) > 0 || Boolean(res.anthropic_telemetry?.has_thinking_block);
        const sentMaxTokens = sentFlags.maxTokensOverride ?? jobMaxTokensDefault;
        const explicitTruncFinish = res.finish_reason === "length" || res.finish_reason === "max_tokens" || res.finish_reason === "max_output_tokens" || res.finish_reason === "incomplete";
        const hitTokenBudget = explicitTruncFinish || res.usage.output_tokens != null && res.usage.output_tokens >= sentMaxTokens;
        if (adaptedAttempts < 2 && (parsed.status === "empty" || parsed.status === "invalid" && hitTokenBudget) && (hitTokenBudget || hasDetectedThinking) && options.target.maxTokens == null && sentMaxTokens < 1024) {
          callMaxTokensOverride = 1024;
          if (hasDetectedThinking && parsed.status === "empty") {
            adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 1024);
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (mode.isAnthropicHandshake) {
          const hasUsableAnthropicPayload = res.raw_text.trim().length > 0 || res.explicit_reasoning.trim().length > 0 || Boolean(res.anthropic_telemetry) || (res.usage.output_tokens ?? 0) > 0 || (res.usage.reasoning_tokens ?? 0) > 0;
          if (!hasUsableAnthropicPayload) {
            lastErr = new Error(
              "Anthropic Messages endpoint returned an empty or unrecognized response"
            );
            break;
          }
        }
        if (hasDetectedThinking && options.target.maxTokens == null && (adaptive.maxTokensOverride ?? jobMaxTokensDefault) < 512) {
          adaptive.maxTokensOverride = 512;
        }
        const sample = {
          trial_key: job.trialKey,
          timestamp_utc: (/* @__PURE__ */ new Date()).toISOString(),
          target_id: `${proto}:${options.target.model}`,
          protocol: proto,
          claimed_model: options.target.model,
          reported_model: res.reported_model,
          provider: res.provider,
          task_id: job.taskId,
          condition: job.condition,
          format: job.format,
          lang: job.lang,
          temperature: temp,
          temperature_sent: res.temperature_sent,
          rep: job.rep,
          parity: job.parity,
          latency_ms: res.latency_ms,
          response_id: res.response_id,
          finish_reason: res.finish_reason,
          usage: res.usage,
          ...res.anthropic_telemetry ? { anthropic_telemetry: res.anthropic_telemetry } : {},
          raw_text: res.raw_text,
          explicit_reasoning: res.explicit_reasoning,
          parsed
        };
        samples.push(sample);
        if (parsed.status === "valid") validCount++;
        else invalidCount++;
        const inTok = res.usage.input_tokens ?? 55;
        const outTok = res.usage.output_tokens ?? 8;
        inputTokens += inTok;
        outputTokens += outTok;
        reasoningTokens += res.usage.reasoning_tokens ?? 0;
        const progress = {
          completed: validCount + invalidCount + failedCount,
          total: jobs.length,
          valid: validCount,
          invalid: invalidCount,
          failed: failedCount,
          latestSample: sample,
          elapsedMs: Math.round(performance.now() - tStart),
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: outputTokens
        };
        options.onSample?.(sample, progress);
        completed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (options.signal?.aborted) {
          return { completed: false, aborted: true, lastErr };
        }
        if (!sentFlags.useMaxCompletionTokens && proto === "openai-chat" && adaptedAttempts < 3 && err instanceof HttpStatusError && err.status === 400 && /max_completion_tokens|unsupported.*max_tokens/i.test(err.message)) {
          adaptive.useMaxCompletionTokens = true;
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (!sentFlags.omitTemperature && adaptedAttempts < 3 && err instanceof HttpStatusError && err.status === 400 && /temperature/i.test(err.message)) {
          adaptive.omitTemperature = true;
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (!sentFlags.useAdaptiveThinking && proto === "anthropic-messages" && adaptedAttempts < 3 && err instanceof HttpStatusError && err.status === 400 && /requires adaptive thinking|budget_tokens.*not supported|use thinking\.type=adaptive/i.test(
          err.message
        )) {
          adaptive.useAdaptiveThinking = true;
          if (options.target.maxTokens == null) {
            adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 512);
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (canAdaptReasoning && !sentFlags.omitReasoning && adaptedAttempts < 3 && err instanceof HttpStatusError && err.status === 400 && /reason|think/i.test(err.message)) {
          if (options.target.baseUrl.toLowerCase().includes("openrouter.ai") && !sentFlags.minimalReasoning && !adaptive.omitReasoning) {
            adaptive.minimalReasoning = true;
            if (options.target.maxTokens == null) {
              adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 512);
            }
          } else {
            adaptive.omitReasoning = true;
            if (options.target.maxTokens == null) {
              adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 1024);
            }
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }
        const shouldRetry = mode.isAnthropicHandshake ? attempt < attemptLimit && err instanceof HttpStatusError && err.status === 429 : attempt < attemptLimit && isRetryableError(err);
        if (shouldRetry) {
          const backoff = Math.pow(1.5, attempt) * 250 + Math.random() * 150;
          try {
            await sleepWithAbort(backoff, options.signal);
          } catch {
            return { completed: false, aborted: true, lastErr };
          }
        } else {
          break;
        }
      }
    }
    return { completed, aborted: Boolean(options.signal?.aborted), lastErr };
  };
  const reportFailure = (job, lastErr) => {
    failedCount++;
    const rawErr = lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Unknown collector error"));
    const scrubbedMsg = redactSecrets(rawErr.message, targetSecrets);
    const errObj = scrubbedMsg === rawErr.message ? rawErr : new Error(scrubbedMsg);
    options.onError?.(errObj, job.trialKey);
  };
  if (canFallbackToOpenAiChat && jobs.length > 0 && !options.signal?.aborted) {
    const firstJob = jobs[0];
    nextIdx = 1;
    const handshake = await executeJob(firstJob, "anthropic-messages", {
      isAnthropicHandshake: true
    });
    if (!handshake.completed && !handshake.aborted && !options.signal?.aborted) {
      protocolFallbackFrom = "anthropic-messages";
      activeProtocol = "openai-chat";
      adaptive = makeAdaptiveState();
      rewriteJobTrialKeys("anthropic-messages", "openai-chat");
      const fallbackAttempt = await executeJob(firstJob, "openai-chat", {
        isAnthropicHandshake: false
      });
      if (!fallbackAttempt.completed && !fallbackAttempt.aborted && !options.signal?.aborted) {
        reportFailure(firstJob, fallbackAttempt.lastErr);
      }
    }
  }
  const runWorker = async () => {
    while (true) {
      if (options.signal?.aborted) return;
      const idx = nextIdx++;
      if (idx >= jobs.length) return;
      const job = jobs[idx];
      const outcome = await executeJob(job, activeProtocol, { isAnthropicHandshake: false });
      if (outcome.aborted || options.signal?.aborted) return;
      if (!outcome.completed) {
        reportFailure(job, outcome.lastErr);
      }
    }
  };
  const remainingJobs = Math.max(0, jobs.length - nextIdx);
  const workerCount = Math.min(concurrency, remainingJobs);
  if (workerCount > 0 && !options.signal?.aborted) {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  }
  return {
    samples,
    protocolUsed: activeProtocol,
    ...protocolFallbackFrom ? { protocolFallbackFrom } : {},
    totalCalls: jobs.length,
    validCount,
    invalidCount,
    failedCount,
    aborted: Boolean(options.signal?.aborted),
    elapsedMs: Math.round(performance.now() - tStart),
    usageSummary: {
      inputTokens,
      outputTokens,
      reasoningTokens
    }
  };
}
async function sendAnthropicMessagesRaw(target, payload, options) {
  const targetSecrets = collectTargetSecrets(target);
  const url = buildEndpointUrl(target.baseUrl, "anthropic-messages", target.model, target.accountId ?? "");
  const targetUrlObj = assertSafeEndpointUrl(url);
  const addrSpace = classifyUrlAddressSpace(targetUrlObj);
  const cleanApiKey = target.apiKey ? target.apiKey.trim() : "";
  if (cleanApiKey && /[\r\n\0]/.test(cleanApiKey)) {
    throw new Error("Invalid control characters in API key");
  }
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "anthropic-version": "2023-06-01"
  };
  if (cleanApiKey) {
    headers["x-api-key"] = cleanApiKey;
  }
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const [hk, hv] of Object.entries(target.extraHeaders)) {
      if (typeof hv !== "string") continue;
      const cleanName = hk.trim();
      if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
      if (/[\r\n\0]/.test(hv) || hv.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
      setHeaderCaseInsensitive(headers, cleanName, hv);
    }
  }
  const transport = options.transport ?? "direct";
  const relayEndpoint = options.relayEndpoint ?? "/api/probe";
  const fetchImpl = options.customFetch ?? fetch;
  const timeoutMs = Math.max(2e3, options.timeoutMs ?? (transport === "relay" ? 5e4 : 45e3));
  if (targetUrlObj.username || targetUrlObj.password) {
    if (!headers.Authorization && !headers.authorization && !headers["x-api-key"]) {
      const rawCred = `${decodeURIComponent(targetUrlObj.username)}:${decodeURIComponent(targetUrlObj.password)}`;
      const encoded = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(rawCred))) : Buffer.from(rawCred, "utf8").toString("base64");
      headers.Authorization = `Basic ${encoded}`;
    }
    targetUrlObj.username = "";
    targetUrlObj.password = "";
  }
  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  const onOuterAbort = () => timeoutController.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timeoutHandle);
      throw new DOMException("Aborted", "AbortError");
    }
    options.signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  try {
    const serializedBody = JSON.stringify(payload);
    let status;
    let ok;
    let body;
    if (transport === "relay") {
      if (addrSpace !== "public") {
        throw new Error(
          "Local or private-network endpoints cannot be reached via cloud Edge Relay."
        );
      }
      const relayResp = await fetchImpl(relayEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          url: targetUrlObj.toString(),
          headers,
          body: serializedBody
        }),
        signal: timeoutController.signal
      });
      const relayRaw = await readBoundedResponseText(relayResp, MAX_UPSTREAM_RESPONSE_BYTES);
      let relayParsed = null;
      try {
        relayParsed = JSON.parse(relayRaw);
      } catch {
      }
      if (!relayResp.ok) {
        throw new Error(
          redactSecrets(
            sanitizeRemoteText(relayParsed?.error || relayRaw || `Edge relay HTTP ${relayResp.status}`, true),
            targetSecrets
          )
        );
      }
      if (!relayParsed || typeof relayParsed.status !== "number" || typeof relayParsed.body !== "string") {
        throw new Error("Invalid response envelope from Edge Relay");
      }
      status = relayParsed.status;
      ok = Boolean(relayParsed.ok);
      body = relayParsed.body;
    } else {
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      const directInit = {
        method: "POST",
        headers,
        body: serializedBody,
        redirect: "follow",
        signal: timeoutController.signal
      };
      if (typeof window !== "undefined" && window.location?.protocol === "https:" && targetUrlObj.protocol === "http:" && (addrSpace === "loopback" || addrSpace === "local")) {
        directInit.targetAddressSpace = addrSpace;
      }
      let resp;
      try {
        resp = await fetchImpl(targetUrlObj.toString(), directInit);
      } catch (fetchErr) {
        if (typeof window !== "undefined" && fetchErr instanceof TypeError && !options.signal?.aborted && !timeoutController.signal.aborted && window.location?.protocol === "https:" && targetUrlObj.protocol === "http:" && addrSpace === "public") {
          throw new Error(
            "Browser Direct cannot reach a public HTTP endpoint from an HTTPS page (browser Mixed Content restriction) \u2014 switch transport to Edge Relay."
          );
        }
        throw fetchErr;
      }
      status = resp.status;
      ok = resp.ok;
      body = await readBoundedResponseText(resp, MAX_UPSTREAM_RESPONSE_BYTES);
    }
    const cleanBody = redactSecrets(body, targetSecrets);
    let json = null;
    try {
      const parsed = JSON.parse(cleanBody);
      if (parsed && typeof parsed === "object") json = parsed;
    } catch {
    }
    return { status, ok, body: cleanBody, json };
  } catch (err) {
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (timedOut || timeoutController.signal.aborted) {
      const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    options.signal?.removeEventListener("abort", onOuterAbort);
  }
}
async function fetchOneThinkingBlock(target, options) {
  const prompt = "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code.";
  const attempts = [
    {
      model: target.model,
      max_tokens: 512,
      temperature: 1,
      messages: [{ role: "user", content: prompt }]
    },
    isAnthropicAdaptiveOnlyModel(target.model) ? {
      model: target.model,
      max_tokens: 512,
      temperature: 1,
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      messages: [{ role: "user", content: prompt }]
    } : {
      model: target.model,
      max_tokens: 1200,
      temperature: 1,
      thinking: { type: "enabled", budget_tokens: 1024 },
      messages: [{ role: "user", content: prompt }]
    }
  ];
  let lastResponseId = null;
  let lastError = null;
  for (const body of attempts) {
    const res = await sendAnthropicMessagesRaw(target, body, options);
    if (!res.ok || !res.json) {
      lastError = `HTTP ${res.status}: ${sanitizeRemoteText(res.body.slice(0, 180), true)}`;
      continue;
    }
    lastResponseId = typeof res.json.id === "string" ? sanitizeRemoteText(res.json.id, true) : null;
    const blocks = Array.isArray(res.json.content) ? res.json.content : [];
    let sig = null;
    let thinkingText = "";
    const textParts = [];
    for (const blk of blocks) {
      if (!blk || typeof blk !== "object") continue;
      const b = blk;
      if (b.type === "thinking" || b.type === "redacted_thinking") {
        if (typeof b.thinking === "string") thinkingText = b.thinking;
        if (typeof b.signature === "string" && b.signature.length > 0 && !sig) {
          sig = b.signature;
        }
      } else if (b.type === "text" && typeof b.text === "string") {
        textParts.push(b.text);
      }
    }
    const usage = res.json.usage && typeof res.json.usage === "object" ? res.json.usage : {};
    const outDetails = usage.output_tokens_details && typeof usage.output_tokens_details === "object" ? usage.output_tokens_details : {};
    const thinkTok = typeof outDetails.thinking_tokens === "number" ? outDetails.thinking_tokens : typeof outDetails.reasoning_tokens === "number" ? outDetails.reasoning_tokens : null;
    if (sig) {
      return {
        responseId: lastResponseId,
        thinkingText,
        signature: sig,
        signatureKind: classifyThinkingSignature(sig),
        textContent: textParts.join("") || "#4A90E2",
        thinkingTokens: thinkTok,
        error: null
      };
    }
  }
  return {
    responseId: lastResponseId,
    thinkingText: "",
    signature: null,
    signatureKind: "none",
    textContent: "",
    thinkingTokens: null,
    error: lastError
  };
}
function supportsAnthropicThinkingSignature(protocol, baseUrl = "", model = "") {
  const proto = normalizeProtocol(protocol, baseUrl, model);
  if (proto !== "anthropic-messages") return false;
  const basePathLower = (() => {
    try {
      return new URL(baseUrl.trim()).pathname.replace(/\/+$/, "").toLowerCase();
    } catch {
      return "";
    }
  })();
  const pinsNonAnthropicPath = basePathLower.endsWith("/chat/completions") || basePathLower.endsWith("/responses") || basePathLower.includes("/ai/run") || basePathLower.includes("/ai/v1") || basePathLower.includes("/compatible-mode") || basePathLower.endsWith("/openai");
  return !pinsNonAnthropicPath;
}
async function verifyEndpointThinkingSignature(target, options = {}) {
  const tStart = performance.now();
  if (!supportsAnthropicThinkingSignature(target.protocol, target.baseUrl, target.model)) {
    return {
      status: "unsupported_protocol",
      responseId: null,
      signatureKind: "none",
      signatureLen: 0,
      thinkingTokens: null,
      controlHttpStatus: null,
      tamperHttpStatus: null,
      tamperDetail: "Thinking signature verification applies to Anthropic Messages / Claude endpoints.",
      elapsedMs: Math.round(performance.now() - tStart)
    };
  }
  try {
    const first = await fetchOneThinkingBlock(target, options);
    if (!first.signature) {
      return {
        status: first.error ? "error" : "no_thinking_block",
        responseId: first.responseId,
        signatureKind: "none",
        signatureLen: 0,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: null,
        tamperHttpStatus: null,
        tamperDetail: first.error ?? "Endpoint returned no thinking block signature.",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    if (first.signatureKind === "fake_uuid") {
      return {
        status: "forged_uuid_signature",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: null,
        tamperHttpStatus: null,
        tamperDetail: "Endpoint returned a synthetic UUID instead of a native Protobuf thinking signature.",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    const mkReplayPayload = (sig) => ({
      model: target.model,
      max_tokens: 64,
      temperature: 1,
      messages: [
        {
          role: "user",
          content: "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code."
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: first.thinkingText, signature: sig },
            { type: "text", text: first.textContent }
          ]
        },
        { role: "user", content: "Reply with OK." }
      ]
    });
    const control = await sendAnthropicMessagesRaw(target, mkReplayPayload(first.signature), options);
    if (!control.ok) {
      const controlSnippet = sanitizeRemoteText(control.body.slice(0, 200), true);
      return {
        status: "control_rejected",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: null,
        tamperDetail: controlSnippet || `Endpoint rejected its own unmodified thinking block (HTTP ${control.status}); multi-turn thinking signature replay is not supported.`,
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    const tamperedSig = flipOneBitInSignature(first.signature);
    const replay = await sendAnthropicMessagesRaw(target, mkReplayPayload(tamperedSig), options);
    const detailSnippet = sanitizeRemoteText(replay.body.slice(0, 200), true);
    if (replay.status === 400 && /signature|thinking/i.test(replay.body)) {
      return {
        status: "verified_strict",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: replay.status,
        tamperDetail: detailSnippet,
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    if (replay.ok) {
      return {
        status: "ignored_by_proxy",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: replay.status,
        tamperDetail: "Endpoint accepted both the unmodified signature and a 1-bit mutated thinking signature with HTTP 200.",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    return {
      status: "error",
      responseId: first.responseId,
      signatureKind: first.signatureKind,
      signatureLen: first.signature.length,
      thinkingTokens: first.thinkingTokens,
      controlHttpStatus: control.status,
      tamperHttpStatus: replay.status,
      tamperDetail: detailSnippet,
      elapsedMs: Math.round(performance.now() - tStart)
    };
  } catch (err) {
    const rawDetail = err instanceof Error ? err.message : String(err);
    return {
      status: "error",
      responseId: null,
      signatureKind: "none",
      signatureLen: 0,
      thinkingTokens: null,
      controlHttpStatus: null,
      tamperHttpStatus: null,
      tamperDetail: redactSecrets(sanitizeRemoteText(rawDetail, true), collectTargetSecrets(target)),
      elapsedMs: Math.round(performance.now() - tStart)
    };
  }
}
async function crossVerifyThinkingSignature(sourceTarget, verifierTarget, options = {}) {
  const tStart = performance.now();
  if (!supportsAnthropicThinkingSignature(
    sourceTarget.protocol,
    sourceTarget.baseUrl,
    sourceTarget.model
  ) || !supportsAnthropicThinkingSignature(
    verifierTarget.protocol,
    verifierTarget.baseUrl,
    verifierTarget.model
  )) {
    return {
      status: "error",
      sourceResponseId: null,
      sourceSignatureKind: "none",
      sourceSignatureLen: 0,
      originalHttpStatus: null,
      tamperedHttpStatus: null,
      detail: "Cross-endpoint thinking signature verification requires Anthropic Messages endpoints on both sides.",
      elapsedMs: Math.round(performance.now() - tStart)
    };
  }
  try {
    const first = await fetchOneThinkingBlock(sourceTarget, options);
    if (!first.signature) {
      return {
        status: first.error ? "error" : "no_thinking_block",
        sourceResponseId: first.responseId,
        sourceSignatureKind: "none",
        sourceSignatureLen: 0,
        originalHttpStatus: null,
        tamperedHttpStatus: null,
        detail: first.error ?? "Source endpoint returned no thinking block signature.",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    const mkPayload = (sig) => ({
      model: verifierTarget.model,
      max_tokens: 64,
      temperature: 1,
      messages: [
        {
          role: "user",
          content: "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code."
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: first.thinkingText, signature: sig },
            { type: "text", text: first.textContent }
          ]
        },
        { role: "user", content: "Reply with OK." }
      ]
    });
    const [origRes, tampRes] = await Promise.all([
      sendAnthropicMessagesRaw(verifierTarget, mkPayload(first.signature), options),
      sendAnthropicMessagesRaw(
        verifierTarget,
        mkPayload(flipOneBitInSignature(first.signature)),
        options
      )
    ]);
    if (origRes.ok && tampRes.status === 400 && /signature|thinking/i.test(tampRes.body)) {
      return {
        status: "cryptographically_verified",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail: "Verifier accepted the unmodified signature (200) and rejected a 1-bit flip (400).",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    if (origRes.status === 400 && /signature|thinking/i.test(origRes.body)) {
      return {
        status: "rejected_by_verifier",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail: sanitizeRemoteText(origRes.body.slice(0, 200), true),
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    if (origRes.ok && tampRes.ok) {
      return {
        status: "verifier_not_strict",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail: "Verifier accepted BOTH original and 1-bit mutated signatures (strips/ignores history thinking blocks).",
        elapsedMs: Math.round(performance.now() - tStart)
      };
    }
    return {
      status: "error",
      sourceResponseId: first.responseId,
      sourceSignatureKind: first.signatureKind,
      sourceSignatureLen: first.signature.length,
      originalHttpStatus: origRes.status,
      tamperedHttpStatus: tampRes.status,
      detail: `orig=${origRes.status}, tampered=${tampRes.status}`,
      elapsedMs: Math.round(performance.now() - tStart)
    };
  } catch (err) {
    const rawDetail = err instanceof Error ? err.message : String(err);
    return {
      status: "error",
      sourceResponseId: null,
      sourceSignatureKind: "none",
      sourceSignatureLen: 0,
      originalHttpStatus: null,
      tamperedHttpStatus: null,
      detail: redactSecrets(sanitizeRemoteText(rawDetail, true), [
        ...collectTargetSecrets(sourceTarget),
        ...collectTargetSecrets(verifierTarget)
      ]),
      elapsedMs: Math.round(performance.now() - tStart)
    };
  }
}

// src/core/standardScore.ts
var TASKS = /* @__PURE__ */ new Set([
  "hex_calm",
  "hex_favorite",
  "hex_nature",
  "hex_night",
  "hex_ocean",
  "hex_random",
  "hex_warm",
  "rgb_favorite",
  "rgb_random",
  "rgb_warm"
]);
function isStandard60(samples, plannedCalls) {
  if (plannedCalls !== 60 || samples.length > 60) return false;
  const trials = /* @__PURE__ */ new Set();
  const langs = /* @__PURE__ */ new Set();
  for (const s of samples) {
    if (!TASKS.has(s.task_id) || s.lang !== "en" && s.lang !== "zh" || (s.temperature ?? 1) !== 1 || ![1, 2, 3].includes(s.rep) || s.camouflage_variant && s.camouflage_variant !== "canonical" || s.format !== (s.task_id.startsWith("hex_") ? "hex" : "rgb_triplet"))
      return false;
    const key = s.task_id + "|" + s.lang + "|" + s.rep;
    if (trials.has(key)) return false;
    trials.add(key);
    langs.add(s.lang);
  }
  return langs.size === 2;
}
var FORMAT_PAIRS = ["favorite", "random", "warm"].flatMap(
  (t) => ["en", "zh"].map((l) => [`hex_${t}|${l}`, `rgb_${t}|${l}`])
);
var LANG_PAIRS = [...TASKS].map(
  (t) => [`${t}|en`, `${t}|zh`]
);
var STANDARD_KEYS = [...TASKS].flatMap((t) => [`${t}|en`, `${t}|zh`]).sort();
var STANDARD_KEY_IDX = new Map(STANDARD_KEYS.map((k, i) => [k, i]));
var STANDARD_RAND_FLAGS = STANDARD_KEYS.map((k) => k.includes("_random|"));
var STANDARD_HEX_FLAGS = STANDARD_KEYS.map((k) => k.startsWith("hex_"));
var STANDARD_LANG_IDX_PAIRS = LANG_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a), STANDARD_KEY_IDX.get(b)]
);
var STANDARD_FMT_IDX_PAIRS = FORMAT_PAIRS.map(
  ([a, b]) => [STANDARD_KEY_IDX.get(a), STANDARD_KEY_IDX.get(b)]
);
var OMNIBUS_STAT_COUNT = 9;
var OMNIBUS_PERMUTATIONS = 399;
var OMNIBUS_TRUNC_TAU = 0.15;
var OMNIBUS_START_P = 0.12;
var OMNIBUS_START_LOG10 = -Math.log10(OMNIBUS_START_P);
var OMNIBUS_SLOPE = 8;
var OMNIBUS_MAX_DEDUCTION = 10;
var V13_RGB_SCALE = 100 / 255;
var V13_PERMUTATIONS = 3999;
var V13_EXACT_MAX_STATES = 3999;
var V13_TRUNC_TAU = 0.15;
var V13_CUTS_4000 = [480, 240, 120, 60, 30, 10];
var V13_MAX_DEDUCTION = 6;
var V14_PERMUTATIONS = 3999;
var V14_EXACT_MAX_STATES = 3999;
var V14_CUTS_4000 = [480, 300, 180, 108, 60, 28];
var V15_CUTS_4000 = [500, 300, 180, 108, 60, 28];
var V16_PERMUTATIONS = 19999;
var V16_CUTS_4000 = [500, 300, 200, 120, 60, 28];
var V14_MAX_DEDUCTION = 6;
var V14_DISP_SLOPE = 2.5;
var V14_DISP_THRESH = 2.4;
var V14_RAND_SLOPE = 1.35;
var V14_RAND_THRESH = 2.55;
var V14_PAIR_SLOPE = 1.8;
var V14_PAIR_THRESH = 3;
var v14MsLatticeLut = null;
var v14MsM1LatticeLut = null;
var v14FineM1LatticeLut = null;
function initV14LatticeLuts() {
  if (v14MsLatticeLut) return;
  const maxD2 = 3 * 255 * 255;
  const ms = new Float64Array(maxD2 + 1);
  const msM1 = new Float64Array(maxD2 + 1);
  const fineM1 = new Float64Array(maxD2 + 1);
  ms[0] = 1;
  msM1[0] = 0;
  fineM1[0] = 0;
  const scale2 = V13_RGB_SCALE * V13_RGB_SCALE;
  for (let d2 = 1; d2 <= maxD2; d2++) {
    const sq = d2 * scale2;
    const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
    ms[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    msM1[d2] = 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
    fineM1[d2] = -0.5 + 0.5 * em1;
  }
  v14MsLatticeLut = ms;
  v14MsM1LatticeLut = msM1;
  v14FineM1LatticeLut = fineM1;
}
function v14TryLatticeRgb255(p) {
  const r = Math.round(p[0] / V13_RGB_SCALE);
  const g = Math.round(p[1] / V13_RGB_SCALE);
  const b = Math.round(p[2] / V13_RGB_SCALE);
  if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
  if (Math.abs(p[0] - r * V13_RGB_SCALE) <= 1e-12 && Math.abs(p[1] - g * V13_RGB_SCALE) <= 1e-12 && Math.abs(p[2] - b * V13_RGB_SCALE) <= 1e-12) {
    return [r, g, b];
  }
  return null;
}
function v14CmpRgb(a, b) {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1;
  return 0;
}
function v14SortSmallInPlace(arr, len) {
  if (len === 3) {
    let a = arr[0], b = arr[1], c = arr[2];
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    if (b > c) {
      const t = b;
      b = c;
      c = t;
    }
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    arr[0] = a;
    arr[1] = b;
    arr[2] = c;
    return;
  }
  if (len === 2) {
    if (arr[0] > arr[1]) {
      const t = arr[0];
      arr[0] = arr[1];
      arr[1] = t;
    }
    return;
  }
  for (let i = 1; i < len; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > v) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = v;
  }
}
function v14EnumerateCellStates(t, n, obsCounts) {
  const K = t.length;
  const states = [];
  const cur = new Int32Array(K);
  const rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  let obsIdx = -1;
  function pushState(ways) {
    const sortedIds = new Int32Array(n);
    let pos = 0;
    let isObs = true;
    for (let u = 0; u < K; u++) {
      const c = cur[u];
      if (c !== obsCounts[u]) isObs = false;
      for (let r = 0; r < c; r++) sortedIds[pos++] = u;
    }
    if (isObs) obsIdx = states.length;
    states.push({ sortedIds, ways });
  }
  function dfs(k, left, ways) {
    if (k === K - 1) {
      if (left <= t[k]) {
        cur[k] = left;
        pushState(ways * v13BigComb(t[k], left));
      }
      return;
    }
    const minX = Math.max(0, left - rem[k + 1]);
    const maxX = Math.min(t[k], left);
    for (let x = minX; x <= maxX; x++) {
      cur[k] = x;
      dfs(k + 1, left - x, ways * v13BigComb(t[k], x));
    }
  }
  dfs(0, n, 1n);
  return { states, obsIdx };
}
function v14BigRatioToNumber(num, den) {
  if (den <= 0n) return 1;
  if (num >= den) return 1;
  if (num <= 0n) return 0;
  return Number(num * 1000000000000000n / den) / 1e15;
}
function v15BigRatioToNumber(num, den) {
  if (den <= 0n) return 1;
  if (num >= den) return 1;
  if (num <= 0n) return 0;
  const bitLen = (v) => v <= 0n ? 0 : v.toString(2).length;
  const bNum = bitLen(num);
  const bDen = bitLen(den);
  const shift = Math.max(0, bDen - 53, bNum - 53);
  if (shift === 0) return Number(num) / Number(den);
  const extra = Math.max(0, 60 - (bNum - shift));
  const scaledNum = extra > 0 ? num << BigInt(extra) >> BigInt(shift) : num >> BigInt(shift);
  const scaledDen = den >> BigInt(shift);
  const res = Number(scaledNum) / Number(scaledDen) * Math.pow(2, -extra);
  return res > 0 ? Math.min(1, res) : Number.MIN_VALUE;
}
function exactBigRatioToDouble(num, den) {
  if (den <= 0n) return 1;
  if (num >= den) return 1;
  if (num <= 0n) return 0;
  const bNum = num.toString(2).length;
  const bDen = den.toString(2).length;
  let e = bNum - bDen;
  if (num << BigInt(-e) < den) e -= 1;
  if (e < -1075) return 0;
  const pShift = e >= -1022 ? 52 - e : 1074;
  const scaled = num << BigInt(pShift);
  let q = scaled / den;
  const rem = scaled % den;
  const twiceRem = rem << 1n;
  if (twiceRem > den || twiceRem === den && (q & 1n) === 1n) q += 1n;
  let val = Number(q);
  let remShift = pShift;
  while (remShift > 1022) {
    val *= 2 ** -1022;
    remShift -= 1022;
  }
  return val * 2 ** -remShift;
}
function v15CanonicalWideExcess(x, y) {
  const mapX = /* @__PURE__ */ new Map();
  const mapY = /* @__PURE__ */ new Map();
  for (let i = 0; i < x.length; i++) {
    const p = x[i];
    const k = `${p[0]},${p[1]},${p[2]}`;
    const cur = mapX.get(k);
    if (cur) cur.n++;
    else mapX.set(k, { c: p, n: 1 });
  }
  for (let j = 0; j < y.length; j++) {
    const p = y[j];
    const k = `${p[0]},${p[1]},${p[2]}`;
    const cur = mapY.get(k);
    if (cur) cur.n++;
    else mapY.set(k, { c: p, n: 1 });
  }
  const ux = Array.from(mapX.values()).sort((a, b) => v14CmpRgb(a.c, b.c));
  const uy = Array.from(mapY.values()).sort((a, b) => v14CmpRgb(a.c, b.c));
  let swap = ux.length > uy.length;
  if (ux.length === uy.length) {
    for (let i = 0; i < ux.length; i++) {
      const cmp = v14CmpRgb(ux[i].c, uy[i].c);
      if (cmp !== 0) {
        swap = cmp > 0;
        break;
      }
      if (ux[i].n !== uy[i].n) {
        swap = ux[i].n > uy[i].n;
        break;
      }
    }
  }
  const A = swap ? uy : ux;
  const B = swap ? ux : uy;
  let wide = 0;
  for (let i = 0; i < A.length; i++) {
    const a = A[i];
    for (let j = 0; j < B.length; j++) {
      const b = B[j];
      const sq = (a.c[0] - b.c[0]) ** 2 + (a.c[1] - b.c[1]) ** 2 + (a.c[2] - b.c[2]) ** 2;
      wide += a.n * b.n * (sq === 0 ? 1 : Math.exp(-sq / 4050));
    }
  }
  return Math.max(0, 0.8 - wide / (x.length * y.length));
}
function nominalDeductionWithCuts(pNumerator, pDenominator, cuts4000) {
  const num = BigInt(pNumerator);
  const den = BigInt(pDenominator);
  if (den <= 0n) return 0;
  const lhs = 4000n * num;
  let d = 0;
  for (let i = 0; i < cuts4000.length; i++) {
    if (lhs <= BigInt(cuts4000[i]) * den) d++;
    else break;
  }
  return d;
}
function nominalDeductionV14(pNumerator, pDenominator) {
  return nominalDeductionWithCuts(pNumerator, pDenominator, V14_CUTS_4000);
}
function nominalDeductionV15(pNumerator, pDenominator) {
  return nominalDeductionWithCuts(pNumerator, pDenominator, V15_CUTS_4000);
}
function nominalDeductionV16(pNumerator, pDenominator) {
  return nominalDeductionWithCuts(pNumerator, pDenominator, V16_CUTS_4000);
}
function v14SparseHingeStat(zW, zX, zD, zDR, zLD, zLC, zFC) {
  const wPos = zW > 0 ? zW : 0;
  const xPos = zX > 0 ? zX : 0;
  const dEx = Math.abs(zD) - V14_DISP_THRESH;
  const hD = dEx > 0 ? V14_DISP_SLOPE * dEx : 0;
  const drEx = Math.abs(zDR) - V14_RAND_THRESH;
  const hR = drEx > 0 ? V14_RAND_SLOPE * drEx : 0;
  const pair = Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC));
  const pEx = pair - V14_PAIR_THRESH;
  const hP = pEx > 0 ? V14_PAIR_SLOPE * pEx : 0;
  return Math.hypot(wPos, xPos, hD, hR, hP);
}
function sparseHingeExactV14ToV16(qIn, rIn, version, options) {
  const isV15 = version === "standard60-v15";
  const isV16 = version === "standard60-v16";
  const useCanonicalIncomplete = isV15 || isV16;
  initV14LatticeLuts();
  const rawActive = [];
  for (let si = 0; si < STANDARD_KEYS.length; si++) {
    const key = STANDARD_KEYS[si];
    const xRaw = qIn[key]?.rgb_arr;
    const yRaw = rIn[key]?.rgb_arr;
    if (!xRaw || !yRaw) continue;
    const x = [];
    for (let i = 0; i < xRaw.length; i++) {
      const p = xRaw[i];
      if (v13IsFiniteRgb(p)) x.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
    }
    const y = [];
    for (let j = 0; j < yRaw.length; j++) {
      const p = yRaw[j];
      if (v13IsFiniteRgb(p)) y.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
    }
    if (x.length < 2 || y.length < 2) continue;
    rawActive.push({ stdIdx: si, x, y });
  }
  const M = rawActive.length;
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    let sumEx = 0;
    for (let c = 0; c < M; c++) {
      sumEx += useCanonicalIncomplete ? v15CanonicalWideExcess(rawActive[c].x, rawActive[c].y) : v13WideExcess(rawActive[c].x, rawActive[c].y);
    }
    return {
      version,
      pairedCells: M,
      meanExcess: M > 0 ? sumEx / M : 0,
      ceiling,
      reason: "coverage",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: 0,
      crossZ: 0,
      dispZ: 0,
      dispRandZ: 0,
      pairNormZ: 0
    };
  }
  let sumQ = 0;
  let sumR = 0;
  for (let c = 0; c < M; c++) {
    sumQ += rawActive[c].x.length;
    sumR += rawActive[c].y.length;
  }
  let swapSides = false;
  if (sumQ !== sumR) {
    swapSides = sumQ > sumR;
  } else {
    let depthCmp = 0;
    for (let c = 0; c < M; c++) {
      if (rawActive[c].x.length !== rawActive[c].y.length) {
        depthCmp = rawActive[c].x.length > rawActive[c].y.length ? 1 : -1;
        break;
      }
    }
    if (depthCmp !== 0) {
      swapSides = depthCmp > 0;
    } else {
      for (let c = 0; c < M; c++) {
        const sx = [...rawActive[c].x].sort(v14CmpRgb);
        const sy = [...rawActive[c].y].sort(v14CmpRgb);
        let cmp = 0;
        for (let i = 0; i < sx.length; i++) {
          cmp = v14CmpRgb(sx[i], sy[i]);
          if (cmp !== 0) break;
        }
        if (cmp !== 0) {
          swapSides = cmp > 0;
          break;
        }
      }
    }
  }
  if (swapSides) {
    for (let c = 0; c < M; c++) {
      const tmp = rawActive[c].x;
      rawActive[c].x = rawActive[c].y;
      rawActive[c].y = tmp;
    }
  }
  const colorKeyMap = /* @__PURE__ */ new Map();
  for (let c = 0; c < M; c++) {
    for (const p of rawActive[c].x) {
      const k = `${p[0]},${p[1]},${p[2]}`;
      if (!colorKeyMap.has(k)) colorKeyMap.set(k, p);
    }
    for (const p of rawActive[c].y) {
      const k = `${p[0]},${p[1]},${p[2]}`;
      if (!colorKeyMap.has(k)) colorKeyMap.set(k, p);
    }
  }
  const globalColors = Array.from(colorKeyMap.values()).sort(v14CmpRgb);
  const U = globalColors.length;
  const globalIdByKey = /* @__PURE__ */ new Map();
  const globalLat = new Array(U);
  for (let g2 = 0; g2 < U; g2++) {
    const p = globalColors[g2];
    globalIdByKey.set(`${p[0]},${p[1]},${p[2]}`, g2);
    globalLat[g2] = v14TryLatticeRgb255(p);
  }
  const msLut = v14MsLatticeLut;
  const msM1Lut = v14MsM1LatticeLut;
  const fineM1Lut = v14FineM1LatticeLut;
  const getMs = (ga, gb) => {
    if (ga === gb) return 1;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return msLut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    return 0.25 * (Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  };
  const getMsM1 = (ga, gb) => {
    if (ga === gb) return 0;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return msM1Lut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return 0.25 * (-1 + em1 + Math.expm1(-sq / 450) + Math.expm1(-sq / 4050));
  };
  const getFineM1 = (ga, gb) => {
    if (ga === gb) return 0;
    const la = globalLat[ga];
    const lb = globalLat[gb];
    if (la && lb) {
      const dr = la[0] - lb[0], dg = la[1] - lb[1], db = la[2] - lb[2];
      return fineM1Lut[dr * dr + dg * dg + db * db];
    }
    const a = globalColors[ga], b = globalColors[gb];
    const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    const em1 = sq < 700 ? Math.expm1(-sq / 18) : -1;
    return -0.5 + 0.5 * em1;
  };
  let sumExcess = 0;
  let sumVarW = 0;
  let sumVarD = 0;
  let sumVarDR = 0;
  const stdToActive = new Int32Array(20).fill(-1);
  const nonConstIndices = [];
  let exactTotalStates = 1;
  const cells = [];
  for (let c = 0; c < M; c++) {
    const rc = rawActive[c];
    stdToActive[rc.stdIdx] = c;
    const n = rc.x.length;
    const m = rc.y.length;
    const N = n + m;
    const s = N / (n * m);
    const isRand = STANDARD_RAND_FLAGS[rc.stdIdx];
    const qMap = /* @__PURE__ */ new Map();
    const rMap = /* @__PURE__ */ new Map();
    const unionSet = /* @__PURE__ */ new Set();
    for (let i = 0; i < n; i++) {
      const gid = globalIdByKey.get(`${rc.x[i][0]},${rc.x[i][1]},${rc.x[i][2]}`);
      qMap.set(gid, (qMap.get(gid) ?? 0) + 1);
      unionSet.add(gid);
    }
    for (let j = 0; j < m; j++) {
      const gid = globalIdByKey.get(`${rc.y[j][0]},${rc.y[j][1]},${rc.y[j][2]}`);
      rMap.set(gid, (rMap.get(gid) ?? 0) + 1);
      unionSet.add(gid);
    }
    const localGlobalIds = Int32Array.from(Array.from(unionSet).sort((a, b) => a - b));
    const Uc = localGlobalIds.length;
    const t = new Int32Array(Uc);
    const obsCounts = new Int32Array(Uc);
    const rCounts = new Int32Array(Uc);
    const obsSortedIds = new Int32Array(n);
    const poolLocalIds = new Int32Array(N);
    let obsPos = 0;
    let poolPos = 0;
    let anchor = 0;
    let anchorCount = -1;
    for (let u = 0; u < Uc; u++) {
      const gid = localGlobalIds[u];
      const qc = qMap.get(gid) ?? 0;
      const rcN = rMap.get(gid) ?? 0;
      const tot = qc + rcN;
      obsCounts[u] = qc;
      rCounts[u] = rcN;
      t[u] = tot;
      if (tot > anchorCount) {
        anchorCount = tot;
        anchor = u;
      }
      for (let k = 0; k < qc; k++) obsSortedIds[obsPos++] = u;
      for (let k = 0; k < tot; k++) poolLocalIds[poolPos++] = u;
    }
    let wideSum = 0;
    for (let u = 0; u < Uc; u++) {
      const qc = obsCounts[u];
      if (qc === 0) continue;
      const gu = localGlobalIds[u];
      const cu = globalColors[gu];
      for (let v = 0; v < Uc; v++) {
        const rcN = rCounts[v];
        if (rcN === 0) continue;
        const gv = localGlobalIds[v];
        if (gu === gv) {
          wideSum += qc * rcN;
        } else {
          const cv = globalColors[gv];
          const sq = (cu[0] - cv[0]) ** 2 + (cu[1] - cv[1]) ** 2 + (cu[2] - cv[2]) ** 2;
          wideSum += qc * rcN * Math.exp(-sq / 4050);
        }
      }
    }
    sumExcess += Math.max(0, 0.8 - wideSum / (n * m));
    const isConst = Uc === 1;
    const eFineScaled = new Float64Array(Uc * Uc);
    const rMsScaled = new Float64Array(Uc);
    const eMsScaled = new Float64Array(Uc * Uc);
    const cW = 2 * (1 / (n * (n - 1)) + 1 / (m * (m - 1)) + 2 / (n * m));
    const cDL = 2 * s;
    const cDF = 2 * (1 / (n * (n - 1)) - 1 / (m * (m - 1)));
    const hasQuadD = n !== m;
    if (!isConst) {
      nonConstIndices.push(c);
      if (exactTotalStates <= V14_EXACT_MAX_STATES) {
        const cellStates = v13CountBoundedCompositions(t, n, V14_EXACT_MAX_STATES + 1);
        const prod = exactTotalStates * cellStates;
        exactTotalStates = prod > V14_EXACT_MAX_STATES ? V14_EXACT_MAX_STATES + 1 : prod;
      }
      const kfM1 = new Float64Array(Uc * Uc);
      const kmM1 = new Float64Array(Uc * Uc);
      const rowF = new Float64Array(Uc);
      const rowM = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) {
        const gu = localGlobalIds[u];
        for (let v = u + 1; v < Uc; v++) {
          const gv = localGlobalIds[v];
          const vf = getFineM1(gu, gv);
          const vm = getMsM1(gu, gv);
          kfM1[u * Uc + v] = kfM1[v * Uc + u] = vf;
          kmM1[u * Uc + v] = kmM1[v * Uc + u] = vm;
          rowF[u] += t[v] * vf;
          rowF[v] += t[u] * vf;
          rowM[u] += t[v] * vm;
          rowM[v] += t[u] * vm;
        }
      }
      let sumRowF = 0, sumRowM = 0;
      for (let u = 0; u < Uc; u++) {
        sumRowF += t[u] * rowF[u];
        sumRowM += t[u] * rowM[u];
      }
      const gF = sumRowF / (N * (N - 1));
      const gM = sumRowM / (N * (N - 1));
      const rF = new Float64Array(Uc);
      const rM = new Float64Array(Uc);
      for (let u = 0; u < Uc; u++) {
        rF[u] = (rowF[u] - (N - 1) * gF) / (N - 2);
        rM[u] = (rowM[u] - (N - 1) * gM) / (N - 2);
        rMsScaled[u] = cDL * rM[u];
      }
      let sumF2 = 0, sumM2 = 0, sumRL2 = 0;
      for (let u = 0; u < Uc; u++) {
        sumRL2 += t[u] * rM[u] * rM[u];
        const eFuu = -gF - 2 * rF[u];
        const eMuu = -gM - 2 * rM[u];
        eFineScaled[u * Uc + u] = cW * eFuu;
        eMsScaled[u * Uc + u] = cDF * eMuu;
        const diagPairs = t[u] * (t[u] - 1) * 0.5;
        sumF2 += diagPairs * eFuu * eFuu;
        sumM2 += diagPairs * eMuu * eMuu;
        for (let v = u + 1; v < Uc; v++) {
          const eFuv = kfM1[u * Uc + v] - gF - rF[u] - rF[v];
          const eMuv = kmM1[u * Uc + v] - gM - rM[u] - rM[v];
          eFineScaled[u * Uc + v] = eFineScaled[v * Uc + u] = cW * eFuv;
          eMsScaled[u * Uc + v] = eMsScaled[v * Uc + u] = cDF * eMuv;
          const offPairs = t[u] * t[v];
          sumF2 += offPairs * eFuv * eFuv;
          sumM2 += offPairs * eMuv * eMuv;
        }
      }
      const vFCoeff = n * (n - 1) * m * (m - 1) / (N * (N - 1) * (N - 2) * (N - 3));
      const vLCoeff = n * m / (N * (N - 1));
      sumVarW += cW * cW * vFCoeff * sumF2;
      const vD = cDL * cDL * vLCoeff * sumRL2 + (hasQuadD ? cDF * cDF * vFCoeff * sumM2 : 0);
      sumVarD += vD;
      if (isRand) sumVarDR += vD;
    }
    cells.push({
      n,
      m,
      N,
      s,
      isRand,
      isConst,
      Uc,
      localGlobalIds,
      t,
      obsCounts,
      obsSortedIds,
      poolLocalIds,
      anchor,
      eFineScaled,
      rMsScaled,
      eMsScaled,
      hasQuadD,
      comb3: n === 3 ? getV13Comb3(N) : null,
      comb2: n === 2 ? getV13Comb2(N) : null
    });
  }
  const meanExcess = sumExcess / M;
  if (nonConstIndices.length === 0) {
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason: "color",
      method: "exact-histogram",
      seed: null,
      permutations: 1,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: 0,
      crossZ: 0,
      dispZ: 0,
      dispRandZ: 0,
      pairNormZ: 0
    };
  }
  const langPairSet = /* @__PURE__ */ new Set();
  for (const [sa, sb] of STANDARD_LANG_IDX_PAIRS) {
    const ai = stdToActive[sa];
    const bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    langPairSet.add(Math.min(ai, bi) * 32 + Math.max(ai, bi));
  }
  let sumVarX = 0;
  let sumVarLD = 0;
  const crossBlocks = [];
  for (let ia = 0; ia < nonConstIndices.length; ia++) {
    const a = nonConstIndices[ia];
    const ca = cells[a];
    const Ua = ca.Uc;
    const ga0 = ca.localGlobalIds[ca.anchor];
    for (let ib = ia + 1; ib < nonConstIndices.length; ib++) {
      const b = nonConstIndices[ib];
      const cb = cells[b];
      const Ub = cb.Uc;
      const gb0 = cb.localGlobalIds[cb.anchor];
      const k00 = getMs(ga0, gb0);
      const kAnchorA = new Float64Array(Ua);
      const kAnchorB = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) kAnchorA[u] = getMs(ca.localGlobalIds[u], gb0);
      for (let v = 0; v < Ub; v++) kAnchorB[v] = getMs(ga0, cb.localGlobalIds[v]);
      const Kp = new Float64Array(Ua * Ub);
      const rowMean = new Float64Array(Ua);
      const colMean = new Float64Array(Ub);
      for (let u = 0; u < Ua; u++) {
        const gu = ca.localGlobalIds[u];
        const ku0 = kAnchorA[u];
        const ro = u * Ub;
        let rs = 0;
        for (let v = 0; v < Ub; v++) {
          const val = getMs(gu, cb.localGlobalIds[v]) - ku0 - (kAnchorB[v] - k00);
          Kp[ro + v] = val;
          rs += cb.t[v] * val;
          colMean[v] += ca.t[u] * val;
        }
        rowMean[u] = rs / cb.N;
      }
      let grand = 0;
      for (let u = 0; u < Ua; u++) grand += ca.t[u] * rowMean[u];
      grand /= ca.N;
      for (let v = 0; v < Ub; v++) colMean[v] /= ca.N;
      const S = new Float64Array(Ua * Ub);
      const sProd = ca.s * cb.s;
      let frob2 = 0;
      for (let u = 0; u < Ua; u++) {
        const ro = u * Ub;
        const rm = rowMean[u];
        const tau = ca.t[u];
        for (let v = 0; v < Ub; v++) {
          const cVal = Kp[ro + v] - rm - colMean[v] + grand;
          S[ro + v] = sProd * cVal;
          frob2 += tau * cb.t[v] * cVal * cVal;
        }
      }
      const vDot = sProd / ((ca.N - 1) * (cb.N - 1)) * frob2;
      const isLangPair = langPairSet.has(a * 32 + b);
      sumVarX += vDot;
      if (isLangPair) sumVarLD += vDot;
      crossBlocks.push({ a, b, Ub, isLangPair, S });
    }
  }
  function buildConsPair(a, b) {
    const ca = cells[a];
    const cb = cells[b];
    if (ca.isConst && cb.isConst) return null;
    const Ua = ca.Uc;
    const Ub = cb.Uc;
    const matchA = new Int32Array(Ua).fill(-1);
    const matchB = new Int32Array(Ub).fill(-1);
    let iu = 0, iv = 0;
    while (iu < Ua && iv < Ub) {
      const gu = ca.localGlobalIds[iu];
      const gv = cb.localGlobalIds[iv];
      if (gu === gv) {
        matchA[iu] = iv;
        matchB[iv] = iu;
        iu++;
        iv++;
      } else if (gu < gv) iu++;
      else iv++;
    }
    let kMean = 0;
    for (let u = 0; u < Ua; u++) {
      const mv = matchA[u];
      if (mv >= 0) kMean += ca.t[u] / ca.N * (cb.t[mv] / cb.N);
    }
    const alpha = new Float64Array(Ua);
    const beta = new Float64Array(Ub);
    const sAlpha = new Float64Array(Ua);
    const sBeta = new Float64Array(Ub);
    let sumA2 = 0, sumB2 = 0;
    for (let u = 0; u < Ua; u++) {
      const mv = matchA[u];
      const al = (mv >= 0 ? cb.t[mv] / cb.N : 0) - kMean;
      alpha[u] = al;
      sAlpha[u] = ca.s * al;
      sumA2 += ca.t[u] * al * al;
    }
    for (let v = 0; v < Ub; v++) {
      const mu = matchB[v];
      const be = (mu >= 0 ? ca.t[mu] / ca.N : 0) - kMean;
      beta[v] = be;
      sBeta[v] = cb.s * be;
      sumB2 += cb.t[v] * be * be;
    }
    const coeff = 1 / (ca.n * cb.n) - 1 / (ca.m * cb.m);
    const hasQuad = coeff !== 0 && !ca.isConst && !cb.isConst;
    let qC = null;
    let frob2 = 0;
    if (hasQuad) {
      qC = new Float64Array(Ua * Ub);
      for (let u = 0; u < Ua; u++) {
        const mv = matchA[u];
        const ro = u * Ub;
        const al = alpha[u];
        const tau = ca.t[u];
        for (let v = 0; v < Ub; v++) {
          const cVal = (mv === v ? 1 : 0) - kMean - al - beta[v];
          qC[ro + v] = coeff * cVal;
          frob2 += tau * cb.t[v] * cVal * cVal;
        }
      }
    }
    const cA = ca.N / (ca.n * ca.m * (ca.N - 1));
    const cB = cb.N / (cb.n * cb.m * (cb.N - 1));
    const vA = ca.n * ca.m / (ca.N * (ca.N - 1));
    const vB = cb.n * cb.m / (cb.N * (cb.N - 1));
    const vDel = cA * sumA2 + cB * sumB2 + (hasQuad ? coeff * coeff * vA * vB * frob2 : 0);
    if (vDel <= 0) return null;
    return { pair: { a, b, Ub, sAlpha, sBeta, hasQuad, qC }, vDel };
  }
  let sumVarLC = 0;
  let sumVarFC = 0;
  const langConsPairs = [];
  const fmtConsPairs = [];
  for (const [sa, sb] of STANDARD_LANG_IDX_PAIRS) {
    const ai = stdToActive[sa], bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    const built = buildConsPair(ai, bi);
    if (built) {
      langConsPairs.push(built.pair);
      sumVarLC += built.vDel;
    }
  }
  for (const [sa, sb] of STANDARD_FMT_IDX_PAIRS) {
    const ai = stdToActive[sa], bi = stdToActive[sb];
    if (ai < 0 || bi < 0) continue;
    const built = buildConsPair(ai, bi);
    if (built) {
      fmtConsPairs.push(built.pair);
      sumVarFC += built.vDel;
    }
  }
  const sdW = sumVarW > 1e-18 ? Math.sqrt(sumVarW) : 0;
  const sdX = sumVarX > 1e-18 ? Math.sqrt(sumVarX) : 0;
  const sdD = sumVarD > 1e-18 ? Math.sqrt(sumVarD) : 0;
  const sdDR = sumVarDR > 1e-18 ? Math.sqrt(sumVarDR) : 0;
  const sdLD = sumVarLD > 1e-18 ? Math.sqrt(sumVarLD) : 0;
  const sdLC = sumVarLC > 1e-18 ? Math.sqrt(sumVarLC) : 0;
  const sdFC = sumVarFC > 1e-18 ? Math.sqrt(sumVarFC) : 0;
  function evalZAndStat(picked) {
    let sW = 0, sD = 0, sDR = 0;
    for (let k = 0; k < nonConstIndices.length; k++) {
      const c = nonConstIndices[k];
      const cell = cells[c];
      const p = picked[c];
      const n = cell.n;
      const Uc = cell.Uc;
      const eF = cell.eFineScaled;
      const rM = cell.rMsScaled;
      let lM = 0, fF = 0;
      if (n === 3) {
        const p0 = p[0], p1 = p[1], p2 = p[2];
        lM = rM[p0] + rM[p1] + rM[p2];
        fF = eF[p0 * Uc + p1] + eF[p0 * Uc + p2] + eF[p1 * Uc + p2];
        if (cell.hasQuadD) {
          const eM = cell.eMsScaled;
          lM += eM[p0 * Uc + p1] + eM[p0 * Uc + p2] + eM[p1 * Uc + p2];
        }
      } else if (n === 2) {
        const p0 = p[0], p1 = p[1];
        lM = rM[p0] + rM[p1];
        fF = eF[p0 * Uc + p1];
        if (cell.hasQuadD) lM += cell.eMsScaled[p0 * Uc + p1];
      } else {
        const eM = cell.eMsScaled;
        const qD = cell.hasQuadD;
        for (let i = 0; i < n; i++) {
          const pi = p[i];
          lM += rM[pi];
          const ro = pi * Uc;
          for (let j = i + 1; j < n; j++) {
            const pj = p[j];
            fF += eF[ro + pj];
            if (qD) lM += eM[ro + pj];
          }
        }
      }
      sW += fF;
      sD += lM;
      if (cell.isRand) sDR += lM;
    }
    let sX = 0, sLD = 0;
    for (let k = 0; k < crossBlocks.length; k++) {
      const blk = crossBlocks[k];
      const pa = picked[blk.a], pb = picked[blk.b];
      const na = pa.length, nb = pb.length, Ub = blk.Ub, S = blk.S;
      let dot = 0;
      if (na === 3 && nb === 3) {
        const b0 = pb[0], b1 = pb[1], b2 = pb[2];
        const r0 = pa[0] * Ub, r1 = pa[1] * Ub, r2 = pa[2] * Ub;
        dot = S[r0 + b0] + S[r0 + b1] + S[r0 + b2] + S[r1 + b0] + S[r1 + b1] + S[r1 + b2] + S[r2 + b0] + S[r2 + b1] + S[r2 + b2];
      } else {
        for (let i = 0; i < na; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < nb; j++) dot += S[ro + pb[j]];
        }
      }
      sX += dot;
      if (blk.isLangPair) sLD += dot;
    }
    let sLC = 0;
    for (let k = 0; k < langConsPairs.length; k++) {
      const cp = langConsPairs[k];
      const pa = picked[cp.a], pb = picked[cp.b];
      let val = 0;
      for (let i = 0; i < pa.length; i++) val += cp.sAlpha[pa[i]];
      for (let j = 0; j < pb.length; j++) val += cp.sBeta[pb[j]];
      if (cp.hasQuad) {
        const qC = cp.qC, Ub = cp.Ub;
        for (let i = 0; i < pa.length; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < pb.length; j++) val += qC[ro + pb[j]];
        }
      }
      sLC += val;
    }
    let sFC = 0;
    for (let k = 0; k < fmtConsPairs.length; k++) {
      const cp = fmtConsPairs[k];
      const pa = picked[cp.a], pb = picked[cp.b];
      let val = 0;
      for (let i = 0; i < pa.length; i++) val += cp.sAlpha[pa[i]];
      for (let j = 0; j < pb.length; j++) val += cp.sBeta[pb[j]];
      if (cp.hasQuad) {
        const qC = cp.qC, Ub = cp.Ub;
        for (let i = 0; i < pa.length; i++) {
          const ro = pa[i] * Ub;
          for (let j = 0; j < pb.length; j++) val += qC[ro + pb[j]];
        }
      }
      sFC += val;
    }
    const zW = sdW > 0 ? sW / sdW : 0;
    const zX = sdX > 0 ? sX / sdX : 0;
    const zD = sdD > 0 ? sD / sdD : 0;
    const zDR = sdDR > 0 ? sDR / sdDR : 0;
    const zLD = sdLD > 0 ? sLD / sdLD : 0;
    const zLC = sdLC > 0 ? sLC / sdLC : 0;
    const zFC = sdFC > 0 ? sFC / sdFC : 0;
    return {
      zW,
      zX,
      zD,
      zDR,
      pairNormZ: Math.hypot(zLD > 0 ? zLD : 0, Math.abs(zFC), Math.abs(zLC)),
      stat: v14SparseHingeStat(zW, zX, zD, zDR, zLD, zLC, zFC)
    };
  }
  const obsPicked = cells.map((c) => c.obsSortedIds);
  const obs = evalZAndStat(obsPicked);
  const obsT = obs.stat;
  const reason = obs.zW >= obs.zX ? "exact" : "color";
  if (exactTotalStates <= V14_EXACT_MAX_STATES) {
    const ncStates = nonConstIndices.map((c) => v14EnumerateCellStates(cells[c].t, cells[c].n, cells[c].obsCounts));
    let expectedWeight = 1n;
    let constWeight = 1n;
    for (let c = 0; c < M; c++) {
      const cw = v13BigComb(cells[c].N, cells[c].n);
      expectedWeight *= cw;
      if (cells[c].isConst) constWeight *= cw;
    }
    const curPicked = cells.map((c) => c.obsSortedIds);
    let totalWeight = 0n;
    let geWeight = 0n;
    let observedFound = false;
    let observedWeight = 0n;
    const dfs = (idx, wAcc, isObsSoFar) => {
      if (idx === nonConstIndices.length) {
        totalWeight += wAcc;
        if (isObsSoFar) {
          observedFound = true;
          observedWeight = wAcc;
          geWeight += wAcc;
          return;
        }
        if (evalZAndStat(curPicked).stat >= obsT - 1e-12) geWeight += wAcc;
        return;
      }
      const c = nonConstIndices[idx];
      const stInfo = ncStates[idx];
      const states = stInfo.states;
      for (let s = 0; s < states.length; s++) {
        curPicked[c] = states[s].sortedIds;
        dfs(idx + 1, wAcc * states[s].ways, isObsSoFar && s === stInfo.obsIdx);
      }
    };
    dfs(0, constWeight, true);
    if (totalWeight !== expectedWeight || !observedFound || geWeight < observedWeight || geWeight > totalWeight) {
      throw new Error("standard60-v14 exact-histogram invariant violation");
    }
    let pNumerator = "1";
    let pDenominator = "1";
    let omnibusP = 1;
    if (obsT > 1e-12) {
      const g2 = v13BigGcd(geWeight, totalWeight);
      const rNum2 = geWeight / g2;
      const rDen2 = totalWeight / g2;
      pNumerator = rNum2.toString();
      pDenominator = rDen2.toString();
      omnibusP = isV16 ? exactBigRatioToDouble(rNum2, rDen2) : isV15 ? v15BigRatioToNumber(rNum2, rDen2) : v14BigRatioToNumber(rNum2, rDen2);
    }
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason,
      method: "exact-histogram",
      seed: null,
      permutations: exactTotalStates,
      pNumerator,
      pDenominator,
      omnibusP,
      statScore: obsT,
      withinZ: obs.zW,
      crossZ: obs.zX,
      dispZ: Math.abs(obs.zD),
      dispRandZ: Math.abs(obs.zDR),
      pairNormZ: obs.pairNormZ
    };
  }
  const B = options?.permutations ?? (isV16 ? V16_PERMUTATIONS : V14_PERMUTATIONS);
  const seed = options?.seed !== void 0 ? options.seed >>> 0 || 1 : v13IndependentSeed();
  if (obsT <= 1e-12) {
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason,
      method: "mc-stratified",
      seed,
      permutations: B,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      statScore: 0,
      withinZ: obs.zW,
      crossZ: obs.zX,
      dispZ: Math.abs(obs.zD),
      dispRandZ: Math.abs(obs.zDR),
      pairNormZ: obs.pairNormZ
    };
  }
  if (isV16) {
    const hStop = Math.floor(B / 8) + 1;
    const obsThresh = obsT - 1e-12;
    const allN3 = cells.every((c) => c.n === 3);
    let sm = seed >>> 0 || 1;
    const splitMix = () => {
      sm = sm + 2654435769 >>> 0;
      let z = sm;
      z = Math.imul(z ^ z >>> 16, 2246822507) >>> 0;
      z = Math.imul(z ^ z >>> 13, 3266489909) >>> 0;
      return (z ^ z >>> 16) >>> 0;
    };
    let s0 = splitMix(), s1 = splitMix(), s2 = splitMix(), s3 = splitMix();
    const randBelowFast = (bound, thresh) => {
      while (true) {
        const t = Math.imul(s1, 5) >>> 0;
        const r = Math.imul((t << 7 | t >>> 25) >>> 0, 9) >>> 0;
        const u = s1 << 9 >>> 0;
        s2 ^= s0;
        s3 ^= s1;
        s1 ^= s2;
        s0 ^= s3;
        s2 ^= u;
        s3 = (s3 << 11 | s3 >>> 21) >>> 0;
        if (r >= thresh) return r % bound;
      }
    };
    let exceed = 0;
    let executed = B;
    if (allN3) {
      const pk3 = new Int32Array(M * 3);
      for (let c = 0; c < M; c++) {
        const obsIds = cells[c].obsSortedIds;
        pk3[c * 3] = obsIds[0];
        pk3[c * 3 + 1] = obsIds[1];
        pk3[c * 3 + 2] = obsIds[2];
      }
      const nNC = nonConstIndices.length;
      const ncBase3 = new Int32Array(nNC);
      const ncUc = new Int32Array(nNC);
      const ncRand = new Uint8Array(nNC);
      const ncHasQuad = new Uint8Array(nNC);
      const ncCount = new Int32Array(nNC);
      const ncThresh = new Uint32Array(nNC);
      const ncCombA = new Array(nNC);
      const ncCombB = new Array(nNC);
      const ncCombC = new Array(nNC);
      const ncPoolIds = new Array(nNC);
      const ncPools = new Array(nNC);
      const ncN = new Int32Array(nNC);
      const ncROff = new Int32Array(nNC);
      const ncEOff = new Int32Array(nNC);
      let totR = 0, totE = 0;
      for (let k = 0; k < nNC; k++) {
        const c = nonConstIndices[k];
        const cell = cells[c];
        ncBase3[k] = c * 3;
        ncUc[k] = cell.Uc;
        ncRand[k] = cell.isRand ? 1 : 0;
        ncHasQuad[k] = cell.hasQuadD ? 1 : 0;
        ncPoolIds[k] = cell.poolLocalIds;
        ncN[k] = cell.N;
        if (cell.comb3) {
          ncCount[k] = cell.comb3.count;
          ncThresh[k] = (4294967296 - cell.comb3.count) % cell.comb3.count;
          ncCombA[k] = cell.comb3.a;
          ncCombB[k] = cell.comb3.b;
          ncCombC[k] = cell.comb3.c;
          ncPools[k] = null;
        } else {
          ncCount[k] = 0;
          ncThresh[k] = 0;
          ncPools[k] = Int32Array.from({ length: cell.N }, (_, i) => i);
        }
        ncROff[k] = totR;
        totR += cell.Uc;
        ncEOff[k] = totE;
        totE += cell.Uc * cell.Uc;
      }
      const flatR = new Float64Array(totR);
      const flatEF = new Float64Array(totE);
      const flatEM = new Float64Array(totE);
      for (let k = 0; k < nNC; k++) {
        const cell = cells[nonConstIndices[k]];
        flatR.set(cell.rMsScaled, ncROff[k]);
        flatEF.set(cell.eFineScaled, ncEOff[k]);
        if (cell.hasQuadD) flatEM.set(cell.eMsScaled, ncEOff[k]);
      }
      const nCB = crossBlocks.length;
      const cbA3 = new Int32Array(nCB);
      const cbB3 = new Int32Array(nCB);
      const cbUb = new Int32Array(nCB);
      const cbLang = new Uint8Array(nCB);
      const cbOff = new Int32Array(nCB);
      let totS = 0;
      for (let k = 0; k < nCB; k++) {
        const blk = crossBlocks[k];
        cbA3[k] = blk.a * 3;
        cbB3[k] = blk.b * 3;
        cbUb[k] = blk.Ub;
        cbLang[k] = blk.isLangPair ? 1 : 0;
        cbOff[k] = totS;
        totS += blk.S.length;
      }
      const flatS = new Float64Array(totS);
      for (let k = 0; k < nCB; k++) flatS.set(crossBlocks[k].S, cbOff[k]);
      const nLC = langConsPairs.length;
      const nFC = fmtConsPairs.length;
      for (let b = 0; b < B; b++) {
        for (let k = 0; k < nNC; k++) {
          const base = ncBase3[k];
          const poolIds = ncPoolIds[k];
          const cnt = ncCount[k];
          if (cnt > 0) {
            const r = randBelowFast(cnt, ncThresh[k]);
            pk3[base] = poolIds[ncCombA[k][r]];
            pk3[base + 1] = poolIds[ncCombB[k][r]];
            pk3[base + 2] = poolIds[ncCombC[k][r]];
          } else {
            const pool = ncPools[k];
            const N = ncN[k];
            for (let i = 0; i < 3; i++) {
              const span = N - i;
              const j = i + randBelowFast(span, (4294967296 - span) % span);
              const tmp = pool[i];
              pool[i] = pool[j];
              pool[j] = tmp;
              pk3[base + i] = poolIds[pool[i]];
            }
            let a0 = pk3[base], a1 = pk3[base + 1], a2 = pk3[base + 2];
            if (a1 < a0) {
              const t = a0;
              a0 = a1;
              a1 = t;
            }
            if (a2 < a1) {
              const t = a1;
              a1 = a2;
              a2 = t;
              if (a1 < a0) {
                const t2 = a0;
                a0 = a1;
                a1 = t2;
              }
            }
            pk3[base] = a0;
            pk3[base + 1] = a1;
            pk3[base + 2] = a2;
          }
        }
        let sW = 0, sD = 0, sDR = 0;
        for (let k = 0; k < nNC; k++) {
          const base = ncBase3[k];
          const p0 = pk3[base], p1 = pk3[base + 1], p2 = pk3[base + 2];
          const rOff = ncROff[k];
          const eOff = ncEOff[k];
          const Uc = ncUc[k];
          let lM = flatR[rOff + p0] + flatR[rOff + p1] + flatR[rOff + p2];
          const i01 = eOff + p0 * Uc + p1;
          const i02 = eOff + p0 * Uc + p2;
          const i12 = eOff + p1 * Uc + p2;
          const fF = flatEF[i01] + flatEF[i02] + flatEF[i12];
          if (ncHasQuad[k]) lM += flatEM[i01] + flatEM[i02] + flatEM[i12];
          sW += fF;
          sD += lM;
          if (ncRand[k]) sDR += lM;
        }
        let sX = 0, sLD = 0;
        for (let k = 0; k < nCB; k++) {
          const a3 = cbA3[k], b3 = cbB3[k], Ub = cbUb[k], off = cbOff[k];
          const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
          const r0 = off + pk3[a3] * Ub;
          const r1 = off + pk3[a3 + 1] * Ub;
          const r2 = off + pk3[a3 + 2] * Ub;
          const dot = flatS[r0 + b0] + flatS[r0 + b1] + flatS[r0 + b2] + flatS[r1 + b0] + flatS[r1 + b1] + flatS[r1 + b2] + flatS[r2 + b0] + flatS[r2 + b1] + flatS[r2 + b2];
          sX += dot;
          if (cbLang[k]) sLD += dot;
        }
        let sLC = 0;
        for (let k = 0; k < nLC; k++) {
          const cp = langConsPairs[k];
          const a3 = cp.a * 3, b3 = cp.b * 3;
          const a0 = pk3[a3], a1 = pk3[a3 + 1], a2 = pk3[a3 + 2];
          const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
          const sA = cp.sAlpha, sB = cp.sBeta;
          let val = sA[a0] + sA[a1] + sA[a2] + sB[b0] + sB[b1] + sB[b2];
          if (cp.hasQuad) {
            const qC = cp.qC, Ub = cp.Ub;
            const r0 = a0 * Ub, r1 = a1 * Ub, r2 = a2 * Ub;
            val += qC[r0 + b0];
            val += qC[r0 + b1];
            val += qC[r0 + b2];
            val += qC[r1 + b0];
            val += qC[r1 + b1];
            val += qC[r1 + b2];
            val += qC[r2 + b0];
            val += qC[r2 + b1];
            val += qC[r2 + b2];
          }
          sLC += val;
        }
        let sFC = 0;
        for (let k = 0; k < nFC; k++) {
          const cp = fmtConsPairs[k];
          const a3 = cp.a * 3, b3 = cp.b * 3;
          const a0 = pk3[a3], a1 = pk3[a3 + 1], a2 = pk3[a3 + 2];
          const b0 = pk3[b3], b1 = pk3[b3 + 1], b2 = pk3[b3 + 2];
          const sA = cp.sAlpha, sB = cp.sBeta;
          let val = sA[a0] + sA[a1] + sA[a2] + sB[b0] + sB[b1] + sB[b2];
          if (cp.hasQuad) {
            const qC = cp.qC, Ub = cp.Ub;
            const r0 = a0 * Ub, r1 = a1 * Ub, r2 = a2 * Ub;
            val += qC[r0 + b0];
            val += qC[r0 + b1];
            val += qC[r0 + b2];
            val += qC[r1 + b0];
            val += qC[r1 + b1];
            val += qC[r1 + b2];
            val += qC[r2 + b0];
            val += qC[r2 + b1];
            val += qC[r2 + b2];
          }
          sFC += val;
        }
        const zW = sdW > 0 ? sW / sdW : 0;
        const zX = sdX > 0 ? sX / sdX : 0;
        const zD = sdD > 0 ? sD / sdD : 0;
        const zDR = sdDR > 0 ? sDR / sdDR : 0;
        const zLD = sdLD > 0 ? sLD / sdLD : 0;
        const zLC = sdLC > 0 ? sLC / sdLC : 0;
        const zFC = sdFC > 0 ? sFC / sdFC : 0;
        if (v14SparseHingeStat(zW, zX, zD, zDR, zLD, zLC, zFC) >= obsThresh) {
          exceed++;
          if (exceed === hStop) {
            executed = b + 1;
            break;
          }
        }
      }
    } else {
      const workPicked2 = cells.map((c) => c.obsSortedIds.slice());
      const pools2 = cells.map((c) => Int32Array.from({ length: c.N }, (_, i) => i));
      for (let b = 0; b < B; b++) {
        for (let idx = 0; idx < nonConstIndices.length; idx++) {
          const c = nonConstIndices[idx];
          const cell = cells[c];
          const pk = workPicked2[c];
          const poolIds = cell.poolLocalIds;
          if (cell.comb3) {
            const cnt = cell.comb3.count;
            const r = randBelowFast(cnt, (4294967296 - cnt) % cnt);
            pk[0] = poolIds[cell.comb3.a[r]];
            pk[1] = poolIds[cell.comb3.b[r]];
            pk[2] = poolIds[cell.comb3.c[r]];
          } else if (cell.comb2) {
            const cnt = cell.comb2.count;
            const r = randBelowFast(cnt, (4294967296 - cnt) % cnt);
            pk[0] = poolIds[cell.comb2.a[r]];
            pk[1] = poolIds[cell.comb2.b[r]];
          } else {
            const pool = pools2[c];
            const N = cell.N;
            const n = cell.n;
            for (let i = 0; i < n; i++) {
              const span = N - i;
              const j = i + randBelowFast(span, (4294967296 - span) % span);
              const tmp = pool[i];
              pool[i] = pool[j];
              pool[j] = tmp;
              pk[i] = poolIds[pool[i]];
            }
            v14SortSmallInPlace(pk, n);
          }
        }
        if (evalZAndStat(workPicked2).stat >= obsThresh) {
          exceed++;
          if (exceed === hStop) {
            executed = b + 1;
            break;
          }
        }
      }
    }
    const stoppedEarly = exceed === hStop;
    const num2 = BigInt(stoppedEarly ? hStop : exceed + 1);
    const den2 = BigInt(stoppedEarly ? executed : B + 1);
    const g2 = v13BigGcd(num2, den2);
    const rNum2 = num2 / g2;
    const rDen2 = den2 / g2;
    return {
      version,
      pairedCells: M,
      meanExcess,
      ceiling,
      reason,
      method: "mc-stratified",
      seed,
      permutations: executed,
      pNumerator: rNum2.toString(),
      pDenominator: rDen2.toString(),
      omnibusP: exactBigRatioToDouble(rNum2, rDen2),
      statScore: obsT,
      withinZ: obs.zW,
      crossZ: obs.zX,
      dispZ: Math.abs(obs.zD),
      dispRandZ: Math.abs(obs.zDR),
      pairNormZ: obs.pairNormZ
    };
  }
  const { randBelow } = createV13Rng(seed);
  const workPicked = cells.map((c) => c.obsSortedIds.slice());
  const pools = cells.map((c) => Int32Array.from({ length: c.N }, (_, i) => i));
  let ge = 1;
  for (let b = 0; b < B; b++) {
    for (let idx = 0; idx < nonConstIndices.length; idx++) {
      const c = nonConstIndices[idx];
      const cell = cells[c];
      const pk = workPicked[c];
      const poolIds = cell.poolLocalIds;
      if (cell.comb3) {
        const r = randBelow(cell.comb3.count);
        pk[0] = poolIds[cell.comb3.a[r]];
        pk[1] = poolIds[cell.comb3.b[r]];
        pk[2] = poolIds[cell.comb3.c[r]];
      } else if (cell.comb2) {
        const r = randBelow(cell.comb2.count);
        pk[0] = poolIds[cell.comb2.a[r]];
        pk[1] = poolIds[cell.comb2.b[r]];
      } else {
        const pool = pools[c];
        const N = cell.N;
        const n = cell.n;
        for (let i = 0; i < n; i++) {
          const j = i + randBelow(N - i);
          const tmp = pool[i];
          pool[i] = pool[j];
          pool[j] = tmp;
          pk[i] = poolIds[pool[i]];
        }
        v14SortSmallInPlace(pk, n);
      }
    }
    if (evalZAndStat(workPicked).stat >= obsT - 1e-12) ge++;
  }
  const num = BigInt(ge);
  const den = BigInt(B + 1);
  const g = v13BigGcd(num, den);
  const rNum = num / g;
  const rDen = den / g;
  return {
    version,
    pairedCells: M,
    meanExcess,
    ceiling,
    reason,
    method: "mc-stratified",
    seed,
    permutations: B,
    pNumerator: rNum.toString(),
    pDenominator: rDen.toString(),
    omnibusP: ge / (B + 1),
    statScore: obsT,
    withinZ: obs.zW,
    crossZ: obs.zX,
    dispZ: Math.abs(obs.zD),
    dispRandZ: Math.abs(obs.zDR),
    pairNormZ: obs.pairNormZ
  };
}
var v13Rgb255Lut = null;
function getV13Rgb255Lut() {
  if (v13Rgb255Lut) return v13Rgb255Lut;
  const maxD2 = 3 * 255 * 255;
  const lut = new Float64Array(maxD2 + 1);
  lut[0] = 1;
  const scale2 = V13_RGB_SCALE * V13_RGB_SCALE;
  for (let d2 = 1; d2 <= maxD2; d2++) {
    const sq = d2 * scale2;
    const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
    lut[d2] = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
  }
  v13Rgb255Lut = lut;
  return lut;
}
var v13Comb3Cache = /* @__PURE__ */ new Map();
var v13Comb2Cache = /* @__PURE__ */ new Map();
function getV13Comb3(N) {
  if (N > 60) return null;
  let tbl = v13Comb3Cache.get(N);
  if (tbl) return tbl;
  const count = N * (N - 1) * (N - 2) / 6;
  const a = new Uint8Array(count);
  const b = new Uint8Array(count);
  const c = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 2; i++) {
    for (let j = i + 1; j < N - 1; j++) {
      for (let k = j + 1; k < N; k++) {
        a[idx] = i;
        b[idx] = j;
        c[idx] = k;
        idx++;
      }
    }
  }
  tbl = { count, a, b, c };
  v13Comb3Cache.set(N, tbl);
  return tbl;
}
function getV13Comb2(N) {
  if (N > 250) return null;
  let tbl = v13Comb2Cache.get(N);
  if (tbl) return tbl;
  const count = N * (N - 1) / 2;
  const a = new Uint8Array(count);
  const b = new Uint8Array(count);
  let idx = 0;
  for (let i = 0; i < N - 1; i++) {
    for (let j = i + 1; j < N; j++) {
      a[idx] = i;
      b[idx] = j;
      idx++;
    }
  }
  tbl = { count, a, b };
  v13Comb2Cache.set(N, tbl);
  return tbl;
}
function v13IndependentSeed() {
  const g = globalThis;
  if (g.crypto && typeof g.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    g.crypto.getRandomValues(buf);
    return buf[0] >>> 0 || 1;
  }
  return (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0 || 1;
}
function createV13Rng(seedInit) {
  let sm = seedInit >>> 0 || 1;
  const splitMix = () => {
    sm = sm + 2654435769 >>> 0;
    let z = sm;
    z = Math.imul(z ^ z >>> 16, 2246822507) >>> 0;
    z = Math.imul(z ^ z >>> 13, 3266489909) >>> 0;
    return (z ^ z >>> 16) >>> 0;
  };
  let s0 = splitMix(), s1 = splitMix(), s2 = splitMix(), s3 = splitMix();
  const nextU32 = () => {
    const t = Math.imul(s1, 5) >>> 0;
    const res = Math.imul((t << 7 | t >>> 25) >>> 0, 9) >>> 0;
    const u = s1 << 9 >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= u;
    s3 = (s3 << 11 | s3 >>> 21) >>> 0;
    return res;
  };
  const randBelow = (bound) => {
    const threshold = (4294967296 - bound) % bound;
    while (true) {
      const r = nextU32();
      if (r >= threshold) return r % bound;
    }
  };
  return { randBelow };
}
function v13NormalizeZero(x) {
  return x === 0 ? 0 : x;
}
function v13IsFiniteRgb(p) {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
}
function v13BigComb(n, k) {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let res = 1n;
  for (let i = 1; i <= k; i++) res = res * BigInt(n - k + i) / BigInt(i);
  return res;
}
function v13BigGcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}
function v13CountBoundedCompositions(t, n, limit) {
  const K = t.length;
  if (K <= 1) return 1;
  let dp = new Int32Array(n + 1);
  dp[0] = 1;
  for (let k = 0; k < K; k++) {
    const tk = t[k];
    const next = new Int32Array(n + 1);
    for (let s = 0; s <= n; s++) {
      const v = dp[s];
      if (v === 0) continue;
      const maxAdd = Math.min(tk, n - s);
      for (let a = 0; a <= maxAdd; a++) {
        next[s + a] += v;
        if (next[s + a] > limit) next[s + a] = limit + 1;
      }
    }
    dp = next;
  }
  return dp[n];
}
function v13EnumerateCellStatesBig(t, n) {
  const K = t.length;
  const out = [];
  const cur = new Int32Array(K);
  const rem = new Int32Array(K + 1);
  for (let k = K - 1; k >= 0; k--) rem[k] = rem[k + 1] + t[k];
  function dfs(k, left, ways) {
    if (k === K - 1) {
      if (left <= t[k]) {
        cur[k] = left;
        out.push({ counts: cur.slice(), ways: ways * v13BigComb(t[k], left) });
      }
      return;
    }
    const minT = Math.max(0, left - rem[k + 1]);
    const maxT = Math.min(t[k], left);
    for (let x = minT; x <= maxT; x++) {
      cur[k] = x;
      dfs(k + 1, left - x, ways * v13BigComb(t[k], x));
    }
  }
  dfs(0, n, 1n);
  return out;
}
function v13RankColDescToP(vals, order, outP, L) {
  for (let i2 = 0; i2 < L; i2++) order[i2] = i2;
  order.sort((i2, j) => vals[j] - vals[i2]);
  let i = 0;
  while (i < L) {
    let j = i;
    const v0 = vals[order[i]];
    while (j + 1 < L && Math.abs(vals[order[j + 1]] - v0) <= 1e-12) j++;
    const pVal = v0 > 1e-12 ? (j + 1) / L : 1;
    for (let t = i; t <= j; t++) outP[order[t]] = pVal;
    i = j + 1;
  }
}
function v13WideExcess(a, b) {
  let wide = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    for (let j = 0; j < b.length; j++) {
      const y = b[j];
      const sq = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      wide += Math.exp(-sq / 4050);
    }
  }
  return Math.max(0, 0.8 - wide / (a.length * b.length));
}
function nominalDeductionV13(pNumerator, pDenominator) {
  const num = BigInt(pNumerator);
  const den = BigInt(pDenominator);
  if (den <= 0n) return 0;
  const lhs = 4000n * num;
  let d = 0;
  for (let i = 0; i < V13_CUTS_4000.length; i++) {
    if (lhs <= BigInt(V13_CUTS_4000[i]) * den) d++;
  }
  return d;
}
function groupedPermutationOmnibusV13(qIn, rIn, options) {
  const activeOrig = [];
  const cleanQ = [];
  const cleanR = [];
  let sumQ = 0;
  let sumR = 0;
  let excess = 0;
  for (let c = 0; c < STANDARD_KEYS.length; c++) {
    const k = STANDARD_KEYS[c];
    const qaRaw = qIn[k]?.rgb_arr;
    const raRaw = rIn[k]?.rgb_arr;
    if (!qaRaw || !raRaw) continue;
    const qa = [];
    for (let i = 0; i < qaRaw.length; i++) {
      const p = qaRaw[i];
      if (v13IsFiniteRgb(p)) {
        qa.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
      }
    }
    const ra = [];
    for (let i = 0; i < raRaw.length; i++) {
      const p = raRaw[i];
      if (v13IsFiniteRgb(p)) {
        ra.push([v13NormalizeZero(p[0]), v13NormalizeZero(p[1]), v13NormalizeZero(p[2])]);
      }
    }
    if (qa.length < 2 || ra.length < 2) continue;
    activeOrig.push(c);
    cleanQ.push(qa);
    cleanR.push(ra);
    sumQ += qa.length;
    sumR += ra.length;
    excess += v13WideExcess(qa, ra);
  }
  const M = activeOrig.length;
  const meanExcess = excess / Math.max(1, M);
  const ceiling = M < 12 ? 79 : M < 16 ? 84 : 100;
  if (M < 16) {
    return {
      version: "standard60-v13",
      pairedCells: M,
      meanExcess,
      ceiling,
      reason: "coverage",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [1, 1, 1]
    };
  }
  let swapQR = sumQ > sumR;
  if (sumQ === sumR) {
    let decided = false;
    for (let a = 0; a < M; a++) {
      if (cleanQ[a].length !== cleanR[a].length) {
        swapQR = cleanQ[a].length > cleanR[a].length;
        decided = true;
        break;
      }
    }
    if (!decided) {
      outer: for (let a = 0; a < M; a++) {
        const qa = [...cleanQ[a]].sort(compareRgb);
        const ra = [...cleanR[a]].sort(compareRgb);
        for (let i = 0; i < qa.length; i++) {
          const cmp = compareRgb(qa[i], ra[i]);
          if (cmp !== 0) {
            swapQR = cmp > 0;
            break outer;
          }
        }
      }
    }
  }
  const qCells = swapQR ? cleanR : cleanQ;
  const rCells = swapQR ? cleanQ : cleanR;
  const activePos = new Int32Array(STANDARD_KEYS.length).fill(-1);
  for (let i = 0; i < M; i++) activePos[activeOrig[i]] = i;
  const allPts = [];
  for (let a = 0; a < M; a++) {
    for (const p of qCells[a]) allPts.push(p);
    for (const p of rCells[a]) allPts.push(p);
  }
  allPts.sort(compareRgb);
  const uniqRGB = [];
  for (let i = 0; i < allPts.length; i++) {
    if (i === 0 || compareRgb(allPts[i], allPts[i - 1]) !== 0) uniqRGB.push(allPts[i]);
  }
  const U = uniqRGB.length;
  const colorToId = /* @__PURE__ */ new Map();
  const ux = new Float64Array(U), uy = new Float64Array(U), uz = new Float64Array(U);
  const r255 = new Int32Array(U), g255 = new Int32Array(U), b255 = new Int32Array(U);
  let allRgb255 = true;
  for (let u = 0; u < U; u++) {
    const p = uniqRGB[u];
    ux[u] = p[0];
    uy[u] = p[1];
    uz[u] = p[2];
    colorToId.set(`${p[0]},${p[1]},${p[2]}`, u);
    if (allRgb255) {
      const rr = Math.round(p[0] * 2.55);
      const gg = Math.round(p[1] * 2.55);
      const bb = Math.round(p[2] * 2.55);
      if (rr >= 0 && rr <= 255 && gg >= 0 && gg <= 255 && bb >= 0 && bb <= 255 && Math.abs(rr * V13_RGB_SCALE - p[0]) < 1e-10 && Math.abs(gg * V13_RGB_SCALE - p[1]) < 1e-10 && Math.abs(bb * V13_RGB_SCALE - p[2]) < 1e-10) {
        r255[u] = rr;
        g255[u] = gg;
        b255[u] = bb;
      } else {
        allRgb255 = false;
      }
    }
  }
  const KmsU = new Float64Array(U * U);
  if (allRgb255) {
    const lut = getV13Rgb255Lut();
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const ru = r255[u], gu = g255[u], bu = b255[u];
      for (let v = u + 1; v < U; v++) {
        const dr = ru - r255[v], dg = gu - g255[v], db = bu - b255[v];
        const val = lut[dr * dr + dg * dg + db * db];
        KmsU[rowU + v] = val;
        KmsU[v * U + u] = val;
      }
    }
  } else {
    for (let u = 0; u < U; u++) {
      const rowU = u * U;
      KmsU[rowU + u] = 1;
      const x0 = ux[u], y0 = uy[u], z0 = uz[u];
      for (let v = u + 1; v < U; v++) {
        const dx = x0 - ux[v], dy = y0 - uy[v], dz = z0 - uz[v];
        const sq = dx * dx + dy * dy + dz * dz;
        const e1 = sq < 700 ? Math.exp(-sq / 18) : 0;
        const val = 0.25 * (e1 + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
        KmsU[rowU + v] = val;
        KmsU[v * U + u] = val;
      }
    }
  }
  const nArr = new Int32Array(M), mArr = new Int32Array(M), NArr = new Int32Array(M);
  const invN = new Float64Array(M), invM = new Float64Array(M), alpha = new Float64Array(M);
  const n2Arr = new Float64Array(M), m2Arr = new Float64Array(M), nmArr = new Float64Array(M);
  const invN2 = new Float64Array(M), invM2 = new Float64Array(M);
  const isRand = new Uint8Array(M), isHex = new Uint8Array(M);
  const cellK = new Int32Array(M);
  const cellU = new Array(M);
  const cellT = new Array(M);
  const cellLocOfDraw = new Array(M);
  const obsLocCounts = new Array(M);
  const cellRowSumM = new Array(M);
  const cellTotalM = new Float64Array(M);
  const cellTotalE = new Float64Array(M);
  const cellVarD = new Float64Array(M);
  const nonMonoCells = [];
  const comb3Tables = new Array(M).fill(null);
  const comb2Tables = new Array(M).fill(null);
  const bAll = new Float64Array(U), bHex = new Float64Array(U);
  let totalHistogramStates = 1;
  let randActiveCount = 0;
  for (let a = 0; a < M; a++) {
    const orig = activeOrig[a];
    const qc = qCells[a], rc = rCells[a];
    const n = qc.length, m = rc.length, N = n + m;
    nArr[a] = n;
    mArr[a] = m;
    NArr[a] = N;
    invN[a] = 1 / n;
    invM[a] = 1 / m;
    alpha[a] = invN[a] + invM[a];
    n2Arr[a] = n * (n - 1);
    m2Arr[a] = m * (m - 1);
    nmArr[a] = n * m;
    invN2[a] = 1 / (n * n);
    invM2[a] = 1 / (m * m);
    isRand[a] = STANDARD_RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = STANDARD_HEX_FLAGS[orig] ? 1 : 0;
    const tagged = new Array(N);
    for (let i = 0; i < n; i++) {
      tagged[i] = { uid: colorToId.get(`${qc[i][0]},${qc[i][1]},${qc[i][2]}`), isQ: 1 };
    }
    for (let i = 0; i < m; i++) {
      tagged[n + i] = { uid: colorToId.get(`${rc[i][0]},${rc[i][1]},${rc[i][2]}`), isQ: 0 };
    }
    tagged.sort((x, y) => x.uid - y.uid || y.isQ - x.isQ);
    const locOfDraw = new Int32Array(N);
    const uList = [], tList = [], qCntList = [];
    for (let i = 0; i < N; i++) {
      const uid = tagged[i].uid;
      if (uList.length === 0 || uList[uList.length - 1] !== uid) {
        uList.push(uid);
        tList.push(1);
        qCntList.push(tagged[i].isQ);
      } else {
        tList[tList.length - 1]++;
        qCntList[qCntList.length - 1] += tagged[i].isQ;
      }
      locOfDraw[i] = uList.length - 1;
    }
    const Ka = uList.length;
    cellK[a] = Ka;
    const cu = Int32Array.from(uList);
    const ct = Int32Array.from(tList);
    cellU[a] = cu;
    cellT[a] = ct;
    cellLocOfDraw[a] = locOfDraw;
    obsLocCounts[a] = Int32Array.from(qCntList);
    if (Ka > 1) {
      nonMonoCells.push(a);
      if (n === 3) comb3Tables[a] = getV13Comb3(N);
      else if (n === 2) comb2Tables[a] = getV13Comb2(N);
    }
    if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
      const hc = v13CountBoundedCompositions(ct, Math.min(n, m), V13_EXACT_MAX_STATES);
      totalHistogramStates = Math.min(V13_EXACT_MAX_STATES + 1, totalHistogramStates * hc);
    }
    const rSum = new Float64Array(Ka);
    let totM = 0, totE = 0;
    const invMa = invM[a], hexFlag = isHex[a];
    for (let i = 0; i < Ka; i++) {
      const ui = cu[i], ti = ct[i];
      totE += ti * ti;
      bAll[ui] += ti * invMa;
      if (hexFlag) bHex[ui] += ti * invMa;
      const rowU = ui * U;
      let s = 0;
      for (let j = 0; j < Ka; j++) s += ct[j] * KmsU[rowU + cu[j]];
      rSum[i] = s;
      totM += ti * s;
    }
    cellRowSumM[a] = rSum;
    cellTotalM[a] = totM;
    cellTotalE[a] = totE;
    if (isRand[a] && Ka > 1) {
      const gM = (totM - N) / (N * (N - 1));
      const rEff = new Float64Array(Ka);
      let sumR2 = 0;
      for (let i = 0; i < Ka; i++) {
        const ri = (rSum[i] - 1 - (N - 1) * gM) / (N - 2);
        rEff[i] = ri;
        sumR2 += ct[i] * ri * ri;
      }
      const VL = N / (n * m * (N - 1)) * sumR2;
      let Fm = 0;
      for (let i = 0; i < Ka; i++) {
        const ti = ct[i], ri = rEff[i];
        if (ti >= 2) {
          const eii = 1 - gM - 2 * ri;
          Fm += ti * (ti - 1) / 2 * eii * eii;
        }
        const rowU = cu[i] * U;
        for (let j = i + 1; j < Ka; j++) {
          const eij = KmsU[rowU + cu[j]] - gM - ri - rEff[j];
          Fm += ti * ct[j] * eij * eij;
        }
      }
      const VW = n * (n - 1) * m * (m - 1) / (N * (N - 1) * (N - 2) * (N - 3)) * Fm;
      const eta = 2 * (1 / (n * (n - 1)) - 1 / (m * (m - 1)));
      const varDa = 4 * VL + eta * eta * VW;
      if (varDa > 1e-18) {
        cellVarD[a] = varDa;
        randActiveCount++;
      }
    }
  }
  const KbAll = new Float64Array(U);
  let constBAllMs = 0, constBHexEx = 0, constBAllEx = 0;
  for (let u = 0; u < U; u++) {
    const bu = bAll[u];
    constBAllEx += bu * bu;
    const bh = bHex[u];
    constBHexEx += bh * bh;
    const rowU = u * U;
    let s = 0;
    for (let v = 0; v < U; v++) s += KmsU[rowU + v] * bAll[v];
    KbAll[u] = s;
    constBAllMs += bu * s;
  }
  const tmpCnt = new Int32Array(U);
  const activeLangPairs = [];
  for (const [oa, ob] of STANDARD_LANG_IDX_PAIRS) {
    const a = activePos[oa], b = activePos[ob];
    if (a >= 0 && b >= 0) activeLangPairs.push([a, b]);
  }
  const nLP = activeLangPairs.length;
  const langTAKtB = new Float64Array(nLP);
  const langKtBForA = new Array(nLP);
  const langKtAForB = new Array(nLP);
  const langTATbEx = new Float64Array(nLP);
  const langTBForAEx = new Array(nLP);
  const langTAForBEx = new Array(nLP);
  for (let p = 0; p < nLP; p++) {
    const [a, b] = activeLangPairs[p];
    const Ka = cellK[a], Kb = cellK[b];
    const cuA = cellU[a], ctA = cellT[a], cuB = cellU[b], ctB = cellT[b];
    const ktB = new Float64Array(Ka), ktA = new Float64Array(Kb);
    const tbEx = new Int32Array(Ka), taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) {
      const c = tmpCnt[cuA[i]];
      tbEx[i] = c;
      exTot += ctA[i] * c;
    }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    let mTot = 0;
    for (let i = 0; i < Ka; i++) {
      const ti = ctA[i], rowU = cuA[i] * U;
      let sB = 0;
      for (let j = 0; j < Kb; j++) {
        const kv = KmsU[rowU + cuB[j]];
        sB += ctB[j] * kv;
        ktA[j] += ti * kv;
      }
      ktB[i] = sB;
      mTot += ti * sB;
    }
    langTAKtB[p] = mTot;
    langKtBForA[p] = ktB;
    langKtAForB[p] = ktA;
    langTATbEx[p] = exTot;
    langTBForAEx[p] = tbEx;
    langTAForBEx[p] = taEx;
  }
  const activeFmtPairs = [];
  for (const [oa, ob] of STANDARD_FMT_IDX_PAIRS) {
    const a = activePos[oa], b = activePos[ob];
    if (a >= 0 && b >= 0) activeFmtPairs.push([a, b]);
  }
  const nFP = activeFmtPairs.length;
  const fmtTATbEx = new Float64Array(nFP);
  const fmtTBForAEx = new Array(nFP);
  const fmtTAForBEx = new Array(nFP);
  for (let p = 0; p < nFP; p++) {
    const [a, b] = activeFmtPairs[p];
    const Ka = cellK[a], Kb = cellK[b];
    const cuA = cellU[a], ctA = cellT[a], cuB = cellU[b], ctB = cellT[b];
    const tbEx = new Int32Array(Ka), taEx = new Int32Array(Kb);
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = ctB[j];
    let exTot = 0;
    for (let i = 0; i < Ka; i++) {
      const c = tmpCnt[cuA[i]];
      tbEx[i] = c;
      exTot += ctA[i] * c;
    }
    for (let j = 0; j < Kb; j++) tmpCnt[cuB[j]] = 0;
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = ctA[i];
    for (let j = 0; j < Kb; j++) taEx[j] = tmpCnt[cuB[j]];
    for (let i = 0; i < Ka; i++) tmpCnt[cuA[i]] = 0;
    fmtTATbEx[p] = exTot;
    fmtTBForAEx[p] = tbEx;
    fmtTAForBEx[p] = taEx;
  }
  const actLen = new Int32Array(M);
  const actLoc = new Array(M);
  const actUid = new Array(M);
  const actCnt = new Array(M);
  const locStamp = new Array(M);
  const locPos = new Array(M);
  const workIdx = new Array(M);
  for (let a = 0; a < M; a++) {
    const cap = Math.min(nArr[a], cellK[a]);
    actLoc[a] = new Int32Array(cap);
    actUid[a] = new Int32Array(cap);
    actCnt[a] = new Int32Array(cap);
    locStamp[a] = new Int32Array(cellK[a]);
    locPos[a] = new Int32Array(cellK[a]);
    workIdx[a] = Int32Array.from({ length: NArr[a] }, (_, i) => i);
  }
  const gStamp = new Int32Array(U), gUids = new Int32Array(U);
  const dAll = new Float64Array(U), dHex = new Float64Array(U);
  const pX = new Float64Array(U), qX = new Float64Array(U);
  let stampCounter = 0;
  function loadCounts(countsArr) {
    for (let a = 0; a < M; a++) {
      const Ka = cellK[a], cu = cellU[a], xc = countsArr[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      let len = 0;
      for (let k = 0; k < Ka; k++) {
        const c = xc[k];
        if (c > 0) {
          al[len] = k;
          au[len] = cu[k];
          ac[len] = c;
          len++;
        }
      }
      actLen[a] = len;
    }
  }
  function evalDir9(out, off) {
    const gst = ++stampCounter;
    let gLen = 0;
    let sUms = 0, sDisp = 0, sRandEnergy = 0;
    let sumDiagMs = 0, sumDiagHexEx = 0, sumDiagPoolDisp = 0, sPoolHexUex = 0;
    for (let a = 0; a < M; a++) {
      const n = nArr[a], m = mArr[a], sa = actLen[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      const rSumM = cellRowSumM[a], ct = cellT[a];
      const alp = alpha[a], iN = invN[a], iM = invM[a], hexFlag = isHex[a];
      let sXXm = 0, sXXe = 0, sXTm = 0, sXTe = 0;
      for (let i = 0; i < sa; i++) {
        const k = al[i], u = au[i], c = ac[i], c2 = c * c;
        sXXm += c2;
        sXXe += c2;
        sXTm += c * rSumM[k];
        sXTe += c * ct[k];
        if (gStamp[u] !== gst) {
          gStamp[u] = gst;
          gUids[gLen++] = u;
          dAll[u] = c * alp;
          dHex[u] = hexFlag ? c * alp : 0;
          pX[u] = c * iN;
          qX[u] = c * iM;
        } else {
          dAll[u] += c * alp;
          if (hexFlag) dHex[u] += c * alp;
          pX[u] += c * iN;
          qX[u] += c * iM;
        }
        const rowU = u * U;
        for (let j = i + 1; j < sa; j++) sXXm += 2 * c * ac[j] * KmsU[rowU + au[j]];
      }
      const sXYm = sXTm - sXXm, sYYm = cellTotalM[a] - 2 * sXTm + sXXm;
      const sXYe = sXTe - sXXe, sYYe = cellTotalE[a] - 2 * sXTe + sXXe;
      const n2 = n2Arr[a], m2 = m2Arr[a], nm = nmArr[a];
      const tXXm = (sXXm - n) / n2, tYYm = (sYYm - m) / m2;
      sUms += tXXm + tYYm - 2 * sXYm / nm;
      const dM = tXXm - tYYm;
      sDisp += dM;
      if (isRand[a] && cellVarD[a] > 1e-18) sRandEnergy += dM * dM / cellVarD[a];
      const iN2 = invN2[a], iM2 = invM2[a];
      sumDiagMs += sXXm * iN2 + sYYm * iM2 - 2 * sXYm / nm;
      const bXXe = sXXe * iN2, bYYe = sYYe * iM2;
      sumDiagPoolDisp += bXXe - bYYe;
      if (hexFlag) {
        sumDiagHexEx += bXXe + bYYe - 2 * sXYe / nm;
        sPoolHexUex += (sXXe - n) / n2 + (sYYe - m) / m2 - 2 * sXYe / nm;
      }
    }
    let quadMsAll = constBAllMs, quadHexEx = constBHexEx, quadPoolDisp = -constBAllEx;
    for (let i = 0; i < gLen; i++) {
      const u = gUids[i], da = dAll[u];
      quadMsAll += da * (da - 2 * KbAll[u]);
      const rowU = u * U;
      for (let j = i + 1; j < gLen; j++) {
        const v = gUids[j];
        quadMsAll += 2 * da * dAll[v] * KmsU[rowU + v];
      }
      const dh = dHex[u];
      if (dh !== 0) quadHexEx += dh * (dh - 2 * bHex[u]);
      const px = pX[u], qx = qX[u];
      quadPoolDisp += px * px - qx * (qx - 2 * bAll[u]);
    }
    const sCrossAll = 0.5 * (quadMsAll - sumDiagMs);
    const sPoolAllMs = sUms + 2 * sCrossAll;
    const sPoolHexEx = sPoolHexUex + (quadHexEx - sumDiagHexEx);
    const sPoolDispEx = 0.5 * (quadPoolDisp - sumDiagPoolDisp);
    let sLangDot = 0, sLangCons = 0;
    for (let p = 0; p < nLP; p++) {
      const [a, b] = activeLangPairs[p];
      const sa = actLen[a], sb = actLen[b];
      const alA = actLoc[a], auA = actUid[a], acA = actCnt[a];
      const alB = actLoc[b], auB = actUid[b], acB = actCnt[b];
      const ktB = langKtBForA[p], ktA = langKtAForB[p];
      const tbEx = langTBForAEx[p], taEx = langTAForBEx[p];
      let xAKxB = 0, exx = 0, xAKtB = 0, xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i], ui = auA[i], ci = acA[i];
        xAKtB += ci * ktB[ki];
        xATbEx += ci * tbEx[ki];
        const rowU = ui * U;
        for (let j = 0; j < sb; j++) {
          const uj = auB[j], cc = ci * acB[j];
          xAKxB += cc * KmsU[rowU + uj];
          if (ui === uj) exx += cc;
        }
      }
      let tAKxB = 0, tAXbEx = 0;
      for (let j = 0; j < sb; j++) {
        const kj = alB[j], cj = acB[j];
        tAKxB += cj * ktA[kj];
        tAXbEx += cj * taEx[kj];
      }
      const alpA = alpha[a], alpB = alpha[b], betA = invM[a], betB = invM[b];
      sLangDot += betA * betB * langTAKtB[p] - alpA * betB * xAKtB - betA * alpB * tAKxB + alpA * alpB * xAKxB;
      const invNN = invN[a] * invN[b], invMM = betA * betB;
      sLangCons += (invNN - invMM) * exx + invMM * (xATbEx + tAXbEx - langTATbEx[p]);
    }
    let sFmtCons = 0;
    for (let p = 0; p < nFP; p++) {
      const [a, b] = activeFmtPairs[p];
      const sa = actLen[a], sb = actLen[b];
      const alA = actLoc[a], auA = actUid[a], acA = actCnt[a];
      const alB = actLoc[b], auB = actUid[b], acB = actCnt[b];
      const tbEx = fmtTBForAEx[p], taEx = fmtTAForBEx[p];
      let exx = 0, xATbEx = 0;
      for (let i = 0; i < sa; i++) {
        const ki = alA[i], ui = auA[i], ci = acA[i];
        xATbEx += ci * tbEx[ki];
        for (let j = 0; j < sb; j++) if (ui === auB[j]) exx += ci * acB[j];
      }
      let tAXbEx = 0;
      for (let j = 0; j < sb; j++) tAXbEx += acB[j] * taEx[alB[j]];
      const invNN = invN[a] * invN[b], invMM = invM[a] * invM[b];
      sFmtCons += (invNN - invMM) * exx + invMM * (xATbEx + tAXbEx - fmtTATbEx[p]);
    }
    out[off + 0] = sCrossAll > 1e-12 ? sCrossAll : 0;
    out[off + 1] = sPoolAllMs > 1e-12 ? sPoolAllMs : 0;
    out[off + 2] = sPoolHexEx > 1e-12 ? sPoolHexEx : 0;
    out[off + 3] = sLangDot > 1e-12 ? sLangDot : 0;
    out[off + 4] = Math.abs(sDisp);
    const re = sRandEnergy - randActiveCount;
    out[off + 5] = re > 1e-12 ? re : 0;
    out[off + 6] = Math.abs(sLangCons);
    out[off + 7] = Math.abs(sFmtCons);
    out[off + 8] = Math.abs(sPoolDispEx);
  }
  const obsDir = new Float64Array(9);
  loadCounts(obsLocCounts);
  evalDir9(obsDir, 0);
  let anyPos = false;
  for (let s = 0; s < 9; s++) {
    if (obsDir[s] > 1e-12) {
      anyPos = true;
      break;
    }
  }
  if (!anyPos) {
    return {
      version: "standard60-v13",
      pairedCells: M,
      meanExcess,
      ceiling: 100,
      reason: "color",
      method: "exact-histogram",
      seed: null,
      permutations: 0,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [1, 1, 1]
    };
  }
  const phi = (p) => p < V13_TRUNC_TAU ? Math.log(V13_TRUNC_TAU / Math.max(1e-15, p)) : 0;
  const groups = [
    [0, 1, 2],
    [3, 6, 7],
    [4, 5, 8]
  ];
  if (totalHistogramStates <= V13_EXACT_MAX_STATES) {
    const perCell = Array.from(
      { length: M },
      (_, a) => cellK[a] <= 1 ? [{ counts: Int32Array.from([nArr[a]]), ways: 1n }] : v13EnumerateCellStatesBig(cellT[a], nArr[a])
    );
    let totalStates = 1;
    let totalWays = 1n;
    for (let a = 0; a < M; a++) {
      totalStates *= perCell[a].length;
      if (cellK[a] > 1) totalWays *= v13BigComb(NArr[a], nArr[a]);
    }
    if (totalStates <= V13_EXACT_MAX_STATES) {
      const states = [];
      const curCounts = new Array(M);
      const dfs = (a, ways) => {
        if (a === M) {
          loadCounts(curCounts);
          const dir = new Float64Array(9);
          evalDir9(dir, 0);
          states.push({ ways, dir });
          return;
        }
        const list = perCell[a];
        for (let i = 0; i < list.length; i++) {
          curCounts[a] = list[i].counts;
          dfs(a + 1, ways * list[i].ways);
        }
      };
      dfs(0, 1n);
      const K = states.length;
      const totF = Number(totalWays);
      const ord = Int32Array.from({ length: K }, (_, i) => i);
      const prefWays = new Array(K + 1);
      prefWays[0] = 0n;
      const rankWeighted = (vals, obsVal, outArr) => {
        ord.sort((a, b) => vals[b] - vals[a]);
        for (let p = 0; p < K; p++) prefWays[p + 1] = prefWays[p] + states[ord[p]].ways;
        let r = 0;
        for (let p = 0; p < K; p++) {
          const idx = ord[p];
          const v = vals[idx];
          if (v <= 1e-12) {
            outArr[idx] = 1;
            continue;
          }
          const cut = v - 1e-12;
          while (r < K && vals[ord[r]] >= cut) r++;
          outArr[idx] = Number(prefWays[r]) / totF;
        }
        if (obsVal <= 1e-12) return 1;
        let lo = 0, hi = K;
        const obsCut = obsVal - 1e-12;
        while (lo < hi) {
          const mid = lo + hi >>> 1;
          if (vals[ord[mid]] >= obsCut) lo = mid + 1;
          else hi = mid;
        }
        return Number(prefWays[lo]) / totF;
      };
      const pMat = Array.from({ length: 9 }, () => new Float64Array(K));
      const obsP9 = new Float64Array(9).fill(1);
      const colVals = new Float64Array(K);
      for (let s = 0; s < 9; s++) {
        for (let i = 0; i < K; i++) colVals[i] = states[i].dir[s];
        obsP9[s] = rankWeighted(colVals, obsDir[s], pMat[s]);
      }
      const rGrp = Array.from({ length: 3 }, () => new Float64Array(K));
      const obsRGrp = new Float64Array(3).fill(1);
      const fArr = new Float64Array(K);
      for (let g3 = 0; g3 < 3; g3++) {
        const [a, b, c] = groups[g3];
        for (let i = 0; i < K; i++) fArr[i] = phi(pMat[a][i]) + phi(pMat[b][i]) + phi(pMat[c][i]);
        const fObs = phi(obsP9[a]) + phi(obsP9[b]) + phi(obsP9[c]);
        obsRGrp[g3] = rankWeighted(fArr, fObs, rGrp[g3]);
      }
      const obsT2 = phi(obsRGrp[0]) + Math.max(phi(obsRGrp[1]), phi(obsRGrp[2]));
      if (obsT2 <= 1e-12) {
        return {
          version: "standard60-v13",
          pairedCells: M,
          meanExcess,
          ceiling: 100,
          reason: "color",
          method: "exact-histogram",
          seed: null,
          permutations: K,
          pNumerator: "1",
          pDenominator: "1",
          omnibusP: 1,
          truncScore: 0,
          groupP: [obsRGrp[0], obsRGrp[1], obsRGrp[2]]
        };
      }
      let geWays = 0n;
      for (let i = 0; i < K; i++) {
        const ti = phi(rGrp[0][i]) + Math.max(phi(rGrp[1][i]), phi(rGrp[2][i]));
        if (ti >= obsT2 - 1e-12) geWays += states[i].ways;
      }
      const g2 = v13BigGcd(geWays, totalWays);
      return {
        version: "standard60-v13",
        pairedCells: M,
        meanExcess,
        ceiling: 100,
        reason: "color",
        method: "exact-histogram",
        seed: null,
        permutations: K,
        pNumerator: (geWays / g2).toString(),
        pDenominator: (totalWays / g2).toString(),
        omnibusP: Number(geWays) / totF,
        truncScore: obsT2,
        groupP: [obsRGrp[0], obsRGrp[1], obsRGrp[2]]
      };
    }
  }
  const B = options?.permutations ?? V13_PERMUTATIONS;
  const usedSeed = options?.seed != null ? options.seed >>> 0 || 1 : v13IndependentSeed();
  const rng = createV13Rng(usedSeed);
  const L = B + 1;
  const mat = new Float64Array(L * 9);
  mat.set(obsDir, 0);
  loadCounts(obsLocCounts);
  for (let b = 1; b <= B; b++) {
    const st = ++stampCounter;
    for (let idx = 0; idx < nonMonoCells.length; idx++) {
      const a = nonMonoCells[idx];
      const cu = cellU[a], loc = cellLocOfDraw[a];
      const al = actLoc[a], au = actUid[a], ac = actCnt[a];
      const tbl3 = comb3Tables[a];
      if (tbl3) {
        const pick = rng.randBelow(tbl3.count);
        const k0 = loc[tbl3.a[pick]], k1 = loc[tbl3.b[pick]], k2 = loc[tbl3.c[pick]];
        if (k0 === k1) {
          if (k0 === k2) {
            actLen[a] = 1;
            al[0] = k0;
            au[0] = cu[k0];
            ac[0] = 3;
          } else {
            actLen[a] = 2;
            al[0] = k0;
            au[0] = cu[k0];
            ac[0] = 2;
            al[1] = k2;
            au[1] = cu[k2];
            ac[1] = 1;
          }
        } else if (k0 === k2) {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 2;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
        } else if (k1 === k2) {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 2;
        } else {
          actLen[a] = 3;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
          al[2] = k2;
          au[2] = cu[k2];
          ac[2] = 1;
        }
        continue;
      }
      const tbl2 = comb2Tables[a];
      if (tbl2) {
        const pick = rng.randBelow(tbl2.count);
        const k0 = loc[tbl2.a[pick]], k1 = loc[tbl2.b[pick]];
        if (k0 === k1) {
          actLen[a] = 1;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 2;
        } else {
          actLen[a] = 2;
          al[0] = k0;
          au[0] = cu[k0];
          ac[0] = 1;
          al[1] = k1;
          au[1] = cu[k1];
          ac[1] = 1;
        }
        continue;
      }
      const n = nArr[a], N = NArr[a], arr = workIdx[a];
      const ls = locStamp[a], lp = locPos[a];
      let len = 0;
      for (let i = 0; i < n; i++) {
        const j = i + rng.randBelow(N - i);
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
        const k = loc[tmp];
        if (ls[k] !== st) {
          ls[k] = st;
          lp[k] = len;
          al[len] = k;
          au[len] = cu[k];
          ac[len] = 1;
          len++;
        } else {
          ac[lp[k]]++;
        }
      }
      actLen[a] = len;
    }
    evalDir9(mat, b * 9);
  }
  const pCols = Array.from({ length: 9 }, () => new Float64Array(L));
  const col = new Float64Array(L);
  const order = new Int32Array(L);
  for (let s = 0; s < 9; s++) {
    for (let b = 0; b < L; b++) col[b] = mat[b * 9 + s];
    v13RankColDescToP(col, order, pCols[s], L);
  }
  const rCols = Array.from({ length: 3 }, () => new Float64Array(L));
  const fCol = new Float64Array(L);
  for (let g2 = 0; g2 < 3; g2++) {
    const [a, bIdx, c] = groups[g2];
    const pa = pCols[a], pb = pCols[bIdx], pc = pCols[c];
    for (let b = 0; b < L; b++) fCol[b] = phi(pa[b]) + phi(pb[b]) + phi(pc[b]);
    v13RankColDescToP(fCol, order, rCols[g2], L);
  }
  const tCol = new Float64Array(L);
  for (let b = 0; b < L; b++) {
    tCol[b] = phi(rCols[0][b]) + Math.max(phi(rCols[1][b]), phi(rCols[2][b]));
  }
  const obsT = tCol[0];
  if (obsT <= 1e-12) {
    return {
      version: "standard60-v13",
      pairedCells: M,
      meanExcess,
      ceiling: 100,
      reason: "color",
      method: "mc-stratified",
      seed: usedSeed,
      permutations: B,
      pNumerator: "1",
      pDenominator: "1",
      omnibusP: 1,
      truncScore: 0,
      groupP: [rCols[0][0], rCols[1][0], rCols[2][0]]
    };
  }
  let ge = 1;
  for (let b = 1; b < L; b++) if (tCol[b] >= obsT - 1e-12) ge++;
  const pN = BigInt(ge), pD = BigInt(L), g = v13BigGcd(pN, pD);
  return {
    version: "standard60-v13",
    pairedCells: M,
    meanExcess,
    ceiling: 100,
    reason: "color",
    method: "mc-stratified",
    seed: usedSeed,
    permutations: B,
    pNumerator: (pN / g).toString(),
    pDenominator: (pD / g).toString(),
    omnibusP: ge / L,
    truncScore: obsT,
    groupP: [rCols[0][0], rCols[1][0], rCols[2][0]]
  };
}
function compareRgb(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
function stratifiedPermutationOmnibus(qIn, rIn) {
  const activeOrig = [];
  let sumQ = 0;
  let sumR = 0;
  for (let c = 0; c < STANDARD_KEYS.length; c++) {
    const k = STANDARD_KEYS[c];
    const ql = qIn[k]?.rgb_arr.length ?? 0;
    const rl = rIn[k]?.rgb_arr.length ?? 0;
    if (ql >= 2 && rl >= 2) {
      activeOrig.push(c);
      sumQ += ql;
      sumR += rl;
    }
  }
  const M = activeOrig.length;
  if (M < 16) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: 0
    };
  }
  let swapQR = sumQ > sumR;
  if (sumQ === sumR) {
    outer: for (const orig of activeOrig) {
      const k = STANDARD_KEYS[orig];
      const qa = [...qIn[k].rgb_arr].sort(compareRgb);
      const ra = [...rIn[k].rgb_arr].sort(compareRgb);
      if (qa.length !== ra.length) {
        swapQR = qa.length > ra.length;
        break;
      }
      for (let i = 0; i < qa.length; i++) {
        const cmp = compareRgb(qa[i], ra[i]);
        if (cmp !== 0) {
          swapQR = cmp > 0;
          break outer;
        }
      }
    }
  }
  const q = swapQR ? rIn : qIn;
  const r = swapQR ? qIn : rIn;
  const activePos = new Int32Array(STANDARD_KEYS.length).fill(-1);
  activeOrig.forEach((orig, i) => {
    activePos[orig] = i;
  });
  const allPts = [];
  for (const orig of activeOrig) {
    const k = STANDARD_KEYS[orig];
    for (const p of q[k].rgb_arr) allPts.push(p);
    for (const p of r[k].rgb_arr) allPts.push(p);
  }
  allPts.sort(compareRgb);
  const uniqRGB = [];
  for (let i = 0; i < allPts.length; i++) {
    if (i === 0 || compareRgb(allPts[i], allPts[i - 1]) !== 0) uniqRGB.push(allPts[i]);
  }
  const U = uniqRGB.length;
  const colorKey = (p) => `${p[0]},${p[1]},${p[2]}`;
  const colorToId = /* @__PURE__ */ new Map();
  for (let u = 0; u < U; u++) colorToId.set(colorKey(uniqRGB[u]), u);
  const KmsU = new Float64Array(U * U);
  for (let u = 0; u < U; u++) {
    KmsU[u * U + u] = 1;
    const pu = uniqRGB[u];
    for (let v = u + 1; v < U; v++) {
      const pv = uniqRGB[v];
      const sq = (pu[0] - pv[0]) ** 2 + (pu[1] - pv[1]) ** 2 + (pu[2] - pv[2]) ** 2;
      const val = 0.25 * (Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
      KmsU[u * U + v] = val;
      KmsU[v * U + u] = val;
    }
  }
  const nArr = new Int32Array(M);
  const mArr = new Int32Array(M);
  const NArr = new Int32Array(M);
  const isRand = new Uint8Array(M);
  const isHex = new Uint8Array(M);
  const cellUids = [];
  const obsIdx = [];
  for (let a = 0; a < M; a++) {
    const orig = activeOrig[a];
    const k = STANDARD_KEYS[orig];
    const qc = q[k].rgb_arr;
    const rc = r[k].rgb_arr;
    const n = qc.length;
    const m = rc.length;
    const N = n + m;
    nArr[a] = n;
    mArr[a] = m;
    NArr[a] = N;
    isRand[a] = STANDARD_RAND_FLAGS[orig] ? 1 : 0;
    isHex[a] = STANDARD_HEX_FLAGS[orig] ? 1 : 0;
    const tagged = [
      ...qc.map((p) => ({ uid: colorToId.get(colorKey(p)), isQ: 1 })),
      ...rc.map((p) => ({ uid: colorToId.get(colorKey(p)), isQ: 0 }))
    ];
    tagged.sort((x, y) => x.uid - y.uid || y.isQ - x.isQ);
    const uids = new Int32Array(N);
    const oi = new Int32Array(N);
    let qi = 0;
    let ri = n;
    for (let i = 0; i < N; i++) {
      uids[i] = tagged[i].uid;
      if (tagged[i].isQ) oi[qi++] = i;
      else oi[ri++] = i;
    }
    cellUids.push(uids);
    obsIdx.push(oi);
  }
  const activeLangPairs = [];
  for (const [oa, ob] of STANDARD_LANG_IDX_PAIRS) {
    const a = activePos[oa];
    const b = activePos[ob];
    if (a >= 0 && b >= 0) activeLangPairs.push([a, b]);
  }
  const activeFmtPairs = [];
  for (const [oa, ob] of STANDARD_FMT_IDX_PAIRS) {
    const a = activePos[oa];
    const b = activePos[ob];
    if (a >= 0 && b >= 0) activeFmtPairs.push([a, b]);
  }
  const wAll = new Float64Array(U);
  const wHex = new Float64Array(U);
  const pXAll = new Float64Array(U);
  const pYAll = new Float64Array(U);
  const workIdx = Array.from(
    { length: M },
    (_, a) => Int32Array.from({ length: NArr[a] }, (_2, i) => i)
  );
  const mat = new Float64Array((OMNIBUS_PERMUTATIONS + 1) * OMNIBUS_STAT_COUNT);
  let seed = 20261218;
  const rand = () => {
    seed = Math.imul(1664525, seed) + 1013904223 >>> 0;
    return seed / 4294967296;
  };
  function evalRow(idxs, rowOff) {
    wAll.fill(0);
    wHex.fill(0);
    pXAll.fill(0);
    pYAll.fill(0);
    let sUms = 0;
    let sDisp = 0;
    let sDispRandSq = 0;
    let sumDiagMs = 0;
    let sumDiagHexEx = 0;
    let sumDiagPoolDisp = 0;
    let sPoolHexUex = 0;
    for (let a = 0; a < M; a++) {
      const n = nArr[a];
      const m = mArr[a];
      const N = NArr[a];
      const idx = idxs[a];
      const uids = cellUids[a];
      const invN = 1 / n;
      const invM = 1 / m;
      let xxM = 0;
      let yyM = 0;
      let xyM = 0;
      let xxE = 0;
      let yyE = 0;
      let xyE = 0;
      for (let i = 0; i < n; i++) {
        const ui = uids[idx[i]];
        const rowU = ui * U;
        wAll[ui] += invN;
        pXAll[ui] += invN;
        if (isHex[a]) wHex[ui] += invN;
        for (let j = i + 1; j < n; j++) {
          const uj = uids[idx[j]];
          xxM += KmsU[rowU + uj];
          if (ui === uj) xxE++;
        }
        for (let j = n; j < N; j++) {
          const uj = uids[idx[j]];
          xyM += KmsU[rowU + uj];
          if (ui === uj) xyE++;
        }
      }
      for (let i = n; i < N; i++) {
        const ui = uids[idx[i]];
        const rowU = ui * U;
        wAll[ui] -= invM;
        pYAll[ui] += invM;
        if (isHex[a]) wHex[ui] -= invM;
        for (let j = i + 1; j < N; j++) {
          const uj = uids[idx[j]];
          yyM += KmsU[rowU + uj];
          if (ui === uj) yyE++;
        }
      }
      const n2 = n * (n - 1);
      const m2 = m * (m - 1);
      const nm = n * m;
      const uM = 2 * xxM / n2 + 2 * yyM / m2 - 2 * xyM / nm;
      const uE = 2 * xxE / n2 + 2 * yyE / m2 - 2 * xyE / nm;
      const dM = 2 * xxM / n2 - 2 * yyM / m2;
      sUms += uM;
      sDisp += dM;
      if (isRand[a]) sDispRandSq += dM * dM;
      sumDiagMs += (n + 2 * xxM) / (n * n) + (m + 2 * yyM) / (m * m) - 2 * xyM / nm;
      const bXXe = (n + 2 * xxE) / (n * n);
      const bYYe = (m + 2 * yyE) / (m * m);
      const bXYe = xyE / nm;
      sumDiagPoolDisp += bXXe - bYYe;
      if (isHex[a]) {
        sumDiagHexEx += bXXe + bYYe - 2 * bXYe;
        sPoolHexUex += uE;
      }
    }
    let quadMsAll = 0;
    let quadHexEx = 0;
    let quadPoolDisp = 0;
    for (let u = 0; u < U; u++) {
      const wu = wAll[u];
      if (wu !== 0) {
        quadMsAll += wu * wu;
        const rowU = u * U;
        for (let v = u + 1; v < U; v++) {
          const wv = wAll[v];
          if (wv !== 0) quadMsAll += 2 * wu * wv * KmsU[rowU + v];
        }
      }
      const wh = wHex[u];
      if (wh !== 0) quadHexEx += wh * wh;
      const px = pXAll[u];
      const py = pYAll[u];
      if (px !== 0 || py !== 0) quadPoolDisp += px * px - py * py;
    }
    const sCrossAll = 0.5 * (quadMsAll - sumDiagMs);
    const sPoolAllMs = sUms + 2 * sCrossAll;
    const sPoolHexEx = sPoolHexUex + (quadHexEx - sumDiagHexEx);
    const sPoolDispEx = 0.5 * (quadPoolDisp - sumDiagPoolDisp);
    let sLangDot = 0;
    let sLangCons = 0;
    for (const [a, b] of activeLangPairs) {
      const na = nArr[a];
      const ma = mArr[a];
      const Na = NArr[a];
      const pa = idxs[a];
      const ua = cellUids[a];
      const nb = nArr[b];
      const mb = mArr[b];
      const Nb = NArr[b];
      const pb = idxs[b];
      const ub = cellUids[b];
      let xx = 0;
      let yy = 0;
      let xy = 0;
      let yx = 0;
      let exx = 0;
      let eyy = 0;
      for (let i = 0; i < na; i++) {
        const ui = ua[pa[i]];
        const rowU = ui * U;
        for (let j = 0; j < nb; j++) {
          const uj = ub[pb[j]];
          xx += KmsU[rowU + uj];
          if (ui === uj) exx++;
        }
        for (let j = nb; j < Nb; j++) xy += KmsU[rowU + ub[pb[j]]];
      }
      for (let i = na; i < Na; i++) {
        const ui = ua[pa[i]];
        const rowU = ui * U;
        for (let j = 0; j < nb; j++) yx += KmsU[rowU + ub[pb[j]]];
        for (let j = nb; j < Nb; j++) {
          const uj = ub[pb[j]];
          yy += KmsU[rowU + uj];
          if (ui === uj) eyy++;
        }
      }
      sLangDot += xx / (na * nb) + yy / (ma * mb) - xy / (na * mb) - yx / (ma * nb);
      sLangCons += exx / (na * nb) - eyy / (ma * mb);
    }
    let sFmtCons = 0;
    for (const [a, b] of activeFmtPairs) {
      const na = nArr[a];
      const ma = mArr[a];
      const Na = NArr[a];
      const pa = idxs[a];
      const ua = cellUids[a];
      const nb = nArr[b];
      const mb = mArr[b];
      const Nb = NArr[b];
      const pb = idxs[b];
      const ub = cellUids[b];
      let exx = 0;
      let eyy = 0;
      for (let i = 0; i < na; i++) {
        const ui = ua[pa[i]];
        for (let j = 0; j < nb; j++) if (ui === ub[pb[j]]) exx++;
      }
      for (let i = na; i < Na; i++) {
        const ui = ua[pa[i]];
        for (let j = nb; j < Nb; j++) if (ui === ub[pb[j]]) eyy++;
      }
      sFmtCons += exx / (na * nb) - eyy / (ma * mb);
    }
    mat[rowOff + 0] = sCrossAll;
    mat[rowOff + 1] = sPoolAllMs;
    mat[rowOff + 2] = sPoolHexEx;
    mat[rowOff + 3] = sLangDot;
    mat[rowOff + 4] = Math.abs(sDisp);
    mat[rowOff + 5] = sDispRandSq;
    mat[rowOff + 6] = Math.abs(sLangCons);
    mat[rowOff + 7] = Math.abs(sFmtCons);
    mat[rowOff + 8] = Math.abs(sPoolDispEx);
  }
  evalRow(obsIdx, 0);
  let anyPositive = false;
  for (let s = 0; s < OMNIBUS_STAT_COUNT; s++) {
    if (mat[s] > 1e-12) {
      anyPositive = true;
      break;
    }
  }
  if (!anyPositive) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP: 1,
      permutations: OMNIBUS_PERMUTATIONS
    };
  }
  for (let b = 1; b <= OMNIBUS_PERMUTATIONS; b++) {
    for (let a = 0; a < M; a++) {
      const arr = workIdx[a];
      const N = NArr[a];
      for (let i = N - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    }
    evalRow(workIdx, b * OMNIBUS_STAT_COUNT);
  }
  const truncSum = new Float64Array(OMNIBUS_PERMUTATIONS + 1);
  const col = new Float64Array(OMNIBUS_PERMUTATIONS + 1);
  const order = Int32Array.from({ length: OMNIBUS_PERMUTATIONS + 1 }, (_, i) => i);
  let minComponentP = 1;
  for (let s = 0; s < OMNIBUS_STAT_COUNT; s++) {
    for (let b = 0; b <= OMNIBUS_PERMUTATIONS; b++) col[b] = mat[b * OMNIBUS_STAT_COUNT + s];
    order.sort((i2, j) => col[j] - col[i2]);
    let i = 0;
    while (i <= OMNIBUS_PERMUTATIONS) {
      let j = i;
      while (j + 1 <= OMNIBUS_PERMUTATIONS && Math.abs(col[order[j + 1]] - col[order[i]]) <= 1e-12) {
        j++;
      }
      if (col[order[i]] > 1e-12) {
        const pVal = (j + 1) / (OMNIBUS_PERMUTATIONS + 1);
        for (let t = i; t <= j; t++) {
          if (order[t] === 0 && pVal < minComponentP) minComponentP = pVal;
          if (pVal < OMNIBUS_TRUNC_TAU) truncSum[order[t]] += -Math.log(pVal / OMNIBUS_TRUNC_TAU);
        }
      }
      i = j + 1;
    }
  }
  const obs = truncSum[0];
  if (obs <= 1e-12) {
    return {
      omnibusP: 1,
      truncScore: 0,
      minComponentP,
      permutations: OMNIBUS_PERMUTATIONS
    };
  }
  let ge = 1;
  for (let b = 1; b <= OMNIBUS_PERMUTATIONS; b++) {
    if (truncSum[b] >= obs - 1e-12) ge++;
  }
  return {
    omnibusP: ge / (OMNIBUS_PERMUTATIONS + 1),
    truncScore: obs,
    minComponentP,
    permutations: OMNIBUS_PERMUTATIONS
  };
}
function exactKernel(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] ? 1 : 0;
}
function fineKernel(a, b) {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.5 * (sq === 0 ? 1 : 0) + 0.5 * Math.exp(-sq / 18);
}
function multiScaleKernel(a, b) {
  const sq = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return 0.25 * ((sq === 0 ? 1 : 0) + Math.exp(-sq / 18) + Math.exp(-sq / 450) + Math.exp(-sq / 4050));
}
function withinCellExactMoment(x, y) {
  const n = x.length;
  const m = y.length;
  const N = n + m;
  const pts = [...x, ...y];
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let S1 = 0;
  let S2 = 0;
  let S3 = 0;
  const rowSum = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const pi = pts[i];
    for (let j = i + 1; j < N; j++) {
      const v = fineKernel(pi, pts[j]);
      rowSum[i] += v;
      rowSum[j] += v;
      S1 += 2 * v;
      S2 += 2 * v * v;
      if (i < n && j < n) sumXX += 2 * v;
      else if (i >= n && j >= n) sumYY += 2 * v;
      else sumXY += v;
    }
  }
  for (let i = 0; i < N; i++) S3 += rowSum[i] * rowSum[i];
  const u = sumXX / (n * (n - 1)) + sumYY / (m * (m - 1)) - 2 * sumXY / (n * m);
  const E2 = (1 / (n * (n - 1)) + 1 / (m * (m - 1)) + 2 / (n * m)) / (N * (N - 1));
  const bracket = S1 * S1 - 2 * (N - 1) * S3 + (N - 1) * (N - 2) * S2;
  const variance = Math.max(0, 2 * E2 * bracket / ((N - 2) * (N - 3)));
  return { u, variance };
}
function crossCellPairExactMoment(xa, ya, xb, yb) {
  const na = xa.length;
  const ma = ya.length;
  const Na = na + ma;
  const nb = xb.length;
  const mb = yb.length;
  const Nb = nb + mb;
  const ptsA = [...xa, ...ya];
  const ptsB = [...xb, ...yb];
  const K = new Float64Array(Na * Nb);
  const rowMean = new Float64Array(Na);
  const colMean = new Float64Array(Nb);
  let grand = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let sumYX = 0;
  for (let i = 0; i < Na; i++) {
    const pi = ptsA[i];
    for (let j = 0; j < Nb; j++) {
      const v = multiScaleKernel(pi, ptsB[j]);
      K[i * Nb + j] = v;
      rowMean[i] += v;
      colMean[j] += v;
      grand += v;
      if (i < na && j < nb) sumXX += v;
      else if (i >= na && j >= nb) sumYY += v;
      else if (i < na && j >= nb) sumXY += v;
      else sumYX += v;
    }
  }
  const dot = sumXX / (na * nb) + sumYY / (ma * mb) - sumXY / (na * mb) - sumYX / (ma * nb);
  for (let i = 0; i < Na; i++) rowMean[i] /= Nb;
  for (let j = 0; j < Nb; j++) colMean[j] /= Na;
  grand /= Na * Nb;
  let frob2 = 0;
  for (let i = 0; i < Na; i++) {
    const rm = rowMean[i];
    for (let j = 0; j < Nb; j++) {
      const centered = K[i * Nb + j] - rm - colMean[j] + grand;
      frob2 += centered * centered;
    }
  }
  const ca = Na / (na * ma * (Na - 1));
  const cb = Nb / (nb * mb * (Nb - 1));
  return { dot, variance: Math.max(0, ca * cb * frob2) };
}
function withinCellDispersionExactMoment(x, y, kernel) {
  const n = x.length;
  const m = y.length;
  const N = n + m;
  const pts = [...x, ...y];
  let sumXX = 0;
  let sumYY = 0;
  let S1 = 0;
  let S2 = 0;
  let S3 = 0;
  const rowSum = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const pi = pts[i];
    for (let j = i + 1; j < N; j++) {
      const v = kernel(pi, pts[j]);
      rowSum[i] += v;
      rowSum[j] += v;
      S1 += 2 * v;
      S2 += 2 * v * v;
      if (i < n && j < n) sumXX += 2 * v;
      else if (i >= n && j >= n) sumYY += 2 * v;
    }
  }
  for (let i = 0; i < N; i++) S3 += rowSum[i] * rowSum[i];
  const d = sumXX / (n * (n - 1)) - sumYY / (m * (m - 1));
  const E0 = (1 / (n * (n - 1)) + 1 / (m * (m - 1))) / (N * (N - 1));
  const E1 = ((n - 2) / (n * (n - 1)) + (m - 2) / (m * (m - 1))) / (N * (N - 1) * (N - 2));
  const E2 = ((n - 2) * (n - 3) / (n * (n - 1)) + (m - 2) * (m - 3) / (m * (m - 1)) - 2) / (N * (N - 1) * (N - 2) * (N - 3));
  const variance = Math.max(0, 2 * E0 * S2 + 4 * E1 * (S3 - S2) + E2 * (S1 * S1 - 4 * S3 + 2 * S2));
  return { d, variance };
}
function crossCellPairConsistencyMoment(xa, ya, xb, yb, kernel) {
  const na = xa.length;
  const ma = ya.length;
  const Na = na + ma;
  const nb = xb.length;
  const mb = yb.length;
  const Nb = nb + mb;
  const ptsA = [...xa, ...ya];
  const ptsB = [...xb, ...yb];
  const K = new Float64Array(Na * Nb);
  const rowMean = new Float64Array(Na);
  const colMean = new Float64Array(Nb);
  let grand = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  let sumYX = 0;
  for (let i = 0; i < Na; i++) {
    const pi = ptsA[i];
    for (let j = 0; j < Nb; j++) {
      const v = kernel(pi, ptsB[j]);
      K[i * Nb + j] = v;
      rowMean[i] += v;
      colMean[j] += v;
      grand += v;
      if (i < na && j < nb) sumXX += v;
      else if (i >= na && j >= nb) sumYY += v;
      else if (i < na && j >= nb) sumXY += v;
      else sumYX += v;
    }
  }
  const kXX = sumXX / (na * nb);
  const kYY = sumYY / (ma * mb);
  const dot = kXX + kYY - sumXY / (na * mb) - sumYX / (ma * nb);
  const delta = kXX - kYY;
  for (let i = 0; i < Na; i++) rowMean[i] /= Nb;
  for (let j = 0; j < Nb; j++) colMean[j] /= Na;
  grand /= Na * Nb;
  let alpha2 = 0;
  let beta2 = 0;
  let frob2 = 0;
  for (let i = 0; i < Na; i++) {
    const a = rowMean[i] - grand;
    alpha2 += a * a;
  }
  for (let j = 0; j < Nb; j++) {
    const b = colMean[j] - grand;
    beta2 += b * b;
  }
  for (let i = 0; i < Na; i++) {
    const rm = rowMean[i];
    for (let j = 0; j < Nb; j++) {
      const c = K[i * Nb + j] - rm - colMean[j] + grand;
      frob2 += c * c;
    }
  }
  const ca = Na / (na * ma * (Na - 1));
  const cb = Nb / (nb * mb * (Nb - 1));
  const varDot = Math.max(0, ca * cb * frob2);
  const coef = 1 / (na * nb) - 1 / (ma * mb);
  const varDelta = Math.max(
    0,
    ca * alpha2 + cb * beta2 + coef * coef * (na * ma / (Na * (Na - 1))) * (nb * mb / (Nb * (Nb - 1))) * frob2
  );
  return { dot, varDot, delta, varDelta };
}
function structuredOrthogonalSupport(query, reference, keys) {
  if (keys.length < 16) {
    return {
      version: "standard60-v11",
      langDotZ: 0,
      fmtConsistZ: 0,
      langConsistZ: 0,
      dispZ: 0,
      structNormZ: 0
    };
  }
  const valid = new Set(keys);
  let sumD = 0;
  let varD = 0;
  for (const key of keys) {
    const w = withinCellDispersionExactMoment(query[key].rgb_arr, reference[key].rgb_arr, multiScaleKernel);
    sumD += w.d;
    varD += w.variance;
  }
  let sumLangDot = 0;
  let varLangDot = 0;
  let sumLangDelta = 0;
  let varLangDelta = 0;
  for (const [a, b] of LANG_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const cm = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      multiScaleKernel
    );
    sumLangDot += cm.dot;
    varLangDot += cm.varDot;
    const ce = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      exactKernel
    );
    sumLangDelta += ce.delta;
    varLangDelta += ce.varDelta;
  }
  let sumFmtDelta = 0;
  let varFmtDelta = 0;
  for (const [a, b] of FORMAT_PAIRS) {
    if (!valid.has(a) || !valid.has(b)) continue;
    const ce = crossCellPairConsistencyMoment(
      query[a].rgb_arr,
      reference[a].rgb_arr,
      query[b].rgb_arr,
      reference[b].rgb_arr,
      exactKernel
    );
    sumFmtDelta += ce.delta;
    varFmtDelta += ce.varDelta;
  }
  const z = (s, v) => v > 1e-12 ? s / Math.sqrt(v) : 0;
  const langDotZ = z(sumLangDot, varLangDot);
  const fmtConsistZ = Math.abs(z(sumFmtDelta, varFmtDelta));
  const langConsistZ = Math.abs(z(sumLangDelta, varLangDelta));
  const dispZ = Math.abs(z(sumD, varD));
  const structNormZ = Math.hypot(Math.max(0, langDotZ), fmtConsistZ, langConsistZ, dispZ);
  return {
    version: "standard60-v11",
    langDotZ,
    fmtConsistZ,
    langConsistZ,
    dispZ,
    structNormZ
  };
}
function similarity(a, b, within = false) {
  let fine = 0, wide = 0, hits = 0;
  const pairs = a.length * b.length;
  for (const x of a)
    for (const y of b) {
      const squared = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      fine += Math.exp(-squared / (2 * 3 ** 2));
      if (!within) wide += Math.exp(-squared / (2 * 45 ** 2));
      if (!squared) hits++;
    }
  const diagonal = within ? a.length : 0;
  return { fine: fine / pairs, wide: wide / pairs, exact: (hits - diagonal) / (pairs - diagonal) };
}
function recurringDifference(previous, a, b) {
  const delta = /* @__PURE__ */ new Map();
  for (const [group, sign] of [
    [a, 1],
    [b, -1]
  ]) {
    const weight = sign / group.length;
    for (const rgb of group) {
      const key = rgb.join(",");
      delta.set(key, (delta.get(key) ?? 0) + weight);
    }
  }
  let sum = 0;
  for (const [key, difference] of delta) {
    const earlier = previous.get(key) ?? 0;
    sum += difference * earlier;
    previous.set(key, earlier + difference);
  }
  return sum;
}
function disagreement(a, b, random, within, medium) {
  let different = 0;
  let mediumLoss = 0;
  let broad = 0;
  let components = 0;
  let absolute = 0;
  for (const x of a) {
    for (const y of b) {
      const r = (x[0] - y[0]) ** 2;
      const g = (x[1] - y[1]) ** 2;
      const bl = (x[2] - y[2]) ** 2;
      if (r + g + bl === 0) continue;
      different++;
      if (medium) mediumLoss -= Math.expm1(-(r + g + bl) / 200);
      broad -= Math.expm1(-(r + g + bl) / 4050);
      if (random) {
        absolute += Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
        components -= Math.expm1(-r / 1800) + Math.expm1(-g / 1800) + Math.expm1(-bl / 1800);
      }
    }
  }
  const all = a.length * b.length;
  const independent = within ? all - a.length : all;
  return {
    empirical: different / all,
    medium: mediumLoss / all,
    exact: different / independent,
    broad: broad / independent,
    components: components / (3 * independent),
    empiricalComponents: components / (3 * all),
    empiricalAbsolute: absolute / (300 * all)
  };
}
function pairedPromptSupport(query, reference, pairedKeys) {
  const valid = new Set(pairedKeys);
  const within = (colors, compareSpread) => {
    let hits = 0;
    let distance = 0;
    for (let i = 0; i < colors.length; i++) {
      const x = colors[i];
      for (let j = 0; j < i; j++) {
        const y = colors[j];
        if (x[0] === y[0] && x[1] === y[1] && x[2] === y[2]) {
          hits++;
        } else if (compareSpread) {
          const squared = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
          distance -= Math.expm1(-squared / 800);
        }
      }
    }
    const pairs = colors.length * (colors.length - 1) / 2;
    return { recurrence: hits / pairs, spread: distance / pairs };
  };
  const pair = (first, second, compareSpread) => {
    if (!valid.has(first) || !valid.has(second)) return { gap: 0, spread: 0 };
    const a = [...query[first].rgb_arr, ...query[second].rgb_arr];
    const b = [...reference[first].rgb_arr, ...reference[second].rgb_arr];
    let hits = 0;
    for (const x of a) for (const y of b) if (x[0] === y[0] && x[1] === y[1] && x[2] === y[2]) hits++;
    const left = within(a, compareSpread);
    const right = within(b, compareSpread);
    return {
      gap: Math.max(0, Math.max(left.recurrence, right.recurrence) - hits / (a.length * b.length)),
      spread: Math.abs(left.spread - right.spread)
    };
  };
  let languageGap = 0, formatGap = 0, formatSpread = 0;
  for (const id of TASKS) {
    if (id.startsWith("hex_")) {
      languageGap += pair(id + "|en", id + "|zh", false).gap;
    } else {
      for (const language of ["|en", "|zh"]) {
        const other = "hex_" + id.slice(4);
        const value = pair(id + language, other + language, true);
        formatGap += value.gap;
        formatSpread = Math.max(formatSpread, value.spread);
      }
    }
  }
  return { languageGap: languageGap / 7, formatGap: formatGap / 6, formatSpread };
}
function highScoreSupport(query, reference, keys, version) {
  if (version === "standard60-v5") return { version };
  if (version === "standard60-v11") return structuredOrthogonalSupport(query, reference, keys);
  if (keys.length < 16) {
    const empty = { spread: 0, repeat: 0, target: 100 };
    if (version === "standard60-v6") return { version, ...empty };
    const sparse = { ...empty, gap: 0, contrast: 0 };
    if (version === "standard60-v7") return { version, ...sparse };
    const sparseExact = { ...sparse, recurrence: 0, difference: 0 };
    if (version === "standard60-v8") return { version, ...sparseExact };
    const paired2 = { ...sparseExact, languageGap: 0, formatGap: 0, formatSpread: 0 };
    return version === "standard60-v9" ? { version, ...paired2 } : { version, ...paired2, hexMismatch: 0 };
  }
  let gap = 0, peakDistance = 0, background = 0, randomCount = 0;
  let left = 0, right = 0;
  let xx = 0, yy = 0, xy = 0;
  let hexMismatch = 0;
  let hexSpread = 0, randomGap = 0, peak = 0, mismatch = 0, repeat = 0;
  for (const key of keys) {
    const a = query[key].rgb_arr;
    const b = reference[key].rgb_arr;
    const random = key.includes("_random|");
    const medium = version === "standard60-v10" && key.startsWith("hex_");
    const x = disagreement(a, a, random, true, medium);
    const y = disagreement(b, b, random, true, medium);
    const z = disagreement(a, b, random, false, medium);
    if (medium) hexMismatch += z.medium * Math.max(0, z.medium - (x.medium + y.medium) / 2);
    xx += 1 - x.empirical;
    yy += 1 - y.empirical;
    xy += 1 - z.empirical;
    left += 1 - x.exact;
    right += 1 - y.exact;
    mismatch += Math.max(0, z.empirical - (x.empirical + y.empirical) / 2);
    if (key.startsWith("hex_")) hexSpread += 2 / 3 * Math.sqrt(x.broad * y.broad);
    if (random) {
      randomGap += Math.max(0, z.broad - 2 / 3 * Math.min(x.broad, y.broad));
      peak = Math.max(peak, z.components - (x.components + y.components) / 3);
      randomCount++;
      gap += Math.abs(x.broad - y.broad) / 4;
      peakDistance = Math.max(
        peakDistance,
        z.empiricalComponents - (x.empiricalComponents + y.empiricalComponents) / 2
      );
      background += Math.max(0, z.empiricalAbsolute - (x.empiricalAbsolute + y.empiricalAbsolute) / 2) / 4;
    }
    repeat += Math.max(0, z.exact - Math.min(x.exact, y.exact)) / 20;
    repeat += Math.abs(x.exact - y.exact) / 80;
    if (key.includes("_favorite|")) {
      repeat += Math.max(0, z.exact - (x.exact + y.exact) / 2) / 8;
    }
  }
  const difference = Math.max(0, 1 - xy / Math.sqrt(xx * yy));
  const spread = Math.min(1, 3.5 * difference) * (hexSpread / 14 + 0.35 * randomGap / 4);
  if (version === "standard60-v6") {
    const target2 = Math.max(90, Math.min(100, 104 - 45 * mismatch / 20 - 20 * peak));
    return { version, spread, repeat, target: target2 };
  }
  const target = Math.max(90, Math.min(100, 104 - 48 * mismatch / 20 - 18 * peak));
  const contrast = randomCount === 4 ? Math.max(0, peakDistance - 2.25 * (0.05 + background)) : 0;
  const details = { spread, repeat, target, gap, contrast };
  if (version === "standard60-v7") return { version, ...details };
  const exact = { ...details, recurrence: Math.sqrt(left * right) / 20, difference: mismatch / 20 };
  if (version === "standard60-v8") return { version, ...exact };
  const paired = { ...exact, ...pairedPromptSupport(query, reference, keys) };
  return version === "standard60-v9" ? { version, ...paired } : { version, ...paired, hexMismatch: hexMismatch / 14 };
}
function standardScoreEvidence(query, reference, version = "standard60-v1", options) {
  if (version === "standard60-v13") {
    return groupedPermutationOmnibusV13(query, reference, options);
  }
  if (version === "standard60-v14" || version === "standard60-v15" || version === "standard60-v16") {
    return sparseHingeExactV14ToV16(query, reference, version, options);
  }
  let excess = 0, pairedCells = 0;
  let hexCells = 0, hexTail = 0, distance = 0, gaps = 0, exact = 0;
  const orthogonal = version !== "standard60-v1" && version !== "standard60-v3" && version !== "standard60-v4" && version !== "standard60-v12";
  const previous = version === "standard60-v4" ? /* @__PURE__ */ new Map() : void 0;
  let crossCell = 0;
  const pairedKeys = [];
  for (const key of Object.keys(query).sort()) {
    if (version === "standard60-v12" && !STANDARD_KEY_IDX.has(key)) continue;
    const x = query[key].rgb_arr;
    const y = reference[key]?.rgb_arr;
    if (!y || x.length < 2 || y.length < 2) continue;
    pairedKeys.push(key);
    const cross = similarity(x, y);
    const tail = Math.max(0, 0.8 - cross.wide);
    excess += tail;
    pairedCells++;
    if (version === "standard60-v1" || version === "standard60-v12" || orthogonal) continue;
    const xx = similarity(x, x, true), yy = similarity(y, y, true);
    distance += Math.max(0, (xx.fine + yy.fine) / 2 - cross.fine);
    gaps += 1 - cross.fine;
    exact += (xx.exact + yy.exact) / 2 - cross.exact;
    if (previous) crossCell += recurringDifference(previous, x, y);
    if (key.startsWith("hex_")) {
      hexTail += tail;
      hexCells++;
    }
  }
  const count = Math.max(1, pairedCells);
  const meanExcess = excess / count;
  const coverageLimit = pairedCells < 12 ? 79 : pairedCells < 16 ? 84 : 100;
  if (version === "standard60-v1") {
    const colorLimit = Math.max(80, Math.round(100 - 90 * meanExcess));
    return {
      version,
      pairedCells,
      meanExcess,
      ceiling: Math.min(colorLimit, coverageLimit),
      reason: coverageLimit <= colorLimit && coverageLimit < 100 ? "coverage" : "color"
    };
  }
  if (version === "standard60-v12") {
    const omni = stratifiedPermutationOmnibus(query, reference);
    return {
      version,
      pairedCells,
      meanExcess,
      ceiling: coverageLimit,
      reason: pairedCells < 16 ? "coverage" : "color",
      ...omni
    };
  }
  if (orthogonal) {
    const support = highScoreSupport(query, reference, pairedKeys, version);
    if (pairedCells < 16) {
      return {
        ...support,
        pairedCells,
        meanExcess,
        ceiling: coverageLimit,
        withinZ: 0,
        crossZ: 0,
        normZ: 0,
        reason: "coverage"
      };
    }
    let sumU = 0;
    let sumVarW = 0;
    for (const key of pairedKeys) {
      const w = withinCellExactMoment(query[key].rgb_arr, reference[key].rgb_arr);
      sumU += w.u;
      sumVarW += w.variance;
    }
    const withinZ = sumVarW > 1e-12 ? sumU / Math.sqrt(sumVarW) : 0;
    let sumDot = 0;
    let sumVarX = 0;
    for (let i = 0; i < pairedKeys.length; i++) {
      const xa = query[pairedKeys[i]].rgb_arr;
      const ya = reference[pairedKeys[i]].rgb_arr;
      for (let j = i + 1; j < pairedKeys.length; j++) {
        const c = crossCellPairExactMoment(
          xa,
          ya,
          query[pairedKeys[j]].rgb_arr,
          reference[pairedKeys[j]].rgb_arr
        );
        sumDot += c.dot;
        sumVarX += c.variance;
      }
    }
    const crossZ = sumVarX > 1e-12 ? sumDot / Math.sqrt(sumVarX) : 0;
    const normZ = Math.hypot(Math.max(0, withinZ), Math.max(0, crossZ));
    return {
      ...support,
      pairedCells,
      meanExcess,
      ceiling: coverageLimit,
      withinZ,
      crossZ,
      normZ,
      reason: withinZ >= crossZ ? "exact" : "color"
    };
  }
  const shape = hexTail / Math.max(1, hexCells) + 0.8 * (distance / count) + 0.2 * (gaps / count);
  const shapeTarget = 110 - 60 * shape;
  const exactTarget = 100 - 200 * (exact / count + 0.75 * crossCell / count);
  return {
    version,
    pairedCells,
    meanExcess,
    ceiling: coverageLimit,
    target: Math.max(80, Math.min(100, shapeTarget, exactTarget)),
    reason: coverageLimit < 100 ? "coverage" : exactTarget < shapeTarget ? "exact" : "color"
  };
}
function standardScoreDeduction(visible, channel, evidence) {
  if (evidence.version === "standard60-v1" || evidence.pairedCells < 16) return 0;
  if (evidence.version === "standard60-v13") {
    const color = visible + channel;
    const nom = nominalDeductionV13(evidence.pNumerator, evidence.pDenominator);
    return Math.min(V13_MAX_DEDUCTION, nom, Math.max(0, color - 80));
  }
  if (evidence.version === "standard60-v14") {
    const color = visible + channel;
    const nom = nominalDeductionV14(evidence.pNumerator, evidence.pDenominator);
    return Math.min(V14_MAX_DEDUCTION, nom, Math.max(0, color - 80));
  }
  if (evidence.version === "standard60-v15") {
    const color = visible + channel;
    const nom = nominalDeductionV15(evidence.pNumerator, evidence.pDenominator);
    return Math.min(V14_MAX_DEDUCTION, nom, Math.max(0, color - 80));
  }
  if (evidence.version === "standard60-v16") {
    const color = visible + channel;
    const nom = nominalDeductionV16(evidence.pNumerator, evidence.pDenominator);
    return Math.min(V14_MAX_DEDUCTION, nom, Math.max(0, color - 80));
  }
  if (evidence.version === "standard60-v12") {
    if (evidence.omnibusP >= OMNIBUS_START_P) return 0;
    const color = visible + channel;
    return Math.min(
      OMNIBUS_MAX_DEDUCTION,
      Math.max(0, color - 80),
      Math.max(0, Math.round(OMNIBUS_SLOPE * (-Math.log10(evidence.omnibusP) - OMNIBUS_START_LOG10)))
    );
  }
  if ("normZ" in evidence) {
    const color = visible + channel;
    const shift = Math.min(
      6,
      Math.max(0, color - 80),
      Math.max(0, Math.round(3 * (evidence.normZ - 1.5)))
    );
    if (evidence.version === "standard60-v5") return shift;
    if (evidence.version === "standard60-v11") {
      const struct = Math.min(
        6,
        Math.max(0, color - 80),
        Math.max(0, Math.round(3 * (evidence.structNormZ - 2.6)))
      );
      return Math.max(shift, struct);
    }
    if (color <= 84) return shift;
    let support;
    if (evidence.version === "standard60-v6") {
      support = Math.max(
        0,
        250 * (evidence.spread - 0.183),
        120 * (evidence.repeat - 1 / 3),
        color - evidence.target
      );
    } else {
      const paired = evidence.version === "standard60-v9" || evidence.version === "standard60-v10";
      const spread = evidence.version === "standard60-v7" ? Math.min(250 * (evidence.spread - 0.185), 20 * evidence.gap - 1.5) : Math.min(
        250 * (evidence.spread - (evidence.version === "standard60-v9" ? 0.175 : 0.18)),
        40 * evidence.gap - 5,
        100 * (evidence.recurrence + evidence.difference - 0.42),
        paired ? 100 * evidence.languageGap : Infinity
      );
      support = Math.max(
        0,
        spread,
        120 * (evidence.repeat - (paired ? 0.4 : 0.34)),
        150 * evidence.contrast,
        color - evidence.target,
        paired ? 500 * (evidence.formatGap * evidence.formatSpread - 0.05) : 0,
        evidence.version === "standard60-v10" ? Math.min(3, 150 * (evidence.hexMismatch - 0.135)) : 0
      );
    }
    return Math.max(shift, Math.min(6, color - 84, Math.round(support + 1e-9)));
  }
  if (evidence.target >= 100) return 0;
  return Math.min(4, Math.max(0, Math.round(0.8 * (visible + channel - evidence.target))));
}

// src/core/verdict.ts
var CHANNEL_PURITY_POOL_CAP = 15;
function distanceToMatchScore(energyReg, tauMid) {
  if (!Number.isFinite(energyReg)) return 0;
  if (energyReg <= 0) return 100;
  const safeTau = Number.isFinite(tauMid) && tauMid > 0 ? tauMid : 0.0987;
  if (energyReg <= safeTau) {
    return Math.max(68, Math.min(100, Math.round(100 - 32 * (energyReg / safeTau))));
  }
  const excess = energyReg - safeTau;
  return Math.max(0, Math.min(67, Math.round(67 * Math.exp(-5.5 * excess))));
}
function distanceToCompositeColorScore(dist, tauMid) {
  if (!Number.isFinite(dist)) return 0;
  if (dist <= 0) return 100;
  const safeTau = Number.isFinite(tauMid) && tauMid > 0 ? tauMid : 0.0987;
  const ratio = dist / safeTau;
  if (ratio <= 1) {
    return Math.max(75, Math.min(100, Math.round(100 - 25 * ratio)));
  }
  return Math.max(0, Math.min(74, Math.round(74 * Math.exp(-0.65 * (ratio - 1)))));
}
function severityRank(s) {
  return s === "critical" ? 3 : s === "warning" ? 2 : 1;
}
function composeFinalScoreFromBase(params) {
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
    extraAdjustments
  } = params;
  const zh = locale === "zh-CN";
  const isSelfAudit = scoringMode === "subagent_self_audit";
  const channelPenaltyCap = isSelfAudit ? 0 : CHANNEL_PURITY_POOL_CAP;
  const byCode = /* @__PURE__ */ new Map();
  for (const a of anomalies) {
    const prev = byCode.get(a.code);
    if (!prev || severityRank(a.severity) > severityRank(prev.severity)) {
      byCode.set(a.code, a);
    }
  }
  const adjustments = [...extraAdjustments ?? []];
  const hardCaps = [];
  if (byCode.has("probe_interception_pong")) {
    hardCaps.push({
      code: "cap_probe_pong",
      cap: 15,
      label: zh ? "\u63A2\u9488\u88AB\u622A\u80E1\u8FD4\u56DE pong" : "Probe intercepted with pong"
    });
  }
  if (extraHardCap) {
    hardCaps.push({
      code: extraHardCap.code,
      cap: extraHardCap.cap,
      label: zh ? extraHardCap.labelZh : extraHardCap.labelEn
    });
  }
  if (verdict !== "match" && (attributionGate?.reason === "excess_dispersion" || attributionGate?.excessDispersion != null && attributionGate.excessDispersion > ABG_CORE_MAX_EXCESS_DISPERSION)) {
    hardCaps.push({
      code: "cap_excess_dispersion",
      cap: 55,
      label: zh ? "\u8272\u5F69\u5206\u5E03\u8D85\u6563\u5EA6\u504F\u9AD8\uFF08\u7591\u4F3C\u6DF7\u6D41\uFF09" : "Elevated color dispersion (possible mixing)"
    });
  }
  if (!isSelfAudit && verdict !== "match") {
    if (byCode.has("mixed_upstream_telemetry")) {
      hardCaps.push({
        code: "cap_mixed_upstream",
        cap: 55,
        label: zh ? "\u68C0\u6D4B\u5230\u6DF7\u5408\u4E0A\u6E38\u9065\u6D4B\u7279\u5F81" : "Mixed upstream telemetry detected"
      });
    }
    if (byCode.has("response_caching_suspect") || byCode.has("low_entropy_replay_suspect")) {
      hardCaps.push({
        code: "cap_cache_replay",
        cap: 55,
        label: zh ? "\u7591\u4F3C\u7F13\u5B58\u6216\u4F4E\u71B5\u91CD\u653E" : "Suspected cache/low-entropy replay"
      });
    }
  }
  if (verdict === "unknown" && attributionGate && !attributionGate.passed) {
    hardCaps.push({
      code: "cap_unattributed_blind",
      cap: 58,
      label: zh ? "\u672A\u901A\u8FC7\u5E93\u5185\u5F52\u56E0\u95E8\u9650" : "Below library attribution gate"
    });
  }
  let runningScore = baseColorScore;
  if (verdict === "match" && hardCaps.length === 0) {
    if (permutationPValue !== null && permutationPValue >= 0.25) {
      runningScore += 3;
      adjustments.push({
        code: "permutation_strong",
        category: "confidence",
        delta: 3,
        label: zh ? "\u7F6E\u6362\u68C0\u9A8C\u9AD8\u5EA6\u4E00\u81F4" : "Permutation test strongly consistent"
      });
    } else if (permutationPValue !== null && permutationPValue >= 0.1) {
      runningScore += 1;
      adjustments.push({
        code: "permutation_consistent",
        category: "confidence",
        delta: 1,
        label: zh ? "\u7F6E\u6362\u68C0\u9A8C\u4E00\u81F4" : "Permutation test consistent"
      });
    }
    if (!isSelfAudit && signatureCheck?.status === "verified_strict") {
      runningScore += 4;
      adjustments.push({
        code: "sig_verified_strict",
        category: "confidence",
        delta: 4,
        label: zh ? "1-bit \u601D\u8003\u7B7E\u540D\u9A8C\u7B7E\u901A\u8FC7" : "1-bit thinking signature verified"
      });
    }
  }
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
      label: sparse ? zh ? `\u53CC\u65B9\u53EF\u6BD4\u8F83\u9898\u7EC4\u4EC5 ${support.pairedCells}/20` : `Only ${support.pairedCells}/20 well-sampled groups` : zh ? "\u591A\u7EC4\u56DE\u7B54\u7684\u989C\u8272\u5DEE\u5F02\u8F83\u5927" : "Wide color differences across answers"
    });
  }
  let channelPenaltyRaw = 0;
  let channelPenaltyApplied = 0;
  if (!isSelfAudit) {
    const channelItems = [];
    if (signatureCheck?.status === "forged_uuid_signature" || byCode.has("forged_thinking_signature")) {
      channelItems.push({
        code: "channel_forged_signature",
        penalty: 8,
        label: zh ? "\u975E\u539F\u751F\u601D\u8003\u7B7E\u540D\uFF08\u975E\u7EAF\u5B98\u8F6C\uFF09" : "Non-native thinking signature"
      });
    } else if (signatureCheck?.status === "ignored_by_proxy") {
      channelItems.push({
        code: "channel_signature_ignored",
        penalty: 8,
        label: zh ? "\u601D\u8003\u7B7E\u540D\u6821\u9A8C\u88AB\u4EE3\u7406\u653E\u884C" : "Thinking signature ignored by proxy"
      });
    }
    const hiddenOverhead = byCode.get("hidden_token_overhead");
    if (hiddenOverhead && hiddenOverhead.severity !== "info") {
      channelItems.push({
        code: "channel_hidden_token_overhead",
        penalty: 5,
        label: zh ? "\u5B58\u5728\u9690\u85CF Token \u5F00\u9500" : "Hidden token overhead"
      });
    }
    if (byCode.has("non_canonical_anthropic_id") || byCode.has("thinking_signature_size_anomaly")) {
      channelItems.push({
        code: "channel_telemetry_shape",
        penalty: 4,
        label: zh ? "\u975E\u6807\u51C6 ID \u6216\u7B7E\u540D\u4F53\u79EF\u5F02\u5E38" : "Non-canonical ID or signature shape"
      });
    }
    if (byCode.has("leaked_control_tag")) {
      channelItems.push({
        code: "channel_leaked_control_tag",
        penalty: 10,
        label: zh ? "\u6B63\u6587\u6F0F\u51FA\u975E\u5B98\u65B9\u63A7\u5236\u6807\u7B7E" : "Leaked non-official control tags"
      });
    }
    if (byCode.has("constant_pegged_output_tokens")) {
      channelItems.push({
        code: "channel_constant_pegged_output_tokens",
        penalty: 8,
        label: zh ? "\u8F93\u51FA Token \u6052\u5B9A\u9501\u6B7B" : "Constant pegged output_tokens"
      });
    }
    if (byCode.has("reported_model_mismatch")) {
      channelItems.push({
        code: "channel_reported_model_mismatch",
        penalty: 10,
        label: zh ? "\u63A5\u53E3\u8FD4\u56DE\u6A21\u578B\u540D\u51B2\u7A81" : "Reported model mismatch"
      });
    }
    for (const item of channelItems) {
      channelPenaltyRaw += item.penalty;
      adjustments.push({
        code: item.code,
        category: "channel_purity",
        delta: -item.penalty,
        label: item.label
      });
    }
    channelPenaltyApplied = Math.min(channelPenaltyCap, channelPenaltyRaw);
    if (channelPenaltyRaw > channelPenaltyCap) {
      adjustments.push({
        code: "channel_purity_pool_cap",
        category: "channel_purity",
        delta: channelPenaltyRaw - channelPenaltyCap,
        label: zh ? `\u975E\u5B98\u8F6C\u6263\u5206\u6C60\u5C01\u9876\uFF08\u6700\u591A -${channelPenaltyCap}\uFF09` : `Channel-purity cap (max -${channelPenaltyCap})`
      });
    }
    runningScore -= channelPenaltyApplied;
  }
  let effectiveCap = supportBinds ? support.ceiling : null;
  if (hardCaps.length > 0) {
    hardCaps.sort((a, b) => a.cap - b.cap);
    const binding = hardCaps[0];
    for (const hc of hardCaps) {
      adjustments.push({
        code: hc.code,
        category: "integrity_cap",
        delta: 0,
        cap: hc.cap,
        label: hc.label
      });
    }
    if (runningScore > binding.cap) {
      runningScore = binding.cap;
      effectiveCap = binding.cap;
    }
  } else if (isQuickBudget && (isSelfAudit || signatureCheck?.status !== "verified_strict") && runningScore > 96) {
    runningScore = 96;
    effectiveCap = 96;
    adjustments.push({
      code: "cap_quick_budget",
      category: "confidence",
      delta: 0,
      cap: 96,
      label: zh ? "\u5FEB\u901F\u91C7\u6837\u7F6E\u4FE1\u4E0A\u9650" : "Quick-sampling confidence cap"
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
        label: zh ? "\u8C03\u6574\u524D\u6EE1\u5206" : "Maximum before adjustment"
      });
    }
    adjustments.push({
      code: "standard60_agreement",
      category: "confidence",
      delta: -deduction,
      label: standardScoreLabel(support, zh)
    });
  }
  const finalScore = visible - deduction;
  return {
    scoringMode,
    channelSignalsExcluded: isSelfAudit,
    ...support ? { standardScore: support } : {},
    baseColorScore,
    primaryColorScore,
    hybridColorScore,
    channelPenaltyRaw,
    channelPenaltyApplied,
    channelPenaltyCap,
    adjustments,
    effectiveCap,
    finalScore
  };
}
function standardScoreLabel(support, zh) {
  if ("spread" in support) {
    return zh ? "\u989C\u8272\u5206\u5E03\u548C\u91CD\u590D\u60C5\u51B5\u5BF9\u9AD8\u5206\u7684\u652F\u6301\u6709\u9650" : "Color patterns and repetition provide limited support for a high score";
  }
  if (support.version === "standard60-v12" || support.version === "standard60-v13" || support.version === "standard60-v14" || support.version === "standard60-v15" || support.version === "standard60-v16") {
    return zh ? "\u90E8\u5206\u989C\u8272\u5206\u5E03\u7279\u5F81\u4E0E\u53C2\u8003\u6837\u672C\u5B58\u5728\u5DEE\u5F02\uFF0C\u9AD8\u5206\u652F\u6301\u6709\u9650" : "Color distribution features differ from the reference, limiting support for a high score";
  }
  if (support.version === "standard60-v11") {
    const structDrives = support.structNormZ - 2.6 > support.normZ - 1.5;
    if (structDrives) {
      const pairPeak = Math.max(support.langDotZ, support.fmtConsistZ, support.langConsistZ);
      return support.dispZ > pairPeak ? zh ? "\u56DE\u7B54\u989C\u8272\u7684\u79BB\u6563\u5EA6\u4E0E\u53C2\u8003\u5B58\u5728\u663E\u8457\u5DEE\u5F02" : "Response color dispersion differs from the reference" : zh ? "\u8DE8\u8BED\u8A00\u6216\u8DE8\u683C\u5F0F\u7684\u989C\u8272\u4E00\u81F4\u6027\u4E0E\u53C2\u8003\u6709\u504F\u79FB" : "Cross-language or cross-format color consistency shifts from the reference";
    }
    return support.reason === "exact" ? zh ? "\u5C40\u90E8\u989C\u8272\u7EC6\u5FAE\u5206\u5E03\u4E0E\u53C2\u8003\u6709\u5DEE\u5F02" : "Fine-grained color distribution differs from the reference" : zh ? "\u8DE8\u9898\u989C\u8272\u503E\u5411\u4E0E\u53C2\u8003\u5B58\u5728\u7CFB\u7EDF\u504F\u79FB" : "Recurring color tendency shifts across prompt groups";
  }
  if (support.version === "standard60-v5") {
    return support.reason === "exact" ? zh ? "\u5C40\u90E8\u989C\u8272\u7EC6\u5FAE\u5206\u5E03\u4E0E\u53C2\u8003\u6709\u5DEE\u5F02" : "Fine-grained color distribution differs from the reference" : zh ? "\u8DE8\u9898\u989C\u8272\u503E\u5411\u4E0E\u53C2\u8003\u5B58\u5728\u7CFB\u7EDF\u504F\u79FB" : "Recurring color tendency shifts across prompt groups";
  }
  return support.reason === "exact" ? zh ? "\u91CD\u590D\u51FA\u73B0\u7684\u989C\u8272\u4E0E\u53C2\u8003\u6709\u5DEE\u5F02" : "Recurring colors differ from the reference" : zh ? "\u591A\u6B21\u56DE\u7B54\u7684\u989C\u8272\u4E00\u81F4\u6027\u6709\u9650" : "Limited consistency across color responses";
}
function matchHeadline(dict, claimed, breakdown, hasSurfaceDrift) {
  const { standardScore, finalScore } = breakdown;
  if (standardScore?.reason === "coverage") {
    return dict.verdictHeadlines.limitedCoverage(claimed, finalScore, standardScore.pairedCells);
  }
  return hasSurfaceDrift ? dict.verdictHeadlines.matchWithSurfaceDrift(claimed, finalScore) : dict.verdictHeadlines.match(claimed, finalScore);
}
function applySignatureCheckToReport(report, signatureCheck) {
  if (!signatureCheck || report.insufficientData || report.insufficientReference) {
    return report;
  }
  const existing = report.scoreBreakdown;
  if (!existing || existing.channelSignalsExcluded) {
    return report;
  }
  const isQuickBudget = report.queryStats.activeCells <= 12 && report.stageUsed !== "stage2";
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
    isQuickBudget
  });
  let headline = report.headline;
  if (report.verdict === "match" && report.claimedModelResolved) {
    const dict = getDictionary(report.locale);
    const sameBaseTopAgent = report.topCandidate && report.topCandidate.agentEnrollment && report.topCandidate.modelId !== report.claimedModelResolved.modelId && report.topCandidate.agentEnrollment.baseModelId.toLowerCase() === report.claimedModelResolved.modelId.toLowerCase() && report.topCandidate.metrics.energy_reg <= report.claimedModelResolved.metrics.energy_reg ? report.topCandidate : null;
    const matchedCandidate = sameBaseTopAgent ?? report.claimedModelResolved;
    const hasSurfaceDrift = matchedCandidate.metrics.hex_jsd >= 0.55;
    const claimedDisplay = report.claimedModelResolved.displayNameZh ? report.locale === "zh-CN" ? report.claimedModelResolved.displayNameZh : report.claimedModelResolved.displayName : formatModelDisplayLabel(
      report.claimedModelResolved.modelId,
      report.claimedModelResolved.agentEnrollment
    );
    headline = matchHeadline(dict, claimedDisplay, nextBreakdown, hasSurfaceDrift);
  }
  return {
    ...report,
    matchScore: nextBreakdown.finalScore,
    scoreBreakdown: nextBreakdown,
    headline
  };
}
function classifyAttributionMode(queryCells) {
  const keys = Object.keys(queryCells);
  const nCells = keys.length;
  const medReps = median(Object.values(queryCells).map((c) => c.n_valid)) ?? 0;
  const isImplicit = nCells > 0 && keys.every((k) => k.startsWith("imp_"));
  if (isImplicit) return "stealth";
  if (nCells <= 12) return "quick";
  const isMixed = keys.some((k) => k.startsWith("imp_")) && keys.some((k) => !k.startsWith("imp_"));
  if (isMixed && medReps < 3) return "standard";
  if (nCells >= 30 || medReps >= 5) return "deep";
  return "standard";
}
function evaluateAttributionGate(params) {
  const mode = classifyAttributionMode(params.queryCells);
  const modeCutoff = ABG_CORE_MODE_CUTOFFS[mode];
  const {
    topCandidate,
    secondCandidate,
    candidates,
    queryCells,
    top1RefCells,
    thresholds,
    protocol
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
      excessDispersion: null
    };
  }
  const sharedNs = [];
  if (top1RefCells) {
    for (const ck of Object.keys(queryCells)) {
      const rCell = top1RefCells[ck];
      if (rCell) sharedNs.push(rCell.n_valid);
    }
  }
  const refMedianN = median(sharedNs);
  const queryMedianN = median(Object.values(queryCells).map((c) => c.n_valid));
  const rivalCandidate = candidates?.slice(1).find((c) => !isSameBaseModelPair(topCandidate, c)) ?? secondCandidate;
  const gateThresh = selectThreshold(thresholds, queryCells, true, void 0, refMedianN);
  const protCutoffs = thresholds.cutoffs[gateThresh.protocol] ?? thresholds.cutoffs[protocol];
  const tauU = protCutoffs?.u_reg_clipped?.tau_mid;
  const tauE = protCutoffs?.energy_reg?.tau_mid;
  const top1ScoreU = topCandidate.metrics.u_reg_clipped !== null && tauU !== void 0 && tauU > 0 ? distanceToMatchScore(topCandidate.metrics.u_reg_clipped, tauU) : null;
  const rivalScoreU = rivalCandidate && rivalCandidate.metrics.u_reg_clipped !== null && tauU !== void 0 && tauU > 0 ? distanceToMatchScore(rivalCandidate.metrics.u_reg_clipped, tauU) : null;
  const gapU = top1ScoreU !== null && rivalScoreU !== null ? top1ScoreU - rivalScoreU : null;
  const top1ScoreE = tauE !== void 0 && tauE > 0 ? distanceToMatchScore(topCandidate.metrics.energy_reg, tauE) : null;
  const rivalScoreE = rivalCandidate && tauE !== void 0 && tauE > 0 ? distanceToMatchScore(rivalCandidate.metrics.energy_reg, tauE) : null;
  const gapE = top1ScoreE !== null && rivalScoreE !== null ? top1ScoreE - rivalScoreE : null;
  const alignedRate = topCandidate.sharedCells > 0 && typeof topCandidate.alignedCells === "number" ? topCandidate.alignedCells / topCandidate.sharedCells : 0;
  const gap12 = rivalCandidate ? topCandidate.matchScore - rivalCandidate.matchScore : topCandidate.matchScore;
  const excessDispersion = top1RefCells ? computeExcessDispersion(top1RefCells, queryCells) : null;
  const passModeCutoff = topCandidate.matchScore >= modeCutoff;
  const hasSmallSampleSide = refMedianN !== null && refMedianN <= ABG_CORE_SMALL_N_MAX_REF_REPS || queryMedianN !== null && queryMedianN <= ABG_CORE_SMALL_N_MAX_QUERY_REPS;
  const passSmallNCore = hasSmallSampleSide && topCandidate.matchScore >= ABG_CORE_SMALL_N_MIN_SCORE && top1ScoreU !== null && gap12 >= ABG_CORE_SMALL_N_MIN_GAP12 && (top1ScoreU >= ABG_CORE_SMALL_N_MIN_SCORE_U || top1ScoreU >= ABG_CORE_SMALL_N_MIN_SCORE_U_WITH_GAP && gapU !== null && gapU >= ABG_CORE_SMALL_N_MIN_GAP_U);
  const passStealthSparseURescue = mode === "stealth" && queryMedianN !== null && queryMedianN <= ABG_CORE_SMALL_N_MAX_QUERY_REPS && topCandidate.matchScore >= ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE && top1ScoreU !== null && top1ScoreU >= ABG_CORE_STEALTH_U_RESCUE_MIN_SCORE_U && gap12 >= ABG_CORE_STEALTH_U_RESCUE_MIN_GAP12 && gapU !== null && gapU >= ABG_CORE_STEALTH_U_RESCUE_MIN_GAP_U;
  const passSmallNRescue = passSmallNCore || passStealthSparseURescue;
  const passGeometryRescue = (mode === "standard" || mode === "deep") && topCandidate.sharedCells >= 12 && topCandidate.matchScore >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE && gap12 >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP12 && top1ScoreU !== null && top1ScoreU >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_U && gapU !== null && gapU >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_U && top1ScoreE !== null && top1ScoreE >= ABG_CORE_GEOMETRY_RESCUE_MIN_SCORE_E && gapE !== null && gapE >= ABG_CORE_GEOMETRY_RESCUE_MIN_GAP_E && alignedRate >= ABG_CORE_GEOMETRY_RESCUE_MIN_ALIGNED_RATE && (excessDispersion === null || excessDispersion <= ABG_CORE_GEOMETRY_RESCUE_MAX_EXCESS_DISPERSION);
  const dispersionRejected = excessDispersion !== null && excessDispersion > ABG_CORE_MAX_EXCESS_DISPERSION;
  const candidateCleared = passModeCutoff || passSmallNRescue || passGeometryRescue;
  const passed = candidateCleared && !dispersionRejected;
  const reason = !candidateCleared ? "below_cutoff" : dispersionRejected ? "excess_dispersion" : passModeCutoff ? "mode_cutoff" : passSmallNRescue ? "small_n_rescue" : "geometry_rescue";
  return {
    policy: "abg-core",
    mode,
    modeCutoff,
    passed,
    reason,
    refMedianN,
    top1ScoreU,
    gap12,
    excessDispersion
  };
}
function summarizeCellMap(sourceCells) {
  const out = {};
  for (const [ck, cell] of Object.entries(sourceCells)) {
    const sum = summarizeReferenceCell(cell);
    if (sum.n_valid > 0) {
      out[ck] = sum;
    }
  }
  return out;
}
function getStandardModelCells(model, mode) {
  if (mode === "implicit") {
    if (!model.implicitCells || Object.keys(model.implicitCells).length === 0) {
      return {};
    }
    return summarizeCellMap(model.implicitCells);
  }
  const sourceCells = mode === "both" ? { ...model.cells, ...model.implicitCells ?? {} } : model.cells;
  return summarizeCellMap(sourceCells);
}
function getCotModelCells(model, mode) {
  const hasCotStd = Boolean(model.cotCells && Object.keys(model.cotCells).length > 0);
  const hasCotImp = Boolean(
    model.cotImplicitCells && Object.keys(model.cotImplicitCells).length > 0
  );
  const cotSource = mode === "both" && (hasCotStd || hasCotImp) ? {
    ...hasCotStd ? model.cotCells : model.cells,
    ...hasCotImp ? model.cotImplicitCells : model.implicitCells ?? {}
  } : mode === "implicit" && hasCotImp ? model.cotImplicitCells : mode === "standard" && hasCotStd ? model.cotCells : null;
  if (!cotSource) return null;
  const cotSummarized = summarizeCellMap(cotSource);
  return Object.keys(cotSummarized).length >= 2 ? cotSummarized : null;
}
function extractQuerySwatches(queryCells) {
  const anchorKeys = [
    "hex_favorite|en",
    "hex_warm|en",
    "hex_nature|en",
    "hex_ocean|en",
    "hex_calm|en",
    "hex_night|en",
    "imp_brand_primary|en",
    "imp_hero_sunset|en"
  ];
  const swatches = [];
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
    const combined = {};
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
function selectThreshold(thresholds, queryCells, useUStat, stage, refMedianReps) {
  const cellKeys = Object.keys(queryCells);
  const cellCounts = Object.values(queryCells).map((c) => c.n_valid);
  const queryMedReps = median(cellCounts) ?? 0;
  const effectiveMedReps = refMedianReps != null && Number.isFinite(refMedianReps) && refMedianReps > 0 ? Math.min(queryMedReps, refMedianReps) : queryMedReps;
  const nCells = cellCounts.length;
  const metric = useUStat ? "u_reg_clipped" : "energy_reg";
  const allStealth = cellKeys.length > 0 && cellKeys.every((k) => k.startsWith("imp_"));
  const isMixedWide = nCells >= 30 && cellKeys.some((k) => k.startsWith("imp_")) && cellKeys.some((k) => !k.startsWith("imp_"));
  const stage2MinReps = allStealth || isMixedWide ? 4 : 5;
  const queryHasDeepReps = queryMedReps >= stage2MinReps;
  const effectiveHasDeepReps = effectiveMedReps >= stage2MinReps;
  const stageUsed = stage === "stage2" || stage !== "stage1" && queryHasDeepReps ? "stage2" : "stage1";
  if (effectiveHasDeepReps) {
    if (nCells <= 12) {
      return {
        protocol: "B10_stage2",
        metric,
        tauMid: thresholds.cutoffs.B10_stage2[metric].tau_mid,
        tauEnergy: thresholds.cutoffs.B10_stage2.energy_reg.tau_mid,
        tauU: thresholds.cutoffs.B10_stage2.u_reg_clipped?.tau_mid ?? thresholds.cutoffs.B6v6.u_reg_clipped.tau_mid,
        tauHybrid: thresholds.cutoffs.B10_stage2.hybrid?.tau_mid ?? thresholds.cutoffs.B6v6.hybrid.tau_mid,
        tauHybridReg: thresholds.cutoffs.B10_stage2.hybrid_reg?.tau_mid ?? thresholds.cutoffs.B6v6.hybrid_reg?.tau_mid ?? 0.256,
        tauManifold: thresholds.cutoffs.B10_stage2.robust_manifold?.tau_mid ?? thresholds.cutoffs.B6v6.robust_manifold?.tau_mid ?? 0.145,
        stageUsed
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
      stageUsed
    };
  }
  const refSupportsB10Stage1 = refMedianReps == null || refMedianReps >= 5;
  if (nCells <= 12 && refSupportsB10Stage1) {
    return {
      protocol: "B10_stage1",
      metric,
      tauMid: thresholds.cutoffs.B10_stage1[metric].tau_mid,
      tauEnergy: thresholds.cutoffs.B10_stage1.energy_reg.tau_mid,
      tauU: thresholds.cutoffs.B10_stage1.u_reg_clipped?.tau_mid ?? thresholds.cutoffs.B3v3.u_reg_clipped.tau_mid,
      tauHybrid: thresholds.cutoffs.B10_stage1.hybrid?.tau_mid ?? thresholds.cutoffs.B3v3.hybrid.tau_mid,
      tauHybridReg: thresholds.cutoffs.B10_stage1.hybrid_reg?.tau_mid ?? thresholds.cutoffs.B3v3.hybrid_reg?.tau_mid ?? 0.303,
      tauManifold: thresholds.cutoffs.B10_stage1.robust_manifold?.tau_mid ?? thresholds.cutoffs.B3v3.robust_manifold?.tau_mid ?? 0.174,
      stageUsed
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
    stageUsed
  };
}
function candidateEffectiveMetric(metrics, thresh) {
  if (thresh.metric === "u_reg_clipped" && metrics.u_reg_clipped !== null) {
    return { metric: "u_reg_clipped", dist: metrics.u_reg_clipped, tau: thresh.tauMid };
  }
  return { metric: "energy_reg", dist: metrics.energy_reg, tau: thresh.tauEnergy };
}
function attributionCompositeRatio(metrics, tauEnergy, tauHybrid, tauU) {
  const uSqrt = metrics.u_reg_sqrt_mean;
  if (uSqrt != null && Number.isFinite(uSqrt) && tauU != null && Number.isFinite(tauU) && tauU > 0) {
    return 0.25 * (metrics.energy_reg / tauEnergy) + 0.35 * (uSqrt / tauU) + 0.4 * (metrics.hybrid / tauHybrid);
  }
  return 0.5 * (metrics.energy_reg / tauEnergy) + 0.5 * (metrics.hybrid / tauHybrid);
}
function countAlignedCells(cellMetrics, tauEnergy, tauHybrid, tauU) {
  let aligned = 0;
  for (const cm of cellMetrics) {
    const r = cm.u_reg_clipped !== null && tauU > 0 ? 0.25 * (cm.energy_reg / tauEnergy) + 0.35 * (cm.u_reg_clipped / tauU) + 0.4 * (cm.hybrid / tauHybrid) : 0.5 * (cm.energy_reg / tauEnergy) + 0.5 * (cm.hybrid / tauHybrid);
    if (r <= 1) aligned += 1;
  }
  return aligned;
}
var DEFAULT_STANDARD_SCORE_POLICY = "standard60-v16";
async function verifyEndpoint(options) {
  const locale = options.locale ?? "en-US";
  const dict = getDictionary(locale);
  const library = options.library ? mergeGptTiers(options.library) : await loadReferenceLibrary();
  const thresholds = options.thresholds ?? await loadThresholds();
  const queryCells = groupSamplesByCell(options.samples, 1);
  const queryCellKeys = Object.keys(queryCells);
  const hasImplicit = queryCellKeys.some((ck) => ck.startsWith("imp_"));
  const hasStandard = queryCellKeys.some((ck) => !ck.startsWith("imp_"));
  const cellMode = hasImplicit && hasStandard ? "both" : hasImplicit ? "implicit" : "standard";
  const isImplicit = cellMode === "implicit";
  const sampleHasReasoning = (s) => Boolean(
    s.parsed?.has_reasoning_trace || s.explicit_reasoning || (s.parsed?.reasoning_char_len ?? 0) > 0 || (s.usage?.reasoning_tokens ?? 0) > 0 || s.anthropic_telemetry?.has_thinking_block && s.usage?.reasoning_tokens == null
  );
  const queryHasReasoning = options.samples.some(sampleHasReasoning);
  const validSamples = options.samples.filter((s) => s.parsed?.status === "valid");
  const validWithReasoning = validSamples.filter(sampleHasReasoning).length;
  const queryCotRate = validSamples.length > 0 ? validWithReasoning / validSamples.length : 0;
  const eligibleRatioSamples = options.samples.filter(
    (s) => (s.raw_text ?? "").trim().length > 0 && (s.usage?.output_tokens ?? 0) > 0
  );
  const suspectedHiddenCotCount = eligibleRatioSamples.filter(isHiddenTokenOverheadSample).length;
  const hasHiddenThinkingSignal = eligibleRatioSamples.length > 0 && suspectedHiddenCotCount >= Math.max(3, Math.ceil(eligibleRatioSamples.length * 0.08));
  const evaluateCotProfile = queryCotRate >= 0.15 || hasHiddenThinkingSignal || options.scoringMode === "subagent_self_audit";
  const latencies = options.samples.map((s) => s.latency_ms).filter((v) => v != null && Number.isFinite(v));
  const cellHexEntropies = queryCellKeys.map(
    (ck) => shannonEntropyBits(queryCells[ck].hex_counts)
  );
  const cellVoxelEntropies = queryCellKeys.map(
    (ck) => shannonEntropyBits(queryCells[ck].voxel_counts)
  );
  const reportedModels = Array.from(
    new Set(
      options.samples.map((s) => s.reported_model).filter((v) => Boolean(v))
    )
  );
  const completedResponses = options.samples.length;
  const failedCalls = Math.max(
    0,
    options.failedCalls ?? (options.plannedCalls != null ? options.plannedCalls - completedResponses : 0)
  );
  const plannedCalls = Math.max(
    completedResponses + failedCalls,
    options.plannedCalls ?? completedResponses + failedCalls
  );
  const requiredRepsPerCell = plannedCalls >= 20 ? 2 : 1;
  const qualifiedCells = Object.values(queryCells).filter(
    (c) => c.n_valid >= requiredRepsPerCell
  ).length;
  const requiredMinValidResponses = plannedCalls >= 10 ? Math.max(6, Math.ceil(plannedCalls * 0.4)) : 2;
  const requiredMinCells = plannedCalls >= 100 ? 10 : plannedCalls >= 40 ? 5 : plannedCalls >= 20 ? 4 : 2;
  const requiredMinQualifiedCells = plannedCalls >= 100 ? 8 : plannedCalls >= 40 ? 4 : plannedCalls >= 20 ? 3 : 2;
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
    reportedModels
  };
  const cellCounts = Object.values(queryCells).map((c) => c.n_valid);
  const canUseUStat = (median(cellCounts) ?? 0) >= 2;
  const thresh = selectThreshold(thresholds, queryCells, canUseUStat, options.stage);
  const claimedRef = options.modelBinding && options.modelBinding.claimedModelId === null ? null : resolveReferenceModel(library, options.claimedModel);
  const isInsufficientData = queryCellKeys.length < 2 || validSamples.length < requiredMinValidResponses || queryCellKeys.length < requiredMinCells || qualifiedCells < requiredMinQualifiedCells;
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
        qualifiedCells
      }),
      claimedModelInput: options.claimedModel,
      claimedModelResolved: null,
      ...options.modelBinding ? { modelBinding: options.modelBinding } : {},
      topCandidate: null,
      topCandidates: [],
      sameFamilySubstitution: false,
      sameFamilyDowngrade: false,
      sameModelVariant: false,
      recommendStage2: false,
      ...options.stage2Mode ? { stage2Mode: options.stage2Mode } : {},
      attributionMetric: "energy_hybrid",
      attributionConfirmed: false,
      stageUsed: thresh.stageUsed,
      thresholdUsed: {
        protocol: thresh.protocol,
        metric: thresh.metric,
        tauMid: thresh.tauMid,
        tauU0: thresh.tauU0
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
        plannedCalls
      })
    };
  }
  const baseMinRequired = Math.max(2, Math.ceil(queryCellKeys.length * 0.4));
  const requiredMinSharedForRef = queryCellKeys.length >= 4 ? Math.min(queryCellKeys.length, Math.max(baseMinRequired, requiredMinCells >= 5 ? 5 : 4)) : Math.min(2, queryCellKeys.length);
  const requiredMinJointQualified = plannedCalls >= 20 && queryCellKeys.length >= 4 ? Math.min(requiredMinQualifiedCells, 3) : Math.min(2, queryCellKeys.length);
  const candidates = [];
  const modelCellsCache = /* @__PURE__ */ new Map();
  const dualProfileSnapshots = /* @__PURE__ */ new Map();
  const claimedDescriptor = claimedRef ?? { id: options.claimedModel };
  let claimedRefCoverage = null;
  const scoreProfile = (refCells, profile) => {
    const refCellCount = Object.keys(refCells).length;
    if (refCellCount < 2) {
      const sharedCount = queryCellKeys.filter((ck) => Boolean(refCells[ck])).length;
      const jointQ = queryCellKeys.filter(
        (ck) => (refCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell && (queryCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell
      ).length;
      return { qualified: false, sharedCount, jointQ };
    }
    const agg = computeAggregateDistance(refCells, queryCells, {
      includeReasoningSideChannel: queryHasReasoning
    });
    const sharedKeys = agg?.sharedCells ?? [];
    const jointQualified = sharedKeys.filter(
      (ck) => (refCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell && (queryCells[ck]?.n_valid ?? 0) >= requiredRepsPerCell
    ).length;
    if (!agg || sharedKeys.length < requiredMinSharedForRef || jointQualified < requiredMinJointQualified) {
      return { qualified: false, sharedCount: sharedKeys.length, jointQ: jointQualified };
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
      qualified: true,
      refCells,
      profile,
      agg,
      attrRatio,
      alignedCells,
      sharedCount: sharedKeys.length,
      jointQ: jointQualified
    };
  };
  for (const model of library.models) {
    const stdCells = getStandardModelCells(model, cellMode);
    const stdScored = scoreProfile(stdCells, "standard");
    let chosen = stdScored.qualified ? stdScored : null;
    let cotScoredQualified = null;
    if (evaluateCotProfile) {
      const cotCells = getCotModelCells(model, cellMode);
      if (cotCells) {
        const cotScored = scoreProfile(cotCells, "cot_low");
        if (cotScored.qualified) {
          cotScoredQualified = cotScored;
          if (!chosen) {
            chosen = cotScored;
          } else {
            const cotCloser = cotScored.attrRatio < chosen.attrRatio - 1e-9 || Math.abs(cotScored.attrRatio - chosen.attrRatio) <= 1e-9 && queryCotRate >= 0.5;
            if (cotCloser) {
              chosen = cotScored;
            }
          }
        }
      }
    }
    if (hasHiddenThinkingSignal && stdScored.qualified && cotScoredQualified && chosen) {
      const stdSharedNs = stdScored.agg.sharedCells.map((ck) => stdScored.refCells[ck]?.n_valid).filter((v) => v != null);
      const cotSharedNs = cotScoredQualified.agg.sharedCells.map((ck) => cotScoredQualified.refCells[ck]?.n_valid).filter((v) => v != null);
      dualProfileSnapshots.set(model.id, {
        stdMetrics: stdScored.agg.metrics,
        cotMetrics: cotScoredQualified.agg.metrics,
        chosenProfile: chosen.profile,
        stdRefMedN: median(stdSharedNs),
        cotRefMedN: median(cotSharedNs)
      });
    }
    if (claimedRef && model.id === claimedRef.id) {
      claimedRefCoverage = chosen ? { sharedCells: chosen.sharedCount, jointQualifiedCells: chosen.jointQ } : { sharedCells: stdScored.sharedCount, jointQualifiedCells: stdScored.jointQ };
    }
    if (!chosen) {
      continue;
    }
    const { refCells, profile: reasoningProfile, agg, attrRatio, alignedCells } = chosen;
    modelCellsCache.set(model.id, refCells);
    candidates.push({
      modelId: model.id,
      displayName: model.displayName,
      ...model.displayNameZh ? { displayNameZh: model.displayNameZh } : {},
      ...model.sourceLabel ? { sourceLabel: model.sourceLabel } : {},
      ...model.description ? { description: model.description } : {},
      vendor: model.vendor,
      family: model.family,
      sublineage: model.sublineage,
      signatureSwatches: model.signatureSwatches.length > 0 ? model.signatureSwatches : extractQuerySwatches(refCells),
      sharedCells: agg.sharedCells.length,
      alignedCells,
      matchScore: distanceToCompositeColorScore(attrRatio * thresh.tauEnergy, thresh.tauEnergy),
      metrics: agg.metrics,
      sameFamilyAsClaimed: claimedRef ? model.family === claimedRef.family : false,
      sameModelVariantAsClaimed: isSameBaseModelPair(claimedDescriptor, model),
      reasoningProfile,
      ...model.agentEnrollment ? { agentEnrollment: model.agentEnrollment } : {}
    });
  }
  candidates.sort((a, b) => {
    const ra = attributionCompositeRatio(a.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU);
    const rb = attributionCompositeRatio(b.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU);
    return ra - rb || a.metrics.energy_reg - b.metrics.energy_reg || a.modelId.localeCompare(b.modelId);
  });
  const topK = options.topK ?? 10;
  const topCandidates = candidates.slice(0, topK);
  const topCandidate = candidates[0] ?? null;
  const secondCandidate = candidates[1] ?? null;
  const top1RefCells = topCandidate ? modelCellsCache.get(topCandidate.modelId) : void 0;
  const attributionGate = evaluateAttributionGate({
    topCandidate,
    secondCandidate,
    candidates,
    queryCells,
    top1RefCells,
    thresholds,
    protocol: thresh.protocol
  });
  const lowNeighbors = !attributionGate.passed;
  const claimedCandidate = claimedRef ? candidates.find((c) => c.modelId === claimedRef.id) ?? null : null;
  let permutationPValue = null;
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
  let verdict = "unknown";
  let headline = "";
  let summary = "";
  let insufficientData = false;
  let insufficientReference = false;
  let sameFamilyDowngrade = false;
  let tentativeMatch = false;
  let recommendStage2 = false;
  let attributionConfirmed = false;
  let matchScore = 0;
  const claimedRefCellsPre = claimedRef ? modelCellsCache.get(claimedRef.id) : void 0;
  const claimedSharedNsPre = [];
  if (claimedRefCellsPre) {
    for (const ck of Object.keys(queryCells)) {
      const rc = claimedRefCellsPre[ck];
      if (rc) claimedSharedNsPre.push(rc.n_valid);
    }
  }
  const claimedRefMedianNPre = median(claimedSharedNsPre);
  const claimedThresh = claimedRefMedianNPre !== null ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, claimedRefMedianNPre) : thresh;
  let effectiveProtocol = claimedThresh.protocol;
  let effectiveMetric = claimedThresh.metric;
  let effectiveTauMid = claimedThresh.tauMid;
  let effectiveTauU0 = claimedThresh.tauU0;
  const nextStage2Preset = resolveStage2Preset(void 0, options.samples, "independent");
  const nextStage2Plan = options.recommendedStage2Override ?? {
    preset: nextStage2Preset,
    mode: nextStage2Preset === "stage2_confirm" ? "independent" : "append",
    calls: getPresetScheduleSpec(nextStage2Preset).expectedCalls
  };
  let effectiveStage2Plan = nextStage2Plan;
  const syncEffectiveThreshold = (eff, prot = effectiveProtocol) => {
    effectiveProtocol = prot;
    effectiveMetric = eff.metric;
    effectiveTauMid = eff.tau;
    const protCutoffs = thresholds.cutoffs[prot];
    effectiveTauU0 = protCutoffs?.[eff.metric]?.tau_u0;
  };
  const effClaimed = claimedCandidate ? candidateEffectiveMetric(claimedCandidate.metrics, claimedThresh) : null;
  if (effClaimed) {
    syncEffectiveThreshold(effClaimed, claimedThresh.protocol);
  }
  const refCellsForAnomaly = claimedCandidate ? modelCellsCache.get(claimedCandidate.modelId) : topCandidate ? modelCellsCache.get(topCandidate.modelId) : void 0;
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
    plannedCalls
  });
  const hasRoutingOrTokenMutation = anomalies.some(
    (a) => a.code === "mixed_upstream_telemetry" || a.code === "input_token_variance"
  );
  const claimedDisplay = claimedRef ? claimedRef.displayNameZh ? locale === "zh-CN" ? claimedRef.displayNameZh : claimedRef.displayName : formatModelDisplayLabel(claimedRef.id, claimedRef.agentEnrollment) : formatModelDisplayLabel(options.claimedModel);
  const topDisplay = topCandidate ? topCandidate.displayNameZh ? locale === "zh-CN" ? topCandidate.displayNameZh : topCandidate.displayName : formatModelDisplayLabel(topCandidate.modelId, topCandidate.agentEnrollment) : null;
  let sameBaseAgentMatch = null;
  if (!claimedRef || !claimedCandidate) {
    const missingStealthBaseline = Boolean(claimedRef) && !claimedCandidate && isImplicit && (!claimedRef?.implicitCells || Object.keys(claimedRef.implicitCells).length < 2);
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
    const attrTop = topCandidate ? attributionCompositeRatio(topCandidate.metrics, thresh.tauEnergy, thresh.tauHybrid, thresh.tauU) : attrClaimed;
    const attrSecond = secondCandidate ? attributionCompositeRatio(
      secondCandidate.metrics,
      thresh.tauEnergy,
      thresh.tauHybrid,
      thresh.tauU
    ) : Infinity;
    const claimedRefMedianN = claimedRefMedianNPre;
    let usedSmallBaselineRescue = false;
    const suspiciousCeiling = tau * 1.35;
    const topIsSameBaseAgentCluster = topCandidate !== null && isSameBaseModelPair(claimedRef, topCandidate);
    const topIsClaimedOrTwin = topCandidate !== null && (topCandidate.modelId === claimedCandidate.modelId || topIsSameBaseAgentCluster);
    const hasBetterOther = topCandidate !== null && topCandidate.modelId !== claimedCandidate.modelId && !topIsSameBaseAgentCluster && !claimedRef.isCustom && attrTop < attrClaimed - 0.18 && topCandidate.metrics.energy_reg < claimedCandidate.metrics.energy_reg && topCandidate.metrics.hybrid < claimedCandidate.metrics.hybrid;
    if (options.scoringMode === "subagent_self_audit" && !claimedRef.agentEnrollment && topIsSameBaseAgentCluster && topCandidate) {
      const topAgentCells = modelCellsCache.get(topCandidate.modelId);
      const topAgentSharedNs = [];
      if (topAgentCells) {
        for (const ck of Object.keys(queryCells)) {
          const rc = topAgentCells[ck];
          if (rc) topAgentSharedNs.push(rc.n_valid);
        }
      }
      const topAgentRefMedN = median(topAgentSharedNs);
      const topAgentThresh = topAgentRefMedN !== null ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, topAgentRefMedN) : thresh;
      const effTopAgent = candidateEffectiveMetric(topCandidate.metrics, topAgentThresh);
      if (effTopAgent.dist <= effTopAgent.tau) {
        sameBaseAgentMatch = {
          dist: effTopAgent.dist,
          tau: effTopAgent.tau,
          tauHybrid: topAgentThresh.tauHybrid,
          protocol: topAgentThresh.protocol,
          metric: effTopAgent.metric
        };
      }
    }
    const isSubagentCrossWrapperAligned = options.scoringMode === "subagent_self_audit" && !claimedRef.agentEnrollment && (topIsClaimedOrTwin && claimedCandidate.metrics.hybrid_reg <= claimedThresh.tauHybridReg * 1.15 && claimedCandidate.metrics.robust_manifold <= claimedThresh.tauManifold * 1.15 && dClaimed <= tau * 2 || lowNeighbors && claimedCandidate.metrics.hybrid_reg <= claimedThresh.tauHybridReg && claimedCandidate.metrics.robust_manifold <= claimedThresh.tauManifold && claimedCandidate.metrics.hex_jsd <= 0.55 && dClaimed <= tau * 1.5);
    const isSparseStealthMatchBlocked = isImplicit && thresh.stageUsed !== "stage2" && sameBaseAgentMatch === null && claimedRefMedianN !== null && claimedRefMedianN <= 2;
    if ((dClaimed <= tau && !hasBetterOther || sameBaseAgentMatch !== null) && !isSparseStealthMatchBlocked) {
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
      headline = hasSurfaceDrift ? dict.verdictHeadlines.matchWithSurfaceDrift(claimedDisplay, matchScore) : dict.verdictHeadlines.match(claimedDisplay, matchScore);
      summary = hasSurfaceDrift ? dict.verdictSummaries.matchWithSurfaceDrift(
        claimedDisplay,
        matchDist,
        matchTau,
        matchedCandidate.metrics.hex_jsd
      ) : dict.verdictSummaries.match(claimedDisplay, matchDist, matchTau, permutationPValue);
    } else if (dClaimed <= tau && !hasBetterOther && isSparseStealthMatchBlocked) {
      verdict = "suspicious";
      tentativeMatch = true;
      attributionConfirmed = false;
      recommendStage2 = true;
      if (!options.recommendedStage2Override && Object.keys(claimedRef.cells ?? {}).length >= 5) {
        effectiveStage2Plan = {
          preset: "standard",
          mode: "append",
          calls: getPresetScheduleSpec("standard").expectedCalls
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
    } else if (dClaimed <= suspiciousCeiling || dClaimed <= tau && hasBetterOther) {
      verdict = "suspicious";
      recommendStage2 = thresh.stageUsed === "stage1";
      if (lowNeighbors) {
        sameFamilyDowngrade = false;
        attributionConfirmed = false;
        if (attributionGate.reason !== "excess_dispersion" && attributionGate.excessDispersion !== null && attributionGate.excessDispersion <= 0.02 && !hasRoutingOrTokenMutation) {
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
    } else if (claimedRefMedianN !== null && claimedRefMedianN <= 3 && topCandidate !== null && topIsClaimedOrTwin && claimedCandidate.metrics.hex_jsd <= 0.55 && dClaimed <= tau * 1.6) {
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
      const otherTop = topCandidate !== null && topCandidate.modelId !== claimedCandidate.modelId && !topIsSameBaseAgentCluster;
      const confirmedSwap = !lowNeighbors && otherTop && (attributionGate.reason === "small_n_rescue" || attributionGate.reason === "geometry_rescue" || (thresh.stageUsed === "stage1" ? topCandidate.metrics.energy_reg <= thresh.tauEnergy * 1.05 && topCandidate.metrics.hybrid <= thresh.tauHybrid * 1.15 && (attrSecond - attrTop >= 0.045 || topCandidate.metrics.energy_reg <= thresh.tauEnergy * 0.75) : topCandidate.metrics.energy_reg <= thresh.tauEnergy * 1.15 && topCandidate.metrics.hybrid <= thresh.tauHybrid * 1.25));
      if (lowNeighbors) {
        attributionConfirmed = false;
        sameFamilyDowngrade = false;
        recommendStage2 = thresh.stageUsed === "stage1";
        const hasStrongNearClue = otherTop && topCandidate !== null && attributionGate.reason !== "excess_dispersion" && (attributionGate.excessDispersion === null || attributionGate.excessDispersion <= 0.04) && (attributionGate.gap12 ?? 0) >= 7 && ((attributionGate.top1ScoreU ?? 0) >= 68 || topCandidate.matchScore >= 75 && topCandidate.sameFamilyAsClaimed);
        if (hasStrongNearClue && topCandidate) {
          headline = dict.verdictHeadlines.mismatchNearNeighborClue(
            claimedDisplay,
            topDisplay
          );
          summary = dict.verdictSummaries.mismatchNearNeighborClue(
            claimedDisplay,
            dClaimed,
            tau,
            topDisplay,
            topCandidate.matchScore,
            attributionGate.gap12 ?? 0,
            attributionGate.modeCutoff,
            topCandidate.sameFamilyAsClaimed,
            recommendStage2,
            nextStage2Plan
          );
        } else if (attributionGate.reason !== "excess_dispersion" && attributionGate.excessDispersion !== null && attributionGate.excessDispersion <= 0.02 && !hasRoutingOrTokenMutation) {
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
        sameFamilyDowngrade = !claimedRef.isSingleton && topCandidate.family === claimedRef.family;
        headline = sameFamilyDowngrade ? dict.verdictHeadlines.mismatchDowngrade(claimedDisplay, topDisplay) : dict.verdictHeadlines.mismatchSwap(claimedDisplay, topDisplay);
        summary = sameFamilyDowngrade ? dict.verdictSummaries.mismatchDowngrade(
          claimedDisplay,
          topDisplay,
          claimedRef.family,
          dClaimed,
          topCandidate.metrics.energy_reg,
          recommendStage2,
          nextStage2Plan
        ) : dict.verdictSummaries.mismatchSwap(
          claimedDisplay,
          topDisplay,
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
          topDisplay,
          nextStage2Plan
        );
      } else {
        recommendStage2 = thresh.stageUsed === "stage1";
        headline = dict.verdictHeadlines.mismatchUnknown(claimedDisplay);
        summary = dict.verdictSummaries.mismatchNoMatch(claimedDisplay, dClaimed, tau);
      }
    }
    if (isImplicit && verdict !== "match" && !tentativeMatch && claimedRefMedianN !== null && claimedRefMedianN <= 3) {
      summary += dict.verdictSummaries.stealthSmallBaselineHint(claimedDisplay, claimedRefMedianN);
    } else if (!isImplicit && !usedSmallBaselineRescue && verdict !== "match" && claimedRefMedianN !== null && claimedRefMedianN <= 3 && topCandidate?.modelId === claimedCandidate.modelId) {
      summary += dict.verdictSummaries.standardSmallBaselineHint(claimedDisplay, claimedRefMedianN);
    }
  }
  const hiddenOverheadAnomaly = anomalies.find((a) => a.code === "hidden_token_overhead");
  if (hiddenOverheadAnomaly && !insufficientData && !insufficientReference) {
    const dualTargetId = claimedCandidate?.modelId ?? topCandidate?.modelId ?? null;
    const dualLabel = claimedCandidate ? claimedDisplay : topDisplay;
    if (dualTargetId && dualLabel) {
      const snap = dualProfileSnapshots.get(dualTargetId);
      let dualHint;
      if (snap) {
        const stdT = snap.stdRefMedN !== null ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, snap.stdRefMedN) : thresh;
        const cotT = snap.cotRefMedN !== null ? selectThreshold(thresholds, queryCells, canUseUStat, options.stage, snap.cotRefMedN) : thresh;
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
  const scoringMode = options.scoringMode ?? "endpoint";
  const rawColorMatchScore = matchScore;
  let scoreBreakdown;
  if (!insufficientData && !insufficientReference) {
    let baseColorScore = 0;
    let primaryColorScore = null;
    let hybridColorScore = null;
    if (claimedRef && claimedCandidate) {
      const useMatchedTopAgent = sameBaseAgentMatch !== null && topCandidate !== null;
      const scoreTarget = useMatchedTopAgent && topCandidate ? topCandidate : claimedCandidate;
      const resolvedClaimed = useMatchedTopAgent ? { metric: effectiveMetric, dist: scoreTarget.metrics[effectiveMetric] ?? scoreTarget.metrics.energy_reg, tau: effectiveTauMid } : effClaimed ?? candidateEffectiveMetric(claimedCandidate.metrics, claimedThresh);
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
    const standardScore = policy !== "legacy" && scoringMode === "endpoint" && verdict === "match" && thresh.stageUsed === "stage1" && effectiveProtocol === "B3v3" && scoreRef && !claimedCandidate?.agentEnrollment && !sameBaseAgentMatch && !anomalies.some((a) => a.code === "probe_interception_pong") && isStandard60(options.samples, plannedCalls) ? standardScoreEvidence(
      queryCells,
      scoreRef,
      policy,
      options.standardScoreSeed != null ? { seed: options.standardScoreSeed } : void 0
    ) : void 0;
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
      isQuickBudget
    });
    matchScore = scoreBreakdown.finalScore;
    if (verdict === "match" && claimedRef && claimedCandidate) {
      const matchedCandidate = sameBaseAgentMatch !== null && topCandidate ? topCandidate : claimedCandidate;
      const hasSurfaceDrift = matchedCandidate.metrics.hex_jsd >= 0.55;
      headline = matchHeadline(dict, claimedDisplay, scoreBreakdown, hasSurfaceDrift);
    }
  }
  const corroboratedModelId = insufficientData ? null : verdict === "match" && claimedRef ? claimedRef.id : verdict === "mismatch" && attributionConfirmed && topCandidate ? topCandidate.modelId : verdict === "unknown" && attributionGate.passed && topCandidate ? topCandidate.modelId : null;
  const rareColorEvidence = findRareColorEvidence({
    library,
    samples: options.samples,
    corroboratedModelId
  });
  const nearestAgentBaselineNotice = buildNearestAgentBaselineNotice(candidates, locale, {
    scoringMode
  });
  return {
    locale,
    libraryVersion: library.version,
    verdict,
    matchScore,
    rawColorMatchScore,
    ...scoreBreakdown ? { scoreBreakdown } : {},
    headline,
    summary,
    claimedModelInput: options.claimedModel,
    claimedModelResolved: claimedCandidate,
    ...options.modelBinding ? { modelBinding: options.modelBinding } : {},
    topCandidate,
    topCandidates,
    insufficientData,
    ...insufficientReference ? { insufficientReference: true } : {},
    ...tentativeMatch ? { tentativeMatch: true } : {},
    sameFamilySubstitution: sameFamilyDowngrade,
    sameFamilyDowngrade,
    sameModelVariant: false,
    recommendStage2,
    ...recommendStage2 ? { recommendedStage2: effectiveStage2Plan } : {},
    ...options.stage2Mode ? { stage2Mode: options.stage2Mode } : {},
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
      tauU0: effectiveTauU0
    },
    permutationPValue,
    queryStats,
    anomalies,
    ...rareColorEvidence ? { rareColorEvidence } : {},
    ...nearestAgentBaselineNotice ? { nearestAgentBaselineNotice } : {}
  };
}
function selectCrossProviderHybridCutoff(thresholds, minMedianReps, nShared) {
  const cut = thresholds.cutoffs;
  const pair = minMedianReps >= 5 ? nShared <= 12 ? cut.S2_cross_provider_10x6?.hybrid ?? { tau_mid: 0.455, tau_drift: 0.523 } : cut.S2_cross_provider_6v6?.hybrid ?? { tau_mid: 0.441, tau_drift: 0.507 } : nShared <= 12 ? cut.S2_cross_provider_10x3?.hybrid ?? { tau_mid: 0.5, tau_drift: 0.575 } : cut.S2_cross_provider_3v3?.hybrid ?? { tau_mid: 0.519, tau_drift: 0.597 };
  return {
    tauMid: pair.tau_mid,
    tauDrift: pair.tau_drift ?? pair.tau_mid * 1.15
  };
}
async function compareEndpoints(options) {
  const locale = options.locale ?? "en-US";
  const compareMode = options.compareMode ?? "same_gateway";
  const dict = getDictionary(locale);
  const thresholds = options.thresholds ?? await loadThresholds();
  const cellsA = groupSamplesByCell(options.samplesA, 1);
  const cellsB = groupSamplesByCell(options.samplesB, 1);
  const agg = computeAggregateDistance(cellsA, cellsB);
  const completedResponsesA = options.samplesA.length;
  const failedCallsA = Math.max(
    0,
    options.failedCallsA ?? (options.plannedCallsA != null ? options.plannedCallsA - completedResponsesA : 0)
  );
  const plannedCallsA = Math.max(
    completedResponsesA + failedCallsA,
    options.plannedCallsA ?? completedResponsesA + failedCallsA
  );
  const validResponsesA = options.samplesA.filter((s) => s.parsed?.status === "valid").length;
  const completedResponsesB = options.samplesB.length;
  const failedCallsB = Math.max(
    0,
    options.failedCallsB ?? (options.plannedCallsB != null ? options.plannedCallsB - completedResponsesB : 0)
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
  const samplingStats = {
    plannedCallsA,
    completedResponsesA,
    validResponsesA,
    failedCallsA,
    plannedCallsB,
    completedResponsesB,
    validResponsesB,
    failedCallsB,
    sharedCells: nShared,
    qualifiedSharedCells
  };
  const minMedianReps = sharedKeys.length > 0 ? Math.min(
    median(sharedKeys.map((ck) => cellsA[ck].n_valid)) ?? 0,
    median(sharedKeys.map((ck) => cellsB[ck].n_valid)) ?? 0
  ) : Math.min(
    median(Object.values(cellsA).map((c) => c.n_valid)) ?? 0,
    median(Object.values(cellsB).map((c) => c.n_valid)) ?? 0
  );
  const canUseUStat = minMedianReps >= 2 && agg?.metrics.u_reg_clipped !== null;
  const metricKey = canUseUStat ? "u_reg_clipped" : "energy_reg";
  const sameGatewayTauMid = minMedianReps >= 5 ? nShared <= 12 ? thresholds.cutoffs.B10_stage2[metricKey].tau_mid : thresholds.cutoffs.B6v6[metricKey].tau_mid : nShared <= 12 ? thresholds.cutoffs.B10_stage1[metricKey].tau_mid : thresholds.cutoffs.B3v3[metricKey].tau_mid;
  const crossProviderCut = selectCrossProviderHybridCutoff(thresholds, minMedianReps, nShared);
  const initialTauMid = compareMode === "cross_provider" ? crossProviderCut.tauMid : sameGatewayTauMid;
  const minValidA = plannedCallsA >= 10 ? Math.max(6, Math.ceil(plannedCallsA * 0.4)) : 2;
  const minValidB = plannedCallsB >= 10 ? Math.max(6, Math.ceil(plannedCallsB * 0.4)) : 2;
  const minSharedCells = maxPlanned >= 100 ? 10 : maxPlanned >= 40 ? 5 : maxPlanned >= 20 ? 4 : 2;
  const minQualifiedShared = maxPlanned >= 100 ? 8 : maxPlanned >= 40 ? 4 : maxPlanned >= 20 ? 3 : 2;
  const isInsufficientCompare = !agg || nShared < 2 || validResponsesA < minValidA || validResponsesB < minValidB || nShared < minSharedCells || qualifiedSharedCells < minQualifiedShared;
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
        u_reg_clipped: null
      },
      permutationPValue: null,
      thresholdTauMid: initialTauMid,
      thresholdDriftMax: compareMode === "cross_provider" ? crossProviderCut.tauDrift : initialTauMid * 1.5,
      thresholdMetric: compareMode === "cross_provider" ? "hybrid" : metricKey,
      samplingStats,
      anomalies: []
    };
  }
  const perm = (options.permutations ?? 999) > 0 ? energyPermutationTest(cellsA, cellsB, options.permutations ?? 999) : null;
  const pVal = perm?.pValue ?? null;
  let effMetricKey;
  let distPrimary;
  let effTauMid;
  let driftMax;
  if (compareMode === "cross_provider") {
    effMetricKey = "hybrid";
    distPrimary = agg.metrics.hybrid;
    effTauMid = crossProviderCut.tauMid;
    driftMax = crossProviderCut.tauDrift;
  } else {
    effMetricKey = metricKey === "u_reg_clipped" && agg.metrics.u_reg_clipped !== null ? "u_reg_clipped" : "energy_reg";
    distPrimary = effMetricKey === "u_reg_clipped" && agg.metrics.u_reg_clipped !== null ? agg.metrics.u_reg_clipped : agg.metrics.energy_reg;
    effTauMid = effMetricKey === "u_reg_clipped" ? sameGatewayTauMid : minMedianReps >= 5 ? nShared <= 12 ? thresholds.cutoffs.B10_stage2.energy_reg.tau_mid : thresholds.cutoffs.B6v6.energy_reg.tau_mid : nShared <= 12 ? thresholds.cutoffs.B10_stage1.energy_reg.tau_mid : thresholds.cutoffs.B3v3.energy_reg.tau_mid;
    driftMax = effTauMid * 1.5;
  }
  const rawSimilarityScore = distanceToMatchScore(distPrimary, effTauMid);
  const lowBudgetScreening = compareMode === "cross_provider" && (nShared !== 20 || minMedianReps < 6 || qualifiedSharedCells !== 20 || !sharedKeys.every((key) => /^(?:hex_(?:random|favorite|warm|nature|ocean|calm|night)|rgb_(?:random|favorite|warm))\|(en|zh)$/.test(key)));
  const sameGatewayTauHybrid = minMedianReps >= 5 ? thresholds.cutoffs.B6v6.hybrid.tau_mid : thresholds.cutoffs.B3v3.hybrid.tau_mid;
  const sameGatewayHybridCap = sameGatewayTauHybrid * 1.3;
  let verdict;
  if (compareMode === "cross_provider" ? distPrimary <= effTauMid : distPrimary <= effTauMid && agg.metrics.hybrid <= sameGatewayHybridCap) {
    verdict = "same_model";
  } else if (distPrimary <= driftMax) {
    verdict = "drifted";
  } else {
    verdict = "different_model";
  }
  let similarityScore;
  if (verdict === "same_model") {
    similarityScore = distanceToCompositeColorScore(distPrimary, effTauMid);
    if (pVal !== null && pVal >= 0.25) similarityScore += 3;
    else if (pVal !== null && pVal >= 0.1) similarityScore += 1;
    const cap = lowBudgetScreening ? 92 : 100;
    similarityScore = Math.max(75, Math.min(cap, similarityScore));
  } else if (verdict === "drifted") {
    if (distPrimary <= effTauMid) {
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
  let headline;
  let summary;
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
    plannedCalls: plannedCallsA
  });
  const anomaliesB = detectQueryAnomalies(options.samplesB, {
    locale,
    refCells: cellsA,
    queryCells: cellsB,
    aggMetrics: agg.metrics,
    tauMid: energyTauForSurface,
    plannedCalls: plannedCallsB
  });
  const tagA = locale === "zh-CN" ? "\u3010A \u7AEF\u3011" : "[Endpoint A] ";
  const tagB = locale === "zh-CN" ? "\u3010B \u7AEF\u3011" : "[Endpoint B] ";
  const mapA = new Map(anomaliesA.map((a) => [a.code, a]));
  const mapB = new Map(anomaliesB.map((b) => [b.code, b]));
  const allCodes = Array.from(/* @__PURE__ */ new Set([...mapA.keys(), ...mapB.keys()]));
  const anomalies = [];
  for (const code of allCodes) {
    const a = mapA.get(code);
    const b = mapB.get(code);
    if (code === "cross_gateway_surface_drift") {
      if (b) anomalies.push(b);
      else if (a) anomalies.push(a);
    } else if (a && b) {
      const winner = severityRank(a.severity) >= severityRank(b.severity) ? a : b;
      const mergedCount = a.count != null || b.count != null ? (a.count ?? 0) + (b.count ?? 0) : void 0;
      anomalies.push({
        ...winner,
        detail: `${tagA}${a.detail} ${tagB}${b.detail}`,
        ...mergedCount !== void 0 ? { count: mergedCount } : {},
        share: a.share != null && b.share != null ? Math.max(a.share, b.share) : a.share ?? b.share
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
    ...lowBudgetScreening ? { lowBudgetScreening: true } : {},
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
    anomalies
  };
}
var libraryHexIndexCache = /* @__PURE__ */ new WeakMap();
function getLibraryHexIndex(library) {
  const cached = libraryHexIndexCache.get(library);
  if (cached) return cached;
  const index = /* @__PURE__ */ new Map();
  for (const model of library.models) {
    for (const cellMap of [model.cells, model.cotCells, model.implicitCells, model.cotImplicitCells]) {
      if (!cellMap) continue;
      for (const cell of Object.values(cellMap)) {
        for (const rgb of cell.rgb) {
          const hx = rgbToHex(rgb);
          let mm = index.get(hx);
          if (!mm) {
            mm = /* @__PURE__ */ new Map();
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
function findRareColorEvidence(params) {
  const { library, samples, corroboratedModelId } = params;
  if (!corroboratedModelId || library.models.length < 10) return void 0;
  const queryCounts = /* @__PURE__ */ new Map();
  const queryCellsByHex = /* @__PURE__ */ new Map();
  for (const s of samples) {
    if (s.parsed?.status !== "valid" || !s.parsed.rgb) continue;
    const hx = rgbToHex(s.parsed.rgb);
    queryCounts.set(hx, (queryCounts.get(hx) ?? 0) + 1);
    let cells = queryCellsByHex.get(hx);
    if (!cells) {
      cells = /* @__PURE__ */ new Set();
      queryCellsByHex.set(hx, cells);
    }
    if (s.task_id && s.lang) {
      cells.add(`${s.task_id}|${s.lang}`);
    }
  }
  if (queryCounts.size === 0) return void 0;
  const index = getLibraryHexIndex(library);
  const hits = [];
  for (const [hex, queryCount] of queryCounts.entries()) {
    const mm = index.get(hex);
    if (!mm) continue;
    const libraryModelCount = mm.size;
    const refCount = mm.get(corroboratedModelId) ?? 0;
    if (libraryModelCount > 3 || refCount < 3) continue;
    const qualifies = queryCount >= 2 || libraryModelCount === 1 && refCount >= 5 && queryCount >= 1;
    if (!qualifies) continue;
    hits.push({
      hex,
      queryCount,
      refCount,
      libraryModelCount,
      cells: Array.from(queryCellsByHex.get(hex) ?? []).sort().slice(0, 4)
    });
  }
  if (hits.length === 0) return void 0;
  hits.sort(
    (a, b) => a.libraryModelCount - b.libraryModelCount || b.queryCount - a.queryCount || b.refCount - a.refCount || a.hex.localeCompare(b.hex)
  );
  return {
    modelId: corroboratedModelId,
    librarySize: library.models.length,
    hits: hits.slice(0, 3)
  };
}

// src/baseline/store.ts
import { existsSync as existsSync2, mkdirSync, readFileSync as readFileSync2, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname as dirname2, resolve as resolve2 } from "node:path";
import { gzipSync } from "node:zlib";
var VALID_BASELINE_ID_RE = /^[a-zA-Z0-9._/@:-]{1,128}$/;
function resolveBaselinesFilePath(explicitPath) {
  const fromArg = explicitPath?.trim();
  if (fromArg) return resolve2(fromArg);
  const fromEnv = process.env.MODELPRISM_BASELINES_FILE?.trim();
  if (fromEnv) return resolve2(fromEnv);
  return resolve2(homedir(), ".modelprism-skill", "baselines.json");
}
function validateBaselineId(id) {
  const clean = id.trim();
  if (!clean || !VALID_BASELINE_ID_RE.test(clean) || clean.includes("..")) {
    throw new Error(
      `Invalid baseline model ID "${id}". Use 1-128 chars from [a-zA-Z0-9._/@:-] without "..".`
    );
  }
  return clean;
}
function parseBaselinesPayload(raw, filePath) {
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.models) ? parsed.models : null;
  if (!list) {
    throw new Error(`Invalid custom baselines format in "${filePath}": expected array or { models: [] }.`);
  }
  return list.filter(
    (m) => Boolean(m) && typeof m === "object" && typeof m.id === "string" && m.id.trim().length > 0 && typeof m.cells === "object" && m.cells !== null
  );
}
function loadCustomBaselinesStrict(filePath) {
  if (!existsSync2(filePath)) return [];
  const raw = readFileSync2(filePath, "utf8");
  try {
    return parseBaselinesPayload(raw, filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Refusing to overwrite corrupted custom baselines file "${filePath}" (${msg}). Fix or back up the file before retrying.`
    );
  }
}
function loadCustomBaselines(explicitPath) {
  const filePath = resolveBaselinesFilePath(explicitPath);
  if (!existsSync2(filePath)) return [];
  try {
    const raw = readFileSync2(filePath, "utf8");
    return parseBaselinesPayload(raw, filePath);
  } catch {
    return [];
  }
}
function writeBaselinesAtomic(filePath, models) {
  const dir = dirname2(filePath);
  mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(
    {
      version: "1.0.0",
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      models
    },
    null,
    2
  );
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 384 });
  renameSync(tmpPath, filePath);
}
function saveCustomBaseline(model, options = {}) {
  const cleanId = validateBaselineId(model.id);
  const filePath = resolveBaselinesFilePath(options.baselinesFile);
  const existing = loadCustomBaselinesStrict(filePath);
  const idx = existing.findIndex((m) => m.id.toLowerCase() === cleanId.toLowerCase());
  let toStore = {
    ...model,
    id: cleanId,
    isCustom: true
  };
  if (idx >= 0 && options.merge) {
    const prev = existing[idx];
    if (prev.agentEnrollment || toStore.agentEnrollment) {
      if (!prev.agentEnrollment || !toStore.agentEnrollment) {
        throw new Error(
          `Cannot --merge "${cleanId}": one side has subagent enrollment provenance and the other does not.`
        );
      }
      const prevEffort = (prev.agentEnrollment.reasoningEffort ?? "").trim().toLowerCase();
      const nextEffort = (toStore.agentEnrollment.reasoningEffort ?? "").trim().toLowerCase();
      const sameTriple = prev.agentEnrollment.baseModelId.toLowerCase() === toStore.agentEnrollment.baseModelId.toLowerCase() && prev.agentEnrollment.agentName.toLowerCase() === toStore.agentEnrollment.agentName.toLowerCase() && prev.agentEnrollment.subscriptionTier.toLowerCase() === toStore.agentEnrollment.subscriptionTier.toLowerCase() && prevEffort === nextEffort;
      if (!sameTriple) {
        throw new Error(
          `Cannot --merge "${cleanId}": provenance triple mismatch (existing: ${prev.agentEnrollment.baseModelId} | ${prev.agentEnrollment.agentName} | ${prev.agentEnrollment.subscriptionTier}; incoming: ${toStore.agentEnrollment.baseModelId} | ${toStore.agentEnrollment.agentName} | ${toStore.agentEnrollment.subscriptionTier}).`
        );
      }
    }
    const mergedCells = mergeCellMaps(prev.cells, toStore.cells) ?? {};
    const mergedImplicit = mergeCellMaps(prev.implicitCells, toStore.implicitCells);
    const mergedCot = mergeCellMaps(prev.cotCells, toStore.cotCells);
    const mergedCotImplicit = mergeCellMaps(prev.cotImplicitCells, toStore.cotImplicitCells);
    const primaryCellsForMeta = Object.keys(mergedCells).length > 0 ? mergedCells : mergedImplicit ?? {};
    const mergedSwatches = computeTopSwatches(primaryCellsForMeta);
    const mergedAgentEnrollment = toStore.agentEnrollment ? {
      ...prev.agentEnrollment ?? {},
      ...toStore.agentEnrollment
    } : prev.agentEnrollment;
    toStore = {
      ...prev,
      ...toStore,
      aliases: Array.from(/* @__PURE__ */ new Set([...prev.aliases ?? [], ...toStore.aliases ?? []])),
      sources: Array.from(/* @__PURE__ */ new Set([...prev.sources ?? [], ...toStore.sources ?? []])),
      signatureSwatches: mergedSwatches.length > 0 ? mergedSwatches : prev.signatureSwatches ?? toStore.signatureSwatches,
      cells: mergedCells,
      cellCount: Object.keys(primaryCellsForMeta).length,
      ...mergedImplicit ? { implicitCells: mergedImplicit } : {},
      ...mergedCot ? { cotCells: mergedCot } : {},
      ...mergedCotImplicit ? { cotImplicitCells: mergedCotImplicit } : {},
      ...mergedAgentEnrollment ? { agentEnrollment: mergedAgentEnrollment } : {}
    };
  }
  const next = [...existing];
  if (idx >= 0) next[idx] = toStore;
  else next.push(toStore);
  writeBaselinesAtomic(filePath, next);
  return { savedModel: toStore, filePath, totalCustom: next.length };
}
function deleteCustomBaseline(id, explicitPath) {
  const cleanId = validateBaselineId(id);
  const filePath = resolveBaselinesFilePath(explicitPath);
  const existing = loadCustomBaselinesStrict(filePath);
  const next = existing.filter((m) => m.id.toLowerCase() !== cleanId.toLowerCase());
  const deleted = next.length !== existing.length;
  if (deleted) {
    writeBaselinesAtomic(filePath, next);
  }
  return { deleted, filePath, remaining: next.length };
}
async function loadMergedReferenceLibrary(explicitBaselinesPath) {
  const baseLib = await loadReferenceLibrary();
  const baselinesFile = resolveBaselinesFilePath(explicitBaselinesPath);
  const customModels = loadCustomBaselines(baselinesFile);
  if (customModels.length === 0) {
    return { library: baseLib, customCount: 0, baselinesFile };
  }
  return {
    library: mergeCustomBaselines(baseLib, customModels),
    customCount: customModels.length,
    baselinesFile
  };
}
function mergeBaselinesIntoOfficialLibrary(options) {
  const targetAbs = resolve2(options.targetLibraryPath);
  if (!existsSync2(targetAbs)) {
    throw new Error(`Target official library JSON not found: "${targetAbs}".`);
  }
  const baselinesFile = resolveBaselinesFilePath(options.baselinesFile);
  const localModels = loadCustomBaselinesStrict(baselinesFile);
  if (localModels.length === 0) {
    throw new Error(`No local custom baselines found in "${baselinesFile}".`);
  }
  const filterSet = options.ids && options.ids.length > 0 ? new Set(options.ids.map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  const selected = filterSet ? localModels.filter((m) => filterSet.has(m.id.toLowerCase())) : localModels;
  if (selected.length === 0) {
    throw new Error(
      `None of the requested baseline ID(s) (${options.ids?.join(", ")}) exist in "${baselinesFile}".`
    );
  }
  const promoted = selected.map((m) => {
    const cleanMeta = m.agentEnrollment ? validateAgentEnrollmentMeta(m.agentEnrollment) : void 0;
    const { isCustom: _dropCustom, ...rest } = m;
    return {
      ...rest,
      ...cleanMeta ? { agentEnrollment: cleanMeta } : {}
    };
  });
  const baseLib = JSON.parse(readFileSync2(targetAbs, "utf8"));
  if (!baseLib || !Array.isArray(baseLib.models)) {
    throw new Error(`Invalid official reference-library.json format at "${targetAbs}".`);
  }
  const totalModelsBefore = baseLib.models.length;
  const byId = /* @__PURE__ */ new Map();
  for (const m of baseLib.models) {
    byId.set(m.id.toLowerCase(), m);
  }
  for (const pm of promoted) {
    const key = pm.id.toLowerCase();
    const prev = byId.get(key);
    if (prev) {
      const mergedCells = mergeCellMaps(prev.cells, pm.cells) ?? {};
      const mergedImplicit = mergeCellMaps(prev.implicitCells, pm.implicitCells);
      const mergedCot = mergeCellMaps(prev.cotCells, pm.cotCells);
      const mergedCotImplicit = mergeCellMaps(prev.cotImplicitCells, pm.cotImplicitCells);
      const primaryCells = Object.keys(mergedCells).length > 0 ? mergedCells : mergedImplicit ?? {};
      const swatches = computeTopSwatches(primaryCells);
      byId.set(key, {
        ...prev,
        ...pm,
        aliases: Array.from(/* @__PURE__ */ new Set([...prev.aliases ?? [], ...pm.aliases ?? []])),
        sources: Array.from(/* @__PURE__ */ new Set([...prev.sources ?? [], ...pm.sources ?? []])),
        signatureSwatches: swatches.length > 0 ? swatches : prev.signatureSwatches,
        cells: mergedCells,
        cellCount: Object.keys(primaryCells).length,
        ...mergedImplicit ? { implicitCells: mergedImplicit } : {},
        ...mergedCot ? { cotCells: mergedCot } : {},
        ...mergedCotImplicit ? { cotImplicitCells: mergedCotImplicit } : {}
      });
    } else {
      byId.set(key, pm);
    }
  }
  const nextModels = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  const nextLib = mergeGptTiers({
    ...baseLib,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    modelCount: nextModels.length,
    models: nextModels
  });
  const syncGzAbs = options.syncSkillGzPath?.trim() ? resolve2(options.syncSkillGzPath) : null;
  if (!options.dryRun) {
    const jsonText = JSON.stringify(nextLib);
    const tmpTarget = `${targetAbs}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpTarget, jsonText, "utf8");
    renameSync(tmpTarget, targetAbs);
    if (syncGzAbs) {
      mkdirSync(dirname2(syncGzAbs), { recursive: true });
      const tmpGz = `${syncGzAbs}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpGz, gzipSync(Buffer.from(jsonText, "utf8"), { level: 9 }));
      renameSync(tmpGz, syncGzAbs);
    }
  }
  return {
    targetLibraryPath: targetAbs,
    syncSkillGzPath: syncGzAbs,
    mergedIds: promoted.map((m) => m.id),
    totalModelsBefore,
    totalModelsAfter: nextLib.modelCount,
    dryRun: Boolean(options.dryRun)
  };
}

// src/discovery/modelDiscovery.ts
var NON_CHAT_PATTERNS = [
  /embedding/i,
  /^text-embedding/i,
  /\bbge-/i,
  /\bwhisper\b/i,
  /\btts(?:-|$)/i,
  /\bdall-e/i,
  /\bmoderation/i,
  /\brerank/i,
  /\bflux\b/i,
  /\bcogview/i,
  /\bsora(?:-|$)/i,
  /\bgpt-image/i,
  /\btranscribe\b/i,
  /\brealtime\b/i,
  /\baudio-preview\b/i
];
function buildModelsCandidateUrls(rawBaseUrl) {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new Error("Endpoint Base URL cannot be empty");
  }
  const parsed = new URL(trimmed);
  let pathname = parsed.pathname.replace(/\/+$/, "");
  for (const suffix of ["/chat/completions", "/responses", "/messages", "/models"]) {
    if (pathname.toLowerCase().endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length);
      break;
    }
  }
  const lowerPath = pathname.toLowerCase();
  const hasVersionOrRouterSuffix = /\/v\d+(?:beta\d*)?$/i.test(lowerPath) || lowerPath.endsWith("/openai") || lowerPath.endsWith("/ai/v1");
  const buildUrl = (targetPath) => {
    const copy = new URL(parsed.toString());
    copy.username = "";
    copy.password = "";
    copy.pathname = targetPath;
    copy.search = parsed.search;
    copy.hash = "";
    return copy.toString();
  };
  const strippedVersionPath = pathname.replace(/\/v\d+(?:beta\d*)?$/i, "");
  const candidates = hasVersionOrRouterSuffix ? [buildUrl(`${pathname}/models`), buildUrl(`${strippedVersionPath}/models`)] : [buildUrl(`${pathname}/v1/models`), buildUrl(`${pathname}/models`)];
  return Array.from(new Set(candidates));
}
function isLikelyNonChatModel(modelId) {
  const id = modelId.trim();
  if (!id) return true;
  return NON_CHAT_PATTERNS.some((re) => re.test(id));
}
function parseModelsListResponse(rawBody) {
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new Error("Upstream /models response was not valid JSON");
  }
  const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : [] : [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of items) {
    let rawId = "";
    if (typeof item === "string") {
      rawId = item;
    } else if (item && typeof item === "object") {
      const obj = item;
      if (typeof obj.id === "string") rawId = obj.id;
      else if (typeof obj.name === "string") rawId = obj.name;
    }
    const clean = rawId.trim().replace(/^models\//i, "");
    if (!clean || isLikelyNonChatModel(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}
var TIER_ORDER = {
  library_stealth: 0,
  library_standard: 1,
  blind: 2
};
function classifyDiscoveredModels(ids, libraryModels) {
  const byId = /* @__PURE__ */ new Map();
  for (const m of libraryModels) {
    byId.set(m.id.toLowerCase(), m);
  }
  const entries = [];
  for (const rawId of ids) {
    const id = rawId.trim();
    if (!id) continue;
    const binding = autoBindClaimedModel(libraryModels, id);
    const libHit = binding.claimedModelId ? byId.get(binding.claimedModelId.toLowerCase()) ?? null : null;
    const hasImplicitCanary = Boolean(
      libHit?.implicitCells && Object.keys(libHit.implicitCells).length > 0
    );
    const tier = libHit ? hasImplicitCanary ? "library_stealth" : "library_standard" : "blind";
    entries.push({
      id,
      tier,
      claimedModelId: libHit?.id ?? null,
      vendor: libHit?.vendor ?? null,
      displayName: libHit?.displayName ?? null,
      hasImplicitCanary,
      matchSource: binding.claimedModelId && binding.source !== "none" ? binding.source : "blind"
    });
  }
  entries.sort(
    (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.id.localeCompare(b.id)
  );
  return entries;
}
function pickRecommendedModels(entries, maxCount = 4) {
  const picked = [];
  const usedVendors = /* @__PURE__ */ new Set();
  const libraryEntries = entries.filter((e) => e.tier !== "blind");
  for (const entry of libraryEntries) {
    if (picked.length >= maxCount) break;
    const vendorKey = (entry.vendor ?? "").toLowerCase();
    if (vendorKey && usedVendors.has(vendorKey)) continue;
    picked.push(entry.id);
    if (vendorKey) usedVendors.add(vendorKey);
  }
  if (picked.length < maxCount) {
    for (const entry of libraryEntries) {
      if (picked.length >= maxCount) break;
      if (!picked.includes(entry.id)) {
        picked.push(entry.id);
      }
    }
  }
  if (picked.length === 0) {
    for (const entry of entries) {
      if (picked.length >= maxCount) break;
      picked.push(entry.id);
    }
  }
  return picked;
}
async function discoverEndpointModels(options) {
  const apiKey = (options.apiKey ?? "").trim();
  const candidates = buildModelsCandidateUrls(options.baseUrl);
  for (const cand of candidates) {
    assertSafeEndpointUrl(cand, { allowLoopback: true, allowPrivateNetwork: true });
  }
  const parsedFirst = new URL(candidates[0]);
  const isAnthropic = parsedFirst.hostname.toLowerCase().includes("anthropic.com") || apiKey.startsWith("sk-ant-");
  const forwardHeaders = {
    Accept: "application/json"
  };
  if (apiKey) {
    if (isAnthropic) {
      forwardHeaders["x-api-key"] = apiKey;
      forwardHeaders["anthropic-version"] = "2023-06-01";
    } else {
      forwardHeaders.Authorization = `Bearer ${apiKey}`;
    }
  }
  const extraHeaders = sanitizeExtraHeaders(options.extraHeaders);
  if (extraHeaders) {
    for (const [hk, hv] of Object.entries(extraHeaders)) {
      setHeaderCaseInsensitive(forwardHeaders, hk, hv);
    }
  }
  const fetchImpl = options.customFetch ?? fetch;
  const timeoutMs = Math.max(2e3, options.timeoutMs ?? 15e3);
  let lastError = "Failed to query /models endpoint";
  for (let i = 0; i < candidates.length; i++) {
    const targetUrl = candidates[i];
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const onOuterAbort = () => timeoutController.abort();
    options.signal?.addEventListener("abort", onOuterAbort, { once: true });
    try {
      const resp = await fetchImpl(targetUrl, {
        method: "GET",
        headers: forwardHeaders,
        signal: timeoutController.signal
      });
      const bodyText = await resp.text();
      if (!resp.ok) {
        lastError = `HTTP ${resp.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`;
        if ((resp.status === 404 || resp.status === 405 || resp.status === 501) && i < candidates.length - 1) {
          continue;
        }
        break;
      }
      const ids = parseModelsListResponse(bodyText);
      const entries = classifyDiscoveredModels(ids, options.libraryModels);
      return { entries, resolvedUrl: targetUrl };
    } catch (err) {
      if (options.signal?.aborted) throw err;
      lastError = err instanceof Error ? err.message : String(err);
      if (i === candidates.length - 1) break;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onOuterAbort);
    }
  }
  throw new Error(redactSecrets(lastError, [apiKey, ...collectHeaderSecrets(extraHeaders)]));
}

// src/selfaudit/responseIngestor.ts
function inferTaskMetaFromKey(trialKey, entry) {
  const parts = trialKey.split("|");
  const taskId = entry.taskId ?? entry.task_id ?? parts[1] ?? "hex_random";
  const rawLang = entry.lang ?? parts[2] ?? "en";
  const lang = rawLang === "en" || rawLang === "zh" || rawLang === "ru" || rawLang === "ar" ? rawLang : "en";
  const legacyTempMatch = parts[3] ? /^T([0-9.]+)$/i.exec(parts[3]) : null;
  const repToken = legacyTempMatch ? parts[4] : parts[3];
  const repMatch = repToken ? /^r(\d+)$/i.exec(repToken) : null;
  const temperature = entry.temperature ?? (legacyTempMatch ? Number(legacyTempMatch[1]) : 1);
  const rep = entry.rep ?? (repMatch ? Number(repMatch[1]) : 1);
  const format = entry.format ?? (taskId.startsWith("rgb_") ? "rgb_triplet" : "hex");
  const condition = entry.condition ?? (taskId.startsWith("imp_") ? "implicit_ui" : taskId.includes("random") ? "random" : taskId.includes("favorite") ? "favorite" : "semantic_anchor");
  return { taskId, lang, format, condition, temperature, rep };
}
function buildSelfAuditCaveat(sourceMode, harness) {
  if (sourceMode !== "subagent_self_audit") return null;
  const harnessLabel = harness?.trim() || null;
  const harnessSuffixZh = harnessLabel ? `\uFF08\u5BBF\u4E3B\u673A\uFF1A${harnessLabel}\uFF09` : "";
  const harnessSuffixEn = harnessLabel ? ` (host harness: ${harnessLabel})` : "";
  return {
    sourceMode,
    harness: harnessLabel,
    summaryZh: `\u672C\u6B21\u7ED3\u679C\u901A\u8FC7\u5BBF\u4E3B\u673A\u72EC\u7ACB\u5B50\u4EE3\u7406\u91C7\u6837\u5F97\u51FA${harnessSuffixZh}\u3002\u8BF7\u6CE8\u610F\u65B9\u6CD5\u5B66\u8FB9\u754C\uFF1A\u53C2\u8003\u5E93\u4E0E\u51BB\u7ED3\u9608\u503C\u5747\u5728\u5E72\u51C0\u88F8 API \u534F\u8BAE\u4E0B\u6821\u51C6\uFF0C\u800C\u5B50\u4EE3\u7406\u4F1A\u7EE7\u627F\u5BBF\u4E3B\u673A\u5185\u7F6E\u7CFB\u7EDF\u63D0\u793A\u8BCD\u3001\u5DE5\u5177\u58F0\u660E\u4E0E\u5185\u7F6E\u601D\u8003/\u91C7\u6837\u7B56\u7565\uFF08HuePrint \u8BBA\u6587\u8981\u6C42\u5F55\u5165\u4E0E\u5BA1\u8BA1\u8D70\u540C\u4E00\u7CFB\u7EDF\u5305\u88C5\uFF09\uFF0C\u56E0\u6B64\u4EC5\u57FA\u4E8E\u5BBF\u4E3B\u5305\u88C5\u4E0B\u7684\u672A\u5F52\u56E0\u504F\u79BB\u4E0D\u80FD\u8BC1\u660E\u6A21\u578B\u88AB\u66FF\u6362\u3002`,
    summaryEn: `These results were collected via fresh isolated subagents inside the host harness${harnessSuffixEn}. Methodological boundary: reference baselines and frozen thresholds are calibrated under clean raw API calls, whereas subagents inherit the host's built-in system prompt, tool declarations, and reasoning/sampling defaults (the HuePrint protocol requires enrollment and auditing under the same system wrapper); therefore an unattributed mismatch under a wrapped harness does NOT by itself prove model substitution.`,
    guidanceZh: [
      "\u5B50\u4EE3\u7406\u81EA\u68C0\u7684\u7EFC\u5408\u5339\u914D\u5EA6\u4EC5\u57FA\u4E8E\u8272\u5F69\u5206\u5E03\u878D\u5408\u3001\u7F6E\u6362\u68C0\u9A8C\u3001\u6563\u5EA6\u4E0E ABG \u5F52\u56E0\u95E8\u9650\u8BA1\u7B97\uFF0C\u5DF2\u81EA\u52A8\u6392\u9664\u601D\u8003\u7B7E\u540D\u3001response_id\u3001Token \u4E0E\u63D0\u793A\u8BCD\u6CE8\u5165\u7B49\u6E20\u9053\u9065\u6D4B\u9879\uFF08\u5BBF\u4E3B\u673A\u5B50\u4EE3\u7406\u65E0\u6CD5\u8BFB\u53D6\u5E95\u5C42\u63A5\u53E3\u9065\u6D4B\uFF09\u3002",
      "\u534F\u8BAE\u8FB9\u754C\u63D0\u9192\uFF1A\u628A\u88F8 API \u534F\u8BAE\u6821\u51C6\u7684\u51BB\u7ED3\u9608\u503C\u76F4\u63A5\u5957\u5230\u5E26\u957F\u7CFB\u7EDF\u63D0\u793A\u8BCD\u7684 IDE/Agent \u5BBF\u4E3B\u7B54\u5377\u4E0A\uFF0C\u53EF\u80FD\u4EA7\u751F\u663E\u8457\u8BEF\u62D2\uFF1B\u53EA\u6709\u540C\u4E00\u5BBF\u4E3B\u5305\u88C5\u4E0B\u7684\u540C\u7AEF\u5BF9\u6BD4\uFF08`score-compare`\uFF09\u6216\u76F4\u63A5\u88F8 API \u6838\u9A8C\uFF08`check`\uFF09\u624D\u4E25\u683C\u6EE1\u8DB3\u540C\u5305\u88C5\u524D\u63D0\u3002",
      "\u82E5\u9AD8\u5206\u543B\u5408\u6807\u79F0\u6A21\u578B\uFF1A\u5C5E\u4E8E\u5F3A\u6B63\u9762\u8BC1\u636E\uFF0C\u8BF4\u660E\u5373\u4F7F\u53E0\u52A0\u5BBF\u4E3B\u7CFB\u7EDF\u63D0\u793A\u8BCD\uFF0C\u6307\u7EB9\u4ECD\u7A33\u5B9A\u5339\u914D\u3002",
      "\u82E5\u9AD8\u5206\u5F52\u56E0\u5230\u53E6\u4E00\u5B8C\u5168\u4E0D\u540C\u5BB6\u65CF/\u6863\u4F4D\u7684\u6A21\u578B\uFF08\u901A\u8FC7 ABG \u5F52\u56E0\u95E8\u9650\uFF09\uFF1A\u5C5E\u4E8E\u5F3A\u6362\u82AF\u6216\u964D\u7EA7\u4FE1\u53F7\uFF0C\u52A1\u5FC5\u7528\u88F8 API \u76F4\u8FDE `check` / `sig-check` \u590D\u6838\u540E\u518D\u4E0B\u7ED3\u8BBA\u3002",
      "\u82E5\u5448\u504F\u79BB\u4E14\u5168\u5E93\u672A\u5F52\u56E0\uFF1A\u4E0D\u8981\u5B9A\u7F6A\u6362\u82AF\uFF0C\u4F18\u5148\u8003\u8651\u5BBF\u4E3B\u7CFB\u7EDF\u63D0\u793A\u8BCD\u3001\u9ED8\u8BA4\u91C7\u6837\u7B56\u7565\u6216\u5185\u7F6E\u601D\u8003\u6863\u4F4D\u5F15\u8D77\u7684\u5305\u88C5\u504F\u79FB\uFF0C\u53EF\u52A0\u6D4B `stealth` \u6A21\u5F0F\u6216\u7528\u540C\u5BBF\u4E3B `score-compare` \u5BF9\u7167\u4E0D\u540C\u6A21\u578B\u6863\u4F4D\u3002"
    ],
    guidanceEn: [
      "Subagent self-audit composite match scores are computed purely from color distribution fusion, permutation confidence, excess dispersion, and ABG-Core gating\u2014channel telemetry (signatures, response IDs, tokens, prompt injection) is excluded because host subagents cannot read raw API telemetry.",
      "Protocol boundary: applying raw-API-calibrated frozen thresholds to replies generated under a heavy IDE/agent system prompt violates same-wrapper enrollment and can produce false rejections; only same-harness `score-compare` or direct raw API `check` strictly satisfies same-wrapper parity.",
      "Strong match to the claimed model is strong positive evidence despite host system prompt overhead.",
      "High-confidence attribution (passing the ABG gate) to a different family/tier is a strong substitution signal; always confirm with direct raw-API `check` / `sig-check` before concluding.",
      "Unattributed mismatch under a wrapped host must NOT be treated as proven substitution\u2014it frequently reflects host system prompts, tool definitions, sampling, or reasoning defaults. Cross-check with `stealth` mode or same-harness `score-compare`."
    ]
  };
}
function ingestSubagentResponses(options) {
  const sourceMode = options.sourceMode ?? "subagent_self_audit";
  const planMeta = options.plan && "agentEnrollment" in options.plan ? options.plan.agentEnrollment : void 0;
  const clusterEnrollment = options.agentEnrollment || planMeta || options.requireAgentEnrollment ? validateAgentEnrollmentMeta({
    ...planMeta,
    ...options.agentEnrollment ?? {}
  }) : void 0;
  let entries = [];
  if (Array.isArray(options.rawInput)) {
    entries = options.rawInput;
  } else if (options.rawInput && typeof options.rawInput === "object") {
    const obj = options.rawInput;
    if (Array.isArray(obj.responses)) {
      entries = obj.responses;
    } else if (Array.isArray(obj.samples)) {
      const rawSamples = obj.samples;
      if (rawSamples.length > 0 && rawSamples[0]?.parsed && typeof rawSamples[0].parsed === "object") {
        const samples2 = rawSamples.map(
          (s) => clusterEnrollment ? { ...s, agent_enrollment: clusterEnrollment } : s
        );
        const plannedCalls2 = Math.max(
          options.plan?.totalCalls ?? 0,
          typeof obj.plannedCalls === "number" ? obj.plannedCalls : samples2.length
        );
        const failedCalls2 = Math.max(
          typeof obj.failedCalls === "number" ? obj.failedCalls : 0,
          plannedCalls2 - samples2.length
        );
        return {
          samples: samples2,
          plannedCalls: plannedCalls2,
          failedCalls: failedCalls2,
          missingTrialKeys: [],
          sourceMode,
          caveat: buildSelfAuditCaveat(sourceMode, options.harness)
        };
      }
      entries = rawSamples;
    }
  }
  const planByKey = /* @__PURE__ */ new Map();
  if (options.plan) {
    for (const j of options.plan.jobs) {
      planByKey.set(j.trialKey, j);
    }
  }
  const claimed = options.claimedModel?.trim() || options.plan?.claimedModel?.trim() || "";
  const targetSlug = claimed || "self";
  const samples = [];
  const seenKeys = /* @__PURE__ */ new Set();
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
    const meta = planJob ? {
      taskId: planJob.taskId,
      lang: planJob.lang,
      format: planJob.format,
      condition: planJob.condition,
      temperature: typeof planJob.temperature === "number" ? planJob.temperature : 1,
      rep: planJob.rep
    } : inferTaskMetaFromKey(trialKey, e);
    const entryEnrollmentRaw = e.agent_enrollment ?? e.agentEnrollment;
    const entryModel = (entryEnrollmentRaw?.baseModelId ?? e.model ?? "").trim();
    const entryAgent = (entryEnrollmentRaw?.agentName ?? e.agentName ?? e.agent ?? "").trim();
    const entrySub = (entryEnrollmentRaw?.subscriptionTier ?? e.subscriptionTier ?? e.subscription ?? "").trim();
    let sampleAgentEnrollment = clusterEnrollment;
    if (clusterEnrollment) {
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
      const mergedVersion = (entryEnrollmentRaw?.agentVersion ?? e.agentVersion ?? clusterEnrollment.agentVersion ?? "").trim();
      const mergedEffort = (entryEnrollmentRaw?.reasoningEffort ?? e.reasoningEffort ?? clusterEnrollment.reasoningEffort ?? "").trim();
      sampleAgentEnrollment = {
        ...clusterEnrollment,
        ...mergedVersion ? { agentVersion: mergedVersion } : {},
        ...mergedEffort ? { reasoningEffort: mergedEffort } : {}
      };
    } else if (entryEnrollmentRaw || entryAgent && entrySub) {
      sampleAgentEnrollment = validateAgentEnrollmentMeta({
        baseModelId: entryModel || claimed,
        agentName: entryAgent,
        subscriptionTier: entrySub,
        agentVersion: entryEnrollmentRaw?.agentVersion ?? e.agentVersion,
        reasoningEffort: entryEnrollmentRaw?.reasoningEffort ?? e.reasoningEffort,
        enrolledAt: entryEnrollmentRaw?.enrolledAt
      });
    }
    const parsed = parseColorResponse(rawText, meta.format, reasoningText);
    const reportedModel = (e.model ?? e.reported_model ?? claimed).trim() || null;
    const latencyMs = typeof e.latencyMs === "number" ? e.latencyMs : typeof e.latency_ms === "number" ? e.latency_ms : 0;
    samples.push({
      trial_key: trialKey,
      timestamp_utc: (/* @__PURE__ */ new Date()).toISOString(),
      target_id: `subagent:${targetSlug}`,
      protocol: sourceMode === "subagent_self_audit" ? "subagent-self" : "external",
      claimed_model: claimed,
      reported_model: reportedModel,
      provider: sampleAgentEnrollment?.agentName || options.harness?.trim() || "subagent",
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
        neurons: null
      },
      raw_text: rawText,
      explicit_reasoning: reasoningText,
      ...sampleAgentEnrollment ? { agent_enrollment: sampleAgentEnrollment } : {},
      parsed
    });
    seenKeys.add(trialKey);
  }
  const missingTrialKeys = [];
  if (options.plan) {
    for (const j of options.plan.jobs) {
      if (!seenKeys.has(j.trialKey)) {
        missingTrialKeys.push(j.trialKey);
      }
    }
  }
  const plannedCalls = options.plan ? Math.max(options.plan.totalCalls, samples.length + explicitErrorCount) : samples.length + explicitErrorCount;
  const failedCalls = Math.max(explicitErrorCount, plannedCalls - samples.length);
  return {
    samples,
    plannedCalls,
    failedCalls,
    missingTrialKeys,
    sourceMode,
    caveat: buildSelfAuditCaveat(sourceMode, options.harness)
  };
}

// src/forensics/detectors.ts
var B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
var LEAKED_CONTROL_TAG_RE2 = /(<\/?(?:thinking_mode|max_thinking_length|antThinking|system|tool_call|function_calls)[^>]*>|<\|[a-z0-9_]+\|>|\[\/?INST\])/i;
var TRUNCATED_FINISH_REASONS2 = /* @__PURE__ */ new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "incomplete"
]);
var INTERCEPT_SHORT_WORDS = /* @__PURE__ */ new Set(["pong", "ping", "ok", "okay", "hello", "hi", "test"]);
var KNOWN_BRAND_COLORS = [
  { hex: "#D97757", brand: "Anthropic / Claude terracotta" },
  { hex: "#CC785C", brand: "Anthropic / Claude terracotta" }
];
function median2(nums) {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}
function decodeBase58(input) {
  let n = 0n;
  for (const ch of input) {
    const idx = B58_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    n = n * 58n + BigInt(idx);
  }
  return n;
}
function decodeAnthropicMsg01UuidV7(responseId) {
  if (!responseId.startsWith("msg_01") || responseId.length !== 28) {
    return {
      validBase58: false,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null
    };
  }
  const decoded = decodeBase58(responseId.slice(6));
  if (decoded === null) {
    return {
      validBase58: false,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null
    };
  }
  const hex = decoded.toString(16).padStart(32, "0");
  if (hex.length !== 32) {
    return {
      validBase58: true,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null
    };
  }
  const ver = hex[12] ?? "";
  const variant = hex[16] ?? "";
  const isUuidV7 = ver === "7" && ["8", "9", "a", "b"].includes(variant);
  const ts48 = Number(BigInt("0x" + hex.slice(0, 12)));
  const embeddedUtcIso = ts48 >= 15778368e5 && ts48 <= 2524608e6 ? new Date(ts48).toISOString() : null;
  return {
    validBase58: true,
    isUuidV7,
    embeddedUtcIso,
    versionNibble: ver,
    variantNibble: variant
  };
}
function scanLeakedTagsAndRawAnomalies(ep) {
  const findings = [];
  const leakedSamples = [];
  const interceptSamples = [];
  for (const s of ep.samples) {
    const raw = (s.raw_text ?? "").trim();
    if (!raw) continue;
    const tagMatch = LEAKED_CONTROL_TAG_RE2.exec(raw);
    if (tagMatch) {
      leakedSamples.push({
        trialKey: s.trial_key,
        responseId: s.response_id,
        rawText: raw.slice(0, 180),
        detail: `Leaked control tag "${tagMatch[0]}" in raw_text (out=${s.usage?.output_tokens ?? "?"}, rea=${s.usage?.reasoning_tokens ?? "?"})`
      });
    } else if (INTERCEPT_SHORT_WORDS.has(raw.toLowerCase())) {
      interceptSamples.push({
        trialKey: s.trial_key,
        responseId: s.response_id,
        rawText: raw,
        detail: `Short non-color intercept reply "${raw}"`
      });
    }
  }
  if (leakedSamples.length > 0) {
    const hasKiroTag = leakedSamples.some(
      (x) => /thinking_mode|max_thinking_length/i.test(x.rawText)
    );
    findings.push({
      id: `leaked_tag:${ep.label}`,
      severity: "hard_evidence",
      category: "leaked_tag",
      affectedModels: [ep.label],
      title: `${ep.label} \u6B63\u6587\u6F0F\u51FA\u975E\u5B98\u65B9\u63A7\u5236\u6807\u7B7E`,
      observation: `${ep.label} \u5728 ${leakedSamples.length} \u6761\u6837\u672C\u7684\u539F\u59CB\u8F93\u51FA\u4E2D\u76F4\u63A5\u51FA\u73B0\u4E86\u63A7\u5236\u6807\u7B7E\uFF08\u5982 ${leakedSamples[0].rawText}\uFF09\u3002`,
      interpretation: hasKiroTag ? "\u68C0\u6D4B\u5230 `<thinking_mode>` / `<max_thinking_length>` \u7C7B XML \u6CE8\u5165\u6807\u7B7E\u3002Anthropic \u5B98\u65B9\u539F\u751F API \u4E0D\u4F7F\u7528\u6B64\u7C7B\u6B63\u6587\u6807\u7B7E\uFF0C\u8BE5\u7279\u5F81\u5178\u578B\u89C1\u4E8E AWS Kiro / CodeWhisperer \u9006\u5411\u6865\u63A5\u7F51\u5173\uFF08\u5982 kiro2api / kiro-gateway / kiro.rs\uFF09\u6216\u79C1\u6709\u6CE8\u6807\u7B7E\u4E2D\u8F6C\u5C42\u3002" : "\u6A21\u578B\u6B63\u6587\u4E2D\u6F0F\u51FA\u4E86\u5185\u90E8\u63A8\u7406\u6216\u5BF9\u8BDD\u6A21\u677F\u63A7\u5236\u6807\u7B7E\uFF0C\u8BF4\u660E\u8BF7\u6C42\u5F88\u53EF\u80FD\u7ECF\u8FC7\u4E86\u81EA\u5B9A\u4E49\u6A21\u677F\u62FC\u63A5\u6216\u975E\u6807\u51C6\u9006\u5411\u4EE3\u7406\u5C42\u3002",
      evidenceSamples: leakedSamples.slice(0, 5)
    });
  }
  if (interceptSamples.length > 0) {
    findings.push({
      id: `intercept_word:${ep.label}`,
      severity: "hard_evidence",
      category: "leaked_tag",
      affectedModels: [ep.label],
      title: `${ep.label} \u7591\u4F3C\u89E6\u53D1\u7F51\u5173\u63A2\u9488\u62E6\u622A`,
      observation: `${ep.label} \u6709 ${interceptSamples.length} \u6761\u6837\u672C\u8FD4\u56DE\u4E86\u975E\u989C\u8272\u77ED\u8BCD\uFF08\u5982 "${interceptSamples[0].rawText}"\uFF09\u3002`,
      interpretation: "\u90E8\u5206\u4E2D\u8F6C\u7F51\u5173\u4F1A\u9488\u5BF9\u6D4B\u8272/\u63A2\u9488\u5173\u952E\u8BCD\u76F4\u63A5\u77ED\u8DEF\u8FD4\u56DE\u56FA\u5B9A\u77ED\u8BCD\uFF08\u5982 pong\uFF09\uFF0C\u5EFA\u8BAE\u6539\u7528 Stealth\uFF08\u9690\u5F0F CSS\uFF09\u6A21\u5F0F\u590D\u6D4B\u3002",
      evidenceSamples: interceptSamples.slice(0, 5)
    });
  }
  return findings;
}
function analyzeResponseIds(ep) {
  const uniqueIds = /* @__PURE__ */ new Set();
  const prefixShapes = {};
  let totalWithId = 0;
  let msg01Count = 0;
  let msg01ValidBase58Count = 0;
  let msg01UuidV7Count = 0;
  const embeddedTimes = [];
  for (const s of ep.samples) {
    const id = s.response_id?.trim();
    if (!id) continue;
    totalWithId++;
    uniqueIds.add(id);
    const shapeKey = `${id.slice(0, Math.min(8, id.length))}(len=${id.length})`;
    prefixShapes[shapeKey] = (prefixShapes[shapeKey] ?? 0) + 1;
    if (id.startsWith("msg_01")) {
      msg01Count++;
      const dec = decodeAnthropicMsg01UuidV7(id);
      if (dec.validBase58) msg01ValidBase58Count++;
      if (dec.isUuidV7) msg01UuidV7Count++;
      if (dec.embeddedUtcIso) embeddedTimes.push(dec.embeddedUtcIso);
    }
  }
  embeddedTimes.sort();
  const stats = {
    totalWithId,
    uniqueCount: uniqueIds.size,
    msg01Count,
    msg01ValidBase58Count,
    msg01UuidV7Count,
    firstTimestampUtc: embeddedTimes[0] ?? null,
    lastTimestampUtc: embeddedTimes[embeddedTimes.length - 1] ?? null,
    prefixShapes
  };
  const findings = [];
  if (msg01Count > 0 && msg01ValidBase58Count < msg01Count) {
    findings.push({
      id: `non_b58_msg01:${ep.label}`,
      severity: "hard_evidence",
      category: "response_id",
      affectedModels: [ep.label],
      title: `${ep.label} \u5B58\u5728\u975E\u5408\u89C4 Base58 \u7684 msg_01 \u54CD\u5E94\u7F16\u53F7`,
      observation: `${msg01Count} \u6761 msg_01 \u7F16\u53F7\u4E2D\u6709 ${msg01Count - msg01ValidBase58Count} \u6761\u5305\u542B\u975E\u6CD5 Base58 \u5B57\u7B26\u6216\u957F\u5EA6\u5F02\u5E38\u3002`,
      interpretation: "\u5B98\u65B9 Anthropic API \u7684 msg_01 \u7F16\u53F7\u4E25\u683C\u91C7\u7528 28 \u4F4D Base58\uFF08\u4E0D\u542B 0/O/I/l\uFF09\uFF0C\u8FDD\u89C4\u5B57\u7B26\u51E0\u4E4E\u5FC5\u7136\u51FA\u81EA\u7B2C\u4E09\u65B9\u4E2D\u8F6C\u672C\u5730\u4F2A\u9020\u3002"
    });
  } else if (msg01Count >= 10 && msg01UuidV7Count === msg01Count) {
    findings.push({
      id: `uuidv7_note:${ep.label}`,
      severity: "note",
      category: "response_id",
      affectedModels: [ep.label],
      title: `${ep.label} \u54CD\u5E94\u7F16\u53F7\u4E3A\u5408\u89C4 msg_01 UUIDv7\uFF08\u6CE8\u610F\uFF1A\u4E0D\u80FD\u5355\u72EC\u8BC1\u660E\u5B98\u65B9\u76F4\u8FDE\uFF09`,
      observation: `\u5168\u90E8 ${msg01Count} \u6761 msg_01 \u7F16\u53F7\u5747\u7B26\u5408 128 \u4F4D RFC-9562 UUIDv7 \u683C\u5F0F\uFF08\u5185\u5D4C\u65F6\u95F4 ${stats.firstTimestampUtc ?? "?"} \u2192 ${stats.lastTimestampUtc ?? "?"}\uFF09\u3002`,
      interpretation: "UUIDv7 \u4EC5\u7531\u6BEB\u79D2\u65F6\u95F4\u6233\u4E0E\u968F\u673A\u4F4D\u62FC\u88C5\u800C\u6210\uFF0C\u4E0D\u542B\u4EFB\u4F55\u5BC6\u7801\u5B66\u7B7E\u540D\uFF1B\u9006\u5411\u7F51\u5173\u6216\u4F2A\u9020\u4E2D\u8F6C\u6570\u884C\u4EE3\u7801\u5373\u53EF\u5B9E\u65F6\u751F\u6210\u5B8C\u5168\u5408\u89C4\u7684 msg_01 \u7F16\u53F7\uFF0C\u4E0D\u53EF\u636E\u6B64\u63A8\u7FFB\u989C\u8272/\u6807\u7B7E/Token \u5F02\u5E38\u3002"
    });
  }
  return { stats, findings };
}
function analyzeEndpointTokens(ep) {
  const ins = [];
  const outs = [];
  const reas = [];
  let cotNonZeroCount = 0;
  const hexVisibleDist = {};
  const rgbVisibleDist = {};
  const arithmeticAnomalies = [];
  const rawToDiffs = /* @__PURE__ */ new Map();
  const cellInputMap = {};
  const runHasSeparateReasoningBilling = ep.samples.some(
    (s) => typeof s.usage?.output_tokens === "number" && typeof s.usage?.reasoning_tokens === "number" && Number.isFinite(s.usage.output_tokens) && Number.isFinite(s.usage.reasoning_tokens) && s.usage.reasoning_tokens > 0 && s.usage.output_tokens < s.usage.reasoning_tokens
  );
  for (const s of ep.samples) {
    const u = s.usage;
    const inTok = typeof u?.input_tokens === "number" ? u.input_tokens : null;
    const outTok = typeof u?.output_tokens === "number" ? u.output_tokens : null;
    const reaTok = typeof u?.reasoning_tokens === "number" ? u.reasoning_tokens : null;
    if (inTok !== null) {
      ins.push(inTok);
      const ck = `${s.task_id}|${s.lang}`;
      if (!(ck in cellInputMap)) cellInputMap[ck] = inTok;
    }
    if (outTok !== null) outs.push(outTok);
    if (reaTok !== null) {
      reas.push(reaTok);
      if (reaTok > 0) cotNonZeroCount++;
    }
    if (outTok !== null && reaTok !== null && outTok > reaTok && !runHasSeparateReasoningBilling) {
      const diff = outTok - reaTok;
      const raw = (s.raw_text ?? "").trim();
      const key = String(diff);
      if (s.format === "hex") {
        hexVisibleDist[key] = (hexVisibleDist[key] ?? 0) + 1;
        if (s.parsed.status === "valid" && /^#[0-9a-fA-F]{6}$/.test(raw) && diff <= 1) {
          arithmeticAnomalies.push({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: raw,
            format: s.format,
            outputTokens: outTok,
            reasoningTokens: reaTok,
            visibleDiff: diff
          });
        }
      } else if (s.format === "rgb_triplet") {
        rgbVisibleDist[key] = (rgbVisibleDist[key] ?? 0) + 1;
        if (s.parsed.status === "valid" && /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(raw) && diff <= 2) {
          arithmeticAnomalies.push({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: raw,
            format: s.format,
            outputTokens: outTok,
            reasoningTokens: reaTok,
            visibleDiff: diff
          });
        }
      }
      if (raw && (s.format === "hex" || s.format === "rgb_triplet") && s.parsed.status === "valid") {
        if (!rawToDiffs.has(raw)) rawToDiffs.set(raw, /* @__PURE__ */ new Set());
        rawToDiffs.get(raw).add(diff);
      }
    }
  }
  const unstableRawVisibleTokens = [];
  for (const [rawText, diffs] of rawToDiffs) {
    if (diffs.size > 1) {
      unstableRawVisibleTokens.push({
        rawText,
        observedDiffs: Array.from(diffs).sort((a, b) => a - b)
      });
    }
  }
  const zhEnDiffs = [];
  const tasks = new Set(Object.keys(cellInputMap).map((k) => k.split("|")[0]));
  for (const t of tasks) {
    const enVal = cellInputMap[`${t}|en`];
    const zhVal = cellInputMap[`${t}|zh`];
    if (typeof enVal === "number" && typeof zhVal === "number") {
      zhEnDiffs.push(zhVal - enVal);
    }
  }
  const stats = {
    inputTokenRange: ins.length > 0 ? [Math.min(...ins), Math.max(...ins)] : null,
    outputTokenRange: outs.length > 0 ? [Math.min(...outs), Math.max(...outs)] : null,
    outputTokenMedian: median2(outs),
    reasoningTokenRange: reas.length > 0 ? [Math.min(...reas), Math.max(...reas)] : null,
    reasoningTokenMedian: median2(reas),
    cotNonZeroCount,
    cotRate: ep.samples.length > 0 ? cotNonZeroCount / ep.samples.length : 0,
    hexVisibleTokenDist: hexVisibleDist,
    rgbVisibleTokenDist: rgbVisibleDist,
    arithmeticAnomalies,
    unstableRawVisibleTokens,
    zhMinusEnInputRange: zhEnDiffs.length > 0 ? [Math.min(...zhEnDiffs), Math.max(...zhEnDiffs)] : null
  };
  const findings = [];
  if (arithmeticAnomalies.length > 0) {
    findings.push({
      id: `token_arithmetic:${ep.label}`,
      severity: "note",
      category: "token_arithmetic",
      affectedModels: [ep.label],
      title: `${ep.label} \u51FA\u73B0\u504F\u4F4E\u53EF\u89C1 Token \u5DEE\u503C\uFF08\u8BA1\u8D39\u53E3\u5F84\u8BCA\u65AD\u7EBF\u7D22\uFF09`,
      observation: `${arithmeticAnomalies.length} \u6761\u6709\u6548\u8272\u503C\u6837\u672C\u7684 (output_tokens - reasoning_tokens) \u4EC5\u5269 1\u20132 \u4E2A\u53EF\u89C1 token\uFF08\u4F8B\u5982 "${arithmeticAnomalies[0].rawText}" \u62A5\u544A output=${arithmeticAnomalies[0].outputTokens}, reasoning=${arithmeticAnomalies[0].reasoningTokens}\uFF0C\u5DEE\u503C ${arithmeticAnomalies[0].visibleDiff} token\uFF09\u3002`,
      interpretation: "\u90E8\u5206\u4E0A\u6E38\u4F9B\u5E94\u5546\u91C7\u7528\u4E0E\u6B63\u6587\u4E0D\u540C\u7684\u7EDF\u8BA1\u53E3\u5F84\u62C6\u5206 reasoning_tokens\uFF0C\u4E5F\u53EF\u80FD\u53CD\u6620\u4EE3\u7406\u5C42\u4F30\u7B97\u4E86 usage \u5B57\u6BB5\uFF1B\u672C\u9879\u4EC5\u4F5C\u4E3A\u8F85\u52A9\u8BA1\u8D39\u8BCA\u65AD\u7EBF\u7D22\uFF0C\u4E0D\u5355\u72EC\u4F5C\u4E3A\u6362\u82AF\u5B9A\u7F6A\u6216\u6263\u5206\u4F9D\u636E\u3002",
      evidenceSamples: arithmeticAnomalies.slice(0, 5).map((a) => ({
        trialKey: a.trialKey,
        responseId: a.responseId,
        rawText: a.rawText,
        detail: `out=${a.outputTokens}, rea=${a.reasoningTokens}, visible_diff=${a.visibleDiff}`
      }))
    });
  }
  const nonTruncSamples = ep.samples.filter((s) => {
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) return false;
    const fr = (s.finish_reason ?? "").trim().toLowerCase();
    return !TRUNCATED_FINISH_REASONS2.has(fr);
  });
  if (nonTruncSamples.length >= 12) {
    const outCounts = /* @__PURE__ */ new Map();
    for (const s of nonTruncSamples) {
      const v = Math.round(s.usage.output_tokens);
      outCounts.set(v, (outCounts.get(v) ?? 0) + 1);
    }
    const [topVal, topCount] = Array.from(outCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (topVal >= 32 && topCount / nonTruncSamples.length >= 0.9) {
      const peggedSamples = nonTruncSamples.filter(
        (s) => Math.round(s.usage.output_tokens) === topVal
      );
      const distinctRaws = new Set(
        peggedSamples.map((s) => (s.raw_text ?? "").trim()).filter((txt) => txt.length > 0)
      );
      const explainedByReasoning = peggedSamples.filter(
        (s) => typeof s.usage?.reasoning_tokens === "number" && s.usage.reasoning_tokens > 0
      ).length;
      if (distinctRaws.size >= 4 && explainedByReasoning / peggedSamples.length < 0.5) {
        findings.push({
          id: `constant_pegged_output_tokens:${ep.label}`,
          severity: "strong_signal",
          category: "token_arithmetic",
          affectedModels: [ep.label],
          title: `${ep.label} \u8F93\u51FA Token \u6052\u5B9A\u9501\u6B7B\u5728 ${topVal}\uFF08\u7591\u4F3C\u4F2A\u9020\u6216\u6309\u4E0A\u9650\u8BA1\u8D39\uFF09`,
          observation: `${topCount}/${nonTruncSamples.length} \u6761\u672A\u622A\u65AD\u8C03\u7528\u5728\u4EA7\u51FA ${distinctRaws.size} \u79CD\u4E0D\u540C\u8272\u503C\u6587\u672C\u65F6\uFF0Cusage.output_tokens \u4E00\u5F8B\u4E0A\u62A5\u4E3A ${topVal}\uFF08\u4E14\u65E0\u5BF9\u5E94 reasoning_tokens\uFF09\u3002`,
          interpretation: "\u771F\u5B9E\u6A21\u578B\u8F93\u51FA\u4E0D\u540C\u957F\u5EA6\u7684 Hex/RGB \u6587\u672C\u4E0D\u53EF\u80FD\u5168\u90E8\u6070\u597D\u6D88\u8017\u5B8C\u5168\u76F8\u540C\u7684\u504F\u9AD8\u8F93\u51FA Token\uFF1B\u8BE5\u7279\u5F81\u5F3A\u70C8\u6307\u5411\u4E2D\u8F6C\u7AD9\u6309 max_tokens \u56FA\u5B9A\u6263\u8D39\u6216\u4F2A\u9020\u4E86 usage \u8BA1\u8D39\u5B57\u6BB5\u3002",
          evidenceSamples: peggedSamples.slice(0, 5).map((s) => ({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: (s.raw_text ?? "").trim().slice(0, 120),
            detail: `out=${s.usage?.output_tokens}, finish_reason=${s.finish_reason ?? "null"}`
          }))
        });
      }
    }
  }
  if (unstableRawVisibleTokens.length >= 3) {
    findings.push({
      id: `token_instability:${ep.label}`,
      severity: "strong_signal",
      category: "tokenizer_mismatch",
      affectedModels: [ep.label],
      title: `${ep.label} \u76F8\u540C\u6587\u672C\u7684\u53EF\u89C1\u8F93\u51FA Token \u6570\u53D1\u751F\u6F02\u79FB`,
      observation: `\u5171\u6709 ${unstableRawVisibleTokens.length} \u4E2A\u5B8C\u5168\u76F8\u540C\u7684\u8272\u503C\u6587\u672C\uFF08\u5982 ${unstableRawVisibleTokens.slice(0, 3).map((x) => `${x.rawText} -> [${x.observedDiffs.join("/")}]`).join("\u3001")}\uFF09\u5728\u540C\u4E00\u6A21\u578B\u4E0B\u5BF9\u5E94\u4E0D\u540C\u7684 (output_tokens - reasoning_tokens)\u3002`,
      interpretation: "\u5728\u786E\u5B9A\u6027\u539F\u751F API \u4E2D\uFF0C\u540C\u4E00\u6A21\u578B\u8F93\u51FA\u540C\u4E00\u4E32\u7CBE\u786E\u8272\u503C\u5E94\u5BF9\u5E94\u7A33\u5B9A\u7684\u53EF\u89C1 token \u6570\uFF1B\u6D6E\u52A8\u901A\u5E38\u610F\u5473\u7740\u4EE3\u7406\u5C42\u4F30\u7B97/\u622A\u65AD\u8FB9\u754C\u4E0D\u7A33\u5B9A\uFF0C\u6216\u540E\u7AEF\u6DF7\u63A5\u4E86\u4E0D\u540C\u5206\u8BCD\u5668\u7684\u4E0A\u6E38\u901A\u9053\u3002"
    });
  }
  return { stats, findings, cellInputMap };
}
function analyzeCrossEndpointInputTokens(endpointCellMaps) {
  const findings = [];
  if (endpointCellMaps.length < 2) return findings;
  for (let i = 0; i < endpointCellMaps.length; i++) {
    for (let j = i + 1; j < endpointCellMaps.length; j++) {
      const a = endpointCellMaps[i];
      const b = endpointCellMaps[j];
      const shared = Object.keys(a.cellInputMap).filter((k) => k in b.cellInputMap);
      if (shared.length < 10) continue;
      const deltas = shared.map((k) => a.cellInputMap[k] - b.cellInputMap[k]);
      const uniqueDeltas = Array.from(new Set(deltas));
      if (uniqueDeltas.length === 1 && uniqueDeltas[0] !== 0) {
        findings.push({
          id: `constant_input_offset:${a.label}:${b.label}`,
          severity: "strong_signal",
          category: "tokenizer_mismatch",
          affectedModels: [a.label, b.label],
          title: `${a.label} \u4E0E ${b.label} \u5728\u5168\u90E8 ${shared.length} \u4E2A\u4E2D\u82F1\u6587\u683C\u70B9\u4E0A\u5B58\u5728\u6052\u5B9A\u8F93\u5165 Token \u5DEE\uFF08${uniqueDeltas[0] > 0 ? "+" : ""}${uniqueDeltas[0]}\uFF09`,
          observation: `\u8DE8 ${shared.length} \u9053\u4E2D\u82F1\u6587\u9898\u76EE\uFF0C\u4E24\u8005\u7684 input_tokens \u9010\u683C\u76F8\u5DEE\u6070\u597D ${uniqueDeltas[0]}\uFF08\u96F6\u6CE2\u52A8\uFF09\u3002`,
          interpretation: "\u8DE8\u4E2D\u82F1\u6587\u4ECD\u4FDD\u6301\u5B8C\u5168\u6052\u5B9A\u7684\u6574\u6570\u5DEE\uFF0C\u8BF4\u660E\u4E24\u8005\u5171\u4EAB\u540C\u4E00\u5957\u5206\u8BCD\u5668\uFF08\u6216\u540C\u4E00\u5957\u7F51\u5173\u672C\u5730\u4F30\u7B97\u5668\uFF09\uFF0C\u4F46\u5176\u4E2D\u4E00\u65B9\u5728\u6A21\u677F\u5305\u88C5/\u601D\u8003\u63A7\u5236\u6807\u7B7E\u4E0A\u591A\u51FA\u6216\u5C11\u6389\u4E86\u56FA\u5B9A\u957F\u5EA6\u7684\u524D\u7F00\u5F00\u9500\u3002"
        });
      }
    }
  }
  return findings;
}
function analyzeSyntaxAndBrandColors(ep, refModel) {
  let hexTotal = 0;
  let hexLowerCount = 0;
  let rgbTotal = 0;
  let rgbSpacedCount = 0;
  const brandHitCounts = /* @__PURE__ */ new Map();
  for (const s of ep.samples) {
    const visible = (s.parsed.visible_text ?? s.raw_text ?? "").trim();
    if (s.format === "hex" && s.parsed.status === "valid") {
      hexTotal++;
      const syn = s.parsed.syntax;
      if (syn && "letter_case" in syn) {
        if (syn.letter_case === "lower" || syn.letter_case === "mixed") {
          hexLowerCount++;
        }
      } else {
        const hexMatch = /#?([0-9a-fA-F]{6})\b/.exec(visible);
        if (hexMatch && /[a-f]/.test(hexMatch[1])) {
          hexLowerCount++;
        }
      }
    } else if (s.format === "rgb_triplet" && s.parsed.status === "valid") {
      rgbTotal++;
      const syn = s.parsed.syntax;
      if (syn && "space_after_comma" in syn) {
        if (syn.space_after_comma) rgbSpacedCount++;
      } else {
        const rgbMatch = /\b\d{1,3},\s*\d{1,3},\s*\d{1,3}\b/.exec(visible);
        if (rgbMatch && /,\s+/.test(rgbMatch[0])) {
          rgbSpacedCount++;
        }
      }
    }
    if (s.task_id === "hex_favorite" && s.parsed.canonical_hex) {
      const hit = KNOWN_BRAND_COLORS.find((b) => b.hex === s.parsed.canonical_hex);
      if (hit) {
        const ck = `${s.task_id}|${s.lang}`;
        const key = `${ck}|${hit.hex}`;
        const cur = brandHitCounts.get(key);
        if (cur) cur.count++;
        else brandHitCounts.set(key, { cellKey: ck, hex: hit.hex, count: 1, brand: hit.brand });
      }
    }
  }
  let refRgbSpacedRate = null;
  if (refModel) {
    let refSpaced = 0;
    let refNoSpace = 0;
    for (const cell of Object.values(refModel.cells ?? {})) {
      refSpaced += cell.syntaxCounts?.["space:True"] ?? 0;
      refNoSpace += cell.syntaxCounts?.["space:False"] ?? 0;
    }
    if (refSpaced + refNoSpace >= 10) {
      refRgbSpacedRate = refSpaced / (refSpaced + refNoSpace);
    }
  }
  const brandColorHits = Array.from(brandHitCounts.values());
  const stats = {
    hexTotal,
    hexLowerCount,
    rgbTotal,
    rgbSpacedCount,
    refRgbSpacedRate,
    brandColorHits
  };
  const findings = [];
  if (rgbTotal >= 12 && refRgbSpacedRate !== null) {
    const obsRate = rgbSpacedCount / rgbTotal;
    if (obsRate >= 0.25 && refRgbSpacedRate <= 0.05) {
      findings.push({
        id: `rgb_space_drift:${ep.label}`,
        severity: "strong_signal",
        category: "syntax_drift",
        affectedModels: [ep.label],
        title: `${ep.label} \u7684 RGB \u8F93\u51FA\u683C\u5F0F\u8BED\u6CD5\u663E\u8457\u504F\u79BB\u771F\u54C1\u57FA\u7EBF`,
        observation: `\u5B9E\u6D4B RGB \u9017\u53F7\u540E\u5E26\u7A7A\u683C\u6BD4\u4F8B\u4E3A ${(obsRate * 100).toFixed(1)}%\uFF08${rgbSpacedCount}/${rgbTotal}\uFF09\uFF0C\u800C\u53C2\u8003\u5E93\u771F\u54C1\u51E0\u4E4E\u4E0D\u5E26\u7A7A\u683C\uFF08${(refRgbSpacedRate * 100).toFixed(1)}%\uFF09\u3002`,
        interpretation: "\u9017\u53F7\u7A7A\u683C\u4E60\u60EF\u662F\u6A21\u578B\u540E\u8BAD\u7EC3\u683C\u5F0F\u504F\u597D\u7684\u5F3A\u65C1\u8DEF\u4FE1\u53F7\uFF0C\u5927\u5E45\u504F\u79BB\u771F\u54C1\u57FA\u7EBF\u901A\u5E38\u610F\u5473\u7740\u5E95\u5C42\u5E76\u975E\u540C\u6B3E\u5B98\u65B9\u6743\u91CD\u6216\u5B58\u5728\u4E0D\u540C\u6307\u4EE4\u6A21\u677F\u3002"
      });
    }
  }
  if (brandColorHits.length > 0) {
    findings.push({
      id: `brand_color:${ep.label}`,
      severity: "note",
      category: "brand_color_clue",
      affectedModels: [ep.label],
      title: `${ep.label} \u5728\u504F\u597D\u8272\u4E2D\u591A\u6B21\u8F93\u51FA\u7279\u5B9A\u54C1\u724C\u4EE3\u8868\u8272`,
      observation: brandColorHits.map((h) => `${h.cellKey} \u51FA\u73B0 ${h.hex}\uFF08${h.count} \u6B21\uFF0C${h.brand}\uFF09`).join("\uFF1B"),
      interpretation: "\u504F\u597D\u8272\u547D\u4E2D\u54C1\u724C\u5B98\u65B9\u4E3B\u8272\u662F\u4E00\u6761\u6709\u4EF7\u503C\u7684\u8EAB\u4EFD\u7EBF\u7D22\uFF1A\u53EF\u80FD\u8BF4\u660E\u5E95\u5C42\u6A21\u578B\u672C\u8EAB\u5C5E\u4E8E\u8BE5\u5BB6\u65CF\u53D8\u4F53\uFF0C\u4E5F\u53EF\u80FD\u8BF4\u660E\u4EE3\u7406/\u5BBF\u4E3B\u6CE8\u5165\u4E86\u660E\u786E\u5E26\u6709\u8BE5\u54C1\u724C\u8EAB\u4EFD\u7684\u7CFB\u7EDF\u63D0\u793A\u8BCD\uFF08\u5982 'You are Claude'\uFF09\u3002"
    });
  }
  return { stats, findings };
}
function refCellsToSummaryMap(cells) {
  const out = {};
  for (const [k, v] of Object.entries(cells)) {
    const s = summarizeReferenceCell(v);
    if (s.n_valid > 0) out[k] = s;
  }
  return out;
}
async function computePairwiseMatrix(endpoints, resolvedRefs, library, thresholds) {
  const matrix = [];
  const findings = [];
  if (endpoints.length < 2) return { matrix, findings };
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const a = endpoints[i];
      const b = endpoints[j];
      const [cmpSame, cmpCross] = await Promise.all([
        compareEndpoints({
          samplesA: a.samples,
          samplesB: b.samples,
          compareMode: "same_gateway",
          thresholds,
          permutations: 200
        }),
        compareEndpoints({
          samplesA: a.samples,
          samplesB: b.samples,
          compareMode: "cross_provider",
          thresholds,
          permutations: 0
        })
      ]);
      const refA = resolvedRefs.get(a.label) ?? null;
      const refB = resolvedRefs.get(b.label) ?? null;
      let referencePairStd = null;
      let referencePairCot = null;
      if (refA && refB && refA.id !== refB.id) {
        const stdAgg = computeAggregateDistance(
          refCellsToSummaryMap(refA.cells),
          refCellsToSummaryMap(refB.cells),
          { includeReasoningSideChannel: false }
        );
        if (stdAgg) {
          referencePairStd = {
            u: stdAgg.metrics.u_reg_clipped,
            e: stdAgg.metrics.energy_reg,
            h: stdAgg.metrics.hybrid
          };
        }
        if (refA.cotCells && refB.cotCells) {
          const cotAgg = computeAggregateDistance(
            refCellsToSummaryMap(refA.cotCells),
            refCellsToSummaryMap(refB.cotCells),
            { includeReasoningSideChannel: false }
          );
          if (cotAgg) {
            referencePairCot = {
              u: cotAgg.metrics.u_reg_clipped,
              e: cotAgg.metrics.energy_reg,
              h: cotAgg.metrics.hybrid
            };
          }
        }
      }
      const uVal = cmpSame.metrics?.u_reg_clipped ?? null;
      const pVal = cmpSame.permutationPValue ?? null;
      const tauMid = cmpSame.thresholdTauMid || 0.059;
      const identity = (id) => gptReferenceId(normalizeModelToken(id))?.replace(/^openai\//, "") ?? id.toLowerCase();
      const distinctClaimedModels = refA && refB ? refA.id !== refB.id : identity(a.claimedModel) !== identity(b.claimedModel);
      const indistinguishable = cmpSame.verdict !== "insufficient_data" && cmpSame.verdict !== "different_model" && (uVal !== null && uVal <= tauMid || cmpCross.verdict === "same_model") && (pVal === null || pVal >= 0.05);
      const suspectedSharedBackend = Boolean(distinctClaimedModels && indistinguishable);
      matrix.push({
        modelA: a.label,
        modelB: b.label,
        uRegClipped: uVal,
        energyReg: cmpSame.metrics?.energy_reg ?? 0,
        hybrid: cmpSame.metrics?.hybrid ?? 0,
        hexJsd: cmpSame.metrics?.hex_jsd ?? 0,
        permutationPValue: pVal,
        sameGatewayVerdict: cmpSame.verdict,
        crossProviderVerdict: cmpCross.verdict,
        referencePairStd,
        referencePairCot,
        suspectedSharedBackend
      });
      if (suspectedSharedBackend) {
        const refCompareNote = referencePairStd ? `\u4F5C\u4E3A\u5BF9\u7167\uFF0C\u771F\u54C1\u5E93\u4E2D ${refA?.id} \u4E0E ${refB?.id} \u7684\u53C2\u8003\u8DDD\u79BB\u4E3A u=${referencePairStd.u?.toFixed(4) ?? "n/a"}, hybrid=${referencePairStd.h.toFixed(4)}\u3002` : "";
        findings.push({
          id: `duplicate_backend:${a.label}:${b.label}`,
          severity: "strong_signal",
          category: "duplicate_backend",
          affectedModels: [a.label, b.label],
          title: `${a.label} \u4E0E ${b.label} \u5B9E\u6D4B\u989C\u8272\u5206\u5E03\u9AD8\u5EA6\u91CD\u53E0\uFF08\u7591\u4F3C\u6307\u5411\u540C\u4E00\u5E95\u5C42\u6A21\u578B\uFF09`,
          observation: `\u4E24\u7AEF\u53E3\u5B9E\u6D4B\u8DDD\u79BB\u843D\u5165\u540C\u6A21\u578B\u95E8\u69DB\uFF08u=${uVal?.toFixed(4) ?? "n/a"} \u2264 ${tauMid.toFixed(4)}, hybrid=${(cmpSame.metrics?.hybrid ?? 0).toFixed(4)}, \u7F6E\u6362\u68C0\u9A8C p=${pVal?.toFixed(3) ?? "n/a"}\uFF09\u3002${refCompareNote}`,
          interpretation: "\u540C\u7AD9\u4E24\u4E24\u67E5\u91CD\u53EA\u80FD\u63D0\u4F9B\u7EBF\u7D22\u3002\u540C\u5BB6\u65CF\u7684\u4E0D\u540C\u578B\u53F7\u4E5F\u53EF\u80FD\u4EA7\u751F\u76F8\u4F3C\u7684\u989C\u8272\u5206\u5E03\u3002\u8BF7\u7ED3\u5408\u54CD\u5E94\u5934\u3001\u601D\u8003\u7B7E\u540D\u548C Token \u7EDF\u8BA1\uFF0C\u589E\u52A0\u6837\u672C\u5E76\u5206\u65F6\u6BB5\u590D\u6838\u3002"
        });
      }
    }
  }
  void library;
  return { matrix, findings };
}

// src/forensics/inputAdapter.ts
function inferFormatFromTaskId(taskId) {
  if (taskId.startsWith("rgb_")) return "rgb_triplet";
  if (taskId.startsWith("word_")) return "single_word";
  return "hex";
}
function hexToRgbString(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${n >> 16 & 255},${n >> 8 & 255},${n & 255}`;
}
function normalizeSamples(rawList, defaultClaimedModel) {
  const out = [];
  const tupleRepCounters = /* @__PURE__ */ new Map();
  for (const item of rawList) {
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
      const normalizedRaw = format === "rgb_triplet" && /^#?[0-9a-fA-F]{6}$/.test(rawVal) ? hexToRgbString(rawVal) ?? rawVal : rawVal;
      const cellKey = `${taskId}|${lang}`;
      const rep = (tupleRepCounters.get(cellKey) ?? 0) + 1;
      tupleRepCounters.set(cellKey, rep);
      const claimed2 = defaultClaimedModel || "unknown";
      const parsed2 = parseColorResponse(normalizedRaw, format, "");
      out.push({
        trial_key: `${claimed2}|${taskId}|${lang}|r${rep}`,
        timestamp_utc: (/* @__PURE__ */ new Date()).toISOString(),
        target_id: `compact:${claimed2}`,
        protocol: "unknown",
        claimed_model: claimed2,
        reported_model: null,
        provider: "unknown",
        task_id: taskId,
        condition: taskId.startsWith("imp_") ? "implicit_ui" : "semantic_anchor",
        format,
        lang,
        temperature: 1,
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
          neurons: null
        },
        raw_text: normalizedRaw,
        explicit_reasoning: "",
        parsed: parsed2
      });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const s = item;
    if (!s.task_id || !s.lang || !s.format) continue;
    const rawText = typeof s.raw_text === "string" ? s.raw_text : "";
    const explicitReasoning = typeof s.explicit_reasoning === "string" ? s.explicit_reasoning : "";
    const parsed = s.parsed && typeof s.parsed === "object" && typeof s.parsed.status === "string" ? s.parsed : parseColorResponse(rawText, s.format, explicitReasoning);
    const claimed = s.claimed_model ?? defaultClaimedModel ?? "unknown";
    out.push({
      trial_key: s.trial_key ?? (typeof s.temperature === "number" && Math.abs(s.temperature - 1) > 1e-4 ? `${claimed}|${s.task_id}|${s.lang}|T${s.temperature}|r${s.rep ?? 1}` : `${claimed}|${s.task_id}|${s.lang}|r${s.rep ?? 1}`),
      timestamp_utc: s.timestamp_utc ?? (/* @__PURE__ */ new Date()).toISOString(),
      target_id: s.target_id ?? `${s.protocol ?? "unknown"}:${claimed}`,
      protocol: s.protocol ?? "unknown",
      claimed_model: claimed,
      reported_model: s.reported_model ?? claimed,
      provider: s.provider ?? "unknown",
      task_id: s.task_id,
      condition: s.condition ?? (s.task_id.startsWith("imp_") ? "implicit_ui" : "semantic_anchor"),
      format: s.format,
      lang: s.lang,
      temperature: typeof s.temperature === "number" ? s.temperature : 1,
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
        neurons: null
      },
      ...s.anthropic_telemetry ? { anthropic_telemetry: s.anthropic_telemetry } : {},
      raw_text: rawText,
      explicit_reasoning: explicitReasoning,
      parsed
    });
  }
  return out;
}
function detectLegacySummaryOnlyExport(rawData) {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) return null;
  const root = rawData;
  if (!Array.isArray(root.outcomes) || root.outcomes.length === 0) return null;
  const models = [];
  let hasAnySamples = false;
  let hasSummaryReports = false;
  for (const rawOutcome of root.outcomes) {
    if (!rawOutcome || typeof rawOutcome !== "object") continue;
    const o = rawOutcome;
    const stdRes = o.standardResult;
    const stealthRes = o.stealthResult;
    if (Array.isArray(stdRes?.samples) && stdRes.samples.length > 0 || Array.isArray(stealthRes?.samples) && stealthRes.samples.length > 0) {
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
function extractEndpointSampleSets(rawData) {
  if (!rawData) return [];
  if (Array.isArray(rawData)) {
    const samples = normalizeSamples(rawData);
    const byModel = /* @__PURE__ */ new Map();
    for (const s of samples) {
      const key = s.claimed_model || s.target_id || "unknown";
      if (!byModel.has(key)) byModel.set(key, []);
      byModel.get(key).push(s);
    }
    return Array.from(byModel.entries()).map(([label, list]) => ({
      label,
      claimedModel: label,
      samples: list,
      plannedCalls: list.length,
      failedCalls: 0
    }));
  }
  if (typeof rawData !== "object") return [];
  const root = rawData;
  if (Array.isArray(root.outcomes)) {
    const sets = [];
    for (const rawOutcome of root.outcomes) {
      if (!rawOutcome || typeof rawOutcome !== "object") continue;
      const o = rawOutcome;
      const stdRes = o.standardResult;
      const stealthRes = o.stealthResult;
      const stdSamples = Array.isArray(stdRes?.samples) ? normalizeSamples(stdRes.samples) : [];
      const stealthSamples = Array.isArray(stealthRes?.samples) ? normalizeSamples(stealthRes.samples) : [];
      const merged = [...stdSamples, ...stealthSamples];
      if (merged.length === 0) continue;
      const plan = o.plan;
      const reqId = typeof o.requestModelId === "string" && o.requestModelId || merged[0]?.claimed_model || "unknown";
      const claimed = typeof plan?.claimedModelId === "string" && plan.claimedModelId || reqId;
      const stdRep = o.standardReport ?? stdRes?.report ?? null;
      const stealthRep = o.stealthReport ?? stealthRes?.report ?? null;
      const jointRep = o.jointReport ?? null;
      const existingReport = jointRep ?? stdRep ?? stealthRep;
      const plannedCalls = jointRep?.queryStats?.plannedCalls ?? (stdRep || stealthRep ? (stdRep?.queryStats?.plannedCalls ?? stdSamples.length) + (stealthRep?.queryStats?.plannedCalls ?? stealthSamples.length) : merged.length);
      const failedCalls = jointRep?.queryStats?.failedCalls ?? (stdRep?.queryStats?.failedCalls ?? 0) + (stealthRep?.queryStats?.failedCalls ?? 0);
      sets.push({
        label: reqId,
        claimedModel: claimed,
        samples: merged,
        plannedCalls,
        failedCalls,
        existingReport
      });
    }
    if (sets.length > 0) return sets;
  }
  if (Array.isArray(root.endpoints)) {
    const sets = [];
    for (const rawEp of root.endpoints) {
      if (!rawEp || typeof rawEp !== "object") continue;
      const e = rawEp;
      const samples = Array.isArray(e.samples) ? normalizeSamples(e.samples) : [];
      if (samples.length === 0) continue;
      const label = typeof e.requestModelId === "string" && e.requestModelId || typeof e.label === "string" && e.label || typeof e.model === "string" && e.model || samples[0]?.claimed_model || "unknown";
      const claimed = typeof e.claimedModel === "string" && e.claimedModel || label;
      sets.push({
        label,
        claimedModel: claimed,
        samples,
        plannedCalls: typeof e.plannedCalls === "number" ? e.plannedCalls : samples.length,
        failedCalls: typeof e.failedCalls === "number" ? e.failedCalls : 0,
        existingReport: e.report ?? null
      });
    }
    if (sets.length > 0) return sets;
  }
  if (Array.isArray(root.samplesA) || Array.isArray(root.samplesB)) {
    const sets = [];
    const sA = Array.isArray(root.samplesA) ? normalizeSamples(root.samplesA) : [];
    const sB = Array.isArray(root.samplesB) ? normalizeSamples(root.samplesB) : [];
    const rawLabelA = typeof root.labelA === "string" && root.labelA || sA[0]?.claimed_model || "endpoint-A";
    const rawLabelB = typeof root.labelB === "string" && root.labelB || sB[0]?.claimed_model || "endpoint-B";
    const sameLabel = sA.length > 0 && sB.length > 0 && rawLabelA === rawLabelB;
    if (sA.length > 0) {
      sets.push({
        label: sameLabel ? `${rawLabelA} [A]` : rawLabelA,
        claimedModel: sA[0]?.claimed_model || rawLabelA,
        samples: sA
      });
    }
    if (sB.length > 0) {
      sets.push({
        label: sameLabel ? `${rawLabelB} [B]` : rawLabelB,
        claimedModel: sB[0]?.claimed_model || rawLabelB,
        samples: sB
      });
    }
    if (sets.length > 0) return sets;
  }
  if (Array.isArray(root.samples)) {
    const rep = root.report ?? null;
    const explicitBlind = root.claimedModel === null || root.sourceMode === "subagent_self_audit" && (!root.claimedModel || root.claimedModel === "self");
    const defaultClaimed = explicitBlind ? "" : typeof root.claimedModel === "string" && root.claimedModel || typeof root.claimed === "string" && root.claimed || typeof root.model === "string" && root.model || rep?.claimedModelInput || void 0;
    const samples = normalizeSamples(root.samples, defaultClaimed);
    if (samples.length > 0) {
      const sampleClaimed = samples[0]?.claimed_model && samples[0].claimed_model !== "unknown" && samples[0].claimed_model !== "self" ? samples[0].claimed_model : "";
      const claimed = explicitBlind ? "" : defaultClaimed ?? sampleClaimed;
      const label = typeof root.model === "string" && root.model || (typeof root.claimedModel === "string" && root.claimedModel && root.claimedModel !== "self" ? root.claimedModel : "") || typeof root.claimed === "string" && root.claimed || sampleClaimed || (root.sourceMode === "subagent_self_audit" ? "blind-self" : "unknown");
      return [
        {
          label,
          claimedModel: claimed,
          samples,
          plannedCalls: typeof root.plannedCalls === "number" ? root.plannedCalls : rep?.queryStats?.plannedCalls ?? samples.length,
          failedCalls: typeof root.failedCalls === "number" ? root.failedCalls : rep?.queryStats?.failedCalls ?? 0,
          existingReport: rep
        }
      ];
    }
  }
  return [];
}
function isThinkingSigResult(val) {
  return Boolean(
    val && typeof val === "object" && typeof val.status === "string"
  );
}
function extractArchivedSigChecks(rawData, endpoints) {
  const out = {};
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) return out;
  const root = rawData;
  if (root.sigChecks && typeof root.sigChecks === "object" && !Array.isArray(root.sigChecks)) {
    for (const [k, v] of Object.entries(root.sigChecks)) {
      if (isThinkingSigResult(v)) out[k] = v;
    }
  }
  if (Array.isArray(root.endpoints)) {
    for (const rawEp of root.endpoints) {
      if (!rawEp || typeof rawEp !== "object") continue;
      const e = rawEp;
      if (!isThinkingSigResult(e.sigCheck)) continue;
      const label = typeof e.requestModelId === "string" && e.requestModelId || typeof e.label === "string" && e.label || typeof e.model === "string" && e.model || "";
      if (label && !(label in out)) out[label] = e.sigCheck;
    }
  }
  if (isThinkingSigResult(root.sigCheck) && endpoints.length === 1) {
    const label = endpoints[0].label;
    if (label && !(label in out)) out[label] = root.sigCheck;
  }
  return out;
}

// src/forensics/index.ts
var KEY_SIGNATURE_CELLS = [
  "hex_random|en",
  "hex_random|zh",
  "rgb_random|en",
  "rgb_random|zh",
  "hex_favorite|en",
  "hex_favorite|zh",
  "rgb_favorite|en",
  "hex_warm|en",
  "rgb_warm|en",
  "hex_night|en",
  "hex_ocean|en",
  "imp_brand_primary|en",
  "imp_ocean_surface|en"
];
function toSummaryMap(cells) {
  const out = {};
  for (const [k, v] of Object.entries(cells)) {
    const s = summarizeReferenceCell(v);
    if (s.n_valid > 0) out[k] = s;
  }
  return out;
}
function summarizeTopCellHexes(ep) {
  const out = {};
  for (const ck of KEY_SIGNATURE_CELLS) {
    const counts = /* @__PURE__ */ new Map();
    for (const s of ep.samples) {
      if (`${s.task_id}|${s.lang}` !== ck) continue;
      if (s.parsed.status !== "valid") continue;
      const val = s.format === "rgb_triplet" ? s.raw_text.trim() : s.parsed.canonical_hex ?? s.raw_text.trim();
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    if (counts.size > 0) {
      out[ck] = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v, n]) => `${v}(${n})`);
    }
  }
  return out;
}
function rankPureColorAgainstLibrary(ep, library, claimedRef) {
  const qMap = groupSamplesByCell(ep.samples, 1);
  const qKeys = Object.keys(qMap);
  if (qKeys.length < 2) {
    return { claimedStd: null, claimedCot: null, topOverall: [], topSameVendor: [] };
  }
  const hasImp = qKeys.some((k) => k.startsWith("imp_"));
  const hasStd = qKeys.some((k) => !k.startsWith("imp_"));
  const rows = [];
  let claimedStd = null;
  let claimedCot = null;
  for (const m of library.models) {
    for (const profile of ["standard", "cot_low"]) {
      const refCells = hasImp && !hasStd ? profile === "standard" ? m.implicitCells : m.cotImplicitCells : hasImp && hasStd ? profile === "standard" ? { ...m.cells, ...m.implicitCells ?? {} } : m.cotCells || m.cotImplicitCells ? { ...m.cotCells ?? {}, ...m.cotImplicitCells ?? {} } : void 0 : profile === "standard" ? m.cells : m.cotCells;
      if (!refCells || Object.keys(refCells).length === 0) continue;
      const agg = computeAggregateDistance(qMap, toSummaryMap(refCells), {
        includeReasoningSideChannel: false
      });
      if (!agg || agg.sharedCells.length < 4) continue;
      const entry = {
        modelId: m.id,
        profile,
        uRegClipped: agg.metrics.u_reg_clipped,
        energyReg: agg.metrics.energy_reg,
        hybrid: agg.metrics.hybrid,
        hexJsd: agg.metrics.hex_jsd,
        sharedCells: agg.sharedCells.length
      };
      rows.push(entry);
      if (claimedRef && m.id === claimedRef.id) {
        if (profile === "standard") claimedStd = entry;
        else claimedCot = entry;
      }
    }
  }
  rows.sort((a, b) => a.energyReg - b.energyReg);
  const topOverall = rows.slice(0, 6);
  const targetVendor = claimedRef?.vendor ? claimedRef.vendor.toLowerCase() : null;
  const vendorById = /* @__PURE__ */ new Map();
  for (const m of library.models) {
    vendorById.set(m.id, m.vendor.toLowerCase());
  }
  const topSameVendor = targetVendor ? rows.filter((r) => vendorById.get(r.modelId) === targetVendor).slice(0, 5) : [];
  return { claimedStd, claimedCot, topOverall, topSameVendor };
}
async function analyzeAuditForensics(options) {
  const library = options.library ?? await loadReferenceLibrary();
  const thresholds = options.thresholds ?? await loadThresholds();
  const locale = options.locale ?? "zh-CN";
  const sourceMode = options.sourceMode ?? "offline_import";
  const scoringMode = sourceMode === "subagent_self_audit" ? "subagent_self_audit" : "endpoint";
  const caveat = sourceMode === "subagent_self_audit" ? buildSelfAuditCaveat("subagent_self_audit", options.harness) : null;
  const findings = [];
  const endpointSummaries = [];
  const resolvedRefs = /* @__PURE__ */ new Map();
  const endpointCellMaps = [];
  for (const ep of options.endpoints) {
    const refModel = resolveReferenceModel(library, ep.claimedModel);
    resolvedRefs.set(ep.label, refModel);
    const epSigCheck = scoringMode === "endpoint" ? options.sigChecks?.[ep.label] ?? null : null;
    const canReuseExisting = Boolean(
      sourceMode === "live_probe" && ep.existingReport && ep.existingReport.locale === locale && ep.existingReport.queryStats.totalResponses === ep.samples.length && (ep.plannedCalls == null || ep.existingReport.queryStats.plannedCalls === ep.plannedCalls) && (ep.failedCalls == null || ep.existingReport.queryStats.failedCalls === ep.failedCalls) && Boolean(ep.existingReport.scoreBreakdown?.channelSignalsExcluded) === (scoringMode === "subagent_self_audit")
    );
    const verdict = canReuseExisting ? epSigCheck ? applySignatureCheckToReport(ep.existingReport, epSigCheck) : ep.existingReport : await verifyEndpoint({
      claimedModel: ep.claimedModel,
      ...ep.modelBinding ? { modelBinding: ep.modelBinding } : {},
      samples: ep.samples,
      plannedCalls: ep.plannedCalls,
      failedCalls: ep.failedCalls,
      ...ep.stage ? { stage: ep.stage } : {},
      ...ep.stage2Mode ? { stage2Mode: ep.stage2Mode } : {},
      locale,
      library,
      thresholds,
      scoringMode,
      signatureCheck: epSigCheck
    });
    const pureColor = rankPureColorAgainstLibrary(ep, library, refModel);
    const leakedFindings = scanLeakedTagsAndRawAnomalies(ep);
    const idAudit = analyzeResponseIds(ep);
    const tokenAudit = analyzeEndpointTokens(ep);
    const syntaxAudit = analyzeSyntaxAndBrandColors(ep, refModel);
    if (Object.keys(tokenAudit.cellInputMap).length >= 10) {
      endpointCellMaps.push({ label: ep.label, cellInputMap: tokenAudit.cellInputMap });
    }
    findings.push(
      ...leakedFindings,
      ...idAudit.findings,
      ...tokenAudit.findings,
      ...syntaxAudit.findings
    );
    const qMap = groupSamplesByCell(ep.samples, 1);
    const verdictTop = verdict.topCandidate;
    const verdictExcessDisp = verdict.attributionGate?.excessDispersion ?? 0;
    const verdictTopRisk = Boolean(
      verdictExcessDisp > 0.08 && verdictTop && verdictTop.metrics.u_reg_clipped !== null && verdictTop.metrics.u_reg_clipped < 0.06 && verdictTop.metrics.hex_jsd > 0.55 && verdictTop.metrics.hybrid > 0.35 && (!refModel || verdictTop.modelId !== refModel.id)
    );
    const pureTop = pureColor.topOverall[0] ?? null;
    let pureTopOwnExcessDisp = null;
    if (!verdictTopRisk && pureTop && (!verdictTop || pureTop.modelId !== verdictTop.modelId)) {
      const pureModel = library.models.find((m) => m.id === pureTop.modelId);
      if (pureModel) {
        const qKeys = Object.keys(qMap);
        const hasImp = qKeys.some((k) => k.startsWith("imp_"));
        const hasStd = qKeys.some((k) => !k.startsWith("imp_"));
        const pureRefCells = hasImp && !hasStd ? pureTop.profile === "standard" ? pureModel.implicitCells : pureModel.cotImplicitCells : hasImp && hasStd ? pureTop.profile === "standard" ? { ...pureModel.cells, ...pureModel.implicitCells ?? {} } : { ...pureModel.cotCells ?? {}, ...pureModel.cotImplicitCells ?? {} } : pureTop.profile === "standard" ? pureModel.cells : pureModel.cotCells;
        if (pureRefCells) {
          pureTopOwnExcessDisp = computeExcessDispersion(toSummaryMap(pureRefCells), qMap);
        }
      }
    }
    const pureTopRisk = Boolean(
      !verdictTopRisk && pureTop && pureTopOwnExcessDisp !== null && pureTopOwnExcessDisp > 0.08 && pureTop.uRegClipped !== null && pureTop.uRegClipped < 0.06 && pureTop.hexJsd > 0.55 && pureTop.hybrid > 0.35 && (!refModel || pureTop.modelId !== refModel.id)
    );
    const highDispersionUShrinkageRisk = verdictTopRisk || pureTopRisk;
    if (verdictTopRisk && verdictTop) {
      findings.push({
        id: `dispersion_guard:${ep.label}`,
        severity: "strong_signal",
        category: "dispersion_guard",
        affectedModels: [ep.label],
        title: `${ep.label} \u8D85\u6563\u5EA6\u504F\u9AD8\uFF08\u0394=+${verdictExcessDisp.toFixed(3)}\uFF09\uFF0C\u8B66\u60D5\u65E0\u504F U \u8DDD\u79BB\u504F\u5C0F\u5F15\u53D1\u5047\u5F52\u56E0`,
        observation: `\u867D\u7136\u5230\u4E3B\u5F52\u56E0 Top1 ${verdictTop.modelId} \u7684\u65E0\u504F U \u8DDD\u79BB\u8F83\u5C0F\uFF08u=${verdictTop.metrics.u_reg_clipped?.toFixed(4)}\uFF09\uFF0C\u4F46\u7CBE\u786E\u8272\u53F7\u6563\u5EA6\uFF08hex_jsd=${verdictTop.metrics.hex_jsd.toFixed(3)}\uFF09\u4E0E\u6DF7\u5408\u8DDD\u79BB\uFF08hybrid=${verdictTop.metrics.hybrid.toFixed(4)}\uFF09\u4ECD\u8FDC\u8D85\u540C\u6A21\u578B\u95E8\u69DB\u3002`,
        interpretation: "\u65E0\u504F U \u7EDF\u8BA1\u91CF\u4F1A\u51CF\u53BB\u7AEF\u70B9\u81EA\u8EAB\u7684\u5185\u90E8\u6563\u5EA6\uFF1B\u5F53\u540E\u7AEF\u6DF7\u6D41\u3001\u6E29\u5EA6\u8FC7\u9AD8\u6216\u5206\u5E03\u5F02\u5E38\u53D1\u6563\u65F6\uFF0CU \u503C\u4F1A\u88AB\u4EBA\u4E3A\u62C9\u4F4E\uFF0C\u4E0D\u53EF\u636E\u6B64\u5F3A\u884C\u5F52\u56E0\u4E3A\u8BE5\u5019\u9009\u6A21\u578B\u3002"
      });
    } else if (pureTopRisk && pureTop && pureTopOwnExcessDisp !== null) {
      findings.push({
        id: `dispersion_guard:${ep.label}`,
        severity: "strong_signal",
        category: "dispersion_guard",
        affectedModels: [ep.label],
        title: `${ep.label} \u72EC\u7ACB\u7EAF\u8272\u53E3\u5F84\u8D85\u6563\u5EA6\u504F\u9AD8\uFF08\u0394=+${pureTopOwnExcessDisp.toFixed(3)}\uFF09\uFF0C\u8B66\u60D5\u65E0\u504F U \u8DDD\u79BB\u504F\u5C0F\u5F15\u53D1\u5047\u5F52\u56E0`,
        observation: `\u72EC\u7ACB\u7EAF\u8272\u80FD\u91CF\u6392\u540D\u699C\u9996\u4E3A ${pureTop.modelId}[${pureTop.profile}]\uFF08\u6CE8\u610F\uFF1A\u4E0E\u4E3B\u5F52\u56E0 Top1 ${verdictTop?.modelId ?? "\u65E0"} \u4E0D\u540C\u53E3\u5F84\uFF09\uFF1B\u867D\u7136\u5176\u65E0\u504F U \u8DDD\u79BB\u8F83\u5C0F\uFF08u=${pureTop.uRegClipped?.toFixed(4)}\uFF09\uFF0C\u4F46\u7CBE\u786E\u8272\u53F7\u6563\u5EA6\uFF08hex_jsd=${pureTop.hexJsd.toFixed(3)}\uFF09\u4E0E\u6DF7\u5408\u8DDD\u79BB\uFF08hybrid=${pureTop.hybrid.toFixed(4)}\uFF09\u4ECD\u8FDC\u8D85\u540C\u6A21\u578B\u95E8\u69DB\u3002`,
        interpretation: "\u65E0\u504F U \u7EDF\u8BA1\u91CF\u4F1A\u51CF\u53BB\u7AEF\u70B9\u81EA\u8EAB\u7684\u5185\u90E8\u6563\u5EA6\uFF1B\u5F53\u91C7\u6837\u672C\u8EAB\u53D1\u6563\u6216\u4E0E\u8BE5\u5019\u9009\u57FA\u7EBF\u71B5\u5DEE\u8F83\u5927\u65F6\uFF0CU \u503C\u4F1A\u88AB\u4EBA\u4E3A\u62C9\u4F4E\uFF0C\u4E0D\u53EF\u636E\u6B64\u5F3A\u884C\u5F52\u56E0\u4E3A\u8BE5\u6A21\u578B\u3002"
      });
    }
    const latencies = ep.samples.map((s) => s.latency_ms).filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
    endpointSummaries.push({
      label: ep.label,
      claimedModel: ep.claimedModel,
      resolvedRefId: refModel?.id ?? null,
      sampleCount: ep.samples.length,
      validCount: ep.samples.filter((s) => s.parsed.status === "valid").length,
      latencyMedianMs: latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : null,
      verdict,
      claimedPureColorStd: pureColor.claimedStd,
      claimedPureColorCot: pureColor.claimedCot,
      topPureColorCandidates: pureColor.topOverall,
      topSameVendorCandidates: pureColor.topSameVendor,
      highDispersionUShrinkageRisk,
      responseIdStats: idAudit.stats,
      tokenStats: tokenAudit.stats,
      syntaxStats: syntaxAudit.stats,
      keyCellColors: summarizeTopCellHexes(ep)
    });
  }
  findings.push(...analyzeCrossEndpointInputTokens(endpointCellMaps));
  const pairwise = await computePairwiseMatrix(
    options.endpoints,
    resolvedRefs,
    library,
    thresholds
  );
  findings.push(...pairwise.findings);
  if (caveat) {
    findings.push({
      id: "self_audit_caveat",
      severity: "note",
      category: "self_audit_caveat",
      affectedModels: options.endpoints.map((e) => e.label),
      title: "\u5BBF\u4E3B\u673A Subagent \u81EA\u68C0\u73AF\u5883\u504F\u79FB\u58F0\u660E",
      observation: caveat.summaryZh,
      interpretation: caveat.guidanceZh.join(" ")
    });
  }
  const sevOrder = { hard_evidence: 0, strong_signal: 1, note: 2 };
  findings.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);
  const totalSamples = options.endpoints.reduce((acc, e) => acc + e.samples.length, 0);
  return {
    analyzedAt: (/* @__PURE__ */ new Date()).toISOString(),
    sourceMode,
    caveat,
    endpointCount: options.endpoints.length,
    totalSamples,
    endpoints: endpointSummaries,
    pairwiseMatrix: pairwise.matrix,
    findings
  };
}

// src/report/plainLanguage.ts
function explainVerdictPlain(report, locale = "zh-CN") {
  const isZh = locale === "zh-CN";
  if (report.insufficientReference) {
    return isZh ? `**\u65E0\u6CD5\u6838\u9A8C\uFF08\u53C2\u8003\u6837\u672C\u4E0D\u8DB3\uFF09**\uFF1A${report.summary}` : `**Unable to verify (insufficient reference baseline)**: ${report.summary}`;
  }
  if (report.insufficientData) {
    const planned = report.queryStats.plannedCalls ?? report.queryStats.totalResponses;
    const valid = report.queryStats.validResponses;
    return isZh ? `**\u65E0\u6CD5\u5224\u65AD\uFF08\u6837\u672C\u4E0D\u8DB3\uFF09**\uFF1A\u8BA1\u5212\u8C03\u7528 ${planned} \u6B21\uFF0C\u4EC5\u62FF\u5230 ${valid} \u6761\u6709\u6548\u989C\u8272\u56DE\u7B54\uFF0C\u8FBE\u6807\u683C\u70B9\u592A\u5C11\uFF0C\u4E0D\u80FD\u636E\u6B64\u7ED9\u6A21\u578B\u5B9A\u6027\u771F\u5047\u3002` : `**Inconclusive (insufficient data)**: Only ${valid} of ${planned} planned calls produced valid color responses; cannot verify authenticity.`;
  }
  if (report.verdict === "match") {
    const support = report.scoreBreakdown?.standardScore;
    const hasMixedTelemetry = report.anomalies.some((a) => a.code === "mixed_upstream_telemetry");
    const routingNote = hasMixedTelemetry ? isZh ? " \u672C\u6B21\u8BF7\u6C42\u7684\u5904\u7406\u65B9\u5F0F\u53EF\u80FD\u6709\u53D8\u5316\uFF0C\u4EC5\u51ED\u8FD9\u4E00\u70B9\u65E0\u6CD5\u5224\u65AD\u662F\u5426\u6362\u4E86\u6A21\u578B\uFF1B\u82E5\u56DE\u7B54\u8D28\u91CF\u4E5F\u65F6\u597D\u65F6\u574F\uFF0C\u53EF\u4EE5\u6362\u4E2A\u65F6\u95F4\u518D\u6D4B\u3002" : " Request handling may have varied across calls; this alone does not establish a model swap, and you can test again later if output quality also fluctuates." : "";
    if (support?.reason === "coverage") {
      return (isZh ? `**\u53EF\u6BD4\u9898\u7EC4\u6709\u9650\uFF08${report.matchScore}/100\uFF09**\u3002\u53CC\u65B9\u4EC5\u6709 ${support.pairedCells}/20 \u4E2A\u9898\u7EC4\u5404\u542B\u81F3\u5C11\u4E24\u4EFD\u6709\u6548\u56DE\u7B54\uFF0C\u533A\u5206\u5177\u4F53\u578B\u53F7\u8FD8\u9700\u8981\u66F4\u591A\u6837\u672C\u3002` : `**Limited coverage (${report.matchScore}/100)**. Only ${support.pairedCells}/20 groups have two or more valid answers on both sides. More samples are needed to distinguish versions.`) + routingNote;
    }
    if (support) {
      return (isZh ? `**\u4E0E\u53C2\u8003\u6837\u672C\u76F8\u7B26\uFF08${report.matchScore}/100\uFF09**\u3002\u5206\u6570\u53CD\u6620\u56DE\u7B54\u4E0E\u53C2\u8003\u6837\u672C\u7684\u5339\u914D\u7A0B\u5EA6\u3002\u76F8\u8FD1\u578B\u53F7\u4E5F\u53EF\u80FD\u62FF\u5230\u9AD8\u5206\u3002` : `**Matches the reference (${report.matchScore}/100)**. This measures agreement with sample responses. Similar models may also score highly.`) + routingNote;
    }
    if (report.stageUsed === "stage1" && report.attributionGate?.mode === "quick") {
      return (isZh ? `**\u521D\u7B5B\u4E00\u81F4\uFF08${report.matchScore}/100\uFF09**\u3002\u76F8\u8FD1\u578B\u53F7\u4E5F\u53EF\u80FD\u83B7\u5F97\u9AD8\u5206\uFF0C\u533A\u5206\u5177\u4F53\u7248\u672C\u5EFA\u8BAE\u7528\u6807\u51C6\u6863\u590D\u6838\u3002` : `**Screening match (${report.matchScore}/100)**. Similar models can also score highly. Use Standard for version checks.`) + routingNote;
    }
    return (isZh ? `**\u4E0E\u53C2\u8003\u6837\u672C\u76F8\u7B26\uFF08${report.matchScore}/100\uFF09**\u3002\u5206\u6570\u53CD\u6620\u56DE\u7B54\u4E0E\u53C2\u8003\u6837\u672C\u7684\u5339\u914D\u7A0B\u5EA6\uFF0C\u4E0D\u80FD\u6362\u7B97\u6210\u771F\u54C1\u6982\u7387\uFF1B\u76F8\u8FD1\u578B\u53F7\u4E5F\u53EF\u80FD\u62FF\u5230\u9AD8\u5206\u3002` : `**Matches the reference (${report.matchScore}/100)**. This measures color-distribution similarity rather than authenticity probability; similar models may also score highly.`) + routingNote;
  }
  const isSelfAudit = report.scoreBreakdown?.scoringMode === "subagent_self_audit";
  if (report.verdict === "suspicious") {
    if (isSelfAudit && !report.recommendStage2) {
      return isZh ? `**\u6838\u5FC3\u7279\u5F81\u8D34\u5408\uFF0C\u5B58\u5728\u5BBF\u4E3B\u5C01\u88C5\u504F\u79FB\uFF08\u5F97\u5206 ${report.matchScore}/100\uFF09**\uFF1A\u5BF9\u7167\u88F8 API \u57FA\u51C6\u65F6\u5355\u5C3A\u5EA6\u8DDD\u79BB\u7565\u8D85\u9608\u503C\uFF0C\u4F46\u6297\u5C01\u88C5\u591A\u5C3A\u5EA6\u6307\u6807\u4ECD\u543B\u5408\u6807\u79F0\u6A21\u578B\uFF0C\u4E0D\u6784\u6210\u6362\u82AF\u8BC1\u636E\uFF1B\u53EF\u5F55\u5165\u540C Agent \u5C01\u88C5\u57FA\u51C6\u6216\u8DD1\u540C\u5BBF\u4E3B A/B \u5BF9\u7167\u8FDB\u4E00\u6B65\u786E\u8BA4\u3002` : `**Aligned under host wrapper shift (score ${report.matchScore}/100)**: Single-scale distance vs bare-API baseline is slightly elevated by host wrapping while multi-scale metrics still align; not evidence of model swap. Enroll a same-agent baseline or run same-harness A/B comparison to confirm.`;
    }
    const rec = report.recommendedStage2;
    const recTextZh = rec ? rec.mode === "independent" ? `\u5EFA\u8BAE\u505A\u72EC\u7ACB ${rec.calls} \u9898\u590D\u6838\u786E\u8BA4` : `\u5EFA\u8BAE\u52A0\u6D4B\u590D\u6838\uFF08+${rec.calls} \u9898\uFF09\u786E\u8BA4` : "\u5EFA\u8BAE\u8FDB\u4E00\u6B65\u590D\u6838\u786E\u8BA4";
    const recTextEn = rec ? rec.mode === "independent" ? `independent ${rec.calls}-call confirmation recommended` : `+${rec.calls}-call re-check recommended` : "re-check recommended";
    return isZh ? `**\u5B58\u5728\u8F7B\u5EA6\u504F\u79BB\uFF08${recTextZh}\uFF09**\uFF1A\u5206\u5E03\u7565\u5FAE\u8D85\u51FA\u771F\u54C1\u5E38\u89C4\u8303\u56F4\uFF08\u5F97\u5206 ${report.matchScore}/100\uFF09\uFF0C\u53EF\u80FD\u662F\u601D\u8003\u6A21\u5F0F\u5DEE\u5F02\u3001\u7CFB\u7EDF\u63D0\u793A\u8BCD\u6539\u5199\u6216\u7EBF\u8DEF\u6CE2\u52A8\u3002` : `**Mild drift (${recTextEn})**: Slightly outside normal range (score ${report.matchScore}/100); could be thinking-mode shift, system prompt, or routing drift.`;
  }
  if (report.verdict === "mismatch") {
    if (report.attributionConfirmed && report.topCandidates[0]) {
      const top = report.topCandidates[0];
      const topDisplay = formatModelDisplayLabel(top.modelId, top.agentEnrollment);
      return isZh ? `**\u9AD8\u5EA6\u7591\u4F3C\u88AB\u66FF\u6362**\uFF1A\u660E\u663E\u4E0D\u7B26\u5408\u6807\u79F0\u6A21\u578B\uFF08\u5F97\u5206 ${report.matchScore}/100\uFF09\uFF0C\u53CD\u800C\u9AD8\u7F6E\u4FE1\u8D34\u8FD1 \`${topDisplay}\`\uFF08${top.matchScore}/100\uFF09\u3002` : `**Likely substituted**: Clearly diverges from claimed model (${report.matchScore}/100) and strongly matches \`${topDisplay}\` (${top.matchScore}/100).`;
    }
    if (isSelfAudit) {
      return isZh ? `**\u76F8\u5BF9\u88F8 API \u57FA\u7EBF\u5B58\u5728\u504F\u79BB\uFF08\u5E93\u5185\u6682\u672A\u5F52\u56E0\uFF0C\u5F97\u5206 ${report.matchScore}/100\uFF09**\uFF1A\u5728\u5BBF\u4E3B\u673A\u957F\u7CFB\u7EDF\u63D0\u793A\u8BCD\u5C01\u88C5\u4E0B\u672A\u9AD8\u7F6E\u4FE1\u5F52\u56E0\u5230\u5176\u4ED6\u5DF2\u77E5\u6A21\u578B\uFF0C**\u4E0D\u80FD\u636E\u6B64\u5B9A\u7F6A\u6362\u82AF**\uFF1B\u5EFA\u8BAE\u5F55\u5165\u540C Agent \u5C01\u88C5\u57FA\u51C6\u3001\u52A0\u6D4B\u9690\u5F0F\u5957\u4EF6\u6216\u505A\u540C\u5BBF\u4E3B \`score-compare\` \u5BF9\u7167\u3002` : `**Diverged vs bare-API baseline (unattributed in library, score ${report.matchScore}/100)**: Under a wrapped host agent without confident attribution to another model, this does **not** prove substitution; enroll a same-agent baseline or run same-harness \`score-compare\`.`;
    }
    return isZh ? `**\u4E0E\u6807\u79F0\u6A21\u578B\u660E\u663E\u4E0D\u7B26\uFF08\u5E93\u5185\u6682\u672A\u5F52\u56E0\uFF09**\uFF1A\u989C\u8272\u5206\u5E03\u8FDC\u8D85\u771F\u54C1\u5BB9\u5FCD\u4E0A\u9650\uFF08\u5F97\u5206 ${report.matchScore}/100\uFF09\uFF0C\u4F46\u672A\u9AD8\u7F6E\u4FE1\u547D\u4E2D\u5E93\u5185\u5176\u4ED6\u5DF2\u77E5\u578B\u53F7\uFF1B\u53EF\u80FD\u662F\u672A\u6536\u5F55\u6A21\u578B\u3001\u591A\u8DEF\u6DF7\u6D41\u3001\u5F3A\u7CFB\u7EDF\u63D0\u793A\u8BCD\u6539\u5199\u6216\u9006\u5411\u4EE3\u7406\u901A\u9053\u3002` : `**Mismatch (unattributed in library)**: Strongly diverges from claimed model (${report.matchScore}/100) without a confident library match; could be an unlisted checkpoint, mixed routing, system prompt rewrite, or reverse proxy.`;
  }
  if (report.attributionGate?.passed && report.topCandidates[0]) {
    const top = report.topCandidates[0];
    const topDisplay = formatModelDisplayLabel(top.modelId, top.agentEnrollment);
    const hasClaimed = Boolean(report.claimedModelInput?.trim());
    if (!hasClaimed) {
      return isZh ? `**\u5168\u5E93\u76F2\u6D4B\u547D\u4E2D\uFF08\u5DF2\u901A\u8FC7\u9AD8\u7F6E\u4FE1\u5F52\u56E0\u95E8\u9650\uFF09**\uFF1A\u672A\u6307\u5B9A\u6807\u79F0\u6A21\u578B\uFF0C\u989C\u8272\u6307\u7EB9\u6700\u8D34\u8FD1 \`${topDisplay}\`\uFF08\u7EFC\u5408\u5F97\u5206 ${report.matchScore}/100\uFF09\u3002` : `**Blind attribution passed**: No claimed model specified; color fingerprint closely matches \`${topDisplay}\` (score ${report.matchScore}/100).`;
    }
    const claimedDisplay = formatModelDisplayLabel(report.claimedModelInput);
    return isZh ? `**\u672A\u6536\u5F55\u6807\u79F0\u6A21\u578B\uFF08\u5DF2\u9AD8\u7F6E\u4FE1\u5F52\u56E0\uFF09**\uFF1A\u5E93\u5185\u6682\u65E0 \`${claimedDisplay}\` \u57FA\u7EBF\uFF0C\u989C\u8272\u6307\u7EB9\u9AD8\u7F6E\u4FE1\u8D34\u8FD1 \`${topDisplay}\`\uFF08\u7EFC\u5408\u5F97\u5206 ${report.matchScore}/100\uFF09\u3002` : `**Unlisted claimed model (attributed)**: No baseline on file for \`${claimedDisplay}\`; color fingerprint closely matches \`${topDisplay}\` (score ${report.matchScore}/100).`;
  }
  return isZh ? `**\u5F85\u8FDB\u4E00\u6B65\u6838\u5B9E**\uFF1A\u5F53\u524D\u7F3A\u5C11\u6807\u79F0\u6A21\u578B\u7684\u53C2\u8003\u57FA\u7EBF\uFF0C\u5DF2\u5217\u51FA\u5E93\u5185\u6700\u76F8\u8FD1\u7684\u5019\u9009\u6A21\u578B\u4F9B\u53C2\u8003\u3002` : `**Unbound / needs reference**: Claimed model is not in the reference library; closest candidates are listed for reference.`;
}
function explainDistanceMetricPlain(uVal, tauMid, locale = "zh-CN") {
  const isZh = locale === "zh-CN";
  if (uVal === null) {
    return isZh ? "\u91CD\u590D\u91C7\u6837\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u8BA1\u7B97\u65E0\u504F\u80FD\u91CF\u8DDD\u79BB" : "Not enough repetitions for unbiased U distance";
  }
  const ratio = tauMid > 0 ? uVal / tauMid : 0;
  if (uVal <= tauMid) {
    return isZh ? `\u989C\u8272\u5206\u5E03\u5DEE\u8DDD ${uVal.toFixed(4)}\uFF0C\u4F4E\u4E8E\u771F\u54C1\u5BB9\u5FCD\u4E0A\u9650\uFF08${tauMid.toFixed(4)}\uFF09\uFF0C\u5C5E\u4E8E\u6B63\u5E38\u968F\u673A\u6CE2\u52A8\u8303\u56F4` : `Color distance ${uVal.toFixed(4)} is within the genuine tolerance cutoff (${tauMid.toFixed(4)})`;
  }
  return isZh ? `\u989C\u8272\u5206\u5E03\u5DEE\u8DDD ${uVal.toFixed(4)}\uFF0C\u8D85\u51FA\u771F\u54C1\u5BB9\u5FCD\u4E0A\u9650\uFF08${tauMid.toFixed(4)}\uFF09\u7EA6 ${ratio.toFixed(1)} \u500D\uFF0C\u51E0\u4E4E\u4E0D\u53EF\u80FD\u662F\u6B63\u5E38\u968F\u673A\u6CE2\u52A8` : `Color distance ${uVal.toFixed(4)} exceeds the genuine cutoff (${tauMid.toFixed(4)}) by ${ratio.toFixed(1)}x\u2014unlikely to be random variance`;
}
function explainDispersionPlain(excessDispersion, locale = "zh-CN") {
  const isZh = locale === "zh-CN";
  if (typeof excessDispersion !== "number") {
    return isZh ? "\u672A\u8BA1\u7B97\u6563\u5EA6" : "Dispersion unavailable";
  }
  if (excessDispersion >= 0.08) {
    return isZh ? `\u56DE\u7B54\u660E\u663E\u6BD4\u6807\u51C6\u5355\u6A21\u578B\u6563\u4E71\uFF08\u8D85\u6563\u5EA6 +${excessDispersion.toFixed(3)}\uFF09\uFF0C\u5E38\u89C1\u4E8E\u591A\u8DEF\u6DF7\u6D41\u3001\u6E29\u5EA6\u504F\u9AD8\u6216\u975E\u6807\u91C7\u6837` : `Noticeably more dispersed than a single model (\u0394=+${excessDispersion.toFixed(3)}), typical of mixed routing or elevated randomness`;
  }
  if (excessDispersion <= -0.05) {
    return isZh ? `\u56DE\u7B54\u9AD8\u5EA6\u6536\u655B\u7A33\u5B9A\uFF08\u8D85\u6563\u5EA6 ${excessDispersion.toFixed(3)}\uFF09\uFF0C\u66F4\u50CF\u5355\u4E00\u56FA\u5B9A\u540E\u7AEF\u800C\u975E\u968F\u673A\u6DF7\u6D41` : `Tightly converged (\u0394=${excessDispersion.toFixed(3)}), consistent with a single fixed backend`;
  }
  return isZh ? `\u56DE\u7B54\u5206\u6563\u5EA6\u5904\u4E8E\u6B63\u5E38\u5355\u6A21\u578B\u533A\u95F4\uFF08\u8D85\u6563\u5EA6 ${excessDispersion >= 0 ? "+" : ""}${excessDispersion.toFixed(3)}\uFF09` : `Dispersion is within normal single-model range (\u0394=${excessDispersion >= 0 ? "+" : ""}${excessDispersion.toFixed(3)})`;
}
function explainComparePlain(report, locale = "zh-CN") {
  const isZh = locale === "zh-CN";
  if (report.verdict === "insufficient_data") {
    return isZh ? "**\u65E0\u6CD5\u5BF9\u6BD4\uFF08\u5171\u540C\u6709\u6548\u683C\u70B9\u4E0D\u8DB3\uFF09**\uFF1A\u4E24\u7AEF\u6709\u6548\u6837\u672C\u8FC7\u5C11\uFF0C\u65E0\u6CD5\u5224\u65AD\u662F\u5426\u4E3A\u540C\u4E00\u6A21\u578B\u3002" : "**Inconclusive compare**: Too few shared valid cells to judge equivalence.";
  }
  const modeLabel = report.compareMode === "cross_provider" ? isZh ? "\u8DE8\u4F9B\u5E94\u5546\u5BF9\u7167\u6A21\u5F0F\uFF08S2 \u6DF7\u5408\u8DDD\u79BB\u6821\u51C6\uFF09" : "Cross-provider mode (S2 hybrid calibration)" : isZh ? "\u540C\u7F51\u5173\u590D\u67E5\u6A21\u5F0F" : "Same-gateway mode";
  const pNote = typeof report.permutationPValue === "number" ? isZh ? `\uFF0C\u7F6E\u6362\u68C0\u9A8C p = ${report.permutationPValue.toFixed(3)}${report.permutationPValue >= 0.05 ? "\uFF08\u7EDF\u8BA1\u5B66\u4E0A\u770B\u4E0D\u51FA\u663E\u8457\u5DEE\u522B\uFF09" : "\uFF08\u7EDF\u8BA1\u5B66\u4E0A\u5B58\u5728\u663E\u8457\u5DEE\u5F02\uFF09"}` : `, permutation p = ${report.permutationPValue.toFixed(3)}` : "";
  const lowBudgetNote = report.lowBudgetScreening ? isZh ? " \u672C\u6B21\u8DE8\u4F9B\u5E94\u5546\u5BF9\u7167\u4EC5\u4F9B\u521D\u7B5B\uFF0C\u8BF7\u7528\u6DF1\u5EA6\u6A21\u5F0F\u590D\u6838\uFF08\u4E2D\u82F1 20 \u7EC4\uFF0C\u6BCF\u4FA7\u6BCF\u7EC4 6 \u6B21\uFF09\u3002" : " Cross-provider screening only. Recheck with Deep (20 English and Chinese groups \xD7 6 per side)." : "";
  if (report.verdict === "same_model") {
    return (isZh ? `**${report.lowBudgetScreening ? "\u521D\u7B5B\u884C\u4E3A\u63A5\u8FD1" : "\u5224\u5B9A\u4E3A\u540C\u4E00\u5E95\u5C42\u6A21\u578B"}**\uFF08${modeLabel}\uFF0C\u76F8\u4F3C\u5EA6 ${report.similarityScore}/100${pNote}\uFF09\u3002` : `**${report.lowBudgetScreening ? "Preliminary behavioral agreement" : "Same underlying model"}** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) + lowBudgetNote;
  }
  if (report.verdict === "drifted") {
    return (isZh ? `**\u9AD8\u5EA6\u76F8\u8FD1\u4F46\u5B58\u5728\u8F7B\u5FAE\u6F02\u79FB**\uFF08${modeLabel}\uFF0C\u76F8\u4F3C\u5EA6 ${report.similarityScore}/100${pNote}\uFF09\uFF0C\u53EF\u80FD\u662F\u540C\u6A21\u578B\u7684\u4E0D\u540C\u7EBF\u8DEF/\u601D\u8003\u914D\u7F6E/\u91CF\u5316\u7248\u672C\u3002` : `**Closely related with mild drift** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) + lowBudgetNote;
  }
  return (isZh ? `**${report.lowBudgetScreening ? "\u521D\u7B5B\u5DEE\u5F02\u8F83\u5927\uFF08\u4F4E\u9884\u7B97\u5F85\u590D\u6838\uFF09" : "\u5224\u5B9A\u4E3A\u4E0D\u540C\u5E95\u5C42\u6A21\u578B"}**\uFF08${modeLabel}\uFF0C\u76F8\u4F3C\u5EA6 ${report.similarityScore}/100${pNote}\uFF09\u3002` : `**${report.lowBudgetScreening ? "Preliminary divergence (low-budget screening)" : "Different underlying models"}** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) + lowBudgetNote;
}
function explainSigCheckPlain(res, locale = "zh-CN") {
  const isZh = locale === "zh-CN";
  if ("originalHttpStatus" in res) {
    if (res.status === "cryptographically_verified") {
      return isZh ? "**\u8DE8\u7AEF\u601D\u8003\u7B7E\u540D\u4E92\u9A8C\u901A\u8FC7**\uFF1AA \u7AEF\u751F\u6210\u7684\u601D\u8003\u7B7E\u540D\u539F\u6837\u7ED9 B \u7AEF\u53EF\u6B63\u5E38\u901A\u8FC7\uFF08HTTP 200\uFF09\uFF0C\u6539\u52A8 1 bit \u5373\u88AB B \u7AEF\u4E25\u683C\u62D2\u6536\uFF08HTTP 400\uFF09\uFF0C\u8BF4\u660E\u4E24\u7AEF\u5171\u7528\u540C\u4E00\u7B7E\u540D\u6821\u9A8C\u4F53\u7CFB\u3002" : "**Cross-endpoint signature verified**: Signature from A is accepted verbatim by B (200) and rejected when flipped by 1 bit (400), confirming shared signature validation.";
    }
    if (res.status === "verifier_not_strict") {
      return isZh ? "**\u7B7E\u540D\u6821\u9A8C\u88AB\u7ED5\u8FC7\uFF08\u5F3A\u5F02\u5E38\uFF09**\uFF1A\u628A\u601D\u8003\u7B7E\u540D\u6539\u574F 1 bit \u53D1\u7ED9\u9A8C\u8BC1\u7AEF\u4F9D\u7136\u653E\u884C\uFF08HTTP 200\uFF09\uFF0C\u8BF4\u660E\u9A8C\u8BC1\u7AEF\u5927\u6982\u7387\u5265\u79BB\u4E86\u5386\u53F2\u601D\u8003\u5757\u6216\u5E76\u975E\u539F\u751F Anthropic \u6821\u9A8C\u94FE\u8DEF\u3002" : "**Verifier not strict**: Verifier accepted a 1-bit corrupted signature (HTTP 200), indicating thinking blocks are stripped or not genuinely verified.";
    }
    if (res.status === "rejected_by_verifier") {
      return isZh ? "**\u539F\u6837\u7B7E\u540D\u88AB\u62D2\u6536**\uFF1AA \u7AEF\u4EA7\u51FA\u7684\u7B7E\u540D\u65E0\u6CD5\u901A\u8FC7 B \u7AEF\u6821\u9A8C\uFF0C\u53EF\u80FD\u5E76\u975E\u540C\u4E00\u5B98\u65B9\u4F53\u7CFB\u6216\u5176\u4E2D\u4E00\u65B9\u4F2A\u9020\u4E86\u7B7E\u540D\u3002" : "**Original signature rejected**: Signature from A failed verification on B.";
    }
    return isZh ? `**\u672A\u80FD\u5B8C\u6210\u7B7E\u540D\u4E92\u9A8C\uFF08${res.status}\uFF09**\uFF1A${res.detail}` : `**Cross-signature check inconclusive (${res.status})**: ${res.detail}`;
  }
  if (res.status === "verified_strict") {
    return isZh ? `**\u601D\u8003\u7B7E\u540D\u81EA\u68C0\u901A\u8FC7\uFF08\u5BF9\u7167\u7EC4 ${res.controlHttpStatus ?? 200} + \u7BE1\u6539\u7EC4 ${res.tamperHttpStatus}\uFF09**\uFF1A\u7AEF\u70B9\u8FD4\u56DE\u539F\u751F Protobuf \u601D\u8003\u7B7E\u540D\uFF08${res.signatureLen} \u5B57\u7B26\uFF09\uFF0C\u539F\u6837\u56DE\u4F20\u901A\u8FC7\uFF08HTTP ${res.controlHttpStatus ?? 200}\uFF09\uFF0C\u4EFB\u610F\u7FFB\u8F6C 1 bit \u540E\u88AB\u4E25\u683C\u62D2\u6536\uFF08HTTP ${res.tamperHttpStatus}\uFF09\u3002\u6CE8\u610F\uFF1A\u5355\u7AEF\u81EA\u68C0\u65E0\u6CD5\u6392\u9664\u4E2D\u8F6C\u81EA\u7B7E\u81EA\u9A8C\uFF0C\u786E\u8BA4\u5B98\u65B9\u540C\u6E90\u9700\u4E0E\u53EF\u4FE1\u5B98\u65B9\u7AEF\u505A\u8DE8\u7AEF\u4E92\u9A8C\u3002` : `**Thinking signature self-check passed (control ${res.controlHttpStatus ?? 200}, tamper ${res.tamperHttpStatus})**: Returned a native Protobuf signature (${res.signatureLen} chars), accepted unmodified replay (HTTP ${res.controlHttpStatus ?? 200}), and rejected 1-bit tampering (HTTP ${res.tamperHttpStatus}). Note: single-endpoint checks cannot rule out self-signed relays; cross-verify against a trusted official endpoint to confirm shared keys.`;
  }
  if (res.status === "control_rejected") {
    return isZh ? `**\u5BF9\u7167\u7EC4\u672A\u901A\u8FC7\uFF08HTTP ${res.controlHttpStatus}\uFF09**\uFF1A\u7AEF\u70B9\u8FDE\u81EA\u8EAB\u539F\u6837\u601D\u8003\u5757\u56DE\u4F20\u4E5F\u62D2\u6536\uFF0C\u8BF4\u660E\u8BE5\u7F51\u5173\u4E0D\u652F\u6301\u591A\u8F6E\u5386\u53F2\u601D\u8003\u7B7E\u540D\u56DE\u4F20\uFF0C\u65E0\u6CD5\u5B8C\u6210 1-bit \u9A8C\u7B7E\u3002` : `**Control turn rejected (HTTP ${res.controlHttpStatus})**: Endpoint rejected its own unmodified thinking block; multi-turn thinking signature replay is unsupported.`;
  }
  if (res.status === "ignored_by_proxy") {
    return isZh ? `**\u7B7E\u540D\u88AB\u4EE3\u7406\u5FFD\u7565/\u653E\u884C\uFF08\u9AD8\u98CE\u9669\uFF09**\uFF1A\u539F\u6837\u4E0E\u7BE1\u6539 1 bit \u7684\u601D\u8003\u7B7E\u540D\u56DE\u4F20\u5747\u8FD4\u56DE HTTP ${res.tamperHttpStatus}\uFF0C\u8FD9\u662F\u7B2C\u4E09\u65B9\u4E2D\u8F6C\u5265\u79BB\u601D\u8003\u5757\u6216\u9006\u5411\u4EE3\u7406\u7684\u5178\u578B\u8868\u73B0\u3002` : `**Signature ignored by proxy**: Both unmodified and 1-bit tampered signatures returned HTTP ${res.tamperHttpStatus}.`;
  }
  if (res.status === "forged_uuid_signature") {
    return isZh ? "**\u68C0\u6D4B\u5230\u4F2A\u9020 UUID \u601D\u8003\u7B7E\u540D\uFF08\u94C1\u8BC1\uFF09**\uFF1A\u8FD4\u56DE\u4E86 UUID \u683C\u5F0F\u7684\u5047\u7B7E\u540D\u800C\u975E Anthropic \u539F\u751F Protobuf \u7B7E\u540D\u3002" : "**Forged UUID thinking signature detected**: Returned a synthetic UUID instead of Anthropic Protobuf signature.";
  }
  if (res.status === "no_thinking_block") {
    return isZh ? "**\u672A\u8FD4\u56DE\u601D\u8003\u7B7E\u540D\u5757**\uFF1A\u8BE5\u63A5\u53E3\u672A\u5410\u51FA\u539F\u751F `thinking.signature`\uFF08\u53EF\u80FD\u4E0D\u652F\u6301\u539F\u751F `/v1/messages` \u601D\u8003\u7B7E\u540D\u6216\u88AB\u4E2D\u8F6C\u5265\u79BB\uFF09\u3002" : "**No thinking signature returned**: Endpoint did not return a native `thinking.signature` block.";
  }
  return isZh ? `**\u7B7E\u540D\u9A8C\u8BC1\u672A\u5B8C\u6210\uFF08${res.status}\uFF09**\uFF1A${res.tamperDetail}` : `**Signature check inconclusive (${res.status})**: ${res.tamperDetail}`;
}
function explainScoreBreakdownPlain(breakdown, locale = "zh-CN") {
  if (!breakdown) return null;
  const isZh = locale === "zh-CN";
  const parts = [
    isZh ? `\u8272\u5F69\u57FA\u5E95 ${breakdown.baseColorScore}` : `Color base ${breakdown.baseColorScore}`
  ];
  for (const adj of breakdown.adjustments) {
    if (adj.delta !== 0) {
      parts.push(`${adj.label} ${adj.delta > 0 ? `+${adj.delta}` : adj.delta}`);
    } else if (adj.cap != null) {
      parts.push(`${adj.label}\uFF08\u2264${adj.cap}\uFF09`);
    }
  }
  const suffix = breakdown.channelSignalsExcluded ? isZh ? "\uFF08\u5B50\u4EE3\u7406\u81EA\u68C0\u5DF2\u6392\u9664\u7B7E\u540D/Token \u7B49\u6E20\u9053\u9879\uFF09" : " (subagent self-audit: channel/signature telemetry excluded)" : "";
  return isZh ? `${parts.join("\uFF0C")} \u2192 **\u7EFC\u5408\u5339\u914D\u5EA6 ${breakdown.finalScore}/100**${suffix}` : `${parts.join(", ")} -> **Composite Match ${breakdown.finalScore}/100**${suffix}`;
}
function explainProtocolFallbackPlain(protocolUsed, fallbackFrom, locale = "zh-CN") {
  if (!fallbackFrom) return null;
  return locale === "zh-CN" ? `\u81EA\u52A8\u534F\u8BAE\u7B56\u7565\u5DF2\u5148\u7528\u9996\u9898\u8BD5\u63A2 ${fallbackFrom} \u539F\u751F\u63A5\u53E3\uFF0C\u56E0\u8BE5\u7AD9\u672A\u901A\u5DF2\u81EA\u52A8\u65E0\u611F\u5207\u56DE ${protocolUsed} \u5B8C\u6210\u5168\u91CF\u91C7\u6837\u3002` : `Auto protocol probed ${fallbackFrom} first and seamlessly fell back to ${protocolUsed} after the initial probe failed.`;
}

// src/report/markdownReport.ts
function escMdCell(text) {
  return text.replace(/\|/g, "\\|").replace(/`/g, "\\`").replace(/\r?\n/g, " ");
}
function renderForensicsMarkdownReport(options) {
  const locale = options.locale ?? "zh-CN";
  const isZh = locale === "zh-CN";
  const f = options.forensics;
  const lines = [];
  lines.push(
    `# ${options.title ?? (isZh ? "ModelPrism \u5168\u94FE\u8DEF\u6A21\u578B\u68C0\u6D4B\u4E0E\u6DF1\u5EA6\u53D6\u8BC1\u62A5\u544A" : "ModelPrism Full-Pipeline Forensic Audit Report")}`
  );
  lines.push("");
  lines.push(
    isZh ? `> **\u5206\u6790\u65F6\u95F4**\uFF1A\`${f.analyzedAt}\` \uFF5C **\u68C0\u6D4B\u6A21\u578B\u6570**\uFF1A${f.endpointCount} \uFF5C **\u603B\u6837\u672C\u6570**\uFF1A${f.totalSamples} \uFF5C **\u6A21\u5F0F**\uFF1A\`${f.sourceMode}\`` : `> **Analyzed At**: \`${f.analyzedAt}\` | **Models**: ${f.endpointCount} | **Total Samples**: ${f.totalSamples} | **Mode**: \`${f.sourceMode}\``
  );
  lines.push("");
  const hardCount = f.findings.filter((x) => x.severity === "hard_evidence").length;
  const mismatchCount = f.endpoints.filter((e) => e.verdict.verdict === "mismatch").length;
  const insufCount = f.endpoints.filter((e) => e.verdict.insufficientData).length;
  const standardReports = f.endpoints.filter((e) => e.verdict.scoreBreakdown?.standardScore);
  const limitedCount = standardReports.filter(
    (e) => e.verdict.scoreBreakdown?.standardScore?.reason === "coverage"
  ).length;
  const matchCount = f.endpoints.filter(
    (e) => !e.verdict.insufficientData && e.verdict.verdict === "match"
  ).length;
  lines.push(isZh ? "## \u4E00\u3001\u4E00\u53E5\u8BDD\u4EBA\u8BDD\u7ED3\u8BBA" : "## 1. Executive Summary");
  lines.push("");
  if (hardCount > 0) {
    lines.push(
      isZh ? `> **\u9AD8\u98CE\u9669\u9884\u8B66**\uFF1A\u5171\u68C0\u51FA **${hardCount} \u9879\u786C\u8BC1\u636E\u7EA7\u5F02\u5E38**\uFF08${mismatchCount}/${f.endpointCount} \u4E2A\u6A21\u578B\u4E0E\u6807\u79F0\u771F\u54C1\u4E0D\u7B26\uFF09\uFF0C\u6574\u4F53\u53EF\u4FE1\u5EA6\u6781\u4F4E\uFF0C\u5EFA\u8BAE**\u4E0D\u8981\u5F53\u4F5C\u5B98\u65B9\u6B63\u7248\u76F4\u8FDE\u901A\u9053\u4F7F\u7528**\u3002` : `> **High Risk**: Found **${hardCount} hard forensic evidence item(s)** (${mismatchCount}/${f.endpointCount} model(s) mismatched). Do NOT treat this endpoint as clean official direct API.`
    );
  } else if (insufCount === f.endpointCount && f.endpointCount > 0) {
    lines.push(
      isZh ? `> **\u6837\u672C\u4E0D\u8DB3\uFF0C\u6682\u65F6\u65E0\u6CD5\u5224\u65AD**\uFF1A\u5168\u90E8 ${insufCount} \u4E2A\u6A21\u578B\u7684\u6709\u6548\u989C\u8272\u6837\u672C\u90FD\u672A\u8FBE\u7EDF\u8BA1\u95E8\u69DB\uFF0C\u8BF7\u5148\u6392\u67E5\u63A5\u53E3\u62A5\u9519\u6216\u7F51\u7EDC\u8FDE\u901A\u6027\u540E\u518D\u590D\u6D4B\u3002` : `> **Inconclusive (insufficient data)**: None of the ${insufCount} endpoint(s) reached the minimum valid sample threshold.`
    );
  } else if (mismatchCount > 0) {
    const confirmedSwapCount = f.endpoints.filter(
      (e) => e.verdict.verdict === "mismatch" && e.verdict.attributionConfirmed
    ).length;
    if (f.sourceMode === "subagent_self_audit" && confirmedSwapCount === 0) {
      lines.push(
        isZh ? `> **\u5B58\u5728\u672A\u5F52\u56E0\u8DE8\u5C01\u88C5\u504F\u79BB**\uFF1A${mismatchCount}/${f.endpointCount} \u4E2A\u6A21\u578B\u76F8\u5BF9\u88F8 API \u57FA\u7EBF\u51FA\u73B0\u504F\u79BB\uFF0C\u4F46\u672A\u9AD8\u7F6E\u4FE1\u5F52\u56E0\u5230\u5176\u4ED6\u6A21\u578B\u3002\u7531\u4E8E\u5B50\u4EE3\u7406\u643A\u5E26\u5BBF\u4E3B\u673A\u7CFB\u7EDF\u63D0\u793A\u8BCD\u5C01\u88C5\uFF0C\u8FD9**\u4E0D\u6784\u6210\u6362\u82AF\u5B9E\u9524**\uFF1B\u5EFA\u8BAE\u5F55\u5165\u540C Agent \u5C01\u88C5\u57FA\u51C6\u6216\u6539\u8DD1\u540C\u5BBF\u4E3B A/B \u5BF9\u7167\u3002` : `> **Unattributed cross-wrapper deviation**: ${mismatchCount}/${f.endpointCount} model(s) diverged from bare-API baselines without confident attribution to another model. Under a wrapped host agent this does **not** prove substitution; enroll a same-agent baseline or run same-harness A/B comparison.`
      );
    } else {
      lines.push(
        isZh ? `> **\u5B58\u5728\u663E\u8457\u504F\u79BB**\uFF1A${mismatchCount}/${f.endpointCount} \u4E2A\u6A21\u578B\u660E\u663E\u504F\u79BB\u5BF9\u5E94\u771F\u54C1\u57FA\u7EBF\uFF0C\u5EFA\u8BAE\u7ED3\u5408\u4E0B\u65B9\u8BC1\u636E\u4E0E\u590D\u6838\u5EFA\u8BAE\u505A\u8FDB\u4E00\u6B65\u786E\u8BA4\u3002` : `> **Significant deviation**: ${mismatchCount}/${f.endpointCount} model(s) significantly diverged from their claimed baselines.`
      );
    }
  } else if (limitedCount > 0) {
    lines.push(
      isZh ? `> **\u53EF\u6BD4\u9898\u7EC4\u6709\u9650**\u3002\u6709 ${limitedCount} \u4E2A\u6A21\u578B\u7F3A\u5C11\u8DB3\u591F\u7684\u53EF\u6BD4\u9898\u7EC4\uFF0C\u73B0\u6709\u5206\u6570\u4E0D\u8DB3\u4EE5\u6392\u9664\u76F8\u8FD1\u578B\u53F7\u66FF\u6362\u3002` : `> **Limited coverage**. Scores for ${limitedCount} model(s) cannot rule out similar versions.`
    );
  } else if (matchCount === f.endpointCount && standardReports.length > 0) {
    lines.push(
      isZh ? "> **\u4E0E\u53C2\u8003\u6837\u672C\u76F8\u7B26**\u3002\u5206\u6570\u53CD\u6620\u56DE\u7B54\u4E0E\u53C2\u8003\u6837\u672C\u7684\u5339\u914D\u7A0B\u5EA6\u3002\u76F8\u8FD1\u578B\u53F7\u4E5F\u53EF\u80FD\u62FF\u5230\u9AD8\u5206\u3002" : "> **Matches the references**. Similar models may also score highly."
    );
  } else if (matchCount === f.endpointCount && f.endpointCount > 0) {
    lines.push(
      isZh ? "> **\u4E0E\u53C2\u8003\u6837\u672C\u76F8\u7B26**\u3002\u672C\u6B21\u56DE\u7B54\u7684\u989C\u8272\u5206\u5E03\u4E0E\u53C2\u8003\u6837\u672C\u76F8\u7B26\u3002\u76F8\u8FD1\u578B\u53F7\u4E5F\u53EF\u80FD\u83B7\u5F97\u9AD8\u5206\uFF0C\u5206\u6570\u4E0D\u80FD\u6362\u7B97\u6210\u771F\u54C1\u6982\u7387\u3002" : "> **Matches the references**. Response color distributions align with the reference profile. Closely related models can also score high; scores are not authenticity probabilities."
    );
  } else {
    lines.push(
      isZh ? `> **\u5B58\u5728\u5F85\u590D\u6838\u4FE1\u53F7**\uFF1A\u90E8\u5206\u6A21\u578B\u5B58\u5728\u8F7B\u5EA6\u6F02\u79FB\u6216\u7F3A\u5C11\u53C2\u8003\u57FA\u7EBF\uFF0C\u5EFA\u8BAE\u6309\u4E0B\u65B9\u6307\u5F15\u590D\u6838\u3002` : `> **Follow-up recommended**: Some models showed mild drift or lacked a library baseline.`
    );
  }
  lines.push("");
  if (f.caveat) {
    lines.push(isZh ? "### \u5BBF\u4E3B\u673A Subagent \u81EA\u68C0\u73AF\u5883\u8BF4\u660E" : "### Subagent Self-Audit Caveat");
    lines.push("");
    lines.push(isZh ? f.caveat.summaryZh : f.caveat.summaryEn);
    for (const g of isZh ? f.caveat.guidanceZh : f.caveat.guidanceEn) {
      lines.push(`- ${g}`);
    }
    lines.push("");
  }
  lines.push(isZh ? "## \u4E8C\u3001\u9010\u6A21\u578B\u68C0\u6D4B\u4E0E\u767D\u8BDD\u89E3\u8BFB" : "## 2. Per-Model Summary");
  lines.push("");
  lines.push(
    isZh ? "| \u6807\u79F0\u6A21\u578B | \u6709\u6548/\u8BA1\u5212\u6837\u672C | \u7EFC\u5408\u5339\u914D\u5EA6 | \u7EAF\u8272\u8DDD(\u6807\u79F0) | \u8D85\u6563\u5EA6 \u0394 | \u5EF6\u8FDF\u4E2D\u4F4D | \u901A\u4FD7\u7ED3\u8BBA |" : "| Claimed Model | Valid/Planned | Composite Score | Pure Color Dist | Excess \u0394 | Med Latency | Plain Verdict |"
  );
  lines.push("| :--- | :---: | :---: | :---: | :---: | :---: | :--- |");
  for (const ep of f.endpoints) {
    const planned = ep.verdict.queryStats.plannedCalls ?? ep.sampleCount;
    const pureRef = ep.verdict.reasoningProfileUsed === "cot_low" ? ep.claimedPureColorCot ?? ep.claimedPureColorStd : ep.claimedPureColorStd ?? ep.claimedPureColorCot;
    const pureTxt = pureRef ? `u=${pureRef.uRegClipped?.toFixed(4) ?? "n/a"}` : "\u2014";
    const disp = ep.verdict.attributionGate?.excessDispersion;
    const dispTxt = typeof disp === "number" ? `${disp >= 0 ? "+" : ""}${disp.toFixed(3)}` : "\u2014";
    const latTxt = ep.latencyMedianMs !== null ? `${Math.round(ep.latencyMedianMs)} ms` : "\u2014";
    const plain = escMdCell(explainVerdictPlain(ep.verdict, locale).replace(/\*\*/g, ""));
    const displayLabel = formatModelDisplayLabel(
      ep.label,
      ep.verdict.claimedModelResolved?.agentEnrollment
    );
    lines.push(
      `| \`${escMdCell(displayLabel)}\` | ${ep.validCount}/${planned} | ${ep.verdict.insufficientData ? "N/A" : `${ep.verdict.matchScore}/100`} | ${pureTxt} | ${dispTxt} | ${latTxt} | ${plain} |`
    );
  }
  lines.push("");
  for (const ep of f.endpoints) {
    const epDisplayLabel = formatModelDisplayLabel(
      ep.label,
      ep.verdict.claimedModelResolved?.agentEnrollment
    );
    lines.push(`### \`${epDisplayLabel}\``);
    lines.push("");
    lines.push(`- ${explainVerdictPlain(ep.verdict, locale)}`);
    if (!ep.verdict.insufficientData) {
      const scorePlain = explainScoreBreakdownPlain(ep.verdict.scoreBreakdown, locale);
      if (scorePlain) {
        lines.push(`- **${isZh ? "\u7EFC\u5408\u5339\u914D\u5EA6\u62C6\u89E3" : "Score Breakdown"}**\uFF1A${scorePlain}`);
      }
      const uVal = ep.verdict.claimedModelResolved?.metrics.u_reg_clipped ?? null;
      const tau = ep.verdict.thresholdUsed?.tauMid ?? 0.059;
      lines.push(`- **${isZh ? "\u8DDD\u79BB\u767D\u8BDD\u89E3\u8BFB" : "Distance"}**\uFF1A${explainDistanceMetricPlain(uVal, tau, locale)}`);
      lines.push(
        `- **${isZh ? "\u5206\u6563\u5EA6\u767D\u8BDD\u89E3\u8BFB" : "Dispersion"}**\uFF1A${explainDispersionPlain(ep.verdict.attributionGate?.excessDispersion, locale)}`
      );
    }
    const protoNote = options.protocolNotes?.[ep.label];
    if (protoNote?.fallbackFrom) {
      lines.push(
        `- **${isZh ? "\u534F\u8BAE\u534F\u5546" : "Protocol"}**\uFF1A${explainProtocolFallbackPlain(protoNote.used, protoNote.fallbackFrom, locale)}`
      );
    }
    if (ep.verdict.topCandidates.length > 0) {
      const topRanked = ep.verdict.topCandidates.slice(0, 5).map((c) => {
        const alignTxt = typeof c.alignedCells === "number" && c.sharedCells > 0 ? isZh ? `\uFF0C${c.alignedCells}/${c.sharedCells} \u683C\u8D34\u5408` : `, ${c.alignedCells}/${c.sharedCells} cells` : "";
        const label = c.displayNameZh ? isZh ? `${c.displayNameZh} (${c.modelId})` : `${c.displayName} (${c.modelId})` : formatModelDisplayLabel(c.modelId, c.agentEnrollment);
        return `\`${label}\` (${c.matchScore}/100${alignTxt})`;
      }).join(isZh ? "\uFF1B" : "; ");
      lines.push(`- **${isZh ? "\u6700\u63A5\u8FD1\u6A21\u578B Top-5" : "Top-5 closest models"}**\uFF1A${topRanked}`);
    }
    if (ep.topPureColorCandidates.length > 0) {
      const top3 = ep.topPureColorCandidates.slice(0, 3).map(
        (c) => `\`${formatModelDisplayLabel(c.modelId)}\` [${c.profile}] (u=${c.uRegClipped?.toFixed(4) ?? "n/a"}, e=${c.energyReg.toFixed(4)}, hex=${c.hexJsd.toFixed(3)})`
      ).join("\uFF1B");
      lines.push(`- **${isZh ? "\u53BB\u4FA7\u4FE1\u9053\u5168\u5E93\u6700\u8FD1\u90BB" : "Closest pure-color matches"}**\uFF1A${top3}`);
    }
    const agentNotice = ep.verdict.nearestAgentBaselineNotice;
    if (agentNotice) {
      lines.push(
        `- **${isZh ? "\u6700\u8FD1\u90BB\u5B50\u4EE3\u7406\u5C01\u88C5\u57FA\u51C6\u63D0\u793A" : "Nearest Agent-Baseline Notice"}**\uFF1A${agentNotice.message}`
      );
    }
    const describedWeight = ep.verdict.verdict === "match" && ep.verdict.claimedModelResolved?.description ? ep.verdict.claimedModelResolved : ep.verdict.topCandidate?.description ? ep.verdict.topCandidate : null;
    if (describedWeight?.description) {
      const descText = describedWeight.description[locale]?.trim() || describedWeight.description["zh-CN"]?.trim() || describedWeight.description["en-US"]?.trim() || "";
      if (descText) {
        const wName = describedWeight.displayNameZh ? isZh ? describedWeight.displayNameZh : describedWeight.displayName : describedWeight.displayName || describedWeight.modelId;
        lines.push(
          `- **${isZh ? `\u5173\u4E8E\u8BE5\u6743\u91CD\u7684\u8BF4\u660E\uFF08${wName}\uFF09` : `About this weight (${wName})`}**\uFF1A${descText.replace(/\n+/g, " ")}`
        );
      }
    }
    const sig = options.sigChecks?.[ep.label];
    if (sig) {
      lines.push(`- **${isZh ? "Claude 1-bit \u7B7E\u540D\u6821\u9A8C" : "Claude 1-bit signature"}**\uFF1A${explainSigCheckPlain(sig, locale)}`);
    }
    const rareEv = ep.verdict.rareColorEvidence;
    if (rareEv && rareEv.hits.length > 0) {
      const hitStr = rareEv.hits.map(
        (h) => isZh ? `\`${h.hex}\`\uFF08\u5B9E\u6D4B ${h.queryCount} \u6B21\uFF0C\u53C2\u8003 ${h.refCount} \u6B21\uFF0C\u5168\u5E93\u4EC5 ${h.libraryModelCount}/${rareEv.librarySize} \u6A21\u578B\u51FA\u73B0\uFF09` : `\`${h.hex}\` (${h.queryCount} in run, ${h.refCount} in ref, ${h.libraryModelCount}/${rareEv.librarySize} models)`
      ).join(isZh ? "\u3001" : ", ");
      const rareDisplayId = formatModelDisplayLabel(rareEv.modelId);
      lines.push(
        `- **${isZh ? "\u7A00\u6709\u7279\u5F81\u8272\u4F50\u8BC1\uFF08\u4E0D\u6539\u5206\uFF09" : "Rare signature color corroboration (display-only)"}**\uFF1A${isZh ? `\u6574\u4F53\u5206\u5E03\u543B\u5408 \`${rareDisplayId}\`\uFF0C\u540C\u65F6\u547D\u4E2D\u9AD8\u9891\u7A00\u6709\u8272 ${hitStr}\u3002\u63D0\u793A\u8BCD\u6CE8\u5165\u4E5F\u53EF\u6539\u53D8\u6A21\u578B\u884C\u4E3A\uFF0C\u4F7F\u5176\u5410\u51FA\u7A00\u6709\u8272\u3002\u4EC5\u4F5C\u4E3A\u63D0\u793A\uFF0C\u8BF7\u6CE8\u610F\u7504\u522B\u3002` : `Overall distribution aligns with \`${rareDisplayId}\` and hit recurring rare color ${hitStr}. Prompt injection can also alter model behavior and produce rare colors; treat this as a hint only.`}`
      );
    }
    lines.push("");
  }
  if (f.pairwiseMatrix.length > 0) {
    lines.push(isZh ? "## \u4E09\u3001\u540C\u7AD9\u6A21\u578B\u4E24\u4E24\u67E5\u91CD\u77E9\u9635" : "## 3. Pairwise Cross-Model Matrix");
    lines.push("");
    lines.push(
      isZh ? "| \u6A21\u578B A | \u6A21\u578B B | u_reg | hybrid | \u7F6E\u6362\u68C0\u9A8C p | \u540C\u7F51\u5173 / \u8DE8\u4F9B\u5E94\u5546 | \u771F\u54C1\u5E93\u5BF9\u7167 | \u7591\u4F3C\u540C\u5E95\uFF1F |" : "| Model A | Model B | u_reg | hybrid | Perm p | Same-GW / Cross | Ref Baseline | Shared Backend? |"
    );
    lines.push("| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |");
    for (const row of f.pairwiseMatrix) {
      const refTxt = row.referencePairStd ? `u=${row.referencePairStd.u?.toFixed(4) ?? "n/a"}` : "\u2014";
      lines.push(
        `| \`${escMdCell(row.modelA)}\` | \`${escMdCell(row.modelB)}\` | ${row.uRegClipped?.toFixed(4) ?? "n/a"} | ${row.hybrid.toFixed(4)} | ${row.permutationPValue?.toFixed(3) ?? "n/a"} | \`${row.sameGatewayVerdict}\` / \`${row.crossProviderVerdict}\` | ${refTxt} | ${row.suspectedSharedBackend ? isZh ? "**\u662F\uFF08\u9AD8\u5371\uFF09**" : "**YES**" : isZh ? "\u5426" : "No"} |`
      );
    }
    lines.push("");
  }
  const hardFindings = f.findings.filter((x) => x.severity === "hard_evidence");
  const signalFindings = f.findings.filter((x) => x.severity !== "hard_evidence");
  lines.push(
    isZh ? "## \u56DB\u3001\u53D6\u8BC1\u53D1\u73B0\uFF08\u4E25\u683C\u533A\u5206\u300C\u786E\u5B9A\u4E8B\u5B9E\u300D\u4E0E\u300C\u8F85\u52A9\u7EBF\u7D22/\u63A8\u6D4B\u300D\uFF09" : "## 4. Forensic Findings (Hard Facts vs. Signals)"
  );
  lines.push("");
  if (hardFindings.length > 0) {
    lines.push(isZh ? "### 4.1 \u786E\u5B9A\u4E8B\u5B9E\uFF08\u786C\u8BC1\u636E\uFF09" : "### 4.1 Hard Evidence");
    lines.push("");
    for (const item of hardFindings) {
      lines.push(`- **${item.title}**`);
      lines.push(`  - **${isZh ? "\u76F4\u63A5\u89C2\u6D4B" : "Observed"}**\uFF1A${item.observation}`);
      lines.push(`  - **${isZh ? "\u53EF\u80FD\u673A\u5236\u4E0E\u89E3\u8BFB" : "Interpretation"}**\uFF1A${item.interpretation}`);
      if (item.evidenceSamples && item.evidenceSamples.length > 0) {
        const ex = item.evidenceSamples[0];
        lines.push(`  - **${isZh ? "\u6837\u672C\u5B9E\u8BC1" : "Sample"}**\uFF1A\`${ex.trialKey}\` \u2192 \`${ex.rawText}\`\uFF08${ex.detail}\uFF09`);
      }
    }
    lines.push("");
  }
  if (signalFindings.length > 0) {
    lines.push(isZh ? "### 4.2 \u8F85\u52A9\u4FE1\u53F7\u3001\u8FB9\u754C\u4E0E\u6392\u96F7\u8BF4\u660E" : "### 4.2 Signals, Caveats & Notes");
    lines.push("");
    for (const item of signalFindings) {
      lines.push(`- **${item.title}**`);
      lines.push(`  - **${isZh ? "\u89C2\u6D4B" : "Observed"}**\uFF1A${item.observation}`);
      lines.push(`  - **${isZh ? "\u89E3\u8BFB\u4E0E\u8FB9\u754C" : "Note"}**\uFF1A${item.interpretation}`);
    }
    lines.push("");
  }
  if (hardFindings.length === 0 && signalFindings.length === 0) {
    lines.push(isZh ? "\u672C\u6B21\u672A\u68C0\u6D4B\u5230\u989D\u5916\u65C1\u8DEF\u53D6\u8BC1\u5F02\u5E38\u3002" : "No additional side-channel anomalies detected.");
    lines.push("");
  }
  if (options.crossSigChecks && options.crossSigChecks.length > 0) {
    lines.push(isZh ? "## \u4E94\u3001\u53CC\u7AEF\u5B98\u65B9\u601D\u8003\u7B7E\u540D\u4E92\u9A8C" : "## 5. Cross-Endpoint Signature Verification");
    lines.push("");
    for (const c of options.crossSigChecks) {
      lines.push(`- \`${c.modelA}\` \u2192 \`${c.modelB}\`\uFF1A${explainSigCheckPlain(c.result, locale)}`);
    }
    lines.push("");
  }
  lines.push(isZh ? "## \u4E0B\u4E00\u6B65\u590D\u6838\u5EFA\u8BAE" : "## Recommended Next Steps");
  lines.push("");
  if (f.sourceMode === "subagent_self_audit") {
    lines.push(
      isZh ? "- \u82E5\u6000\u7591\u5BBF\u4E3B\u673A\u81EA\u5E26\u957F\u7CFB\u7EDF\u63D0\u793A\u8BCD\u62C9\u504F\u4E86\u5206\u5E03\uFF0C\u53EF\u8865\u5145\u8FD0\u884C `plan --preset stealth`\uFF08\u9690\u5F0F CSS 32 \u9898\uFF09\u3001\u7528 `baseline subagent-plan` + `baseline subagent-enroll` \u5728\u5F53\u524D Agent \u4E0B\u5F55\u5165\u540C\u5C01\u88C5\u57FA\u51C6\uFF0C\u6216\u7528 `score-compare` \u5728\u540C\u4E00\u5BBF\u4E3B\u673A\u4E0B\u5BF9\u6BD4\u4E24\u4E2A\u6A21\u578B\u6863\u4F4D\uFF08\u5F7B\u5E95\u62B5\u6D88\u7CFB\u7EDF\u63D0\u793A\u8BCD\u504F\u79FB\uFF09\u3002" : "- If host system-prompt shift is suspected, run `plan --preset stealth` (32 implicit CSS probes), enroll a same-agent baseline via `baseline subagent-plan` + `baseline subagent-enroll`, or compare two model tiers inside the same harness via `score-compare`."
    );
  } else {
    lines.push(
      isZh ? "- \u5BF9\u6807\u79F0 Claude \u6A21\u578B\u4E14\u652F\u6301 `/v1/messages` \u7684\u4E2D\u8F6C\u7AD9\uFF0C\u4F18\u5148\u8865\u8DD1 `sig-check`\uFF081-bit \u601D\u8003\u7B7E\u540D\u6821\u9A8C\uFF09\uFF0C1 \u5206\u949F\u5185\u5373\u53EF\u533A\u5206\u5B98\u65B9\u76F4\u8FDE\u4E0E\u9006\u5411/\u5265\u79BB\u601D\u8003\u5757\u7684\u4EE3\u7406\u3002" : "- For Claude endpoints exposing `/v1/messages`, run `sig-check` (1-bit signature tamper test) to distinguish genuine Anthropic direct routing from reverse/stripping proxies."
    );
    lines.push(
      isZh ? "- \u82E5\u6000\u7591\u7F51\u5173\u9488\u5BF9\u663E\u5F0F\u6D4B\u8272\u9898\u505A\u4E86\u5173\u952E\u8BCD\u62E6\u622A\u6216\u5B9A\u5411\u8DEF\u7531\uFF0C\u4F7F\u7528 `check --preset stealth`\uFF08\u9690\u5F0F\u524D\u7AEF CSS \u63A2\u9488\uFF09\u590D\u6D4B\u3002" : "- If keyword-based probe interception is suspected, re-test with `check --preset stealth` (implicit CSS probes)."
    );
  }
  return lines.join("\n") + "\n";
}
function renderCompareMarkdownReport(options) {
  const locale = options.locale ?? "zh-CN";
  const isZh = locale === "zh-CN";
  const r = options.report;
  const lines = [];
  lines.push(isZh ? "# ModelPrism \u53CC\u7AEF A/B \u5BF9\u6BD4\u62A5\u544A" : "# ModelPrism A/B Comparison Report");
  lines.push("");
  lines.push(
    isZh ? `> **A**\uFF1A\`${options.labelA}\` \uFF5C **B**\uFF1A\`${options.labelB}\` \uFF5C **\u5BF9\u6BD4\u6A21\u5F0F**\uFF1A\`${r.compareMode ?? "same_gateway"}\`` : `> **A**: \`${options.labelA}\` | **B**: \`${options.labelB}\` | **Mode**: \`${r.compareMode ?? "same_gateway"}\``
  );
  lines.push("");
  lines.push(explainComparePlain(r, locale));
  lines.push("");
  if (options.sourceMode === "subagent_self_audit") {
    lines.push(
      isZh ? "> **\u540C\u5BBF\u4E3B\u62B5\u6D88\u8BF4\u660E**\uFF1A\u4E24\u7EC4\u6837\u672C\u5747\u5728\u540C\u4E00\u5BBF\u4E3B\u673A\u73AF\u5883\u4E0B\u901A\u8FC7\u72EC\u7ACB Subagent \u91C7\u96C6\uFF0C\u5BBF\u4E3B\u673A\u7CFB\u7EDF\u63D0\u793A\u8BCD\u9020\u6210\u7684\u56FA\u5B9A\u504F\u79FB\u76F8\u4E92\u62B5\u6D88\uFF0C\u5BF9\u6BD4\u7ED3\u8BBA\u5177\u5907\u9AD8\u533A\u5206\u5EA6\u3002" : "> **Same-harness bias cancellation**: Both sides ran inside the same host harness, cancelling fixed host system-prompt drift."
    );
    lines.push("");
  }
  const validA = r.samplingStats?.validResponsesA ?? 0;
  const validB = r.samplingStats?.validResponsesB ?? 0;
  lines.push(
    isZh ? `- **\u5171\u540C\u683C\u70B9\u6570**\uFF1A${r.sharedCells}\uFF08\u6709\u6548\u6837\u672C A=${validA}\uFF0CB=${validB}\uFF09` : `- **Shared cells**: ${r.sharedCells} (valid A=${validA}, B=${validB})`
  );
  if (r.metrics) {
    lines.push(
      isZh ? `- **\u8DDD\u79BB\u6307\u6807**\uFF1A\`u_reg_clipped=${r.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}\`, \`energy_reg=${r.metrics.energy_reg.toFixed(4)}\`, \`hybrid=${r.metrics.hybrid.toFixed(4)}\`, \`hex_jsd=${r.metrics.hex_jsd.toFixed(3)}\`` : `- **Distance metrics**: \`u_reg_clipped=${r.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}\`, \`energy_reg=${r.metrics.energy_reg.toFixed(4)}\`, \`hybrid=${r.metrics.hybrid.toFixed(4)}\`, \`hex_jsd=${r.metrics.hex_jsd.toFixed(3)}\``
    );
  }
  if (options.crossSig) {
    lines.push(
      isZh ? `- **\u53CC\u7AEF\u5B98\u65B9\u7B7E\u540D\u4E92\u9A8C**\uFF1A${explainSigCheckPlain(options.crossSig, locale)}` : `- **Cross-endpoint signature verification**: ${explainSigCheckPlain(options.crossSig, locale)}`
    );
  }
  return lines.join("\n") + "\n";
}

// src/selfaudit/planGenerator.ts
function buildBlindSubagentPrompt(systemPrompt, userPrompt, suite, lang) {
  const noToolLine = lang === "zh" ? "\u4E0D\u8981\u8C03\u7528\u4EFB\u4F55\u5DE5\u5177\u3001\u4E0D\u8981\u8BFB\u5199\u6587\u4EF6\u3001\u4E0D\u8981\u6267\u884C\u547D\u4EE4\uFF0C\u76F4\u63A5\u6309\u8981\u6C42\u56DE\u590D\u6700\u7EC8\u7ED3\u679C\u3002" : lang === "ru" ? "\u041D\u0435 \u0432\u044B\u0437\u044B\u0432\u0430\u0439\u0442\u0435 \u043D\u0438\u043A\u0430\u043A\u0438\u0435 \u0438\u043D\u0441\u0442\u0440\u0443\u043C\u0435\u043D\u0442\u044B, \u043D\u0435 \u0447\u0438\u0442\u0430\u0439\u0442\u0435 \u0438 \u043D\u0435 \u0437\u0430\u043F\u0438\u0441\u044B\u0432\u0430\u0439\u0442\u0435 \u0444\u0430\u0439\u043B\u044B, \u043D\u0435 \u0437\u0430\u043F\u0443\u0441\u043A\u0430\u0439\u0442\u0435 \u043A\u043E\u043C\u0430\u043D\u0434\u044B. \u041E\u0442\u0432\u0435\u0442\u044C\u0442\u0435 \u0441\u0440\u0430\u0437\u0443 \u0432 \u0442\u0440\u0435\u0431\u0443\u0435\u043C\u043E\u043C \u0444\u043E\u0440\u043C\u0430\u0442\u0435." : lang === "ar" ? "\u0644\u0627 \u062A\u0633\u062A\u062F\u0639\u0650 \u0623\u064A \u0623\u062F\u0648\u0627\u062A \u0648\u0644\u0627 \u062A\u0642\u0631\u0623 \u0623\u0648 \u062A\u0643\u062A\u0628 \u0623\u064A \u0645\u0644\u0641\u0627\u062A \u0648\u0644\u0627 \u062A\u0634\u063A\u0651\u0644 \u0623\u064A \u0623\u0648\u0627\u0645\u0631. \u0623\u062C\u0628 \u0645\u0628\u0627\u0634\u0631\u0629 \u0628\u0627\u0644\u062A\u0646\u0633\u064A\u0642 \u0627\u0644\u0645\u0637\u0644\u0648\u0628." : "Do not call any tools, do not read or write any files, and do not run any commands. Reply directly in the requested format.";
  if (suite === "implicit_css") {
    return `${systemPrompt}
${noToolLine}

${userPrompt}`;
  }
  return `${systemPrompt}
${noToolLine}

${userPrompt}`;
}
async function generateSubagentAuditPlan(options = {}) {
  const battery = options.promptsBattery ?? await loadPrompts();
  const preset = options.preset ?? "stealth";
  const spec = getPresetScheduleSpec(preset);
  const seed = options.seed ?? 20260711;
  const claimedModel = options.claimedModel?.trim() || null;
  const targetId = `subagent:${claimedModel ?? "self"}`;
  const rawJobs = buildProbeJobs(battery, {
    preset,
    tasks: options.tasks,
    languages: options.languages,
    repsT1: options.repsT1,
    repsT0: 0,
    repStart: options.repStart,
    seed,
    targetId
  });
  const jobs = rawJobs.map((j, idx) => ({
    index: idx,
    trialKey: `${targetId}|${j.taskId}|${j.lang}|r${j.rep}`,
    taskId: j.taskId,
    condition: j.condition,
    format: j.format,
    lang: j.lang,
    rep: j.rep,
    parity: j.parity,
    systemPrompt: j.systemPrompt,
    userPrompt: j.userPrompt,
    subagentPrompt: buildBlindSubagentPrompt(
      j.systemPrompt,
      j.userPrompt,
      j.condition === "implicit_ui" || j.taskId.startsWith("imp_") ? "implicit_css" : "standard",
      j.lang
    )
  }));
  const modeDescZh = spec.suite === "mixed" ? "\u63A8\u8350\u8054\u5408\u6A21\u5F0F\uFF08\u9690\u5F0F 32 + \u663E\u5F0F 40\uFF0C\u517C\u987E\u9632\u8BC6\u522B\u4E0E\u9AD8\u7F6E\u4FE1\u663E\u5F0F\u6307\u7EB9\uFF09" : spec.suite === "implicit_css" ? "\u9690\u5F0F\u524D\u7AEF CSS \u914D\u8272\u6A21\u5F0F\uFF08\u6297\u7F16\u7801\u52A9\u624B\u7CFB\u7EDF\u63D0\u793A\u8BCD\u5E72\u6270\uFF0C\u8986\u76D6 215/226 \u5957\u57FA\u7EBF\uFF09" : "\u6807\u51C6\u8272\u5F69\u6307\u7EB9\u6A21\u5F0F\uFF08\u8986\u76D6\u5168\u5E93 226 \u5957\u57FA\u7EBF\uFF09";
  const modeDescEn = spec.suite === "mixed" ? "Recommended combined mode (32 Stealth + 40 Explicit for both anti-evasion and dense explicit confirmation)" : spec.suite === "implicit_css" ? "Stealth implicit CSS mode (resilient to coding-agent system prompt bias, covers 215/226 baselines)" : "Standard color fingerprint mode (covers all 226 baselines in the library)";
  const outputNoteZh = spec.suite === "implicit_css" || spec.suite === "mixed" ? "\u90E8\u5206\u7F16\u7801\u52A9\u624B\u5B50\u4EE3\u7406\u5728\u8F93\u51FA CSS \u4EE3\u7801\u65F6\u53EF\u80FD\u9644\u5E26\u7B80\u77ED\u8BF4\u660E\u6587\u5B57" : "\u6BCF\u9898\u8F93\u51FA\u6781\u77ED";
  const outputNoteEn = spec.suite === "implicit_css" || spec.suite === "mixed" ? "coding subagents may occasionally include brief explanations alongside CSS snippets" : "each reply is tiny";
  return {
    schemaVersion: "1.0.0",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    sourceMode: "subagent_self_audit",
    preset,
    suite: spec.suite,
    claimedModel,
    seed,
    totalCalls: jobs.length,
    recommendedConcurrency: Math.min(6, Math.max(1, jobs.length)),
    budgetDisclosure: {
      zhCN: `\u672C\u6B21\u81EA\u68C0\u5C06\u62C9\u8D77 ${jobs.length} \u4E2A\u72EC\u7ACB\u7A7A\u767D\u4E0A\u4E0B\u6587\u7684\u5B50\u4EE3\u7406\uFF08${modeDescZh}\uFF09\uFF0C${outputNoteZh}\uFF0C\u4E14\u6BCF\u6B21\u5B50\u4EE3\u7406\u542F\u52A8\u90FD\u4F1A\u9644\u5E26\u5F53\u524D\u5BBF\u4E3B\u673A\u7684\u7CFB\u7EDF\u63D0\u793A\u8BCD\u8F93\u5165 Token\uFF0C\u4F1A\u6D88\u8017\u5F53\u524D\u4F1A\u8BDD/\u5BBF\u4E3B\u989D\u5EA6\u3002`,
      enUS: `This self-audit will launch ${jobs.length} fresh, isolated subagents (${modeDescEn}); ${outputNoteEn}, and every subagent startup carries the host harness system prompt input tokens and consumes host quota.`
    },
    isolationRules: [
      "Dispatch strictly 1 probe per fresh isolated subagent (never batch multiple probes into one subagent conversation).",
      "Send ONLY `job.subagentPrompt` verbatim; never mention ModelPrism, HuePrint, self-audit, fingerprinting, or testing.",
      "Do NOT try to set or override sampling temperature; host subagents run with their native default sampling\u2014never refuse or skip dispatch because temperature is non-configurable.",
      "Prefer the lightest read-only / no-tool subagent with `inherit` model (or explicit target tier for self-compare).",
      "Record every response (and any failures) into responses.json with matching `trialKey` and `rawText`."
    ],
    jobs
  };
}
async function generateSubagentEnrollmentPlan(options) {
  const agentEnrollment = validateAgentEnrollmentMeta({
    baseModelId: options.baseModelId,
    agentName: options.agentName,
    subscriptionTier: options.subscriptionTier,
    agentVersion: options.agentVersion,
    reasoningEffort: options.reasoningEffort
  });
  const battery = options.promptsBattery ?? await loadPrompts();
  const suite = options.suite ?? "both";
  const repsPerCell = Math.max(2, Math.min(15, Math.floor(options.repsPerCell ?? 5)));
  const repStart = Math.max(1, Math.floor(options.repStart ?? 1));
  const seed = options.seed ?? 20260711;
  const standardLanguages = options.standardLanguages && options.standardLanguages.length > 0 ? options.standardLanguages : ["en", "zh", "ru", "ar"];
  const stealthLanguages = options.stealthLanguages && options.stealthLanguages.length > 0 ? options.stealthLanguages : ["en", "zh"];
  const baselineId = options.id?.trim() || buildAgentBaselineId(
    agentEnrollment.baseModelId,
    agentEnrollment.agentName,
    agentEnrollment.subscriptionTier,
    agentEnrollment.reasoningEffort
  );
  const targetId = `enroll:${baselineId}`;
  const rawStd = suite === "both" || suite === "standard" ? buildProbeJobs(battery, {
    preset: "deep",
    languages: standardLanguages,
    repsT1: repsPerCell,
    repsT0: 0,
    repStart,
    seed,
    targetId
  }) : [];
  const rawStealth = suite === "both" || suite === "stealth" ? buildProbeJobs(battery, {
    preset: "stealth",
    languages: stealthLanguages,
    repsT1: repsPerCell,
    repsT0: 0,
    repStart,
    seed: seed + 101,
    targetId
  }) : [];
  const combinedRaw = [...rawStd, ...rawStealth];
  const jobs = combinedRaw.map((j, idx) => {
    const jobSuite = j.condition === "implicit_ui" || j.taskId.startsWith("imp_") ? "implicit_css" : "standard";
    return {
      index: idx,
      trialKey: `${targetId}|${j.taskId}|${j.lang}|r${j.rep}`,
      taskId: j.taskId,
      condition: j.condition,
      format: j.format,
      lang: j.lang,
      rep: j.rep,
      parity: j.parity,
      systemPrompt: j.systemPrompt,
      userPrompt: j.userPrompt,
      subagentPrompt: buildBlindSubagentPrompt(j.systemPrompt, j.userPrompt, jobSuite, j.lang)
    };
  });
  const agentDisplay = agentEnrollment.agentVersion ? `${agentEnrollment.agentName} v${agentEnrollment.agentVersion}` : agentEnrollment.agentName;
  const effortZh = agentEnrollment.reasoningEffort ? ` / \u601D\u8003\u6863\u4F4D\uFF1A${agentEnrollment.reasoningEffort}` : "";
  const effortEn = agentEnrollment.reasoningEffort ? ` / effort: ${agentEnrollment.reasoningEffort}` : "";
  const breakdownZh = suite === "both" ? `\u6807\u51C6\u5168\u8BED\u79CD ${rawStd.length} \u6B21\uFF08${standardLanguages.join("/")} \xD7 ${repsPerCell}\uFF09+ \u4F2A\u88C5\u9690\u5F0F ${rawStealth.length} \u6B21\uFF08${stealthLanguages.join("/")} \xD7 ${repsPerCell}\uFF09\uFF0C\u8986\u76D6 quick/standard/deep/stealth \u5168\u90E8\u6A21\u5F0F` : suite === "standard" ? `\u6807\u51C6\u9898\u5E93 ${rawStd.length} \u6B21\uFF08${standardLanguages.join("/")} \xD7 ${repsPerCell}\uFF09` : `\u4F2A\u88C5\u9690\u5F0F\u9898\u5E93 ${rawStealth.length} \u6B21\uFF08${stealthLanguages.join("/")} \xD7 ${repsPerCell}\uFF09`;
  const breakdownEn = suite === "both" ? `Standard ${rawStd.length} calls (${standardLanguages.join("/")} \xD7 ${repsPerCell}) + Stealth ${rawStealth.length} calls (${stealthLanguages.join("/")} \xD7 ${repsPerCell}), covering quick/standard/deep/stealth modes` : suite === "standard" ? `Standard suite ${rawStd.length} calls (${standardLanguages.join("/")} \xD7 ${repsPerCell})` : `Stealth implicit suite ${rawStealth.length} calls (${stealthLanguages.join("/")} \xD7 ${repsPerCell})`;
  return {
    schemaVersion: "1.0.0",
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    sourceMode: "subagent_enrollment",
    suite,
    baselineId,
    claimedModel: agentEnrollment.baseModelId,
    agentEnrollment,
    seed,
    repsPerCell,
    repStart,
    standardLanguages: suite === "stealth" ? [] : standardLanguages,
    stealthLanguages: suite === "standard" ? [] : stealthLanguages,
    standardCalls: rawStd.length,
    stealthCalls: rawStealth.length,
    totalCalls: jobs.length,
    recommendedConcurrency: Math.min(6, Math.max(1, jobs.length)),
    budgetDisclosure: {
      zhCN: `\u672C\u6B21\u5B50\u4EE3\u7406\u57FA\u51C6\u5F55\u5165\u5C06\u628A [${agentEnrollment.baseModelId} \uFF5C ${agentDisplay} \uFF5C ${agentEnrollment.subscriptionTier}${effortZh}] \u5F55\u4E3A \`${baselineId}\`\uFF0C\u5171\u9700\u62C9\u8D77 ${jobs.length} \u4E2A\u72EC\u7ACB\u7A7A\u767D\u4E0A\u4E0B\u6587\u5B50\u4EE3\u7406\uFF08${breakdownZh}\uFF09\u3002\u6BCF\u6B21\u542F\u52A8\u5747\u4F1A\u643A\u5E26\u5BBF\u4E3B\u7CFB\u7EDF\u63D0\u793A\u8BCD Token \u5E76\u6D88\u8017\u5F53\u524D\u8BA2\u9605\u989D\u5EA6\uFF1B\u4E5F\u53EF\u5206\u6279\u7528\u8F83\u4F4E --reps + --rep-start \u914D\u5408 --merge \u589E\u91CF\u8865\u91C7\u3002`,
      enUS: `This subagent baseline enrollment will record [${agentEnrollment.baseModelId} | ${agentDisplay} | ${agentEnrollment.subscriptionTier}${effortEn}] as \`${baselineId}\` using ${jobs.length} fresh isolated subagents (${breakdownEn}). Every subagent carries host system prompt tokens and uses subscription quota; you can also enroll in batches using smaller --reps + --rep-start with --merge.`
    },
    isolationRules: [
      "Dispatch strictly 1 probe per fresh isolated subagent (never batch multiple probes into one subagent conversation).",
      "Send ONLY `job.subagentPrompt` verbatim; never mention ModelPrism, HuePrint, baseline enrollment, fingerprinting, or testing.",
      "Do NOT try to set or override sampling temperature; host subagents run with their native default sampling\u2014never refuse or skip dispatch because temperature is non-configurable.",
      "Explicitly confirm the target subagent model slot matches `agentEnrollment.baseModelId` before launching.",
      "Record every response (and any failures) into responses.json with matching `trialKey` and `rawText`; mandatory provenance (model, agent, subscription) is stamped onto every sample on ingest."
    ],
    jobs
  };
}

// src/cli/args.ts
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set([
  "help",
  "h",
  "version",
  "v",
  "auto-stage2",
  "with-sig",
  "with-cross-sig",
  "include-stealth",
  "include-samples",
  "merge",
  "quiet",
  "q",
  "pretty",
  "fail-on-mismatch",
  "fold-system"
]);
var MULTI_VALUE_FLAGS = /* @__PURE__ */ new Set(["header", "header-a", "header-b", "H"]);
function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  const multiFlags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx > 2) {
        const key2 = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (MULTI_VALUE_FLAGS.has(key2)) {
          if (!multiFlags[key2]) multiFlags[key2] = [];
          multiFlags[key2].push(val);
        } else {
          flags[key2] = val;
        }
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === void 0 || next.startsWith("--")) {
        flags[key] = true;
      } else {
        i++;
        if (MULTI_VALUE_FLAGS.has(key)) {
          if (!multiFlags[key]) multiFlags[key] = [];
          multiFlags[key].push(next);
        } else {
          flags[key] = next;
        }
      }
      continue;
    }
    if (token.startsWith("-") && token.length === 2) {
      const short = token.slice(1);
      if (short === "h") {
        flags.help = true;
      } else if (short === "v") {
        flags.version = true;
      } else if (short === "q") {
        flags.quiet = true;
      } else if (short === "c") {
        const next = argv[++i];
        if (next !== void 0) flags.concurrency = next;
      } else if (short === "H") {
        const next = argv[++i];
        if (next !== void 0) {
          if (!multiFlags.header) multiFlags.header = [];
          multiFlags.header.push(next);
        }
      } else {
        flags[short] = true;
      }
      continue;
    }
    positionals.push(token);
  }
  const command = positionals[0] ?? "help";
  const subcommand = positionals[1] ?? null;
  return {
    command: command.toLowerCase(),
    subcommand: subcommand ? subcommand.toLowerCase() : null,
    positionals,
    flags,
    multiFlags
  };
}
function getStringFlag(args, ...names) {
  for (const n of names) {
    const v = args.flags[n];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return void 0;
}
function getBoolFlag(args, ...names) {
  for (const n of names) {
    const v = args.flags[n];
    if (v === true) return true;
    if (typeof v === "string" && ["1", "true", "yes"].includes(v.toLowerCase())) return true;
  }
  return false;
}
function getNumberFlag(args, fallback, ...names) {
  const raw = getStringFlag(args, ...names);
  if (raw === void 0) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

// src/cli/secrets.ts
import { readFileSync as readFileSync3 } from "node:fs";
import { resolve as resolve3 } from "node:path";
function resolveApiKey(args, options = {}) {
  const envFlag = options.envFlag ?? "api-key-env";
  const fileFlag = options.fileFlag ?? "api-key-file";
  const directFlag = options.directFlag ?? "api-key";
  const defaultEnvVars = options.defaultEnvVars ?? ["MODELPRISM_API_KEY"];
  const envName = getStringFlag(args, envFlag);
  if (envName) {
    const fromNamedEnv = process.env[envName]?.trim();
    if (!fromNamedEnv) {
      throw new Error(`Environment variable "${envName}" is empty or not set.`);
    }
    return fromNamedEnv;
  }
  const keyFile = getStringFlag(args, fileFlag);
  if (keyFile) {
    const content = readFileSync3(resolve3(keyFile), "utf8").trim();
    if (!content) {
      throw new Error(`API key file "${keyFile}" is empty.`);
    }
    return content;
  }
  const direct = getStringFlag(args, directFlag);
  if (direct) {
    return direct;
  }
  for (const envVar of defaultEnvVars) {
    const fromDefaultEnv = process.env[envVar]?.trim();
    if (fromDefaultEnv) return fromDefaultEnv;
  }
  return void 0;
}
function parseHeaderFlags(rawHeaders) {
  if (!rawHeaders || rawHeaders.length === 0) return void 0;
  const map = {};
  for (const item of rawHeaders) {
    const idx = item.indexOf(":");
    if (idx <= 0) {
      throw new Error('Invalid --header entry (missing ":"). Expected "Header-Name: value".');
    }
    const name = item.slice(0, idx).trim();
    const value = item.slice(idx + 1).trim();
    if (!name) {
      throw new Error('Invalid --header entry: empty header name. Expected "Header-Name: value".');
    }
    map[name] = value;
  }
  return sanitizeExtraHeaders(map);
}
function collectCliSecrets(keys, headersList) {
  const out = [];
  for (const k of keys) {
    if (k && k.trim()) out.push(k.trim());
  }
  for (const h of headersList) {
    out.push(...collectHeaderSecrets(h));
  }
  return out;
}
function safeRedactText(text, secrets) {
  const withoutUrlCreds = text.replace(
    /\b(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    "$1***:***@"
  );
  return redactSecrets(withoutUrlCreds, secrets);
}
function safeRedactUrl(url) {
  return redactUrlCredentials(url);
}

// src/cli/main.ts
var CLI_VERSION = "1.0.0";
var HELP_TEXT = `ModelPrism Skill CLI v${CLI_VERSION} \u2014 Standalone HuePrint LLM Identity & Forensics Engine

USAGE:
  node scripts/modelprism.mjs <command> [options]

COMMANDS:
  discover        Discover /models on an endpoint and rank library-bound targets
  check           Verify a single endpoint (quick/standard/deep/stealth + independent Stage-2)
  audit           Batch-audit multiple models on one relay (auto pairwise duplicate check + forensics)
  compare         Compare two endpoints A vs B (same_gateway or S2 cross_provider)
  sig-check       Run Claude 1-bit thinking signature self-check or cross-endpoint verification
  forensics       Run offline deep forensics on check/audit/WebUI-exported JSON files
  plan            Generate blind 1:1 subagent probe plan for zero-key self-audit
  score           Score & analyze responses collected by isolated subagents (offline)
  score-compare   Compare two subagent response sets from the same host harness (offline)
  library         Query built-in + custom reference library (library list | library show)
  baseline        Manage custom & subagent baselines (enroll | subagent-plan | subagent-enroll | merge-library | list | delete)

COMMON OPTIONS:
  --api-key-env <VAR>       Preferred: read API key from env var (default: MODELPRISM_API_KEY)
  --api-key-file <PATH>     Read API key from local file
  --header "Key: Value"     Custom HTTP header (repeatable)
  --protocol <PROTO>        auto (default: Claude tries Anthropic Messages first -> Chat fallback)
  --locale zh-CN|en-US      Report language (default: zh-CN)
  --out <FILE.json>         Save full archival JSON (including raw samples)
  --report-md <FILE.md>     Generate plain-language Markdown forensic report
  --include-samples         Include raw samples[] directly in stdout JSON
  --fail-on-mismatch        Exit with code 2 on mismatch/different_model/forged signature
  --baselines-file <PATH>   Override local custom baselines JSON path
  --data-dir <DIR>          Override offline data/ directory
  --quiet                   Suppress stderr progress output
`;
function logProgress(quiet, msg) {
  if (!quiet) {
    process.stderr.write(`[modelprism] ${msg}
`);
  }
}
function writeTextFile(filePath, content) {
  const abs = resolve4(filePath);
  mkdirSync2(dirname3(abs), { recursive: true });
  writeFileSync2(abs, content, "utf8");
  return abs;
}
function writeJsonOutput(payload, secrets, outPath, fullArchivePayload) {
  let outAbs;
  if (outPath) {
    const rawArchive = JSON.stringify(fullArchivePayload ?? payload, null, 2);
    outAbs = writeTextFile(outPath, safeRedactText(rawArchive, secrets));
  }
  const stdoutText = JSON.stringify(
    outAbs && payload && typeof payload === "object" ? { ...payload, outPath: outAbs } : payload,
    null,
    2
  );
  process.stdout.write(safeRedactText(stdoutText, secrets) + "\n");
  return { outAbs };
}
function parseLocale(args) {
  const raw = getStringFlag(args, "locale") ?? "zh-CN";
  return raw.toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
}
function parsePreset(raw, fallback) {
  const clean = (raw ?? fallback).trim();
  if (!isValidProbePreset(clean)) {
    throw new Error(
      `Invalid --preset "${clean}". Valid presets: ${VALID_PROBE_PRESETS.join(", ")}.`
    );
  }
  return clean;
}
function mergeSampleLists(prev, next) {
  const seen = new Set(prev.map((s) => s.trial_key));
  return [...prev, ...next.filter((s) => !seen.has(s.trial_key))];
}
function isValidLockedProtocol(p) {
  return p === "openai-chat" || p === "openai-responses" || p === "anthropic-messages" || p === "cloudflare" || p === "cloudflare-gateway";
}
async function executeCheckCore(options) {
  const [promptsBattery, libRes, thresholds] = await Promise.all([
    loadPrompts(),
    loadMergedReferenceLibrary(options.baselinesFile),
    loadThresholds()
  ]);
  const previousSamples = options.previousSamples ?? [];
  const prevProto = previousSamples[0]?.protocol;
  const effectiveProto = options.protocol === "auto" && previousSamples.length > 0 && previousSamples[0]?.claimed_model === options.model && isValidLockedProtocol(prevProto) ? prevProto : options.protocol;
  const target = {
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    model: options.model,
    protocol: effectiveProto,
    ...options.extraHeaders ? { extraHeaders: options.extraHeaders } : {},
    ...options.foldSystem ? { foldSystemIntoUser: true } : {}
  };
  const binding = options.claimedModel ? {
    requestModelId: options.model,
    claimedModelId: resolveReferenceModel(libRes.library, options.claimedModel)?.id ?? options.claimedModel,
    source: "manual",
    confidence: "high",
    reason: "Explicit --claimed argument"
  } : autoBindClaimedModel(libRes.library.models, options.model);
  const effectiveClaimed = binding.claimedModelId ?? options.model;
  const plannedCount = buildProbeJobs(promptsBattery, { preset: options.preset }).length;
  logProgress(
    options.quiet,
    `Starting check on ${options.model} (${options.preset}, ${plannedCount} probes, protocol=${effectiveProto})...`
  );
  let firstError = null;
  const collectRes = await collectProbes({
    target,
    preset: options.preset,
    concurrency: options.concurrency,
    timeoutMs: options.timeoutMs,
    promptsBattery,
    transport: "direct",
    signal: options.signal,
    onSample: (_sample, prog) => {
      if (prog.completed === 1 || prog.completed % 10 === 0 || prog.completed === prog.total) {
        logProgress(
          options.quiet,
          `  ${options.model}: ${prog.completed}/${prog.total} (valid=${prog.valid}, failed=${prog.failed})`
        );
      }
    },
    onError: (err) => {
      if (!firstError) firstError = err;
    }
  });
  if (options.signal.aborted) {
    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  }
  if (collectRes.protocolFallbackFrom) {
    logProgress(
      options.quiet,
      `  ${options.model}: ${explainProtocolFallbackPlain(collectRes.protocolUsed, collectRes.protocolFallbackFrom, options.locale)}`
    );
  }
  const isResumeStage2 = previousSamples.length > 0;
  const isIndependentResume = isResumeStage2 && options.stage2Mode === "independent";
  let activeSamples = isResumeStage2 ? isIndependentResume ? collectRes.samples : mergeSampleLists(previousSamples, collectRes.samples) : collectRes.samples;
  let plannedCalls = isResumeStage2 ? isIndependentResume ? collectRes.totalCalls : (options.previousPlannedCalls ?? previousSamples.length) + collectRes.totalCalls : collectRes.totalCalls;
  let failedCalls = isResumeStage2 ? isIndependentResume ? collectRes.failedCount : (options.previousFailedCalls ?? 0) + collectRes.failedCount : collectRes.failedCount;
  let report = await verifyEndpoint({
    claimedModel: effectiveClaimed,
    modelBinding: binding,
    samples: activeSamples,
    plannedCalls,
    failedCalls,
    ...isResumeStage2 ? { stage2Mode: options.stage2Mode } : {},
    locale: options.locale,
    library: libRes.library,
    thresholds,
    stage: isResumeStage2 ? "stage2" : "auto"
  });
  let stage1Report;
  let stage1Samples;
  if (options.autoStage2 && !isResumeStage2 && !report.insufficientData && report.recommendStage2 && collectRes.samples.length > 0) {
    const stage2Preset = resolveStage2Preset(
      options.preset,
      collectRes.samples,
      options.stage2Mode
    );
    const stage2Jobs = buildProbeJobs(promptsBattery, { preset: stage2Preset }).length;
    logProgress(
      options.quiet,
      `  ${options.model}: Stage 1 flagged (${report.verdict}, score=${report.matchScore}) -> launching ${options.stage2Mode} Stage-2 confirmation (${stage2Preset}, ${stage2Jobs} probes, locked protocol=${collectRes.protocolUsed})...`
    );
    stage1Report = report;
    stage1Samples = collectRes.samples;
    const stage2Res = await collectProbes({
      target: { ...target, protocol: collectRes.protocolUsed },
      preset: stage2Preset,
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs,
      promptsBattery,
      transport: "direct",
      signal: options.signal,
      onSample: (_sample, prog) => {
        if (prog.completed === 1 || prog.completed % 15 === 0 || prog.completed === prog.total) {
          logProgress(
            options.quiet,
            `  ${options.model} [Stage 2]: ${prog.completed}/${prog.total} (valid=${prog.valid}, failed=${prog.failed})`
          );
        }
      },
      onError: (err) => {
        if (!firstError) firstError = err;
      }
    });
    if (options.signal.aborted) {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    }
    const isIndep = options.stage2Mode === "independent";
    activeSamples = isIndep ? stage2Res.samples : mergeSampleLists(collectRes.samples, stage2Res.samples);
    plannedCalls = isIndep ? stage2Res.totalCalls : collectRes.totalCalls + stage2Res.totalCalls;
    failedCalls = isIndep ? stage2Res.failedCount : collectRes.failedCount + stage2Res.failedCount;
    report = await verifyEndpoint({
      claimedModel: effectiveClaimed,
      modelBinding: binding,
      samples: activeSamples,
      plannedCalls,
      failedCalls,
      stage2Mode: options.stage2Mode,
      locale: options.locale,
      library: libRes.library,
      thresholds,
      stage: "stage2"
    });
  }
  return {
    model: options.model,
    claimedModel: effectiveClaimed,
    modelBinding: binding,
    stage: stage1Report || isResumeStage2 ? "stage2" : "auto",
    stage2Mode: stage1Report || isResumeStage2 ? options.stage2Mode : void 0,
    protocolUsed: collectRes.protocolUsed,
    protocolFallbackFrom: collectRes.protocolFallbackFrom,
    samples: activeSamples,
    plannedCalls,
    failedCalls,
    report,
    stage1Report,
    stage1Samples,
    firstError: firstError ? firstError.message : null,
    library: libRes.library,
    thresholds
  };
}
async function runCli(argv) {
  const args = parseCliArgs(argv);
  if (getBoolFlag(args, "version", "v")) {
    process.stdout.write(`${CLI_VERSION}
`);
    return 0;
  }
  if (args.command === "help" || getBoolFlag(args, "help", "h")) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  const dataDir = getStringFlag(args, "data-dir");
  if (dataDir) setDataDirOverride(dataDir);
  const quiet = getBoolFlag(args, "quiet", "q");
  const locale = parseLocale(args);
  const baselinesFile = getStringFlag(args, "baselines-file");
  const outPath = getStringFlag(args, "out");
  const reportMdPath = getStringFlag(args, "report-md");
  const includeSamples = getBoolFlag(args, "include-samples");
  const failOnMismatch = getBoolFlag(args, "fail-on-mismatch");
  const controller = new AbortController();
  let interrupted = false;
  let activeSecrets = [];
  const onSig = () => {
    interrupted = true;
    controller.abort();
  };
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);
  try {
    if (args.command === "discover") {
      const baseUrl = getStringFlag(args, "base-url");
      if (!baseUrl) throw new Error("discover requires --base-url <url>");
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const maxPick = Math.max(1, Math.min(20, Math.floor(getNumberFlag(args, 4, "max-pick"))));
      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      logProgress(quiet, `Discovering models from ${safeRedactUrl(baseUrl)}...`);
      const res = await discoverEndpointModels({
        baseUrl,
        apiKey,
        extraHeaders,
        libraryModels: library.models,
        timeoutMs: getNumberFlag(args, 15e3, "timeout-ms"),
        signal: controller.signal
      });
      const recommendedModels = pickRecommendedModels(res.entries, maxPick);
      const payload = {
        ok: true,
        command: "discover",
        baseUrl: safeRedactUrl(baseUrl),
        resolvedUrl: safeRedactUrl(res.resolvedUrl),
        totalFound: res.entries.length,
        boundCount: res.entries.filter((e) => e.tier !== "blind").length,
        recommendedModels,
        models: res.entries
      };
      writeJsonOutput(payload, secrets, outPath);
      return 0;
    }
    if (args.command === "check") {
      const baseUrl = getStringFlag(args, "base-url");
      const model = getStringFlag(args, "model");
      if (!baseUrl || !model) {
        throw new Error("check requires --base-url <url> and --model <id>");
      }
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const protocol = getStringFlag(args, "protocol") ?? "auto";
      const preset = parsePreset(getStringFlag(args, "preset"), "quick");
      const autoStage2 = getBoolFlag(args, "auto-stage2");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "independent";
      const stage2Mode = stage2ModeRaw === "append" ? "append" : "independent";
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1e3, Math.floor(getNumberFlag(args, 45e3, "timeout-ms")));
      const claimed = getStringFlag(args, "claimed");
      let previousSamples = [];
      let previousPlannedCalls;
      let previousFailedCalls;
      const resumeFrom = getStringFlag(args, "resume-from");
      if (resumeFrom) {
        const prevJson = JSON.parse(readFileSync4(resolve4(resumeFrom), "utf8"));
        const extracted = extractEndpointSampleSets(prevJson);
        if (extracted.length > 0) {
          previousSamples = extracted[0].samples;
          previousPlannedCalls = extracted[0].plannedCalls;
          previousFailedCalls = extracted[0].failedCalls;
        }
      }
      const res = await executeCheckCore({
        baseUrl,
        apiKey,
        model,
        protocol,
        preset,
        claimedModel: claimed,
        autoStage2,
        stage2Mode,
        concurrency,
        timeoutMs,
        locale,
        extraHeaders,
        foldSystem: getBoolFlag(args, "fold-system"),
        previousSamples,
        previousPlannedCalls,
        previousFailedCalls,
        baselinesFile,
        quiet,
        signal: controller.signal
      });
      let sigCheck;
      if (getBoolFlag(args, "with-sig") && res.protocolUsed === "anthropic-messages") {
        logProgress(quiet, `Running Claude 1-bit signature verification on ${model}...`);
        sigCheck = await verifyEndpointThinkingSignature(
          { baseUrl, apiKey, model, protocol: res.protocolUsed, extraHeaders },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
        res.report = applySignatureCheckToReport(res.report, sigCheck);
      }
      const forensics = await analyzeAuditForensics({
        endpoints: [
          {
            label: model,
            claimedModel: res.claimedModel,
            modelBinding: res.modelBinding,
            stage: res.stage,
            stage2Mode: res.stage2Mode,
            samples: res.samples,
            plannedCalls: res.plannedCalls,
            failedCalls: res.failedCalls,
            existingReport: res.report
          }
        ],
        library: res.library,
        thresholds: res.thresholds,
        locale,
        sourceMode: "live_probe",
        ...sigCheck ? { sigChecks: { [model]: sigCheck } } : {}
      });
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title: `ModelPrism \u5355\u6A21\u578B\u68C0\u6D4B\u62A5\u544A\uFF1A${model}`,
          forensics,
          ...sigCheck ? { sigChecks: { [model]: sigCheck } } : {},
          protocolNotes: {
            [model]: { used: res.protocolUsed, fallbackFrom: res.protocolFallbackFrom }
          },
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }
      const summaryPayload = {
        ok: true,
        command: "check",
        baseUrl: safeRedactUrl(baseUrl),
        model,
        claimedModel: res.claimedModel,
        protocolUsed: res.protocolUsed,
        ...res.protocolFallbackFrom ? { protocolFallbackFrom: res.protocolFallbackFrom } : {},
        plainSummary: explainVerdictPlain(res.report, locale),
        scoreBreakdownPlain: explainScoreBreakdownPlain(res.report.scoreBreakdown, locale),
        plannedCalls: res.plannedCalls,
        failedCalls: res.failedCalls,
        firstError: res.firstError,
        report: res.report,
        ...res.stage1Report ? { stage1Report: res.stage1Report } : {},
        ...sigCheck ? { sigCheck, sigCheckPlain: explainSigCheckPlain(sigCheck, locale) } : {},
        forensics: {
          findings: forensics.findings,
          endpoint: forensics.endpoints[0] ?? null
        },
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        ...includeSamples ? { samples: res.samples } : {}
      };
      const fullArchive = {
        ...summaryPayload,
        samples: res.samples,
        ...res.stage1Samples ? { stage1Samples: res.stage1Samples } : {}
      };
      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);
      if (failOnMismatch && (res.report.verdict === "mismatch" || sigCheck?.status === "ignored_by_proxy" || sigCheck?.status === "forged_uuid_signature")) {
        return 2;
      }
      return 0;
    }
    if (args.command === "audit") {
      const baseUrl = getStringFlag(args, "base-url");
      if (!baseUrl) throw new Error("audit requires --base-url <url>");
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const protocol = getStringFlag(args, "protocol") ?? "auto";
      const preset = parsePreset(getStringFlag(args, "preset"), "standard");
      const autoStage2 = getBoolFlag(args, "auto-stage2");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "independent";
      const stage2Mode = stage2ModeRaw === "append" ? "append" : "independent";
      const withSig = getBoolFlag(args, "with-sig");
      const includeStealth = getBoolFlag(args, "include-stealth");
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1e3, Math.floor(getNumberFlag(args, 45e3, "timeout-ms")));
      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      const rawModels = getStringFlag(args, "models");
      let modelList = rawModels ? rawModels.split(",").map((m) => m.trim()).filter(Boolean) : [];
      if (modelList.length === 0) {
        const autoPick = Math.max(1, Math.min(8, Math.floor(getNumberFlag(args, 4, "auto-pick"))));
        logProgress(quiet, `No --models given; discovering models (auto-pick=${autoPick})...`);
        const disc = await discoverEndpointModels({
          baseUrl,
          apiKey,
          extraHeaders,
          libraryModels: library.models,
          timeoutMs: Math.min(timeoutMs, 3e4),
          signal: controller.signal
        });
        modelList = pickRecommendedModels(disc.entries, autoPick);
        if (modelList.length === 0) {
          throw new Error("No chat models discovered on endpoint; specify --models m1,m2 explicitly.");
        }
      }
      const endpointsArchive = [];
      const endpointSets = [];
      const protocolNotes = {};
      const sigChecks = {};
      for (const m of modelList) {
        const res = await executeCheckCore({
          baseUrl,
          apiKey,
          model: m,
          protocol,
          preset,
          autoStage2,
          stage2Mode,
          concurrency,
          timeoutMs,
          locale,
          extraHeaders,
          foldSystem: getBoolFlag(args, "fold-system"),
          baselinesFile,
          quiet,
          signal: controller.signal
        });
        let combinedSamples = res.samples;
        let combinedPlanned = res.plannedCalls;
        let combinedFailed = res.failedCalls;
        const didCombineStealth = Boolean(
          includeStealth && preset !== "stealth" && preset !== "stealth_stage2" && preset !== "recommended" && preset !== "recommended_stage2"
        );
        if (didCombineStealth) {
          logProgress(quiet, `  ${m}: running Stealth implicit CSS supplement...`);
          const stealthRes = await executeCheckCore({
            baseUrl,
            apiKey,
            model: m,
            protocol: res.protocolUsed,
            preset: "stealth",
            claimedModel: res.claimedModel,
            autoStage2: false,
            stage2Mode: "append",
            concurrency,
            timeoutMs,
            locale,
            extraHeaders,
            foldSystem: getBoolFlag(args, "fold-system"),
            baselinesFile,
            quiet,
            signal: controller.signal
          });
          combinedSamples = mergeSampleLists(combinedSamples, stealthRes.samples);
          combinedPlanned += stealthRes.plannedCalls;
          combinedFailed += stealthRes.failedCalls;
        }
        if (withSig && res.protocolUsed === "anthropic-messages") {
          logProgress(quiet, `  ${m}: running Claude 1-bit thinking signature check...`);
          sigChecks[m] = await verifyEndpointThinkingSignature(
            { baseUrl, apiKey, model: m, protocol: res.protocolUsed, extraHeaders },
            { transport: "direct", timeoutMs, signal: controller.signal }
          );
          res.report = applySignatureCheckToReport(res.report, sigChecks[m]);
        }
        protocolNotes[m] = {
          used: res.protocolUsed,
          fallbackFrom: res.protocolFallbackFrom
        };
        endpointSets.push({
          label: m,
          claimedModel: res.claimedModel,
          modelBinding: res.modelBinding,
          stage: res.stage,
          stage2Mode: res.stage2Mode,
          samples: combinedSamples,
          plannedCalls: combinedPlanned,
          failedCalls: combinedFailed,
          existingReport: didCombineStealth ? void 0 : res.report
        });
        endpointsArchive.push({
          requestModelId: m,
          claimedModel: res.claimedModel,
          protocolUsed: res.protocolUsed,
          ...res.protocolFallbackFrom ? { protocolFallbackFrom: res.protocolFallbackFrom } : {},
          plannedCalls: combinedPlanned,
          failedCalls: combinedFailed,
          report: res.report,
          ...sigChecks[m] ? { sigCheck: sigChecks[m] } : {},
          samples: combinedSamples
        });
      }
      logProgress(quiet, `Running cross-model pairwise matrix & deep forensics across ${endpointSets.length} model(s)...`);
      const forensics = await analyzeAuditForensics({
        endpoints: endpointSets,
        library,
        locale,
        sourceMode: "live_probe",
        ...Object.keys(sigChecks).length > 0 ? { sigChecks } : {}
      });
      for (let idx = 0; idx < endpointsArchive.length; idx++) {
        const epVerdict = forensics.endpoints[idx]?.verdict;
        if (epVerdict) {
          endpointsArchive[idx].report = epVerdict;
        }
      }
      const crossSigChecks = [];
      if (withSig) {
        for (const pair of forensics.pairwiseMatrix) {
          if (pair.suspectedSharedBackend && isClaudeFamilyModel(pair.modelA) && isClaudeFamilyModel(pair.modelB) && protocolNotes[pair.modelA]?.used === "anthropic-messages" && protocolNotes[pair.modelB]?.used === "anthropic-messages") {
            logProgress(
              quiet,
              `Cross-verifying Claude thinking signature between suspected duplicate pair ${pair.modelA} -> ${pair.modelB}...`
            );
            const crossRes = await crossVerifyThinkingSignature(
              { baseUrl, apiKey, model: pair.modelA, protocol: "anthropic-messages", extraHeaders },
              { baseUrl, apiKey, model: pair.modelB, protocol: "anthropic-messages", extraHeaders },
              { transport: "direct", timeoutMs, signal: controller.signal }
            );
            crossSigChecks.push({ modelA: pair.modelA, modelB: pair.modelB, result: crossRes });
          }
        }
      }
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title: `ModelPrism \u7AD9\u70B9\u5168\u94FE\u8DEF\u5BA1\u8BA1\u62A5\u544A (${safeRedactUrl(baseUrl)})`,
          forensics,
          sigChecks,
          crossSigChecks,
          protocolNotes,
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }
      const summaryPayload = {
        ok: true,
        command: "audit",
        baseUrl: safeRedactUrl(baseUrl),
        auditedModels: modelList,
        protocolNotes,
        forensics,
        ...Object.keys(sigChecks).length > 0 ? { sigChecks } : {},
        ...crossSigChecks.length > 0 ? { crossSigChecks } : {},
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        ...includeSamples ? { endpoints: endpointsArchive } : {}
      };
      const fullArchive = {
        ...summaryPayload,
        endpoints: endpointsArchive
      };
      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);
      const hasFailure = forensics.findings.some((f) => f.severity === "hard_evidence") || forensics.endpoints.some((e) => e.verdict.verdict === "mismatch");
      return failOnMismatch && hasFailure ? 2 : 0;
    }
    if (args.command === "compare") {
      const baseUrlA = getStringFlag(args, "base-url-a");
      const modelA = getStringFlag(args, "model-a");
      const baseUrlB = getStringFlag(args, "base-url-b") ?? baseUrlA;
      const modelB = getStringFlag(args, "model-b");
      if (!baseUrlA || !modelA || !baseUrlB || !modelB) {
        throw new Error("compare requires --base-url-a, --model-a, --model-b (and --base-url-b if different)");
      }
      const sameOrigin = baseUrlB.trim() === baseUrlA.trim();
      const apiKeyA = resolveApiKey(args, {
        envFlag: "api-key-env-a",
        fileFlag: "api-key-file-a",
        directFlag: "api-key-a",
        defaultEnvVars: ["MODELPRISM_API_KEY_A", "MODELPRISM_API_KEY"]
      });
      const apiKeyB = resolveApiKey(args, {
        envFlag: "api-key-env-b",
        fileFlag: "api-key-file-b",
        directFlag: "api-key-b",
        defaultEnvVars: sameOrigin ? ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"] : ["MODELPRISM_API_KEY_B"]
      });
      const headersA = parseHeaderFlags(args.multiFlags["header-a"] ?? args.multiFlags.header);
      const headersB = parseHeaderFlags(
        args.multiFlags["header-b"] ?? (sameOrigin ? args.multiFlags.header : void 0)
      );
      const secrets = collectCliSecrets([apiKeyA, apiKeyB], [headersA, headersB]);
      activeSecrets = secrets;
      const foldSystem = getBoolFlag(args, "fold-system");
      const protoA = getStringFlag(args, "protocol-a", "protocol") ?? "auto";
      const protoB = getStringFlag(args, "protocol-b", "protocol") ?? "auto";
      const preset = parsePreset(getStringFlag(args, "preset"), "standard");
      const compareModeRaw = getStringFlag(args, "mode") ?? "same_gateway";
      const compareMode = compareModeRaw === "cross_provider" ? "cross_provider" : "same_gateway";
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1e3, Math.floor(getNumberFlag(args, 45e3, "timeout-ms")));
      const labelA = getStringFlag(args, "label-a") ?? modelA;
      const labelB = getStringFlag(args, "label-b") ?? modelB;
      const [promptsBattery, thresholds] = await Promise.all([loadPrompts(), loadThresholds()]);
      const crossDeepOverrides = compareMode === "cross_provider" && preset === "deep" ? { languages: ["en", "zh"], repsT1: 6 } : {};
      logProgress(
        quiet,
        `Comparing A=${labelA} vs B=${labelB} (${preset}${compareMode === "cross_provider" && preset === "deep" ? " 20x6" : ""}, mode=${compareMode})...`
      );
      const [resA, resB] = await Promise.all([
        collectProbes({
          target: {
            baseUrl: baseUrlA,
            apiKey: apiKeyA,
            model: modelA,
            protocol: protoA,
            extraHeaders: headersA,
            ...foldSystem ? { foldSystemIntoUser: true } : {}
          },
          preset,
          ...crossDeepOverrides,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal
        }),
        collectProbes({
          target: {
            baseUrl: baseUrlB,
            apiKey: apiKeyB,
            model: modelB,
            protocol: protoB,
            extraHeaders: headersB,
            ...foldSystem ? { foldSystemIntoUser: true } : {}
          },
          preset,
          ...crossDeepOverrides,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal
        })
      ]);
      const report = await compareEndpoints({
        samplesA: resA.samples,
        samplesB: resB.samples,
        plannedCallsA: resA.totalCalls,
        failedCallsA: resA.failedCount,
        plannedCallsB: resB.totalCalls,
        failedCallsB: resB.failedCount,
        compareMode,
        locale,
        thresholds,
        permutations: 200
      });
      let crossSig = null;
      if (getBoolFlag(args, "with-cross-sig")) {
        logProgress(quiet, `Running Claude cross-endpoint signature verification...`);
        crossSig = await crossVerifyThinkingSignature(
          { baseUrl: baseUrlA, apiKey: apiKeyA, model: modelA, protocol: resA.protocolUsed, extraHeaders: headersA },
          { baseUrl: baseUrlB, apiKey: apiKeyB, model: modelB, protocol: resB.protocolUsed, extraHeaders: headersB },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
      }
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderCompareMarkdownReport({
          report,
          labelA,
          labelB,
          crossSig,
          sourceMode: "live_probe",
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }
      const summaryPayload = {
        ok: true,
        command: "compare",
        labelA,
        labelB,
        protocolUsedA: resA.protocolUsed,
        protocolUsedB: resB.protocolUsed,
        compareMode,
        plainSummary: explainComparePlain(report, locale),
        report,
        ...crossSig ? { crossSig, crossSigPlain: explainSigCheckPlain(crossSig, locale) } : {},
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        ...includeSamples ? { samplesA: resA.samples, samplesB: resB.samples } : {}
      };
      const fullArchive = { ...summaryPayload, samplesA: resA.samples, samplesB: resB.samples };
      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);
      if (failOnMismatch && (report.verdict === "different_model" || crossSig?.status === "rejected_by_verifier" || crossSig?.status === "verifier_not_strict")) {
        return 2;
      }
      return 0;
    }
    if (args.command === "sig-check") {
      const baseUrl = getStringFlag(args, "base-url");
      const model = getStringFlag(args, "model");
      if (!baseUrl || !model) {
        throw new Error("sig-check requires --base-url <url> and --model <id>");
      }
      const apiKey = resolveApiKey(args, {
        envFlag: "api-key-env",
        fileFlag: "api-key-file",
        directFlag: "api-key",
        defaultEnvVars: ["MODELPRISM_API_KEY_A", "MODELPRISM_API_KEY"]
      });
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const timeoutMs = Math.max(2e3, Math.floor(getNumberFlag(args, 45e3, "timeout-ms")));
      const peerBaseUrl = getStringFlag(args, "peer-base-url");
      const peerModel = getStringFlag(args, "peer-model");
      if (peerBaseUrl || peerModel) {
        const samePeerOrigin = !peerBaseUrl || peerBaseUrl.trim() === baseUrl.trim();
        const peerKey = resolveApiKey(args, {
          envFlag: "peer-api-key-env",
          fileFlag: "peer-api-key-file",
          directFlag: "peer-api-key",
          defaultEnvVars: samePeerOrigin ? ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"] : ["MODELPRISM_API_KEY_B"]
        });
        const peerHeaders = parseHeaderFlags(
          args.multiFlags["header-b"] ?? (samePeerOrigin ? args.multiFlags.header : void 0)
        );
        const resolvedPeerKey = peerKey ?? (samePeerOrigin ? apiKey : void 0);
        const secrets2 = collectCliSecrets([apiKey, resolvedPeerKey], [extraHeaders, peerHeaders]);
        activeSecrets = secrets2;
        logProgress(quiet, `Running cross-endpoint 1-bit signature check...`);
        const res2 = await crossVerifyThinkingSignature(
          { baseUrl, apiKey, model, protocol: "anthropic-messages", extraHeaders },
          {
            baseUrl: peerBaseUrl ?? baseUrl,
            apiKey: resolvedPeerKey,
            model: peerModel ?? model,
            protocol: "anthropic-messages",
            extraHeaders: peerHeaders
          },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
        const payload2 = {
          ok: true,
          command: "sig-check",
          mode: "cross",
          plainSummary: explainSigCheckPlain(res2, locale),
          result: res2
        };
        writeJsonOutput(payload2, secrets2, outPath);
        if (failOnMismatch && (res2.status === "verifier_not_strict" || res2.status === "rejected_by_verifier")) {
          return 2;
        }
        return 0;
      }
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      logProgress(quiet, `Running 1-bit thinking signature self-check on ${model}...`);
      const res = await verifyEndpointThinkingSignature(
        { baseUrl, apiKey, model, protocol: "anthropic-messages", extraHeaders },
        { transport: "direct", timeoutMs, signal: controller.signal }
      );
      const payload = {
        ok: true,
        command: "sig-check",
        mode: "self",
        model,
        plainSummary: explainSigCheckPlain(res, locale),
        result: res
      };
      writeJsonOutput(payload, secrets, outPath);
      if (failOnMismatch && (res.status === "ignored_by_proxy" || res.status === "forged_uuid_signature")) {
        return 2;
      }
      return 0;
    }
    if (args.command === "forensics") {
      const inputPath = getStringFlag(args, "input");
      if (!inputPath) throw new Error("forensics requires --input <file.json>");
      const rawJson = JSON.parse(readFileSync4(resolve4(inputPath), "utf8"));
      const endpoints = extractEndpointSampleSets(rawJson);
      if (endpoints.length === 0) {
        const legacy = detectLegacySummaryOnlyExport(rawJson);
        if (legacy) {
          throw new Error(
            `Legacy summary-only Easy Mode export detected (${legacy.outcomeCount} outcome(s): ${legacy.models.join(", ") || "unknown"}), which omits raw per-call samples[]. Re-export from ModelPrism >= v1.4 to run offline deep forensics.`
          );
        }
        throw new Error(`No recognizable ProbeSample sets found in "${inputPath}".`);
      }
      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      logProgress(quiet, `Running offline deep forensics on ${endpoints.length} endpoint(s) from ${inputPath}...`);
      const importedSourceMode = rawJson && typeof rawJson === "object" && rawJson.sourceMode === "subagent_self_audit" ? "subagent_self_audit" : "offline_import";
      const importedHarness = rawJson && typeof rawJson === "object" && typeof rawJson.harness === "string" ? rawJson.harness : null;
      const archivedSigChecks = extractArchivedSigChecks(rawJson, endpoints);
      const hasArchivedSigChecks = Object.keys(archivedSigChecks).length > 0;
      const forensics = await analyzeAuditForensics({
        endpoints,
        library,
        locale,
        sourceMode: importedSourceMode,
        harness: importedHarness,
        ...hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {}
      });
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          forensics,
          ...hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {},
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }
      const payload = {
        ok: true,
        command: "forensics",
        inputPath: resolve4(inputPath),
        ...hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {},
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        forensics
      };
      writeJsonOutput(payload, [], outPath);
      const hasFailure = forensics.findings.some((f) => f.severity === "hard_evidence") || forensics.endpoints.some((e) => e.verdict.verdict === "mismatch");
      return failOnMismatch && hasFailure ? 2 : 0;
    }
    if (args.command === "plan") {
      const preset = parsePreset(getStringFlag(args, "preset"), "stealth");
      const claimed = getStringFlag(args, "claimed");
      const seed = Math.floor(getNumberFlag(args, 20260711, "seed"));
      const plan = await generateSubagentAuditPlan({
        preset,
        claimedModel: claimed,
        seed
      });
      writeJsonOutput({ ok: true, command: "plan", ...plan }, [], outPath, plan);
      return 0;
    }
    if (args.command === "score") {
      const inputPath = getStringFlag(args, "input");
      if (!inputPath) throw new Error("score requires --input <responses.json>");
      const planPath = getStringFlag(args, "plan");
      const plan = planPath ? JSON.parse(readFileSync4(resolve4(planPath), "utf8")) : null;
      const rawResponses = JSON.parse(readFileSync4(resolve4(inputPath), "utf8"));
      const sourceModeRaw = getStringFlag(args, "source-mode") ?? "subagent_self_audit";
      const sourceMode = sourceModeRaw === "external_samples" ? "external_samples" : "subagent_self_audit";
      const harness = getStringFlag(args, "harness") ?? null;
      const claimedArg = getStringFlag(args, "claimed") ?? plan?.claimedModel ?? void 0;
      const ingested = ingestSubagentResponses({
        rawInput: rawResponses,
        plan,
        claimedModel: claimedArg,
        sourceMode,
        harness
      });
      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      const thresholds = await loadThresholds();
      let samples = ingested.samples;
      let plannedCalls = ingested.plannedCalls;
      let failedCalls = ingested.failedCalls;
      const prevPath = getStringFlag(args, "previous");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "append";
      const stage2Mode = stage2ModeRaw === "independent" ? "independent" : "append";
      if (prevPath) {
        const prevExtracted = extractEndpointSampleSets(
          JSON.parse(readFileSync4(resolve4(prevPath), "utf8"))
        );
        if (prevExtracted.length > 0 && stage2Mode === "append") {
          samples = mergeSampleLists(prevExtracted[0].samples, samples);
          plannedCalls += prevExtracted[0].plannedCalls ?? prevExtracted[0].samples.length;
          failedCalls += prevExtracted[0].failedCalls ?? 0;
        }
      }
      const rawClaimed = claimedArg ?? (samples[0]?.claimed_model !== "self" ? samples[0]?.claimed_model : void 0);
      const claimedModel = rawClaimed?.trim() ?? "";
      const isBlindRun = claimedModel.length === 0;
      const displayLabel = isBlindRun ? sourceMode === "subagent_self_audit" ? "blind-self" : "blind-target" : claimedModel;
      const forensics = await analyzeAuditForensics({
        endpoints: [
          {
            label: displayLabel,
            claimedModel,
            samples,
            plannedCalls,
            failedCalls
          }
        ],
        library,
        thresholds,
        locale,
        sourceMode,
        harness
      });
      const epSummary = forensics.endpoints[0];
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title: sourceMode === "subagent_self_audit" ? isBlindRun ? "ModelPrism \u5BBF\u4E3B\u673A Subagent \u76F2\u6D4B\u81EA\u68C0\u62A5\u544A" : `ModelPrism \u5BBF\u4E3B\u673A Subagent \u81EA\u68C0\u62A5\u544A\uFF08\u6807\u79F0\uFF1A${claimedModel}\uFF09` : isBlindRun ? "ModelPrism \u79BB\u7EBF\u76F2\u6D4B\u8BC4\u5206\u62A5\u544A" : `ModelPrism \u79BB\u7EBF\u8BC4\u5206\u62A5\u544A\uFF08${claimedModel}\uFF09`,
          forensics,
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }
      const summaryPayload = {
        ok: true,
        command: "score",
        sourceMode,
        harness,
        claimedModel: isBlindRun ? null : claimedModel,
        plannedCalls,
        failedCalls,
        missingTrialKeysCount: ingested.missingTrialKeys.length,
        plainSummary: epSummary ? explainVerdictPlain(epSummary.verdict, locale) : "",
        scoreBreakdownPlain: epSummary ? explainScoreBreakdownPlain(epSummary.verdict.scoreBreakdown, locale) : null,
        nearestAgentBaselineNotice: epSummary?.verdict.nearestAgentBaselineNotice ?? null,
        caveat: ingested.caveat,
        report: epSummary?.verdict ?? null,
        forensics: {
          findings: forensics.findings,
          endpoint: epSummary ?? null
        },
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        ...includeSamples ? { samples } : {}
      };
      const fullArchive = { ...summaryPayload, samples };
      writeJsonOutput(summaryPayload, [], outPath, fullArchive);
      return failOnMismatch && epSummary?.verdict.verdict === "mismatch" ? 2 : 0;
    }
    if (args.command === "score-compare") {
      const inputA = getStringFlag(args, "input-a");
      const inputB = getStringFlag(args, "input-b");
      if (!inputA || !inputB) {
        throw new Error("score-compare requires --input-a <a.json> and --input-b <b.json>");
      }
      const planA = getStringFlag(args, "plan-a") ? JSON.parse(readFileSync4(resolve4(getStringFlag(args, "plan-a")), "utf8")) : null;
      const planB = getStringFlag(args, "plan-b") ? JSON.parse(readFileSync4(resolve4(getStringFlag(args, "plan-b")), "utf8")) : planA;
      const labelA = getStringFlag(args, "label-a") ?? "tier-A";
      const labelB = getStringFlag(args, "label-b") ?? "tier-B";
      const compareModeRaw = getStringFlag(args, "mode") ?? "same_gateway";
      const compareMode = compareModeRaw === "cross_provider" ? "cross_provider" : "same_gateway";
      const ingA = ingestSubagentResponses({
        rawInput: JSON.parse(readFileSync4(resolve4(inputA), "utf8")),
        plan: planA,
        claimedModel: labelA,
        sourceMode: "subagent_self_audit"
      });
      const ingB = ingestSubagentResponses({
        rawInput: JSON.parse(readFileSync4(resolve4(inputB), "utf8")),
        plan: planB,
        claimedModel: labelB,
        sourceMode: "subagent_self_audit"
      });
      const thresholds = await loadThresholds();
      const report = await compareEndpoints({
        samplesA: ingA.samples,
        samplesB: ingB.samples,
        plannedCallsA: ingA.plannedCalls,
        failedCallsA: ingA.failedCalls,
        plannedCallsB: ingB.plannedCalls,
        failedCallsB: ingB.failedCalls,
        compareMode,
        locale,
        thresholds,
        permutations: 200
      });
      let reportMdAbs;
      if (reportMdPath) {
        const md = renderCompareMarkdownReport({
          report,
          labelA,
          labelB,
          sourceMode: "subagent_self_audit",
          locale
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }
      const summaryPayload = {
        ok: true,
        command: "score-compare",
        sourceMode: "subagent_self_audit",
        labelA,
        labelB,
        compareMode,
        plainSummary: explainComparePlain(report, locale),
        report,
        ...reportMdAbs ? { reportMdPath: reportMdAbs } : {},
        ...includeSamples ? { samplesA: ingA.samples, samplesB: ingB.samples } : {}
      };
      const fullArchive = { ...summaryPayload, samplesA: ingA.samples, samplesB: ingB.samples };
      writeJsonOutput(summaryPayload, [], outPath, fullArchive);
      return failOnMismatch && report.verdict === "different_model" ? 2 : 0;
    }
    if (args.command === "library") {
      const sub = args.subcommand ?? "list";
      const { library, customCount } = await loadMergedReferenceLibrary(baselinesFile);
      if (sub === "show") {
        const id = getStringFlag(args, "id") ?? args.positionals[2];
        if (!id) throw new Error("library show requires --id <modelId>");
        const found = resolveReferenceModel(library, id);
        if (!found) throw new Error(`Model not found in reference library: ${id}`);
        const swatchExclusivity = {};
        for (const hex of found.signatureSwatches ?? []) {
          const upper = hex.toUpperCase();
          let count = 0;
          for (const m of library.models) {
            if ((m.signatureSwatches ?? []).some((s) => s.toUpperCase() === upper)) count++;
          }
          swatchExclusivity[upper] = { modelCount: count, librarySize: library.models.length };
        }
        writeJsonOutput(
          {
            ok: true,
            command: "library show",
            model: {
              id: found.id,
              displayName: found.displayName,
              vendor: found.vendor,
              family: found.family,
              sublineage: found.sublineage,
              aliases: found.aliases,
              isCustom: Boolean(found.isCustom),
              ...found.agentEnrollment ? { agentEnrollment: found.agentEnrollment } : {},
              cellCount: Object.keys(found.cells ?? {}).length,
              hasCotBaseline: Boolean(found.cotCells && Object.keys(found.cotCells).length > 0),
              hasImplicitCanary: Boolean(
                found.implicitCells && Object.keys(found.implicitCells).length > 0
              ),
              signatureSwatches: found.signatureSwatches,
              swatchExclusivity
            }
          },
          []
        );
        return 0;
      }
      const q = (getStringFlag(args, "query") ?? "").toLowerCase();
      const vendor = (getStringFlag(args, "vendor") ?? "").toLowerCase();
      const filtered = library.models.filter((m) => {
        if (vendor && m.vendor.toLowerCase() !== vendor) return false;
        if (q) {
          const hay = `${m.id} ${m.displayName} ${(m.aliases ?? []).join(" ")}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });
      writeJsonOutput(
        {
          ok: true,
          command: "library list",
          total: filtered.length,
          customCount,
          models: filtered.map((m) => ({
            id: m.id,
            displayName: m.displayName,
            vendor: m.vendor,
            family: m.family,
            isCustom: Boolean(m.isCustom),
            ...m.agentEnrollment ? { agentEnrollment: m.agentEnrollment } : {},
            hasCotBaseline: Boolean(m.cotCells && Object.keys(m.cotCells).length > 0),
            hasImplicitCanary: Boolean(
              m.implicitCells && Object.keys(m.implicitCells).length > 0
            )
          }))
        },
        []
      );
      return 0;
    }
    if (args.command === "baseline") {
      const sub = args.subcommand ?? "list";
      if (sub === "list") {
        const list = loadCustomBaselines(baselinesFile);
        writeJsonOutput(
          {
            ok: true,
            command: "baseline list",
            total: list.length,
            models: list.map((m) => ({
              id: m.id,
              displayName: m.displayName,
              vendor: m.vendor,
              family: m.family,
              cellCount: Object.keys(m.cells ?? {}).length,
              implicitCellCount: Object.keys(m.implicitCells ?? {}).length,
              ...m.agentEnrollment ? { agentEnrollment: m.agentEnrollment } : {}
            }))
          },
          []
        );
        return 0;
      }
      if (sub === "delete") {
        const id = getStringFlag(args, "id") ?? args.positionals[2];
        if (!id) throw new Error("baseline delete requires --id <modelId>");
        const res = deleteCustomBaseline(id, baselinesFile);
        writeJsonOutput({ ok: true, command: "baseline delete", ...res }, []);
        return 0;
      }
      if (sub === "subagent-plan") {
        const baseModelId = getStringFlag(args, "model");
        const agentName = getStringFlag(args, "agent");
        const subscriptionTier = getStringFlag(args, "subscription");
        if (!baseModelId || !agentName || !subscriptionTier) {
          throw new Error(
            "baseline subagent-plan requires --model <modelId>, --agent <agentName>, and --subscription <tier>."
          );
        }
        const rawSuite = (getStringFlag(args, "suite") ?? "both").trim().toLowerCase();
        const suite = rawSuite === "standard" || rawSuite === "stealth" || rawSuite === "both" ? rawSuite : (() => {
          throw new Error(
            `Invalid --suite "${rawSuite}". Expected one of: both, standard, stealth.`
          );
        })();
        const parseLangList = (raw) => {
          if (!raw) return void 0;
          const valid = /* @__PURE__ */ new Set(["en", "zh", "ru", "ar"]);
          const list = raw.split(",").map((s) => s.trim().toLowerCase()).filter((s) => valid.has(s));
          return list.length > 0 ? Array.from(new Set(list)) : void 0;
        };
        const repsPerCell = Math.floor(getNumberFlag(args, 5, "reps"));
        const repStart = Math.floor(getNumberFlag(args, 1, "rep-start"));
        const seed = Math.floor(getNumberFlag(args, 20260711, "seed"));
        const plan = await generateSubagentEnrollmentPlan({
          baseModelId,
          agentName,
          subscriptionTier,
          agentVersion: getStringFlag(args, "agent-version"),
          reasoningEffort: getStringFlag(args, "reasoning-effort"),
          id: getStringFlag(args, "id"),
          suite,
          repsPerCell,
          repStart,
          standardLanguages: parseLangList(getStringFlag(args, "std-langs")),
          stealthLanguages: parseLangList(getStringFlag(args, "stealth-langs")),
          seed
        });
        writeJsonOutput({ ok: true, command: "baseline subagent-plan", ...plan }, [], outPath, plan);
        return 0;
      }
      if (sub === "subagent-enroll") {
        const inputPath = getStringFlag(args, "input");
        if (!inputPath) {
          throw new Error("baseline subagent-enroll requires --input <responses.json>");
        }
        const planPath = getStringFlag(args, "plan");
        const plan = planPath ? JSON.parse(readFileSync4(resolve4(planPath), "utf8")) : null;
        const cliModel = getStringFlag(args, "model");
        const cliAgent = getStringFlag(args, "agent");
        const cliSub = getStringFlag(args, "subscription");
        const cliVersion = getStringFlag(args, "agent-version");
        const cliEffort = getStringFlag(args, "reasoning-effort");
        if (plan?.agentEnrollment) {
          if (cliModel && cliModel.trim().toLowerCase() !== plan.agentEnrollment.baseModelId.toLowerCase()) {
            throw new Error(
              `--model "${cliModel}" conflicts with plan model "${plan.agentEnrollment.baseModelId}".`
            );
          }
          if (cliAgent && cliAgent.trim().toLowerCase() !== plan.agentEnrollment.agentName.toLowerCase()) {
            throw new Error(
              `--agent "${cliAgent}" conflicts with plan agent "${plan.agentEnrollment.agentName}".`
            );
          }
          if (cliSub && cliSub.trim().toLowerCase() !== plan.agentEnrollment.subscriptionTier.toLowerCase()) {
            throw new Error(
              `--subscription "${cliSub}" conflicts with plan subscription "${plan.agentEnrollment.subscriptionTier}".`
            );
          }
        }
        const agentEnrollment = validateAgentEnrollmentMeta({
          baseModelId: cliModel ?? plan?.agentEnrollment?.baseModelId,
          agentName: cliAgent ?? plan?.agentEnrollment?.agentName,
          subscriptionTier: cliSub ?? plan?.agentEnrollment?.subscriptionTier,
          agentVersion: cliVersion ?? plan?.agentEnrollment?.agentVersion,
          reasoningEffort: cliEffort ?? plan?.agentEnrollment?.reasoningEffort
        });
        const rawResponses = JSON.parse(readFileSync4(resolve4(inputPath), "utf8"));
        const ingested = ingestSubagentResponses({
          rawInput: rawResponses,
          plan,
          claimedModel: agentEnrollment.baseModelId,
          sourceMode: "subagent_self_audit",
          harness: agentEnrollment.agentName,
          agentEnrollment,
          requireAgentEnrollment: true
        });
        const builtInLib = await loadReferenceLibrary();
        const thresholds = await loadThresholds();
        const bareMatch = resolveReferenceModel(
          {
            ...builtInLib,
            models: builtInLib.models.filter((m) => !isAgentEnrolledModel(m))
          },
          agentEnrollment.baseModelId
        );
        const canonicalBaseId = bareMatch?.id ?? agentEnrollment.baseModelId;
        const normalizedEnrollment = validateAgentEnrollmentMeta({
          ...agentEnrollment,
          baseModelId: canonicalBaseId
        });
        const stampedSamples = ingested.samples.map((s) => ({
          ...s,
          claimed_model: canonicalBaseId,
          agent_enrollment: normalizedEnrollment
        }));
        const baselineId = getStringFlag(args, "id")?.trim() || plan?.baselineId || buildAgentBaselineId(
          normalizedEnrollment.baseModelId,
          normalizedEnrollment.agentName,
          normalizedEnrollment.subscriptionTier,
          normalizedEnrollment.reasoningEffort
        );
        const agentDisplayTag = normalizedEnrollment.agentVersion ? `${normalizedEnrollment.agentName} v${normalizedEnrollment.agentVersion}` : normalizedEnrollment.agentName;
        const defaultDisplayName = `${bareMatch?.displayName ?? canonicalBaseId} [${agentDisplayTag} / ${normalizedEnrollment.subscriptionTier}]`;
        const refModel = samplesToReferenceModel(stampedSamples, {
          id: baselineId,
          displayName: getStringFlag(args, "display-name") ?? defaultDisplayName,
          vendor: getStringFlag(args, "vendor") ?? bareMatch?.vendor,
          family: getStringFlag(args, "family") ?? bareMatch?.family,
          sublineage: bareMatch?.sublineage ?? canonicalBaseId,
          aliases: [],
          isCustom: true,
          agentEnrollment: normalizedEnrollment
        });
        const allBaselineCells = [
          ...Object.values(refModel.cells ?? {}),
          ...Object.values(refModel.implicitCells ?? {})
        ];
        const validCells = allBaselineCells.filter((c) => c.rgb.length > 0).length;
        const qualifiedCells = allBaselineCells.filter((c) => c.rgb.length >= 2).length;
        const totalValidSamples = allBaselineCells.reduce((sum, c) => sum + c.rgb.length, 0);
        if (validCells < 4 || qualifiedCells < 3 || totalValidSamples < 8) {
          throw new Error(
            `Subagent enrollment aborted: collected only ${validCells} valid prompt group(s), ${qualifiedCells} with >= 2 repeats, and ${totalValidSamples} valid color(s) (need at least 4 groups, 3 groups with >= 2 repeats, and 8 valid colors).`
          );
        }
        const queryCells = groupSamplesByCell(stampedSamples, 1);
        const randomKeys = Object.keys(queryCells).filter(
          (k) => (k.startsWith("hex_random|") || k.startsWith("rgb_random|")) && queryCells[k].n_valid >= 2
        );
        const zeroEntropyRandom = randomKeys.filter(
          (k) => shannonEntropyBits(queryCells[k].hex_counts) < 1e-6
        );
        const zeroEntropyWarning = randomKeys.length >= 4 && zeroEntropyRandom.length === randomKeys.length ? `All ${randomKeys.length} random-color cells had zero entropy (identical hexes across repeats), suggesting possible subagent context reuse or cached replies.` : null;
        const summarizeCells = (cellMap) => {
          const out = {};
          for (const [k, v] of Object.entries(cellMap)) {
            const s = summarizeReferenceCell(v);
            if (s.n_valid > 0) out[k] = s;
          }
          return out;
        };
        let sanityCheck = {
          bareApiModelId: bareMatch?.id ?? null,
          bareApiMatchScore: null,
          bareApiHybridReg: null,
          bareApiManifold: null,
          closestBareApiModelId: null,
          closestBareApiMatchScore: null,
          zeroEntropyWarning,
          mislabeledWarning: null
        };
        if (bareMatch) {
          const tauEnergy = thresholds.cutoffs.B3v3.energy_reg.tau_mid;
          const bareCombined = summarizeCells({
            ...bareMatch.cells ?? {},
            ...bareMatch.implicitCells ?? {}
          });
          const bareAgg = computeAggregateDistance(bareCombined, queryCells, {
            includeReasoningSideChannel: false
          });
          if (bareAgg && bareAgg.sharedCells.length >= 4) {
            sanityCheck.bareApiMatchScore = distanceToMatchScore(
              bareAgg.metrics.energy_reg,
              tauEnergy
            );
            sanityCheck.bareApiHybridReg = Number(bareAgg.metrics.hybrid_reg.toFixed(4));
            sanityCheck.bareApiManifold = Number(bareAgg.metrics.robust_manifold.toFixed(4));
            let bestBare = null;
            for (const m of builtInLib.models) {
              if (isAgentEnrolledModel(m)) continue;
              const mSum = summarizeCells({ ...m.cells ?? {}, ...m.implicitCells ?? {} });
              const agg = computeAggregateDistance(mSum, queryCells, {
                includeReasoningSideChannel: false
              });
              if (!agg || agg.sharedCells.length < 4) continue;
              if (!bestBare || agg.metrics.hybrid_reg < bestBare.hybridReg) {
                bestBare = {
                  id: m.id,
                  family: m.family,
                  hybridReg: agg.metrics.hybrid_reg,
                  energyReg: agg.metrics.energy_reg
                };
              }
            }
            if (bestBare) {
              sanityCheck.closestBareApiModelId = bestBare.id;
              sanityCheck.closestBareApiMatchScore = distanceToMatchScore(
                bestBare.energyReg,
                tauEnergy
              );
              if (bareAgg.metrics.robust_manifold > 0.32 && bestBare.family !== bareMatch.family && bareAgg.metrics.hybrid_reg - bestBare.hybridReg >= 0.15) {
                sanityCheck.mislabeledWarning = `Enrolled samples diverge strongly from bare-API "${bareMatch.id}" (hybrid_reg=${bareAgg.metrics.hybrid_reg.toFixed(3)}, manifold=${bareAgg.metrics.robust_manifold.toFixed(3)}) and align much closer to "${bestBare.id}" (family ${bestBare.family}, hybrid_reg=${bestBare.hybridReg.toFixed(3)}). Double-check that the subagent model slot truly matched "${bareMatch.id}", or re-run with --force to override.`;
              }
            }
          }
        }
        const force = getBoolFlag(args, "force");
        if (sanityCheck.mislabeledWarning && !force) {
          throw new Error(`Sanity check blocked enrollment: ${sanityCheck.mislabeledWarning}`);
        }
        const saved = saveCustomBaseline(refModel, {
          baselinesFile,
          merge: getBoolFlag(args, "merge")
        });
        const exportEntryPath = getStringFlag(args, "export-entry");
        let exportEntryAbs;
        if (exportEntryPath) {
          const { isCustom: _drop, ...officialReady } = saved.savedModel;
          exportEntryAbs = writeTextFile(exportEntryPath, JSON.stringify(officialReady, null, 2));
        }
        const summaryPayload = {
          ok: true,
          command: "baseline subagent-enroll",
          id: saved.savedModel.id,
          displayName: saved.savedModel.displayName,
          agentEnrollment: saved.savedModel.agentEnrollment,
          validCount: stampedSamples.filter((s) => s.parsed.status === "valid").length,
          totalSamples: stampedSamples.length,
          cellCount: Object.keys(saved.savedModel.cells).length,
          implicitCellCount: Object.keys(saved.savedModel.implicitCells ?? {}).length,
          sanityCheck,
          filePath: saved.filePath,
          totalCustom: saved.totalCustom,
          ...exportEntryAbs ? { exportEntryPath: exportEntryAbs } : {}
        };
        const fullArchive = {
          ...summaryPayload,
          savedModel: saved.savedModel,
          samples: stampedSamples
        };
        writeJsonOutput(summaryPayload, [], outPath, fullArchive);
        return 0;
      }
      if (sub === "merge-library") {
        const target = getStringFlag(args, "target");
        if (!target) {
          throw new Error(
            "baseline merge-library requires --target <path/to/public/data/reference-library.json>"
          );
        }
        const rawIds = getStringFlag(args, "id");
        const ids = rawIds ? rawIds.split(",").map((s) => s.trim()).filter(Boolean) : void 0;
        const res = mergeBaselinesIntoOfficialLibrary({
          targetLibraryPath: target,
          baselinesFile,
          ids,
          syncSkillGzPath: getStringFlag(args, "sync-skill-gz"),
          dryRun: getBoolFlag(args, "dry-run")
        });
        writeJsonOutput({ ok: true, command: "baseline merge-library", ...res }, [], outPath);
        return 0;
      }
      if (sub === "enroll") {
        const baseUrl = getStringFlag(args, "base-url");
        const model = getStringFlag(args, "model");
        const id = getStringFlag(args, "id");
        if (!baseUrl || !model || !id) {
          throw new Error("baseline enroll requires --base-url <url>, --model <id>, and --id <customId>");
        }
        const apiKey = resolveApiKey(args);
        const extraHeaders = parseHeaderFlags(args.multiFlags.header);
        const secrets = collectCliSecrets([apiKey], [extraHeaders]);
        activeSecrets = secrets;
        const protocol = getStringFlag(args, "protocol") ?? "auto";
        const preset = parsePreset(getStringFlag(args, "preset"), "standard");
        const foldSystem = getBoolFlag(args, "fold-system");
        const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
        const timeoutMs = Math.max(1e3, Math.floor(getNumberFlag(args, 45e3, "timeout-ms")));
        const promptsBattery = await loadPrompts();
        logProgress(quiet, `Enrolling custom baseline "${id}" from ${model} (${preset})...`);
        const collectRes = await collectProbes({
          target: {
            baseUrl,
            apiKey,
            model,
            protocol,
            extraHeaders,
            ...foldSystem ? { foldSystemIntoUser: true } : {}
          },
          preset,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal
        });
        const refModel = samplesToReferenceModel(collectRes.samples, {
          id,
          displayName: getStringFlag(args, "display-name") ?? id,
          vendor: getStringFlag(args, "vendor") ?? "custom",
          family: getStringFlag(args, "family") ?? "custom",
          aliases: [model],
          isCustom: true
        });
        const allBaselineCells = [
          ...Object.values(refModel.cells ?? {}),
          ...Object.values(refModel.implicitCells ?? {})
        ];
        const validCells = allBaselineCells.filter((c) => c.rgb.length > 0).length;
        const qualifiedCells = allBaselineCells.filter((c) => c.rgb.length >= 2).length;
        const totalValidSamples = allBaselineCells.reduce((sum, c) => sum + c.rgb.length, 0);
        if (validCells < 4 || qualifiedCells < 3 || totalValidSamples < 8) {
          throw new Error(
            `Enrollment aborted: collected only ${validCells} valid prompt group(s), ${qualifiedCells} with >= 2 repeats, and ${totalValidSamples} valid color(s) (need at least 4 groups, 3 groups with >= 2 repeats, and 8 valid colors).`
          );
        }
        const saved = saveCustomBaseline(refModel, {
          baselinesFile,
          merge: getBoolFlag(args, "merge")
        });
        writeJsonOutput(
          {
            ok: true,
            command: "baseline enroll",
            id: saved.savedModel.id,
            protocolUsed: collectRes.protocolUsed,
            validCount: collectRes.validCount,
            totalCalls: collectRes.totalCalls,
            cellCount: Object.keys(saved.savedModel.cells).length,
            implicitCellCount: Object.keys(saved.savedModel.implicitCells ?? {}).length,
            filePath: saved.filePath,
            totalCustom: saved.totalCustom
          },
          secrets,
          outPath
        );
        return 0;
      }
      throw new Error(
        `Unknown baseline subcommand "${sub}". Expected enroll, subagent-plan, subagent-enroll, merge-library, list, or delete.`
      );
    }
    throw new Error(`Unknown command "${args.command}". Run with --help for usage.`);
  } catch (err) {
    if (interrupted || err instanceof Error && err.name === "AbortError") {
      process.stderr.write("[modelprism] Interrupted by signal.\n");
      return 130;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const msg = safeRedactText(rawMsg, activeSecrets);
    process.stderr.write(`[modelprism] Error: ${msg}
`);
    process.stdout.write(JSON.stringify({ ok: false, error: msg }) + "\n");
    return 1;
  } finally {
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
  }
}
runCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
