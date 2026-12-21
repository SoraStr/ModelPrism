import {
  assertSafeEndpointUrl,
  autoBindClaimedModel,
  buildEndpointUrl,
  buildProbeJobs,
  collectBlindConfirmationProbes,
  collectHeaderSecrets,
  collectProbes,
  compareEndpoints,
  computeCellDistance,
  crossVerifyThinkingSignature,
  evaluateConfirmationBimodality,
  groupSamplesByCell,
  isValidProbePreset,
  loadDemoScenarios,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  mergeCustomBaselines,
  normalizeProtocol,
  redactSecrets,
  resolveModelBinding,
  resolveReferenceModel,
  resolveStage2Preset,
  samplesToReferenceModel,
  sanitizeExtraHeaders,
  selectConfirmationCells,
  shouldAutoFallbackAnthropicToChat,
  summarizeReferenceCell,
  type ConfirmationReport,
  type ModelBinding,
  VALID_PROBE_PRESETS,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
} from "../core/index.js";
import type {
  ApiProtocol,
  CollectorProgress,
  CollectorTarget,
  CompareMode,
  CompareReport,
  CrossSignatureCheckResult,
  Locale,
  ProbePreset,
  ProbeSample,
  ReasoningMode,
  PromptsBatteryData,
  ReferenceCell,
  ReferenceLibraryData,
  ReferenceModel,
  ThinkingSignatureCheckResult,
  ThresholdsData,
  TransportMode,
  VerificationReport,
} from "../core/types.js";
import {
  clearBrowserCustomBaselines,
  deleteBrowserCustomBaseline,
  loadBrowserCustomBaselines,
  saveBrowserCustomBaseline,
  validateBaselineModelOrThrow,
} from "./browserStore.js";
import { extractModelSpectrumHexes } from "./components/shared/SpectrumRibbon.js";
import type {
  AuditResultPayload,
  AuditRoundUsage,
  CompareResultPayload,
  DemoScenarioSummary,
  EnrollResultPayload,
  LibraryModelSummary,
  PointCloudMap,
  StreamSampleEvent,
  StreamStartEvent,
  UsageSummary,
} from "./types.js";

export interface SseCallbacks<TResult> {
  onStart?: (data: StreamStartEvent) => void;
  onSample?: (data: StreamSampleEvent) => void;
  onResult?: (data: TResult) => void;
  onError?: (message: string) => void;
}

let customProbeFetch: typeof fetch | undefined;

/**
 * Optional test hook allowing automated suites to inject an in-memory `fetch`
 * handler (for example routing `/api/probe` directly into `handleWorkerApiRequest`).
 */
export function setCustomProbeFetch(fn: typeof fetch | undefined): void {
  customProbeFetch = fn;
}

/**
 * Returns the active fetch implementation (honoring test-injected `customProbeFetch`).
 */
export function getActiveProbeFetch(): typeof fetch {
  return customProbeFetch ?? fetch;
}

function summarizeLibraryModel(model: ReferenceModel): LibraryModelSummary {
  const { cells, implicitCells, cotCells, cotImplicitCells, ...rest } = model;
  const implicitCellCount = implicitCells ? Object.keys(implicitCells).length : 0;
  const cotCellCount = cotCells ? Object.keys(cotCells).length : 0;
  let totalPoints = 0;
  for (const c of Object.values(cells)) {
    totalPoints += c.rgb.length;
  }
  if (implicitCells) {
    for (const c of Object.values(implicitCells)) {
      totalPoints += c.rgb.length;
    }
  }
  if (cotCells) {
    for (const c of Object.values(cotCells)) {
      totalPoints += c.rgb.length;
    }
  }
  if (cotImplicitCells) {
    for (const c of Object.values(cotImplicitCells)) {
      totalPoints += c.rgb.length;
    }
  }
  const spectrumRibbon = extractModelSpectrumHexes(cells, implicitCells, cotCells, 2);
  return {
    ...rest,
    ...(spectrumRibbon.length > 0 ? { spectrumRibbon } : {}),
    hasImplicitCanary: implicitCellCount > 0,
    implicitCellCount,
    hasCotProfile: cotCellCount > 0,
    cotCellCount,
    totalPoints,
  };
}

async function getMergedBrowserLibrary(): Promise<{
  library: ReferenceLibraryData;
  builtInCount: number;
  customCount: number;
}> {
  const baseLib = await loadReferenceLibrary();
  const customModels = loadBrowserCustomBaselines();
  const library = mergeCustomBaselines(baseLib, customModels);
  return {
    library,
    builtInCount: baseLib.models.length,
    customCount: customModels.length,
  };
}

function getModelSourceCells(
  model: ReferenceModel,
  cellMode: "standard" | "implicit" | "both",
  preferCotProfile = false
): Record<string, ReferenceCell> {
  if (preferCotProfile) {
    const hasCotStd = Boolean(model.cotCells && Object.keys(model.cotCells).length > 0);
    const hasCotImp = Boolean(
      model.cotImplicitCells && Object.keys(model.cotImplicitCells).length > 0
    );
    if (cellMode === "both" && (hasCotStd || hasCotImp)) {
      return {
        ...(hasCotStd ? model.cotCells! : model.cells),
        ...(hasCotImp ? model.cotImplicitCells! : model.implicitCells ?? {}),
      };
    }
    if (cellMode === "implicit" && hasCotImp) {
      return model.cotImplicitCells!;
    }
    if (cellMode === "standard" && hasCotStd) {
      return model.cotCells!;
    }
  }
  if (cellMode === "both") {
    return {
      ...model.cells,
      ...(model.implicitCells ?? {}),
    };
  }
  if (cellMode === "implicit" && model.implicitCells && Object.keys(model.implicitCells).length > 0) {
    return model.implicitCells;
  }
  return model.cells;
}

function computeBrowserModelBinding(
  models: readonly ReferenceModel[],
  requestModelId: string,
  rawRefModelId?: string,
  rawClaimedBinding?: string
): ModelBinding {
  const reqId = requestModelId.trim();
  const refTrimmed = (rawRefModelId ?? "").trim();
  if (rawClaimedBinding === "manual") {
    if (!refTrimmed) {
      return { requestModelId: reqId, claimedModelId: null, source: "manual" };
    }
    return resolveModelBinding({
      models,
      requestModelId: reqId,
      claimedOverride: refTrimmed,
    });
  }
  if (rawClaimedBinding === "auto") {
    return autoBindClaimedModel(models, reqId);
  }
  if (refTrimmed && refTrimmed.toLowerCase() !== reqId.toLowerCase()) {
    return resolveModelBinding({
      models,
      requestModelId: reqId,
      claimedOverride: refTrimmed,
    });
  }
  return autoBindClaimedModel(models, reqId);
}

function buildSharedPointsForModel(
  model: ReferenceModel | undefined,
  queryCells: Record<string, ReturnType<typeof groupSamplesByCell>[string]>,
  cellMode: "standard" | "implicit" | "both",
  preferCotProfile = false
): {
  sharedKeys: string[];
  refPointsByCell: PointCloudMap;
  cellDistancesByCell: Record<string, number>;
} {
  const refPointsByCell: PointCloudMap = {};
  const cellDistancesByCell: Record<string, number> = {};
  if (!model) return { sharedKeys: [], refPointsByCell, cellDistancesByCell };
  const sourceCells = getModelSourceCells(model, cellMode, preferCotProfile);
  const sharedKeys = Object.keys(queryCells)
    .filter((ck) => ck in sourceCells && queryCells[ck].n_valid > 0)
    .sort();
  for (const ck of sharedKeys) {
    const sum = summarizeReferenceCell(sourceCells[ck]);
    if (sum.n_valid > 0) {
      refPointsByCell[ck] = sum.rgb_arr;
      cellDistancesByCell[ck] = Number(
        computeCellDistance(sum, queryCells[ck]).energy_reg.toFixed(6)
      );
    }
  }
  return {
    sharedKeys: Object.keys(refPointsByCell),
    refPointsByCell,
    cellDistancesByCell,
  };
}

function buildVerificationPointClouds(
  report: VerificationReport,
  samples: readonly ProbeSample[],
  library: ReferenceLibraryData
): {
  targetModelId: string | null;
  referencePointsByCell: PointCloudMap;
  queryPointsByCell: PointCloudMap;
  cellDistancesByCell: Record<string, number>;
  topCandidatePointsByCell?: PointCloudMap;
  topCandidateCellDistancesByCell?: Record<string, number>;
} {
  const queryCells = groupSamplesByCell(samples, 1.0);
  const queryKeys = Object.keys(queryCells).sort();
  const hasImplicit = queryKeys.some((ck) => ck.startsWith("imp_"));
  const hasStandard = queryKeys.some((ck) => !ck.startsWith("imp_"));
  const cellMode: "standard" | "implicit" | "both" =
    hasImplicit && hasStandard ? "both" : hasImplicit ? "implicit" : "standard";

  const targetModelId =
    report.claimedModelResolved?.modelId ?? report.topCandidate?.modelId ?? null;
  const targetModel = targetModelId
    ? library.models.find((m) => m.id === targetModelId)
    : undefined;

  const preferCotForTarget =
    (report.claimedModelResolved?.reasoningProfile ??
      report.topCandidate?.reasoningProfile ??
      report.reasoningProfileUsed) === "cot_low";

  const { sharedKeys, refPointsByCell, cellDistancesByCell } = buildSharedPointsForModel(
    targetModel,
    queryCells,
    cellMode,
    preferCotForTarget
  );

  const queryPointsByCell: PointCloudMap = {};
  const keysToInclude = sharedKeys.length > 0 ? new Set(sharedKeys) : new Set(queryKeys);

  let topCandidatePointsByCell: PointCloudMap | undefined;
  let topCandidateCellDistancesByCell: Record<string, number> | undefined;
  if (report.topCandidate && report.topCandidate.modelId !== targetModelId) {
    const topModel = library.models.find((m) => m.id === report.topCandidate!.modelId);
    const preferCotForTop =
      (report.topCandidate.reasoningProfile ?? report.reasoningProfileUsed) === "cot_low";
    const topRes = buildSharedPointsForModel(topModel, queryCells, cellMode, preferCotForTop);
    topCandidatePointsByCell = topRes.refPointsByCell;
    topCandidateCellDistancesByCell = topRes.cellDistancesByCell;
    for (const ck of topRes.sharedKeys) {
      keysToInclude.add(ck);
    }
  }

  for (const ck of Array.from(keysToInclude).sort()) {
    if (queryCells[ck]?.n_valid > 0) {
      queryPointsByCell[ck] = queryCells[ck].rgb_arr;
    }
  }

  return {
    targetModelId,
    referencePointsByCell: refPointsByCell,
    queryPointsByCell,
    cellDistancesByCell,
    ...(topCandidatePointsByCell ? { topCandidatePointsByCell } : {}),
    ...(topCandidateCellDistancesByCell ? { topCandidateCellDistancesByCell } : {}),
  };
}

function computeUsageSummary(samples: readonly ProbeSample[]): UsageSummary {
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  for (const s of samples) {
    inputTokens += s.usage?.input_tokens ?? 55;
    outputTokens += s.usage?.output_tokens ?? 8;
    reasoningTokens += s.usage?.reasoning_tokens ?? 0;
  }
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
  };
}

function measureRound(
  phase: AuditRoundUsage["phase"],
  planned: number,
  samples: readonly ProbeSample[],
  requests: number,
  cancelled = false
): AuditRoundUsage {
  return {
    phase, planned, requests, cancelled,
    responses: samples.length,
    valid: samples.filter((s) => s.parsed.status === "valid").length,
    ...computeUsageSummary(samples),
  };
}

export function summarizeAuditRounds(rounds: readonly AuditRoundUsage[]) {
  const totals = { planned: 0, requests: 0, responses: 0, valid: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  for (const round of rounds) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += round[key];
  }
  return totals;
}

function mergeSampleLists(
  previous: readonly ProbeSample[],
  incoming: readonly ProbeSample[]
): ProbeSample[] {
  if (previous.length === 0) return [...incoming];
  const byKey = new Map<string, ProbeSample>();
  for (const s of previous) {
    byKey.set(s.trial_key, s);
  }
  for (const s of incoming) {
    byKey.set(s.trial_key, s);
  }
  return Array.from(byKey.values());
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function resolveBrowserTarget(
  raw: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    protocol?: ApiProtocol;
    accountId?: string;
    foldSystemIntoUser?: boolean;
    reasoningMode?: ReasoningMode;
    extraHeaders?: Record<string, string>;
  },
  transport: TransportMode
): CollectorTarget {
  const baseUrl = (raw.baseUrl ?? "").trim();
  const model = (raw.model ?? "").trim();
  const accountId = raw.accountId?.trim() || undefined;
  const apiKey = raw.apiKey?.trim() || undefined;
  const protocolRaw: ApiProtocol = raw.protocol ?? "auto";
  const extraHeaders = sanitizeExtraHeaders(raw.extraHeaders);

  if (!model || (!baseUrl && !accountId)) {
    throw new Error("Missing required `baseUrl` or `model`");
  }

  try {
    const normalizedProto = normalizeProtocol(protocolRaw, baseUrl, model);
    const fullUrl = buildEndpointUrl(baseUrl, normalizedProto, model, accountId ?? "");
    // Direct browser mode supports loopback/LAN (Local Network Access); Relay mode requires public targets
    assertSafeEndpointUrl(fullUrl, {
      allowLoopback: transport === "direct",
      allowPrivateNetwork: transport === "direct",
    });
    if (shouldAutoFallbackAnthropicToChat(protocolRaw, baseUrl, model)) {
      const fallbackUrl = buildEndpointUrl(baseUrl, "openai-chat", model, accountId ?? "");
      assertSafeEndpointUrl(fallbackUrl, {
        allowLoopback: transport === "direct",
        allowPrivateNetwork: transport === "direct",
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid target endpoint configuration";
    throw new Error(redactSecrets(msg, [apiKey, accountId, ...collectHeaderSecrets(extraHeaders)]));
  }

  return {
    baseUrl,
    apiKey,
    model,
    protocol: protocolRaw,
    accountId,
    ...(raw.foldSystemIntoUser ? { foldSystemIntoUser: true } : {}),
    ...(raw.reasoningMode ? { reasoningMode: raw.reasoningMode } : {}),
    ...(extraHeaders ? { extraHeaders } : {}),
  };
}

export async function getLibrary(): Promise<{
  models: LibraryModelSummary[];
  customCount: number;
}> {
  const { library, customCount } = await getMergedBrowserLibrary();
  return {
    models: library.models.map(summarizeLibraryModel),
    customCount,
  };
}

export async function getLibraryDetail(id: string): Promise<ReferenceModel> {
  const trimmed = id.trim();
  if (!trimmed) {
    throw new Error("Missing `id` parameter");
  }
  const { library } = await getMergedBrowserLibrary();
  const found = resolveReferenceModel(library, trimmed);
  if (!found) {
    throw new Error(`Model not found: ${trimmed}`);
  }
  return found;
}

export async function getDemos(): Promise<{ scenarios: DemoScenarioSummary[] }> {
  const demos = await loadDemoScenarios();
  return {
    scenarios: demos.scenarios.map(({ stage1Samples, stage2Samples, ...meta }) => ({
      ...meta,
    })),
  };
}

export async function getPrompts(): Promise<PromptsBatteryData> {
  return loadPrompts();
}

export async function getThresholds(): Promise<ThresholdsData> {
  return loadThresholds();
}

function assertSufficientBaselineModel(refModel: ReferenceModel): void {
  const allCells = [
    ...Object.values(refModel.cells ?? {}),
    ...Object.values(refModel.implicitCells ?? {}),
  ];
  const validCellCount = allCells.filter((c) => c.rgb.length > 0).length;
  const qualifiedCellCount = allCells.filter((c) => c.rgb.length >= 2).length;
  const totalValidSamples = allCells.reduce((sum, c) => sum + c.rgb.length, 0);
  if (validCellCount < 4 || qualifiedCellCount < 3 || totalValidSamples < 8) {
    throw new Error(
      `Enrollment failed: collected only ${validCellCount} valid prompt group(s), ${qualifiedCellCount} with >= 2 repeats, and ${totalValidSamples} valid color(s) (need at least 4 groups, 3 groups with >= 2 repeats, and 8 valid colors). Baseline not saved.`
    );
  }
}

export async function saveBaseline(
  payload:
    | { model: ReferenceModel }
    | {
        samples: ProbeSample[];
        meta: {
          id: string;
          displayName?: string;
          vendor?: string;
          family?: string;
          sublineage?: string;
          aliases?: string[];
        };
      }
): Promise<{ savedModel: ReferenceModel }> {
  let toSave: ReferenceModel;
  if ("model" in payload && payload.model) {
    toSave = validateBaselineModelOrThrow(payload.model);
  } else if ("samples" in payload && Array.isArray(payload.samples)) {
    const id = payload.meta?.id?.trim() ?? "";
    if (!id) {
      throw new Error("Baseline `meta.id` is required when saving from samples");
    }
    toSave = samplesToReferenceModel(payload.samples, {
      id,
      displayName: payload.meta.displayName,
      vendor: payload.meta.vendor,
      family: payload.meta.family,
      sublineage: payload.meta.sublineage,
      aliases: payload.meta.aliases,
      isCustom: true,
    });
    assertSufficientBaselineModel(toSave);
  } else {
    throw new Error("Request must provide `{ model }` or `{ samples, meta }`");
  }
  const savedModel = saveBrowserCustomBaseline(toSave);
  return { savedModel };
}

export async function deleteBaseline(id: string): Promise<{ ok: boolean }> {
  const deleted = deleteBrowserCustomBaseline(id);
  if (!deleted) {
    throw new Error(`Baseline not found: ${id}`);
  }
  return { ok: true };
}

export async function clearCustomBaselines(): Promise<{ ok: boolean }> {
  clearBrowserCustomBaselines();
  return { ok: true };
}

export async function runDemoStream(
  body: {
    scenarioId: string;
    stage?: 1 | 2;
    instant?: boolean;
    locale: Locale;
    previousSamples?: ProbeSample[];
  },
  callbacks: SseCallbacks<AuditResultPayload>,
  signal?: AbortSignal
): Promise<void> {
  const scenarioId = body.scenarioId.trim();
  if (!scenarioId) {
    throw new Error("Missing `scenarioId`");
  }
  const demos = await loadDemoScenarios();
  if (signal?.aborted) return;
  const scenario = demos.scenarios.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new Error(`Unknown demo scenario: ${scenarioId}`);
  }

  const stage: 1 | 2 = body.stage === 2 ? 2 : 1;
  const instant = Boolean(body.instant);
  const previousSamples = body.previousSamples ?? [];
  const streamSamples = stage === 2 ? scenario.stage2Samples : scenario.stage1Samples;
  const allSamples =
    stage === 2
      ? mergeSampleLists(
          previousSamples.length > 0 ? previousSamples : scenario.stage1Samples,
          scenario.stage2Samples
        )
      : [...scenario.stage1Samples];

  callbacks.onStart?.({
    scenarioId: scenario.id,
    stage,
    claimedModel: scenario.claimedModel,
    total: streamSamples.length,
    totalSamples: allSamples.length,
  });

  const tStart = performance.now();
  let valid = 0;
  let invalid = 0;
  let inTok = 0;
  let outTok = 0;

  try {
    for (let i = 0; i < streamSamples.length; i++) {
      if (signal?.aborted) return;
      const sample = streamSamples[i];
      if (sample.parsed?.status === "valid") valid++;
      else invalid++;
      inTok += sample.usage?.input_tokens ?? 55;
      outTok += sample.usage?.output_tokens ?? 8;

      const progress: CollectorProgress = {
        completed: i + 1,
        total: streamSamples.length,
        valid,
        invalid,
        failed: 0,
        latestSample: sample,
        elapsedMs: Math.round(performance.now() - tStart),
        estimatedInputTokens: inTok,
        estimatedOutputTokens: outTok,
      };
      callbacks.onSample?.({ sample, progress });

      if (!instant && i < streamSamples.length - 1) {
        await sleepAbortable(18, signal);
      }
    }

    if (signal?.aborted) return;
    await yieldToBrowser();
    if (signal?.aborted) return;

    const [{ library }, thresholds] = await Promise.all([
      getMergedBrowserLibrary(),
      loadThresholds(),
    ]);
    if (signal?.aborted) return;

    const demoStage2Calls = scenario.stage2Samples.length;
    const demoStage2Override =
      stage === 1 && demoStage2Calls > 0
        ? {
            preset:
              demoStage2Calls >= 60 && scenario.stage1Samples.length <= 30
                ? ("stage2_confirm" as const)
                : ("stage2" as const),
            mode:
              demoStage2Calls >= 60 && scenario.stage1Samples.length <= 30
                ? ("independent" as const)
                : ("append" as const),
            calls: demoStage2Calls,
          }
        : undefined;

    const report = await verifyEndpoint({
      claimedModel: scenario.claimedModel,
      samples: allSamples,
      locale: body.locale,
      library,
      thresholds,
      stage: stage === 2 ? "stage2" : "stage1",
      ...(stage === 2 ? { stage2Mode: "append" as const } : {}),
      ...(demoStage2Override ? { recommendedStage2Override: demoStage2Override } : {}),
    });
    if (signal?.aborted) return;

    const clouds = buildVerificationPointClouds(report, allSamples, library);
    const usageSummary = computeUsageSummary(allSamples);

    callbacks.onResult?.({
      report,
      samples: allSamples,
      ...clouds,
      usageSummary,
    });
  } catch (err) {
    if (!signal?.aborted) {
      callbacks.onError?.(redactSecrets(err instanceof Error ? err.message : String(err)));
    }
  }
}

export async function runAuditStream(
  body: {
    baseUrl?: string;
    apiKey?: string;
    model: string;
    protocol?: ApiProtocol;
    accountId?: string;
    preset?: ProbePreset;
    refModelId?: string;
    claimedBinding?: "auto" | "manual";
    locale: Locale;
    concurrency?: number;
    previousSamples?: ProbeSample[];
    previousRounds?: AuditRoundUsage[];
    previousPlannedCalls?: number;
    previousFailedCalls?: number;
    /** "independent" scores only the fresh Stage-2 batch (paper protocol); "append" merges onto Stage-1 samples. */
    stage2Mode?: "independent" | "append";
    transport?: TransportMode;
    foldSystemIntoUser?: boolean;
    reasoningMode?: ReasoningMode;
    extraHeaders?: Record<string, string>;
  },
  callbacks: SseCallbacks<AuditResultPayload>,
  signal?: AbortSignal
): Promise<void> {
  const transport: TransportMode = body.transport ?? "relay";
  const resolvedTarget = resolveBrowserTarget(body, transport);
  const model = resolvedTarget.model;
  const previousSamples = body.previousSamples ?? [];
  // Keep Stage 2 consistent with the protocol resolved during Stage 1 when protocol is "auto"
  const prevSampleProto = previousSamples[0]?.protocol;
  const validLockedProtos = new Set([
    "openai-chat",
    "openai-responses",
    "anthropic-messages",
    "cloudflare",
    "cloudflare-gateway",
  ]);
  const target: CollectorTarget =
    (resolvedTarget.protocol ?? "auto") === "auto" &&
    previousSamples.length > 0 &&
    previousSamples[0]?.claimed_model === model &&
    typeof prevSampleProto === "string" &&
    validLockedProtos.has(prevSampleProto)
      ? { ...resolvedTarget, protocol: prevSampleProto as ApiProtocol }
      : resolvedTarget;
  const requestedPreset = (body.preset ?? "").trim();
  if (requestedPreset && !isValidProbePreset(requestedPreset)) {
    throw new Error(
      `Invalid preset "${requestedPreset}". Expected one of: ${VALID_PROBE_PRESETS.join(", ")}.`
    );
  }
  const isStage2Preset =
    requestedPreset === "stage2" ||
    requestedPreset === "stage2_confirm" ||
    requestedPreset === "recommended_stage2" ||
    requestedPreset === "stealth_stage2" ||
    requestedPreset === "standard_stage2" ||
    requestedPreset === "deep_stage2";
  const isStage2 = isStage2Preset || previousSamples.length > 0;
  const effectiveStage2Mode: "independent" | "append" | undefined = isStage2
    ? body.stage2Mode ?? (requestedPreset === "stage2_confirm" ? "independent" : "append")
    : undefined;
  const preset: ProbePreset =
    isStage2 && (!requestedPreset || requestedPreset === "stage2")
      ? resolveStage2Preset(undefined, previousSamples, effectiveStage2Mode ?? "append")
      : ((requestedPreset || "standard") as ProbePreset);
  const rawRefModelId = (body.refModelId ?? "").trim();
  const rawClaimedBinding = body.claimedBinding;
  const concurrency =
    typeof body.concurrency === "number" && Number.isFinite(body.concurrency)
      ? Math.max(1, Math.min(24, Math.floor(body.concurrency)))
      : 6;

  const [promptsBattery, initialLibRes] = await Promise.all([
    loadPrompts(),
    getMergedBrowserLibrary(),
  ]);
  if (signal?.aborted) return;
  const initialBinding = computeBrowserModelBinding(
    initialLibRes.library.models,
    model,
    rawRefModelId,
    rawClaimedBinding
  );
  const initialClaimedModel =
    rawClaimedBinding !== undefined || Boolean(rawRefModelId)
      ? initialBinding.claimedModelId ?? model.trim()
      : model.trim();
  const jobCount = buildProbeJobs(promptsBattery, { preset }).length;

  callbacks.onStart?.({
    claimedModel: initialClaimedModel,
    total: jobCount,
    totalSamples:
      effectiveStage2Mode === "independent" ? jobCount : previousSamples.length + jobCount,
  });

  let firstError: Error | null = null;
  const send = getActiveProbeFetch();
  let requests = 0;
  try {
    const collectRes = await collectProbes({
      target,
      preset,
      concurrency,
      promptsBattery,
      transport,
      customFetch: (input, init) => {
        requests++;
        return send(input, init);
      },
      signal,
      onSample: (sample, progress) => {
        callbacks.onSample?.({ sample, progress });
      },
      onError: (err) => {
        if (!firstError) firstError = err;
      },
    });

    if (signal?.aborted) return;

    if (collectRes.samples.length === 0 && collectRes.failedCount > 0 && firstError) {
      callbacks.onError?.(
        redactSecrets((firstError as Error).message, [
          target.apiKey,
          target.accountId,
          ...collectHeaderSecrets(target.extraHeaders),
        ])
      );
      return;
    }

    await yieldToBrowser();
    if (signal?.aborted) return;

    const isIndependentStage2 = effectiveStage2Mode === "independent";
    const scoredSamples = isIndependentStage2
      ? collectRes.samples
      : mergeSampleLists(previousSamples, collectRes.samples);
    const plannedCalls = isIndependentStage2
      ? collectRes.totalCalls
      : (body.previousPlannedCalls ?? previousSamples.length) + collectRes.totalCalls;
    const failedCalls = isIndependentStage2
      ? collectRes.failedCount
      : (body.previousFailedCalls ?? 0) + collectRes.failedCount;

    const [{ library }, thresholds] = await Promise.all([
      getMergedBrowserLibrary(),
      loadThresholds(),
    ]);
    if (signal?.aborted) return;
    const modelBinding = computeBrowserModelBinding(
      library.models,
      model,
      rawRefModelId,
      rawClaimedBinding
    );
    const effectiveClaimedModel =
      rawClaimedBinding !== undefined || Boolean(rawRefModelId)
        ? modelBinding.claimedModelId ?? model.trim()
        : model.trim();

    const report = await verifyEndpoint({
      claimedModel: effectiveClaimedModel,
      modelBinding,
      samples: scoredSamples,
      plannedCalls,
      failedCalls,
      ...(effectiveStage2Mode ? { stage2Mode: effectiveStage2Mode } : {}),
      locale: body.locale,
      library,
      thresholds,
      stage: isStage2 ? "stage2" : "auto",
    });
    if (signal?.aborted) return;

    const clouds = buildVerificationPointClouds(report, scoredSamples, library);
    const usageSummary =
      !isIndependentStage2 && previousSamples.length > 0
        ? computeUsageSummary(scoredSamples)
        : collectRes.usageSummary;

    callbacks.onResult?.({
      report,
      samples: scoredSamples,
      rounds: [
        ...(body.previousRounds ?? []),
        measureRound(isStage2 ? "stage2" : "stage1", collectRes.totalCalls, collectRes.samples, requests),
      ],
      ...(isIndependentStage2 && previousSamples.length > 0
        ? { stage1Samples: previousSamples }
        : {}),
      ...clouds,
      usageSummary,
      protocolUsed: collectRes.protocolUsed,
    });
  } catch (err) {
    if (!signal?.aborted) {
      callbacks.onError?.(
        redactSecrets(err instanceof Error ? err.message : String(err), [
          target.apiKey,
          target.accountId,
          ...collectHeaderSecrets(target.extraHeaders),
        ])
      );
    }
  }
}

export async function runCompareStream(
  body: {
    endpointA: {
      baseUrl?: string;
      apiKey?: string;
      model: string;
      protocol?: ApiProtocol;
      accountId?: string;
      reasoningMode?: ReasoningMode;
      extraHeaders?: Record<string, string>;
    };
    endpointB: {
      baseUrl?: string;
      apiKey?: string;
      model: string;
      protocol?: ApiProtocol;
      accountId?: string;
      reasoningMode?: ReasoningMode;
      extraHeaders?: Record<string, string>;
    };
    preset: ProbePreset;
    compareMode?: CompareMode;
    locale: Locale;
    concurrency?: number;
    transport?: TransportMode;
  },
  callbacks: SseCallbacks<CompareResultPayload>,
  signal?: AbortSignal
): Promise<void> {
  const transport: TransportMode = body.transport ?? "relay";
  const targetA = resolveBrowserTarget(body.endpointA, transport);
  const targetB = resolveBrowserTarget(body.endpointB, transport);

  const presetCandidate = (body.preset ?? "standard").trim();
  if (!isValidProbePreset(presetCandidate)) {
    throw new Error(
      `Invalid preset "${presetCandidate}". Expected one of: ${VALID_PROBE_PRESETS.join(", ")}.`
    );
  }
  const preset: ProbePreset = presetCandidate;
  const concurrency =
    typeof body.concurrency === "number" && Number.isFinite(body.concurrency)
      ? Math.max(1, Math.min(24, Math.floor(body.concurrency)))
      : 6;

  const promptsBattery = await loadPrompts();
  if (signal?.aborted) return;
  const useCrossDeep20x6 = body.compareMode === "cross_provider" && preset === "deep";
  const scheduleOverrides = useCrossDeep20x6
    ? { languages: ["en", "zh"] as ("en" | "zh")[], repsT1: 6 }
    : {};
  const jobCount = buildProbeJobs(promptsBattery, { preset, ...scheduleOverrides }).length;

  callbacks.onStart?.({
    total: jobCount * 2,
    totalPerSide: jobCount,
  });

  let errA: Error | null = null;
  let errB: Error | null = null;
  try {
    const [resA, resB, thresholds] = await Promise.all([
      collectProbes({
        target: targetA,
        preset,
        ...scheduleOverrides,
        concurrency,
        promptsBattery,
        transport,
        customFetch: customProbeFetch,
        signal,
        onSample: (sample, progress) => {
          callbacks.onSample?.({ side: "A", sample, progress });
        },
        onError: (err) => {
          if (!errA) errA = err;
        },
      }),
      collectProbes({
        target: targetB,
        preset,
        ...scheduleOverrides,
        concurrency,
        promptsBattery,
        transport,
        customFetch: customProbeFetch,
        signal,
        onSample: (sample, progress) => {
          callbacks.onSample?.({ side: "B", sample, progress });
        },
        onError: (err) => {
          if (!errB) errB = err;
        },
      }),
      loadThresholds(),
    ]);

    if (signal?.aborted) return;

    if (
      (resA.samples.length === 0 && resA.failedCount > 0) ||
      (resB.samples.length === 0 && resB.failedCount > 0)
    ) {
      const rawMsg =
        resA.samples.length === 0 && errA
          ? `[A] ${(errA as Error).message}`
          : `[B] ${((errB ?? errA) as Error | null)?.message ?? "Compare endpoint request failed"}`;
      callbacks.onError?.(
        redactSecrets(rawMsg, [
          targetA.apiKey,
          targetA.accountId,
          ...collectHeaderSecrets(targetA.extraHeaders),
          targetB.apiKey,
          targetB.accountId,
          ...collectHeaderSecrets(targetB.extraHeaders),
        ])
      );
      return;
    }

    await yieldToBrowser();
    if (signal?.aborted) return;

    const report = await compareEndpoints({
      samplesA: resA.samples,
      samplesB: resB.samples,
      compareMode: body.compareMode ?? "same_gateway",
      plannedCallsA: resA.totalCalls,
      failedCallsA: resA.failedCount,
      plannedCallsB: resB.totalCalls,
      failedCallsB: resB.failedCount,
      locale: body.locale,
      thresholds,
    });
    if (signal?.aborted) return;

    const cellsA = groupSamplesByCell(resA.samples, 1.0);
    const cellsB = groupSamplesByCell(resB.samples, 1.0);
    const sharedKeys = Object.keys(cellsA)
      .filter((ck) => ck in cellsB && cellsA[ck].n_valid > 0 && cellsB[ck].n_valid > 0)
      .sort();
    const pointsAByCell: PointCloudMap = {};
    const pointsBByCell: PointCloudMap = {};
    const cellDistancesByCell: Record<string, number> = {};
    for (const ck of sharedKeys) {
      pointsAByCell[ck] = cellsA[ck].rgb_arr;
      pointsBByCell[ck] = cellsB[ck].rgb_arr;
      cellDistancesByCell[ck] = Number(
        computeCellDistance(cellsA[ck], cellsB[ck]).energy_reg.toFixed(6)
      );
    }

    callbacks.onResult?.({
      report,
      samplesA: resA.samples,
      samplesB: resB.samples,
      pointsAByCell,
      pointsBByCell,
      cellDistancesByCell,
      usageA: resA.usageSummary,
      usageB: resB.usageSummary,
      protocolUsedA: resA.protocolUsed,
      protocolUsedB: resB.protocolUsed,
    });
  } catch (err) {
    if (!signal?.aborted) {
      callbacks.onError?.(
        redactSecrets(err instanceof Error ? err.message : String(err), [
          targetA.apiKey,
          targetA.accountId,
          ...collectHeaderSecrets(targetA.extraHeaders),
          targetB.apiKey,
          targetB.accountId,
          ...collectHeaderSecrets(targetB.extraHeaders),
        ])
      );
    }
  }
}

export async function runEnrollStream(
  body: {
    baseUrl?: string;
    apiKey?: string;
    model: string;
    protocol?: ApiProtocol;
    accountId?: string;
    extraHeaders?: Record<string, string>;
    id: string;
    displayName?: string;
    vendor?: string;
    family?: string;
    preset?: ProbePreset;
    locale: Locale;
    concurrency?: number;
    transport?: TransportMode;
  },
  callbacks: SseCallbacks<EnrollResultPayload>,
  signal?: AbortSignal
): Promise<void> {
  const transport: TransportMode = body.transport ?? "relay";
  const target = resolveBrowserTarget(body, transport);
  const id = body.id.trim();
  if (!id) {
    throw new Error("Missing required `id`");
  }

  const presetCandidate = (body.preset ?? "standard").trim();
  if (!isValidProbePreset(presetCandidate)) {
    throw new Error(
      `Invalid preset "${presetCandidate}". Expected one of: ${VALID_PROBE_PRESETS.join(", ")}.`
    );
  }
  const preset: ProbePreset = presetCandidate;
  const concurrency =
    typeof body.concurrency === "number" && Number.isFinite(body.concurrency)
      ? Math.max(1, Math.min(24, Math.floor(body.concurrency)))
      : 6;

  const promptsBattery = await loadPrompts();
  if (signal?.aborted) return;
  const jobCount = buildProbeJobs(promptsBattery, { preset }).length;

  callbacks.onStart?.({
    total: jobCount,
  });

  let firstError: Error | null = null;
  try {
    const collectRes = await collectProbes({
      target,
      preset,
      concurrency,
      promptsBattery,
      transport,
      customFetch: customProbeFetch,
      signal,
      onSample: (sample, progress) => {
        callbacks.onSample?.({ sample, progress });
      },
      onError: (err) => {
        if (!firstError) firstError = err;
      },
    });

    if (signal?.aborted) return;

    if (collectRes.samples.length === 0 && collectRes.failedCount > 0 && firstError) {
      callbacks.onError?.(
        redactSecrets((firstError as Error).message, [
          target.apiKey,
          target.accountId,
          ...collectHeaderSecrets(target.extraHeaders),
        ])
      );
      return;
    }

    const refModel = samplesToReferenceModel(collectRes.samples, {
      id,
      displayName: body.displayName,
      vendor: body.vendor,
      family: body.family,
      aliases: [target.model],
      isCustom: true,
    });

    try {
      assertSufficientBaselineModel(refModel);
    } catch (err) {
      callbacks.onError?.(err instanceof Error ? err.message : String(err));
      return;
    }

    const savedModel = saveBrowserCustomBaseline(refModel);
    callbacks.onResult?.({
      savedModel,
      samples: collectRes.samples,
      usageSummary: collectRes.usageSummary,
    });
  } catch (err) {
    if (!signal?.aborted) {
      callbacks.onError?.(
        redactSecrets(err instanceof Error ? err.message : String(err), [
          target.apiKey,
          target.accountId,
          ...collectHeaderSecrets(target.extraHeaders),
        ])
      );
    }
  }
}

export async function reanalyzeVerify(body: {
  kind: "verify";
  samples: readonly ProbeSample[];
  claimedModel: string;
  requestModelId?: string;
  refModelId?: string;
  claimedBinding?: "auto" | "manual";
  stageUsed?: "stage1" | "stage2" | "custom";
  stage2Mode?: "independent" | "append";
  recommendedStage2Override?: import("../core/types.js").Stage2Recommendation;
  plannedCalls?: number;
  failedCalls?: number;
  includeClouds?: boolean;
  locale: Locale;
}): Promise<{
  report: VerificationReport;
  targetModelId?: string | null;
  referencePointsByCell?: PointCloudMap;
  queryPointsByCell?: PointCloudMap;
  cellDistancesByCell?: Record<string, number>;
  topCandidatePointsByCell?: PointCloudMap;
  topCandidateCellDistancesByCell?: Record<string, number>;
}> {
  const refModelId = (body.refModelId ?? "").trim();
  const rawClaimedInput = body.claimedModel.trim();
  const requestModelId = (body.requestModelId ?? "").trim() || rawClaimedInput || refModelId;
  if (!requestModelId && !refModelId) {
    throw new Error("Missing `claimedModel` or `refModelId`");
  }
  const stage: "stage1" | "stage2" = body.stageUsed === "stage2" ? "stage2" : "stage1";
  const [{ library }, thresholds] = await Promise.all([
    getMergedBrowserLibrary(),
    loadThresholds(),
  ]);
  const hasExplicitBindingContext =
    body.claimedBinding !== undefined || typeof body.requestModelId === "string";
  const modelBinding = hasExplicitBindingContext
    ? computeBrowserModelBinding(
        library.models,
        requestModelId,
        refModelId,
        body.claimedBinding
      )
    : undefined;
  const claimedModel = modelBinding
    ? modelBinding.claimedModelId ?? requestModelId
    : refModelId || rawClaimedInput;
  const report = await verifyEndpoint({
    claimedModel,
    ...(modelBinding ? { modelBinding } : {}),
    samples: body.samples,
    ...(body.plannedCalls != null ? { plannedCalls: body.plannedCalls } : {}),
    ...(body.failedCalls != null ? { failedCalls: body.failedCalls } : {}),
    ...(body.stage2Mode ? { stage2Mode: body.stage2Mode } : {}),
    ...(body.recommendedStage2Override
      ? { recommendedStage2Override: body.recommendedStage2Override }
      : {}),
    locale: body.locale,
    library,
    thresholds,
    stage,
  });
  if (body.includeClouds) {
    return { report, ...buildVerificationPointClouds(report, body.samples, library) };
  }
  return { report };
}

export async function reanalyzeCompare(body: {
  kind: "compare";
  samplesA: readonly ProbeSample[];
  samplesB: readonly ProbeSample[];
  compareMode?: CompareMode;
  plannedCallsA?: number;
  failedCallsA?: number;
  plannedCallsB?: number;
  failedCallsB?: number;
  locale: Locale;
}): Promise<{ report: CompareReport }> {
  const thresholds = await loadThresholds();
  const report = await compareEndpoints({
    samplesA: body.samplesA,
    samplesB: body.samplesB,
    compareMode: body.compareMode ?? "same_gateway",
    ...(body.plannedCallsA != null ? { plannedCallsA: body.plannedCallsA } : {}),
    ...(body.failedCallsA != null ? { failedCallsA: body.failedCallsA } : {}),
    ...(body.plannedCallsB != null ? { plannedCallsB: body.plannedCallsB } : {}),
    ...(body.failedCallsB != null ? { failedCallsB: body.failedCallsB } : {}),
    locale: body.locale,
    thresholds,
  });
  return { report };
}

export async function runThinkingSignatureCheck(
  body: {
    baseUrl?: string;
    apiKey?: string;
    model: string;
    protocol?: ApiProtocol;
    accountId?: string;
    extraHeaders?: Record<string, string>;
    transport?: TransportMode;
  },
  signal?: AbortSignal
): Promise<ThinkingSignatureCheckResult> {
  const transport: TransportMode = body.transport ?? "relay";
  const target = resolveBrowserTarget(body, transport);
  return verifyEndpointThinkingSignature(target, {
    transport,
    customFetch: customProbeFetch,
    signal,
  });
}

export async function runCrossSignatureCheck(
  body: {
    source: {
      baseUrl?: string;
      apiKey?: string;
      model: string;
      protocol?: ApiProtocol;
      accountId?: string;
      extraHeaders?: Record<string, string>;
    };
    verifier: {
      baseUrl?: string;
      apiKey?: string;
      model: string;
      protocol?: ApiProtocol;
      accountId?: string;
      extraHeaders?: Record<string, string>;
    };
    transport?: TransportMode;
  },
  signal?: AbortSignal
): Promise<CrossSignatureCheckResult> {
  const transport: TransportMode = body.transport ?? "relay";
  const sourceTarget = resolveBrowserTarget(body.source, transport);
  const verifierTarget = resolveBrowserTarget(body.verifier, transport);
  return crossVerifyThinkingSignature(sourceTarget, verifierTarget, {
    transport,
    customFetch: customProbeFetch,
    signal,
  });
}

/**
 * Run the 15-call Post-Match Blind Confirmation & Bimodality Check via Cloudflare Worker
 * `/api/confirm-probe` (Option 2a: Edge Relay only, 0 bytes of prompt plaintext in client JS).
 */
export async function runBlindConfirmationAudit(
  body: {
    baseUrl?: string;
    apiKey?: string;
    model: string;
    claimedModel: string;
    protocol?: ApiProtocol;
    accountId?: string;
    extraHeaders?: Record<string, string>;
    foldSystemIntoUser?: boolean;
    reasoningMode?: ReasoningMode;
    reasoningProfileUsed?: "standard" | "cot_low";
    mainSamples: readonly ProbeSample[];
    concurrency?: number;
    onProgress?: (completed: number, total: number) => void;
  },
  signal?: AbortSignal
): Promise<{
  report: ConfirmationReport;
  usage: AuditRoundUsage;
  packMode: "private_secret" | "fallback_stub" | "local_private_pack";
  epochId: string | null;
}> {
  const [{ library }, thresholds] = await Promise.all([
    getMergedBrowserLibrary(),
    loadThresholds(),
  ]);
  const isMainStealth = body.mainSamples.some((s) => String(s.task_id || "").startsWith("imp_"));
  const observedCotRate =
    body.mainSamples.length > 0
      ? body.mainSamples.filter(
          (s) =>
            s.anthropic_telemetry?.has_thinking_block ||
            (s.usage?.reasoning_tokens ?? 0) > 0 ||
            s.parsed?.has_reasoning_trace
        ).length / body.mainSamples.length
      : 0;
  // Align strictly with main report's chosen profile instead of drifting at an arbitrary 0.4 cutoff
  const preferCot = body.reasoningProfileUsed
    ? body.reasoningProfileUsed === "cot_low"
    : observedCotRate > 0.5;

  // Plan A: Prefer zero-drift `implicit_css` Stealth confirmation (5 cells x 3 reps = 15 calls)
  // whenever the claimed model has >=4 valid Stealth anchors in the reference library, even if
  // the main scan ran Quick/Standard/Deep. This eliminates standard short-prompt phrasing drift
  // AND penetrates relays that selectively hijack or color-steer canonical standard prompts.
  // When a model lacks Stealth anchors, fall back to same-suite `standard` strictly restricted
  // to the languages and tasks actually present in `mainSamples` (fixing Quick EN-only mismatch).
  const mainValidEnZh = body.mainSamples.filter(
    (s) => s.parsed?.status === "valid" && (s.lang === "en" || s.lang === "zh")
  );
  const mainTaskIds = new Set(mainValidEnZh.map((s) => s.task_id));
  const mainLangs = Array.from(
    new Set(mainValidEnZh.map((s) => s.lang as "en" | "zh"))
  );
  const effectiveMainLangs: ("en" | "zh")[] = mainLangs.length > 0 ? mainLangs : ["en", "zh"];

  const stealthPlan = selectConfirmationCells(body.claimedModel, library, {
    suite: "implicit_css",
    cellCount: 5,
    repsPerCell: 3,
    languages: isMainStealth ? effectiveMainLangs : ["en", "zh"],
    preferCot,
    ...(isMainStealth && mainTaskIds.size >= 4 ? { availableTaskIds: mainTaskIds } : {}),
  });

  const useStealthConfirmation = stealthPlan.length >= 4;
  const plan = useStealthConfirmation
    ? stealthPlan
    : selectConfirmationCells(body.claimedModel, library, {
        suite: "standard",
        cellCount: 5,
        repsPerCell: 3,
        languages: effectiveMainLangs,
        preferCot,
        ...(mainTaskIds.size >= 4 ? { availableTaskIds: mainTaskIds } : {}),
      });

  const baseTarget = resolveBrowserTarget(body, "relay");
  const isUpperThink = body.reasoningMode === "max" || body.reasoningMode === "xhigh";
  const target = {
    ...baseTarget,
    ...(body.foldSystemIntoUser ? { foldSystemIntoUser: true } : {}),
    ...(body.reasoningMode ? { reasoningMode: body.reasoningMode } : {}),
    maxTokens: isUpperThink
      ? 4096
      : useStealthConfirmation
        ? 1024
        : preferCot
          ? 512
          : 128,
  };

  if (plan.length < 2) {
    const emptyReport = evaluateConfirmationBimodality({
      mainSamples: body.mainSamples,
      confirmSamples: [],
      claimedModel: body.claimedModel,
      library,
      thresholds,
      selectedPlan: plan,
      preferCot,
    });
    return {
      report: emptyReport,
      usage: measureRound("confirmation", 0, [], 0),
      packMode: "fallback_stub",
      epochId: null,
    };
  }

  const send = getActiveProbeFetch();
  let requests = 0;
  body.onProgress?.(0, plan.reduce((total, cell) => total + cell.reps, 0));
  const collected = await collectBlindConfirmationProbes({
    target,
    plan,
    confirmEndpoint: "/api/confirm-probe",
    concurrency: body.concurrency ?? 3,
    jitterMs: 120,
    customFetch: (input, init) => {
      requests++;
      return send(input, init);
    },
    signal,
    onProgress: body.onProgress,
  });

  const report = evaluateConfirmationBimodality({
    mainSamples: body.mainSamples,
    confirmSamples: collected.samples,
    claimedModel: body.claimedModel,
    library,
    thresholds,
    selectedPlan: plan,
    preferCot,
  });

  return {
    report,
    usage: measureRound("confirmation", collected.totalPlanned, collected.samples, requests, signal?.aborted),
    packMode: collected.packMode,
    epochId: collected.epochId,
  };
}
