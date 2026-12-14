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
  LibraryModelSummary,
  ThemePreference,
} from "../types.js";
import { rgb255ToHex, safeCssHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { AcqLegend, ProofSheet, type FactEntry } from "./ProofSheet.js";
import { Select } from "./Select.js";
import { DistanceReadoutTable } from "./SwatchBook.js";
import type { TaggedSample } from "./TechnicalDrawer.js";
import {
  DeepInspectionPanel,
  type DeepInspectionTab,
} from "./shared/DeepInspectionPanel.js";
import {
  ApiKeyInput,
  CloseIcon,
  CompareModeSwitch,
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

interface CompareViewProps {
  libraryModels: readonly LibraryModelSummary[];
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
}

interface EndpointFieldsState {
  provider: ProviderKey;
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol: ApiProtocol;
  accountId: string;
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
}) => {
  const [sideA, setSideA] = useState<EndpointFieldsState>({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o",
    protocol: "auto",
    accountId: "",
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
    customHeaders: [],
    showKey: false,
    urlInvalid: false,
    modelInvalid: false,
  });

  const [preset, setPreset] = useState<ProbePreset>("quick");
  const [compareMode, setCompareMode] = useState<CompareMode>("same_gateway");
  const [running, setRunning] = useState(false);
  const [samplesA, setSamplesA] = useState<ProbeSample[]>([]);
  const [samplesB, setSamplesB] = useState<ProbeSample[]>([]);
  const [totalPerSide, setTotalPerSide] = useState(30);
  const [comparedLabels, setComparedLabels] = useState<{ a: string; b: string } | null>(null);
  const [result, setResult] = useState<CompareResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [deepTab, setDeepTab] = useState<DeepInspectionTab>("space");
  const [aborted, setAborted] = useState(false);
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

  useEffect(() => {
    return () => {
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
      abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running]);

  useEffect(() => {
    if (!injectedCompare || lastInjectedTokenRef.current === injectedCompare.token) return;
    lastInjectedTokenRef.current = injectedCompare.token;
    runSeqRef.current += 1;
    crossSigSeqRef.current += 1;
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
      customHeaders: extraHeadersToRows(injectedCompare.endpointB.extraHeaders),
      showKey: false,
      urlInvalid: false,
      modelInvalid: false,
    });
    setPreset(injectedCompare.preset);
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
            extraHeaders: rowsToExtraHeaders(sideA.customHeaders),
          },
          endpointB: {
            baseUrl: sideB.baseUrl.trim(),
            apiKey: sideB.apiKey.trim() || undefined,
            model: sideB.model.trim(),
            protocol: sideB.protocol,
            accountId: sideB.accountId.trim() || undefined,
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

  const renderSpecimenSection = (
    idx: string,
    title: string,
    prefix: string,
    state: EndpointFieldsState,
    setState: React.Dispatch<React.SetStateAction<EndpointFieldsState>>,
    extraHeaderAction?: React.ReactNode
  ) => {
    return (
      <section className="rs">
        <h3 className="rs-h">
          <span className="side-badge">{idx}</span>
          {title}
        </h3>

        <div className="fl">
          <span>{strings.check.quickPreset}</span>
          {extraHeaderAction}
        </div>
        <ProviderPresetChips
          selected={state.provider}
          ariaLabel={`${title} ${strings.check.quickPreset}`}
          onSelect={(key) => {
            const p = PROVIDER_PRESETS[key];
            setState((s) => ({
              ...s,
              provider: key,
              baseUrl: p.baseUrl || (key === "custom" ? "" : s.baseUrl),
              protocol: p.protocol,
              model: p.defaultModel || s.model,
              urlInvalid: false,
            }));
          }}
          strings={strings}
        />

        <label className="fl" htmlFor={`${prefix}-url`}>
          <span>{strings.check.baseUrlLabel}</span>
        </label>
        <input
          id={`${prefix}-url`}
          type="url"
          required
          className="in mono"
          value={state.baseUrl}
          aria-invalid={state.urlInvalid || undefined}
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
              protocol: nextProvider !== s.provider ? PROVIDER_PRESETS[nextProvider].protocol : s.protocol,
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

        <label className="fl" htmlFor={`${prefix}-key`}>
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

        <label className="fl" htmlFor={`${prefix}-model`}>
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

        <details className="adv">
          <summary>{strings.check.moreOptions}</summary>
          <label className="fl" htmlFor={`${prefix}-proto`}>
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

          {(state.protocol === "cloudflare" || state.protocol === "cloudflare-gateway") && (
            <>
              <label className="fl" htmlFor={`${prefix}-cf`}>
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
            </>
          )}

          <CustomHeadersEditor
            rows={state.customHeaders}
            onChange={(next) => setState((s) => ({ ...s, customHeaders: next }))}
            strings={strings}
            idPrefix={`${prefix}-hdr`}
          />
        </details>
      </section>
    );
  };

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

  const showAcqPair =
    running || (!result && samplesA.length + samplesB.length > 0);

  return (
    <div className="shell is-compare">
      {/* ================= Left Specimen A / B Rail ================= */}
      <aside className="rail" aria-label={strings.compare.heroTitle}>
        <div className="rail-scroll">
        <form id="cmp-run-form" onSubmit={handleSubmit} noValidate>
          {renderSpecimenSection(
            "A",
            strings.compare.sideALabel,
            "cmp-a",
            sideA,
            setSideA
          )}

          {renderSpecimenSection(
            "B",
            strings.compare.sideBLabel,
            "cmp-b",
            sideB,
            setSideB,
            <button
              type="button"
              className="fl-link"
              disabled={running}
              onClick={handleSwapSides}
            >
              {strings.compare.swapSides}
            </button>
          )}

          <section className="rs">
            <h3 className="rs-h">
              <span className="idx">03</span>
              {strings.compare.samplingTitle}
            </h3>

            <div className="fl">
              <span>{strings.compare.compareModeLabel}</span>
            </div>
            <CompareModeSwitch
              value={compareMode}
              onChange={setCompareMode}
              strings={strings}
            />

            <div className="fl">
              <span>{strings.check.modeLabel}</span>
            </div>
            <PresetModeGrid
              name="cmp-preset"
              value={preset}
              onChange={setPreset}
              locale={locale}
              strings={strings}
              compareMode={compareMode}
            />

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
            </details>
          </section>

          {/* The visible submit button is the pinned footer button (form="cmp-run-form").
              This one only keeps Enter-to-submit working inside the form's text fields,
              which needs a default submit button inside the form itself. */}
          <button
            type="submit"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            disabled={!sideA.baseUrl.trim() || !sideA.model.trim() || !sideB.baseUrl.trim() || !sideB.model.trim()}
          />
        </form>
        </div>

        {/* Pinned action dock: the A/B pair being compared and the run / stop control
            never scroll out of view (at 1440×900 both used to sit below the rail's fold). */}
        <div className="rail-foot">
          <p
            className="rail-sum"
            aria-label={locale === "zh-CN" ? "当前对比的模型" : "Models being compared"}
          >
            <span className="side-badge">A</span>
            <span className="mono">{sideA.model.trim() ? shortModelId(sideA.model.trim()) : "—"}</span>
            <span className="sep" aria-hidden="true">⇄</span>
            <span className="side-badge">B</span>
            <span className="mono">{sideB.model.trim() ? shortModelId(sideB.model.trim()) : "—"}</span>
          </p>

          <RunActionButton
            running={running}
            disabled={!sideA.baseUrl.trim() || !sideA.model.trim() || !sideB.baseUrl.trim() || !sideB.model.trim()}
            formId="cmp-run-form"
            startLabel={strings.compare.startBtn}
            stopLabel={strings.compare.stopBtn}
            badgeContent={
              <>
                <span className="mono">{perSideCalls * 2}</span>{" "}
                {strings.check.callsUnit}
              </>
            }
            onStop={() => abortRef.current?.abort()}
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

        {showAcqPair && (
          <div className="acq-pair">
            {(
              [
                ["A", strings.compare.sideAProgress, samplesA],
                ["B", strings.compare.sideBProgress, samplesB],
              ] as const
            ).map(([side, label, sideSamples]) => {
              const inflight = Math.min(
                concurrency,
                Math.max(0, totalPerSide - sideSamples.length)
              );
              return (
                <div className="acq-row" key={side}>
                  <span className="side-badge">{side}</span>
                  <span className="acq-l">{label}</span>
                  <span className="acq-strip" aria-hidden="true">
                    {Array.from({ length: totalPerSide }).map((_, i) => {
                      const s = sideSamples[i];
                      if (!s) {
                        return (
                          <i
                            key={i}
                            className={
                              i < sideSamples.length + inflight ? "acq-c fly" : "acq-c wait"
                            }
                          />
                        );
                      }
                      const hx =
                        s.parsed?.status === "valid" && s.parsed.rgb
                          ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
                          : null;
                      return hx ? (
                        <i
                          key={i}
                          className="acq-c on"
                          style={{ backgroundColor: safeCssHex(hx) }}
                          data-hex={hx}
                          data-tip={`${side} #${i + 1} ${s.task_id}`}
                        />
                      ) : (
                        <i key={i} className="acq-c bad" />
                      );
                    })}
                  </span>
                  <span className="acq-n">
                    {sideSamples.length}/{totalPerSide}
                  </span>
                </div>
              );
            })}
            <AcqLegend strings={strings} />
          </div>
        )}

        <ProofSheet
          mode="compare"
          phase={phase}
          locale={locale}
          strings={strings}
          libraryCount={libraryModels.length}
          samples={combinedSamples}
          totalExpected={totalPerSide * 2}
          runningHeadline={
            locale === "zh-CN"
              ? `正在对比 ${displayLabelA} 与 ${displayLabelB}`
              : `Comparing ${displayLabelA} and ${displayLabelB}`
          }
          runningSummary={
            locale === "zh-CN"
              ? "正在接收两端回答，完成后计算能量距离与相似度。"
              : "Receiving responses from both endpoints to compute similarity."
          }
          runningFacts={runningFacts}
          onAbort={() => abortRef.current?.abort()}
          compareReport={result?.report}
          doneFacts={doneFacts}
          onExportJson={result ? handleExportCompareJson : undefined}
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
                {crossSigRunning
                  ? strings.compare.crossSigChecking
                  : strings.compare.crossSigBtn}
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
            referencePointsByCell={result?.pointsAByCell ?? {}}
            queryPointsByCell={result?.pointsBByCell ?? {}}
            liveSamples={phase === "running" ? samplesA : result?.samplesA ?? samplesA}
            liveSamplesB={phase === "running" ? samplesB : result?.samplesB ?? samplesB}
            expectedSlotsPerCell={expectedSlotsPerCell}
            cellDistancesByCell={result?.cellDistancesByCell}
            selectedCell={selectedCell}
            onSelectCell={handleSelectDnaCell}
            prompts={prompts}
            locale={locale}
            strings={strings}
          />
        )}

        {result && !running && (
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
        )}
      </div>
    </div>
  );
};
