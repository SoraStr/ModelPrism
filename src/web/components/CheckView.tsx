import React, { useEffect, useMemo, useRef, useState } from "react";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import {
  autoBindClaimedModel,
  formatBindingLabel,
  resolveModelBinding,
  type ModelBinding,
} from "../../core/modelBinding.js";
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
  runDemoStream,
  runThinkingSignatureCheck,
  saveBaseline,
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
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { MatchRanking } from "./MatchRanking.js";
import { ProofSheet, type FactEntry } from "./ProofSheet.js";
import { RgbCubeCanvas } from "./RgbCubeCanvas.js";
import { DistanceReadoutTable, SwatchBook } from "./SwatchBook.js";
import { TechnicalDrawer } from "./TechnicalDrawer.js";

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

type ProviderKey = "openai" | "anthropic" | "openrouter" | "deepseek" | "custom";
type DeepTab = "space" | "book" | "log";

const PROVIDER_PRESETS: Record<
  ProviderKey,
  { baseUrl: string; protocol: ApiProtocol; defaultModel: string; defaultRef: string }
> = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-chat",
    defaultModel: "gpt-4o",
    defaultRef: "",
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic-messages",
    defaultModel: "claude-sonnet-5",
    defaultRef: "",
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    protocol: "openai-chat",
    defaultModel: "claude-sonnet-5",
    defaultRef: "",
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai-chat",
    defaultModel: "deepseek-chat",
    defaultRef: "",
  },
  custom: {
    baseUrl: "",
    protocol: "auto",
    defaultModel: "",
    defaultRef: "",
  },
};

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

function downloadJson(filename: string, data: unknown) {
  const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "-");
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.click();
  URL.revokeObjectURL(url);
}

function estimateStage2Calls(samples: readonly ProbeSample[]): number {
  if (samples.length === 0) return 30;
  if (samples.every((s) => String(s.task_id || "").startsWith("imp_"))) return 32;
  const langs = new Set(samples.map((s) => String(s.lang || "").toLowerCase()));
  if (langs.has("ru") || langs.has("ar")) return 120;
  if (langs.has("zh")) return 60;
  return 30;
}

function modelCellsToPointCloud(
  refModel: ReferenceModel | null,
  preferImplicit: boolean
): PointCloudMap {
  if (!refModel) return {};
  const source =
    preferImplicit && refModel.implicitCells && Object.keys(refModel.implicitCells).length > 0
      ? refModel.implicitCells
      : Object.keys(refModel.cells).length > 0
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
  const [preset, setPreset] = useState<ProbePreset>("quick");
  const [autoStage2, setAutoStage2] = useState(true);
  const [accountId, setAccountId] = useState("");

  const [urlError, setUrlError] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [urlInvalid, setUrlInvalid] = useState(false);
  const [modelInvalid, setModelInvalid] = useState(false);

  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [samples, setSamples] = useState<ProbeSample[]>([]);
  const [totalCalls, setTotalCalls] = useState(30);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [estTokens, setEstTokens] = useState(0);
  const [result, setResult] = useState<AuditResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [deepTab, setDeepTab] = useState<DeepTab>("space");
  const [baselineSaved, setBaselineSaved] = useState(false);
  const [previewRefModel, setPreviewRefModel] = useState<ReferenceModel | null>(null);
  const [aborted, setAborted] = useState(false);
  const [foldSystemIntoUser, setFoldSystemIntoUser] = useState(false);
  const [sigCheckRunning, setSigCheckRunning] = useState(false);
  const [sigCheckResult, setSigCheckResult] = useState<ThinkingSignatureCheckResult | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const railFormRef = useRef<HTMLFormElement | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const deepSecRef = useRef<HTMLElement | null>(null);
  const refDetailCache = useRef<Map<string, ReferenceModel>>(new Map());
  const lastInjectedTokenRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // The stop button carries an "ESC" hint, so Escape must actually stop the run.
  // A modal dialog on top owns Escape (it closes the dialog instead).
  useEffect(() => {
    if (!running) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running]);

  useEffect(() => {
    if (!injectedAudit || lastInjectedTokenRef.current === injectedAudit.token) return;
    lastInjectedTokenRef.current = injectedAudit.token;
    runSeqRef.current += 1;
    abortRef.current?.abort();
    const ctx = injectedAudit.endpointContext;
    setRunning(false);
    setActiveDemoId(null);
    setProvider("custom");
    if (ctx.baseUrl) setBaseUrl(ctx.baseUrl);
    setApiKey(ctx.apiKey);
    setModel(ctx.requestModelId);
    setModelUserEdited(true);
    setClaimedId(ctx.claimedModelId);
    setClaimedManual(!ctx.claimedModelId);
    setProtocol(ctx.protocol);
    setPreset(ctx.preset);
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

  const effectiveClaimedId = claimedManual ? claimedId : currentBinding.claimedModelId ?? "";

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
          refModelId: mb ? mb.claimedModelId ?? undefined : effectiveClaimedId || undefined,
          claimedBinding: mb ? (mb.source === "manual" ? "manual" : "auto") : undefined,
          stageUsed: result.report.stageUsed,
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
  }, [locale, result, running, effectiveClaimedId]);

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
      if (p.defaultRef) {
        setClaimedId(p.defaultRef);
        setClaimedManual(true);
      } else {
        setClaimedManual(false);
      }
      setModelUserEdited(false);
    }
    setUrlInvalid(false);
    setUrlError(null);
  };

  const resetRunState = (nextTotal: number) => {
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
      setTotalCalls((prev) => prev + 30);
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
          previousSamples: stage === 2 ? samples : undefined,
        },
        {
          onStart: (d) => {
            if (stage === 1 && typeof d.total === "number" && d.total > 0) {
              setTotalCalls(d.total);
            } else if (stage === 2 && typeof d.totalSamples === "number" && d.totalSamples > 0) {
              setTotalCalls(d.totalSamples);
            }
          },
          onSample: (d) => {
            setSamples((prev) => [...prev, d.sample]);
            const prog = d.progress ?? d;
            if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
            if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
              setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
            }
          },
          onResult: (payload) => {
            setResult(payload);
            setSamples(payload.samples);
            onAnnounce(payload.report.headline);
          },
          onError: (msg) => {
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
    stage1Samples: ProbeSample[],
    controller: AbortController
  ) => {
    const baseCount = stage1Samples.length;
    const extra = estimateStage2Calls(stage1Samples);
    setTotalCalls(baseCount + extra);

    await runAuditStream(
      {
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        model: model.trim(),
        protocol,
        accountId: accountId.trim() || undefined,
        preset: "stage2",
        refModelId: effectiveClaimedId || undefined,
        claimedBinding: claimedManual ? "manual" : "auto",
        locale,
        concurrency,
        previousSamples: stage1Samples,
        transport,
        foldSystemIntoUser,
      },
      {
        onStart: (d) => {
          const nextTotal =
            d.totalSamples ??
            (typeof d.total === "number" && d.total > 0 ? baseCount + d.total : 0);
          if (nextTotal > 0) setTotalCalls(nextTotal);
        },
        onSample: (d) => {
          setSamples((prev) => [...prev, d.sample]);
          const prog = d.progress ?? d;
          if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
          if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
            setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
          }
        },
        onResult: (payload) => {
          setResult(payload);
          setSamples(payload.samples);
          onAnnounce(payload.report.headline);
        },
        onError: (msg) => setErrorMsg(msg),
      },
      controller.signal
    );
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
    setSigCheckResult(null);
    const expectedTotal =
      preset === "quick" ? 30 : preset === "standard" ? 60 : preset === "deep" ? 120 : 32;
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
        },
        {
          onStart: (d) => {
            if (typeof d.total === "number" && d.total > 0) {
              setTotalCalls(d.total);
            }
          },
          onSample: (d) => {
            setSamples((prev) => [...prev, d.sample]);
            const prog = d.progress ?? d;
            if (prog.elapsedMs != null) setElapsedMs(prog.elapsedMs);
            if (prog.estimatedInputTokens != null || prog.estimatedOutputTokens != null) {
              setEstTokens((prog.estimatedInputTokens ?? 0) + (prog.estimatedOutputTokens ?? 0));
            }
          },
          onResult: (payload) => {
            stage1Payload = payload;
            setResult(payload);
            setSamples(payload.samples);
            onAnnounce(payload.report.headline);
          },
          onError: (msg) => {
            setAborted(false);
            setErrorMsg(msg);
          },
        },
        controller.signal
      );
      noteAbort(controller, seq);

      // Automatic Stage-2 confirmation when borderline & autoStage2 enabled
      const s1 = stage1Payload as AuditResultPayload | null;
      if (
        autoStage2 &&
        s1 &&
        !controller.signal.aborted &&
        s1.report.recommendStage2 &&
        s1.report.stageUsed === "stage1"
      ) {
        await runLiveStage2Internal(s1.samples, controller);
        noteAbort(controller, seq);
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

  const handleStage2 = async () => {
    if (activeDemoId) {
      await handleRunDemo(activeDemoId, 2);
      return;
    }
    if (!result) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    setRunning(true);
    setAborted(false);
    setErrorMsg(null);
    try {
      await runLiveStage2Internal(samples, controller);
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

  const presetCallCount =
    preset === "quick" ? 30 : preset === "standard" ? 60 : preset === "deep" ? 120 : 32;
  const expectedSlotsPerCell = preset === "stealth" ? 2 : 3;

  const previewPointsByCell = useMemo(
    () => modelCellsToPointCloud(previewRefModel, preset === "stealth"),
    [previewRefModel, preset]
  );

  const dnaRefPoints =
    phase === "done" && result ? result.referencePointsByCell : previewPointsByCell;
  const dnaRefLabel =
    phase === "done" && result
      ? result.targetModelId ?? result.report.claimedModelInput
      : matchedLibraryModel?.id ?? (model.trim() || "—");

  const topCandidateId = result?.report.topCandidate?.modelId ?? "";
  const claimedResolvedId = result?.targetModelId ?? result?.report.claimedModelResolved?.modelId ?? "";
  const isCandSameAsClaimed = Boolean(topCandidateId && topCandidateId === claimedResolvedId);

  const runningFacts = useMemo<FactEntry[]>(() => {
    const epText = activeDemoId
      ? "replay://holdout/S3"
      : baseUrl.replace(/^https?:\/\//, "").split("/")[0] || "—";
    const modeWord =
      preset === "quick"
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
              ? "隐蔽 32"
              : "Stealth 32";
    const list: FactEntry[] = [
      { label: locale === "zh-CN" ? "端点" : "Endpoint", value: epText },
      {
        label: locale === "zh-CN" ? "通道" : "Transport",
        plain: true,
        value: activeDemoId
          ? locale === "zh-CN"
            ? "本地回放"
            : "Local Replay"
          : transport === "relay"
            ? locale === "zh-CN"
              ? "边缘中转"
              : "Edge Relay"
            : locale === "zh-CN"
              ? "浏览器直连"
              : "Direct",
      },
      { label: locale === "zh-CN" ? "模式" : "Mode", value: modeWord, plain: true },
      { label: locale === "zh-CN" ? "并发" : "Concurrency", value: String(concurrency) },
      {
        label: "Stage-2",
        plain: true,
        value: autoStage2
          ? locale === "zh-CN"
            ? "临界时自动"
            : "Auto"
          : locale === "zh-CN"
            ? "手动"
            : "Manual",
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
    const totalTok = result.usageSummary
      ? result.usageSummary.inputTokens +
        result.usageSummary.outputTokens +
        result.usageSummary.reasoningTokens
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
      ? mb.claimedModelId ?? (locale === "zh-CN" ? "未收录（盲测）" : "Unlisted (blind)")
      : rep.claimedModelResolved?.modelId ?? rep.claimedModelInput;
    const items: FactEntry[] = [
      {
        label: locale === "zh-CN" ? "模型 ID → 声称" : "Model ID → Claimed",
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
    items.push({
      label: locale === "zh-CN" ? "有效" : "Valid",
      value: `${rep.queryStats.validResponses}/${rep.queryStats.totalResponses}`,
    });
    if (rep.reasoningProfileUsed) {
      const cotPct =
        rep.observedCotRate != null ? ` (${Math.round(rep.observedCotRate * 100)}%)` : "";
      items.push({
        label: locale === "zh-CN" ? "匹配基线" : "Baseline",
        value:
          rep.reasoningProfileUsed === "cot_low"
            ? `CoT${cotPct}`
            : `Standard${rep.observedCotRate ? cotPct : ""}`,
      });
    }
    if (rep.queryStats.medianLatencyMs != null) {
      items.push({
        label: locale === "zh-CN" ? "中位延迟" : "Median Latency",
        value: `${(rep.queryStats.medianLatencyMs / 1000).toFixed(1)} s`,
      });
    }
    if (totalTok > 0) {
      items.push({ label: "Token", value: totalTok.toLocaleString() });
    }
    return items;
  }, [result, locale]);

  const activeDemoMeta = useMemo(
    () => (activeDemoId ? demos.find((d) => d.id === activeDemoId) ?? null : null),
    [demos, activeDemoId]
  );

  const runningHeadline = activeDemoMeta
    ? locale === "zh-CN"
      ? `正在向 ${activeDemoMeta.claimedModel} 发送 ${totalCalls} 次色彩探针`
      : `Sending ${totalCalls} color probes to ${activeDemoMeta.claimedModel}`
    : locale === "zh-CN"
      ? `正在向 ${model.trim()} 发送 ${totalCalls} 次色彩探针`
      : `Sending ${totalCalls} color probes to ${model.trim()}`;

  const runningSummary = activeDemoMeta
    ? locale === "zh-CN"
      ? `回放留出集：${activeDemoMeta.title["zh-CN"]}。参考分布已从指纹库载入，实测颜色到达后逐格落版。`
      : `Replaying held-out cohort: ${activeDemoMeta.title["en-US"]}. Live swatches populate slots on arrival.`
    : locale === "zh-CN"
      ? "声称参考分布已载入，实测颜色返回后将实时落入对应探针槽位。"
      : "Reference bands loaded; incoming endpoint responses drop into probe slots in real time.";

  const canStage2 = Boolean(
    result &&
      result.report.stageUsed === "stage1" &&
      (result.report.recommendStage2 ||
        result.report.verdict === "suspicious" ||
        (activeDemoId && ["swap", "downgrade"].includes(activeDemoId)))
  );

  const validRatio = result
    ? result.report.queryStats.validResponses /
      Math.max(1, result.report.queryStats.totalResponses)
    : 1;
  const showPartial = Boolean(
    result && !running && !result.report.recommendStage2 && validRatio < 0.8
  );

  const deepTabs: { id: DeepTab; label: string }[] = [
    { id: "space", label: locale === "zh-CN" ? "3D RGB100 空间" : "3D RGB100 Space" },
    { id: "book", label: locale === "zh-CN" ? "原始采样  色卡" : "Swatch Book" },
    { id: "log", label: locale === "zh-CN" ? "探针明细表" : "Probe Log" },
  ];

  const handleDeepTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const order = deepTabs.map((t) => t.id);
    const i = order.indexOf(deepTab);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % order.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + order.length) % order.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = order.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = order[next];
    setDeepTab(id);
    e.currentTarget.querySelector<HTMLButtonElement>(`#chk-tab-${id}`)?.focus();
  };

  const stealthMissing =
    preset === "stealth" &&
    matchedLibraryModel != null &&
    !matchedLibraryModel.hasImplicitCanary;

  return (
    <div className="shell">
      {/* ================= Left Specimen Rail ================= */}
      <aside className="rail" aria-label={locale === "zh-CN" ? "验真参数" : "Verification Specimen"}>
        <div className="rail-scroll">
        <form id="check-run-form" ref={railFormRef} onSubmit={handleAuditSubmit} noValidate>
          {/* 01 Endpoint */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">01</span>
              {locale === "zh-CN" ? "端点" : "Endpoint"}
              <em>ENDPOINT</em>
            </h3>

            <div className="fl">
              <span>{strings.check.transportLabel}</span>
            </div>
            <div className="seg" role="group" aria-label={strings.check.transportLabel}>
              <button
                type="button"
                aria-pressed={transport === "relay"}
                onClick={() => onTransportChange("relay")}
              >
                {strings.check.transportRelay}
              </button>
              <button
                type="button"
                aria-pressed={transport === "direct"}
                onClick={() => onTransportChange("direct")}
              >
                {strings.check.transportDirect}
              </button>
            </div>
            <p className="fl" style={{ marginTop: "6px", marginBottom: "2px" }}>
              <span className="hint">
                {transport === "relay"
                  ? strings.check.transportRelayHint
                  : strings.check.transportDirectHint}
              </span>
            </p>

            <div className="fl">
              <span>{locale === "zh-CN" ? "快速填充" : "Quick Preset"}</span>
            </div>
            <div
              className="chips"
              role="group"
              aria-label={locale === "zh-CN" ? "服务商快速填充" : "Provider presets"}
            >
              {(["openai", "anthropic", "openrouter", "deepseek", "custom"] as ProviderKey[]).map(
                (k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={provider === k}
                    onClick={() => handleSelectProvider(k)}
                  >
                    {strings.check.providers[k]}
                  </button>
                )
              )}
            </div>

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
                setBaseUrl(e.currentTarget.value);
                if (e.currentTarget.validity.valid) {
                  setUrlInvalid(false);
                  setUrlError(null);
                }
              }}
            />
            {urlError && <p className="field-err">{urlError}</p>}

            <label className="fl" htmlFor="check-key">
              <span>{strings.check.apiKeyLabel}</span>
              <span className="hint">{strings.check.apiKeyHint}</span>
            </label>
            <div className="in-wrap">
              <input
                id="check-key"
                type={showKey ? "text" : "password"}
                className="in mono"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={strings.check.apiKeyPlaceholder}
                autoComplete="off"
              />
              <button
                type="button"
                className="ibtn"
                aria-label={showKey ? strings.check.hideKey : strings.check.showKey}
                aria-pressed={showKey}
                onClick={() => setShowKey((v) => !v)}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                  <path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" />
                  <circle cx="8" cy="8" r="2" />
                </svg>
              </button>
            </div>
          </section>

          {/* 02 Model ID & Claimed Baseline */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">02</span>
              {locale === "zh-CN" ? "模型与基线" : "Model & Baseline"}
              <em>CLAIMED</em>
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
              }}
              options={[
                { value: "", label: strings.check.blindOption },
                ...libraryModels.map((m) => ({ value: m.id, label: m.id })),
              ]}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />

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

            {matchedLibraryModel ? (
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
            ) : (
              <p className="libhit miss">
                <span className="vdot" />
                <span>{strings.check.blindTestBadge}</span>
              </p>
            )}

            {stealthMissing && matchedLibraryModel && (
              <p className="field-err" style={{ color: "var(--warn)", marginTop: "8px" }}>
                {strings.check.stealthMissingWarn(matchedLibraryModel.id)}
              </p>
            )}
          </section>

          {/* 03 Sampling */}
          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">03</span>
              {locale === "zh-CN" ? "采样" : "Sampling"}
              <em>SAMPLING</em>
            </h3>

            <div className="modes" role="radiogroup" aria-label={strings.check.modeLabel}>
              {(
                [
                  {
                    key: "quick" as const,
                    title: locale === "zh-CN" ? "快速" : "Quick",
                    n: 30,
                    sub: locale === "zh-CN" ? "英文核心" : "EN core",
                  },
                  {
                    key: "standard" as const,
                    title: locale === "zh-CN" ? "标准" : "Standard",
                    n: 60,
                    sub: locale === "zh-CN" ? "中英双语" : "EN + ZH",
                  },
                  {
                    key: "deep" as const,
                    title: locale === "zh-CN" ? "深度" : "Deep",
                    n: 120,
                    sub: locale === "zh-CN" ? "四语全量" : "4 languages",
                  },
                  {
                    key: "stealth" as const,
                    title: locale === "zh-CN" ? "隐蔽" : "Stealth",
                    n: 32,
                    sub: "CSS / JSON",
                  },
                ] as const
              ).map((m) => (
                <label key={m.key} className="mode">
                  <input
                    type="radio"
                    name="preset"
                    value={m.key}
                    checked={preset === m.key}
                    onChange={() => setPreset(m.key)}
                  />
                  <b>{m.title}</b>
                  <span className="n">{m.n}</span>
                  <small>{m.sub}</small>
                </label>
              ))}
            </div>

            <div className="switch-row">
              <label htmlFor="check-auto-s2">
                {locale === "zh-CN" ? "临界时自动 Stage-2 复核" : "Auto Stage-2 on borderline"}
              </label>
              <input
                id="check-auto-s2"
                type="checkbox"
                className="switch"
                checked={autoStage2}
                onChange={(e) => setAutoStage2(e.target.checked)}
              />
            </div>

            <details className="adv">
              <summary>{strings.check.moreOptions}</summary>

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

              <div className="switch-row" style={{ marginTop: "10px" }}>
                <label htmlFor="check-fold-system">
                  {locale === "zh-CN"
                    ? "将 system 合并进 user（防 pong 拦截）"
                    : "Fold system into user (bypass pong stubs)"}
                </label>
                <input
                  id="check-fold-system"
                  type="checkbox"
                  className="switch"
                  checked={foldSystemIntoUser}
                  onChange={(e) => setFoldSystemIntoUser(e.target.checked)}
                />
              </div>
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
              <p className="rail-foot-h">
                {locale === "zh-CN" ? "离线示例（无需 Key）" : "Offline demos (no key needed)"}
              </p>
              <div
                className="demos"
                role="group"
                aria-label={locale === "zh-CN" ? "离线示例" : "Offline demos"}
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

          {/* Distinct keys on purpose: without them React reuses one DOM node and
              patches its type from "button" to "submit" the moment the run ends, so the
              click that stopped the run still submits the form and starts a new one. */}
          {running ? (
            <button
              key="stop"
              type="button"
              className="btn-run is-stop"
              onClick={() => abortRef.current?.abort()}
            >
              <span>{strings.check.stopBtn}</span>
              <span>ESC</span>
            </button>
          ) : (
            <button
              key="run"
              type="submit"
              form="check-run-form"
              className="btn-run"
              disabled={!baseUrl.trim() || !model.trim()}
            >
              <span>
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10 3.2 17 16H3z" />
                </svg>
                {strings.check.startBtn}
              </span>
              <span>
                <span className="mono">{presetCallCount}</span>{" "}
                {locale === "zh-CN" ? "次调用" : "calls"}
              </span>
            </button>
          )}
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
              ×
            </button>
          </div>
        )}

        {showPartial && result && (
          <div className="notice-bar is-warn" role="status">
            <span>
              {strings.results.partialWarn(
                result.report.queryStats.validResponses,
                result.report.queryStats.totalResponses
              )}
            </span>
          </div>
        )}

        {result &&
          !running &&
          !activeDemoId &&
          result.report.anomalies.some((a) => a.code === "probe_interception_pong") && (
            <div className="notice-bar is-warn" role="status">
              <span>
                {locale === "zh-CN"
                  ? "检测到网关拦截返回 msg_ping / pong 假桩，可尝试切隐蔽模式或开启“合并 system 进 user”重测。"
                  : "Gateway returned synthetic msg_ping / pong interception stubs. Try switching to Stealth mode or folding the system prompt into the user message."}
              </span>
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setPreset("stealth");
                  setTimeout(() => railFormRef.current?.requestSubmit(), 0);
                }}
              >
                {locale === "zh-CN" ? "切隐蔽重测" : "Retry Stealth"}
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
                  {locale === "zh-CN" ? "合并 system 重测" : "Fold System & Retry"}
                </button>
              )}
            </div>
          )}

        {result &&
          !running &&
          !activeDemoId &&
          baseUrl.trim() !== "" &&
          (protocol === "anthropic-messages" || model.toLowerCase().includes("claude")) && (
            <div
              className={`notice-bar ${
                sigCheckResult?.status === "forged_uuid_signature"
                  ? "is-error"
                  : sigCheckResult?.status === "ignored_by_proxy"
                    ? "is-warn"
                    : "is-info"
              }`}
              role="status"
            >
              <span>
                {sigCheckResult
                  ? sigCheckResult.status === "verified_strict"
                    ? locale === "zh-CN"
                      ? `1-bit 思考签名校验通过：签名体 ${sigCheckResult.signatureLen} 字符（${sigCheckResult.signatureKind}），篡改 1 bit 后被端点严格拒绝（HTTP ${sigCheckResult.tamperHttpStatus}）。`
                      : `1-bit signature check PASSED: ${sigCheckResult.signatureLen}-char ${sigCheckResult.signatureKind} signature strictly rejected 1-bit tamper (HTTP ${sigCheckResult.tamperHttpStatus}).`
                    : sigCheckResult.status === "forged_uuid_signature"
                      ? locale === "zh-CN"
                        ? `检测到伪造 UUID 思考签名（${sigCheckResult.signatureLen} 字符，非 Anthropic protobuf 信封）。`
                        : `Forged UUID thinking signature detected (${sigCheckResult.signatureLen} chars, not Anthropic protobuf).`
                      : sigCheckResult.status === "ignored_by_proxy"
                        ? locale === "zh-CN"
                          ? `中转层忽略历史 thinking 签名：篡改 1 bit 后端点仍返回 HTTP ${sigCheckResult.tamperHttpStatus}（未执行官方密码学校验）。`
                          : `Proxy ignored tampered thinking signature (HTTP ${sigCheckResult.tamperHttpStatus} on 1-bit flip).`
                        : sigCheckResult.status === "no_thinking_block"
                          ? locale === "zh-CN"
                            ? "本次 1-bit 探测未触发 thinking 签名块。"
                            : "Endpoint did not emit a thinking signature block."
                          : `${locale === "zh-CN" ? "签名核验异常：" : "Signature check error: "}${sigCheckResult.tamperDetail ?? ""}`
                  : locale === "zh-CN"
                    ? "可选：对当前 Claude 端点执行 1-bit thinking 签名完整性校验（仅额外消耗 2 次调用）。"
                    : "Optional: Run a 2-call 1-bit thinking signature integrity probe on this Claude endpoint."}
              </span>
              <button
                type="button"
                className="btn sm"
                disabled={sigCheckRunning}
                onClick={async () => {
                  setSigCheckRunning(true);
                  try {
                    const r = await runThinkingSignatureCheck({
                      baseUrl: baseUrl.trim(),
                      apiKey: apiKey.trim() || undefined,
                      model: model.trim(),
                      protocol: "anthropic-messages",
                      accountId: accountId.trim() || undefined,
                      transport,
                    });
                    setSigCheckResult(r);
                  } finally {
                    setSigCheckRunning(false);
                  }
                }}
              >
                {sigCheckRunning
                  ? locale === "zh-CN"
                    ? "校验中…"
                    : "Checking…"
                  : locale === "zh-CN"
                    ? "1-bit 签名验真"
                    : "1-bit Sig Check"}
              </button>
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
          verifyReport={result?.report}
          doneFacts={doneFacts}
          canStage2={canStage2}
          stage2ExtraCalls={estimateStage2Calls(result?.samples ?? samples)}
          onStage2={() => void handleStage2()}
          onExportJson={
            result
              ? () =>
                  downloadJson(
                    `hueprint-report-${shortModelId(result.report.claimedModelInput)}.json`,
                    result
                  )
              : undefined
          }
          canSaveBaseline={Boolean(result && !activeDemoId)}
          baselineSaved={baselineSaved}
          onSaveBaseline={() => void handleSaveAsBaseline()}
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
                permutationPValue={result.report.permutationPValue}
                locale={locale}
                strings={strings}
              />
            </div>

            <section className="sec" ref={deepSecRef}>
              <div className="sec-h">
                <div
                  className="tabs"
                  role="tablist"
                  aria-label={locale === "zh-CN" ? "深度检视" : "Deep inspection"}
                  onKeyDown={handleDeepTabKey}
                >
                  {deepTabs.map((t) => (
                    <button
                      key={t.id}
                      id={`chk-tab-${t.id}`}
                      type="button"
                      role="tab"
                      aria-selected={deepTab === t.id}
                      aria-controls={`chk-panel-${t.id}`}
                      tabIndex={deepTab === t.id ? 0 : -1}
                      onClick={() => setDeepTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <span className="cube-hint">
                  {deepTab === "space"
                    ? strings.results.cubeDragHint
                    : deepTab === "book"
                      ? locale === "zh-CN"
                        ? "按回收顺序排列  悬停读值"
                        : "Ordered by arrival  Hover to inspect"
                      : locale === "zh-CN"
                        ? "原始响应文本与解析耗时明细"
                        : "Raw visible responses and per-call latency"}
                </span>
              </div>

              <div
                id="chk-panel-space"
                role="tabpanel"
                aria-labelledby="chk-tab-space"
                tabIndex={0}
                hidden={deepTab !== "space"}
              >
                <RgbCubeCanvas
                  referencePointsByCell={result.referencePointsByCell}
                  queryPointsByCell={result.queryPointsByCell}
                  candidatePointsByCell={
                    isCandSameAsClaimed ? undefined : result.topCandidatePointsByCell
                  }
                  refLabel={
                    locale === "zh-CN"
                      ? `声称 ${shortModelId(dnaRefLabel)}`
                      : `Claimed ${shortModelId(dnaRefLabel)}`
                  }
                  queryLabel={locale === "zh-CN" ? "实测接口" : "Measured"}
                  candidateLabel={
                    !isCandSameAsClaimed && topCandidateId
                      ? locale === "zh-CN"
                        ? `候选 ${shortModelId(topCandidateId)}`
                        : `Top-1 ${shortModelId(topCandidateId)}`
                      : undefined
                  }
                  selectedCell={selectedCell}
                  onSelectCell={setSelectedCell}
                  prompts={prompts}
                  locale={locale}
                  theme={theme}
                  strings={strings}
                />
              </div>

              <div
                id="chk-panel-book"
                role="tabpanel"
                aria-labelledby="chk-tab-book"
                tabIndex={0}
                hidden={deepTab !== "book"}
              >
                <SwatchBook
                  samples={result.samples}
                  prompts={prompts}
                  locale={locale}
                />
              </div>

              <div
                id="chk-panel-log"
                role="tabpanel"
                aria-labelledby="chk-tab-log"
                tabIndex={0}
                hidden={deepTab !== "log"}
              >
                <TechnicalDrawer
                  samples={result.samples}
                  prompts={prompts}
                  locale={locale}
                  strings={strings}
                  onExportJson={() =>
                    downloadJson(
                      `hueprint-report-${shortModelId(result.report.claimedModelInput)}.json`,
                      result
                    )
                  }
                />
              </div>
            </section>
          </div>
        )}

        <ColorDnaStrip
          variant="verify"
          phase={dnaPhase}
          collapsible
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
      </div>
    </div>
  );
};
