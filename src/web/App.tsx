import React, { useCallback, useEffect, useState } from "react";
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
} from "./components/Dialogs.js";
import { EasyWizardView } from "./components/EasyWizardView.js";
import { Header } from "./components/Header.js";
import { LibraryView } from "./components/LibraryView.js";
import type { EasyInjectedAudit, EasyInjectedCompare } from "./easy/types.js";
import { getWebStrings } from "./i18n/webI18n.js";
import type {
  AppTab,
  ColorbarPreference,
  DemoScenarioSummary,
  DensityPreference,
  LabelsPreference,
  LibraryModelSummary,
  ThemePreference,
  UiMode,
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
  const [uiMode, setUiMode] = useState<UiMode>(() =>
    readDatasetPref("hueprint-ui-mode", ["easy", "expert"] as const, "easy")
  );
  const [activeTab, setActiveTab] = useState<AppTab>("check");
  const [injectedAudit, setInjectedAudit] = useState<EasyInjectedAudit | null>(null);
  const [injectedCompare, setInjectedCompare] = useState<EasyInjectedCompare | null>(null);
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
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [inspectedModel, setInspectedModel] = useState<ReferenceModel | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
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

  // Two-state header toggle per modern-web-guidance `dark-mode-toggle`:
  // flips currently rendered scheme; clears stored override when matching OS default.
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

  // Cross-tab theme sync per modern-web-guidance `dark-mode-toggle`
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
    const onOver = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.("[data-hex]") as HTMLElement | null;
      if (!el) return;
      const hex = el.dataset.hex;
      if (!hex) return;
      const rgb100 = hexToRgb100(hex).map((v) => v.toFixed(1)).join(", ");
      const rect = el.getBoundingClientRect();
      setLoupe({
        hex: hex.toUpperCase(),
        rgb100Text: `RGB100 ${rgb100}`,
        extra: el.dataset.tip ?? "",
        x: Math.min(window.innerWidth - 260, Math.max(12, rect.left + rect.width / 2 + 12)),
        y: Math.min(window.innerHeight - 64, rect.bottom + 8),
      });
    };
    const onOut = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-hex]")) {
        setLoupe(null);
      }
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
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
        ? "影色舞 HuePrint — 基于色彩偏好的模型一致性检测工具"
        : "HuePrint — Color-Preference Model Consistency Detection Tool";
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

  const handleInspectModel = useCallback(async (id: string) => {
    setInspectLoading(true);
    setInspectedModel(null);
    try {
      const detail = await getLibraryDetail(id);
      setInspectedModel(detail);
      if (detail.signatureSwatches?.length) {
        setStampColors(detail.signatureSwatches);
      }
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setInspectLoading(false);
    }
  }, []);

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

  const handleVerifyModelFromLibrary = useCallback((id: string) => {
    setPrefillModel(id);
    setUiMode("expert");
    try {
      localStorage.setItem("hueprint-ui-mode", "expert");
    } catch {}
    setActiveTab("check");
  }, []);

  const handleUiModeChange = useCallback((next: UiMode) => {
    setUiMode(next);
    try {
      localStorage.setItem("hueprint-ui-mode", next);
    } catch {}
  }, []);

  const handleOpenAuditInExpert = useCallback(
    (req: Omit<EasyInjectedAudit, "token">) => {
      injectCounterRef.current += 1;
      setInjectedAudit({ ...req, token: injectCounterRef.current });
      handleUiModeChange("expert");
      setActiveTab("check");
    },
    [handleUiModeChange]
  );

  const handleOpenCompareInExpert = useCallback(
    (req: Omit<EasyInjectedCompare, "token">) => {
      injectCounterRef.current += 1;
      setInjectedCompare({ ...req, token: injectCounterRef.current });
      handleUiModeChange("expert");
      setActiveTab("compare");
    },
    [handleUiModeChange]
  );

  return (
    <>
      <svg width="0" height="0" className="sr-only" aria-hidden="true">
        <symbol id="reg" viewBox="0 0 18 18">
          <circle cx="9" cy="9" r="5" fill="none" stroke="currentColor" strokeWidth="1" />
          <path d="M9 0v18M0 9h18" stroke="currentColor" strokeWidth="1" />
        </symbol>
      </svg>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <Header
        uiMode={uiMode}
        onUiModeChange={handleUiModeChange}
        activeTab={activeTab}
        onTabChange={setActiveTab}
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
          <div style={{ padding: "16px 24px 0" }}>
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
                ×
              </button>
            </div>
          </div>
        )}

        {/* Easy Mode guided 4-step wizard (mounted via hidden to preserve results on mode switch) */}
        <div hidden={uiMode !== "easy"}>
          <EasyWizardView
            libraryModels={libraryModels}
            demos={demos}
            locale={locale}
            concurrency={concurrency}
            transport={transport}
            onTransportChange={handleTransportChange}
            onActiveSwatchesChange={setStampColors}
            strings={strings}
            onAnnounce={setAnnouncement}
            onInspectModel={handleInspectModel}
            onOpenAuditInExpert={handleOpenAuditInExpert}
            onOpenCompareInExpert={handleOpenCompareInExpert}
          />
        </div>

        {/* Keep all 3 expert views mounted via `hidden` so switching tabs preserves form inputs & paid results */}
        <div hidden={uiMode !== "expert" || activeTab !== "check"}>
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
            onActiveSwatchesChange={setStampColors}
            strings={strings}
            onAnnounce={setAnnouncement}
            onBaselineSaved={() => {
              void refreshLibrary();
            }}
            injectedAudit={injectedAudit}
          />
        </div>

        <div hidden={uiMode !== "expert" || activeTab !== "compare"}>
          <CompareView
            libraryModels={libraryModels}
            prompts={prompts}
            locale={locale}
            theme={theme}
            concurrency={concurrency}
            transport={transport}
            onTransportChange={handleTransportChange}
            onActiveSwatchesChange={setStampColors}
            strings={strings}
            onAnnounce={setAnnouncement}
            injectedCompare={injectedCompare}
          />
        </div>

        <div hidden={uiMode !== "expert" || activeTab !== "library"}>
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
        style={loupe ? { left: `${loupe.x}px`, top: `${loupe.y}px` } : undefined}
      >
        {loupe && (
          <>
            <i style={{ backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(loupe.hex) ? loupe.hex : "#808080" }} />
            <div>
              <b>{loupe.hex}</b>
              <span>
                {loupe.rgb100Text}
                {loupe.extra ? `  ${loupe.extra}` : ""}
              </span>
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
        strings={strings}
      />

      <LibraryInspectorDialog
        model={inspectedModel}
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
