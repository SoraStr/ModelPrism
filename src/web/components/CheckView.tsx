import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  extraHeadersToRows,
  rowsToExtraHeaders,
  type CustomHeaderRow,
} from "../../core/customHeaders.js";
import { supportsAnthropicThinkingSignature } from "../../core/collector.js";
import {
  SELECTABLE_PROTOCOLS,
  formatModelDisplayLabel,
  formatProtocolLabel,
} from "../../core/i18n.js";
import {
  autoBindClaimedModel,
  formatBindingLabel,
  isDeepSeekV41FlashVariant,
  resolveModelBinding,
  type ModelBinding,
} from "../../core/modelBinding.js";
import type { ConfirmationReport } from "../../core/confirmation.js";
import { hasMergedGptTiers } from "../utils/libraryGroups.js";
import { finishAudit } from "../auditFlow.js";
import { getPresetScheduleSpec } from "../../core/prompts.js";
import { applySignatureCheckToReport } from "../../core/verdict.js";
import type {
  ApiProtocol,
  Locale,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  ReferenceModel,
  ThinkingSignatureCheckResult,
  TransportMode,
} from "../../core/types.js";
import {
  getLibraryDetail,
  reanalyzeVerify,
  runAuditStream,
  runBlindConfirmationAudit,
  runDemoStream,
  runThinkingSignatureCheck,
  saveBaseline,
  summarizeAuditRounds,
} from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import { Select } from "./Select.js";
import type {
  DiscoveredModelEntry,
  EasyInjectedAudit,
  EasyModelOutcome,
  EasyScenario,
  EasySingleSuspicion,
} from "../easy/types.js";
import {
  classifyDiscoveredModels,
  discoverEndpointModels,
  pickRecommendedModels,
} from "../easy/modelDiscovery.js";
import {
  MAX_EASY_BATCH_MODELS,
  buildEasySiteExportPayload,
  evaluateSuspicionChecklist,
} from "../easy/planBuilder.js";
import {
  buildUnifiedBatchPlan,
  executeBatchModelPlan,
} from "../easy/runBatchModel.js";
import { EasyReportView } from "./EasyReportView.js";
import { BatchModelPicker } from "./shared/BatchModelPicker.js";
import type {
  AuditResultPayload,
  DemoScenarioSummary,
  DetectMode,
  LibraryModelSummary,
  PointCloudMap,
  ThemePreference,
} from "../types.js";
import { renderMidifiedText, rgb255ToHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { LiveSpectrometer } from "./LiveSpectrometer.js";
import { MatchRanking } from "./MatchRanking.js";
import { ProofSheet, type FactEntry } from "./ProofSheet.js";
import { DistanceReadoutTable } from "./SwatchBook.js";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconCircleCheck,
  IconDownload,
  IconInfo,
  IconPlay,
  IconRoute,
  IconScanLine,
  IconShield,
  IconSliders,
  VendorIcon,
} from "./shared/BrandIcons.js";
import {
  DeepInspectionPanel,
  type DeepInspectionTab,
} from "./shared/DeepInspectionPanel.js";
import {
  DEMO_SHORT_EN,
  DEMO_SHORT_ZH,
  DaylightSetupShell,
  DetectModeSwitcher,
} from "./shared/DaylightSetupShell.js";
import { SpectrumRibbon } from "./shared/SpectrumRibbon.js";
import {
  ALL_PROVIDER_KEYS,
  ApiKeyInput,
  CloseIcon,
  ColophonFooter,
  CustomHeadersEditor,
  EndpointHttpHint,
  matchProviderPresetByUrl,
  PROVIDER_PRESETS,
  type ProviderKey,
} from "./shared/FormControls.js";

interface CheckViewProps {
  libraryModels: readonly LibraryModelSummary[];
  demos: readonly DemoScenarioSummary[];
  prompts: PromptsBatteryData | null;
  locale: Locale;
  theme: ThemePreference;
  concurrency: number;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  prefillModel: string | null;
  onPrefillConsumed: () => void;
  onInspectModel: (id: string) => void;
  onActiveSwatchesChange?: (swatches: string[]) => void;
  strings: WebStrings;
  onAnnounce: (msg: string) => void;
  onBaselineSaved: (model: ReferenceModel) => void;
  injectedAudit?: EasyInjectedAudit | null;
  onOpenLibrary?: () => void;
  onOpenBatch?: () => void;
  onOpenSettings?: () => void;
  demoTrigger?: { id: string; token: number } | null;
  detectMode?: DetectMode;
  onDetectModeChange?: (next: DetectMode) => void;
  homeResetToken?: number;
}

function estimateStage2Calls(
  samples: readonly ProbeSample[],
  mode: "independent" | "append" = "independent"
): number {
  if (samples.length === 0) return mode === "independent" ? 60 : 30;
  const hasImp = samples.some((s) => String(s.task_id || "").startsWith("imp_"));
  const hasStd = samples.some((s) => !String(s.task_id || "").startsWith("imp_"));
  if (hasImp && hasStd) return 72;
  if (hasImp) return 32;
  const langs = new Set(samples.map((s) => String(s.lang || "").toLowerCase()));
  if (langs.has("ru") || langs.has("ar")) return 120;
  if (langs.has("zh")) return 60;
  return mode === "independent" ? 60 : 30;
}

function isQuick10CellSamples(samples: readonly ProbeSample[]): boolean {
  if (samples.length === 0) return true;
  if (samples.some((s) => String(s.task_id || "").startsWith("imp_"))) return false;
  const langs = new Set(samples.map((s) => String(s.lang || "").toLowerCase()));
  return !langs.has("zh") && !langs.has("ru") && !langs.has("ar");
}

function modelCellsToPointCloud(
  refModel: ReferenceModel | null,
  mode: "standard" | "implicit" | "both"
): PointCloudMap {
  if (!refModel) return {};
  const hasImp = Boolean(refModel.implicitCells && Object.keys(refModel.implicitCells).length > 0);
  const hasStd = Object.keys(refModel.cells).length > 0;
  const source =
    mode === "both"
      ? { ...refModel.cells, ...(refModel.implicitCells ?? {}) }
      : mode === "implicit" && hasImp
        ? refModel.implicitCells!
        : hasStd
          ? refModel.cells
          : refModel.implicitCells ?? {};
  const scale = 100 / 255;
  const out: PointCloudMap = {};
  for (const [ck, cell] of Object.entries(source)) {
    out[ck] = cell.rgb.map(([r, g, b]) => [r * scale, g * scale, b * scale]);
  }
  return out;
}

function shortModelId(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

function describeConfirmation(report: ConfirmationReport): string {
  if (report.verdict === "insufficient_data") return "Insufficient samples for a decision.";
  const outcome = {
    confirmed_unimodal: "No significant split detected.",
    inconclusive_drift: "Drift observed. Further review needed.",
    bimodal_evasion_detected: "Inconsistent behavior detected. Check the evidence before attributing a cause.",
  }[report.verdict];
  return `${outcome} Main score ${report.claimedMainScore ?? "n/a"}, blind score ${report.claimedConfirmScore ?? "n/a"}.`;
}

export const CheckView: React.FC<CheckViewProps> = ({
  libraryModels,
  demos,
  prompts,
  locale,
  theme,
  concurrency,
  transport,
  onTransportChange,
  prefillModel,
  onPrefillConsumed,
  onInspectModel,
  onActiveSwatchesChange,
  strings,
  onAnnounce,
  onBaselineSaved,
  injectedAudit,
  onOpenLibrary,
  onOpenBatch,
  demoTrigger,
  detectMode = "single",
  onDetectModeChange,
  homeResetToken = 0,
}) => {
  const [showSetup, setShowSetup] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const [provider, setProvider] = useState<ProviderKey>("openrouter");
  const [baseUrl, setBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("claude-sonnet-5");
  const [modelUserEdited, setModelUserEdited] = useState(false);
  const [claimedId, setClaimedId] = useState("anthropic/claude-sonnet-5");
  const [claimedManual, setClaimedManual] = useState(false);
  const [protocol, setProtocol] = useState<ApiProtocol>("auto");
  const [preset, setPreset] = useState<ProbePreset>("standard");
  const [autoStage2, setAutoStage2] = useState(true);
  const [autoBlind, setAutoBlind] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [customHeaders, setCustomHeaders] = useState<CustomHeaderRow[]>([]);

  const [urlError, setUrlError] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [urlInvalid, setUrlInvalid] = useState(false);
  const [modelInvalid, setModelInvalid] = useState(false);

  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [samples, setSamples] = useState<ProbeSample[]>([]);
  const [totalCalls, setTotalCalls] = useState(72);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [estTokens, setEstTokens] = useState(0);
  const [result, setResult] = useState<AuditResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [deepTab, setDeepTab] = useState<DeepInspectionTab>("space");
  const [baselineSaved, setBaselineSaved] = useState(false);
  const [previewRefModel, setPreviewRefModel] = useState<ReferenceModel | null>(null);
  const [aborted, setAborted] = useState(false);
  const [foldSystemIntoUser, setFoldSystemIntoUser] = useState(false);
  const [sigCheckRunning, setSigCheckRunning] = useState(false);
  const [sigCheckResult, setSigCheckResult] = useState<ThinkingSignatureCheckResult | null>(null);
  const [confirmRunning, setConfirmRunning] = useState(false);
  const [confirmProgress, setConfirmProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirmResult, setConfirmResult] = useState<ConfirmationReport | null>(null);

  // Unified Endpoint Discovery & Multi-Model Batch Scan state
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModelEntry[]>([]);
  const [manualBatchModels, setManualBatchModels] = useState<DiscoveredModelEntry[]>([]);
  const [batchModels, setBatchModels] = useState<string[]>([]);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState<string | null>(null);
  const [batchIncludeStealth, setBatchIncludeStealth] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchAborted, setBatchAborted] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState("");
  const [batchProgressCurrent, setBatchProgressCurrent] = useState(0);
  const [batchProgressTotal, setBatchProgressTotal] = useState(0);
  const [batchOutcomes, setBatchOutcomes] = useState<EasyModelOutcome[]>([]);
  const [batchPlannedIds, setBatchPlannedIds] = useState<string[] | null>(null);
  const [batchPlannedCalls, setBatchPlannedCalls] = useState<Record<string, number>>({});
  const [showBatchReport, setShowBatchReport] = useState(false);
  const [fromBatchDrilldown, setFromBatchDrilldown] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const discoverAbortRef = useRef<AbortController | null>(null);
  const batchRunSeqRef = useRef(0);
  const sigCheckAbortRef = useRef<AbortController | null>(null);
  const sigCheckSeqRef = useRef(0);
  const confirmAbortRef = useRef<AbortController | null>(null);
  const confirmSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  const railFormRef = useRef<HTMLFormElement | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const deepSecRef = useRef<HTMLElement | null>(null);
  const refDetailCache = useRef<Map<string, ReferenceModel>>(new Map());
  const lastInjectedTokenRef = useRef<number | null>(null);
  const lastDemoTokenRef = useRef<number | null>(null);
  const lastHomeTokenRef = useRef<number>(homeResetToken);
  const runDemoRef = useRef<(scenarioId: string, stage?: 1 | 2) => Promise<void>>(async () => {});

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      batchAbortRef.current?.abort();
      discoverAbortRef.current?.abort();
      sigCheckAbortRef.current?.abort();
      confirmAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    refDetailCache.current.clear();
  }, [libraryModels]);

  // The stop button carries an "ESC" hint, so Escape must actually stop the run.
  // A modal dialog on top owns Escape (it closes the dialog instead).
  useEffect(() => {
    if (!running && !confirmRunning && !batchRunning) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (batchRunning) batchAbortRef.current?.abort();
      else if (confirmRunning) confirmAbortRef.current?.abort();
      else abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running, confirmRunning, batchRunning]);

  useEffect(() => {
    if (!injectedAudit || lastInjectedTokenRef.current === injectedAudit.token) return;
    lastInjectedTokenRef.current = injectedAudit.token;
    runSeqRef.current += 1;
    sigCheckSeqRef.current += 1;
    confirmSeqRef.current += 1;
    abortRef.current?.abort();
    sigCheckAbortRef.current?.abort();
    confirmAbortRef.current?.abort();
    const ctx = injectedAudit.endpointContext;
    setRunning(false);
    setSigCheckRunning(false);
    setSigCheckResult(null);
    setConfirmRunning(false);
    setConfirmProgress(null);
    setConfirmResult(null);
    setActiveDemoId(ctx.demoId ?? null);
    if (!ctx.demoId) {
      setProvider("custom");
      if (ctx.baseUrl) setBaseUrl(ctx.baseUrl);
    }
    setApiKey(ctx.apiKey);
    setModel(ctx.requestModelId);
    setModelUserEdited(true);
    setClaimedId(ctx.claimedModelId);
    setClaimedManual(!ctx.claimedModelId);
    setProtocol(ctx.protocol);
    setPreset(ctx.preset === "quick" ? "standard" : ctx.preset);
    setCustomHeaders(extraHeadersToRows(ctx.extraHeaders));
    onTransportChange(ctx.transport);
    setUrlInvalid(false);
    setUrlError(null);
    setModelInvalid(false);
    setModelError(null);
    setAborted(false);
    setErrorMsg(null);
    setSelectedCell(null);
    setBaselineSaved(false);
    setSamples(injectedAudit.payload.samples);
    setTotalCalls(injectedAudit.payload.samples.length);
    setResult(injectedAudit.payload);
    setShowSetup(false);
    setElapsedMs(0);
    setEstTokens(0);
  }, [injectedAudit, onTransportChange]);

  useEffect(() => {
    if (!demoTrigger || lastDemoTokenRef.current === demoTrigger.token) return;
    lastDemoTokenRef.current = demoTrigger.token;
    setShowSetup(false);
    void runDemoRef.current(demoTrigger.id, 1);
  }, [demoTrigger]);

  useEffect(() => {
    if (homeResetToken === lastHomeTokenRef.current) return;
    lastHomeTokenRef.current = homeResetToken;
    if (!running && !batchRunning) {
      setShowSetup(true);
      setShowBatchReport(false);
      setFromBatchDrilldown(false);
    }
  }, [homeResetToken, running, batchRunning]);

  useEffect(() => {
    if (!prefillModel) return;
    const bareId = prefillModel.startsWith("@cf/") ? prefillModel : shortModelId(prefillModel);
    setBatchModels([]);
    setShowModelPicker(false);
    setShowBatchReport(false);
    setFromBatchDrilldown(false);
    setModel(bareId);
    setModelUserEdited(true);
    setClaimedManual(false);
    setModelInvalid(false);
    setModelError(null);
    setShowSetup(true);
    onPrefillConsumed();
    setTimeout(() => modelInputRef.current?.focus(), 0);
  }, [prefillModel, onPrefillConsumed]);

  useEffect(() => {
    if (claimedManual) return;
    const bound = autoBindClaimedModel(libraryModels, model);
    setClaimedId(bound.claimedModelId ?? "");
  }, [libraryModels, model, claimedManual]);

  const currentBinding = useMemo<ModelBinding>(() => {
    if (claimedManual) {
      const trimmed = claimedId.trim();
      if (!trimmed) {
        return { requestModelId: model.trim(), claimedModelId: null, source: "manual" };
      }
      return resolveModelBinding({
        models: libraryModels,
        requestModelId: model,
        claimedOverride: trimmed,
      });
    }
    return autoBindClaimedModel(libraryModels, model);
  }, [libraryModels, model, claimedId, claimedManual]);

  const effectiveClaimedId = currentBinding.claimedModelId ?? "";

  // Re-localize active report on language switch without re-probing
  useEffect(() => {
    if (!result || running) return;
    if (result.report.locale === locale) return;
    let cancelled = false;
    (async () => {
      try {
        const mb = result.report.modelBinding;
        const { report: nextReport } = await reanalyzeVerify({
          kind: "verify",
          samples: result.samples,
          claimedModel: result.report.claimedModelInput,
          requestModelId: mb?.requestModelId,
          refModelId: activeDemoId
            ? undefined
            : mb
              ? mb.claimedModelId ?? undefined
              : effectiveClaimedId || undefined,
          claimedBinding: mb ? (mb.source === "manual" ? "manual" : "auto") : undefined,
          stageUsed: result.report.stageUsed,
          stage2Mode: result.report.stage2Mode,
          recommendedStage2Override: result.report.recommendedStage2,
          plannedCalls: result.report.queryStats.plannedCalls,
          failedCalls: result.report.queryStats.failedCalls,
          locale,
        });
        if (!cancelled) {
          setResult((prev) => (prev ? { ...prev, report: nextReport } : prev));
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [locale, result, running, effectiveClaimedId, activeDemoId]);

  const matchedLibraryModel = useMemo(() => {
    const targetId = currentBinding.claimedModelId;
    if (!targetId) return null;
    return libraryModels.find((m) => m.id.toLowerCase() === targetId.toLowerCase()) ?? null;
  }, [libraryModels, currentBinding.claimedModelId]);

  const ribbonByModelId = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const m of libraryModels) {
      map.set(
        m.id,
        m.spectrumRibbon && m.spectrumRibbon.length > 0 ? m.spectrumRibbon : m.signatureSwatches
      );
    }
    return map;
  }, [libraryModels]);

  // Preload reference model cells so DNA strip shows Claimed Reference immediately in idle/running
  useEffect(() => {
    const targetId = matchedLibraryModel?.id;
    if (!targetId) {
      setPreviewRefModel(null);
      return;
    }
    const cached = refDetailCache.current.get(targetId);
    if (cached) {
      setPreviewRefModel(cached);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const detail = await getLibraryDetail(targetId);
        refDetailCache.current.set(targetId, detail);
        if (!cancelled) setPreviewRefModel(detail);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [matchedLibraryModel?.id]);

  // Sync top Press Color Bar with live arriving samples or final report swatches
  useEffect(() => {
    if (samples.length > 0) {
      const hexes = samples
        .map((s) =>
          s.parsed?.status === "valid" && s.parsed.rgb
            ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
            : null
        )
        .filter((h): h is string => Boolean(h));
      if (hexes.length > 0) {
        onActiveSwatchesChange?.(hexes);
        return;
      }
    }
    if (result?.report.queryStats.signatureSwatches?.length) {
      onActiveSwatchesChange?.(result.report.queryStats.signatureSwatches);
    }
  }, [samples, result, onActiveSwatchesChange]);

  const handleSelectProvider = (key: ProviderKey) => {
    setProvider(key);
    const p = PROVIDER_PRESETS[key];
    if (p.baseUrl) setBaseUrl(p.baseUrl);
    else setBaseUrl("");
    setProtocol(p.protocol);
    if (!modelUserEdited || !model.trim()) {
      if (p.defaultModel) setModel(p.defaultModel);
      setClaimedManual(false);
      setModelUserEdited(false);
    }
    setUrlInvalid(false);
    setUrlError(null);
  };

  const resetRunState = (nextTotal: number) => {
    sigCheckSeqRef.current += 1;
    sigCheckAbortRef.current?.abort();
    setSigCheckRunning(false);
    setSigCheckResult(null);
    confirmSeqRef.current += 1;
    confirmAbortRef.current?.abort();
    setConfirmRunning(false);
    setConfirmProgress(null);
    setConfirmResult(null);
    setAborted(false);
    setSamples([]);
    setTotalCalls(nextTotal);
    setElapsedMs(0);
    setEstTokens(0);
    setResult(null);
    setErrorMsg(null);
    setSelectedCell(null);
    setBaselineSaved(false);
    onActiveSwatchesChange?.([]);
  };

  // runAuditStream / runDemoStream resolve silently when their signal aborts (api.ts
  // returns early instead of throwing), so the AbortError catch never fires. Report the
  // abort from the run itself; the sequence guard keeps a superseded run quiet.
  const noteAbort = (controller: AbortController, seq: number) => {
    if (!controller.signal.aborted || runSeqRef.current !== seq) return;
    setAborted(true);
    setErrorMsg(strings.common.aborted);
  };

  const handleRunDemo = async (scenarioId: string, stage: 1 | 2 = 1) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    const demoMeta = demos.find((d) => d.id === scenarioId);
    if (demoMeta && stage === 1) {
      const bareDemoId = demoMeta.claimedModel.startsWith("@cf/")
        ? demoMeta.claimedModel
        : shortModelId(demoMeta.claimedModel);
      setModel(bareDemoId);
      setModelUserEdited(true);
      setClaimedManual(false);
    }

    setShowSetup(false);
    setShowBatchReport(false);
    setFromBatchDrilldown(false);
    setActiveDemoId(scenarioId);
    if (stage === 1) {
      resetRunState(scenarioId === "drift" ? 60 : 30);
    } else {
      sigCheckSeqRef.current += 1;
      sigCheckAbortRef.current?.abort();
      setSigCheckRunning(false);
      setSigCheckResult(null);
      setTotalCalls((prev) => prev + (scenarioId === "drift" ? 60 : 30));
      setErrorMsg(null);
    }
    setRunning(true);
    onAnnounce(strings.probing.running);

    try {
      await runDemoStream(
        {
          scenarioId,
          stage,
          locale,
          previousSamples: stage === 2 ? (result?.samples ?? samples) : undefined,
        },
        {
          onStart: (d) => {
            if (runSeqRef.current !== seq) return;
            if (stage === 1 && typeof d.total === "number" && d.total > 0) {
              setTotalCalls(d.total);
            } else if (stage === 2 && typeof d.totalSamples === "number" && d.totalSamples > 0) {
              setTotalCalls(d.totalSamples);
            }
          },
          onSample: (d) => {
            if (runSeqRef.current !== seq) return;
            setSamples((prev) => [...prev, d.sample]);
            const prog = d.progress ?? d;
            if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
            if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
              setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
            }
          },
          onResult: (payload) => {
            if (runSeqRef.current !== seq) return;
            setResult(payload);
            setSamples(payload.samples);
            onAnnounce(payload.report.headline);
          },
          onError: (msg) => {
            if (runSeqRef.current !== seq) return;
            setAborted(false);
            setErrorMsg(msg);
          },
        },
        controller.signal
      );
      noteAbort(controller, seq);
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if ((err as Error).name === "AbortError") {
        setAborted(true);
        setErrorMsg(strings.common.aborted);
      } else {
        setAborted(false);
        setErrorMsg((err as Error).message);
      }
    } finally {
      // A superseded run must not clear the flag of the run that replaced it.
      if (runSeqRef.current === seq) setRunning(false);
    }
  };

  const runLiveStage2Internal = async (
    previous: AuditResultPayload,
    controller: AbortController,
    seq: number,
    stage2Mode: "independent" | "append" = "independent"
  ): Promise<AuditResultPayload | null> => {
    const stage1Samples = previous.samples;
    const prevStats = previous.report.queryStats;
    const recPlan = previous.report.recommendedStage2;
    let completed: AuditResultPayload | null = null;
    const isExplicitUpgradeFromSparseStealth =
      recPlan?.preset === "standard" &&
      stage1Samples.length > 0 &&
      stage1Samples.every((s) => String(s.task_id || "").startsWith("imp_"));
    const isQuick10 = isQuick10CellSamples(stage1Samples);
    const effectiveMode: "independent" | "append" = isExplicitUpgradeFromSparseStealth
      ? recPlan.mode
      : stage2Mode === "independent" && isQuick10
        ? "independent"
        : "append";
    const baseCount = effectiveMode === "independent" ? 0 : stage1Samples.length;
    const extra = isExplicitUpgradeFromSparseStealth
      ? recPlan.calls
      : estimateStage2Calls(stage1Samples, effectiveMode);
    if (effectiveMode === "independent") {
      setSamples([]);
    }
    setTotalCalls(baseCount + extra);

    await runAuditStream(
      {
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        model: model.trim(),
        protocol,
        accountId: accountId.trim() || undefined,
        preset: isExplicitUpgradeFromSparseStealth
          ? recPlan.preset
          : effectiveMode === "independent"
            ? "stage2_confirm"
            : "stage2",
        stage2Mode: effectiveMode,
        refModelId: effectiveClaimedId || undefined,
        claimedBinding: claimedManual ? "manual" : "auto",
        locale,
        concurrency,
        previousSamples: stage1Samples,
        previousRounds: previous.rounds,
        previousPlannedCalls: prevStats.plannedCalls,
        previousFailedCalls: prevStats.failedCalls,
        transport,
        foldSystemIntoUser,
        extraHeaders: rowsToExtraHeaders(customHeaders),
      },
      {
        onStart: (d) => {
          if (runSeqRef.current !== seq) return;
          const nextTotal =
            effectiveMode === "independent"
              ? typeof d.total === "number" && d.total > 0
                ? d.total
                : extra
              : d.totalSamples ??
                (typeof d.total === "number" && d.total > 0 ? baseCount + d.total : 0);
          if (nextTotal > 0) setTotalCalls(nextTotal);
        },
        onSample: (d) => {
          if (runSeqRef.current !== seq) return;
          setSamples((prev) => [...prev, d.sample]);
          const prog = d.progress ?? d;
          if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
          if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
            setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
          }
        },
        onResult: (payload) => {
          if (runSeqRef.current !== seq || controller.signal.aborted) return;
          completed = payload;
          setResult(payload);
          setSamples(payload.samples);
          onAnnounce(payload.report.headline);
        },
        onError: (msg) => {
          if (runSeqRef.current !== seq) return;
          setErrorMsg(msg);
        },
      },
      controller.signal
    );
    if (!completed && runSeqRef.current === seq) {
      setSamples(previous.samples);
      setTotalCalls(previous.report.queryStats.plannedCalls ?? previous.samples.length);
    }
    return completed;
  };

  const isBatchMode = batchModels.length >= 2;

  const batchScenario: EasyScenario =
    provider === "openai" || provider === "anthropic" || provider === "deepseek"
      ? "official_cloud"
      : "third_party_relay";

  const batchSuspicions = useMemo<EasySingleSuspicion[]>(() => {
    const out: EasySingleSuspicion[] = ["cheap_swap", "mixed_routing"];
    if (preset === "stealth" || batchIncludeStealth) {
      out.push("prompt_injection");
    }
    return out;
  }, [preset, batchIncludeStealth]);

  const batchPlan = useMemo(
    () =>
      buildUnifiedBatchPlan({
        selectedModels: batchModels,
        libraryModels,
        preset,
        autoStage2,
        includeStealthExtra: batchIncludeStealth,
      }),
    [batchModels, libraryModels, preset, autoStage2, batchIncludeStealth]
  );

  const batchEvaluation = useMemo(
    () =>
      evaluateSuspicionChecklist({
        scenario: batchScenario,
        suspicions: batchSuspicions,
        modelOutcomes: batchOutcomes,
        compareOutcome: null,
        locale,
        running: batchRunning,
      }),
    [batchScenario, batchSuspicions, batchOutcomes, locale, batchRunning]
  );

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) return;
    discoverAbortRef.current?.abort();
    const controller = new AbortController();
    discoverAbortRef.current = controller;
    setFetchingModels(true);
    setFetchModelsError(null);
    try {
      const res = await discoverEndpointModels({
        baseUrl: baseUrl.trim(),
        apiKey,
        extraHeaders: rowsToExtraHeaders(customHeaders),
        transport,
        libraryModels,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setDiscoveredModels(res.entries);
      setShowModelPicker(true);
      if (res.entries.length === 0) {
        setFetchModelsError(
          locale === "zh-CN"
            ? "未从 /models 返回中发现对话模型，可在下方手动添加。"
            : "No chat models found in /models response; add model IDs manually below."
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setShowModelPicker(true);
      setFetchModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      if (discoverAbortRef.current === controller) {
        setFetchingModels(false);
      }
    }
  };

  const applySelectedBatchModels = (next: string[]) => {
    setBatchModels(next);
    if (next.length === 1) {
      setModel(next[0]);
      setModelUserEdited(true);
      setClaimedManual(false);
      setModelInvalid(false);
      setModelError(null);
    }
  };

  const handleToggleBatchModel = (modelId: string) => {
    if (batchModels.includes(modelId)) {
      applySelectedBatchModels(batchModels.filter((m) => m !== modelId));
      return;
    }
    if (batchModels.length >= MAX_EASY_BATCH_MODELS) return;
    applySelectedBatchModels([...batchModels, modelId]);
  };

  const handleAddManualBatchModels = (rawText: string) => {
    const tokens = rawText
      .split(/[\n,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;

    const entries = classifyDiscoveredModels(tokens, libraryModels);
    setManualBatchModels((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const added = entries.filter((e) => !seen.has(e.id));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
    const next = [...batchModels];
    for (const e of entries) {
      if (next.length >= MAX_EASY_BATCH_MODELS) break;
      if (!next.includes(e.id)) next.push(e.id);
    }
    applySelectedBatchModels(next);
  };

  const handlePickTop3 = () => {
    const picked = pickRecommendedModels(discoveredModels, 3);
    if (picked.length > 0) applySelectedBatchModels(picked);
  };

  const handleOpenBatchPicker = () => {
    setShowModelPicker((prev) => {
      const opening = !prev;
      if (opening && batchModels.length === 0 && model.trim()) {
        handleAddManualBatchModels(model.trim());
      }
      return opening;
    });
  };

  const handleStartBatch = async () => {
    if (!baseUrl.trim() || batchPlan.models.length === 0) return;
    abortRef.current?.abort();
    batchAbortRef.current?.abort();
    const controller = new AbortController();
    batchAbortRef.current = controller;
    const seq = ++batchRunSeqRef.current;

    setShowSetup(false);
    setShowBatchReport(true);
    setFromBatchDrilldown(false);
    setBatchRunning(true);
    setBatchAborted(false);
    setBatchOutcomes([]);
    setBatchProgressCurrent(0);
    setBatchProgressTotal(batchPlan.totalEstimatedCalls);
    setBatchPlannedIds(batchPlan.models.map((p) => p.requestModelId));
    setBatchPlannedCalls(
      Object.fromEntries(batchPlan.models.map((p) => [p.requestModelId, p.estimatedCalls]))
    );
    onActiveSwatchesChange?.([]);
    onAnnounce(strings.probing.running);

    const completedOffset = { value: 0 };
    try {
      for (let i = 0; i < batchPlan.models.length; i++) {
        if (controller.signal.aborted || batchRunSeqRef.current !== seq) {
          if (batchRunSeqRef.current === seq) setBatchAborted(true);
          break;
        }
        const outcome = await executeBatchModelPlan({
          plan: batchPlan.models[i],
          index: i,
          totalModels: batchPlan.models.length,
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
          protocol,
          accountId: accountId.trim() || undefined,
          foldSystemIntoUser,
          extraHeaders: rowsToExtraHeaders(customHeaders),
          transport,
          concurrency,
          locale,
          strings,
          signal: controller.signal,
          isCurrent: () => batchRunSeqRef.current === seq,
          onProgressText: setBatchProgressText,
          onAddTotalCalls: (extra, mId) => {
            setBatchProgressTotal((prev) => prev + extra);
            setBatchPlannedCalls((prev) => ({
              ...prev,
              [mId]: (prev[mId] ?? 0) + extra,
            }));
          },
          onSampleTick: (delta) => {
            completedOffset.value += delta;
            setBatchProgressCurrent(completedOffset.value);
          },
          onFinalizeModelTicks: (mId, ticks) => {
            setBatchPlannedCalls((prev) => ({ ...prev, [mId]: ticks }));
          },
          onSwatches: (sw) => onActiveSwatchesChange?.(sw),
        });
        if (batchRunSeqRef.current !== seq) break;
        if (controller.signal.aborted && outcome.status === "failed") {
          setBatchAborted(true);
          break;
        }
        setBatchOutcomes((prev) => [...prev, outcome]);
      }
    } finally {
      if (batchRunSeqRef.current === seq) {
        if (controller.signal.aborted) setBatchAborted(true);
        setBatchRunning(false);
      }
    }
  };

  const handleRetryBatchModel = async (modelId: string) => {
    const existing = batchOutcomes.find((m) => m.requestModelId === modelId);
    if (!existing || batchRunning) return;
    batchAbortRef.current?.abort();
    const controller = new AbortController();
    batchAbortRef.current = controller;
    const seq = ++batchRunSeqRef.current;

    setBatchRunning(true);
    setBatchAborted(false);
    setBatchProgressCurrent(0);
    setBatchProgressTotal(existing.plan.estimatedCalls);
    setBatchPlannedIds(null);
    const completedOffset = { value: 0 };
    try {
      const refreshed = await executeBatchModelPlan({
        plan: existing.plan,
        index: 0,
        totalModels: 1,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        protocol,
        accountId: accountId.trim() || undefined,
        foldSystemIntoUser,
        extraHeaders: rowsToExtraHeaders(customHeaders),
        transport,
        concurrency,
        locale,
        strings,
        signal: controller.signal,
        isCurrent: () => batchRunSeqRef.current === seq,
        onProgressText: setBatchProgressText,
        onAddTotalCalls: (extra, mId) => {
          setBatchProgressTotal((prev) => prev + extra);
          setBatchPlannedCalls((prev) => ({ ...prev, [mId]: (prev[mId] ?? 0) + extra }));
        },
        onSampleTick: (delta) => {
          completedOffset.value += delta;
          setBatchProgressCurrent(completedOffset.value);
        },
        onFinalizeModelTicks: (mId, ticks) => {
          setBatchPlannedCalls((prev) => ({ ...prev, [mId]: ticks }));
        },
        onSwatches: (sw) => onActiveSwatchesChange?.(sw),
      });
      if (!controller.signal.aborted && batchRunSeqRef.current === seq) {
        setBatchOutcomes((prev) =>
          prev.map((m) => (m.requestModelId === modelId ? refreshed : m))
        );
      }
    } finally {
      if (batchRunSeqRef.current === seq) {
        if (controller.signal.aborted) setBatchAborted(true);
        setBatchRunning(false);
      }
    }
  };

  const handleExportBatchJson = () => {
    downloadJson(
      buildTimestampUuidFilename("hueprint-site-audit"),
      buildEasySiteExportPayload({
        scenario: batchScenario,
        suspicions: batchSuspicions,
        evaluation: batchEvaluation,
        modelOutcomes: batchOutcomes,
        compareOutcome: null,
      })
    );
  };

  const handleDrillIntoBatchModel = (
    outcome: EasyModelOutcome,
    round: "standard" | "stealth"
  ) => {
    const payload = round === "stealth" ? outcome.stealthResult : outcome.standardResult;
    if (!payload) return;
    setActiveDemoId(null);
    setModel(outcome.requestModelId);
    setModelUserEdited(true);
    setClaimedId(outcome.plan.claimedModelId ?? payload.report.claimedModelResolved?.modelId ?? "");
    setClaimedManual(!outcome.plan.claimedModelId);
    setSamples(payload.samples);
    setTotalCalls(payload.samples.length);
    setResult(payload);
    setSelectedCell(null);
    setBaselineSaved(false);
    setErrorMsg(null);
    setAborted(false);
    setFromBatchDrilldown(true);
    setShowBatchReport(false);
    setShowSetup(false);
  };

  const handleAuditSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBatchMode) {
      const urlEl = e.currentTarget.elements.namedItem("baseUrl") as HTMLInputElement | null;
      if (urlEl && !urlEl.validity.valid) {
        setUrlInvalid(true);
        setUrlError(strings.check.validationUrl);
        e.currentTarget.reportValidity();
        return;
      }
      await handleStartBatch();
      return;
    }
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const urlEl = form.elements.namedItem("baseUrl") as HTMLInputElement | null;
      const modelEl = form.elements.namedItem("model") as HTMLInputElement | null;
      if (urlEl && !urlEl.validity.valid) {
        setUrlInvalid(true);
        setUrlError(strings.check.validationUrl);
      }
      if (modelEl && !modelEl.validity.valid) {
        setModelInvalid(true);
        setModelError(strings.check.validationModel);
      }
      form.reportValidity();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    setShowSetup(false);
    setShowBatchReport(false);
    setFromBatchDrilldown(false);
    setActiveDemoId(null);
    const expectedTotal = getPresetScheduleSpec(preset).expectedCalls;
    resetRunState(expectedTotal);
    setRunning(true);
    onAnnounce(strings.probing.running);

    let stage1Payload: AuditResultPayload | null = null;

    try {
      await runAuditStream(
        {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
          model: model.trim(),
          protocol,
          accountId: accountId.trim() || undefined,
          preset,
          refModelId: effectiveClaimedId || undefined,
          claimedBinding: claimedManual ? "manual" : "auto",
          locale,
          concurrency,
          transport,
          foldSystemIntoUser,
          extraHeaders: rowsToExtraHeaders(customHeaders),
        },
        {
          onStart: (d) => {
            if (runSeqRef.current !== seq) return;
            if (typeof d.total === "number" && d.total > 0) {
              setTotalCalls(d.total);
            }
          },
          onSample: (d) => {
            if (runSeqRef.current !== seq) return;
            setSamples((prev) => [...prev, d.sample]);
            const prog = d.progress ?? d;
            if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
            if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
              setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
            }
          },
          onResult: (payload) => {
            if (runSeqRef.current !== seq) return;
            stage1Payload = payload;
            setResult(payload);
            setSamples(payload.samples);
            onAnnounce(payload.report.headline);
          },
          onError: (msg) => {
            if (runSeqRef.current !== seq) return;
            setAborted(false);
            setErrorMsg(msg);
          },
        },
        controller.signal
      );
      noteAbort(controller, seq);

      const initial = stage1Payload as AuditResultPayload | null;
      if (initial) {
        await finishAudit({
          initial,
          autoStage2,
          autoBlind,
          relay: transport === "relay",
          isCurrent: () => runSeqRef.current === seq && !controller.signal.aborted,
          runStage2: async () => {
            const next = await runLiveStage2Internal(initial, controller, seq);
            noteAbort(controller, seq);
            return next;
          },
          confirm: async (final) => {
            setRunning(false);
            await triggerBlindConfirmation(final, seq);
          },
        });
      }
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if ((err as Error).name === "AbortError") {
        setAborted(true);
        setErrorMsg(strings.common.aborted);
      } else {
        setAborted(false);
        setErrorMsg((err as Error).message);
      }
    } finally {
      // A superseded run must not clear the flag of the run that replaced it.
      if (runSeqRef.current === seq) setRunning(false);
    }
  };

  const handleStage2 = async (stage2Mode: "independent" | "append" = "independent") => {
    if (activeDemoId) {
      await handleRunDemo(activeDemoId, 2);
      return;
    }
    if (!result) return;
    abortRef.current?.abort();
    sigCheckSeqRef.current += 1;
    sigCheckAbortRef.current?.abort();
    setSigCheckRunning(false);
    setSigCheckResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    setRunning(true);
    setAborted(false);
    setErrorMsg(null);
    try {
      confirmSeqRef.current++;
      confirmAbortRef.current?.abort();
      setConfirmRunning(false);
      setConfirmResult(null);
      setConfirmProgress(null);
      await runLiveStage2Internal(result, controller, seq, stage2Mode);
      noteAbort(controller, seq);
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if ((err as Error).name === "AbortError") {
        setAborted(true);
        setErrorMsg(strings.common.aborted);
      } else {
        setAborted(false);
        setErrorMsg((err as Error).message);
      }
    } finally {
      // A superseded run must not clear the flag of the run that replaced it.
      if (runSeqRef.current === seq) setRunning(false);
    }
  };

  const handleSaveAsBaseline = async () => {
    if (!result || activeDemoId) return;
    const defaultId = `custom/${shortModelId(result.report.claimedModelInput)}`;
    const entered = window.prompt(
      strings.results.saveBaselineOverwriteConfirm(defaultId),
      defaultId
    );
    if (!entered || !entered.trim()) return;
    try {
      const res = await saveBaseline({
        samples: result.samples,
        meta: {
          id: entered.trim(),
          displayName: entered.trim(),
          vendor: "custom",
          family: "custom",
        },
      });
      setBaselineSaved(true);
      onAnnounce(strings.results.savedBaselineDone);
      onBaselineSaved(res.savedModel);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleRetry = () => {
    if (activeDemoId) {
      void handleRunDemo(activeDemoId, 1);
      return;
    }
    if (railFormRef.current) {
      railFormRef.current.requestSubmit();
    } else {
      setShowSetup(true);
      setTimeout(() => railFormRef.current?.requestSubmit(), 0);
    }
  };

  const handleSelectDnaCell = (cellKey: string | null) => {
    setSelectedCell(cellKey);
    if (cellKey && result) {
      setDeepTab("space");
      const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      deepSecRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }
  };

  const phase: "idle" | "running" | "done" = running
    ? "running"
    : result
      ? "done"
      : "idle";

  // After an abort or a failed run there is no result, yet the recovered samples must stay
  // on screen: keep the strip in its live phase while samples exist without a result.
  const dnaPhase: "idle" | "running" | "done" =
    running || (!result && samples.length > 0) ? "running" : phase;

  const presetCallCount = getPresetScheduleSpec(preset).expectedCalls;
  const expectedSlotsPerCell =
    preset === "stealth" ||
    preset === "stealth_stage2" ||
    preset === "recommended" ||
    preset === "recommended_stage2"
      ? 2
      : 3;

  const previewPointsByCell = useMemo(
    () =>
      modelCellsToPointCloud(
        previewRefModel,
        preset === "recommended" || preset === "recommended_stage2"
          ? "both"
          : preset === "stealth" || preset === "stealth_stage2"
            ? "implicit"
            : "standard"
      ),
    [previewRefModel, preset]
  );

  const dnaRefPoints =
    phase === "done" && result ? result.referencePointsByCell : previewPointsByCell;
  const dnaRefLabel =
    phase === "done" && result
      ? formatModelDisplayLabel(
          result.targetModelId ?? result.report.claimedModelInput,
          result.report.claimedModelResolved?.agentEnrollment
        )
      : matchedLibraryModel
        ? formatModelDisplayLabel(matchedLibraryModel.id, matchedLibraryModel.agentEnrollment)
        : model.trim() || "—";

  const topCandidateId = result?.report.topCandidate?.modelId ?? "";
  const claimedResolvedId = result?.targetModelId ?? result?.report.claimedModelResolved?.modelId ?? "";
  const isCandSameAsClaimed = Boolean(topCandidateId && topCandidateId === claimedResolvedId);

  const runningFacts = useMemo<FactEntry[]>(() => {
    let epText = "—";
    if (activeDemoId) {
      epText = "replay://holdout/S3";
    } else if (baseUrl.trim()) {
      try {
        epText = new URL(baseUrl.trim()).host || "—";
      } catch {
        epText = baseUrl.replace(/^https?:\/\/[^/@]*@/, "").replace(/^https?:\/\//, "").split("/")[0] || "—";
      }
    }
    const modeWord = activeDemoId
      ? locale === "zh-CN"
        ? `离线演示 ${totalCalls} 题`
        : `Offline Demo (${totalCalls})`
      : preset === "recommended"
        ? locale === "zh-CN"
          ? "混合实验 72 题"
          : "Mixed 72 (beta)"
        : preset === "quick"
          ? locale === "zh-CN"
            ? "初筛 30 题"
            : "Screen 30"
          : preset === "standard"
            ? locale === "zh-CN"
              ? "标准 60 题"
              : "Standard 60"
            : preset === "deep"
              ? locale === "zh-CN"
                ? "深度 120 题"
                : "Deep 120"
              : locale === "zh-CN"
                ? "伪装 32 题"
                : "Stealth 32";
    const list: FactEntry[] = [
      { label: locale === "zh-CN" ? "接口" : "Endpoint", value: epText },
      {
        label: locale === "zh-CN" ? "线路" : "Route",
        plain: true,
        value: activeDemoId
          ? locale === "zh-CN"
            ? "本地演示"
            : "Local Demo"
          : transport === "relay"
            ? strings.check.transportRelay
            : strings.check.transportDirect,
      },
      { label: locale === "zh-CN" ? "强度" : "Depth", value: modeWord, plain: true },
      { label: locale === "zh-CN" ? "并发" : "Concurrency", value: String(concurrency) },
      {
        label: locale === "zh-CN" ? "自动加测" : "Re-check",
        plain: true,
        value: autoStage2
          ? locale === "zh-CN"
            ? "开启"
            : "Auto"
          : locale === "zh-CN"
            ? "关闭"
            : "Off",
      },
    ];
    if (samples.length > 0) {
      const valid = samples.filter((s) => s.parsed?.status === "valid").length;
      list.push({
        label: strings.probing.validRate,
        value: `${Math.round((valid / samples.length) * 100)}%`,
      });
      const lat = samples
        .map((s) => s.latency_ms)
        .filter((v): v is number => v != null);
      if (lat.length > 0) {
        const avg = lat.reduce((a, b) => a + b, 0) / lat.length;
        list.push({
          label: strings.probing.avgLatency,
          value: `${(avg / 1000).toFixed(1)} s`,
        });
      }
    }
    if (elapsedMs > 0) {
      list.push({
        label: locale === "zh-CN" ? "耗时" : "Elapsed",
        value: `${(elapsedMs / 1000).toFixed(1)} s`,
      });
    }
    if (estTokens > 0) {
      list.push({ label: "Token", value: estTokens.toLocaleString() });
    }
    return list;
  }, [
    activeDemoId,
    baseUrl,
    transport,
    preset,
    locale,
    concurrency,
    autoStage2,
    elapsedMs,
    estTokens,
    samples,
    totalCalls,
    strings,
  ]);

  const doneFacts = useMemo<FactEntry[]>(() => {
    if (!result) return [];
    const rep = result.report;
    const cand = rep.claimedModelResolved;
    const metric = rep.thresholdUsed.metric;
    const dVal =
      cand != null
        ? metric === "u_reg_clipped" && cand.metrics.u_reg_clipped != null
          ? cand.metrics.u_reg_clipped
          : cand.metrics.energy_reg
        : null;
    const totals = result.rounds?.length ? summarizeAuditRounds(result.rounds) : undefined;
    const usage = totals ?? result.usageSummary;
    const totalTok = usage
      ? usage.inputTokens + usage.outputTokens
      : result.samples.reduce(
          (acc, s) =>
            acc +
            (s.usage?.input_tokens ?? 0) +
            (s.usage?.output_tokens ?? 0) +
            (s.usage?.reasoning_tokens ?? 0),
          0
        );
    const mb = rep.modelBinding;
    const reqModelText = mb?.requestModelId ?? rep.claimedModelInput;
    const claimedTargetText = mb
      ? mb.claimedModelId
        ? formatModelDisplayLabel(mb.claimedModelId, rep.claimedModelResolved?.agentEnrollment)
        : locale === "zh-CN"
          ? "未收录（盲测）"
          : "Unlisted (blind)"
      : formatModelDisplayLabel(
          rep.claimedModelResolved?.modelId ?? rep.claimedModelInput,
          rep.claimedModelResolved?.agentEnrollment
        );
    const items: FactEntry[] = [
      {
        label: locale === "zh-CN" ? "模型 → 对照" : "Model → Ref",
        value: `${reqModelText} → ${claimedTargetText}`,
      },
      { label: locale === "zh-CN" ? "统计量" : "Statistic", value: metric },
    ];
    if (dVal != null) {
      items.push({ label: "d", value: dVal.toFixed(4) });
    }
    items.push({
      label: "τ",
      value: `${rep.thresholdUsed.tauMid.toFixed(4)}  ${rep.thresholdUsed.protocol}`,
    });
    items.push({
      label: locale === "zh-CN" ? "置换 p" : "Perm p",
      value: rep.permutationPValue != null ? rep.permutationPValue.toFixed(3) : "—",
    });
    const qs = rep.queryStats;
    const planned = qs.plannedCalls ?? qs.totalResponses;
    const responded = qs.completedResponses ?? qs.totalResponses;
    items.push({
      label: locale === "zh-CN" ? "有效 / 响应 / 计划" : "Valid / Resp / Plan",
      value: `${qs.validResponses} / ${responded} / ${planned}`,
    });
    if (qs.qualifiedCells != null) {
      items.push({
        label: locale === "zh-CN" ? "达标题目" : "Qualified Groups",
        value: `${qs.qualifiedCells}/${qs.activeCells}`,
      });
    }
    if (rep.stage2Mode) {
      items.push({
        label: locale === "zh-CN" ? "复核方式" : "Re-check Mode",
        plain: true,
        value:
          rep.stage2Mode === "independent"
            ? locale === "zh-CN"
              ? "独立复核"
              : "Independent"
            : locale === "zh-CN"
              ? "追加合并"
              : "Appended",
      });
    }
    if (rep.reasoningProfileUsed) {
      const cotPct =
        rep.observedCotRate != null ? ` (${Math.round(rep.observedCotRate * 100)}%)` : "";
      items.push({
        label: locale === "zh-CN" ? "比对模式" : "Ref Mode",
        plain: true,
        value:
          rep.reasoningProfileUsed === "cot_low"
            ? locale === "zh-CN"
              ? `思考模式${cotPct}`
              : `Thinking${cotPct}`
            : locale === "zh-CN"
              ? `普通模式${rep.observedCotRate ? cotPct : ""}`
              : `Standard${rep.observedCotRate ? cotPct : ""}`,
      });
    }
    if (rep.queryStats.medianLatencyMs != null) {
      items.push({
        label: locale === "zh-CN" ? "中位延迟" : "Median Latency",
        value: `${(rep.queryStats.medianLatencyMs / 1000).toFixed(1)} s`,
      });
    }
    if (totals) {
      items.push({
        label: locale === "zh-CN" ? "累计请求（含重试）" : "Requests incl. retries",
        value: String(totals.requests),
      });
    }
    if (totalTok > 0) {
      items.push({ label: locale === "zh-CN" ? "累计 Token（估算）" : "Est. tokens", value: totalTok.toLocaleString() });
    }
    return items;
  }, [result, locale]);

  const activeDemoMeta = useMemo(
    () => (activeDemoId ? demos.find((d) => d.id === activeDemoId) ?? null : null),
    [demos, activeDemoId]
  );

  const runningHeadline = activeDemoMeta
    ? locale === "zh-CN"
      ? `正在演示：${activeDemoMeta.claimedModel}（${totalCalls} 题）`
      : `Replaying demo: ${activeDemoMeta.claimedModel} (${totalCalls} calls)`
    : locale === "zh-CN"
      ? `正在检测 ${model.trim()}（共 ${totalCalls} 题）`
      : `Checking ${model.trim()} (${totalCalls} calls)`;

  const runningSummary = activeDemoMeta
    ? locale === "zh-CN"
      ? `正在回放示例：${activeDemoMeta.title["zh-CN"]}。`
      : `Replaying example: ${activeDemoMeta.title["en-US"]}.`
    : locale === "zh-CN"
      ? "正在接收回答并实时比对颜色分布。"
      : "Receiving replies and comparing color distributions in real time.";

  const canStage2 = Boolean(
    !confirmRunning && result &&
      !result.report.insufficientData &&
      result.report.stageUsed === "stage1" &&
      (result.report.recommendStage2 ||
        result.report.verdict === "suspicious" ||
        result.report.verdict === "mismatch" ||
        (activeDemoId && ["swap", "downgrade"].includes(activeDemoId)))
  );

  const validRatio = result
    ? result.report.queryStats.validityRate
    : 1;
  const showPartial = Boolean(
    result &&
      !running &&
      !result.report.insufficientData &&
      !result.report.recommendStage2 &&
      validRatio < 0.8
  );

  const stealthMissing =
    preset === "stealth" &&
    matchedLibraryModel != null &&
    !matchedLibraryModel.hasImplicitCanary;

  const showDeepSeekV41FlashWarn =
    isDeepSeekV41FlashVariant(currentBinding.claimedModelId) ||
    (!claimedManual && !currentBinding.claimedModelId && isDeepSeekV41FlashVariant(model));

  const canRunBlindConfirm = Boolean(
    result &&
      !running &&
      !activeDemoId &&
      !result.report.insufficientData &&
      transport === "relay" &&
      baseUrl.trim() !== "" &&
      Boolean(result.report.claimedModelResolved)
  );

  const triggerBlindConfirmation = async (
    targetPayload: AuditResultPayload,
    activeRunSeq = runSeqRef.current
  ) => {
    const claimedTarget =
      targetPayload.targetModelId ??
      targetPayload.report.claimedModelResolved?.modelId ??
      targetPayload.report.claimedModelInput;
    if (!claimedTarget || transport !== "relay") return;
    confirmAbortRef.current?.abort();
    const controller = new AbortController();
    confirmAbortRef.current = controller;
    const cSeq = ++confirmSeqRef.current;
    setConfirmRunning(true);
    setConfirmResult(null);
    setConfirmProgress(null);
    try {
      const res = await runBlindConfirmationAudit(
        {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
          model: model.trim(),
          claimedModel: claimedTarget,
          protocol: targetPayload.protocolUsed ?? protocol,
          accountId: accountId.trim() || undefined,
          extraHeaders: rowsToExtraHeaders(customHeaders),
          foldSystemIntoUser,
          reasoningProfileUsed: targetPayload.report.reasoningProfileUsed,
          mainSamples: targetPayload.samples,
          concurrency: Math.min(3, concurrency),
          onProgress: (done, total) => {
            if (confirmSeqRef.current === cSeq && runSeqRef.current === activeRunSeq) {
              setConfirmProgress({ done, total });
            }
          },
        },
        controller.signal
      );
      if (confirmSeqRef.current !== cSeq || runSeqRef.current !== activeRunSeq) return;
      setResult((prev) => prev && prev.samples === targetPayload.samples
        ? { ...prev, rounds: [...(prev.rounds ?? []), res.usage] }
        : prev);
      if (controller.signal.aborted) {
        onAnnounce(strings.common.aborted);
      } else {
        setConfirmResult(res.report);
      }
    } catch (err) {
      if (confirmSeqRef.current !== cSeq || runSeqRef.current !== activeRunSeq) return;
      if ((err as Error).name !== "AbortError") {
        setErrorMsg((err as Error).message);
      }
    } finally {
      if (confirmSeqRef.current === cSeq) {
        setConfirmRunning(false);
        setConfirmProgress(null);
      }
    }
  };

  const canRunSigCheck = Boolean(
    result &&
      !running &&
      !activeDemoId &&
      baseUrl.trim() !== "" &&
      supportsAnthropicThinkingSignature(protocol, baseUrl, model) &&
      (!result.protocolUsed || result.protocolUsed === "anthropic-messages")
  );

  const handleRunSigCheck = async () => {
    sigCheckAbortRef.current?.abort();
    const controller = new AbortController();
    sigCheckAbortRef.current = controller;
    const sigSeq = ++sigCheckSeqRef.current;
    const activeRunSeq = runSeqRef.current;
    setSigCheckRunning(true);
    setErrorMsg(null);
    try {
      const r = await runThinkingSignatureCheck(
        {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
          model: model.trim(),
          protocol: result?.protocolUsed ?? protocol,
          accountId: accountId.trim() || undefined,
          extraHeaders: rowsToExtraHeaders(customHeaders),
          transport,
        },
        controller.signal
      );
      if (sigCheckSeqRef.current !== sigSeq || runSeqRef.current !== activeRunSeq) return;
      setSigCheckResult(r);
    } catch (err) {
      if (sigCheckSeqRef.current !== sigSeq || runSeqRef.current !== activeRunSeq) return;
      if ((err as Error).name !== "AbortError") {
        setErrorMsg((err as Error).message);
      }
    } finally {
      if (sigCheckSeqRef.current === sigSeq) {
        setSigCheckRunning(false);
      }
    }
  };

  const effectiveReport = useMemo(
    () => (result?.report ? applySignatureCheckToReport(result.report, sigCheckResult) : undefined),
    [result?.report, sigCheckResult]
  );

  const confirmationCancelled = result?.rounds?.at(-1)?.cancelled && !confirmRunning;
  const exportReport = () => {
    if (!result) return;
    downloadJson(buildTimestampUuidFilename("hueprint-report"), {
      ...result,
      report: effectiveReport ?? result.report,
      ...(result.rounds ? { auditTotals: summarizeAuditRounds(result.rounds) } : {}),
      ...(confirmResult ? { confirmation: confirmResult } : {}),
      ...(confirmRunning ? { confirmationPending: true, confirmProgress } : {}),
    });
  };

  const sigCheckNotice =
    canRunSigCheck && sigCheckResult ? (
      <div
        className={`notice-bar ${
          sigCheckResult.status === "forged_uuid_signature"
            ? "is-error"
            : sigCheckResult.status === "ignored_by_proxy"
              ? "is-warn"
              : "is-info"
        }`}
        role="status"
      >
        <span>
          {sigCheckResult.status === "verified_strict"
            ? strings.check.sigPassed
            : sigCheckResult.status === "forged_uuid_signature"
              ? strings.check.sigForged
              : sigCheckResult.status === "ignored_by_proxy"
                ? strings.check.sigIgnored
                : sigCheckResult.status === "control_rejected"
                  ? strings.check.sigControlRejected
                  : sigCheckResult.status === "no_thinking_block"
                    ? strings.check.sigNoBlock
                    : `${strings.check.sigError}${sigCheckResult.tamperDetail ?? ""}`}
        </span>
      </div>
    ) : null;

  runDemoRef.current = handleRunDemo;

  const isZh = locale === "zh-CN";
  const showRunningStage = running || (!result && samples.length > 0 && !showSetup);
  const showReportStage = phase === "done" && Boolean(result) && !showSetup;

  const planOptions: Array<{
    key: ProbePreset;
    title: string;
    sub: string;
    calls: number;
  }> = [
    {
      key: "standard",
      title: isZh ? "标准" : "Standard",
      sub: isBatchMode ? (isZh ? "60 / 模型" : "60 / model") : isZh ? "60 题" : "60 calls",
      calls: 60,
    },
    {
      key: "deep",
      title: isZh ? "深度" : "Deep",
      sub: isBatchMode ? (isZh ? "120 / 模型" : "120 / model") : isZh ? "120 题" : "120 calls",
      calls: 120,
    },
    {
      key: "stealth",
      title: isZh ? "伪装" : "Stealth",
      sub: isBatchMode ? (isZh ? "32 / 模型" : "32 / model") : isZh ? "32 题" : "32 calls",
      calls: 32,
    },
    {
      key: "recommended",
      title: isZh ? "混合实验" : "Mixed",
      sub: isBatchMode ? (isZh ? "72 / 模型" : "72 / model") : isZh ? "72 题" : "72 calls",
      calls: 72,
    },
  ];

  const inFlightCount = running
    ? Math.min(concurrency, Math.max(0, totalCalls - samples.length))
    : 0;

  const renderNoticeBars = () => (
    <>
      {errorMsg && (
        <div className={`notice-bar ${aborted ? "is-info" : "is-error"}`} role="alert">
          <span>
            {aborted ? "" : strings.common.errorPrefix}
            {errorMsg}
          </span>
          <button type="button" className="btn sm" onClick={handleRetry}>
            {isZh ? "重试" : "Retry"}
          </button>
          <button
            type="button"
            className="ibtn"
            onClick={() => setErrorMsg(null)}
            aria-label={strings.common.close}
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {showPartial && result && (
        <div className="notice-bar is-warn" role="status">
          <span>
            {strings.results.partialWarn(
              result.report.queryStats.validResponses,
              result.report.queryStats.plannedCalls ?? result.report.queryStats.totalResponses
            )}
          </span>
        </div>
      )}

      {result &&
        !running &&
        !activeDemoId &&
        result.report.anomalies.some((a) => a.code === "probe_interception_pong") && (
          <div className="notice-bar is-warn" role="status">
            <span>{strings.check.pongBanner}</span>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setPreset("stealth");
                setShowSetup(true);
                setTimeout(() => railFormRef.current?.requestSubmit(), 0);
              }}
            >
              {strings.check.pongRetryStealth}
            </button>
            {!foldSystemIntoUser && (
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setFoldSystemIntoUser(true);
                  setShowSetup(true);
                  setTimeout(() => railFormRef.current?.requestSubmit(), 0);
                }}
              >
                {strings.check.pongRetryFold}
              </button>
            )}
          </div>
        )}
    </>
  );

  // =========================================================================
  // Stage B/C (Batch): Multi-Model Batch Progress & Site Report
  // =========================================================================
  if (showBatchReport && !fromBatchDrilldown) {
    return (
      <div className="report-page appear">
        <div className="rep-top">
          <div className="rep-name">
            <button
              type="button"
              className="btn glass rep-back-btn"
              onClick={() => {
                if (batchRunning) batchAbortRef.current?.abort();
                setShowBatchReport(false);
                setShowSetup(true);
              }}
              aria-label={isZh ? "返回配置" : "Back to setup"}
              title={isZh ? "返回配置" : "Back to setup"}
            >
              <IconArrowLeft size={17} />
            </button>
            <div style={{ minWidth: 0 }}>
              <b>
                {batchRunning
                  ? isZh
                    ? "正在批量检测"
                    : "Running Batch Check"
                  : isZh
                    ? "批量检测报告"
                    : "Batch Check Report"}
              </b>
              <small>
                {baseUrl.trim()
                  ? `${baseUrl.trim().replace(/^https?:\/\//, "").split("/")[0]} (${batchModels.length})`
                  : `${batchModels.length}`}
              </small>
            </div>
          </div>

          <div className="rep-options">
            {!batchRunning && batchOutcomes.length > 0 && (
              <button type="button" className="btn glass sm" onClick={handleExportBatchJson}>
                <IconDownload size={14} />
                {strings.results.exportBtn}
              </button>
            )}
            <button
              type="button"
              className="btn primary sm"
              onClick={() => {
                if (batchRunning) batchAbortRef.current?.abort();
                setShowBatchReport(false);
                setShowSetup(true);
              }}
            >
              <IconScanLine size={14} />
              {isZh ? "新建检测" : "New Check"}
            </button>
          </div>
        </div>

        <EasyReportView
          scenario={batchScenario}
          isDemoReplay={false}
          locale={locale}
          libraryCount={libraryModels.length}
          running={batchRunning}
          aborted={batchAborted}
          progressText={batchProgressText}
          progressCurrent={batchProgressCurrent}
          progressTotal={batchProgressTotal}
          modelOutcomes={batchOutcomes}
          compareOutcome={null}
          evaluation={batchEvaluation}
          strings={strings}
          prompts={prompts}
          ribbonByModelId={ribbonByModelId}
          plannedModelIds={batchPlannedIds ?? undefined}
          plannedCallsById={batchPlannedCalls}
          onBack={() => {
            setShowBatchReport(false);
            setShowSetup(true);
          }}
          onAbort={() => {
            batchAbortRef.current?.abort();
            setBatchAborted(true);
          }}
          onRetryModel={(id) => void handleRetryBatchModel(id)}
          onInspectModel={onInspectModel}
          onOpenAuditInExpert={handleDrillIntoBatchModel}
          onOpenCompareInExpert={() => {}}
          onExportJson={handleExportBatchJson}
          onRestart={() => {
            setShowBatchReport(false);
            setShowSetup(true);
          }}
        />

        <ColophonFooter strings={strings} />
      </div>
    );
  }

  // =========================================================================
  // Stage B: Daylight Optical Spectrometer & Swatch Filmstrip
  // =========================================================================
  if (showRunningStage) {
    return (
      <section className="run-page appear" aria-live="polite">
        {renderNoticeBars()}

        <div className="acq-head">
          <div>
            <div className={`stamp ${running ? "run" : ""}`.trim()}>
              {running
                ? isZh
                  ? "采样中"
                  : "Sampling"
                : isZh
                  ? "已中止"
                  : "Stopped"}
            </div>
            <h1>{renderMidifiedText(runningHeadline)}</h1>
            <p>{runningSummary}</p>
          </div>
          <div className="run-count" aria-label={`${samples.length} / ${totalCalls}`}>
            {samples.length}
            <small> / {totalCalls}</small>
          </div>
        </div>

        <LiveSpectrometer
          variant="verify"
          running={running}
          locale={locale}
          strings={strings}
          prompts={prompts}
          totalExpected={totalCalls}
          expectedSlotsPerCell={expectedSlotsPerCell}
          inFlight={inFlightCount}
          samples={samples}
          referencePointsByCell={dnaRefPoints}
          refLabel={dnaRefLabel}
          facts={runningFacts}
        />

        <div className="run-footer">
          <span>
            <IconShield size={14} />
            {activeDemoId
              ? isZh
                ? "离线演示回放，不发起外部网络请求"
                : "Offline demo replay, no external network calls"
              : transport === "direct"
                ? strings.check.transportDirectHint
                : strings.check.transportRelayHint}
          </span>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {running ? (
              <button
                type="button"
                className="btn danger"
                onClick={() => (confirmRunning ? confirmAbortRef : abortRef).current?.abort()}
              >
                {strings.check.stopBtn}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn glass"
                  onClick={() => setShowSetup(true)}
                >
                  <IconArrowLeft size={15} />
                  {isZh ? "返回配置" : "Back to setup"}
                </button>
                <button type="button" className="btn primary" onClick={handleRetry}>
                  {isZh ? "重新检测" : "Retry"}
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    );
  }

  // =========================================================================
  // Stage C: Daylight Proof Report
  // =========================================================================
  if (showReportStage && result) {
    const activeDemoTitle = activeDemoMeta
      ? isZh
        ? DEMO_SHORT_ZH[activeDemoMeta.id] ?? activeDemoMeta.title["zh-CN"]
        : DEMO_SHORT_EN[activeDemoMeta.id] ?? activeDemoMeta.title["en-US"]
      : null;

    return (
      <div className="report-page appear">
        <div className="rep-top">
          <div className="rep-name">
            <button
              type="button"
              className="btn glass rep-back-btn"
              onClick={() => {
                if (fromBatchDrilldown) {
                  setFromBatchDrilldown(false);
                  setShowBatchReport(true);
                } else {
                  setShowSetup(true);
                }
              }}
              aria-label={
                fromBatchDrilldown
                  ? isZh
                    ? "返回批量报告"
                    : "Back to batch report"
                  : isZh
                    ? "返回配置"
                    : "Back to setup"
              }
              title={
                fromBatchDrilldown
                  ? isZh
                    ? "返回批量报告"
                    : "Back to batch report"
                  : isZh
                    ? "返回配置"
                    : "Back to setup"
              }
            >
              <IconArrowLeft size={17} />
            </button>
            <div style={{ minWidth: 0 }}>
              <b>
                {activeDemoTitle
                  ? isZh
                    ? `演示报告 / ${activeDemoTitle}`
                    : `Demo Report / ${activeDemoTitle}`
                  : isZh
                    ? "单端检测报告"
                    : "Verification Report"}
              </b>
              <small>
                {result.report.claimedModelInput} → {dnaRefLabel}
              </small>
            </div>
          </div>

          <div className="rep-options">
            <button type="button" className="btn glass sm" onClick={exportReport}>
              <IconDownload size={14} />
              {strings.results.exportBtn}
            </button>
            <button
              type="button"
              className="btn primary sm"
              onClick={() => setShowSetup(true)}
            >
              <IconScanLine size={14} />
              {isZh ? "新建检测" : "New Check"}
            </button>
          </div>
        </div>

        {renderNoticeBars()}

        <ProofSheet
          mode="verify"
          phase="done"
          locale={locale}
          strings={strings}
          libraryCount={libraryModels.length}
          samples={samples}
          totalExpected={totalCalls}
          inFlight={0}
          verifyReport={effectiveReport}
          doneFacts={doneFacts}
          canStage2={canStage2}
          stage2ExtraCalls={
            activeDemoId
              ? result.report.recommendedStage2?.calls ??
                estimateStage2Calls(result.samples, "append")
              : result.report.recommendedStage2?.calls ??
                estimateStage2Calls(result.samples, "independent")
          }
          stage2Label={
            activeDemoId
              ? result.report.recommendedStage2?.mode === "independent"
                ? strings.results.stage2DemoIndependentBtn(
                    result.report.recommendedStage2.calls
                  )
                : strings.results.stage2DemoAppendBtn(
                    result.report.recommendedStage2?.calls ??
                      estimateStage2Calls(result.samples, "append")
                  )
              : isQuick10CellSamples(result.samples)
                ? strings.results.stage2IndependentBtn(60)
                : undefined
          }
          onStage2={() => void handleStage2("independent")}
          stage2AppendExtraCalls={
            !activeDemoId && isQuick10CellSamples(result.samples) ? 30 : undefined
          }
          onStage2Append={
            !activeDemoId && isQuick10CellSamples(result.samples)
              ? () => void handleStage2("append")
              : undefined
          }
          onExportJson={exportReport}
          canSaveBaseline={Boolean(!activeDemoId)}
          baselineSaved={baselineSaved}
          onSaveBaseline={() => void handleSaveAsBaseline()}
          extraNotice={
            sigCheckNotice || confirmRunning || confirmResult || confirmationCancelled ? (
              <>
                {sigCheckNotice}
                {confirmationCancelled && (
                  <div className="notice-bar is-info" role="status">
                    {isZh
                      ? "盲复核已停止，保留主测结果。"
                      : "Blind check stopped. Main results retained."}
                  </div>
                )}
                {confirmRunning && (
                  <div className="notice-bar is-info" role="status">
                    <span>
                      {isZh ? "正在盲复核" : "Running blind check"}
                      {confirmProgress && ` (${confirmProgress.done}/${confirmProgress.total})`}
                    </span>
                  </div>
                )}
                {!confirmRunning && confirmResult && (
                  <div
                    className={`notice-bar ${
                      confirmResult.verdict === "bimodal_evasion_detected"
                        ? "is-error"
                        : confirmResult.verdict === "inconclusive_drift"
                          ? "is-warn"
                          : "is-info"
                    }`}
                    role="status"
                  >
                    <span>
                      <strong>
                        {isZh
                          ? `盲复核有效 ${confirmResult.confirmValidCount}/${confirmResult.confirmSampleCount} 条。`
                          : `Blind check (${confirmResult.confirmValidCount}/${confirmResult.confirmSampleCount} valid). `}
                      </strong>
                      {isZh ? confirmResult.summary : describeConfirmation(confirmResult)}
                    </span>
                  </div>
                )}
              </>
            ) : undefined
          }
          extraActions={
            canRunSigCheck || canRunBlindConfirm ? (
              <>
                {canRunBlindConfirm && (
                  <button
                    type="button"
                    className="btn"
                    disabled={confirmRunning}
                    onClick={() => void triggerBlindConfirmation(result)}
                  >
                    {confirmRunning
                      ? isZh
                        ? "盲复核中…"
                        : "Checking…"
                      : isZh
                        ? "盲复核（最多 15 题）"
                        : "Blind check (up to 15 probes)"}
                  </button>
                )}
                {canRunSigCheck && (
                  <button
                    type="button"
                    className="btn"
                    disabled={sigCheckRunning}
                    title={strings.check.sigPrompt}
                    onClick={() => void handleRunSigCheck()}
                  >
                    {sigCheckRunning ? strings.check.sigChecking : strings.check.sigBtn}
                  </button>
                )}
              </>
            ) : undefined
          }
        />

        <div className="rep-note">
          <IconInfo size={15} />
          <span>
            {isZh
              ? "结果反映当前接口的颜色偏好分布，用于发现模型替换与降级，不代表纯血概率。若怀疑相近同家族替换，可结合下方色板差异与官方验签/复核进一步判断。"
              : "Results reflect the endpoint's current color-preference distribution to surface swaps and downgrades, not an authenticity probability. Combine with per-prompt swatches and signature or blind re-checks for close siblings."}
          </span>
        </div>

        <div className="rep-main">
          {dnaPhase !== "idle" && (
            <ColorDnaStrip
              variant="verify"
              phase={dnaPhase}
              title={strings.results.dnaTitle}
              subtitle={strings.results.dnaSubtitle}
              refLabel={dnaRefLabel}
              candidateLabel={topCandidateId || "—"}
              isCandidateSameAsClaimed={isCandSameAsClaimed}
              referencePointsByCell={dnaRefPoints}
              queryPointsByCell={result.queryPointsByCell}
              candidatePointsByCell={result.topCandidatePointsByCell}
              liveSamples={result.samples}
              expectedSlotsPerCell={expectedSlotsPerCell}
              cellDistancesByCell={result.cellDistancesByCell}
              candidateDistancesByCell={result.topCandidateCellDistancesByCell}
              selectedCell={selectedCell}
              onSelectCell={handleSelectDnaCell}
              prompts={prompts}
              locale={locale}
              strings={strings}
            />
          )}

          <div style={{ display: "grid", gap: "20px", alignContent: "start" }}>
            <MatchRanking
              candidates={result.report.topCandidates}
              verdict={result.report.verdict}
              claimedModelId={claimedResolvedId || result.report.claimedModelInput}
              claimedCandidate={result.report.claimedModelResolved}
              attributionTentative={
                result.report.verdict !== "match" &&
                result.report.attributionConfirmed === false
              }
              attributionGate={result.report.attributionGate}
              libraryCount={libraryModels.length}
              ribbonByModelId={ribbonByModelId}
              onInspectModel={onInspectModel}
              locale={locale}
              strings={strings}
            />

            <DistanceReadoutTable
              metrics={
                result.report.claimedModelResolved?.metrics ??
                result.report.topCandidate?.metrics
              }
              tauMid={result.report.thresholdUsed.tauMid}
              primaryMetric={result.report.thresholdUsed.metric}
              permutationPValue={result.report.permutationPValue}
              locale={locale}
              strings={strings}
            />
          </div>
        </div>

        <div className="reveal">
          <DeepInspectionPanel
            sectionRef={deepSecRef}
            idPrefix="chk"
            activeTab={deepTab}
            onTabChange={setDeepTab}
            referencePointsByCell={result.referencePointsByCell}
            queryPointsByCell={result.queryPointsByCell}
            candidatePointsByCell={
              isCandSameAsClaimed ? undefined : result.topCandidatePointsByCell
            }
            refLabel={
              isZh
                ? `对照 ${shortModelId(dnaRefLabel)}`
                : `Ref ${shortModelId(dnaRefLabel)}`
            }
            queryLabel={strings.results.dnaQueryCol}
            candidateLabel={
              !isCandSameAsClaimed && topCandidateId
                ? isZh
                  ? `最接近 ${shortModelId(topCandidateId)}`
                  : `Closest ${shortModelId(topCandidateId)}`
                : undefined
            }
            selectedCell={selectedCell}
            onSelectCell={setSelectedCell}
            samples={result.samples}
            prompts={prompts}
            locale={locale}
            theme={theme}
            strings={strings}
            onExportJson={exportReport}
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // Stage A: Daylight Split-Hero Setup (Unified Shell)
  // =========================================================================
  return (
    <DaylightSetupShell
      locale={locale}
      libraryCount={libraryModels.length}
      demos={demos}
      onReplayDemo={(id) => void handleRunDemo(id, 1)}
      strings={strings}
    >
      <form
        id="check-run-form"
        ref={railFormRef}
        className="form-surface"
        onSubmit={handleAuditSubmit}
        noValidate
      >
        {onDetectModeChange ? (
          <DetectModeSwitcher
            mode={detectMode}
            onChange={onDetectModeChange}
            locale={locale}
          />
        ) : (
          <div className="form-head">
            <h2>{isZh ? "单端检测" : "Single Check"}</h2>
          </div>
        )}

        {((result && !running) || (batchOutcomes.length > 0 && !batchRunning)) && (
          <div className="last-report-bar">
            <span>
              {batchOutcomes.length > 0 && (!result || isBatchMode)
                ? isZh
                  ? `已有批量检测报告（${batchOutcomes.length} 个模型）`
                  : `Batch report ready (${batchOutcomes.length} models)`
                : isZh
                  ? "已有本次检测报告"
                  : "Previous check report ready"}
            </span>
            <button
              type="button"
              className="fl-link"
              onClick={() => {
                if (batchOutcomes.length > 0 && (!result || isBatchMode)) {
                  setFromBatchDrilldown(false);
                  setShowBatchReport(true);
                  setShowSetup(false);
                } else {
                  setShowBatchReport(false);
                  setShowSetup(false);
                }
              }}
            >
              {isZh ? "查看报告" : "View report"}
              <IconArrowRight size={13} />
            </button>
          </div>
        )}

          {errorMsg && !running && renderNoticeBars()}

          {/* Provider & Endpoint */}
          <div className="line-field">
            <div className="label-row">
              <label htmlFor="check-url">{strings.check.baseUrlLabel}</label>
              <span>{strings.check.quickPreset}</span>
            </div>
            <div
              className="provider-pills"
              role="group"
              aria-label={strings.check.quickPreset}
            >
              {ALL_PROVIDER_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="provider-pill"
                  aria-pressed={provider === k}
                  onClick={() => handleSelectProvider(k)}
                >
                  {k !== "custom" && <VendorIcon vendor={k} size={14} />}
                  <span>{strings.check.providers[k]}</span>
                </button>
              ))}
            </div>
            <input
              id="check-url"
              name="baseUrl"
              type="url"
              required
              className="in mono"
              value={baseUrl}
              aria-invalid={urlInvalid || undefined}
              placeholder={strings.check.baseUrlPlaceholder}
              onBlur={(e) => {
                const ok = e.currentTarget.validity.valid;
                setUrlInvalid(!ok);
                setUrlError(ok ? null : strings.check.validationUrl);
              }}
              onInvalid={() => {
                setUrlInvalid(true);
                setUrlError(strings.check.validationUrl);
              }}
              onInput={(e) => {
                const nextUrl = e.currentTarget.value;
                setBaseUrl(nextUrl);
                const nextProvider = matchProviderPresetByUrl(nextUrl);
                if (nextProvider !== provider) {
                  setProvider(nextProvider);
                  setProtocol(PROVIDER_PRESETS[nextProvider].protocol);
                }
                if (e.currentTarget.validity.valid) {
                  setUrlInvalid(false);
                  setUrlError(null);
                }
              }}
            />
            {urlError && <p className="field-err">{urlError}</p>}
            <EndpointHttpHint
              baseUrl={baseUrl}
              transport={transport}
              onSwitchTransport={onTransportChange}
              strings={strings}
            />
          </div>

          {/* API Key + Inline Browser Direct Toggle + Fetch /models */}
          <div className="line-field">
            <div className="label-row">
              <label htmlFor="check-key">{strings.check.apiKeyLabel}</label>
              <label className="switch-label" htmlFor="check-direct-switch">
                <span>{strings.check.transportDirect}</span>
                <input
                  id="check-direct-switch"
                  type="checkbox"
                  className="switch"
                  checked={transport === "direct"}
                  onChange={(e) =>
                    onTransportChange(e.target.checked ? "direct" : "relay")
                  }
                />
              </label>
            </div>
            <div className="batch-key-row">
              <ApiKeyInput
                id="check-key"
                value={apiKey}
                onChange={setApiKey}
                showKey={showKey}
                onToggleShowKey={() => setShowKey((v) => !v)}
                strings={strings}
              />
              <button
                type="button"
                className="btn batch-fetch-btn"
                disabled={!baseUrl.trim() || fetchingModels}
                onClick={() => void handleFetchModels()}
              >
                {fetchingModels
                  ? isZh
                    ? "拉取中…"
                    : "Fetching…"
                  : isZh
                    ? "拉取模型"
                    : "Fetch models"}
              </button>
            </div>
            <div className="path-note">
              <IconRoute size={13} />
              <span>
                {transport === "direct"
                  ? strings.check.transportDirectHint
                  : strings.check.transportRelayHint}
              </span>
            </div>
            {fetchModelsError && (
              <p className="field-warn" role="status">
                <span>{fetchModelsError}</span>
              </p>
            )}
          </div>

          {/* Model ID (Single or Multi-Model Batch) & Claimed Baseline */}
          <div className="line-field">
            <div className="label-row">
              <label htmlFor="check-model">
                {isBatchMode
                  ? isZh
                    ? `待测模型（批量 ${batchModels.length}/${MAX_EASY_BATCH_MODELS}）`
                    : `Models (Batch ${batchModels.length}/${MAX_EASY_BATCH_MODELS})`
                  : strings.check.modelLabel}
              </label>
              <span className="batch-label-actions">
                <button
                  type="button"
                  className="fl-link"
                  aria-expanded={showModelPicker}
                  onClick={handleOpenBatchPicker}
                >
                  {showModelPicker
                    ? isZh
                      ? "收起多选"
                      : "Hide picker"
                    : isBatchMode
                      ? isZh
                        ? "管理模型"
                        : "Manage"
                      : isZh
                        ? "+ 批量多选"
                        : "+ Batch"}
                </button>
                {isBatchMode && (
                  <button
                    type="button"
                    className="fl-link"
                    onClick={() => applySelectedBatchModels([])}
                  >
                    {isZh ? "切回单模型" : "Single"}
                  </button>
                )}
                {onOpenLibrary && !isBatchMode && (
                  <button type="button" className="fl-link" onClick={onOpenLibrary}>
                    {isZh
                      ? `指纹库（${libraryModels.length}）`
                      : `Library (${libraryModels.length})`}
                  </button>
                )}
              </span>
            </div>

            {isBatchMode ? (
              <div className="batch-selected-strip" aria-label={isZh ? "已选批量模型" : "Selected batch models"}>
                {batchModels.map((mId) => (
                  <button
                    key={mId}
                    type="button"
                    className="batch-sel-pill"
                    title={isZh ? `移除 ${mId}` : `Remove ${mId}`}
                    onClick={() => handleToggleBatchModel(mId)}
                  >
                    <span>{mId}</span>
                    <em aria-hidden="true">×</em>
                  </button>
                ))}
              </div>
            ) : (
              <div className="model-row-split">
                <input
                  ref={modelInputRef}
                  id="check-model"
                  name="model"
                  type="text"
                  required
                  autoComplete="off"
                  className="in mono"
                  value={model}
                  aria-label={strings.check.modelLabel}
                  aria-invalid={modelInvalid || undefined}
                  placeholder={strings.check.modelPlaceholder}
                  spellCheck={false}
                  onBlur={(e) => {
                    const ok = e.currentTarget.validity.valid;
                    setModelInvalid(!ok);
                    setModelError(ok ? null : strings.check.validationModel);
                  }}
                  onInvalid={() => {
                    setModelInvalid(true);
                    setModelError(strings.check.validationModel);
                  }}
                  onInput={(e) => {
                    const nextVal = e.currentTarget.value;
                    if (nextVal.includes(",") || nextVal.includes("，")) {
                      handleAddManualBatchModels(nextVal);
                      setShowModelPicker(true);
                      return;
                    }
                    setModel(nextVal);
                    setModelUserEdited(true);
                    if (e.currentTarget.validity.valid) {
                      setModelInvalid(false);
                      setModelError(null);
                    }
                  }}
                />
                {modelError && <p className="field-err">{modelError}</p>}

                <div className="label-row" style={{ marginTop: "2px" }}>
                  <label htmlFor="check-claimed">{strings.check.claimedLabel}</label>
                  {effectiveClaimedId && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <span className="hint">{formatBindingLabel(currentBinding, locale)}</span>
                      {claimedManual && (
                        <button
                          type="button"
                          className="fl-link"
                          onClick={() => setClaimedManual(false)}
                        >
                          {strings.check.rebindAuto}
                        </button>
                      )}
                    </span>
                  )}
                </div>

                <Select
                  id="check-claimed"
                  className="mono"
                  value={effectiveClaimedId}
                  ariaLabel={strings.check.claimedLabel}
                  onChange={(v) => {
                    setClaimedId(v);
                    setClaimedManual(true);
                    if (!v && preset === "quick") {
                      setPreset("standard");
                    }
                  }}
                  options={[
                    { value: "", label: strings.check.blindOption },
                    ...libraryModels.map((m) => ({
                      value: m.id,
                      label: hasMergedGptTiers(m)
                        ? m.displayName
                        : formatModelDisplayLabel(m.id, m.agentEnrollment),
                      aliases: m.aliases,
                    })),
                  ]}
                  searchLabel={strings.common.selectSearchPlaceholder}
                  emptyLabel={strings.common.selectNoMatch}
                />
              </div>
            )}

            {showModelPicker && (
              <BatchModelPicker
                discovered={discoveredModels}
                manualModels={manualBatchModels}
                selectedModels={batchModels}
                onToggleModel={handleToggleBatchModel}
                onAddManualModels={handleAddManualBatchModels}
                onPickTop3={handlePickTop3}
                onClearSelected={() => applySelectedBatchModels([])}
                onClose={() => setShowModelPicker(false)}
                locale={locale}
                strings={strings}
              />
            )}

            {!isBatchMode && showDeepSeekV41FlashWarn && (
              <p className="field-warn" role="note">
                {strings.check.deepseekV41FlashVersionWarn}
              </p>
            )}
            {!isBatchMode && !effectiveClaimedId && preset === "quick" && (
              <p className="field-warn" role="note">
                {strings.check.blindStandardHint}
              </p>
            )}
            {!isBatchMode && stealthMissing && matchedLibraryModel && (
              <p className="field-warn">
                {strings.check.stealthMissingWarn(
                  formatModelDisplayLabel(
                    matchedLibraryModel.id,
                    matchedLibraryModel.agentEnrollment
                  )
                )}
              </p>
            )}

            {!isBatchMode && effectiveClaimedId && matchedLibraryModel && (
              <button
                type="button"
                className="lib-hit-row"
                title={strings.results.rankingClickHint}
                onClick={() => onInspectModel(matchedLibraryModel.id)}
              >
                <span className="lib-hit-meta">
                  <IconCircleCheck size={15} />
                  <span>
                    {strings.check.matchedLibraryBadge}{" "}
                    <span className="mono">{matchedLibraryModel.cellCount}</span>{" "}
                    {strings.library.cellsUnit}
                    {matchedLibraryModel.totalPoints ? (
                      <>
                        {" / "}
                        <span className="mono">{matchedLibraryModel.totalPoints}</span>{" "}
                        {strings.library.pointsUnit}
                      </>
                    ) : null}
                  </span>
                </span>
                <span className="lib-hit-ribbon-frame">
                  <SpectrumRibbon
                    hexes={
                      matchedLibraryModel.spectrumRibbon &&
                      matchedLibraryModel.spectrumRibbon.length > 0
                        ? matchedLibraryModel.spectrumRibbon
                        : matchedLibraryModel.signatureSwatches
                    }
                    size="xs"
                    tipPrefix={matchedLibraryModel.id}
                  />
                </span>
              </button>
            )}
          </div>

          {/* 4-column Sampling Intensity Tiles */}
          <div className="line-field">
            <div className="label-row">
              <span className="field-title">{strings.check.sectionSampling}</span>
              <span>
                {preset === "recommended"
                  ? isZh
                    ? "隐式 32 + 显式 40"
                    : "32 stealth + 40 explicit"
                  : isZh
                    ? "日常推荐标准档"
                    : "Standard recommended"}
              </span>
            </div>
            <div
              className="plans"
              role="radiogroup"
              aria-label={strings.check.modeLabel}
            >
              {planOptions.map((opt) => (
                <label
                  key={opt.key}
                  className={`plan-tile surface-raised${
                    preset === opt.key ? " is-selected" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="preset"
                    value={opt.key}
                    checked={preset === opt.key}
                    onChange={() => setPreset(opt.key)}
                  />
                  <span className="plan-dot" aria-hidden="true" />
                  <span>
                    <b>{opt.title}</b>
                    <small>{opt.sub}</small>
                  </span>
                </label>
              ))}
            </div>
            {preset === "recommended" && (
              <p className="field-warn" role="note">
                {isZh
                  ? "混合档尚未独立校准（隐式 32 + 显式 40）。库外盲测建议用标准档，跨供应商复核请用深度档。"
                  : "Mixed probes lack separate calibration (32 stealth + 40 explicit). Use Standard for blind checks and Deep across providers."}
              </p>
            )}
          </div>

          {/* Budget Summary & Advanced Toggle */}
          <div className="cost-line">
            <div className="cost-meta">
              {isBatchMode ? (
                <>
                  <span>
                    <b className="mono">{batchPlan.models.length}</b>{" "}
                    {isZh ? "个模型" : "models"}
                  </span>
                  <span>
                    <b className="mono">{batchPlan.totalEstimatedCalls}</b>{" "}
                    {strings.check.callsUnit}
                  </span>
                  {autoStage2 && (
                    <small style={{ color: "var(--ink-3)" }}>
                      {isZh ? "串行核验，可疑自动复核" : "Sequential, auto re-check"}
                    </small>
                  )}
                </>
              ) : (
                <>
                  <span>
                    <b className="mono">{presetCallCount}</b> {strings.check.callsUnit}
                  </span>
                  {autoStage2 && (
                    <small style={{ color: "var(--ink-3)" }}>
                      {isZh ? "可疑时自动复核" : "Auto re-check on suspicious"}
                    </small>
                  )}
                </>
              )}
            </div>
            <button
              type="button"
              className="btn ghost sm adv-toggle-btn"
              aria-expanded={showAdv}
              onClick={() => setShowAdv((v) => !v)}
            >
              <IconSliders size={13} />
              <span>{isZh ? "高级" : "Advanced"}</span>
              <IconChevronDown size={13} className="adv-chev" />
            </button>
          </div>

          {/* Collapsible Advanced Drawer */}
          {showAdv && (
            <div className="adv-drawer">
              {isBatchMode && preset !== "stealth" && (
                <div className="switch-row" style={{ marginTop: 0 }}>
                  <label htmlFor="check-batch-stealth">
                    {isZh
                      ? "批量附带伪装防作弊加测（+32 题/模型）"
                      : "Add stealth anti-probe round (+32 / model)"}
                  </label>
                  <input
                    id="check-batch-stealth"
                    type="checkbox"
                    className="switch"
                    checked={batchIncludeStealth}
                    onChange={(e) => setBatchIncludeStealth(e.target.checked)}
                  />
                </div>
              )}

              <div className="switch-row" style={{ marginTop: 0 }}>
                <label htmlFor="check-auto-s2">{strings.check.autoRecheckLabel}</label>
                <input
                  id="check-auto-s2"
                  type="checkbox"
                  className="switch"
                  checked={autoStage2}
                  disabled={running || confirmRunning}
                  onChange={(e) => {
                    setAutoStage2(e.target.checked);
                    if (!e.target.checked) setAutoBlind(false);
                  }}
                />
              </div>

              {transport === "relay" && (
                <div className="switch-row" style={{ marginTop: 0 }}>
                  <label htmlFor="check-auto-blind">
                    {isZh
                      ? "自动盲复核（最多另加 15 题）"
                      : "Auto blind check (up to 15 extra probes)"}
                  </label>
                  <input
                    id="check-auto-blind"
                    type="checkbox"
                    className="switch"
                    checked={autoStage2 && autoBlind}
                    disabled={!autoStage2 || running || confirmRunning}
                    onChange={(e) => setAutoBlind(e.target.checked)}
                  />
                </div>
              )}

              <div>
                <label className="fl" htmlFor="check-proto" style={{ marginTop: 0 }}>
                  <span>{strings.check.protocolLabel}</span>
                </label>
                <Select
                  id="check-proto"
                  value={protocol}
                  ariaLabel={strings.check.protocolLabel}
                  onChange={(v) => setProtocol(v as ApiProtocol)}
                  options={SELECTABLE_PROTOCOLS.map((p) => ({
                    value: p,
                    label: formatProtocolLabel(p, locale),
                  }))}
                  searchLabel={strings.common.selectSearchPlaceholder}
                  emptyLabel={strings.common.selectNoMatch}
                />
              </div>

              {(protocol === "cloudflare" || protocol === "cloudflare-gateway") && (
                <div>
                  <label className="fl" htmlFor="check-cf-acc" style={{ marginTop: 0 }}>
                    <span>{strings.check.accountIdLabel}</span>
                  </label>
                  <input
                    id="check-cf-acc"
                    type="text"
                    className="in mono"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    placeholder={strings.check.accountIdPlaceholder}
                    autoComplete="off"
                  />
                </div>
              )}

              <div className="switch-row" style={{ marginTop: 0 }}>
                <label htmlFor="check-fold-system">{strings.check.foldSystemLabel}</label>
                <input
                  id="check-fold-system"
                  type="checkbox"
                  className="switch"
                  checked={foldSystemIntoUser}
                  onChange={(e) => setFoldSystemIntoUser(e.target.checked)}
                />
              </div>

              <CustomHeadersEditor
                rows={customHeaders}
                onChange={setCustomHeaders}
                strings={strings}
                idPrefix="check-hdr"
              />
            </div>
          )}

          <button
            type="submit"
            className="btn primary btn-run"
            disabled={
              !baseUrl.trim() || (isBatchMode ? batchPlan.models.length === 0 : !model.trim())
            }
          >
            <IconPlay size={15} filled />
            <span>
              {isBatchMode
                ? isZh
                  ? `开始批量检测（${batchPlan.models.length} 个模型）`
                  : `Start Batch Check (${batchPlan.models.length} models)`
                : strings.check.startBtn}
            </span>
            <IconArrowRight size={15} />
          </button>

          <div className="safe-line">
            <IconShield size={13} />
            <span>
              {isZh
                ? "密钥仅用于本次实时检测，不落盘、不上传第三方"
                : "API key is used only for this live check and never persisted"}
            </span>
          </div>
      </form>
    </DaylightSetupShell>
  );
};
