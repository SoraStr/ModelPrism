import {
  formatModelDisplayLabel,
  type CompareReport,
  type CrossSignatureCheckResult,
  type Locale,
  type NormalizedProtocol,
  type ThinkingSignatureCheckResult,
} from "../core/index.js";
import type { FullForensicsReport } from "../forensics/types.js";
import {
  explainComparePlain,
  explainDispersionPlain,
  explainDistanceMetricPlain,
  explainProtocolFallbackPlain,
  explainScoreBreakdownPlain,
  explainSigCheckPlain,
  explainVerdictPlain,
} from "./plainLanguage.js";

function escMdCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/`/g, "\\`").replace(/\r?\n/g, " ");
}

export function renderForensicsMarkdownReport(options: {
  title?: string;
  forensics: FullForensicsReport;
  sigChecks?: Record<string, ThinkingSignatureCheckResult>;
  crossSigChecks?: Array<{ modelA: string; modelB: string; result: CrossSignatureCheckResult }>;
  protocolNotes?: Record<string, { used: NormalizedProtocol; fallbackFrom?: NormalizedProtocol }>;
  locale?: Locale;
}): string {
  const locale: Locale = options.locale ?? "zh-CN";
  const isZh = locale === "zh-CN";
  const f = options.forensics;
  const lines: string[] = [];

  lines.push(
    `# ${options.title ?? (isZh ? "ModelPrism 全链路模型检测与深度取证报告" : "ModelPrism Full-Pipeline Forensic Audit Report")}`
  );
  lines.push("");
  lines.push(
    isZh
      ? `> **分析时间**：\`${f.analyzedAt}\` ｜ **检测模型数**：${f.endpointCount} ｜ **总样本数**：${f.totalSamples} ｜ **模式**：\`${f.sourceMode}\``
      : `> **Analyzed At**: \`${f.analyzedAt}\` | **Models**: ${f.endpointCount} | **Total Samples**: ${f.totalSamples} | **Mode**: \`${f.sourceMode}\``
  );
  lines.push("");

  // 1. Plain-language executive takeaway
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

  lines.push(isZh ? "## 一、一句话人话结论" : "## 1. Executive Summary");
  lines.push("");
  if (hardCount > 0) {
    lines.push(
      isZh
        ? `> **高风险预警**：共检出 **${hardCount} 项硬证据级异常**（${mismatchCount}/${f.endpointCount} 个模型与标称真品不符），整体可信度极低，建议**不要当作官方正版直连通道使用**。`
        : `> **High Risk**: Found **${hardCount} hard forensic evidence item(s)** (${mismatchCount}/${f.endpointCount} model(s) mismatched). Do NOT treat this endpoint as clean official direct API.`
    );
  } else if (insufCount === f.endpointCount && f.endpointCount > 0) {
    lines.push(
      isZh
        ? `> **样本不足，暂时无法判断**：全部 ${insufCount} 个模型的有效颜色样本都未达统计门槛，请先排查接口报错或网络连通性后再复测。`
        : `> **Inconclusive (insufficient data)**: None of the ${insufCount} endpoint(s) reached the minimum valid sample threshold.`
    );
  } else if (mismatchCount > 0) {
    const confirmedSwapCount = f.endpoints.filter(
      (e) => e.verdict.verdict === "mismatch" && e.verdict.attributionConfirmed
    ).length;
    if (f.sourceMode === "subagent_self_audit" && confirmedSwapCount === 0) {
      lines.push(
        isZh
          ? `> **存在未归因跨封装偏离**：${mismatchCount}/${f.endpointCount} 个模型相对裸 API 基线出现偏离，但未高置信归因到其他模型。由于子代理携带宿主机系统提示词封装，这**不构成换芯实锤**；建议录入同 Agent 封装基准或改跑同宿主 A/B 对照。`
          : `> **Unattributed cross-wrapper deviation**: ${mismatchCount}/${f.endpointCount} model(s) diverged from bare-API baselines without confident attribution to another model. Under a wrapped host agent this does **not** prove substitution; enroll a same-agent baseline or run same-harness A/B comparison.`
      );
    } else {
      lines.push(
        isZh
          ? `> **存在显著偏离**：${mismatchCount}/${f.endpointCount} 个模型明显偏离对应真品基线，建议结合下方证据与复核建议做进一步确认。`
          : `> **Significant deviation**: ${mismatchCount}/${f.endpointCount} model(s) significantly diverged from their claimed baselines.`
      );
    }
  } else if (limitedCount > 0) {
    lines.push(
      isZh
        ? `> **可比题组有限**。有 ${limitedCount} 个模型缺少足够的可比题组，现有分数不足以排除相近型号替换。`
        : `> **Limited coverage**. Scores for ${limitedCount} model(s) cannot rule out similar versions.`
    );
  } else if (matchCount === f.endpointCount && standardReports.length > 0) {
    lines.push(
      isZh
        ? "> **与参考样本相符**。分数反映回答与参考样本的匹配程度。相近型号也可能拿到高分。"
        : "> **Matches the references**. Similar models may also score highly."
    );
  } else if (matchCount === f.endpointCount && f.endpointCount > 0) {
    lines.push(
      isZh
        ? "> **与参考样本相符**。本次回答的颜色分布与参考样本相符。相近型号也可能获得高分，分数不能换算成真品概率。"
        : "> **Matches the references**. Response color distributions align with the reference profile. Closely related models can also score high; scores are not authenticity probabilities."
    );
  } else {
    lines.push(
      isZh
        ? `> **存在待复核信号**：部分模型存在轻度漂移或缺少参考基线，建议按下方指引复核。`
        : `> **Follow-up recommended**: Some models showed mild drift or lacked a library baseline.`
    );
  }
  lines.push("");

  if (f.caveat) {
    lines.push(isZh ? "### 宿主机 Subagent 自检环境说明" : "### Subagent Self-Audit Caveat");
    lines.push("");
    lines.push(isZh ? f.caveat.summaryZh : f.caveat.summaryEn);
    for (const g of isZh ? f.caveat.guidanceZh : f.caveat.guidanceEn) {
      lines.push(`- ${g}`);
    }
    lines.push("");
  }

  // 2. Per-model overview table
  lines.push(isZh ? "## 二、逐模型检测与白话解读" : "## 2. Per-Model Summary");
  lines.push("");
  lines.push(
    isZh
      ? "| 标称模型 | 有效/计划样本 | 综合匹配度 | 纯色距(标称) | 超散度 Δ | 延迟中位 | 通俗结论 |"
      : "| Claimed Model | Valid/Planned | Composite Score | Pure Color Dist | Excess Δ | Med Latency | Plain Verdict |"
  );
  lines.push("| :--- | :---: | :---: | :---: | :---: | :---: | :--- |");

  for (const ep of f.endpoints) {
    const planned = ep.verdict.queryStats.plannedCalls ?? ep.sampleCount;
    const pureRef =
      ep.verdict.reasoningProfileUsed === "cot_low"
        ? ep.claimedPureColorCot ?? ep.claimedPureColorStd
        : ep.claimedPureColorStd ?? ep.claimedPureColorCot;
    const pureTxt = pureRef
      ? `u=${pureRef.uRegClipped?.toFixed(4) ?? "n/a"}`
      : "—";
    const disp = ep.verdict.attributionGate?.excessDispersion;
    const dispTxt = typeof disp === "number" ? `${disp >= 0 ? "+" : ""}${disp.toFixed(3)}` : "—";
    const latTxt = ep.latencyMedianMs !== null ? `${Math.round(ep.latencyMedianMs)} ms` : "—";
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
        lines.push(`- **${isZh ? "综合匹配度拆解" : "Score Breakdown"}**：${scorePlain}`);
      }
      const uVal = ep.verdict.claimedModelResolved?.metrics.u_reg_clipped ?? null;
      const tau = ep.verdict.thresholdUsed?.tauMid ?? 0.059;
      lines.push(`- **${isZh ? "距离白话解读" : "Distance"}**：${explainDistanceMetricPlain(uVal, tau, locale)}`);
      lines.push(
        `- **${isZh ? "分散度白话解读" : "Dispersion"}**：${explainDispersionPlain(ep.verdict.attributionGate?.excessDispersion, locale)}`
      );
    }
    const protoNote = options.protocolNotes?.[ep.label];
    if (protoNote?.fallbackFrom) {
      lines.push(
        `- **${isZh ? "协议协商" : "Protocol"}**：${explainProtocolFallbackPlain(protoNote.used, protoNote.fallbackFrom, locale)}`
      );
    }
    if (ep.verdict.topCandidates.length > 0) {
      const topRanked = ep.verdict.topCandidates
        .slice(0, 5)
        .map((c) => {
          const alignTxt =
            typeof c.alignedCells === "number" && c.sharedCells > 0
              ? isZh
                ? `，${c.alignedCells}/${c.sharedCells} 格贴合`
                : `, ${c.alignedCells}/${c.sharedCells} cells`
              : "";
          const label = c.displayNameZh
            ? isZh
              ? `${c.displayNameZh} (${c.modelId})`
              : `${c.displayName} (${c.modelId})`
            : formatModelDisplayLabel(c.modelId, c.agentEnrollment);
          return `\`${label}\` (${c.matchScore}/100${alignTxt})`;
        })
        .join(isZh ? "；" : "; ");
      lines.push(`- **${isZh ? "最接近模型 Top-5" : "Top-5 closest models"}**：${topRanked}`);
    }
    if (ep.topPureColorCandidates.length > 0) {
      const top3 = ep.topPureColorCandidates
        .slice(0, 3)
        .map(
          (c) =>
            `\`${formatModelDisplayLabel(c.modelId)}\` [${c.profile}] (u=${c.uRegClipped?.toFixed(4) ?? "n/a"}, e=${c.energyReg.toFixed(4)}, hex=${c.hexJsd.toFixed(3)})`
        )
        .join("；");
      lines.push(`- **${isZh ? "去侧信道全库最近邻" : "Closest pure-color matches"}**：${top3}`);
    }
    const agentNotice = ep.verdict.nearestAgentBaselineNotice;
    if (agentNotice) {
      lines.push(
        `- **${isZh ? "最近邻子代理封装基准提示" : "Nearest Agent-Baseline Notice"}**：${agentNotice.message}`
      );
    }
    const describedWeight =
      ep.verdict.verdict === "match" && ep.verdict.claimedModelResolved?.description
        ? ep.verdict.claimedModelResolved
        : ep.verdict.topCandidate?.description
          ? ep.verdict.topCandidate
          : null;
    if (describedWeight?.description) {
      const descText =
        describedWeight.description[locale]?.trim() ||
        describedWeight.description["zh-CN"]?.trim() ||
        describedWeight.description["en-US"]?.trim() ||
        "";
      if (descText) {
        const wName = describedWeight.displayNameZh
          ? isZh
            ? describedWeight.displayNameZh
            : describedWeight.displayName
          : describedWeight.displayName || describedWeight.modelId;
        lines.push(
          `- **${isZh ? `关于该权重的说明（${wName}）` : `About this weight (${wName})`}**：${descText.replace(/\n+/g, " ")}`
        );
      }
    }
    const sig = options.sigChecks?.[ep.label];
    if (sig) {
      lines.push(`- **${isZh ? "Claude 1-bit 签名校验" : "Claude 1-bit signature"}**：${explainSigCheckPlain(sig, locale)}`);
    }
    const rareEv = ep.verdict.rareColorEvidence;
    if (rareEv && rareEv.hits.length > 0) {
      const hitStr = rareEv.hits
        .map((h) =>
          isZh
            ? `\`${h.hex}\`（实测 ${h.queryCount} 次，参考 ${h.refCount} 次，全库仅 ${h.libraryModelCount}/${rareEv.librarySize} 模型出现）`
            : `\`${h.hex}\` (${h.queryCount} in run, ${h.refCount} in ref, ${h.libraryModelCount}/${rareEv.librarySize} models)`
        )
        .join(isZh ? "、" : ", ");
      const rareDisplayId = formatModelDisplayLabel(rareEv.modelId);
      lines.push(
        `- **${isZh ? "稀有特征色佐证（不改分）" : "Rare signature color corroboration (display-only)"}**：${
          isZh
            ? `整体分布吻合 \`${rareDisplayId}\`，同时命中高频稀有色 ${hitStr}。提示词注入也可改变模型行为，使其吐出稀有色。仅作为提示，请注意甄别。`
            : `Overall distribution aligns with \`${rareDisplayId}\` and hit recurring rare color ${hitStr}. Prompt injection can also alter model behavior and produce rare colors; treat this as a hint only.`
        }`
      );
    }
    lines.push("");
  }

  // 3. Pairwise matrix (when >= 2 models)
  if (f.pairwiseMatrix.length > 0) {
    lines.push(isZh ? "## 三、同站模型两两查重矩阵" : "## 3. Pairwise Cross-Model Matrix");
    lines.push("");
    lines.push(
      isZh
        ? "| 模型 A | 模型 B | u_reg | hybrid | 置换检验 p | 同网关 / 跨供应商 | 真品库对照 | 疑似同底？ |"
        : "| Model A | Model B | u_reg | hybrid | Perm p | Same-GW / Cross | Ref Baseline | Shared Backend? |"
    );
    lines.push("| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |");
    for (const row of f.pairwiseMatrix) {
      const refTxt = row.referencePairStd
        ? `u=${row.referencePairStd.u?.toFixed(4) ?? "n/a"}`
        : "—";
      lines.push(
        `| \`${escMdCell(row.modelA)}\` | \`${escMdCell(row.modelB)}\` | ${row.uRegClipped?.toFixed(4) ?? "n/a"} | ${row.hybrid.toFixed(4)} | ${row.permutationPValue?.toFixed(3) ?? "n/a"} | \`${row.sameGatewayVerdict}\` / \`${row.crossProviderVerdict}\` | ${refTxt} | ${row.suspectedSharedBackend ? (isZh ? "**是（高危）**" : "**YES**") : isZh ? "否" : "No"} |`
      );
    }
    lines.push("");
  }

  // 4. Hard evidence vs hypotheses
  const hardFindings = f.findings.filter((x) => x.severity === "hard_evidence");
  const signalFindings = f.findings.filter((x) => x.severity !== "hard_evidence");

  lines.push(
    isZh
      ? "## 四、取证发现（严格区分「确定事实」与「辅助线索/推测」）"
      : "## 4. Forensic Findings (Hard Facts vs. Signals)"
  );
  lines.push("");

  if (hardFindings.length > 0) {
    lines.push(isZh ? "### 4.1 确定事实（硬证据）" : "### 4.1 Hard Evidence");
    lines.push("");
    for (const item of hardFindings) {
      lines.push(`- **${item.title}**`);
      lines.push(`  - **${isZh ? "直接观测" : "Observed"}**：${item.observation}`);
      lines.push(`  - **${isZh ? "可能机制与解读" : "Interpretation"}**：${item.interpretation}`);
      if (item.evidenceSamples && item.evidenceSamples.length > 0) {
        const ex = item.evidenceSamples[0];
        lines.push(`  - **${isZh ? "样本实证" : "Sample"}**：\`${ex.trialKey}\` → \`${ex.rawText}\`（${ex.detail}）`);
      }
    }
    lines.push("");
  }

  if (signalFindings.length > 0) {
    lines.push(isZh ? "### 4.2 辅助信号、边界与排雷说明" : "### 4.2 Signals, Caveats & Notes");
    lines.push("");
    for (const item of signalFindings) {
      lines.push(`- **${item.title}**`);
      lines.push(`  - **${isZh ? "观测" : "Observed"}**：${item.observation}`);
      lines.push(`  - **${isZh ? "解读与边界" : "Note"}**：${item.interpretation}`);
    }
    lines.push("");
  }

  if (hardFindings.length === 0 && signalFindings.length === 0) {
    lines.push(isZh ? "本次未检测到额外旁路取证异常。" : "No additional side-channel anomalies detected.");
    lines.push("");
  }

  // 5. Cross-signature checks if present
  if (options.crossSigChecks && options.crossSigChecks.length > 0) {
    lines.push(isZh ? "## 五、双端官方思考签名互验" : "## 5. Cross-Endpoint Signature Verification");
    lines.push("");
    for (const c of options.crossSigChecks) {
      lines.push(`- \`${c.modelA}\` → \`${c.modelB}\`：${explainSigCheckPlain(c.result, locale)}`);
    }
    lines.push("");
  }

  // 6. Actionable next steps
  lines.push(isZh ? "## 下一步复核建议" : "## Recommended Next Steps");
  lines.push("");
  if (f.sourceMode === "subagent_self_audit") {
    lines.push(
      isZh
        ? "- 若怀疑宿主机自带长系统提示词拉偏了分布，可补充运行 `plan --preset stealth`（隐式 CSS 32 题）、用 `baseline subagent-plan` + `baseline subagent-enroll` 在当前 Agent 下录入同封装基准，或用 `score-compare` 在同一宿主机下对比两个模型档位（彻底抵消系统提示词偏移）。"
        : "- If host system-prompt shift is suspected, run `plan --preset stealth` (32 implicit CSS probes), enroll a same-agent baseline via `baseline subagent-plan` + `baseline subagent-enroll`, or compare two model tiers inside the same harness via `score-compare`."
    );
  } else {
    lines.push(
      isZh
        ? "- 对标称 Claude 模型且支持 `/v1/messages` 的中转站，优先补跑 `sig-check`（1-bit 思考签名校验），1 分钟内即可区分官方直连与逆向/剥离思考块的代理。"
        : "- For Claude endpoints exposing `/v1/messages`, run `sig-check` (1-bit signature tamper test) to distinguish genuine Anthropic direct routing from reverse/stripping proxies."
    );
    lines.push(
      isZh
        ? "- 若怀疑网关针对显式测色题做了关键词拦截或定向路由，使用 `check --preset stealth`（隐式前端 CSS 探针）复测。"
        : "- If keyword-based probe interception is suspected, re-test with `check --preset stealth` (implicit CSS probes)."
    );
  }

  return lines.join("\n") + "\n";
}

export function renderCompareMarkdownReport(options: {
  report: CompareReport;
  labelA: string;
  labelB: string;
  crossSig?: CrossSignatureCheckResult | null;
  sourceMode?: "live_probe" | "subagent_self_audit";
  locale?: Locale;
}): string {
  const locale: Locale = options.locale ?? "zh-CN";
  const isZh = locale === "zh-CN";
  const r = options.report;
  const lines: string[] = [];

  lines.push(isZh ? "# ModelPrism 双端 A/B 对比报告" : "# ModelPrism A/B Comparison Report");
  lines.push("");
  lines.push(
    isZh
      ? `> **A**：\`${options.labelA}\` ｜ **B**：\`${options.labelB}\` ｜ **对比模式**：\`${r.compareMode ?? "same_gateway"}\``
      : `> **A**: \`${options.labelA}\` | **B**: \`${options.labelB}\` | **Mode**: \`${r.compareMode ?? "same_gateway"}\``
  );
  lines.push("");
  lines.push(explainComparePlain(r, locale));
  lines.push("");
  if (options.sourceMode === "subagent_self_audit") {
    lines.push(
      isZh
        ? "> **同宿主抵消说明**：两组样本均在同一宿主机环境下通过独立 Subagent 采集，宿主机系统提示词造成的固定偏移相互抵消，对比结论具备高区分度。"
        : "> **Same-harness bias cancellation**: Both sides ran inside the same host harness, cancelling fixed host system-prompt drift."
    );
    lines.push("");
  }
  const validA = r.samplingStats?.validResponsesA ?? 0;
  const validB = r.samplingStats?.validResponsesB ?? 0;
  lines.push(
    isZh
      ? `- **共同格点数**：${r.sharedCells}（有效样本 A=${validA}，B=${validB}）`
      : `- **Shared cells**: ${r.sharedCells} (valid A=${validA}, B=${validB})`
  );
  if (r.metrics) {
    lines.push(
      isZh
        ? `- **距离指标**：\`u_reg_clipped=${r.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}\`, \`energy_reg=${r.metrics.energy_reg.toFixed(4)}\`, \`hybrid=${r.metrics.hybrid.toFixed(4)}\`, \`hex_jsd=${r.metrics.hex_jsd.toFixed(3)}\``
        : `- **Distance metrics**: \`u_reg_clipped=${r.metrics.u_reg_clipped?.toFixed(4) ?? "n/a"}\`, \`energy_reg=${r.metrics.energy_reg.toFixed(4)}\`, \`hybrid=${r.metrics.hybrid.toFixed(4)}\`, \`hex_jsd=${r.metrics.hex_jsd.toFixed(3)}\``
    );
  }
  if (options.crossSig) {
    lines.push(
      isZh
        ? `- **双端官方签名互验**：${explainSigCheckPlain(options.crossSig, locale)}`
        : `- **Cross-endpoint signature verification**: ${explainSigCheckPlain(options.crossSig, locale)}`
    );
  }
  return lines.join("\n") + "\n";
}
