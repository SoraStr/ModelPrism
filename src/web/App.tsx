import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Locale,
  PromptsBatteryData,
  ReferenceModel,
  TransportMode,
} from "../core/types.js";
import {
  clearCustomBaselines,
  deleteBaseline,
  getDemos,
  getLibrary,
  getLibraryDetail,
  getPrompts,
} from "./api.js";
import { CheckView } from "./components/CheckView.js";
import { CompareView } from "./components/CompareView.js";
import {
  EnrollBaselineDialog,
  LibraryInspectorDialog,
  SettingsDialog,
  WhatsNewDialog,
} from "./components/Dialogs.js";
import { Header } from "./components/Header.js";
import { LibraryView } from "./components/LibraryView.js";
import { CloseIcon } from "./components/shared/FormControls.js";
import { getWebStrings } from "./i18n/webI18n.js";
import {
  APP_VERSION,
  markVersionSeen,
  readSeenVersion,
  shouldShowReleaseNotes,
} from "./releaseNotes.js";
import { findSiblingLibraryVariants } from "./utils/libraryGroups.js";
import type {
  AppTab,
  ColorbarPreference,
  DemoScenarioSummary,
  DensityPreference,
  DetectMode,
  LabelsPreference,
  LibraryModelSummary,
  ThemePreference,
} from "./types.js";
import { hexToRgb100 } from "./utils/color.js";

function readInitialTheme(): ThemePreference {
  try {
    const raw = localStorage.getItem("color-scheme");
    if (raw === "light" || raw === "dark") return raw;
  } catch {}
  return "system";
}

function readInitialLocale(): Locale {
  try {
    const raw = localStorage.getItem("hueprint-locale");
    if (raw === "zh-CN" || raw === "en-US") return raw;
  } catch {}
  return "zh-CN";
}

function readInitialConcurrency(): number {
  try {
    const raw = Number(localStorage.getItem("hueprint-concurrency"));
    if (Number.isFinite(raw) && raw >= 1 && raw <= 12) {
      return Math.round(raw);
    }
  } catch {}
  return 6;
}

function readDatasetPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key) as T | null;
    if (raw && allowed.includes(raw)) return raw;
  } catch {}
  return fallback;
}

function syncThemeMeta(next: ThemePreference) {
  const meta = document.head.querySelector('meta[name="color-scheme"]');
  meta?.setAttribute("content", next === "system" ? "light dark" : next);
}

interface HoverLoupeState {
  hex: string;
  rgb100Text: string;
  extra: string;
  x: number;
  y: number;
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppTab>("check");
  const [detectMode, setDetectMode] = useState<DetectMode>("single");
  const [demoTrigger, setDemoTrigger] = useState<{ id: string; token: number } | null>(null);
  const [homeResetToken, setHomeResetToken] = useState(0);
  const [modeSetupTokens, setModeSetupTokens] = useState<Record<DetectMode, number>>({
    single: 0,
    compare: 0,
  });
  const injectCounterRef = React.useRef(0);

  const [locale, setLocale] = useState<Locale>(readInitialLocale);
  const [theme, setTheme] = useState<ThemePreference>(readInitialTheme);
  const [concurrency, setConcurrency] = useState<number>(readInitialConcurrency);
  const [transport, setTransport] = useState<TransportMode>(() =>
    readDatasetPref("hueprint-transport", ["relay", "direct"] as const, "relay")
  );
  const [labelsPref, setLabelsPref] = useState<LabelsPreference>(() =>
    readDatasetPref("hp-labels", ["hover", "always"] as const, "hover")
  );
  const [densityPref, setDensityPref] = useState<DensityPreference>(() =>
    readDatasetPref("hp-density", ["comfy", "compact"] as const, "comfy")
  );
  const [colorbarPref, setColorbarPref] = useState<ColorbarPreference>(() =>
    readDatasetPref("hp-colorbar", ["on", "off"] as const, "on")
  );

  const [libraryModels, setLibraryModels] = useState<LibraryModelSummary[]>([]);
  const [customBaselineCount, setCustomBaselineCount] = useState<number>(0);
  const [demos, setDemos] = useState<DemoScenarioSummary[]>([]);
  const [prompts, setPrompts] = useState<PromptsBatteryData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState<boolean>(() =>
    shouldShowReleaseNotes(readSeenVersion(), APP_VERSION)
  );
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [inspectedModel, setInspectedModel] = useState<ReferenceModel | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const inspectSeqRef = useRef(0);
  const [prefillModel, setPrefillModel] = useState<string | null>(null);
  const [stampColors, setStampColors] = useState<string[] | undefined>(undefined);

  const [announcement, setAnnouncement] = useState("");
  const [loupe, setLoupe] = useState<HoverLoupeState | null>(null);

  const strings = getWebStrings(locale);

  const applyTheme = useCallback((next: ThemePreference) => {
    setTheme(next);
    syncThemeMeta(next);
    try {
      if (next === "system") localStorage.removeItem("color-scheme");
      else localStorage.setItem("color-scheme", next);
    } catch {}
  }, []);

  const handleQuickToggleTheme = useCallback(() => {
    const sysDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    const renderedDark = theme === "system" ? sysDark : theme === "dark";
    const targetDark = !renderedDark;
    if (targetDark === sysDark) {
      applyTheme("system");
    } else {
      applyTheme(targetDark ? "dark" : "light");
    }
  }, [theme, applyTheme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== "color-scheme") return;
      const next: ThemePreference =
        e.newValue === "light" || e.newValue === "dark" ? e.newValue : "system";
      setTheme(next);
      syncThemeMeta(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.labels = labelsPref;
    try {
      localStorage.setItem("hp-labels", labelsPref);
    } catch {}
  }, [labelsPref]);

  useEffect(() => {
    document.documentElement.dataset.density = densityPref;
    try {
      localStorage.setItem("hp-density", densityPref);
    } catch {}
  }, [densityPref]);

  useEffect(() => {
    document.documentElement.dataset.colorbar = colorbarPref;
    try {
      localStorage.setItem("hp-colorbar", colorbarPref);
    } catch {}
  }, [colorbarPref]);

  // Global Darkroom Swatch Loupe on any `[data-hex]` swatch element
  useEffect(() => {
    let activeEl: HTMLElement | null = null;
    let observer: MutationObserver | null = null;

    const clearLoupe = () => {
      if (!activeEl) return;
      activeEl = null;
      observer?.disconnect();
      observer = null;
      setLoupe(null);
    };

    const onOver = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.("[data-hex]") as HTMLElement | null;
      if (!el) {
        clearLoupe();
        return;
      }
      const hex = el.dataset.hex;
      if (!hex) {
        clearLoupe();
        return;
      }
      activeEl = el;
      const rgb100 = hexToRgb100(hex).map((v) => v.toFixed(1)).join(", ");
      const rect = el.getBoundingClientRect();
      setLoupe({
        hex: hex.toUpperCase(),
        rgb100Text: `RGB100 ${rgb100}`,
        extra: el.dataset.tip ?? "",
        x: Math.min(window.innerWidth - 260, Math.max(12, rect.left + rect.width / 2 + 12)),
        y: Math.min(window.innerHeight - 64, rect.bottom + 8),
      });

      if (!observer && typeof MutationObserver !== "undefined") {
        observer = new MutationObserver(() => {
          if (!activeEl || !activeEl.isConnected || activeEl.getBoundingClientRect().width === 0) {
            clearLoupe();
          }
        });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden", "style", "class"],
        });
      }
    };

    const onOut = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-hex]")) {
        clearLoupe();
      }
    };

    const onScroll = () => clearLoupe();
    const onPointerDown = () => clearLoupe();
    const onBlur = () => clearLoupe();

    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      observer?.disconnect();
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const handleConcurrencyChange = useCallback((next: number) => {
    const clamped = Math.max(1, Math.min(12, Math.round(next)));
    setConcurrency(clamped);
    try {
      localStorage.setItem("hueprint-concurrency", String(clamped));
    } catch {}
  }, []);

  const handleTransportChange = useCallback((next: TransportMode) => {
    setTransport(next);
    try {
      localStorage.setItem("hueprint-transport", next);
    } catch {}
  }, []);

  const handleLocaleChange = useCallback((next: Locale) => {
    setLocale(next);
    document.documentElement.lang = next;
    try {
      localStorage.setItem("hueprint-locale", next);
    } catch {}
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const res = await getLibrary();
      setLibraryModels(res.models);
      setCustomBaselineCount(res.customCount);
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title =
      locale === "zh-CN"
        ? "棱镜 ModelPrism — 基于色彩偏好的模型一致性检测工具"
        : "ModelPrism — Color-Preference Model Consistency Detection Tool";
  }, [locale]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [libRes, demoRes, promptsRes] = await Promise.all([
          getLibrary(),
          getDemos(),
          getPrompts(),
        ]);
        if (!active) return;
        setLibraryModels(libRes.models);
        setCustomBaselineCount(libRes.customCount);
        setDemos(demoRes.scenarios);
        setPrompts(promptsRes);
      } catch (err) {
        if (active) setLoadError((err as Error).message);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleInspectModel = useCallback(
    async (id: string, opts?: { keepPrevious?: boolean }) => {
      const seq = ++inspectSeqRef.current;
      setInspectLoading(true);
      if (!opts?.keepPrevious) {
        setInspectedModel(null);
      }
      try {
        const detail = await getLibraryDetail(id);
        if (inspectSeqRef.current !== seq) return;
        setInspectedModel(detail);
        if (detail.signatureSwatches?.length) {
          setStampColors(detail.signatureSwatches);
        }
      } catch (err) {
        if (inspectSeqRef.current !== seq) return;
        setLoadError((err as Error).message);
      } finally {
        if (inspectSeqRef.current === seq) {
          setInspectLoading(false);
        }
      }
    },
    []
  );

  const inspectedVariants = useMemo(
    () =>
      inspectedModel
        ? findSiblingLibraryVariants(
            libraryModels,
            inspectedModel.id,
            inspectedModel.agentEnrollment
          )
        : [],
    [libraryModels, inspectedModel]
  );

  const handleDeleteCustom = async (id: string) => {
    try {
      await deleteBaseline(id);
      setInspectedModel(null);
      await refreshLibrary();
    } catch (err) {
      setLoadError((err as Error).message);
    }
  };

  const handleClearCustomBaselines = useCallback(async () => {
    try {
      await clearCustomBaselines();
      setInspectedModel(null);
      await refreshLibrary();
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [refreshLibrary]);

  const handleSelectDetectMode = useCallback((next: DetectMode) => {
    setActiveTab("check");
    setDetectMode(next);
    // Ensure switching from the Setup card's 3-way switcher shows the target mode's Setup card (unless it's actively running)
    setModeSetupTokens((prev) => ({ ...prev, [next]: prev[next] + 1 }));
  }, []);

  const handleVerifyModelFromLibrary = useCallback((id: string) => {
    setPrefillModel(id);
    setActiveTab("check");
    setDetectMode("single");
    setHomeResetToken((t) => t + 1);
  }, []);

  const handleTriggerDemo = useCallback((scenarioId: string) => {
    injectCounterRef.current += 1;
    setActiveTab("check");
    setDetectMode("single");
    setDemoTrigger({ id: scenarioId, token: injectCounterRef.current });
  }, []);

  return (
    <>
      <svg width="0" height="0" className="sr-only" aria-hidden="true">
        <symbol id="mp-mark" viewBox="0 0 32 32">
          <defs>
            <linearGradient id="mpGlass" x1="0" y1="0" x2=".62" y2="1">
              <stop offset="0" stopColor="#FFFFFF" />
              <stop offset="1" stopColor="#C9CCD5" />
            </linearGradient>
            <linearGradient id="mpSpec" x1="0" y1="0" x2="0" y2="1">
              <stop offset=".08" stopColor="#FF4F6D" />
              <stop offset=".24" stopColor="#FF9A3D" />
              <stop offset=".4" stopColor="#FFD84A" />
              <stop offset=".56" stopColor="#3FD68D" />
              <stop offset=".72" stopColor="#36B8F2" />
              <stop offset=".86" stopColor="#5B6CFF" />
              <stop offset="1" stopColor="#9A5BFF" />
            </linearGradient>
            <mask id="mpTri" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
              <path
                d="M16 4.4 28.4 26.2H3.6z"
                fill="#fff"
                stroke="#fff"
                strokeWidth="3"
                strokeLinejoin="round"
              />
            </mask>
          </defs>
          <g mask="url(#mpTri)">
            <path d="M16 0 0 30h20.5z" fill="url(#mpGlass)" />
            <path d="M16 0 20.5 30H32V0z" fill="url(#mpSpec)" />
            <path d="M16 2.6 20.3 28" style={{ stroke: "var(--logo-seam)" }} strokeWidth=".8" />
          </g>
        </symbol>
        <symbol id="reg" viewBox="0 0 18 18">
          <circle cx="9" cy="9" r="5" fill="none" stroke="currentColor" strokeWidth="1" />
          <path d="M9 0v18M0 9h18" stroke="currentColor" strokeWidth="1" />
        </symbol>
      </svg>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onBrandHome={() => setHomeResetToken((t) => t + 1)}
        demos={demos}
        onReplayDemo={handleTriggerDemo}
        locale={locale}
        onToggleLocale={() =>
          handleLocaleChange(locale === "zh-CN" ? "en-US" : "zh-CN")
        }
        onQuickToggleTheme={handleQuickToggleTheme}
        onOpenSettings={() => setSettingsOpen(true)}
        stampColors={stampColors}
        strings={strings}
      />

      <main className="app-main">
        {loadError && (
          <div className="app-notice-wrap">
            <div className="notice-bar is-error" role="alert">
              <span>
                {strings.common.errorPrefix}
                {loadError}
              </span>
              <button
                type="button"
                className="ibtn"
                onClick={() => setLoadError(null)}
                aria-label={strings.common.close}
              >
                <CloseIcon />
              </button>
            </div>
          </div>
        )}

        {/* Keep all detection modes & library mounted via `hidden` so switching preserves inputs & paid results */}
        <div hidden={activeTab !== "check" || detectMode !== "single"}>
          <CheckView
            libraryModels={libraryModels}
            demos={demos}
            prompts={prompts}
            locale={locale}
            theme={theme}
            concurrency={concurrency}
            transport={transport}
            onTransportChange={handleTransportChange}
            prefillModel={prefillModel}
            onPrefillConsumed={() => setPrefillModel(null)}
            onInspectModel={handleInspectModel}
            onOpenLibrary={() => setActiveTab("library")}
            onOpenSettings={() => setSettingsOpen(true)}
            onActiveSwatchesChange={setStampColors}
            strings={strings}
            onAnnounce={setAnnouncement}
            onBaselineSaved={() => {
              void refreshLibrary();
            }}
            demoTrigger={demoTrigger}
            detectMode={detectMode}
            onDetectModeChange={handleSelectDetectMode}
            homeResetToken={homeResetToken + modeSetupTokens.single}
          />
        </div>

        <div hidden={activeTab !== "check" || detectMode !== "compare"}>
          <CompareView
            libraryModels={libraryModels}
            demos={demos}
            onReplayDemo={handleTriggerDemo}
            prompts={prompts}
            locale={locale}
            theme={theme}
            concurrency={concurrency}
            transport={transport}
            onTransportChange={handleTransportChange}
            onOpenSettings={() => setSettingsOpen(true)}
            onActiveSwatchesChange={setStampColors}
            strings={strings}
            onAnnounce={setAnnouncement}
            detectMode={detectMode}
            onDetectModeChange={handleSelectDetectMode}
            homeResetToken={homeResetToken + modeSetupTokens.compare}
          />
        </div>

        <div hidden={activeTab !== "library"}>
          <LibraryView
            models={libraryModels}
            locale={locale}
            strings={strings}
            onSelectModel={handleInspectModel}
            onVerifyModel={handleVerifyModelFromLibrary}
            onOpenEnroll={() => setEnrollOpen(true)}
          />
        </div>
      </main>

      <div
        className={`tip ${loupe ? "on" : ""}`}
        role="tooltip"
        aria-hidden={loupe ? undefined : true}
        style={loupe ? { left: `${loupe.x}px`, top: `${loupe.y}px` } : undefined}
      >
        {loupe && (
          <>
            <i style={{ backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(loupe.hex) ? loupe.hex : "#808080" }} />
            <div className="tip-t">
              <b>{loupe.hex}</b>
              <span>{loupe.rgb100Text}</span>
              {loupe.extra && <em>{loupe.extra}</em>}
            </div>
          </>
        )}
      </div>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onThemeChange={applyTheme}
        locale={locale}
        onLocaleChange={handleLocaleChange}
        concurrency={concurrency}
        onConcurrencyChange={handleConcurrencyChange}
        transport={transport}
        onTransportChange={handleTransportChange}
        labelsPref={labelsPref}
        onLabelsPrefChange={setLabelsPref}
        densityPref={densityPref}
        onDensityPrefChange={setDensityPref}
        colorbarPref={colorbarPref}
        onColorbarPrefChange={setColorbarPref}
        customBaselineCount={customBaselineCount}
        onClearCustomBaselines={handleClearCustomBaselines}
        onOpenWhatsNew={() => {
          setSettingsOpen(false);
          setWhatsNewOpen(true);
        }}
        strings={strings}
      />

      <WhatsNewDialog
        open={whatsNewOpen}
        onClose={() => {
          markVersionSeen(APP_VERSION);
          setWhatsNewOpen(false);
        }}
        locale={locale}
        strings={strings}
      />

      <LibraryInspectorDialog
        model={inspectedModel}
        variants={inspectedVariants}
        onSelectVariant={(id) => {
          void handleInspectModel(id, { keepPrevious: true });
        }}
        loading={inspectLoading}
        onClose={() => {
          setInspectedModel(null);
          setInspectLoading(false);
        }}
        onDeleteCustom={handleDeleteCustom}
        onVerifyModel={handleVerifyModelFromLibrary}
        prompts={prompts}
        locale={locale}
        theme={theme}
        strings={strings}
      />

      <EnrollBaselineDialog
        open={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        onSaved={() => {
          void refreshLibrary();
        }}
        transport={transport}
        onTransportChange={handleTransportChange}
        locale={locale}
        concurrency={concurrency}
        strings={strings}
        onAnnounce={setAnnouncement}
      />
    </>
  );
};
