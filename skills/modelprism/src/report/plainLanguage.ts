import {
  formatModelDisplayLabel,
  type CompareReport,
  type CompositeScoreBreakdown,
  type Locale,
  type NormalizedProtocol,
  type ThinkingSignatureCheckResult,
  type CrossSignatureCheckResult,
  type VerificationReport,
} from "../core/index.js";

export function explainVerdictPlain(report: VerificationReport, locale: Locale = "zh-CN"): string {
  const isZh = locale === "zh-CN";
  if (report.insufficientReference) {
    return isZh
      ? `**无法核验（参考样本不足）**：${report.summary}`
      : `**Unable to verify (insufficient reference baseline)**: ${report.summary}`;
  }
  if (report.insufficientData) {
    const planned = report.queryStats.plannedCalls ?? report.queryStats.totalResponses;
    const valid = report.queryStats.validResponses;
    return isZh
      ? `**无法判断（样本不足）**：计划调用 ${planned} 次，仅拿到 ${valid} 条有效颜色回答，达标格点太少，不能据此给模型定性真假。`
      : `**Inconclusive (insufficient data)**: Only ${valid} of ${planned} planned calls produced valid color responses; cannot verify authenticity.`;
  }

  if (report.verdict === "match") {
    const support = report.scoreBreakdown?.standardScore;
    const hasMixedTelemetry = report.anomalies.some((a) => a.code === "mixed_upstream_telemetry");
    const routingNote = hasMixedTelemetry
      ? isZh
        ? " 本次请求的处理方式可能有变化，仅凭这一点无法判断是否换了模型；若回答质量也时好时坏，可以换个时间再测。"
        : " Request handling may have varied across calls; this alone does not establish a model swap, and you can test again later if output quality also fluctuates."
      : "";
    if (support?.reason === "coverage") {
      return (isZh
        ? `**可比题组有限（${report.matchScore}/100）**。双方仅有 ${support.pairedCells}/20 个题组各含至少两份有效回答，区分具体型号还需要更多样本。`
        : `**Limited coverage (${report.matchScore}/100)**. Only ${support.pairedCells}/20 groups have two or more valid answers on both sides. More samples are needed to distinguish versions.`) + routingNote;
    }
    if (support) {
      return (isZh
        ? `**与参考样本相符（${report.matchScore}/100）**。分数反映回答与参考样本的匹配程度。相近型号也可能拿到高分。`
        : `**Matches the reference (${report.matchScore}/100)**. This measures agreement with sample responses. Similar models may also score highly.`) + routingNote;
    }
    if (report.stageUsed === "stage1" && report.attributionGate?.mode === "quick") {
      return (isZh
        ? `**初筛一致（${report.matchScore}/100）**。相近型号也可能获得高分，区分具体版本建议用标准档复核。`
        : `**Screening match (${report.matchScore}/100)**. Similar models can also score highly. Use Standard for version checks.`) + routingNote;
    }
    return (isZh
      ? `**与参考样本相符（${report.matchScore}/100）**。分数反映回答与参考样本的匹配程度，不能换算成真品概率；相近型号也可能拿到高分。`
      : `**Matches the reference (${report.matchScore}/100)**. This measures color-distribution similarity rather than authenticity probability; similar models may also score highly.`) + routingNote;
  }

  const isSelfAudit = report.scoreBreakdown?.scoringMode === "subagent_self_audit";

  if (report.verdict === "suspicious") {
    if (isSelfAudit && !report.recommendStage2) {
      return isZh
        ? `**核心特征贴合，存在宿主封装偏移（得分 ${report.matchScore}/100）**：对照裸 API 基准时单尺度距离略超阈值，但抗封装多尺度指标仍吻合标称模型，不构成换芯证据；可录入同 Agent 封装基准或跑同宿主 A/B 对照进一步确认。`
        : `**Aligned under host wrapper shift (score ${report.matchScore}/100)**: Single-scale distance vs bare-API baseline is slightly elevated by host wrapping while multi-scale metrics still align; not evidence of model swap. Enroll a same-agent baseline or run same-harness A/B comparison to confirm.`;
    }
    const rec = report.recommendedStage2;
    const recTextZh = rec
      ? rec.mode === "independent"
        ? `建议做独立 ${rec.calls} 题复核确认`
        : `建议加测复核（+${rec.calls} 题）确认`
      : "建议进一步复核确认";
    const recTextEn = rec
      ? rec.mode === "independent"
        ? `independent ${rec.calls}-call confirmation recommended`
        : `+${rec.calls}-call re-check recommended`
      : "re-check recommended";
    return isZh
      ? `**存在轻度偏离（${recTextZh}）**：分布略微超出真品常规范围（得分 ${report.matchScore}/100），可能是思考模式差异、系统提示词改写或线路波动。`
      : `**Mild drift (${recTextEn})**: Slightly outside normal range (score ${report.matchScore}/100); could be thinking-mode shift, system prompt, or routing drift.`;
  }

  if (report.verdict === "mismatch") {
    if (report.attributionConfirmed && report.topCandidates[0]) {
      const top = report.topCandidates[0];
      const topDisplay = formatModelDisplayLabel(top.modelId, top.agentEnrollment);
      return isZh
        ? `**高度疑似被替换**：明显不符合标称模型（得分 ${report.matchScore}/100），反而高置信贴近 \`${topDisplay}\`（${top.matchScore}/100）。`
        : `**Likely substituted**: Clearly diverges from claimed model (${report.matchScore}/100) and strongly matches \`${topDisplay}\` (${top.matchScore}/100).`;
    }
    if (isSelfAudit) {
      return isZh
        ? `**相对裸 API 基线存在偏离（库内暂未归因，得分 ${report.matchScore}/100）**：在宿主机长系统提示词封装下未高置信归因到其他已知模型，**不能据此定罪换芯**；建议录入同 Agent 封装基准、加测隐式套件或做同宿主 \`score-compare\` 对照。`
        : `**Diverged vs bare-API baseline (unattributed in library, score ${report.matchScore}/100)**: Under a wrapped host agent without confident attribution to another model, this does **not** prove substitution; enroll a same-agent baseline or run same-harness \`score-compare\`.`;
    }
    return isZh
      ? `**与标称模型明显不符（库内暂未归因）**：颜色分布远超真品容忍上限（得分 ${report.matchScore}/100），但未高置信命中库内其他已知型号；可能是未收录模型、多路混流、强系统提示词改写或逆向代理通道。`
      : `**Mismatch (unattributed in library)**: Strongly diverges from claimed model (${report.matchScore}/100) without a confident library match; could be an unlisted checkpoint, mixed routing, system prompt rewrite, or reverse proxy.`;
  }

  if (report.attributionGate?.passed && report.topCandidates[0]) {
    const top = report.topCandidates[0];
    const topDisplay = formatModelDisplayLabel(top.modelId, top.agentEnrollment);
    const hasClaimed = Boolean(report.claimedModelInput?.trim());
    if (!hasClaimed) {
      return isZh
        ? `**全库盲测命中（已通过高置信归因门限）**：未指定标称模型，颜色指纹最贴近 \`${topDisplay}\`（综合得分 ${report.matchScore}/100）。`
        : `**Blind attribution passed**: No claimed model specified; color fingerprint closely matches \`${topDisplay}\` (score ${report.matchScore}/100).`;
    }
    const claimedDisplay = formatModelDisplayLabel(report.claimedModelInput);
    return isZh
      ? `**未收录标称模型（已高置信归因）**：库内暂无 \`${claimedDisplay}\` 基线，颜色指纹高置信贴近 \`${topDisplay}\`（综合得分 ${report.matchScore}/100）。`
      : `**Unlisted claimed model (attributed)**: No baseline on file for \`${claimedDisplay}\`; color fingerprint closely matches \`${topDisplay}\` (score ${report.matchScore}/100).`;
  }

  return isZh
    ? `**待进一步核实**：当前缺少标称模型的参考基线，已列出库内最相近的候选模型供参考。`
    : `**Unbound / needs reference**: Claimed model is not in the reference library; closest candidates are listed for reference.`;
}

export function explainDistanceMetricPlain(
  uVal: number | null,
  tauMid: number,
  locale: Locale = "zh-CN"
): string {
  const isZh = locale === "zh-CN";
  if (uVal === null) {
    return isZh ? "重复采样不足，无法计算无偏能量距离" : "Not enough repetitions for unbiased U distance";
  }
  const ratio = tauMid > 0 ? uVal / tauMid : 0;
  if (uVal <= tauMid) {
    return isZh
      ? `颜色分布差距 ${uVal.toFixed(4)}，低于真品容忍上限（${tauMid.toFixed(4)}），属于正常随机波动范围`
      : `Color distance ${uVal.toFixed(4)} is within the genuine tolerance cutoff (${tauMid.toFixed(4)})`;
  }
  return isZh
    ? `颜色分布差距 ${uVal.toFixed(4)}，超出真品容忍上限（${tauMid.toFixed(4)}）约 ${ratio.toFixed(1)} 倍，几乎不可能是正常随机波动`
    : `Color distance ${uVal.toFixed(4)} exceeds the genuine cutoff (${tauMid.toFixed(4)}) by ${ratio.toFixed(1)}x—unlikely to be random variance`;
}

export function explainDispersionPlain(
  excessDispersion: number | null | undefined,
  locale: Locale = "zh-CN"
): string {
  const isZh = locale === "zh-CN";
  if (typeof excessDispersion !== "number") {
    return isZh ? "未计算散度" : "Dispersion unavailable";
  }
  if (excessDispersion >= 0.08) {
    return isZh
      ? `回答明显比标准单模型散乱（超散度 +${excessDispersion.toFixed(3)}），常见于多路混流、温度偏高或非标采样`
      : `Noticeably more dispersed than a single model (Δ=+${excessDispersion.toFixed(3)}), typical of mixed routing or elevated randomness`;
  }
  if (excessDispersion <= -0.05) {
    return isZh
      ? `回答高度收敛稳定（超散度 ${excessDispersion.toFixed(3)}），更像单一固定后端而非随机混流`
      : `Tightly converged (Δ=${excessDispersion.toFixed(3)}), consistent with a single fixed backend`;
  }
  return isZh
    ? `回答分散度处于正常单模型区间（超散度 ${excessDispersion >= 0 ? "+" : ""}${excessDispersion.toFixed(3)}）`
    : `Dispersion is within normal single-model range (Δ=${excessDispersion >= 0 ? "+" : ""}${excessDispersion.toFixed(3)})`;
}

export function explainComparePlain(report: CompareReport, locale: Locale = "zh-CN"): string {
  const isZh = locale === "zh-CN";
  if (report.verdict === "insufficient_data") {
    return isZh
      ? "**无法对比（共同有效格点不足）**：两端有效样本过少，无法判断是否为同一模型。"
      : "**Inconclusive compare**: Too few shared valid cells to judge equivalence.";
  }
  const modeLabel =
    report.compareMode === "cross_provider"
      ? isZh
        ? "跨供应商对照模式（S2 混合距离校准）"
        : "Cross-provider mode (S2 hybrid calibration)"
      : isZh
        ? "同网关复查模式"
        : "Same-gateway mode";
  const pNote =
    typeof report.permutationPValue === "number"
      ? isZh
        ? `，置换检验 p = ${report.permutationPValue.toFixed(3)}${report.permutationPValue >= 0.05 ? "（统计学上看不出显著差别）" : "（统计学上存在显著差异）"}`
        : `, permutation p = ${report.permutationPValue.toFixed(3)}`
      : "";

  const lowBudgetNote = report.lowBudgetScreening
    ? isZh
      ? " 本次跨供应商对照仅供初筛，请用深度模式复核（中英 20 组，每侧每组 6 次）。"
      : " Cross-provider screening only. Recheck with Deep (20 English and Chinese groups × 6 per side)."
    : "";

  if (report.verdict === "same_model") {
    return (
      (isZh
        ? `**${report.lowBudgetScreening ? "初筛行为接近" : "判定为同一底层模型"}**（${modeLabel}，相似度 ${report.similarityScore}/100${pNote}）。`
        : `**${report.lowBudgetScreening ? "Preliminary behavioral agreement" : "Same underlying model"}** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) +
      lowBudgetNote
    );
  }
  if (report.verdict === "drifted") {
    return (
      (isZh
        ? `**高度相近但存在轻微漂移**（${modeLabel}，相似度 ${report.similarityScore}/100${pNote}），可能是同模型的不同线路/思考配置/量化版本。`
        : `**Closely related with mild drift** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) +
      lowBudgetNote
    );
  }
  return (
    (isZh
      ? `**${report.lowBudgetScreening ? "初筛差异较大（低预算待复核）" : "判定为不同底层模型"}**（${modeLabel}，相似度 ${report.similarityScore}/100${pNote}）。`
      : `**${report.lowBudgetScreening ? "Preliminary divergence (low-budget screening)" : "Different underlying models"}** (${modeLabel}, similarity ${report.similarityScore}/100${pNote}).`) +
    lowBudgetNote
  );
}

export function explainSigCheckPlain(
  res: ThinkingSignatureCheckResult | CrossSignatureCheckResult,
  locale: Locale = "zh-CN"
): string {
  const isZh = locale === "zh-CN";
  if ("originalHttpStatus" in res) {
    if (res.status === "cryptographically_verified") {
      return isZh
        ? "**跨端思考签名互验通过**：A 端生成的思考签名原样给 B 端可正常通过（HTTP 200），改动 1 bit 即被 B 端严格拒收（HTTP 400），说明两端共用同一签名校验体系。"
        : "**Cross-endpoint signature verified**: Signature from A is accepted verbatim by B (200) and rejected when flipped by 1 bit (400), confirming shared signature validation.";
    }
    if (res.status === "verifier_not_strict") {
      return isZh
        ? "**签名校验被绕过（强异常）**：把思考签名改坏 1 bit 发给验证端依然放行（HTTP 200），说明验证端大概率剥离了历史思考块或并非原生 Anthropic 校验链路。"
        : "**Verifier not strict**: Verifier accepted a 1-bit corrupted signature (HTTP 200), indicating thinking blocks are stripped or not genuinely verified.";
    }
    if (res.status === "rejected_by_verifier") {
      return isZh
        ? "**原样签名被拒收**：A 端产出的签名无法通过 B 端校验，可能并非同一官方体系或其中一方伪造了签名。"
        : "**Original signature rejected**: Signature from A failed verification on B.";
    }
    return isZh
      ? `**未能完成签名互验（${res.status}）**：${res.detail}`
      : `**Cross-signature check inconclusive (${res.status})**: ${res.detail}`;
  }

  if (res.status === "verified_strict") {
    return isZh
      ? `**思考签名自检通过（对照组 ${res.controlHttpStatus ?? 200} + 篡改组 ${res.tamperHttpStatus}）**：端点返回原生 Protobuf 思考签名（${res.signatureLen} 字符），原样回传通过（HTTP ${res.controlHttpStatus ?? 200}），任意翻转 1 bit 后被严格拒收（HTTP ${res.tamperHttpStatus}）。注意：单端自检无法排除中转自签自验，确认官方同源需与可信官方端做跨端互验。`
      : `**Thinking signature self-check passed (control ${res.controlHttpStatus ?? 200}, tamper ${res.tamperHttpStatus})**: Returned a native Protobuf signature (${res.signatureLen} chars), accepted unmodified replay (HTTP ${res.controlHttpStatus ?? 200}), and rejected 1-bit tampering (HTTP ${res.tamperHttpStatus}). Note: single-endpoint checks cannot rule out self-signed relays; cross-verify against a trusted official endpoint to confirm shared keys.`;
  }
  if (res.status === "control_rejected") {
    return isZh
      ? `**对照组未通过（HTTP ${res.controlHttpStatus}）**：端点连自身原样思考块回传也拒收，说明该网关不支持多轮历史思考签名回传，无法完成 1-bit 验签。`
      : `**Control turn rejected (HTTP ${res.controlHttpStatus})**: Endpoint rejected its own unmodified thinking block; multi-turn thinking signature replay is unsupported.`;
  }
  if (res.status === "ignored_by_proxy") {
    return isZh
      ? `**签名被代理忽略/放行（高风险）**：原样与篡改 1 bit 的思考签名回传均返回 HTTP ${res.tamperHttpStatus}，这是第三方中转剥离思考块或逆向代理的典型表现。`
      : `**Signature ignored by proxy**: Both unmodified and 1-bit tampered signatures returned HTTP ${res.tamperHttpStatus}.`;
  }
  if (res.status === "forged_uuid_signature") {
    return isZh
      ? "**检测到伪造 UUID 思考签名（铁证）**：返回了 UUID 格式的假签名而非 Anthropic 原生 Protobuf 签名。"
      : "**Forged UUID thinking signature detected**: Returned a synthetic UUID instead of Anthropic Protobuf signature.";
  }
  if (res.status === "no_thinking_block") {
    return isZh
      ? "**未返回思考签名块**：该接口未吐出原生 `thinking.signature`（可能不支持原生 `/v1/messages` 思考签名或被中转剥离）。"
      : "**No thinking signature returned**: Endpoint did not return a native `thinking.signature` block.";
  }
  return isZh
    ? `**签名验证未完成（${res.status}）**：${res.tamperDetail}`
    : `**Signature check inconclusive (${res.status})**: ${res.tamperDetail}`;
}

export function explainScoreBreakdownPlain(
  breakdown: CompositeScoreBreakdown | null | undefined,
  locale: Locale = "zh-CN"
): string | null {
  if (!breakdown) return null;
  const isZh = locale === "zh-CN";
  const parts: string[] = [
    isZh ? `色彩基底 ${breakdown.baseColorScore}` : `Color base ${breakdown.baseColorScore}`,
  ];
  for (const adj of breakdown.adjustments) {
    if (adj.delta !== 0) {
      parts.push(`${adj.label} ${adj.delta > 0 ? `+${adj.delta}` : adj.delta}`);
    } else if (adj.cap != null) {
      parts.push(`${adj.label}（≤${adj.cap}）`);
    }
  }
  const suffix = breakdown.channelSignalsExcluded
    ? isZh
      ? "（子代理自检已排除签名/Token 等渠道项）"
      : " (subagent self-audit: channel/signature telemetry excluded)"
    : "";
  return isZh
    ? `${parts.join("，")} → **综合匹配度 ${breakdown.finalScore}/100**${suffix}`
    : `${parts.join(", ")} -> **Composite Match ${breakdown.finalScore}/100**${suffix}`;
}

export function explainProtocolFallbackPlain(
  protocolUsed: NormalizedProtocol,
  fallbackFrom?: NormalizedProtocol,
  locale: Locale = "zh-CN"
): string | null {
  if (!fallbackFrom) return null;
  return locale === "zh-CN"
    ? `自动协议策略已先用首题试探 ${fallbackFrom} 原生接口，因该站未通已自动无感切回 ${protocolUsed} 完成全量采样。`
    : `Auto protocol probed ${fallbackFrom} first and seamlessly fell back to ${protocolUsed} after the initial probe failed.`;
}
