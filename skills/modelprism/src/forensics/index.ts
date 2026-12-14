import {
  applySignatureCheckToReport,
  computeAggregateDistance,
  computeExcessDispersion,
  groupSamplesByCell,
  loadReferenceLibrary,
  loadThresholds,
  resolveReferenceModel,
  summarizeReferenceCell,
  verifyEndpoint,
  type CellSummary,
  type Locale,
  type ReferenceCell,
  type ReferenceLibraryData,
  type ReferenceModel,
  type ScoringMode,
  type ThinkingSignatureCheckResult,
  type ThresholdsData,
} from "../core/index.js";
import { buildSelfAuditCaveat, type ScoreSourceMode } from "../selfaudit/responseIngestor.js";
import {
  analyzeCrossEndpointInputTokens,
  analyzeEndpointTokens,
  analyzeResponseIds,
  analyzeSyntaxAndBrandColors,
  computePairwiseMatrix,
  scanLeakedTagsAndRawAnomalies,
} from "./detectors.js";
import type {
  EndpointForensicSummary,
  EndpointSampleSet,
  ForensicFinding,
  FullForensicsReport,
  PureColorRankEntry,
} from "./types.js";

export * from "./types.js";
export * from "./inputAdapter.js";
export * from "./detectors.js";

const KEY_SIGNATURE_CELLS = [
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
  "imp_ocean_surface|en",
];

function toSummaryMap(cells: Record<string, ReferenceCell>): Record<string, CellSummary> {
  const out: Record<string, CellSummary> = {};
  for (const [k, v] of Object.entries(cells)) {
    const s = summarizeReferenceCell(v);
    if (s.n_valid > 0) out[k] = s;
  }
  return out;
}

function summarizeTopCellHexes(ep: EndpointSampleSet): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const ck of KEY_SIGNATURE_CELLS) {
    const counts = new Map<string, number>();
    for (const s of ep.samples) {
      if (`${s.task_id}|${s.lang}` !== ck) continue;
      if (s.parsed.status !== "valid") continue;
      const val = s.format === "rgb_triplet" ? s.raw_text.trim() : (s.parsed.canonical_hex ?? s.raw_text.trim());
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    if (counts.size > 0) {
      out[ck] = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([v, n]) => `${v}(${n})`);
    }
  }
  return out;
}

function rankPureColorAgainstLibrary(
  ep: EndpointSampleSet,
  library: ReferenceLibraryData,
  claimedRef: ReferenceModel | null
): {
  claimedStd: PureColorRankEntry | null;
  claimedCot: PureColorRankEntry | null;
  topOverall: PureColorRankEntry[];
  topSameVendor: PureColorRankEntry[];
} {
  const qMap = groupSamplesByCell(ep.samples, 1.0);
  const qKeys = Object.keys(qMap);
  if (qKeys.length < 2) {
    return { claimedStd: null, claimedCot: null, topOverall: [], topSameVendor: [] };
  }
  const hasImp = qKeys.some((k) => k.startsWith("imp_"));
  const hasStd = qKeys.some((k) => !k.startsWith("imp_"));

  const rows: PureColorRankEntry[] = [];
  let claimedStd: PureColorRankEntry | null = null;
  let claimedCot: PureColorRankEntry | null = null;

  for (const m of library.models) {
    for (const profile of ["standard", "cot_low"] as const) {
      const refCells =
        hasImp && !hasStd
          ? profile === "standard"
            ? m.implicitCells
            : m.cotImplicitCells
          : hasImp && hasStd
            ? profile === "standard"
              ? { ...m.cells, ...(m.implicitCells ?? {}) }
              : m.cotCells || m.cotImplicitCells
                ? { ...(m.cotCells ?? {}), ...(m.cotImplicitCells ?? {}) }
                : undefined
            : profile === "standard"
              ? m.cells
              : m.cotCells;
      if (!refCells || Object.keys(refCells).length === 0) continue;
      const agg = computeAggregateDistance(qMap, toSummaryMap(refCells), {
        includeReasoningSideChannel: false,
      });
      if (!agg || agg.sharedCells.length < 4) continue;
      const entry: PureColorRankEntry = {
        modelId: m.id,
        profile,
        uRegClipped: agg.metrics.u_reg_clipped,
        energyReg: agg.metrics.energy_reg,
        hybrid: agg.metrics.hybrid,
        hexJsd: agg.metrics.hex_jsd,
        sharedCells: agg.sharedCells.length,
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
  const vendorById = new Map<string, string>();
  for (const m of library.models) {
    vendorById.set(m.id, m.vendor.toLowerCase());
  }
  const topSameVendor = targetVendor
    ? rows.filter((r) => vendorById.get(r.modelId) === targetVendor).slice(0, 5)
    : [];

  return { claimedStd, claimedCot, topOverall, topSameVendor };
}

export async function analyzeAuditForensics(options: {
  endpoints: EndpointSampleSet[];
  library?: ReferenceLibraryData;
  thresholds?: ThresholdsData;
  locale?: Locale;
  sourceMode?: ScoreSourceMode | "live_probe" | "offline_import";
  harness?: string | null;
  sigChecks?: Record<string, ThinkingSignatureCheckResult>;
}): Promise<FullForensicsReport> {
  const library = options.library ?? (await loadReferenceLibrary());
  const thresholds = options.thresholds ?? (await loadThresholds());
  const locale: Locale = options.locale ?? "zh-CN";
  const sourceMode = options.sourceMode ?? "offline_import";
  const scoringMode: ScoringMode =
    sourceMode === "subagent_self_audit" ? "subagent_self_audit" : "endpoint";
  const caveat =
    sourceMode === "subagent_self_audit"
      ? buildSelfAuditCaveat("subagent_self_audit", options.harness)
      : null;

  const findings: ForensicFinding[] = [];
  const endpointSummaries: EndpointForensicSummary[] = [];
  const resolvedRefs = new Map<string, ReferenceModel | null>();
  const endpointCellMaps: Array<{ label: string; cellInputMap: Record<string, number> }> = [];

  for (const ep of options.endpoints) {
    const refModel = resolveReferenceModel(library, ep.claimedModel);
    resolvedRefs.set(ep.label, refModel);

    const epSigCheck =
      scoringMode === "endpoint" ? options.sigChecks?.[ep.label] ?? null : null;
    const canReuseExisting = Boolean(
      sourceMode === "live_probe" &&
        ep.existingReport &&
        ep.existingReport.locale === locale &&
        ep.existingReport.queryStats.totalResponses === ep.samples.length &&
        (ep.plannedCalls == null ||
          ep.existingReport.queryStats.plannedCalls === ep.plannedCalls) &&
        (ep.failedCalls == null ||
          ep.existingReport.queryStats.failedCalls === ep.failedCalls) &&
        Boolean(ep.existingReport.scoreBreakdown?.channelSignalsExcluded) ===
          (scoringMode === "subagent_self_audit")
    );

    const verdict = canReuseExisting
      ? epSigCheck
        ? applySignatureCheckToReport(ep.existingReport!, epSigCheck)
        : ep.existingReport!
      : await verifyEndpoint({
          claimedModel: ep.claimedModel,
          ...(ep.modelBinding ? { modelBinding: ep.modelBinding } : {}),
          samples: ep.samples,
          plannedCalls: ep.plannedCalls,
          failedCalls: ep.failedCalls,
          ...(ep.stage ? { stage: ep.stage } : {}),
          ...(ep.stage2Mode ? { stage2Mode: ep.stage2Mode } : {}),
          locale,
          library,
          thresholds,
          scoringMode,
          signatureCheck: epSigCheck,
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

    // Anti-false-attribution dispersion guard: high excess dispersion shrinks unbiased U-stat.
    // Always evaluate against the same candidate whose excess dispersion was computed (verdict.topCandidate first),
    // and only fall back to pureColor.topOverall[0] using its own excess dispersion and explicit secondary-rank labeling.
    const qMap = groupSamplesByCell(ep.samples, 1.0);
    const verdictTop = verdict.topCandidate;
    const verdictExcessDisp = verdict.attributionGate?.excessDispersion ?? 0;
    const verdictTopRisk = Boolean(
      verdictExcessDisp > 0.08 &&
        verdictTop &&
        verdictTop.metrics.u_reg_clipped !== null &&
        verdictTop.metrics.u_reg_clipped < 0.06 &&
        verdictTop.metrics.hex_jsd > 0.55 &&
        verdictTop.metrics.hybrid > 0.35 &&
        (!refModel || verdictTop.modelId !== refModel.id)
    );

    const pureTop = pureColor.topOverall[0] ?? null;
    let pureTopOwnExcessDisp: number | null = null;
    if (!verdictTopRisk && pureTop && (!verdictTop || pureTop.modelId !== verdictTop.modelId)) {
      const pureModel = library.models.find((m) => m.id === pureTop.modelId);
      if (pureModel) {
        const qKeys = Object.keys(qMap);
        const hasImp = qKeys.some((k) => k.startsWith("imp_"));
        const hasStd = qKeys.some((k) => !k.startsWith("imp_"));
        const pureRefCells =
          hasImp && !hasStd
            ? pureTop.profile === "standard"
              ? pureModel.implicitCells
              : pureModel.cotImplicitCells
            : hasImp && hasStd
              ? pureTop.profile === "standard"
                ? { ...pureModel.cells, ...(pureModel.implicitCells ?? {}) }
                : { ...(pureModel.cotCells ?? {}), ...(pureModel.cotImplicitCells ?? {}) }
              : pureTop.profile === "standard"
                ? pureModel.cells
                : pureModel.cotCells;
        if (pureRefCells) {
          pureTopOwnExcessDisp = computeExcessDispersion(toSummaryMap(pureRefCells), qMap);
        }
      }
    }
    const pureTopRisk = Boolean(
      !verdictTopRisk &&
        pureTop &&
        pureTopOwnExcessDisp !== null &&
        pureTopOwnExcessDisp > 0.08 &&
        pureTop.uRegClipped !== null &&
        pureTop.uRegClipped < 0.06 &&
        pureTop.hexJsd > 0.55 &&
        pureTop.hybrid > 0.35 &&
        (!refModel || pureTop.modelId !== refModel.id)
    );
    const highDispersionUShrinkageRisk = verdictTopRisk || pureTopRisk;

    if (verdictTopRisk && verdictTop) {
      findings.push({
        id: `dispersion_guard:${ep.label}`,
        severity: "strong_signal",
        category: "dispersion_guard",
        affectedModels: [ep.label],
        title: `${ep.label} 超散度偏高（Δ=+${verdictExcessDisp.toFixed(3)}），警惕无偏 U 距离偏小引发假归因`,
        observation: `虽然到主归因 Top1 ${verdictTop.modelId} 的无偏 U 距离较小（u=${verdictTop.metrics.u_reg_clipped?.toFixed(4)}），但精确色号散度（hex_jsd=${verdictTop.metrics.hex_jsd.toFixed(3)}）与混合距离（hybrid=${verdictTop.metrics.hybrid.toFixed(4)}）仍远超同模型门槛。`,
        interpretation:
          "无偏 U 统计量会减去端点自身的内部散度；当后端混流、温度过高或分布异常发散时，U 值会被人为拉低，不可据此强行归因为该候选模型。",
      });
    } else if (pureTopRisk && pureTop && pureTopOwnExcessDisp !== null) {
      findings.push({
        id: `dispersion_guard:${ep.label}`,
        severity: "strong_signal",
        category: "dispersion_guard",
        affectedModels: [ep.label],
        title: `${ep.label} 独立纯色口径超散度偏高（Δ=+${pureTopOwnExcessDisp.toFixed(3)}），警惕无偏 U 距离偏小引发假归因`,
        observation: `独立纯色能量排名榜首为 ${pureTop.modelId}[${pureTop.profile}]（注意：与主归因 Top1 ${verdictTop?.modelId ?? "无"} 不同口径）；虽然其无偏 U 距离较小（u=${pureTop.uRegClipped?.toFixed(4)}），但精确色号散度（hex_jsd=${pureTop.hexJsd.toFixed(3)}）与混合距离（hybrid=${pureTop.hybrid.toFixed(4)}）仍远超同模型门槛。`,
        interpretation:
          "无偏 U 统计量会减去端点自身的内部散度；当采样本身发散或与该候选基线熵差较大时，U 值会被人为拉低，不可据此强行归因为该模型。",
      });
    }

    const latencies = ep.samples
      .map((s) => s.latency_ms)
      .filter((v): v is number => typeof v === "number" && v > 0)
      .sort((a, b) => a - b);

    endpointSummaries.push({
      label: ep.label,
      claimedModel: ep.claimedModel,
      resolvedRefId: refModel?.id ?? null,
      sampleCount: ep.samples.length,
      validCount: ep.samples.filter((s) => s.parsed.status === "valid").length,
      latencyMedianMs:
        latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : null,
      verdict,
      claimedPureColorStd: pureColor.claimedStd,
      claimedPureColorCot: pureColor.claimedCot,
      topPureColorCandidates: pureColor.topOverall,
      topSameVendorCandidates: pureColor.topSameVendor,
      highDispersionUShrinkageRisk,
      responseIdStats: idAudit.stats,
      tokenStats: tokenAudit.stats,
      syntaxStats: syntaxAudit.stats,
      keyCellColors: summarizeTopCellHexes(ep),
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
      title: "宿主机 Subagent 自检环境偏移声明",
      observation: caveat.summaryZh,
      interpretation: caveat.guidanceZh.join(" "),
    });
  }

  // Sort findings: hard_evidence first, then strong_signal, then note
  const sevOrder = { hard_evidence: 0, strong_signal: 1, note: 2 } as const;
  findings.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

  const totalSamples = options.endpoints.reduce((acc, e) => acc + e.samples.length, 0);
  return {
    analyzedAt: new Date().toISOString(),
    sourceMode,
    caveat,
    endpointCount: options.endpoints.length,
    totalSamples,
    endpoints: endpointSummaries,
    pairwiseMatrix: pairwise.matrix,
    findings,
  };
}
