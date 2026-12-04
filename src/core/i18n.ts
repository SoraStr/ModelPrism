import type {
  ApiProtocol,
  AttributionGateResult,
  AttributionMode,
  CompareVerdictLevel,
  Locale,
  NormalizedProtocol,
  VerdictLevel,
} from "./types.js";

export interface I18nDictionary {
  locale: Locale;
  verdictLabels: Record<VerdictLevel, string>;
  sameModelVariantLabel: string;
  compareLabels: Record<CompareVerdictLevel, string>;
  verdictHeadlines: {
    match: (claimed: string, score: number) => string;
    matchWithSurfaceDrift: (claimed: string, score: number) => string;
    suspicious: (claimed: string, top: string) => string;
    suspiciousLowNeighbors: (claimed: string) => string;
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
    unknownModelLowNeighbors: (claimed: string) => string;
    unknownStealthMissing: (claimed: string) => string;
    insufficientData: () => string;
  };
  verdictSummaries: {
    match: (claimed: string, energy: number, tau: number, pVal: number | null) => string;
    matchWithSurfaceDrift: (claimed: string, energy: number, tau: number, hexJsd: number) => string;
    suspicious: (claimed: string, energy: number, tau: number, top: string, recommendStage2: boolean) => string;
    suspiciousLowNeighbors: (claimed: string, energy: number, tau: number, recommendStage2: boolean, gate?: AttributionGateResult) => string;
    suspiciousTightUnlisted: (claimed: string, energy: number, tau: number, cutoff: number, excessDispersion: number, recommendStage2: boolean) => string;
    sameModelVariant: (claimed: string, top: string, claimedDist: number, tau: number, topEnergy: number, recommendStage2: boolean, unlistedClaimed?: boolean) => string;
    mismatchSwap: (claimed: string, top: string, topScore: number, claimedEnergy: number, topEnergy: number) => string;
    mismatchDowngrade: (claimed: string, top: string, family: string, claimedEnergy: number, topEnergy: number) => string;
    mismatchNearNeighborClue: (claimed: string, claimedEnergy: number, tau: number, top: string, topScore: number, gap12: number, cutoff: number, sameFamily: boolean, recommendStage2: boolean) => string;
    mismatchTightUnlisted: (claimed: string, claimedEnergy: number, tau: number, cutoff: number, excessDispersion: number, recommendStage2: boolean) => string;
    mismatchTentative: (claimed: string, claimedEnergy: number, tau: number, top: string) => string;
    mismatchNoMatch: (claimed: string, claimedEnergy: number, tau: number) => string;
    mismatchLowNeighbors: (claimed: string, claimedEnergy: number, tau: number, recommendStage2: boolean, gate?: AttributionGateResult) => string;
    stealthSmallBaselineHint: (claimed: string, refMedianN: number) => string;
    standardSmallBaselineHint: (claimed: string, refMedianN: number) => string;
    suspiciousSmallBaselineTop1: (
      claimed: string,
      energy: number,
      tau: number,
      hexJsd: number,
      refMedianN: number,
      recommendStage2: boolean
    ) => string;
    unknownModel: (claimed: string, top: string | null, topScore: number | null) => string;
    unknownModelLowNeighbors: (claimed: string, gate?: AttributionGateResult) => string;
    unknownStealthMissing: (claimed: string, top: string | null, topScore: number | null, lowNeighbors?: boolean, gate?: AttributionGateResult) => string;
    insufficientData: (validCells: number) => string;
  };
  compareHeadlines: {
    same_model: (score: number) => string;
    drifted: (score: number) => string;
    different_model: (score: number) => string;
    insufficient_data: () => string;
  };
  compareSummaries: {
    same_model: (energy: number, tau: number, pVal: number | null) => string;
    drifted: (energy: number, tau: number, hexJsd: number, pVal: number | null) => string;
    different_model: (energy: number, tau: number, pVal: number | null) => string;
    insufficient_data: (shared: number) => string;
  };
  anomalies: {
    unrequested_reasoning_traces: { title: string; detail: (count: number, pct: string) => string };
    hidden_token_overhead: { title: string; detail: (count: number, pct: string) => string };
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
    match: (claimed, score) => `Matches ${claimed} (${score}/100)`,
    matchWithSurfaceDrift: (claimed, score) =>
      `Matches ${claimed} — output format differs slightly (${score}/100)`,
    suspicious: (claimed) => `Borderline match for ${claimed}`,
    suspiciousLowNeighbors: (claimed) =>
      `Borderline match for ${claimed} — No close model in library / gateway uses mixed routing`,
    sameModelVariant: (_claimed, top) => `Same model (suspected variant): closer to ${top}`,
    mismatchSwap: (_claimed, top) => `Likely swapped to ${top}`,
    mismatchDowngrade: (_claimed, top) => `Likely substituted with same-family ${top}`,
    mismatchNearNeighborClue: (claimed, top) =>
      `Does not match ${claimed} — Core palette close to ${top} (below hard gate)`,
    mismatchTightUnlisted: (claimed) =>
      `Does not match ${claimed} — No matching baseline in library (single-model distribution)`,
    mismatchTentative: (claimed) => `Does not match ${claimed}`,
    mismatchUnknown: (claimed) => `Does not match ${claimed}`,
    mismatchLowNeighbors: (claimed) =>
      `Does not match ${claimed} — No close model in library / gateway uses mixed routing`,
    suspiciousTightUnlisted: (claimed) =>
      `Borderline match for ${claimed} — No close baseline in library (single-model distribution)`,
    unknownModel: (claimed) => `Unlisted model: ${claimed}`,
    unknownModelLowNeighbors: (claimed) =>
      claimed
        ? `Unlisted model: ${claimed} — No close model in library / gateway uses mixed routing`
        : "No close model in library / gateway uses mixed routing",
    unknownStealthMissing: (claimed) => `No Stealth baseline for ${claimed}`,
    insufficientData: () => "Insufficient valid responses to verify",
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) =>
      `Color distribution aligns with ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}).`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) =>
      `Core colors match ${claimed} (${energy.toFixed(4)} <= ${tau.toFixed(4)}), with minor gateway formatting drift (Hex JSD ${hexJsd.toFixed(3)}).`,
    suspicious: (claimed, energy, tau, top, recS2) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}); closest match is ${top}.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2) =>
      `Distance to ${claimed} (${energy.toFixed(4)}) sits near threshold τ (${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while answers stayed consistent (Δ=${disp.toFixed(3)}).${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted) =>
      unlisted
        ? `No separate reference for ${claimed}; results align with its same-family variant ${top} (${claimedDist.toFixed(4)} vs τ ${tau.toFixed(4)}).${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`
        : `Closer to ${top} (${topEnergy.toFixed(4)}) than ${claimed} (${claimedDist.toFixed(4)} vs τ ${tau.toFixed(4)}); both share the same base model variant.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)}) and closely matches ${top} (${topEnergy.toFixed(4)}, ${topScore}/100).`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)}) and closely matches same-family (${family}) ${top} (${topEnergy.toFixed(4)}).`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). Replies are consistent and closest to ${sameFamily ? "same-family " : ""}${top} (${topScore}/100, +${gap12} ahead of #2), but stayed below the ${cutoff} confirmation bar.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). All Top-10 matches scored below ${cutoff} while replies stayed consistent (Δ=${disp.toFixed(3)}), pointing to an unlisted model or system-prompt shift.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    mismatchTentative: (claimed, claimedEnergy, tau) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}). Too few samples to identify the exact model yet — run a re-check (+30 calls).`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}), with no close match in the library.`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate) =>
      `Diverges from ${claimed} (${claimedEnergy.toFixed(4)} > τ ${tau.toFixed(4)}), and ${formatLowNeighborReason("en-US", gate)}.${recS2 ? " Run a re-check (+30 calls) to confirm." : ""}`,
    stealthSmallBaselineHint: (claimed, refMedianN) =>
      ` Note: ${claimed} has a small Stealth reference (~${Math.round(refMedianN)} samples/prompt); run Standard or Deep mode to confirm.`,
    standardSmallBaselineHint: (claimed, refMedianN) =>
      ` Note: ${claimed} has a small reference (~${Math.round(refMedianN)} samples/prompt), which can make the distance reading noisier.`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2) =>
      `${claimed} still ranks #1 across the library with matching colors (Hex JSD ${hexJsd.toFixed(3)}), though distance (${energy.toFixed(4)}) slightly exceeds τ (${tau.toFixed(4)}). Because its reference is small (~${Math.round(refMedianN)} samples/prompt), this is marked borderline instead of mismatch.${recS2 ? " Run a re-check to confirm." : ""}`,
    unknownModel: (claimed, top, topScore) =>
      top
        ? `No reference on file for "${claimed}". Closest match: ${top} (${topScore}/100).`
        : `No reference on file for "${claimed}". You can save this run as your own reference.`,
    unknownModelLowNeighbors: (claimed, gate) =>
      `No reference on file for "${claimed}", and ${formatLowNeighborReason("en-US", gate)}.`,
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) => {
      const reason = formatLowNeighborReason("en-US", gate);
      const capReason = reason.charAt(0).toUpperCase() + reason.slice(1);
      return `"${claimed}" has no Stealth reference yet. Switch to Quick, Standard, or Deep mode instead.${lowNeighbors ? ` ${capReason}.` : top ? ` Closest Stealth model: ${top} (${topScore}/100).` : ""}`;
    },
    insufficientData: (validCells) =>
      `Only ${validCells} valid prompt group(s) collected; at least 2 are required.`,
  },
  compareHeadlines: {
    same_model: (score) => `Consistent behavior — likely the same model (${score}/100)`,
    drifted: (score) => `Moderate drift detected between endpoints (${score}/100)`,
    different_model: (score) => `Different underlying model behavior (${score}/100)`,
    insufficient_data: () => "Insufficient shared valid cells to compare",
  },
  compareSummaries: {
    same_model: (energy, tau, pVal) =>
      `Both snapshots share compatible color geometry (energy ${energy.toFixed(4)} <= ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}).`,
    drifted: (energy, tau, hexJsd, pVal) =>
      `Color geometry stays near the threshold (energy ${energy.toFixed(4)} vs ${tau.toFixed(4)}), with discrete drift (Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `, p=${pVal.toFixed(3)}` : ""}), consistent with cross-gateway routing, sampling parameters, or minor checkpoint shifts.`,
    different_model: (energy, tau, pVal) =>
      `Color distributions differ (energy ${energy.toFixed(4)} > ${tau.toFixed(4)}${pVal != null ? `, permutation p=${pVal.toFixed(3)}` : ""}), indicating different model weights or checkpoint changes.`,
    insufficient_data: (shared) =>
      `Only ${shared} overlapping valid cell(s) found between the two snapshots.`,
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "Thinking mode active",
      detail: (count, pct) => `${count} response(s) (${pct}) included thinking traces.`,
    },
    hidden_token_overhead: {
      title: "Extra output tokens detected",
      detail: (count, pct) => `${count} response(s) (${pct}) billed over 35 output tokens for a short color reply.`,
    },
    injected_system_prompt: {
      title: "Hidden system prompt added",
      detail: (count, pct, medTokens, medCached) =>
        `${count} call(s) (${pct}) billed ~${medTokens} input tokens${medCached != null ? ` (~${medCached} cached)` : ""} vs. ~60–150 expected. This relay likely prepends its own system prompt, which can shift Standard tests — try Stealth mode to confirm.`,
    },
    input_token_variance: {
      title: "System prompt varies across calls",
      detail: (cellCount, totalCells, examples) =>
        `Identical questions billed different input token counts in ${cellCount}/${totalCells} groups (${examples.join("; ")}), pointing to a changing system prompt or mixed relay wrappers.`,
    },
    mixed_upstream_telemetry: {
      title: "Mixed channels suspected",
      detail: (reasons) =>
        `Responses in this single run showed traits of multiple upstream channels (${reasons.join("; ")}).`,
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
      detail: (claimed, reported) => `Requested "${claimed}", but the API returned: ${reported.join(", ")}.`,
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
    match: (claimed, score) => `与 ${claimed} 一致（${score}/100）`,
    matchWithSurfaceDrift: (claimed, score) =>
      `与 ${claimed} 一致，仅输出格式略有差异（${score}/100）`,
    suspicious: (claimed) => `与 ${claimed} 差异临界`,
    suspiciousLowNeighbors: (claimed) =>
      `与 ${claimed} 差异临界，指纹库无相近模型/该网关采用混合路由`,
    sameModelVariant: (_claimed, top) => `同模型（疑似变体）：更接近 ${top}`,
    mismatchSwap: (_claimed, top) => `疑似替换为 ${top}`,
    mismatchDowngrade: (_claimed, top) => `疑似替换为同家族模型 ${top}`,
    mismatchNearNeighborClue: (claimed, top) =>
      `与 ${claimed} 不符，核心色板接近 ${top}（未达硬归因门槛）`,
    mismatchTightUnlisted: (claimed) =>
      `与 ${claimed} 不符，指纹库无匹配基线（单模型收敛分布）`,
    mismatchTentative: (claimed) => `与 ${claimed} 不符`,
    mismatchUnknown: (claimed) => `与 ${claimed} 不符`,
    mismatchLowNeighbors: (claimed) =>
      `与 ${claimed} 不符，指纹库无相近模型/该网关采用混合路由`,
    suspiciousTightUnlisted: (claimed) =>
      `与 ${claimed} 差异临界，指纹库无匹配基线（单模型收敛分布）`,
    unknownModel: (claimed) => `未收录模型：${claimed}`,
    unknownModelLowNeighbors: (claimed) =>
      claimed
        ? `未收录模型：${claimed}，指纹库无相近模型/该网关采用混合路由`
        : "指纹库无相近模型/该网关采用混合路由",
    unknownStealthMissing: (claimed) => `${claimed} 缺少隐蔽探针基线`,
    insufficientData: () => "有效颜色样本不足，无法完成校验",
  },
  verdictSummaries: {
    match: (claimed, energy, tau, pVal) =>
      `色彩分布与 ${claimed} 参考样本吻合（能量距离 ${energy.toFixed(4)} <= 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}）。`,
    matchWithSurfaceDrift: (claimed, energy, tau, hexJsd) =>
      `核心色彩与 ${claimed} 一致（能量距离 ${energy.toFixed(4)} <= ${tau.toFixed(4)}），仅输出格式略有差异（Hex JSD ${hexJsd.toFixed(3)}）。`,
    suspicious: (claimed, energy, tau, top, recS2) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}），目前最接近 ${top}。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    suspiciousLowNeighbors: (claimed, energy, tau, recS2, gate) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}），且${formatLowNeighborReason("zh-CN", gate)}。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    suspiciousTightUnlisted: (claimed, energy, tau, cutoff, disp, recS2) =>
      `与 ${claimed} 的能量距离（${energy.toFixed(4)}）接近阈值 τ（${tau.toFixed(4)}）。模型库前 10 名均低于 ${cutoff} 分，但回答稳定收敛（Δ=${disp.toFixed(3)}）。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    sameModelVariant: (claimed, top, claimedDist, tau, topEnergy, recS2, unlisted) =>
      unlisted
        ? `模型库暂无 ${claimed} 的单独样本，实测结果与同系列变体 ${top} 高度接近（能量距离 ${claimedDist.toFixed(4)} vs 阈值 ${tau.toFixed(4)}）。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`
        : `实测更接近 ${top}（能量距离 ${topEnergy.toFixed(4)}），与 ${claimed}（${claimedDist.toFixed(4)} vs 阈值 ${tau.toFixed(4)}）属于同一底座的不同变体。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    mismatchSwap: (claimed, top, topScore, claimedEnergy, topEnergy) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)}），更接近 ${top}（${topEnergy.toFixed(4)}，匹配度 ${topScore}/100）。`,
    mismatchDowngrade: (claimed, top, family, claimedEnergy, topEnergy) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)}），更接近同系列（${family}）的 ${top}（${topEnergy.toFixed(4)}）。`,
    mismatchNearNeighborClue: (claimed, claimedEnergy, tau, top, topScore, gap12, cutoff, sameFamily, recS2) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。回答稳定，最接近${sameFamily ? "同系列 " : ""}${top}（${topScore}/100，领先第 2 名 ${gap12} 分），但未达 ${cutoff} 分确认线。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    mismatchTightUnlisted: (claimed, claimedEnergy, tau, cutoff, disp, recS2) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。模型库前 10 名均低于 ${cutoff} 分，但回答稳定收敛（Δ=${disp.toFixed(3)}），可能是未收录模型或系统提示词改写导致。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    mismatchTentative: (claimed, claimedEnergy, tau) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}）。当前题数较少，建议加测复核（+30 题）进一步确认。`,
    mismatchNoMatch: (claimed, claimedEnergy, tau) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}），模型库中暂无接近的参考样本。`,
    mismatchLowNeighbors: (claimed, claimedEnergy, tau, recS2, gate) =>
      `明显偏离 ${claimed}（能量距离 ${claimedEnergy.toFixed(4)} > 阈值 ${tau.toFixed(4)}），且${formatLowNeighborReason("zh-CN", gate)}。${recS2 ? "建议加测复核（+30 题）确认。" : ""}`,
    stealthSmallBaselineHint: (claimed, refMedianN) =>
      ` 注：${claimed} 的伪装参考样本较少（每题约 ${Math.round(refMedianN)} 次），建议补跑标准或深度模式确认。`,
    standardSmallBaselineHint: (claimed, refMedianN) =>
      ` 注：${claimed} 的参考样本偏少（每题约 ${Math.round(refMedianN)} 次），结果波动可能偏大。`,
    suspiciousSmallBaselineTop1: (claimed, energy, tau, hexJsd, refMedianN, recS2) =>
      `${claimed} 在全库仍排第 1 且颜色高度吻合（Hex JSD ${hexJsd.toFixed(3)}），仅能量距离（${energy.toFixed(4)}）略超阈值 τ（${tau.toFixed(4)}）。因该模型参考样本偏少（每题约 ${Math.round(refMedianN)} 次），暂按临界处理而非直接判不符。${recS2 ? "建议加测复核确认。" : ""}`,
    unknownModel: (claimed, top, topScore) =>
      top
        ? `模型库暂无 "${claimed}" 的参考样本，最接近 ${top}（${topScore}/100）。`
        : `模型库暂无 "${claimed}" 的参考样本，可保存为我的样本。`,
    unknownModelLowNeighbors: (claimed, gate) =>
      `模型库暂无 "${claimed}" 的参考样本，且${formatLowNeighborReason("zh-CN", gate)}。`,
    unknownStealthMissing: (claimed, top, topScore, lowNeighbors, gate) =>
      `"${claimed}" 暂无伪装模式参考样本，请改用快速、标准或深度模式检测。${lowNeighbors ? `${formatLowNeighborReason("zh-CN", gate)}。` : top ? `最接近的伪装模型：${top}（${topScore}/100）。` : ""}`,
    insufficientData: (validCells) =>
      `仅收集到 ${validCells} 组有效回答，至少需要 2 组才能比对。`,
  },
  compareHeadlines: {
    same_model: (score) => `两个接口行为一致，为同一模型（${score}/100）`,
    drifted: (score) => `检测到中等程度的行为漂移（${score}/100）`,
    different_model: (score) => `底层模型行为差异明显（${score}/100）`,
    insufficient_data: () => "重合的有效探针单元不足，无法对比",
  },
  compareSummaries: {
    same_model: (energy, tau, pVal) =>
      `两端色彩分布一致（能量距离 ${energy.toFixed(4)} <= 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}）。`,
    drifted: (energy, tau, hexJsd, pVal) =>
      `两端能量距离接近阈值 τ（${energy.toFixed(4)} vs ${tau.toFixed(4)}），离散颜色有轻微偏移（Hex JSD ${hexJsd.toFixed(3)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），常见于不同中转线路或参数差异。`,
    different_model: (energy, tau, pVal) =>
      `两端色彩分布差异明显（能量距离 ${energy.toFixed(4)} > 阈值 ${tau.toFixed(4)}${pVal != null ? `，p=${pVal.toFixed(3)}` : ""}），底层不是同一个模型或版本不同。`,
    insufficient_data: (shared) =>
      `两端仅重合 ${shared} 组有效回答，暂时无法对比。`,
  },
  anomalies: {
    unrequested_reasoning_traces: {
      title: "已开启思考模式",
      detail: (count, pct) => `共 ${count} 条回答（${pct}）包含思考过程。`,
    },
    hidden_token_overhead: {
      title: "输出 Token 偏高",
      detail: (count, pct) => `共 ${count} 条简短色彩回答（${pct}）消耗了超过 35 个输出 Token。`,
    },
    injected_system_prompt: {
      title: "接口悄悄加了系统提示词",
      detail: (count, pct, medTokens, medCached) =>
        `共 ${count} 次请求（${pct}）消耗约 ${medTokens} 个输入 Token${medCached != null ? `（缓存约 ${medCached}）` : ""}，明显高于正常测试题（约 60–150）。接口可能前置加了固定系统提示词，会影响常规测试结果，建议用伪装模式确认。`,
    },
    input_token_variance: {
      title: "每次加的系统提示词不一致",
      detail: (cellCount, totalCells, examples) =>
        `有 ${cellCount}/${totalCells} 组完全相同的题目，账单显示的输入 Token 却上下波动（如 ${examples.join("；")}），说明接口可能在动态改写系统提示词或混接了多个渠道。`,
    },
    mixed_upstream_telemetry: {
      title: "疑似混用多个渠道",
      detail: (reasons) =>
        `同一次检测中出现了多种不同上游渠道的响应特征（${reasons.join("；")}），疑似混池或随机切换线路。`,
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
      detail: (claimed, reported) => `请求的是 "${claimed}"，但接口返回的模型名为：${reported.join(", ")}。`,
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
export const LOW_NEIGHBOR_SCORE_CUTOFF = 82;

export const ABG_CORE_MODE_CUTOFFS: Record<AttributionMode, number> = {
  quick: 74,
  stealth: 78,
  standard: 81,
  deep: 84,
};
export const ABG_CORE_SMALL_N_MAX_REF_REPS = 3;
export const ABG_CORE_SMALL_N_MIN_SCORE = 72;
export const ABG_CORE_SMALL_N_MIN_SCORE_U = 80;
export const ABG_CORE_SMALL_N_MIN_GAP12 = 4;
export const ABG_CORE_MAX_EXCESS_DISPERSION = 0.08;

export const LOW_NEIGHBOR_COPY_ZH = "指纹库无相近模型/该网关采用混合路由";
export const LOW_NEIGHBOR_COPY_EN = "No close model in library / gateway uses mixed routing";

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
