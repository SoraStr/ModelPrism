import React, { useEffect, useMemo, useRef, useState } from "react";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import type {
  ApiProtocol,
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
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { AcqLegend, ProofSheet, type FactEntry } from "./ProofSheet.js";
import { RgbCubeCanvas } from "./RgbCubeCanvas.js";
import { Select } from "./Select.js";
import { DistanceReadoutTable, SwatchBook } from "./SwatchBook.js";
import { TechnicalDrawer, type TaggedSample } from "./TechnicalDrawer.js";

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

type ProviderKey = "openai" | "anthropic" | "openrouter" | "deepseek" | "custom";
type DeepTab = "space" | "book" | "log";

const COMPARE_PROVIDERS: Record<
  ProviderKey,
  { baseUrl: string; protocol: ApiProtocol; defaultModel: string }
> = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-chat",
    defaultModel: "gpt-4o",
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic-messages",
    defaultModel: "claude-sonnet-5",
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    protocol: "openai-chat",
    defaultModel: "gpt-4o",
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai-chat",
    defaultModel: "deepseek-chat",
  },
  custom: {
    baseUrl: "",
    protocol: "auto",
    defaultModel: "",
  },
};

interface EndpointFieldsState {
  provider: ProviderKey;
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol: ApiProtocol;
  accountId: string;
  showKey: boolean;
  urlInvalid: boolean;
  modelInvalid: boolean;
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
    showKey: false,
    urlInvalid: false,
    modelInvalid: false,
  });

  const [preset, setPreset] = useState<ProbePreset>("quick");
  const [running, setRunning] = useState(false);
  const [samplesA, setSamplesA] = useState<ProbeSample[]>([]);
  const [samplesB, setSamplesB] = useState<ProbeSample[]>([]);
  const [totalPerSide, setTotalPerSide] = useState(30);
  const [comparedLabels, setComparedLabels] = useState<{ a: string; b: string } | null>(null);
  const [result, setResult] = useState<CompareResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [deepTab, setDeepTab] = useState<DeepTab>("space");
  const [aborted, setAborted] = useState(false);
  const [crossSigRunning, setCrossSigRunning] = useState(false);
  const [crossSigResult, setCrossSigResult] = useState<{
    aToB: CrossSignatureCheckResult;
    bToA: CrossSignatureCheckResult;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const deepSecRef = useRef<HTMLElement | null>(null);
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
    if (!injectedCompare || lastInjectedTokenRef.current === injectedCompare.token) return;
    lastInjectedTokenRef.current = injectedCompare.token;
    runSeqRef.current += 1;
    abortRef.current?.abort();
    setRunning(false);
    setSideA({
      provider: "custom",
      baseUrl: injectedCompare.endpointA.baseUrl,
      apiKey: injectedCompare.endpointA.apiKey,
      model: injectedCompare.endpointA.model,
      protocol: injectedCompare.endpointA.protocol,
      accountId: injectedCompare.endpointA.accountId ?? "",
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
      showKey: false,
      urlInvalid: false,
      modelInvalid: false,
    });
    setPreset(injectedCompare.preset);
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
        const { report: nextReport } = await reanalyzeCompare({
          kind: "compare",
          samplesA: result.samplesA,
          samplesB: result.samplesB,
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
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    const perSide =
      preset === "quick" ? 30 : preset === "standard" ? 60 : preset === "deep" ? 120 : 32;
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
          },
          endpointB: {
            baseUrl: sideB.baseUrl.trim(),
            apiKey: sideB.apiKey.trim() || undefined,
            model: sideB.model.trim(),
            protocol: sideB.protocol,
            accountId: sideB.accountId.trim() || undefined,
          },
          preset,
          locale,
          concurrency,
          transport,
        },
        {
          onStart: (d) => {
            if (typeof d.totalPerSide === "number" && d.totalPerSide > 0) {
              setTotalPerSide(d.totalPerSide);
            } else if (typeof d.total === "number" && d.total > 0) {
              setTotalPerSide(Math.round(d.total / 2));
            }
          },
          onSample: (d) => {
            if (d.side === "A") setSamplesA((prev) => [...prev, d.sample]);
            else if (d.side === "B") setSamplesB((prev) => [...prev, d.sample]);
          },
          onResult: (payload) => {
            setResult(payload);
            setSamplesA(payload.samplesA);
            setSamplesB(payload.samplesB);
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

  const renderSpecimenSection = (
    idx: string,
    title: string,
    enTag: string,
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
          <em>{enTag}</em>
        </h3>

        <div className="fl">
          <span>{locale === "zh-CN" ? "快速填充" : "Quick Preset"}</span>
          {extraHeaderAction}
        </div>
        <div className="chips" role="group" aria-label={`${title} presets`}>
          {(["openai", "anthropic", "openrouter", "deepseek", "custom"] as ProviderKey[]).map(
            (key) => (
              <button
                key={key}
                type="button"
                aria-pressed={state.provider === key}
                onClick={() => {
                  const p = COMPARE_PROVIDERS[key];
                  setState((s) => ({
                    ...s,
                    provider: key,
                    baseUrl: p.baseUrl || (key === "custom" ? "" : s.baseUrl),
                    protocol: p.protocol,
                    model: p.defaultModel || s.model,
                    urlInvalid: false,
                  }));
                }}
              >
                {strings.check.providers[key]}
              </button>
            )
          )}
        </div>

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
            setState((s) => ({
              ...s,
              baseUrl: v,
              urlInvalid: ok ? false : s.urlInvalid,
            }));
          }}
        />

        <label className="fl" htmlFor={`${prefix}-key`}>
          <span>{strings.check.apiKeyLabel}</span>
          <span className="hint">{strings.check.apiKeyHint}</span>
        </label>
        <div className="in-wrap">
          <input
            id={`${prefix}-key`}
            type={state.showKey ? "text" : "password"}
            className="in mono"
            value={state.apiKey}
            onChange={(e) => setState((s) => ({ ...s, apiKey: e.target.value }))}
            placeholder={strings.check.apiKeyPlaceholder}
            autoComplete="off"
          />
          <button
            type="button"
            className="ibtn"
            aria-label={state.showKey ? strings.check.hideKey : strings.check.showKey}
            aria-pressed={state.showKey}
            onClick={() => setState((s) => ({ ...s, showKey: !s.showKey }))}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" />
              <circle cx="8" cy="8" r="2" />
            </svg>
          </button>
        </div>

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
          <summary>{strings.check.protocolLabel}</summary>
          <Select
            value={state.protocol}
            ariaLabel={title + " " + strings.check.protocolLabel}
            wrapStyle={{ marginTop: "8px" }}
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
  const perSideCalls =
    preset === "quick" ? 30 : preset === "standard" ? 60 : preset === "deep" ? 120 : 32;
  const expectedSlotsPerCell = preset === "stealth" ? 2 : 3;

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
        label: locale === "zh-CN" ? "通道" : "Transport",
        value:
          transport === "relay"
            ? locale === "zh-CN"
              ? "边缘中转"
              : "Edge Relay"
            : locale === "zh-CN"
              ? "浏览器直连"
              : "Direct",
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
      metric === "u_reg_clipped" && rep.metrics.u_reg_clipped != null
        ? rep.metrics.u_reg_clipped
        : rep.metrics.energy_reg;
    const validA = result.samplesA.filter((s) => s.parsed?.status === "valid").length;
    const validB = result.samplesB.filter((s) => s.parsed?.status === "valid").length;
    return [
      { label: locale === "zh-CN" ? "统计量" : "Statistic", value: metric },
      { label: "d", value: dVal.toFixed(4) },
      { label: "τ", value: rep.thresholdTauMid.toFixed(4) },
      {
        label: locale === "zh-CN" ? "置换 p" : "Perm p",
        value: rep.permutationPValue != null ? rep.permutationPValue.toFixed(3) : "—",
      },
      { label: "A", value: `${validA}/${result.samplesA.length}` },
      { label: "B", value: `${validB}/${result.samplesB.length}` },
    ];
  }, [result, locale]);

  const handleExportCompareJson = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hueprint-compare-${shortModelId(displayLabelA)}-vs-${shortModelId(displayLabelB)}.json`.replace(
      /[^A-Za-z0-9._-]+/g,
      "-"
    );
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSelectDnaCell = (cellKey: string | null) => {
    setSelectedCell(cellKey);
    if (cellKey && result) {
      setDeepTab("space");
      const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      deepSecRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }
  };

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
    e.currentTarget.querySelector<HTMLButtonElement>(`#cmp-tab-${id}`)?.focus();
  };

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
            "SPECIMEN A",
            "cmp-a",
            sideA,
            setSideA
          )}

          {renderSpecimenSection(
            "B",
            strings.compare.sideBLabel,
            "SPECIMEN B",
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
              <em>SAMPLING</em>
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
            <p className="fl" style={{ marginTop: "6px", marginBottom: "10px" }}>
              <span className="hint">
                {transport === "relay"
                  ? strings.check.transportRelayHint
                  : strings.check.transportDirectHint}
              </span>
            </p>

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
                    name="cmp-preset"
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
              <span>{strings.compare.stopBtn}</span>
              <span>ESC</span>
            </button>
          ) : (
            <button
              key="run"
              type="submit"
              form="cmp-run-form"
              className="btn-run"
              disabled={!sideA.baseUrl.trim() || !sideA.model.trim() || !sideB.baseUrl.trim() || !sideB.model.trim()}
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
                {strings.compare.startBtn}
              </span>
              <span>
                <span className="mono">{perSideCalls * 2}</span>{" "}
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
              ? `正在并发采样 ${displayLabelA} 与 ${displayLabelB}`
              : `Concurrently sampling ${displayLabelA} and ${displayLabelB}`
          }
          runningSummary={
            locale === "zh-CN"
              ? "双端回答实时落入下方探针对照槽位，完成后计算 RGB100 分布能量距离与置换检验 p 值。"
              : "Responses from both endpoints populate probe slots in real time before computing RGB100 energy distance."
          }
          runningFacts={runningFacts}
          onAbort={() => abortRef.current?.abort()}
          compareReport={result?.report}
          doneFacts={doneFacts}
          onExportJson={result ? handleExportCompareJson : undefined}
        />

        {result &&
          !running &&
          (sideA.protocol === "anthropic-messages" || sideA.model.toLowerCase().includes("claude")) &&
          (sideB.protocol === "anthropic-messages" || sideB.model.toLowerCase().includes("claude")) && (
            <div
              className={`notice-bar ${
                crossSigResult &&
                (crossSigResult.aToB.status === "rejected_by_verifier" ||
                  crossSigResult.bToA.status === "rejected_by_verifier")
                  ? "is-error"
                  : crossSigResult &&
                      crossSigResult.aToB.status === "verifier_not_strict" &&
                      crossSigResult.bToA.status === "verifier_not_strict"
                    ? "is-warn"
                    : "is-info"
              }`}
              role="status"
            >
              <span>
                {crossSigResult
                  ? locale === "zh-CN"
                    ? `交叉签名校验：A→B [${crossSigResult.aToB.status}，原=${crossSigResult.aToB.originalHttpStatus ?? "-"} / 1-bit=${crossSigResult.aToB.tamperedHttpStatus ?? "-"}]；B→A [${crossSigResult.bToA.status}，原=${crossSigResult.bToA.originalHttpStatus ?? "-"} / 1-bit=${crossSigResult.bToA.tamperedHttpStatus ?? "-"}]。`
                    : `Cross-signature check: A→B [${crossSigResult.aToB.status}, orig=${crossSigResult.aToB.originalHttpStatus ?? "-"}/1-bit=${crossSigResult.aToB.tamperedHttpStatus ?? "-"}]; B→A [${crossSigResult.bToA.status}, orig=${crossSigResult.bToA.originalHttpStatus ?? "-"}/1-bit=${crossSigResult.bToA.tamperedHttpStatus ?? "-"}].`
                  : locale === "zh-CN"
                    ? "可选：对双端 Claude 渠道执行跨端点 1-bit thinking 签名交叉验真（判断两者是否共享 Anthropic 私钥体系）。"
                    : "Optional: Run cross-endpoint 1-bit thinking signature verification between A and B."}
              </span>
              <button
                type="button"
                className="btn sm"
                disabled={crossSigRunning}
                onClick={async () => {
                  setCrossSigRunning(true);
                  try {
                    const epA = {
                      baseUrl: sideA.baseUrl.trim(),
                      apiKey: sideA.apiKey.trim() || undefined,
                      model: sideA.model.trim(),
                      protocol: "anthropic-messages" as const,
                      accountId: sideA.accountId.trim() || undefined,
                    };
                    const epB = {
                      baseUrl: sideB.baseUrl.trim(),
                      apiKey: sideB.apiKey.trim() || undefined,
                      model: sideB.model.trim(),
                      protocol: "anthropic-messages" as const,
                      accountId: sideB.accountId.trim() || undefined,
                    };
                    const [aToB, bToA] = await Promise.all([
                      runCrossSignatureCheck({ source: epA, verifier: epB, transport }),
                      runCrossSignatureCheck({ source: epB, verifier: epA, transport }),
                    ]);
                    setCrossSigResult({ aToB, bToA });
                  } finally {
                    setCrossSigRunning(false);
                  }
                }}
              >
                {crossSigRunning
                  ? locale === "zh-CN"
                    ? "交叉验签中…"
                    : "Verifying…"
                  : locale === "zh-CN"
                    ? "A⇄B 交叉签名验真"
                    : "Cross-Verify Signatures"}
              </button>
            </div>
          )}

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

        {result && !running && (
          <div className="reveal">
            <DistanceReadoutTable
              metrics={result.report.metrics}
              tauMid={result.report.thresholdTauMid}
              permutationPValue={result.report.permutationPValue}
              permLabel={strings.compare.permLabel}
              locale={locale}
              strings={strings}
            />

            <section className="sec" ref={deepSecRef}>
              <div className="sec-h">
                <div>
                  <h2>{strings.compare.deepTitle}</h2>
                  <p className="sec-sub">{strings.compare.cubeSubtitle}</p>
                </div>

                <div
                  className="tabs"
                  role="tablist"
                  aria-label={strings.compare.deepTitle}
                  onKeyDown={handleDeepTabKey}
                >
                  {deepTabs.map((t) => (
                    <button
                      key={t.id}
                      id={`cmp-tab-${t.id}`}
                      type="button"
                      role="tab"
                      aria-selected={deepTab === t.id}
                      aria-controls={`cmp-panel-${t.id}`}
                      tabIndex={deepTab === t.id ? 0 : -1}
                      onClick={() => setDeepTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                id="cmp-panel-space"
                role="tabpanel"
                aria-labelledby="cmp-tab-space"
                tabIndex={0}
                hidden={deepTab !== "space"}
              >
                <p className="cube-hint">{strings.results.cubeDragHint}</p>
                <RgbCubeCanvas
                  referencePointsByCell={result.pointsAByCell}
                  queryPointsByCell={result.pointsBByCell}
                  refLabel={`A ${shortModelId(displayLabelA)}`}
                  queryLabel={`B ${shortModelId(displayLabelB)}`}
                  selectedCell={selectedCell}
                  onSelectCell={setSelectedCell}
                  prompts={prompts}
                  locale={locale}
                  theme={theme}
                  strings={strings}
                />
              </div>

              <div
                id="cmp-panel-book"
                role="tabpanel"
                aria-labelledby="cmp-tab-book"
                tabIndex={0}
                hidden={deepTab !== "book"}
              >
                <SwatchBook
                  samples={[]}
                  taggedSamples={taggedCompareSamples}
                  prompts={prompts}
                  locale={locale}
                />
              </div>

              <div
                id="cmp-panel-log"
                role="tabpanel"
                aria-labelledby="cmp-tab-log"
                tabIndex={0}
                hidden={deepTab !== "log"}
              >
                <TechnicalDrawer
                  samples={[]}
                  taggedSamples={taggedCompareSamples}
                  prompts={prompts}
                  locale={locale}
                  strings={strings}
                  onExportJson={handleExportCompareJson}
                />
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
