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
import type { EasyInjectedAudit } from "../easy/types.js";
import type {
  AuditResultPayload,
  DemoScenarioSummary,
  LibraryModelSummary,
  PointCloudMap,
  ThemePreference,
} from "../types.js";
import { rgb255ToHex, safeCssHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { MatchRanking } from "./MatchRanking.js";
import { ProofSheet, type FactEntry } from "./ProofSheet.js";
import { DistanceReadoutTable } from "./SwatchBook.js";
import {
  DeepInspectionPanel,
  type DeepInspectionTab,
} from "./shared/DeepInspectionPanel.js";
import {
  ApiKeyInput,
  CloseIcon,
  CustomHeadersEditor,
  EndpointHttpHint,
  matchProviderPresetByUrl,
  PROVIDER_PRESETS,
  PresetModeGrid,
  ProviderPresetChips,
  RunActionButton,
  TransportSwitch,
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
}

const DEMO_SHORT_ZH: Record<string, string> = {
  match: "真实模型验证",
  swap: "跨厂商偷换",
  downgrade: "同家族降级",
  drift: "跨网关稳定性",
};

const DEMO_SHORT_EN: Record<string, string> = {
  match: "Authentic Match",
  swap: "Cross-Vendor Swap",
  downgrade: "Same-Family Downgrade",
  drift: "Cross-Gateway Drift",
};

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
}) => {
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

  const abortRef = useRef<AbortController | null>(null);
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

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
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
    if (!running && !confirmRunning) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (confirmRunning) confirmAbortRef.current?.abort();
      else abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running, confirmRunning]);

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
    setPreset(ctx.preset);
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
    setElapsedMs(0);
    setEstTokens(0);
  }, [injectedAudit, onTransportChange]);

  useEffect(() => {
    if (!prefillModel) return;
    const bareId = prefillModel.startsWith("@cf/") ? prefillModel : shortModelId(prefillModel);
    setModel(bareId);
    setModelUserEdited(true);
    setClaimedManual(false);
    setModelInvalid(false);
    setModelError(null);
    onPrefillConsumed();
    modelInputRef.current?.focus();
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

  const handleAuditSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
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
    railFormRef.current?.requestSubmit();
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
    const modeWord =
      preset === "recommended"
        ? locale === "zh-CN"
          ? "混合实验 72（隐式32+显式40）"
          : "Mixed 72 (beta)"
        : preset === "quick"
          ? locale === "zh-CN"
            ? "快速 30"
            : "Quick 30"
          : preset === "standard"
            ? locale === "zh-CN"
              ? "标准 60"
              : "Standard 60"
            : preset === "deep"
              ? locale === "zh-CN"
                ? "深度 120"
                : "Deep 120"
              : locale === "zh-CN"
                ? "伪装 32"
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

  return (
    <div className="shell">
      {/* ================= Left Specimen Rail ================= */}
      <aside className="rail" aria-label={locale === "zh-CN" ? "检测参数" : "Check Settings"}>
        <div className="rail-scroll">
        <form id="check-run-form" ref={railFormRef} onSubmit={handleAuditSubmit} noValidate>
          {/* 01 Endpoint */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">01</span>
              {strings.check.sectionEndpoint}
            </h3>

            <div className="fl">
              <span>{strings.check.quickPreset}</span>
            </div>
            <ProviderPresetChips
              selected={provider}
              ariaLabel={strings.check.quickPreset}
              onSelect={handleSelectProvider}
              strings={strings}
            />

            <label className="fl" htmlFor="check-url">
              <span>{strings.check.baseUrlLabel}</span>
            </label>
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

            <label className="fl" htmlFor="check-key">
              <span>{strings.check.apiKeyLabel}</span>
            </label>
            <ApiKeyInput
              id="check-key"
              value={apiKey}
              onChange={setApiKey}
              showKey={showKey}
              onToggleShowKey={() => setShowKey((v) => !v)}
              strings={strings}
            />
          </section>

          {/* 02 Model ID & Claimed Baseline */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">02</span>
              {strings.check.sectionModel}
            </h3>

            <label className="fl" htmlFor="check-model">
              <span>{strings.check.modelLabel}</span>
            </label>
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
                setModel(e.currentTarget.value);
                setModelUserEdited(true);
                if (e.currentTarget.validity.valid) {
                  setModelInvalid(false);
                  setModelError(null);
                }
              }}
            />
            {modelError && <p className="field-err">{modelError}</p>}

            <label className="fl" htmlFor="check-claimed">
              <span>{strings.check.claimedLabel}</span>
            </label>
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
                  label: hasMergedGptTiers(m) ? m.displayName : formatModelDisplayLabel(m.id, m.agentEnrollment),
                  aliases: m.aliases,
                })),
              ]}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />

            {effectiveClaimedId && (
              <div className="fl" style={{ marginTop: "6px", marginBottom: 0 }}>
                <span className="hint">{formatBindingLabel(currentBinding, locale)}</span>
                {claimedManual && (
                  <button
                    type="button"
                    className="fl-link"
                    onClick={() => {
                      setClaimedManual(false);
                    }}
                  >
                    {strings.check.rebindAuto}
                  </button>
                )}
              </div>
            )}

            {showDeepSeekV41FlashWarn && (
              <p className="field-warn" role="note">
                {strings.check.deepseekV41FlashVersionWarn}
              </p>
            )}
            {!effectiveClaimedId && preset === "quick" && (
              <p className="field-warn" role="note">
                {strings.check.blindStandardHint}
              </p>
            )}

            {effectiveClaimedId && matchedLibraryModel && (
              <button
                type="button"
                className="libhit-btn"
                title={strings.results.rankingClickHint}
                onClick={() => onInspectModel(matchedLibraryModel.id)}
              >
                <span className="vdot ok" />
                <span>
                  {strings.check.matchedLibraryBadge}  <span className="mono">{matchedLibraryModel.cellCount}</span>{" "}
                  {strings.library.cellsUnit}
                  {matchedLibraryModel.totalPoints ? (
                    <>
                      {"  "}
                      <span className="mono">{matchedLibraryModel.totalPoints}</span>{" "}
                      {strings.library.pointsUnit}
                    </>
                  ) : null}
                </span>
                <span className="sig" aria-hidden="true">
                  {matchedLibraryModel.signatureSwatches.slice(0, 6).map((hx, idx) => (
                    <i key={idx} style={{ backgroundColor: safeCssHex(hx) }} />
                  ))}
                </span>
              </button>
            )}

            {stealthMissing && matchedLibraryModel && (
              <p className="field-warn" style={{ marginTop: "8px" }}>
                {strings.check.stealthMissingWarn(
                  formatModelDisplayLabel(
                    matchedLibraryModel.id,
                    matchedLibraryModel.agentEnrollment
                  )
                )}
              </p>
            )}
          </section>

          {/* 03 Sampling */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">03</span>
              {strings.check.sectionSampling}
            </h3>

            <PresetModeGrid
              name="preset"
              value={preset}
              onChange={setPreset}
              locale={locale}
              strings={strings}
            />

            <div className="switch-row">
              <label htmlFor="check-auto-s2">
                {strings.check.autoRecheckLabel}
              </label>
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
              <div className="switch-row">
                <label htmlFor="check-auto-blind">
                  {locale === "zh-CN" ? "自动盲复核（最多另加 15 题）" : "Auto blind check (up to 15 extra probes)"}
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

            <details className="adv">
              <summary>{strings.check.moreOptions}</summary>

              <div className="fl">
                <span>{strings.check.transportLabel}</span>
              </div>
              <TransportSwitch
                value={transport}
                onChange={onTransportChange}
                strings={strings}
              />

              <label className="fl" htmlFor="check-proto">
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

              {(protocol === "cloudflare" || protocol === "cloudflare-gateway") && (
                <>
                  <label className="fl" htmlFor="check-cf-acc">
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
                </>
              )}

              <div className="switch-row">
                <label htmlFor="check-fold-system">
                  {strings.check.foldSystemLabel}
                </label>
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
            </details>

          </section>

          {/* The visible submit button is the pinned footer button (form="check-run-form").
              This one only keeps Enter-to-submit working inside the form's text fields,
              which needs a default submit button inside the form itself. */}
          <button
            type="submit"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            disabled={!baseUrl.trim() || !model.trim()}
          />
        </form>
        </div>

        {/* Pinned action dock: the run / stop control and the offline demos never scroll
            out of view (at 1440×900 both used to sit below the rail's fold). */}
        <div className="rail-foot">
          {demos.length > 0 && (
            <div>
              <p className="rail-foot-h">{strings.check.demosTitle}</p>
              <div
                className="demos"
                role="group"
                aria-label={strings.check.demosTitle}
              >
                {demos.map((d) => {
                  const vCls =
                    d.expectedVerdict === "match"
                      ? "ok"
                      : d.expectedVerdict === "suspicious"
                        ? "warn"
                        : "bad";
                  const shortTitle =
                    locale === "zh-CN"
                      ? DEMO_SHORT_ZH[d.id] ?? d.title["zh-CN"]
                      : DEMO_SHORT_EN[d.id] ?? d.title["en-US"];
                  const pair = `${shortModelId(d.claimedModel)} → ${shortModelId(d.actualModel)}`;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className="demo"
                      aria-pressed={activeDemoId === d.id}
                      disabled={running}
                      title={`${shortTitle}（${pair}）：${d.description[locale]}`}
                      onClick={() => void handleRunDemo(d.id, 1)}
                    >
                      <span className={`vdot ${vCls}`} />
                      <span className="t">{shortTitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <RunActionButton
            running={running || confirmRunning}
            disabled={!baseUrl.trim() || !model.trim()}
            formId="check-run-form"
            startLabel={strings.check.startBtn}
            stopLabel={strings.check.stopBtn}
            badgeContent={
              <>
                <span className="mono">{presetCallCount}</span>{" "}
                {strings.check.callsUnit}
              </>
            }
            onStop={() => (confirmRunning ? confirmAbortRef : abortRef).current?.abort()}
          />
        </div>
      </aside>

      {/* ================= Right Proof Canvas ================= */}
      <div className="canvas">
        {errorMsg && (
          <div className={`notice-bar ${aborted ? "is-info" : "is-error"}`} role="alert">
            <span>
              {aborted ? "" : strings.common.errorPrefix}
              {errorMsg}
            </span>
            <button type="button" className="btn sm" onClick={handleRetry}>
              {locale === "zh-CN" ? "重试" : "Retry"}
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
                    setTimeout(() => railFormRef.current?.requestSubmit(), 0);
                  }}
                >
                  {strings.check.pongRetryFold}
                </button>
              )}
            </div>
          )}

        <ProofSheet
          mode="verify"
          phase={phase}
          locale={locale}
          strings={strings}
          libraryCount={libraryModels.length}
          samples={samples}
          totalExpected={totalCalls}
          inFlight={running ? Math.min(concurrency, Math.max(0, totalCalls - samples.length)) : 0}
          runningHeadline={runningHeadline}
          runningSummary={runningSummary}
          runningFacts={runningFacts}
          onAbort={() => abortRef.current?.abort()}
          verifyReport={effectiveReport}
          doneFacts={doneFacts}
          canStage2={canStage2}
          stage2ExtraCalls={
            activeDemoId
              ? result?.report.recommendedStage2?.calls ??
                estimateStage2Calls(result?.samples ?? samples, "append")
              : result?.report.recommendedStage2?.calls ??
                estimateStage2Calls(result?.samples ?? samples, "independent")
          }
          stage2Label={
            activeDemoId
              ? result?.report.recommendedStage2?.mode === "independent"
                ? strings.results.stage2DemoIndependentBtn(
                    result.report.recommendedStage2.calls
                  )
                : strings.results.stage2DemoAppendBtn(
                    result?.report.recommendedStage2?.calls ??
                      estimateStage2Calls(result?.samples ?? samples, "append")
                  )
              : isQuick10CellSamples(result?.samples ?? samples)
                ? strings.results.stage2IndependentBtn(60)
                : undefined
          }
          onStage2={() => void handleStage2("independent")}
          stage2AppendExtraCalls={
            !activeDemoId && isQuick10CellSamples(result?.samples ?? samples) ? 30 : undefined
          }
          onStage2Append={
            !activeDemoId && isQuick10CellSamples(result?.samples ?? samples)
              ? () => void handleStage2("append")
              : undefined
          }
          onExportJson={result ? exportReport : undefined}
          canSaveBaseline={Boolean(result && !activeDemoId)}
          baselineSaved={baselineSaved}
          onSaveBaseline={() => void handleSaveAsBaseline()}
          extraNotice={
            sigCheckNotice || confirmRunning || confirmResult || confirmationCancelled ? (
              <>
                {sigCheckNotice}
                {confirmationCancelled && (
                  <div className="notice-bar is-info" role="status">
                    {locale === "zh-CN" ? "盲复核已停止，保留主测结果。" : "Blind check stopped. Main results retained."}
                  </div>
                )}
                {confirmRunning && (
                  <div className="notice-bar is-info" role="status">
                    <span>
                      {locale === "zh-CN" ? "正在盲复核" : "Running blind check"}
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
                        {locale === "zh-CN"
                          ? `盲复核有效 ${confirmResult.confirmValidCount}/${confirmResult.confirmSampleCount} 条。`
                          : `Blind check · ${confirmResult.confirmValidCount}/${confirmResult.confirmSampleCount} valid. `}
                      </strong>
                      {locale === "zh-CN" ? confirmResult.summary : describeConfirmation(confirmResult)}
                    </span>
                  </div>
                )}
              </>
            ) : undefined
          }
          extraActions={
            canRunSigCheck || canRunBlindConfirm ? (
              <>
                {canRunBlindConfirm && result && (
                  <button
                    type="button"
                    className="btn"
                    disabled={confirmRunning}
                    onClick={() => void triggerBlindConfirmation(result)}
                  >
                    {confirmRunning
                      ? locale === "zh-CN" ? "盲复核中…" : "Checking…"
                      : locale === "zh-CN" ? "盲复核（最多 15 题）" : "Blind check (up to 15 probes)"}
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

        {result && !running && (
          <div className="reveal">
            <div className="two">
              <MatchRanking
                candidates={result.report.topCandidates}
                verdict={result.report.verdict}
                claimedModelId={claimedResolvedId || result.report.claimedModelInput}
                attributionTentative={
                  result.report.verdict !== "match" &&
                  result.report.attributionConfirmed === false
                }
                attributionGate={result.report.attributionGate}
                libraryCount={libraryModels.length}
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
        )}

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
            queryPointsByCell={result?.queryPointsByCell}
            candidatePointsByCell={result?.topCandidatePointsByCell}
            liveSamples={phase === "running" ? samples : result?.samples ?? samples}
            expectedSlotsPerCell={expectedSlotsPerCell}
            cellDistancesByCell={result?.cellDistancesByCell}
            candidateDistancesByCell={result?.topCandidateCellDistancesByCell}
            selectedCell={selectedCell}
            onSelectCell={handleSelectDnaCell}
            prompts={prompts}
            locale={locale}
            strings={strings}
          />
        )}

        {result && !running && (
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
                locale === "zh-CN"
                  ? `对照 ${shortModelId(dnaRefLabel)}`
                  : `Ref ${shortModelId(dnaRefLabel)}`
              }
              queryLabel={strings.results.dnaQueryCol}
              candidateLabel={
                !isCandSameAsClaimed && topCandidateId
                  ? locale === "zh-CN"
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
        )}
      </div>
    </div>
  );
};
