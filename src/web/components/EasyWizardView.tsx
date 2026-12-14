import React, { useEffect, useMemo, useRef, useState } from "react";
import { rowsToExtraHeaders, type CustomHeaderRow } from "../../core/customHeaders.js";
import { resolveStage2Preset } from "../../core/prompts.js";
import type {
  ApiProtocol,
  CompareMode,
  Locale,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  TransportMode,
} from "../../core/types.js";
import {
  getPrompts,
  reanalyzeCompare,
  reanalyzeVerify,
  runAuditStream,
  runCompareStream,
  runDemoStream,
} from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type {
  AuditResultPayload,
  CompareResultPayload,
  DemoScenarioSummary,
  LibraryModelSummary,
} from "../types.js";
import { rgb255ToHex } from "../utils/color.js";
import { buildTimestampUuidFilename, downloadJson } from "../utils/download.js";
import { ColophonFooter } from "./shared/FormControls.js";
import {
  classifyDiscoveredModels,
  discoverEndpointModels,
  pickRecommendedModels,
} from "../easy/modelDiscovery.js";
import {
  MAX_EASY_BATCH_MODELS,
  buildEasyAuditPlan,
  buildEasyComparePlan,
  buildEasySiteExportPayload,
  estimatePresetCalls,
  evaluateSuspicionChecklist,
  synthesizeModelOutcome,
} from "../easy/planBuilder.js";
import type {
  DiscoveredModelEntry,
  EasyCompareEndpointInput,
  EasyCompareOutcome,
  EasyCompareSuspicion,
  EasyInjectedAudit,
  EasyInjectedCompare,
  EasyModelOutcome,
  EasyModelPlan,
  EasyScenario,
  EasySingleSuspicion,
} from "../easy/types.js";
import { EasyReportView } from "./EasyReportView.js";
import {
  EasyStep1Card,
  EasyStep2Card,
  EasyStep3CompareCard,
  EasyStep3SingleCard,
} from "./EasyStepCards.js";

interface EasyWizardViewProps {
  libraryModels: readonly LibraryModelSummary[];
  demos: readonly DemoScenarioSummary[];
  locale: Locale;
  concurrency: number;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  onActiveSwatchesChange?: (swatches: string[]) => void;
  strings: WebStrings;
  onAnnounce: (msg: string) => void;
  onInspectModel: (id: string) => void;
  onOpenAuditInExpert: (req: Omit<EasyInjectedAudit, "token">) => void;
  onOpenCompareInExpert: (req: Omit<EasyInjectedCompare, "token">) => void;
}

function extractSwatchesFromSamples(samples: readonly ProbeSample[]): string[] {
  return samples
    .map((s) =>
      s.parsed?.status === "valid" && s.parsed.rgb
        ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
        : null
    )
    .filter((h): h is string => Boolean(h));
}

/* The brand spectrum appears in exactly five places app-wide; three of them
   are here (hero illustration, eyebrow dot, headline brackets — the brackets
   carry spectrum colour in zh-CN only, the English quotes are just bold). */

/* The headline's quoted word is emphasised through its brackets, never through
   the word itself. The tuple in webI18n keeps the brackets as part of the copy;
   we only split them out here so they can be styled on their own. */
const MARK_OPEN = new Set(["「", "“", "『", "《", "〈", "（", "(", "【", "[", "‘", "'", '"']);
const MARK_CLOSE = new Set(["」", "”", "』", "》", "〉", "）", ")", "】", "]", "’", "'", '"']);

function splitMarks(text: string): [string, string, string] {
  let start = 0;
  let end = text.length;
  while (start < end && MARK_OPEN.has(text[start])) start += 1;
  while (end > start && MARK_CLOSE.has(text[end - 1])) end -= 1;
  return [text.slice(0, start), text.slice(start, end), text.slice(end)];
}
const EasyHero: React.FC<{
  strings: WebStrings;
  locale: Locale;
}> = ({ strings, locale }) => {
  const hero = strings.easy.hero;
  const [markOpen, markWord, markClose] = splitMarks(hero.title[1]);
  return (
    <section className="easy-hero">
      <div className="easy-hero-copy">
        <a
          className="easy-eyebrow is-preview"
          href="https://github.com/SoraStr/ModelPrismSkill"
          target="_blank"
          rel="noopener noreferrer"
        >
          <i className="spec-dot" aria-hidden="true" />
          {hero.eyebrow}
        </a>
        <h1>
          {hero.title[0]}
          {locale === "zh-CN" ? null : " "}
          <br />
          {markOpen ? <span className="spec-mark spec-mark--open">{markOpen}</span> : null}
          {markWord}
          {markClose ? <span className="spec-mark spec-mark--close">{markClose}</span> : null}
          {hero.title[2]}
        </h1>
        <p className="easy-hero-sub">{hero.sub}</p>
      </div>

      <div className="easy-hero-art" aria-hidden="true">
        <svg className="prism-art" viewBox="0 0 520 236" preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="ehFan" gradientUnits="userSpaceOnUse" x1="0" y1="14" x2="0" y2="232">
              <stop offset="0" style={{ stopColor: "var(--spec-1)" }} />
              <stop offset=".18" style={{ stopColor: "var(--spec-2)" }} />
              <stop offset=".34" style={{ stopColor: "var(--spec-3)" }} />
              <stop offset=".52" style={{ stopColor: "var(--spec-4)" }} />
              <stop offset=".68" style={{ stopColor: "var(--spec-5)" }} />
              <stop offset=".84" style={{ stopColor: "var(--spec-6)" }} />
              <stop offset="1" style={{ stopColor: "var(--spec-7)" }} />
            </linearGradient>
            <linearGradient id="ehFacet" gradientUnits="userSpaceOnUse" x1="0" y1="40" x2="0" y2="196">
              <stop offset="0" style={{ stopColor: "var(--spec-1)" }} />
              <stop offset=".22" style={{ stopColor: "var(--spec-2)" }} />
              <stop offset=".4" style={{ stopColor: "var(--spec-3)" }} />
              <stop offset=".58" style={{ stopColor: "var(--spec-4)" }} />
              <stop offset=".74" style={{ stopColor: "var(--spec-5)" }} />
              <stop offset=".88" style={{ stopColor: "var(--spec-6)" }} />
              <stop offset="1" style={{ stopColor: "var(--spec-7)" }} />
            </linearGradient>
            <linearGradient id="ehIn" gradientUnits="userSpaceOnUse" x1="0" y1="96" x2="0" y2="127">
              <stop offset="0" style={{ stopColor: "var(--spec-1)" }} />
              <stop offset=".25" style={{ stopColor: "var(--spec-3)" }} />
              <stop offset=".55" style={{ stopColor: "var(--spec-4)" }} />
              <stop offset=".8" style={{ stopColor: "var(--spec-6)" }} />
              <stop offset="1" style={{ stopColor: "var(--spec-7)" }} />
            </linearGradient>
            <linearGradient id="ehFade" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="520" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="1" />
              <stop offset=".3" stopColor="#fff" stopOpacity=".9" />
              <stop offset=".55" stopColor="#fff" stopOpacity=".55" />
              <stop offset=".74" stopColor="#fff" stopOpacity=".22" />
              <stop offset=".88" stopColor="#fff" stopOpacity=".05" />
              <stop offset=".96" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id="ehMask" maskUnits="userSpaceOnUse" x="0" y="0" width="520" height="236">
              <rect width="520" height="236" fill="url(#ehFade)" />
            </mask>
            <linearGradient id="ehBody" x1="0" y1="0" x2=".85" y2="1">
              <stop offset="0" style={{ stopColor: "var(--prism-a)" }} />
              <stop offset="1" style={{ stopColor: "var(--prism-b)" }} />
            </linearGradient>
            <radialGradient id="ehFloor" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" style={{ stopColor: "var(--prism-shadow)", stopOpacity: 1 }} />
              <stop offset="1" style={{ stopColor: "var(--prism-shadow)", stopOpacity: 0 }} />
            </radialGradient>
            <linearGradient id="ehBeam" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="208" y2="0">
              <stop offset="0" style={{ stopColor: "var(--beam-core)", stopOpacity: 0 }} />
              <stop offset=".35" style={{ stopColor: "var(--beam-core)", stopOpacity: 1 }} />
            </linearGradient>
            <linearGradient id="ehHalo" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="208" y2="0">
              <stop offset="0" style={{ stopColor: "var(--beam-halo)", stopOpacity: 0 }} />
              <stop offset=".4" style={{ stopColor: "var(--beam-halo)", stopOpacity: 1 }} />
            </linearGradient>
          </defs>
          {/* soft glow behind the fan: brand art only, never near a swatch */}
          <path d="M304 100 L500 44 L500 206 L318 124 Z" fill="url(#ehFan)" opacity=".2" />
          <path
            d="M299.5 95.2 L520 14 L520 232 L316 126.6 Z"
            fill="url(#ehFan)"
            mask="url(#ehMask)"
            opacity=".92"
          />
          <ellipse cx="262" cy="204" rx="112" ry="10" fill="url(#ehFloor)" />
          <path
            d="M0 151 L208.4 126.6"
            stroke="url(#ehHalo)"
            strokeWidth="10"
            strokeLinecap="round"
            opacity=".55"
          />
          <path d="M0 151 L208.4 126.6" stroke="url(#ehBeam)" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M262 22 L172 196 L286 196 Z" fill="url(#ehBody)" />
          <path d="M262 22 L286 196 L352 196 Z" style={{ fill: "var(--prism-c)" }} />
          <path
            d="M262 22 L286 196 L352 196 Z"
            fill="url(#ehFacet)"
            style={{ opacity: "var(--prism-facet-o)" }}
          />
          <path d="M208.4 126.6 L299.5 95.2 L316 126.6 Z" fill="url(#ehIn)" opacity=".85" />
          <path
            d="M262 22 L352 196 L172 196 Z"
            fill="none"
            style={{ stroke: "var(--prism-edge)" }}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M262 24 L285.6 194"
            style={{ stroke: "var(--prism-hi)" }}
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity=".85"
          />
          <path
            d="M258.6 30 L178.6 190.5"
            style={{ stroke: "var(--prism-hi)" }}
            strokeWidth="1.6"
            strokeLinecap="round"
            opacity=".9"
          />
        </svg>
        <div className="art-cap l">
          <b>{locale === "zh-CN" ? "接口的回答" : "Endpoint answers"}</b>
          {locale === "zh-CN" ? "看起来都一样" : "all look alike"}
        </div>
        <div className="art-cap r">
          <b>{locale === "zh-CN" ? "折射后的光谱" : "Refracted spectrum"}</b>
          {locale === "zh-CN" ? "每个模型都不同" : "every model differs"}
        </div>
      </div>
    </section>
  );
};

export const EasyWizardView: React.FC<EasyWizardViewProps> = ({
  libraryModels,
  demos,
  locale,
  concurrency,
  transport,
  onTransportChange,
  onActiveSwatchesChange,
  strings,
  onAnnounce,
  onInspectModel,
  onOpenAuditInExpert,
  onOpenCompareInExpert,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [scenario, setScenario] = useState<EasyScenario>("third_party_relay");
  const [singleSuspicions, setSingleSuspicions] = useState<EasySingleSuspicion[]>(["cheap_swap"]);
  const [compareSuspicions, setCompareSuspicions] = useState<EasyCompareSuspicion[]>([
    "different_weights",
  ]);

  // Step 3 single-endpoint state (keys stay purely in memory)
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [protocol, setProtocol] = useState<ApiProtocol>("auto");
  const [customHeaders, setCustomHeaders] = useState<CustomHeaderRow[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredModelEntry[]>([]);
  const [manualModels, setManualModels] = useState<DiscoveredModelEntry[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchAttempted, setFetchAttempted] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [upgradeToDeep, setUpgradeToDeep] = useState(false);

  // Step 3 compare-two state
  const [compareMode, setCompareMode] = useState<CompareMode>("same_gateway");
  const [endpointA, setEndpointA] = useState<EasyCompareEndpointInput>({
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o",
    protocol: "auto",
  });
  const [endpointB, setEndpointB] = useState<EasyCompareEndpointInput>({
    baseUrl: "",
    apiKey: "",
    model: "",
    protocol: "auto",
  });
  const [customHeadersA, setCustomHeadersA] = useState<CustomHeaderRow[]>([]);
  const [customHeadersB, setCustomHeadersB] = useState<CustomHeaderRow[]>([]);
  const [discoveredA, setDiscoveredA] = useState<DiscoveredModelEntry[]>([]);
  const [discoveredB, setDiscoveredB] = useState<DiscoveredModelEntry[]>([]);
  const [fetchingA, setFetchingA] = useState(false);
  const [fetchingB, setFetchingB] = useState(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [errorB, setErrorB] = useState<string | null>(null);

  // Step 4 execution & results state
  const [running, setRunning] = useState(false);
  const [aborted, setAborted] = useState(false);
  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const isDemoReplay = activeDemoId !== null;
  const [progressText, setProgressText] = useState("");
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [modelOutcomes, setModelOutcomes] = useState<EasyModelOutcome[]>([]);
  const [compareOutcome, setCompareOutcome] = useState<EasyCompareOutcome | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const discoverAbortRef = useRef<AbortController | null>(null);
  const discoverAAbortRef = useRef<AbortController | null>(null);
  const discoverBAbortRef = useRef<AbortController | null>(null);
  const lastOutcomeLocaleRef = useRef<Locale>(locale);

  // The report's Color DNA strip needs the prompt battery. App.tsx does not
  // pass it to Easy Mode, so fetch it here, lazily, only once a report exists.
  const [prompts, setPrompts] = useState<PromptsBatteryData | null>(null);
  useEffect(() => {
    if (step !== 4 || prompts) return;
    let cancelled = false;
    void getPrompts()
      .then((res) => {
        if (!cancelled) setPrompts(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [step, prompts]);

  // Running ledger: the models queued for the sweep currently in flight.
  const [plannedIds, setPlannedIds] = useState<string[] | null>(null);
  const [plannedCalls, setPlannedCalls] = useState<Record<string, number>>({});

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      discoverAbortRef.current?.abort();
      discoverAAbortRef.current?.abort();
      discoverBAbortRef.current?.abort();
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

  const comparePlan = useMemo(
    () => buildEasyComparePlan({ suspicions: compareSuspicions, compareMode }),
    [compareSuspicions, compareMode]
  );

  // Re-localize results cleanly when user toggles zh-CN <-> en-US after completion
  useEffect(() => {
    if (running) return;
    if (scenario === "compare_two") {
      if (!compareOutcome) return;
      const cmp = compareOutcome;
      const needStd = cmp.standardResult && cmp.standardResult.report.locale !== locale;
      const needStl = cmp.stealthResult && cmp.stealthResult.report.locale !== locale;
      if (!needStd && !needStl) return;
      let cancelled = false;
      (async () => {
        try {
          const nextStd =
            needStd && cmp.standardResult
              ? {
                  ...cmp.standardResult,
                  report: (
                    await reanalyzeCompare({
                      kind: "compare",
                      samplesA: cmp.standardResult.samplesA,
                      samplesB: cmp.standardResult.samplesB,
                      compareMode: cmp.standardResult.report.compareMode ?? cmp.compareMode ?? compareMode,
                      plannedCallsA: cmp.standardResult.report.samplingStats?.plannedCallsA,
                      failedCallsA: cmp.standardResult.report.samplingStats?.failedCallsA,
                      plannedCallsB: cmp.standardResult.report.samplingStats?.plannedCallsB,
                      failedCallsB: cmp.standardResult.report.samplingStats?.failedCallsB,
                      locale,
                    })
                  ).report,
                }
              : cmp.standardResult;
          const nextStl =
            needStl && cmp.stealthResult
              ? {
                  ...cmp.stealthResult,
                  report: (
                    await reanalyzeCompare({
                      kind: "compare",
                      samplesA: cmp.stealthResult.samplesA,
                      samplesB: cmp.stealthResult.samplesB,
                      compareMode: cmp.stealthResult.report.compareMode ?? cmp.compareMode ?? compareMode,
                      plannedCallsA: cmp.stealthResult.report.samplingStats?.plannedCallsA,
                      failedCallsA: cmp.stealthResult.report.samplingStats?.failedCallsA,
                      plannedCallsB: cmp.stealthResult.report.samplingStats?.plannedCallsB,
                      failedCallsB: cmp.stealthResult.report.samplingStats?.failedCallsB,
                      locale,
                    })
                  ).report,
                }
              : cmp.stealthResult;
          if (!cancelled) {
            setCompareOutcome((prev) =>
              prev ? { ...prev, standardResult: nextStd, stealthResult: nextStl } : prev
            );
          }
        } catch {}
      })();
      return () => {
        cancelled = true;
      };
    }

    if (modelOutcomes.length === 0) return;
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
  }, [locale, running, scenario, modelOutcomes, compareOutcome]);

  const activeSuspicions = useMemo(() => {
    if (isDemoReplay) return ["cheap_swap"] as EasySingleSuspicion[];
    return scenario === "compare_two" ? compareSuspicions : singleSuspicions;
  }, [isDemoReplay, scenario, compareSuspicions, singleSuspicions]);

  const evaluation = useMemo(
    () =>
      evaluateSuspicionChecklist({
        scenario: isDemoReplay ? "third_party_relay" : scenario,
        suspicions: activeSuspicions,
        modelOutcomes,
        compareOutcome,
        locale,
        running,
      }),
    [isDemoReplay, scenario, activeSuspicions, modelOutcomes, compareOutcome, locale, running]
  );

  const handleSelectScenario = (next: EasyScenario) => {
    setScenario(next);
    if (next === "third_party_relay") {
      setProtocol("auto");
    } else if (next === "official_cloud" && !baseUrl.trim()) {
      setBaseUrl("https://api.openai.com/v1");
    }
  };

  const handleToggleSingleSuspicion = (id: EasySingleSuspicion) => {
    setSingleSuspicions((prev) => {
      if (id === "unsure") {
        return prev.includes("unsure") ? [] : ["unsure"];
      }
      const withoutUnsure = prev.filter((item) => item !== "unsure");
      if (withoutUnsure.includes(id)) {
        return withoutUnsure.filter((item) => item !== id);
      }
      return [...withoutUnsure, id];
    });
  };

  const handleToggleCompareSuspicion = (id: EasyCompareSuspicion) => {
    setCompareSuspicions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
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
    setFetchAttempted(true);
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
          locale === "zh-CN"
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

  const handleFetchCompareSide = async (side: "A" | "B") => {
    const ep = side === "A" ? endpointA : endpointB;
    if (!ep.baseUrl.trim()) return;
    const ref = side === "A" ? discoverAAbortRef : discoverBAbortRef;
    ref.current?.abort();
    const controller = new AbortController();
    ref.current = controller;
    if (side === "A") {
      setFetchingA(true);
      setErrorA(null);
    } else {
      setFetchingB(true);
      setErrorB(null);
    }
    try {
      const res = await discoverEndpointModels({
        baseUrl: ep.baseUrl.trim(),
        apiKey: ep.apiKey,
        extraHeaders: rowsToExtraHeaders(side === "A" ? customHeadersA : customHeadersB),
        transport,
        libraryModels,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (side === "A") setDiscoveredA(res.entries);
      else setDiscoveredB(res.entries);
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (side === "A") setErrorA(msg);
      else setErrorB(msg);
    } finally {
      if (ref.current === controller) {
        if (side === "A") setFetchingA(false);
        else setFetchingB(false);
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
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    lastOutcomeLocaleRef.current = locale;

    setStep(4);
    setRunning(true);
    setAborted(false);
    setActiveDemoId(null);
    setModelOutcomes([]);
    setCompareOutcome(null);
    setProgressCurrent(0);
    onActiveSwatchesChange?.([]);
    onAnnounce(strings.probing.running);

    if (scenario === "compare_two") {
      const effB: EasyCompareEndpointInput = {
        ...endpointB,
        model: endpointB.model.trim() || endpointA.model.trim(),
      };
      setProgressTotal(comparePlan.totalEstimatedCalls);
      setPlannedIds(null);

      let stdRes: CompareResultPayload | undefined;
      let stlRes: CompareResultPayload | undefined;
      let errMsg: string | undefined;
      let baseDone = 0;

      try {
        for (const roundPreset of comparePlan.rounds) {
          if (controller.signal.aborted || runSeqRef.current !== seq) break;
          const isStealth = roundPreset === "stealth";
          setProgressText(
            strings.easy.runningCompareProgress(
              isStealth ? strings.easy.roundStealthLabel : strings.easy.roundStandardLabel
            )
          );
          let roundDoneA = 0;
          let roundDoneB = 0;
          const roundSwatches: string[] = [];
          let roundErr: string | null = null;
          let roundRes: CompareResultPayload | null = null;

          await runCompareStream(
            {
              endpointA: {
                baseUrl: endpointA.baseUrl.trim(),
                apiKey: endpointA.apiKey.trim() || undefined,
                model: endpointA.model.trim(),
                protocol: endpointA.protocol,
                extraHeaders: rowsToExtraHeaders(customHeadersA),
              },
              endpointB: {
                baseUrl: effB.baseUrl.trim(),
                apiKey: effB.apiKey.trim() || undefined,
                model: effB.model.trim(),
                protocol: effB.protocol,
                extraHeaders: rowsToExtraHeaders(customHeadersB),
              },
              preset: roundPreset,
              compareMode,
              locale,
              concurrency,
              transport,
            },
            {
              onSample: (d) => {
                if (runSeqRef.current !== seq) return;
                if (d.side === "A") roundDoneA = d.progress?.completed ?? roundDoneA + 1;
                if (d.side === "B") roundDoneB = d.progress?.completed ?? roundDoneB + 1;
                setProgressCurrent(baseDone + roundDoneA + roundDoneB);
                if (d.sample?.parsed?.status === "valid" && d.sample.parsed.rgb) {
                  roundSwatches.push(
                    d.sample.parsed.canonical_hex ?? rgb255ToHex(d.sample.parsed.rgb)
                  );
                  onActiveSwatchesChange?.([...roundSwatches]);
                }
              },
              onResult: (payload) => {
                roundRes = payload;
              },
              onError: (msg) => {
                roundErr = msg;
              },
            },
            controller.signal
          );

          if (controller.signal.aborted || runSeqRef.current !== seq) break;
          if (!roundRes) {
            errMsg = roundErr || "Comparison round failed";
            break;
          }
          baseDone += estimatePresetCalls(roundPreset) * 2;
          if (isStealth) stlRes = roundRes;
          else stdRes = roundRes;
        }
      } catch (err) {
        if (!controller.signal.aborted && runSeqRef.current === seq) {
          errMsg = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (runSeqRef.current === seq) {
          setCompareOutcome({
            plan: comparePlan,
            compareMode,
            standardResult: stdRes,
            stealthResult: stlRes,
            error: errMsg,
          });
          if (controller.signal.aborted) setAborted(true);
          setRunning(false);
        }
      }
      return;
    }

    // Sequential multi-model sweep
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

  const handleReplayDemo = async (demoId: string) => {
    const demoMeta = demos.find((d) => d.id === demoId);
    if (!demoMeta || running) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    lastOutcomeLocaleRef.current = locale;

    const demoPreset: ProbePreset = demoId === "drift" ? "standard" : "quick";
    const plan: EasyModelPlan = {
      requestModelId: demoMeta.claimedModel,
      claimedModelId: demoMeta.claimedModel,
      blindOnly: false,
      hasImplicitCanary: false,
      primaryPreset: demoPreset,
      includeStealth: false,
      autoStage2: false,
      estimatedCalls: demoId === "drift" ? 60 : 30,
    };

    setStep(4);
    setActiveDemoId(demoId);
    setRunning(true);
    setAborted(false);
    setModelOutcomes([]);
    setCompareOutcome(null);
    setProgressCurrent(0);
    setProgressTotal(plan.estimatedCalls);
    setPlannedIds(null);
    setProgressText(
      strings.easy.runningQueueProgress(1, 1, plan.requestModelId, strings.easy.roundStandardLabel)
    );
    onActiveSwatchesChange?.([]);

    let payload: AuditResultPayload | null = null;
    let streamErr: string | null = null;
    const swatches: string[] = [];

    try {
      await runDemoStream(
        {
          scenarioId: demoId,
          stage: demoId === "drift" ? 2 : 1,
          locale,
        },
        {
          onSample: (d) => {
            if (runSeqRef.current !== seq) return;
            setProgressCurrent(d.progress?.completed ?? 0);
            if (d.sample?.parsed?.status === "valid" && d.sample.parsed.rgb) {
              swatches.push(d.sample.parsed.canonical_hex ?? rgb255ToHex(d.sample.parsed.rgb));
              onActiveSwatchesChange?.([...swatches]);
            }
          },
          onResult: (res) => {
            if (runSeqRef.current !== seq) return;
            payload = res;
            const sw = extractSwatchesFromSamples(res.samples);
            if (sw.length > 0) onActiveSwatchesChange?.(sw);
          },
          onError: (msg) => {
            streamErr = msg;
          },
        },
        controller.signal
      );

      if (runSeqRef.current !== seq) return;
      if (!controller.signal.aborted) {
        const synthesized = synthesizeModelOutcome({
          plan,
          standardResult: payload ?? undefined,
          error: streamErr ?? undefined,
          locale,
        });
        setModelOutcomes([synthesized]);
      } else {
        setAborted(true);
      }
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if (!controller.signal.aborted) {
        setModelOutcomes([
          synthesizeModelOutcome({
            plan,
            error: err instanceof Error ? err.message : String(err),
            locale,
          }),
        ]);
      } else {
        setAborted(true);
      }
    } finally {
      if (runSeqRef.current === seq) {
        setRunning(false);
      }
    }
  };

  const handleExportSiteJson = () => {
    downloadJson(
      buildTimestampUuidFilename("hueprint-site-audit"),
      buildEasySiteExportPayload({
        scenario: isDemoReplay ? "demo_replay" : scenario,
        suspicions: activeSuspicions,
        evaluation,
        modelOutcomes,
        compareOutcome,
      })
    );
  };

  const stepItems: readonly { num: 1 | 2 | 3 | 4; label: string }[] = [
    { num: 1, label: strings.easy.steps.target },
    { num: 2, label: strings.easy.steps.suspicions },
    { num: 3, label: strings.easy.steps.models },
    { num: 4, label: strings.easy.steps.run },
  ];

  return (
    <div className="easy-wrap">
      {step === 1 && (
        <EasyHero strings={strings} locale={locale} />
      )}

      <nav className="easy-stepper" aria-label={strings.uiMode.easy}>
        {stepItems.map((it) => {
          const isCurrent = step === it.num;
          const canJump = it.num < step && !running;
          return (
            <button
              key={it.num}
              type="button"
              className={`easy-step-btn ${isCurrent ? "is-current" : ""} ${it.num < step ? "is-done" : ""}`}
              disabled={!canJump && !isCurrent}
              aria-current={isCurrent ? "step" : undefined}
              onClick={() => {
                if (canJump) setStep(it.num);
              }}
            >
              <span className="easy-step-num">{it.num}</span>
              <span className="easy-step-label">{it.label}</span>
            </button>
          );
        })}
      </nav>

      {step === 1 && (
        <EasyStep1Card
          scenario={scenario}
          demos={demos}
          locale={locale}
          strings={strings}
          onSelectScenario={handleSelectScenario}
          onReplayDemo={(id) => void handleReplayDemo(id)}
          onNext={() => setStep(2)}
        />
      )}

      {step === 2 && (
        <EasyStep2Card
          scenario={scenario}
          singleSuspicions={singleSuspicions}
          compareSuspicions={compareSuspicions}
          strings={strings}
          onToggleSingle={handleToggleSingleSuspicion}
          onToggleCompare={handleToggleCompareSuspicion}
          onBack={() => setStep(1)}
          onNext={() => setStep(3)}
        />
      )}

      {step === 3 && scenario !== "compare_two" && (
        <EasyStep3SingleCard
          scenario={scenario}
          locale={locale}
          transport={transport}
          onTransportChange={onTransportChange}
          baseUrl={baseUrl}
          onBaseUrlChange={setBaseUrl}
          apiKey={apiKey}
          onApiKeyChange={setApiKey}
          protocol={protocol}
          onProtocolChange={setProtocol}
          customHeaders={customHeaders}
          onCustomHeadersChange={setCustomHeaders}
          discovered={discovered}
          manualModels={manualModels}
          selectedModels={selectedModels}
          onToggleModel={handleToggleModel}
          onAddManualModels={handleAddManualModels}
          onPickTop3={handlePickTop3}
          fetchingModels={fetchingModels}
          fetchAttempted={fetchAttempted}
          fetchError={fetchError}
          onFetchModels={() => void handleFetchModels()}
          upgradeToDeep={upgradeToDeep}
          onUpgradeToDeepChange={setUpgradeToDeep}
          auditPlan={auditPlan}
          strings={strings}
          onBack={() => setStep(2)}
          onStart={() => void handleStartCheck()}
        />
      )}

      {step === 3 && scenario === "compare_two" && (
        <EasyStep3CompareCard
          transport={transport}
          onTransportChange={onTransportChange}
          compareMode={compareMode}
          onCompareModeChange={setCompareMode}
          endpointA={endpointA}
          endpointB={endpointB}
          onChangeEndpointA={setEndpointA}
          onChangeEndpointB={setEndpointB}
          customHeadersA={customHeadersA}
          customHeadersB={customHeadersB}
          onChangeCustomHeadersA={setCustomHeadersA}
          onChangeCustomHeadersB={setCustomHeadersB}
          discoveredA={discoveredA}
          discoveredB={discoveredB}
          fetchingA={fetchingA}
          fetchingB={fetchingB}
          errorA={errorA}
          errorB={errorB}
          onFetchA={() => void handleFetchCompareSide("A")}
          onFetchB={() => void handleFetchCompareSide("B")}
          comparePlan={comparePlan}
          strings={strings}
          onBack={() => setStep(2)}
          onStart={() => void handleStartCheck()}
        />
      )}

      {step === 4 && (
        <EasyReportView
          scenario={isDemoReplay ? "third_party_relay" : scenario}
          isDemoReplay={isDemoReplay}
          locale={locale}
          libraryCount={libraryModels.length}
          running={running}
          aborted={aborted}
          progressText={progressText}
          progressCurrent={progressCurrent}
          progressTotal={progressTotal}
          modelOutcomes={modelOutcomes}
          compareOutcome={compareOutcome}
          evaluation={evaluation}
          strings={strings}
          prompts={prompts}
          plannedModelIds={plannedIds ?? undefined}
          plannedCallsById={plannedCalls}
          onBack={() => setStep(isDemoReplay ? 1 : 3)}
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
                baseUrl: isDemoReplay ? "" : baseUrl.trim(),
                apiKey: isDemoReplay ? "" : apiKey.trim(),
                requestModelId: outcome.requestModelId,
                claimedModelId:
                  outcome.plan.claimedModelId ??
                  payload.report.claimedModelResolved?.modelId ??
                  "",
                protocol,
                preset: round === "stealth" ? "stealth" : outcome.plan.primaryPreset,
                transport,
                extraHeaders: isDemoReplay ? undefined : rowsToExtraHeaders(customHeaders),
                demoId: activeDemoId ?? undefined,
              },
            });
          }}
          onOpenCompareInExpert={(payload, round) => {
            const effA: EasyCompareEndpointInput = {
              ...endpointA,
              extraHeaders: rowsToExtraHeaders(customHeadersA),
            };
            const effB: EasyCompareEndpointInput = {
              ...endpointB,
              model: endpointB.model.trim() || endpointA.model.trim(),
              extraHeaders: rowsToExtraHeaders(customHeadersB),
            };
            onOpenCompareInExpert({
              payload,
              endpointA: effA,
              endpointB: effB,
              preset:
                round === "stealth"
                  ? "stealth"
                  : comparePlan.rounds[0] ?? "quick",
              compareMode: payload.report.compareMode ?? compareMode,
              transport,
            });
          }}
          onExportJson={handleExportSiteJson}
          onRestart={() => {
            setStep(isDemoReplay ? 1 : 3);
            setActiveDemoId(null);
          }}
        />
      )}

      <ColophonFooter strings={strings} />
    </div>
  );
};
