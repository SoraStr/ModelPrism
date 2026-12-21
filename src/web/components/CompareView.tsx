import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  extraHeadersToRows,
  rowsToExtraHeaders,
  type CustomHeaderRow,
} from "../../core/customHeaders.js";
import { supportsAnthropicThinkingSignature } from "../../core/collector.js";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import { getPresetScheduleSpec } from "../../core/prompts.js";
import type {
  ApiProtocol,
  CompareMode,
  CrossSignatureCheckResult,
  Locale,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  TransportMode,
} from "../../core/types.js";
import { reanalyzeCompare, runCompareStream, runCrossSignatureCheck } from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { EasyInjectedCompare } from "../easy/types.js";
import type {
  CompareResultPayload,
  DemoScenarioSummary,
  DetectMode,
  LibraryModelSummary,
  ThemePreference,
} from "../types.js";
import { renderMidifiedText, rgb255ToHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { LiveSpectrometer } from "./LiveSpectrometer.js";
import { ProofSheet, type FactEntry } from "./ProofSheet.js";
import { Select } from "./Select.js";
import { DistanceReadoutTable } from "./SwatchBook.js";
import type { TaggedSample } from "./TechnicalDrawer.js";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconCompare,
  IconDownload,
  IconPlay,
  IconShield,
  IconSliders,
  VendorIcon,
} from "./shared/BrandIcons.js";
import {
  DeepInspectionPanel,
  type DeepInspectionTab,
} from "./shared/DeepInspectionPanel.js";
import {
  DaylightSetupShell,
  DetectModeSwitcher,
} from "./shared/DaylightSetupShell.js";
import {
  ALL_PROVIDER_KEYS,
  ApiKeyInput,
  CloseIcon,
  CompareModeSwitch,
  CustomHeadersEditor,
  EndpointHttpHint,
  matchProviderPresetByUrl,
  PROVIDER_PRESETS,
  type ProviderKey,
} from "./shared/FormControls.js";

interface CompareViewProps {
  libraryModels: readonly LibraryModelSummary[];
  demos?: readonly DemoScenarioSummary[];
  onReplayDemo?: (scenarioId: string) => void;
  prompts: PromptsBatteryData | null;
  locale: Locale;
  theme: ThemePreference;
  concurrency: number;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  onActiveSwatchesChange?: (swatches: string[]) => void;
  strings: WebStrings;
  onAnnounce: (msg: string) => void;
  injectedCompare?: EasyInjectedCompare | null;
  onOpenSettings?: () => void;
  detectMode?: DetectMode;
  onDetectModeChange?: (next: DetectMode) => void;
  homeResetToken?: number;
}

interface EndpointFieldsState {
  provider: ProviderKey;
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol: ApiProtocol;
  accountId: string;
  enableThinking: boolean;
  customHeaders: CustomHeaderRow[];
  showKey: boolean;
  urlInvalid: boolean;
  modelInvalid: boolean;
}

function formatCrossSigStatus(
  status: CrossSignatureCheckResult["status"],
  locale: Locale
): string {
  const zh = locale === "zh-CN";
  switch (status) {
    case "cryptographically_verified":
      return zh ? "官方验签通过" : "verified";
    case "rejected_by_verifier":
      return zh ? "对方拒签（非官方同源签名）" : "rejected";
    case "verifier_not_strict":
      return zh ? "对方跳过验签" : "validation skipped";
    case "no_thinking_block":
      return zh ? "未返回思考签名" : "no thinking signature";
    default:
      return zh ? "验证失败" : "error";
  }
}

function shortModelId(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

export const CompareView: React.FC<CompareViewProps> = ({
  libraryModels,
  demos = [],
  onReplayDemo,
  prompts,
  locale,
  theme,
  concurrency,
  transport,
  onTransportChange,
  onActiveSwatchesChange,
  strings,
  onAnnounce,
  injectedCompare,
  detectMode = "compare",
  onDetectModeChange,
  homeResetToken = 0,
}) => {
  const [showSetup, setShowSetup] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const [sideA, setSideA] = useState<EndpointFieldsState>({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o",
    protocol: "auto",
    accountId: "",
    enableThinking: false,
    customHeaders: [],
    showKey: false,
    urlInvalid: false,
    modelInvalid: false,
  });

  const [sideB, setSideB] = useState<EndpointFieldsState>({
    provider: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "",
    model: "gpt-4o",
    protocol: "auto",
    accountId: "",
    enableThinking: false,
    customHeaders: [],
    showKey: false,
    urlInvalid: false,
    modelInvalid: false,
  });

  const [preset, setPreset] = useState<ProbePreset>("standard");
  const [compareMode, setCompareMode] = useState<CompareMode>("same_gateway");
  const [running, setRunning] = useState(false);
  const [samplesA, setSamplesA] = useState<ProbeSample[]>([]);
  const [samplesB, setSamplesB] = useState<ProbeSample[]>([]);
  const [totalPerSide, setTotalPerSide] = useState(60);
  const [comparedLabels, setComparedLabels] = useState<{ a: string; b: string } | null>(null);
  const [result, setResult] = useState<CompareResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [deepTab, setDeepTab] = useState<DeepInspectionTab>("space");
  const [aborted, setAborted] = useState(false);
  const [scrollTopToken, setScrollTopToken] = useState(0);
  const [crossSigRunning, setCrossSigRunning] = useState(false);
  const [crossSigResult, setCrossSigResult] = useState<{
    aToB: CrossSignatureCheckResult;
    bToA: CrossSignatureCheckResult;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const crossSigAbortRef = useRef<AbortController | null>(null);
  const crossSigSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  const deepSecRef = useRef<HTMLElement | null>(null);
  const lastInjectedTokenRef = useRef<number | null>(null);
  const lastHomeTokenRef = useRef<number>(homeResetToken);

  useEffect(() => {
    if (homeResetToken === lastHomeTokenRef.current) return;
    lastHomeTokenRef.current = homeResetToken;
    if (!running) setShowSetup(true);
  }, [homeResetToken, running]);

  useEffect(() => {
    return () => {
      setShowSetup(false);
    abortRef.current?.abort();
      crossSigAbortRef.current?.abort();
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
      setShowSetup(false);
    abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running]);

  useEffect(() => {
    if (scrollTopToken === 0) return;
    const raf = requestAnimationFrame(() => {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, left: 0, behavior: reduced ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [scrollTopToken]);

  useEffect(() => {
    if (!injectedCompare || lastInjectedTokenRef.current === injectedCompare.token) return;
    lastInjectedTokenRef.current = injectedCompare.token;
    runSeqRef.current += 1;
    crossSigSeqRef.current += 1;
    setShowSetup(false);
    abortRef.current?.abort();
    crossSigAbortRef.current?.abort();
    setRunning(false);
    setCrossSigRunning(false);
    setCrossSigResult(null);
    setSideA({
      provider: "custom",
      baseUrl: injectedCompare.endpointA.baseUrl,
      apiKey: injectedCompare.endpointA.apiKey,
      model: injectedCompare.endpointA.model,
      protocol: injectedCompare.endpointA.protocol,
      accountId: injectedCompare.endpointA.accountId ?? "",
      enableThinking: false,
      customHeaders: extraHeadersToRows(injectedCompare.endpointA.extraHeaders),
      showKey: false,
      urlInvalid: false,
      modelInvalid: false,
    });
    setSideB({
      provider: "custom",
      baseUrl: injectedCompare.endpointB.baseUrl,
      apiKey: injectedCompare.endpointB.apiKey,
      model: injectedCompare.endpointB.model,
      protocol: injectedCompare.endpointB.protocol,
      accountId: injectedCompare.endpointB.accountId ?? "",
      enableThinking: false,
      customHeaders: extraHeadersToRows(injectedCompare.endpointB.extraHeaders),
      showKey: false,
      urlInvalid: false,
      modelInvalid: false,
    });
    setPreset(injectedCompare.preset === "quick" ? "standard" : injectedCompare.preset);
    setCompareMode(injectedCompare.compareMode ?? injectedCompare.payload.report.compareMode ?? "same_gateway");
    onTransportChange(injectedCompare.transport);
    setComparedLabels({
      a: injectedCompare.endpointA.model,
      b: injectedCompare.endpointB.model,
    });
    setSamplesA(injectedCompare.payload.samplesA);
    setSamplesB(injectedCompare.payload.samplesB);
    setTotalPerSide(injectedCompare.payload.samplesA.length);
    setErrorMsg(null);
    setSelectedCell(null);
    setResult(injectedCompare.payload);
    setShowSetup(false);
    setScrollTopToken((t) => t + 1);
  }, [injectedCompare, onTransportChange]);

  useEffect(() => {
    if (!result || running) return;
    if (result.report.locale === locale) return;
    let cancelled = false;
    (async () => {
      try {
        const stats = result.report.samplingStats;
        const { report: nextReport } = await reanalyzeCompare({
          kind: "compare",
          samplesA: result.samplesA,
          samplesB: result.samplesB,
          compareMode: result.report.compareMode ?? compareMode,
          plannedCallsA: stats?.plannedCallsA,
          failedCallsA: stats?.failedCallsA,
          plannedCallsB: stats?.plannedCallsB,
          failedCallsB: stats?.failedCallsB,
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
  }, [locale, result, running]);

  // Sync top Press Color Bar with live A + B samples
  useEffect(() => {
    const all = [...samplesA, ...samplesB];
    if (all.length === 0) return;
    const hexes = all
      .map((s) =>
        s.parsed?.status === "valid" && s.parsed.rgb
          ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
          : null
      )
      .filter((h): h is string => Boolean(h));
    if (hexes.length > 0) {
      onActiveSwatchesChange?.(hexes);
    }
  }, [samplesA, samplesB, onActiveSwatchesChange]);

  const handleSwapSides = () => {
    setSideA(sideB);
    setSideB(sideA);
  };

  // runCompareStream resolves silently when its signal aborts (api.ts returns early
  // instead of throwing), so the AbortError catch never fires. Report the abort from
  // the run itself; the sequence guard keeps a superseded run quiet.
  const noteAbort = (controller: AbortController, seq: number) => {
    if (!controller.signal.aborted || runSeqRef.current !== seq) return;
    setAborted(true);
    setErrorMsg(strings.common.aborted);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    setShowSetup(false);
    abortRef.current?.abort();
    crossSigSeqRef.current += 1;
    crossSigAbortRef.current?.abort();
    setCrossSigRunning(false);
    setCrossSigResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    const perSide = getPresetScheduleSpec(preset).expectedCalls;
    setTotalPerSide(perSide);
    setComparedLabels({ a: sideA.model.trim(), b: sideB.model.trim() });
    setSamplesA([]);
    setSamplesB([]);
    setResult(null);
    setAborted(false);
    setErrorMsg(null);
    setSelectedCell(null);
    setRunning(true);
    onActiveSwatchesChange?.([]);
    onAnnounce(strings.probing.running);

    try {
      await runCompareStream(
        {
          endpointA: {
            baseUrl: sideA.baseUrl.trim(),
            apiKey: sideA.apiKey.trim() || undefined,
            model: sideA.model.trim(),
            protocol: sideA.protocol,
            accountId: sideA.accountId.trim() || undefined,
            reasoningMode: sideA.enableThinking ? "max" : undefined,
            extraHeaders: rowsToExtraHeaders(sideA.customHeaders),
          },
          endpointB: {
            baseUrl: sideB.baseUrl.trim(),
            apiKey: sideB.apiKey.trim() || undefined,
            model: sideB.model.trim(),
            protocol: sideB.protocol,
            accountId: sideB.accountId.trim() || undefined,
            reasoningMode: sideB.enableThinking ? "max" : undefined,
            extraHeaders: rowsToExtraHeaders(sideB.customHeaders),
          },
          preset,
          compareMode,
          locale,
          concurrency,
          transport,
        },
        {
          onStart: (d) => {
            if (runSeqRef.current !== seq) return;
            if (typeof d.totalPerSide === "number" && d.totalPerSide > 0) {
              setTotalPerSide(d.totalPerSide);
            } else if (typeof d.total === "number" && d.total > 0) {
              setTotalPerSide(Math.round(d.total / 2));
            }
          },
          onSample: (d) => {
            if (runSeqRef.current !== seq) return;
            if (d.side === "A") setSamplesA((prev) => [...prev, d.sample]);
            else if (d.side === "B") setSamplesB((prev) => [...prev, d.sample]);
          },
          onResult: (payload) => {
            if (runSeqRef.current !== seq) return;
            setResult(payload);
            setSamplesA(payload.samplesA);
            setSamplesB(payload.samplesB);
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

  const renderSideBox = (
    idx: string,
    title: string,
    prefix: string,
    state: EndpointFieldsState,
    setState: React.Dispatch<React.SetStateAction<EndpointFieldsState>>
  ) => (
    <div className="cmp-side-box">
      <div className="cmp-side-head">
        <span className="cmp-side-head-l">
          <span className="side-badge">{idx}</span>
          <span>{title}</span>
        </span>
        {idx === "A" && (
          <button
            type="button"
            className="fl-link"
            disabled={running}
            onClick={handleSwapSides}
          >
            {strings.compare.swapSides}
          </button>
        )}
      </div>

      <div className="provider-pills" role="group" aria-label={`${title} ${strings.check.quickPreset}`}>
        {ALL_PROVIDER_KEYS.map((k) => (
          <button
            key={k}
            type="button"
            className="provider-pill"
            aria-pressed={state.provider === k}
            onClick={() => {
              const p = PROVIDER_PRESETS[k];
              setState((s) => ({
                ...s,
                provider: k,
                baseUrl: p.baseUrl || (k === "custom" ? "" : s.baseUrl),
                protocol: p.protocol,
                model: p.defaultModel || s.model,
                urlInvalid: false,
              }));
            }}
          >
            {k !== "custom" && <VendorIcon vendor={k} size={13} />}
            <span>{strings.check.providers[k]}</span>
          </button>
        ))}
      </div>

      <div>
        <label className="fl" htmlFor={`${prefix}-url`} style={{ marginTop: 0 }}>
          <span>{strings.check.baseUrlLabel}</span>
        </label>
        <input
          id={`${prefix}-url`}
          type="url"
          required
          className="in mono"
          value={state.baseUrl}
          aria-invalid={state.urlInvalid || undefined}
          placeholder={strings.check.baseUrlPlaceholder}
          onBlur={(e) => {
            const ok = e.currentTarget.validity.valid;
            setState((s) => ({ ...s, urlInvalid: !ok }));
          }}
          onInvalid={() => setState((s) => ({ ...s, urlInvalid: true }))}
          onInput={(e) => {
            const v = e.currentTarget.value;
            const ok = e.currentTarget.validity.valid;
            const nextProvider = matchProviderPresetByUrl(v);
            setState((s) => ({
              ...s,
              baseUrl: v,
              provider: nextProvider,
              protocol:
                nextProvider !== s.provider
                  ? PROVIDER_PRESETS[nextProvider].protocol
                  : s.protocol,
              urlInvalid: ok ? false : s.urlInvalid,
            }));
          }}
        />
        <EndpointHttpHint
          baseUrl={state.baseUrl}
          transport={transport}
          onSwitchTransport={onTransportChange}
          strings={strings}
        />
      </div>

      <div className="cmp-key-model-row">
        <div>
          <label className="fl" htmlFor={`${prefix}-key`} style={{ marginTop: 0 }}>
            <span>{strings.check.apiKeyLabel}</span>
          </label>
          <ApiKeyInput
            id={`${prefix}-key`}
            value={state.apiKey}
            onChange={(v) => setState((s) => ({ ...s, apiKey: v }))}
            showKey={state.showKey}
            onToggleShowKey={() => setState((s) => ({ ...s, showKey: !s.showKey }))}
            strings={strings}
          />
        </div>

        <div>
          <label className="fl" htmlFor={`${prefix}-model`} style={{ marginTop: 0 }}>
            <span>{strings.check.modelLabel}</span>
          </label>
          <input
            id={`${prefix}-model`}
            type="text"
            required
            autoComplete="off"
            className="in mono"
            value={state.model}
            aria-invalid={state.modelInvalid || undefined}
            placeholder={strings.check.modelPlaceholder}
            spellCheck={false}
            onBlur={(e) => {
              const ok = e.currentTarget.validity.valid;
              setState((s) => ({ ...s, modelInvalid: !ok }));
            }}
            onInvalid={() => setState((s) => ({ ...s, modelInvalid: true }))}
            onInput={(e) => {
              const v = e.currentTarget.value;
              const ok = e.currentTarget.validity.valid;
              setState((s) => ({
                ...s,
                model: v,
                modelInvalid: ok ? false : s.modelInvalid,
              }));
            }}
          />
        </div>
      </div>

      {showAdv && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "6px", borderTop: "1px solid var(--line-2)" }}>
          <div className="switch-row" style={{ marginTop: 0 }}>
            <label htmlFor={`${prefix}-enable-thinking`}>{strings.check.enableThinkingLabel}</label>
            <input
              id={`${prefix}-enable-thinking`}
              type="checkbox"
              className="switch"
              checked={state.enableThinking}
              disabled={running}
              onChange={(e) => setState((s) => ({ ...s, enableThinking: e.target.checked }))}
            />
          </div>

          <div>
            <label className="fl" htmlFor={`${prefix}-proto`} style={{ marginTop: 0 }}>
              <span>{strings.check.protocolLabel}</span>
            </label>
            <Select
              id={`${prefix}-proto`}
              value={state.protocol}
              ariaLabel={title + " " + strings.check.protocolLabel}
              onChange={(v) => setState((s) => ({ ...s, protocol: v as ApiProtocol }))}
              options={SELECTABLE_PROTOCOLS.map((p) => ({
                value: p,
                label: formatProtocolLabel(p, locale),
              }))}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />
          </div>

          {(state.protocol === "cloudflare" || state.protocol === "cloudflare-gateway") && (
            <div>
              <label className="fl" htmlFor={`${prefix}-cf`} style={{ marginTop: 0 }}>
                <span>{strings.check.accountIdLabel}</span>
              </label>
              <input
                id={`${prefix}-cf`}
                type="text"
                className="in mono"
                value={state.accountId}
                onChange={(e) => setState((s) => ({ ...s, accountId: e.target.value }))}
                placeholder={strings.check.accountIdPlaceholder}
                autoComplete="off"
              />
            </div>
          )}

          <CustomHeadersEditor
            rows={state.customHeaders}
            onChange={(next) => setState((s) => ({ ...s, customHeaders: next }))}
            strings={strings}
            idPrefix={`${prefix}-hdr`}
          />
        </div>
      )}
    </div>
  );

  const phase: "idle" | "running" | "done" = running
    ? "running"
    : result
      ? "done"
      : "idle";

  // E4: after an abort / partial run the recovered samples must stay on screen, so the
  // strip keeps its live phase while samples exist without a result.
  const dnaPhase: "idle" | "running" | "done" =
    running || (!result && samplesA.length + samplesB.length > 0) ? "running" : phase;

  const displayLabelA = comparedLabels?.a || sideA.model.trim() || "A";
  const displayLabelB = comparedLabels?.b || sideB.model.trim() || "B";
  const perSideCalls = getPresetScheduleSpec(preset).expectedCalls;
  const expectedSlotsPerCell =
    preset === "stealth" ||
    preset === "stealth_stage2" ||
    preset === "recommended" ||
    preset === "recommended_stage2"
      ? 2
      : 3;

  const combinedSamples = useMemo(
    () => [...samplesA, ...samplesB],
    [samplesA, samplesB]
  );

  const taggedCompareSamples = useMemo<TaggedSample[]>(() => {
    const srcA = result ? result.samplesA : samplesA;
    const srcB = result ? result.samplesB : samplesB;
    return [
      ...srcA.map((sample) => ({ sample, side: "A" as const })),
      ...srcB.map((sample) => ({ sample, side: "B" as const })),
    ];
  }, [result, samplesA, samplesB]);

  const runningFacts = useMemo<FactEntry[]>(
    () => [
      { label: "A", value: `${samplesA.length}/${totalPerSide}` },
      { label: "B", value: `${samplesB.length}/${totalPerSide}` },
      {
        label: locale === "zh-CN" ? "线路" : "Route",
        value:
          transport === "relay"
            ? strings.check.transportRelay
            : strings.check.transportDirect,
      },
      { label: locale === "zh-CN" ? "并发" : "Concurrency", value: String(concurrency) },
    ],
    [samplesA.length, samplesB.length, totalPerSide, transport, locale, concurrency]
  );

  const doneFacts = useMemo<FactEntry[]>(() => {
    if (!result) return [];
    const rep = result.report;
    const metric = rep.thresholdMetric ?? "u_reg_clipped";
    const dVal =
      metric === "hybrid"
        ? rep.metrics.hybrid
        : metric === "u_reg_clipped" && rep.metrics.u_reg_clipped != null
          ? rep.metrics.u_reg_clipped
          : rep.metrics.energy_reg;
    const stats = rep.samplingStats;
    const validA =
      stats?.validResponsesA ?? result.samplesA.filter((s) => s.parsed?.status === "valid").length;
    const validB =
      stats?.validResponsesB ?? result.samplesB.filter((s) => s.parsed?.status === "valid").length;
    const respA = stats?.completedResponsesA ?? result.samplesA.length;
    const respB = stats?.completedResponsesB ?? result.samplesB.length;
    const planA = stats?.plannedCallsA ?? respA;
    const planB = stats?.plannedCallsB ?? respB;
    const out: FactEntry[] = [
      {
        label: strings.compare.compareModeLabel,
        plain: true,
        value:
          (rep.compareMode ?? compareMode) === "cross_provider"
            ? strings.compare.compareModeCrossProvider
            : strings.compare.compareModeSameGateway,
      },
      { label: locale === "zh-CN" ? "统计量" : "Statistic", value: metric },
      { label: "d", value: dVal.toFixed(4) },
      { label: "τ", value: rep.thresholdTauMid.toFixed(4) },
      {
        label: locale === "zh-CN" ? "置换 p" : "Perm p",
        value: rep.permutationPValue != null ? rep.permutationPValue.toFixed(3) : "—",
      },
      { label: "A", value: `${validA}/${respA}/${planA}` },
      { label: "B", value: `${validB}/${respB}/${planB}` },
    ];
    if (stats) {
      out.push({
        label: locale === "zh-CN" ? "达标共同题" : "Qualified Shared",
        value: `${stats.qualifiedSharedCells}/${stats.sharedCells}`,
      });
    }
    return out;
  }, [result, locale, compareMode, strings]);

  const handleExportCompareJson = () => {
    if (!result) return;
    downloadJson(buildTimestampUuidFilename("hueprint-compare"), result);
  };

  const handleSelectDnaCell = (cellKey: string | null) => {
    setSelectedCell(cellKey);
    if (cellKey && result) {
      setDeepTab("space");
      const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      deepSecRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }
  };

  const canCrossSig = Boolean(
    result &&
      !running &&
      sideA.baseUrl.trim() !== "" &&
      sideB.baseUrl.trim() !== "" &&
      supportsAnthropicThinkingSignature(sideA.protocol, sideA.baseUrl, sideA.model) &&
      supportsAnthropicThinkingSignature(sideB.protocol, sideB.baseUrl, sideB.model) &&
      (!result.protocolUsedA || result.protocolUsedA === "anthropic-messages") &&
      (!result.protocolUsedB || result.protocolUsedB === "anthropic-messages")
  );

  const handleRunCrossSig = async () => {
    crossSigAbortRef.current?.abort();
    const controller = new AbortController();
    crossSigAbortRef.current = controller;
    const sigSeq = ++crossSigSeqRef.current;
    const activeRunSeq = runSeqRef.current;
    setCrossSigRunning(true);
    setErrorMsg(null);
    try {
      const epA = {
        baseUrl: sideA.baseUrl.trim(),
        apiKey: sideA.apiKey.trim() || undefined,
        model: sideA.model.trim(),
        protocol: result?.protocolUsedA ?? sideA.protocol,
        accountId: sideA.accountId.trim() || undefined,
        extraHeaders: rowsToExtraHeaders(sideA.customHeaders),
      };
      const epB = {
        baseUrl: sideB.baseUrl.trim(),
        apiKey: sideB.apiKey.trim() || undefined,
        model: sideB.model.trim(),
        protocol: result?.protocolUsedB ?? sideB.protocol,
        accountId: sideB.accountId.trim() || undefined,
        extraHeaders: rowsToExtraHeaders(sideB.customHeaders),
      };
      const [aToB, bToA] = await Promise.all([
        runCrossSignatureCheck({ source: epA, verifier: epB, transport }, controller.signal),
        runCrossSignatureCheck({ source: epB, verifier: epA, transport }, controller.signal),
      ]);
      if (crossSigSeqRef.current !== sigSeq || runSeqRef.current !== activeRunSeq) return;
      setCrossSigResult({ aToB, bToA });
    } catch (err) {
      if (crossSigSeqRef.current !== sigSeq || runSeqRef.current !== activeRunSeq) return;
      if ((err as Error).name !== "AbortError") {
        setErrorMsg((err as Error).message);
      }
    } finally {
      if (crossSigSeqRef.current === sigSeq) {
        setCrossSigRunning(false);
      }
    }
  };

  const crossSigNotice =
    canCrossSig && crossSigResult ? (
      <div
        className={`notice-bar ${
          crossSigResult.aToB.status === "rejected_by_verifier" ||
          crossSigResult.bToA.status === "rejected_by_verifier"
            ? "is-error"
            : crossSigResult.aToB.status === "verifier_not_strict" &&
                crossSigResult.bToA.status === "verifier_not_strict"
              ? "is-warn"
              : "is-info"
        }`}
        role="status"
      >
        <span>
          {locale === "zh-CN"
            ? `官方签名互验结果：A → B ${formatCrossSigStatus(crossSigResult.aToB.status, locale)}；B → A ${formatCrossSigStatus(crossSigResult.bToA.status, locale)}。`
            : `Cross-signature result: A → B ${formatCrossSigStatus(crossSigResult.aToB.status, locale)}; B → A ${formatCrossSigStatus(crossSigResult.bToA.status, locale)}.`}
        </span>
      </div>
    ) : null;

  const isZh = locale === "zh-CN";
  const showRunningStage = running || (!result && samplesA.length + samplesB.length > 0 && !showSetup);
  const showReportStage = phase === "done" && Boolean(result) && !showSetup;
  const totalBoth = totalPerSide * 2;
  const doneBoth = samplesA.length + samplesB.length;

  const planOptions: Array<{ key: ProbePreset; title: string; sub: string }> = [
    { key: "standard", title: isZh ? "标准" : "Standard", sub: isZh ? "60 / 端" : "60 / side" },
    { key: "deep", title: isZh ? "深度" : "Deep", sub: isZh ? "120 / 端" : "120 / side" },
    { key: "stealth", title: isZh ? "伪装" : "Stealth", sub: isZh ? "32 / 端" : "32 / side" },
    { key: "recommended", title: isZh ? "混合实验" : "Mixed", sub: isZh ? "72 / 端" : "72 / side" },
  ];

  const renderErrorBar = () =>
    errorMsg ? (
      <div className={`notice-bar ${aborted ? "is-info" : "is-error"}`} role="alert">
        <span>
          {aborted ? "" : strings.common.errorPrefix}
          {errorMsg}
        </span>
        <button
          type="button"
          className="ibtn"
          onClick={() => setErrorMsg(null)}
          aria-label={strings.common.close}
        >
          <CloseIcon />
        </button>
      </div>
    ) : null;

  // =========================================================================
  // Stage B: Dual-Side Live Optical Spectrometer
  // =========================================================================
  if (showRunningStage) {
    const compareInFlight = running
      ? Math.min(concurrency * 2, Math.max(0, totalBoth - doneBoth))
      : 0;
    return (
      <section className="run-page appear" aria-live="polite">
        {renderErrorBar()}

        <div className="acq-head">
          <div>
            <div className={`stamp ${running ? "run" : ""}`.trim()}>
              {running ? (isZh ? "双端采样中" : "Comparing") : isZh ? "已中止" : "Stopped"}
            </div>
            <h1>
              {renderMidifiedText(
                isZh
                  ? `正在对比 ${displayLabelA} 与 ${displayLabelB}`
                  : `Comparing ${displayLabelA} vs ${displayLabelB}`
              )}
            </h1>
            <p>
              {isZh
                ? "同步收集两端回答，实时比对颜色分布距离与相似度。"
                : "Collecting parallel replies from both endpoints to measure distribution distance."}
            </p>
          </div>
          <div className="run-count" aria-label={`${doneBoth} / ${totalBoth}`}>
            {doneBoth}
            <small> / {totalBoth}</small>
          </div>
        </div>

        <LiveSpectrometer
          variant="compare"
          running={running}
          locale={locale}
          strings={strings}
          prompts={prompts}
          totalExpected={totalBoth}
          expectedSlotsPerCell={expectedSlotsPerCell}
          inFlight={compareInFlight}
          samplesA={samplesA}
          samplesB={samplesB}
          labelA={displayLabelA}
          labelB={displayLabelB}
          facts={runningFacts}
        />

        <div className="run-footer">
          <span>
            <IconShield size={14} />
            {transport === "direct"
              ? strings.check.transportDirectHint
              : strings.check.transportRelayHint}
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            {running ? (
              <button
                type="button"
                className="btn danger"
                onClick={() => abortRef.current?.abort()}
              >
                {strings.compare.stopBtn}
              </button>
            ) : (
              <button type="button" className="btn glass" onClick={() => setShowSetup(true)}>
                <IconArrowLeft size={15} />
                {isZh ? "返回配置" : "Back to setup"}
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  // =========================================================================
  // Stage C: Compare Proof Report
  // =========================================================================
  if (showReportStage && result) {
    return (
      <div className="report-page appear">
        <div className="rep-top">
          <div className="rep-name">
            <button
              type="button"
              className="btn glass rep-back-btn"
              onClick={() => setShowSetup(true)}
              aria-label={isZh ? "返回配置" : "Back to setup"}
            >
              <IconArrowLeft size={17} />
            </button>
            <div style={{ minWidth: 0 }}>
              <b>{isZh ? "双端对比报告" : "Comparison Report"}</b>
              <small>
                A: {displayLabelA} ⇄ B: {displayLabelB}
              </small>
            </div>
          </div>

          <div className="rep-options">
            <button type="button" className="btn glass sm" onClick={handleExportCompareJson}>
              <IconDownload size={14} />
              {strings.results.exportBtn}
            </button>
            <button type="button" className="btn primary sm" onClick={() => setShowSetup(true)}>
              <IconCompare size={14} />
              {isZh ? "新建对比" : "New Compare"}
            </button>
          </div>
        </div>

        {renderErrorBar()}

        <ProofSheet
          mode="compare"
          phase="done"
          locale={locale}
          strings={strings}
          libraryCount={libraryModels.length}
          samples={combinedSamples}
          totalExpected={totalBoth}
          compareReport={result.report}
          doneFacts={doneFacts}
          onExportJson={handleExportCompareJson}
          extraNotice={crossSigNotice}
          extraActions={
            canCrossSig ? (
              <button
                type="button"
                className="btn"
                disabled={crossSigRunning}
                title={strings.compare.crossSigPrompt}
                onClick={() => void handleRunCrossSig()}
              >
                {crossSigRunning ? strings.compare.crossSigChecking : strings.compare.crossSigBtn}
              </button>
            ) : undefined
          }
        />

        {dnaPhase !== "idle" && (
          <ColorDnaStrip
            variant="compare"
            phase={dnaPhase}
            title={strings.compare.dnaTitle}
            subtitle={strings.compare.dnaSubtitle}
            refLabel={displayLabelA}
            queryLabel={displayLabelB}
            referencePointsByCell={result.pointsAByCell}
            queryPointsByCell={result.pointsBByCell}
            liveSamples={result.samplesA}
            liveSamplesB={result.samplesB}
            expectedSlotsPerCell={expectedSlotsPerCell}
            cellDistancesByCell={result.cellDistancesByCell}
            selectedCell={selectedCell}
            onSelectCell={handleSelectDnaCell}
            prompts={prompts}
            locale={locale}
            strings={strings}
          />
        )}

        <div className="reveal">
          <DistanceReadoutTable
            metrics={result.report.metrics}
            tauMid={result.report.thresholdTauMid}
            driftMax={result.report.thresholdDriftMax}
            primaryMetric={result.report.thresholdMetric}
            permutationPValue={result.report.permutationPValue}
            permLabel={strings.compare.permLabel}
            locale={locale}
            strings={strings}
          />

          <DeepInspectionPanel
            sectionRef={deepSecRef}
            idPrefix="cmp"
            activeTab={deepTab}
            onTabChange={setDeepTab}
            title={strings.compare.deepTitle}
            subtitle={strings.compare.cubeSubtitle}
            referencePointsByCell={result.pointsAByCell}
            queryPointsByCell={result.pointsBByCell}
            refLabel={`A ${shortModelId(displayLabelA)}`}
            queryLabel={`B ${shortModelId(displayLabelB)}`}
            selectedCell={selectedCell}
            onSelectCell={setSelectedCell}
            taggedSamples={taggedCompareSamples}
            prompts={prompts}
            locale={locale}
            theme={theme}
            strings={strings}
            onExportJson={handleExportCompareJson}
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // Stage A: Daylight Compare Split-Hero Setup (Unified Shell)
  // =========================================================================
  return (
    <DaylightSetupShell
      locale={locale}
      libraryCount={libraryModels.length}
      demos={demos}
      onReplayDemo={onReplayDemo}
      strings={strings}
    >
      <form id="cmp-run-form" className="form-surface" onSubmit={handleSubmit} noValidate>
          {onDetectModeChange ? (
            <DetectModeSwitcher
              mode={detectMode}
              onChange={onDetectModeChange}
              locale={locale}
            />
          ) : (
            <div className="form-head">
              <h2>{isZh ? "双端对比" : "Compare"}</h2>
            </div>
          )}

          {result && !running && (
            <div className="last-report-bar">
              <span>{isZh ? "已有本次对比报告" : "Previous compare report ready"}</span>
              <button
                type="button"
                className="fl-link"
                onClick={() => setShowSetup(false)}
              >
                {isZh ? "查看报告" : "View report"}
                <IconArrowRight size={13} />
              </button>
            </div>
          )}

          {errorMsg && !running && renderErrorBar()}

          <div className="cmp-sides-stack">
            {renderSideBox("A", strings.compare.sideALabel, "cmp-a", sideA, setSideA)}
            {renderSideBox("B", strings.compare.sideBLabel, "cmp-b", sideB, setSideB)}
          </div>

          <div className="line-field">
            <div className="label-row">
              <span className="field-title">{strings.compare.compareModeLabel}</span>
              <label className="switch-label" htmlFor="cmp-direct-switch">
                <span>{strings.check.transportDirect}</span>
                <input
                  id="cmp-direct-switch"
                  type="checkbox"
                  className="switch"
                  checked={transport === "direct"}
                  onChange={(e) => onTransportChange(e.target.checked ? "direct" : "relay")}
                />
              </label>
            </div>
            <CompareModeSwitch
              value={compareMode}
              onChange={setCompareMode}
              strings={strings}
            />
          </div>

          <div className="line-field">
            <div className="label-row">
              <span className="field-title">{strings.compare.samplingTitle}</span>
              <span>
                {compareMode === "cross_provider"
                  ? isZh
                    ? "跨供应商推荐深度档"
                    : "Deep recommended cross-provider"
                  : isZh
                    ? "同网关推荐标准档"
                    : "Standard recommended"}
              </span>
            </div>
            <div className="plans" role="radiogroup" aria-label={strings.check.modeLabel}>
              {planOptions.map((opt) => (
                <label
                  key={opt.key}
                  className={`plan-tile surface-raised${
                    preset === opt.key ? " is-selected" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="cmp-preset"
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
                  ? "混合档尚未独立校准（每端隐式 32 + 显式 40）。同网关建议标准档，跨供应商建议深度档。"
                  : "Mixed probes lack separate calibration (32 stealth + 40 explicit per side). Use Standard on the same gateway or Deep across providers."}
              </p>
            )}
          </div>

          <div className="cost-line">
            <div className="cost-meta">
              <span>
                <b className="mono">{perSideCalls * 2}</b> {strings.check.callsUnit}
              </span>
              <span>
                A: <b className="mono">{sideA.model.trim() ? shortModelId(sideA.model.trim()) : "—"}</b>
              </span>
              <span>
                B: <b className="mono">{sideB.model.trim() ? shortModelId(sideB.model.trim()) : "—"}</b>
              </span>
              {(sideA.enableThinking || sideB.enableThinking) && (
                <small style={{ color: "var(--accent-text)", fontWeight: 550 }}>
                  {sideA.enableThinking && sideB.enableThinking
                    ? isZh
                      ? "A/B 思考：最高档"
                      : "A/B Thinking: Max"
                    : sideA.enableThinking
                      ? isZh
                        ? "A 思考：最高档"
                        : "A Thinking: Max"
                      : isZh
                        ? "B 思考：最高档"
                        : "B Thinking: Max"}
                </small>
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

          <button
            type="submit"
            className="btn primary btn-run"
            disabled={
              !sideA.baseUrl.trim() ||
              !sideA.model.trim() ||
              !sideB.baseUrl.trim() ||
              !sideB.model.trim()
            }
          >
            <IconPlay size={15} filled />
            <span>{strings.compare.startBtn}</span>
            <IconArrowRight size={15} />
          </button>

          <div className="safe-line">
            <IconShield size={13} />
            <span>
              {isZh
                ? "两端同步发起探测，密钥仅在本次对比使用"
                : "Both endpoints probed in parallel; keys never persisted"}
            </span>
          </div>
      </form>
    </DaylightSetupShell>
  );
};
