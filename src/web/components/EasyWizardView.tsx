import React, { useEffect, useMemo, useRef, useState } from "react";
import { rowsToExtraHeaders, type CustomHeaderRow } from "../../core/customHeaders.js";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import { resolveStage2Preset } from "../../core/prompts.js";
import type {
  ApiProtocol,
  Locale,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  TransportMode,
} from "../../core/types.js";
import {
  getPrompts,
  reanalyzeVerify,
  runAuditStream,
} from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type {
  AuditResultPayload,
  DemoScenarioSummary,
  DetectMode,
  LibraryModelSummary,
} from "../types.js";
import { rgb255ToHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import {
  classifyDiscoveredModels,
  discoverEndpointModels,
  pickRecommendedModels,
} from "../easy/modelDiscovery.js";
import {
  MAX_EASY_BATCH_MODELS,
  buildEasyAuditPlan,
  buildEasySiteExportPayload,
  estimatePresetCalls,
  evaluateSuspicionChecklist,
  synthesizeModelOutcome,
} from "../easy/planBuilder.js";
import type {
  DiscoveredModelEntry,
  EasyInjectedAudit,
  EasyInjectedCompare,
  EasyModelOutcome,
  EasyModelPlan,
  EasyScenario,
  EasySingleSuspicion,
} from "../easy/types.js";
import { EasyReportView } from "./EasyReportView.js";
import { Select } from "./Select.js";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconDownload,
  IconPlay,
  IconRoute,
  IconScanLine,
  IconShield,
  IconSliders,
  VendorIcon,
} from "./shared/BrandIcons.js";
import {
  DaylightSetupShell,
  DetectModeSwitcher,
} from "./shared/DaylightSetupShell.js";
import {
  ALL_PROVIDER_KEYS,
  ApiKeyInput,
  ColophonFooter,
  CustomHeadersEditor,
  EndpointHttpHint,
  PROVIDER_PRESETS,
  matchProviderPresetByUrl,
  type ProviderKey,
} from "./shared/FormControls.js";

interface EasyWizardViewProps {
  libraryModels: readonly LibraryModelSummary[];
  demos: readonly DemoScenarioSummary[];
  onReplayDemo?: (scenarioId: string) => void;
  locale: Locale;
  concurrency: number;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  onActiveSwatchesChange?: (swatches: string[]) => void;
  strings: WebStrings;
  onAnnounce: (msg: string) => void;
  onInspectModel: (id: string) => void;
  onOpenLibrary?: () => void;
  onOpenAuditInExpert: (req: Omit<EasyInjectedAudit, "token">) => void;
  onOpenCompareInExpert: (req: Omit<EasyInjectedCompare, "token">) => void;
  detectMode?: DetectMode;
  onDetectModeChange?: (next: DetectMode) => void;
  homeResetToken?: number;
}

const SINGLE_SUSPICION_ORDER: readonly EasySingleSuspicion[] = [
  "cheap_swap",
  "mixed_routing",
  "prompt_injection",
  "cache_replay",
  "billing_overhead",
  "unsure",
];

function shortModelName(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

export const EasyWizardView: React.FC<EasyWizardViewProps> = ({
  libraryModels,
  demos,
  onReplayDemo,
  locale,
  concurrency,
  transport,
  onTransportChange,
  onActiveSwatchesChange,
  strings,
  onAnnounce,
  onInspectModel,
  onOpenLibrary,
  onOpenAuditInExpert,
  onOpenCompareInExpert,
  detectMode = "single",
  onDetectModeChange,
  homeResetToken = 0,
}) => {
  const isZh = locale === "zh-CN";

  // Unified single-screen setup state
  const [showReport, setShowReport] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const [scenario, setScenario] = useState<EasyScenario>("third_party_relay");
  // Default to cheap_swap + mixed_routing so batch scan runs Standard (60 calls/model) by default
  const [singleSuspicions, setSingleSuspicions] = useState<EasySingleSuspicion[]>([
    "cheap_swap",
    "mixed_routing",
  ]);
  const [provider, setProvider] = useState<ProviderKey>("openrouter");
  const [baseUrl, setBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [protocol, setProtocol] = useState<ApiProtocol>("auto");
  const [customHeaders, setCustomHeaders] = useState<CustomHeaderRow[]>([]);

  // Model discovery & selection state
  const [discovered, setDiscovered] = useState<DiscoveredModelEntry[]>([]);
  const [manualModels, setManualModels] = useState<DiscoveredModelEntry[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState("");
  const [modelSearch, setModelSearch] = useState("");
  const [onlySupported, setOnlySupported] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [upgradeToDeep, setUpgradeToDeep] = useState(false);

  // Execution & results state
  const [running, setRunning] = useState(false);
  const [aborted, setAborted] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [modelOutcomes, setModelOutcomes] = useState<EasyModelOutcome[]>([]);
  const [plannedIds, setPlannedIds] = useState<string[] | null>(null);
  const [plannedCalls, setPlannedCalls] = useState<Record<string, number>>({});
  const [prompts, setPrompts] = useState<PromptsBatteryData | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const discoverAbortRef = useRef<AbortController | null>(null);
  const lastOutcomeLocaleRef = useRef<Locale>(locale);
  const lastHomeTokenRef = useRef<number>(homeResetToken);

  useEffect(() => {
    if (homeResetToken === lastHomeTokenRef.current) return;
    lastHomeTokenRef.current = homeResetToken;
    if (!running) setShowReport(false);
  }, [homeResetToken, running]);

  useEffect(() => {
    if (!showReport || prompts) return;
    let cancelled = false;
    void getPrompts()
      .then((res) => {
        if (!cancelled) setPrompts(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showReport, prompts]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      discoverAbortRef.current?.abort();
    };
  }, []);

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

  const auditPlan = useMemo(
    () =>
      buildEasyAuditPlan({
        scenario,
        suspicions: singleSuspicions,
        selectedModels,
        libraryModels,
        upgradeToDeep,
      }),
    [scenario, singleSuspicions, selectedModels, libraryModels, upgradeToDeep]
  );

  const evaluation = useMemo(
    () =>
      evaluateSuspicionChecklist({
        scenario,
        suspicions: singleSuspicions,
        modelOutcomes,
        compareOutcome: null,
        locale,
        running,
      }),
    [scenario, singleSuspicions, modelOutcomes, locale, running]
  );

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

  // Re-localize results cleanly on language switch
  useEffect(() => {
    if (running || modelOutcomes.length === 0) return;
    const localeChanged = lastOutcomeLocaleRef.current !== locale;
    const stale = modelOutcomes.some(
      (m) =>
        (m.status === "failed" && localeChanged) ||
        (m.standardResult && m.standardResult.report.locale !== locale) ||
        (m.stealthResult && m.stealthResult.report.locale !== locale) ||
        (m.jointResult && m.jointResult.report.locale !== locale)
    );
    if (!stale) {
      lastOutcomeLocaleRef.current = locale;
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const updated = await Promise.all(
          modelOutcomes.map(async (item) => {
            if (item.status === "failed") {
              return synthesizeModelOutcome({ plan: item.plan, error: item.error, locale });
            }
            const relocRound = async (
              res: AuditResultPayload | undefined
            ): Promise<AuditResultPayload | undefined> => {
              if (!res || res.report.locale === locale) return res;
              const mb = res.report.modelBinding;
              const { report: nextReport } = await reanalyzeVerify({
                kind: "verify",
                samples: res.samples,
                claimedModel: res.report.claimedModelInput,
                requestModelId: mb?.requestModelId,
                refModelId: mb?.claimedModelId ?? item.plan.claimedModelId ?? undefined,
                claimedBinding: mb ? (mb.source === "manual" ? "manual" : "auto") : undefined,
                stageUsed: res.report.stageUsed,
                stage2Mode: res.report.stage2Mode,
                recommendedStage2Override: res.report.recommendedStage2,
                plannedCalls: res.report.queryStats.plannedCalls,
                failedCalls: res.report.queryStats.failedCalls,
                locale,
              });
              return { ...res, report: nextReport };
            };
            const [nextStd, nextStl, nextJoint] = await Promise.all([
              relocRound(item.standardResult),
              relocRound(item.stealthResult),
              relocRound(item.jointResult),
            ]);
            return synthesizeModelOutcome({
              plan: item.plan,
              standardResult: nextStd,
              stealthResult: nextStl,
              jointResult: nextJoint,
              error: item.error,
              locale,
            });
          })
        );
        if (!cancelled) {
          lastOutcomeLocaleRef.current = locale;
          setModelOutcomes(updated);
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [locale, running, modelOutcomes]);

  const handleSelectProvider = (k: ProviderKey) => {
    setProvider(k);
    const p = PROVIDER_PRESETS[k];
    setBaseUrl(k === "custom" ? "" : p.baseUrl);
    setProtocol(p.protocol);
    setFetchError(null);
    if (k === "openai" || k === "anthropic" || k === "deepseek") {
      setScenario("official_cloud");
    } else {
      setScenario("third_party_relay");
    }
  };

  const handleToggleSingleSuspicion = (id: EasySingleSuspicion) => {
    setSingleSuspicions((prev) => {
      if (id === "unsure") {
        return prev.includes("unsure") ? ["cheap_swap", "mixed_routing"] : ["unsure"];
      }
      const withoutUnsure = prev.filter((item) => item !== "unsure");
      if (withoutUnsure.includes(id)) {
        const next = withoutUnsure.filter((item) => item !== id);
        return next.length > 0 ? next : ["cheap_swap"];
      }
      return [...withoutUnsure, id];
    });
  };

  const stealthEnabled = singleSuspicions.includes("prompt_injection");
  const handleToggleStealth = (checked: boolean) => {
    setSingleSuspicions((prev) => {
      const base = prev.filter((s) => s !== "prompt_injection");
      if (checked) return [...base, "prompt_injection"];
      return base.length > 0 ? base : ["cheap_swap", "mixed_routing"];
    });
  };

  const handleToggleModel = (modelId: string) => {
    setSelectedModels((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((m) => m !== modelId);
      }
      if (prev.length >= MAX_EASY_BATCH_MODELS) return prev;
      return [...prev, modelId];
    });
  };

  const handleAddManualModels = (rawText: string) => {
    const tokens = rawText
      .split(/[\n,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;

    const entries = classifyDiscoveredModels(tokens, libraryModels);
    setManualModels((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const added = entries.filter((e) => !seen.has(e.id));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
    setSelectedModels((prev) => {
      const next = [...prev];
      for (const e of entries) {
        if (next.length >= MAX_EASY_BATCH_MODELS) break;
        if (!next.includes(e.id)) next.push(e.id);
      }
      return next;
    });
  };

  const handleManualCommit = () => {
    if (!manualInput.trim()) return;
    handleAddManualModels(manualInput);
    setManualInput("");
  };

  const handlePickTop3 = () => {
    const picked = pickRecommendedModels(discovered, 3);
    if (picked.length > 0) setSelectedModels(picked);
  };

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) return;
    discoverAbortRef.current?.abort();
    const controller = new AbortController();
    discoverAbortRef.current = controller;
    setFetchingModels(true);
    setFetchError(null);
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
      setDiscovered(res.entries);
      if (res.entries.length === 0) {
        setFetchError(
          isZh
            ? "未从 /models 返回中发现对话模型，可在下方手动添加。"
            : "No chat models found in /models response; add model IDs manually below."
        );
      } else {
        const autoPicked = pickRecommendedModels(res.entries, 3);
        if (autoPicked.length > 0) {
          setSelectedModels((prev) => (prev.length === 0 ? autoPicked : prev));
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      if (discoverAbortRef.current === controller) {
        setFetchingModels(false);
      }
    }
  };

  const runSingleRound = async (params: {
    requestModelId: string;
    preset: ProbePreset;
    stage2Mode?: "independent" | "append";
    claimedModelId?: string | null;
    previousSamples?: ProbeSample[];
    previousRounds?: AuditResultPayload["rounds"];
    previousPlannedCalls?: number;
    previousFailedCalls?: number;
    signal: AbortSignal;
    onStepProgress: (completedDelta: number, latestSample?: ProbeSample) => void;
  }): Promise<AuditResultPayload> => {
    let payload: AuditResultPayload | null = null;
    let streamErr: string | null = null;
    let lastCount = 0;

    await runAuditStream(
      {
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        model: params.requestModelId,
        protocol,
        preset: params.preset,
        stage2Mode: params.stage2Mode,
        refModelId: params.claimedModelId ?? undefined,
        claimedBinding: params.claimedModelId ? "auto" : "manual",
        locale,
        concurrency,
        previousSamples: params.previousSamples,
        previousRounds: params.previousRounds,
        previousPlannedCalls: params.previousPlannedCalls,
        previousFailedCalls: params.previousFailedCalls,
        transport,
        extraHeaders: rowsToExtraHeaders(customHeaders),
      },
      {
        onSample: (d) => {
          const cur = d.progress?.completed ?? lastCount + 1;
          const delta = Math.max(0, cur - lastCount);
          lastCount = cur;
          params.onStepProgress(delta, d.sample);
        },
        onResult: (res) => {
          payload = res;
        },
        onError: (msg) => {
          streamErr = msg;
        },
      },
      params.signal
    );

    if (params.signal.aborted) {
      throw Object.assign(new Error(strings.common.aborted), { name: "AbortError" });
    }
    if (!payload) {
      throw new Error(streamErr || "Verification stream did not complete");
    }
    return payload;
  };

  const executeSingleModelPlan = async (
    plan: EasyModelPlan,
    index: number,
    totalModels: number,
    controller: AbortController,
    completedOffsetRef: { value: number },
    seq: number
  ): Promise<EasyModelOutcome> => {
    const swatches: string[] = [];
    let modelTicks = 0;
    const onSampleUpdate = (delta: number, sample?: ProbeSample) => {
      if (runSeqRef.current !== seq) return;
      modelTicks += delta;
      completedOffsetRef.value += delta;
      setProgressCurrent(completedOffsetRef.value);
      if (sample?.parsed?.status === "valid" && sample.parsed.rgb) {
        swatches.push(sample.parsed.canonical_hex ?? rgb255ToHex(sample.parsed.rgb));
        onActiveSwatchesChange?.([...swatches]);
      }
    };

    try {
      if (runSeqRef.current === seq) {
        setProgressText(
          strings.easy.runningQueueProgress(
            index + 1,
            totalModels,
            plan.requestModelId,
            strings.easy.roundStandardLabel
          )
        );
      }
      let standardResult = await runSingleRound({
        requestModelId: plan.requestModelId,
        preset: plan.primaryPreset,
        claimedModelId: plan.claimedModelId,
        signal: controller.signal,
        onStepProgress: onSampleUpdate,
      });

      if (
        plan.autoStage2 &&
        runSeqRef.current === seq &&
        !controller.signal.aborted &&
        !standardResult.report.insufficientData &&
        standardResult.report.stageUsed === "stage1" &&
        (standardResult.report.recommendStage2 ||
          standardResult.report.verdict === "suspicious" ||
          standardResult.report.verdict === "mismatch")
      ) {
        const stage2Preset = resolveStage2Preset(
          plan.primaryPreset,
          standardResult.samples,
          "independent"
        );
        const stage2Mode: "independent" | "append" =
          stage2Preset === "stage2_confirm" ? "independent" : "append";
        const extra = estimatePresetCalls(stage2Preset);
        setProgressTotal((prev) => prev + extra);
        setPlannedCalls((prev) => ({
          ...prev,
          [plan.requestModelId]: (prev[plan.requestModelId] ?? plan.estimatedCalls) + extra,
        }));
        standardResult = await runSingleRound({
          requestModelId: plan.requestModelId,
          preset: stage2Preset,
          stage2Mode,
          claimedModelId: plan.claimedModelId,
          previousSamples: standardResult.samples,
          previousRounds: standardResult.rounds,
          previousPlannedCalls: standardResult.report.queryStats.plannedCalls,
          previousFailedCalls: standardResult.report.queryStats.failedCalls,
          signal: controller.signal,
          onStepProgress: onSampleUpdate,
        });
      }

      let stealthResult: AuditResultPayload | undefined;
      if (plan.includeStealth && runSeqRef.current === seq && !controller.signal.aborted) {
        setProgressText(
          strings.easy.runningQueueProgress(
            index + 1,
            totalModels,
            plan.requestModelId,
            strings.easy.roundStealthLabel
          )
        );
        stealthResult = await runSingleRound({
          requestModelId: plan.requestModelId,
          preset: "stealth",
          claimedModelId: plan.claimedModelId,
          signal: controller.signal,
          onStepProgress: onSampleUpdate,
        });
      }

      let jointResult: AuditResultPayload | undefined;
      if (standardResult && stealthResult && !controller.signal.aborted) {
        try {
          const jointSamples = [...standardResult.samples, ...stealthResult.samples];
          const jointPlannedCalls =
            (standardResult.report.queryStats.plannedCalls ?? standardResult.samples.length) +
            (stealthResult.report.queryStats.plannedCalls ?? stealthResult.samples.length);
          const jointFailedCalls =
            (standardResult.report.queryStats.failedCalls ?? 0) +
            (stealthResult.report.queryStats.failedCalls ?? 0);
          const jointReanalyzed = await reanalyzeVerify({
            kind: "verify",
            samples: jointSamples,
            claimedModel: standardResult.report.claimedModelInput,
            requestModelId: plan.requestModelId,
            refModelId: plan.claimedModelId ?? undefined,
            claimedBinding: plan.claimedModelId ? "auto" : "manual",
            stageUsed: standardResult.report.stageUsed,
            plannedCalls: jointPlannedCalls,
            failedCalls: jointFailedCalls,
            includeClouds: true,
            locale,
          });
          const jointReport = jointReanalyzed.report;
          jointResult = {
            report: jointReport,
            samples: jointSamples,
            referencePointsByCell: jointReanalyzed.referencePointsByCell ?? {
              ...standardResult.referencePointsByCell,
              ...stealthResult.referencePointsByCell,
            },
            queryPointsByCell: jointReanalyzed.queryPointsByCell ?? {
              ...standardResult.queryPointsByCell,
              ...stealthResult.queryPointsByCell,
            },
            cellDistancesByCell: jointReanalyzed.cellDistancesByCell ?? {
              ...(standardResult.cellDistancesByCell ?? {}),
              ...(stealthResult.cellDistancesByCell ?? {}),
            },
            ...(jointReanalyzed.topCandidatePointsByCell
              ? { topCandidatePointsByCell: jointReanalyzed.topCandidatePointsByCell }
              : {}),
            ...(jointReanalyzed.topCandidateCellDistancesByCell
              ? { topCandidateCellDistancesByCell: jointReanalyzed.topCandidateCellDistancesByCell }
              : {}),
            targetModelId:
              jointReanalyzed.targetModelId ??
              jointReport.claimedModelResolved?.modelId ??
              jointReport.topCandidate?.modelId ??
              null,
            usageSummary: {
              inputTokens:
                (standardResult.usageSummary?.inputTokens ?? 0) +
                (stealthResult.usageSummary?.inputTokens ?? 0),
              outputTokens:
                (standardResult.usageSummary?.outputTokens ?? 0) +
                (stealthResult.usageSummary?.outputTokens ?? 0),
              reasoningTokens:
                (standardResult.usageSummary?.reasoningTokens ?? 0) +
                (stealthResult.usageSummary?.reasoningTokens ?? 0),
            },
          };
        } catch {}
      }

      if (runSeqRef.current === seq) {
        setPlannedCalls((prev) => ({ ...prev, [plan.requestModelId]: modelTicks }));
      }

      return synthesizeModelOutcome({
        plan,
        standardResult,
        stealthResult,
        jointResult,
        locale,
      });
    } catch (err) {
      if (runSeqRef.current === seq) {
        setPlannedCalls((prev) => ({ ...prev, [plan.requestModelId]: modelTicks }));
      }
      const msg = err instanceof Error ? err.message : String(err);
      return synthesizeModelOutcome({
        plan,
        error: msg,
        locale,
      });
    }
  };

  const handleStartCheck = async () => {
    if (!baseUrl.trim() || auditPlan.models.length === 0) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    lastOutcomeLocaleRef.current = locale;

    setShowReport(true);
    setRunning(true);
    setAborted(false);
    setModelOutcomes([]);
    setProgressCurrent(0);
    onActiveSwatchesChange?.([]);
    onAnnounce(strings.probing.running);

    const plans = auditPlan.models;
    setProgressTotal(auditPlan.totalEstimatedCalls);
    setPlannedIds(plans.map((p) => p.requestModelId));
    setPlannedCalls(Object.fromEntries(plans.map((p) => [p.requestModelId, p.estimatedCalls])));
    const completedOffsetRef = { value: 0 };

    try {
      for (let i = 0; i < plans.length; i++) {
        if (controller.signal.aborted || runSeqRef.current !== seq) {
          if (runSeqRef.current === seq) setAborted(true);
          break;
        }
        const outcome = await executeSingleModelPlan(
          plans[i],
          i,
          plans.length,
          controller,
          completedOffsetRef,
          seq
        );
        if (runSeqRef.current !== seq) break;
        if (controller.signal.aborted && outcome.status === "failed") {
          setAborted(true);
          break;
        }
        setModelOutcomes((prev) => [...prev, outcome]);
      }
    } finally {
      if (runSeqRef.current === seq) {
        if (controller.signal.aborted) setAborted(true);
        setRunning(false);
      }
    }
  };

  const handleRetryModel = async (modelId: string) => {
    const existing = modelOutcomes.find((m) => m.requestModelId === modelId);
    if (!existing || running) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    lastOutcomeLocaleRef.current = locale;

    setRunning(true);
    setAborted(false);
    setProgressCurrent(0);
    setProgressTotal(existing.plan.estimatedCalls);
    setPlannedIds(null);
    const offsetRef = { value: 0 };
    try {
      const refreshed = await executeSingleModelPlan(
        existing.plan,
        0,
        1,
        controller,
        offsetRef,
        seq
      );
      if (!controller.signal.aborted && runSeqRef.current === seq) {
        setModelOutcomes((prev) =>
          prev.map((m) => (m.requestModelId === modelId ? refreshed : m))
        );
      }
    } finally {
      if (runSeqRef.current === seq) {
        if (controller.signal.aborted) setAborted(true);
        setRunning(false);
      }
    }
  };

  const handleExportSiteJson = () => {
    downloadJson(
      buildTimestampUuidFilename("hueprint-site-audit"),
      buildEasySiteExportPayload({
        scenario,
        suspicions: singleSuspicions,
        evaluation,
        modelOutcomes,
        compareOutcome: null,
      })
    );
  };

  const allCandidates = useMemo(() => {
    const seen = new Set<string>();
    const out: DiscoveredModelEntry[] = [];
    for (const item of [...manualModels, ...discovered]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }, [manualModels, discovered]);

  const filteredCandidates = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return allCandidates.filter((item) => {
      if (onlySupported && item.tier === "blind") return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        (item.claimedModelId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allCandidates, modelSearch, onlySupported]);

  const canStart = Boolean(baseUrl.trim() && auditPlan.models.length > 0);
  const atLimit = selectedModels.length >= MAX_EASY_BATCH_MODELS;

  // =========================================================================
  // Stage B/C: Full-width Daylight Batch Progress & Site Report
  // =========================================================================
  if (showReport) {
    return (
      <div className="report-page appear">
        <div className="rep-top">
          <div className="rep-name">
            <button
              type="button"
              className="btn glass rep-back-btn"
              onClick={() => {
                if (running) abortRef.current?.abort();
                setShowReport(false);
              }}
              aria-label={isZh ? "返回批量配置" : "Back to batch setup"}
            >
              <IconArrowLeft size={17} />
            </button>
            <div>
              <h1>
                {running
                  ? isZh
                    ? "正在批量扫描"
                    : "Running Batch Scan"
                  : isZh
                    ? "批量扫描报告"
                    : "Batch Scan Report"}
              </h1>
              <p>
                {baseUrl.trim()
                  ? `${baseUrl.trim().replace(/^https?:\/\//, "").split("/")[0]} (${selectedModels.length})`
                  : `${selectedModels.length}`}
              </p>
            </div>
          </div>

          <div className="rep-top-actions">
            {!running && modelOutcomes.length > 0 && (
              <button type="button" className="btn glass sm" onClick={handleExportSiteJson}>
                <IconDownload size={14} />
                {strings.results.exportBtn}
              </button>
            )}
            <button
              type="button"
              className="btn primary sm"
              onClick={() => {
                if (running) abortRef.current?.abort();
                setShowReport(false);
              }}
            >
              <IconScanLine size={14} />
              {isZh ? "新建扫描" : "New Scan"}
            </button>
          </div>
        </div>

        <EasyReportView
          hideHeader
          scenario={scenario}
          isDemoReplay={false}
          locale={locale}
          libraryCount={libraryModels.length}
          running={running}
          aborted={aborted}
          progressText={progressText}
          progressCurrent={progressCurrent}
          progressTotal={progressTotal}
          modelOutcomes={modelOutcomes}
          compareOutcome={null}
          evaluation={evaluation}
          strings={strings}
          prompts={prompts}
          ribbonByModelId={ribbonByModelId}
          plannedModelIds={plannedIds ?? undefined}
          plannedCallsById={plannedCalls}
          onBack={() => setShowReport(false)}
          onAbort={() => {
            abortRef.current?.abort();
            setAborted(true);
          }}
          onRetryModel={(id) => void handleRetryModel(id)}
          onInspectModel={onInspectModel}
          onOpenAuditInExpert={(outcome, round) => {
            const payload =
              round === "stealth" ? outcome.stealthResult : outcome.standardResult;
            if (!payload) return;
            onOpenAuditInExpert({
              payload,
              endpointContext: {
                baseUrl: baseUrl.trim(),
                apiKey: apiKey.trim(),
                requestModelId: outcome.requestModelId,
                claimedModelId:
                  outcome.plan.claimedModelId ??
                  payload.report.claimedModelResolved?.modelId ??
                  "",
                protocol,
                preset: round === "stealth" ? "stealth" : outcome.plan.primaryPreset,
                transport,
                extraHeaders: rowsToExtraHeaders(customHeaders),
              },
            });
          }}
          onOpenCompareInExpert={() => {
            void onOpenCompareInExpert;
          }}
          onExportJson={handleExportSiteJson}
          onRestart={() => setShowReport(false)}
        />

        <ColophonFooter strings={strings} />
      </div>
    );
  }

  // =========================================================================
  // Stage A: Unified Daylight Split-Hero Single-Screen Batch Scanner
  // =========================================================================
  return (
    <DaylightSetupShell
      locale={locale}
      libraryCount={libraryModels.length}
      demos={demos}
      onReplayDemo={onReplayDemo}
      strings={strings}
    >
      <form
        id="batch-run-form"
        className="form-surface"
        onSubmit={(e) => {
          e.preventDefault();
          void handleStartCheck();
        }}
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
            <h2>{isZh ? "批量扫描" : "Batch Scan"}</h2>
          </div>
        )}

        {modelOutcomes.length > 0 && !running && (
          <div className="last-report-bar">
            <span>{isZh ? "已有本次批量报告" : "Previous batch report ready"}</span>
            <button
              type="button"
              className="fl-link"
              onClick={() => setShowReport(true)}
            >
              {isZh ? "查看报告" : "View report"}
              <IconArrowRight size={13} />
            </button>
          </div>
        )}

        {/* Provider & Endpoint */}
        <div className="line-field">
          <div className="label-row">
            <label htmlFor="batch-url">{strings.check.baseUrlLabel}</label>
            <span>{strings.check.quickPreset}</span>
          </div>
          <div className="provider-pills" role="group" aria-label={strings.check.quickPreset}>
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
            id="batch-url"
            type="url"
            required
            className="in mono"
            value={baseUrl}
            placeholder={strings.check.baseUrlPlaceholder}
            onInput={(e) => {
              const nextUrl = e.currentTarget.value;
              setBaseUrl(nextUrl);
              const nextProvider = matchProviderPresetByUrl(nextUrl);
              if (nextProvider !== provider) {
                setProvider(nextProvider);
                setProtocol(PROVIDER_PRESETS[nextProvider].protocol);
              }
            }}
          />
          <EndpointHttpHint
            baseUrl={baseUrl}
            transport={transport}
            onSwitchTransport={onTransportChange}
            strings={strings}
          />
        </div>

        {/* API Key + Direct Toggle + Fetch /models */}
        <div className="line-field">
          <div className="label-row">
            <label htmlFor="batch-key">{strings.check.apiKeyLabel}</label>
            <label className="switch-label" htmlFor="batch-direct-switch">
              <span>{strings.check.transportDirect}</span>
              <input
                id="batch-direct-switch"
                type="checkbox"
                className="switch"
                checked={transport === "direct"}
                onChange={(e) => onTransportChange(e.target.checked ? "direct" : "relay")}
              />
            </label>
          </div>
          <div className="batch-key-row">
            <ApiKeyInput
              id="batch-key"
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
          {fetchError && (
            <p className="field-warn" role="status">
              <span>{fetchError}</span>
            </p>
          )}
        </div>

        {/* Model Selection (Discovered / Manual / Quick Chips) */}
        <div className="line-field">
          <div className="label-row">
            <label htmlFor="batch-manual-add">
              {isZh ? `待测模型（最多 ${MAX_EASY_BATCH_MODELS} 个）` : `Models (up to ${MAX_EASY_BATCH_MODELS})`}
            </label>
            <span className="batch-label-actions">
              <span className="batch-sel-count mono">
                {selectedModels.length}/{MAX_EASY_BATCH_MODELS}
              </span>
              {discovered.length > 0 && (
                <button type="button" className="fl-link" onClick={handlePickTop3}>
                  {isZh ? "推荐前 3" : "Pick top 3"}
                </button>
              )}
              {selectedModels.length > 0 && (
                <button
                  type="button"
                  className="fl-link"
                  onClick={() => setSelectedModels([])}
                >
                  {isZh ? "清空" : "Clear"}
                </button>
              )}
              {onOpenLibrary && selectedModels.length === 0 && (
                <button type="button" className="fl-link" onClick={onOpenLibrary}>
                  {isZh ? `指纹库 (${libraryModels.length})` : `Library (${libraryModels.length})`}
                </button>
              )}
            </span>
          </div>

          <div className="batch-manual-row">
            <input
              id="batch-manual-add"
              type="text"
              className="in mono"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleManualCommit();
                }
              }}
              placeholder={
                isZh
                  ? "手动输入模型 ID，逗号或空格分隔"
                  : "Add model IDs separated by comma or space"
              }
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn"
              disabled={!manualInput.trim()}
              onClick={handleManualCommit}
            >
              {strings.easy.manualAddBtn}
            </button>
          </div>

          {allCandidates.length > 0 && (
            <div className="batch-discovery-box">
              {allCandidates.length > 4 && (
                <div className="batch-discovery-bar">
                  <input
                    type="search"
                    className="in"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder={strings.easy.searchModelsPlaceholder}
                    aria-label={strings.easy.searchModelsPlaceholder}
                  />
                  <label className="easy-check-inline">
                    <input
                      type="checkbox"
                      checked={onlySupported}
                      onChange={(e) => setOnlySupported(e.target.checked)}
                    />
                    <span>{isZh ? "仅库内" : "In library"}</span>
                  </label>
                </div>
              )}

              <div className="batch-model-list" role="listbox" aria-multiselectable="true">
                {filteredCandidates.map((item) => {
                  const checked = selectedModels.includes(item.id);
                  const disabled = !checked && atLimit;
                  const capLabel =
                    item.tier === "library_stealth"
                      ? isZh
                        ? "常规+伪装"
                        : "Std + Stealth"
                      : item.tier === "library_standard"
                        ? isZh
                          ? "常规"
                          : "Standard"
                        : isZh
                          ? "库外盲测"
                          : "Blind";
                  return (
                    <label
                      key={item.id}
                      className={`batch-model-row${checked ? " is-selected" : ""}${
                        disabled ? " is-disabled" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => handleToggleModel(item.id)}
                      />
                      <span className="batch-model-main">
                        <code className="batch-model-id">{item.id}</code>
                        {item.claimedModelId &&
                          shortModelName(item.claimedModelId).toLowerCase() !==
                            shortModelName(item.id).toLowerCase() && (
                            <span className="batch-model-bound">→ {item.claimedModelId}</span>
                          )}
                      </span>
                      <span className={`easy-tier-badge is-${item.tier}`}>
                        <i aria-hidden="true" />
                        {capLabel}
                      </span>
                    </label>
                  );
                })}
                {filteredCandidates.length === 0 && (
                  <p className="batch-empty-hint">{strings.common.selectNoMatch}</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Compact Scan Options */}
        <div className="batch-options-box">
          <div className="switch-row" style={{ marginTop: 0 }}>
            <label htmlFor="batch-stealth-toggle">
              {isZh ? "附带伪装防作弊加测（+32 题/模型）" : "Add stealth anti-probe round (+32 / model)"}
            </label>
            <input
              id="batch-stealth-toggle"
              type="checkbox"
              className="switch"
              checked={stealthEnabled}
              onChange={(e) => handleToggleStealth(e.target.checked)}
            />
          </div>

          {selectedModels.length === 1 && (
            <div className="switch-row" style={{ marginTop: 0 }}>
              <label htmlFor="batch-deep-toggle">
                {isZh ? "单模型升级深度档（120 题）" : "Upgrade single model to Deep (120 calls)"}
              </label>
              <input
                id="batch-deep-toggle"
                type="checkbox"
                className="switch"
                checked={upgradeToDeep}
                onChange={(e) => setUpgradeToDeep(e.target.checked)}
              />
            </div>
          )}
        </div>

        {/* Budget Summary & Advanced Toggle */}
        <div className="cost-line">
          <div className="cost-meta">
            <span>
              <b className="mono">{auditPlan.models.length}</b>{" "}
              {isZh ? "个模型" : "models"}
            </span>
            <span>
              <b className="mono">{auditPlan.totalEstimatedCalls}</b>{" "}
              {strings.check.callsUnit}
            </span>
            <small style={{ color: "var(--ink-3)" }}>
              {isZh ? "可疑自动复核" : "Auto re-check"}
            </small>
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
            <div>
              <label className="fl" style={{ marginTop: 0 }}>
                <span>{isZh ? "接口来源类型" : "Endpoint Type"}</span>
              </label>
              <div className="seg" role="group" aria-label={isZh ? "接口来源类型" : "Endpoint Type"}>
                <button
                  type="button"
                  aria-pressed={scenario === "third_party_relay"}
                  onClick={() => setScenario("third_party_relay")}
                >
                  {isZh ? "第三方中转站" : "Third-party Relay"}
                </button>
                <button
                  type="button"
                  aria-pressed={scenario === "official_cloud"}
                  onClick={() => setScenario("official_cloud")}
                >
                  {isZh ? "官方直连云端" : "Official Cloud"}
                </button>
              </div>
            </div>

            <div>
              <label className="fl" style={{ marginTop: 0 }}>
                <span>{isZh ? "报告核查重点" : "Report Focus"}</span>
              </label>
              <div className="chips">
                {SINGLE_SUSPICION_ORDER.map((id) => {
                  const active = singleSuspicions.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleToggleSingleSuspicion(id)}
                    >
                      {strings.easy.singleSuspicions[id].title}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="fl" htmlFor="batch-proto" style={{ marginTop: 0 }}>
                <span>{strings.check.protocolLabel}</span>
              </label>
              <Select
                id="batch-proto"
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

            <CustomHeadersEditor
              rows={customHeaders}
              onChange={setCustomHeaders}
              strings={strings}
              idPrefix="batch-hdr"
            />
          </div>
        )}

        <button type="submit" className="btn primary btn-run" disabled={!canStart}>
          <IconPlay size={15} filled />
          <span>{isZh ? "开始批量扫描" : "Start Batch Scan"}</span>
          <IconArrowRight size={15} />
        </button>

        <div className="safe-line">
          <IconShield size={13} />
          <span>
            {isZh
              ? "拉取列表与批量探测均仅在本次会话执行，不保存密钥"
              : "Model listing and batch checks run only for this session; keys are never stored"}
          </span>
        </div>
      </form>
    </DaylightSetupShell>
  );
};
