import React, { useMemo } from "react";
import type { Locale } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { AppTab, UiMode } from "../types.js";
import { docsUrl } from "../links.js";
import { hexHue, safeCssHex } from "../utils/color.js";

const BAR_CELLS = 16;

interface HeaderProps {
  uiMode: UiMode;
  onUiModeChange: (next: UiMode) => void;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  locale: Locale;
  onToggleLocale: () => void;
  onQuickToggleTheme: () => void;
  onOpenSettings: () => void;
  stampColors?: readonly string[];
  strings: WebStrings;
}

export const Header: React.FC<HeaderProps> = ({
  uiMode,
  onUiModeChange,
  activeTab,
  onTabChange,
  locale,
  onToggleLocale,
  onQuickToggleTheme,
  onOpenSettings,
  stampColors,
  strings,
}) => {
  const tabs: { id: AppTab; index: string; label: string }[] = [
    { id: "check", index: "01", label: strings.tabs.check },
    { id: "compare", index: "02", label: strings.tabs.compare },
    { id: "library", index: "03", label: strings.tabs.library },
  ];

  // Press color bar: hue-sorted measured colors when active data is present.
  // Idle returns an empty palette — the bar then renders 16 styleless cells and
  // .colorbar.is-idle paints them with two neutral greys (never data).
  const barPalette = useMemo(() => {
    const clean = (stampColors ?? []).filter(Boolean);
    if (clean.length === 0) return [];
    const sorted = [...new Set(clean.map((h) => h.toUpperCase()))].sort(
      (a, b) => hexHue(a) - hexHue(b)
    );
    return Array.from(
      { length: BAR_CELLS },
      (_, i) => sorted[Math.floor((i / BAR_CELLS) * sorted.length)]
    );
  }, [stampColors]);

  const barIdle = barPalette.length === 0;

  return (
    <div className="top-shell">
      <div className={barIdle ? "colorbar is-idle" : "colorbar"} aria-hidden="true">
        {barIdle
          ? Array.from({ length: BAR_CELLS }, (_, idx) => <i key={idx} />)
          : barPalette.map((color, idx) => (
              <i key={idx} style={{ backgroundColor: safeCssHex(color) }} />
            ))}
      </div>

      <header className={uiMode === "easy" ? "top is-easy" : "top"}>
        <div className="brand" title={strings.brandSubtitle}>
          <span className="mp-logo" aria-hidden="true">
            <svg viewBox="0 0 32 32">
              <use href="#mp-mark" />
            </svg>
          </span>
          <b>ModelPrism</b>
          {locale === "zh-CN" && <span>棱镜</span>}
        </div>

        {uiMode === "expert" && (
          <nav className="nav" aria-label={locale === "zh-CN" ? "主导航" : "Primary navigation"}>
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onTabChange(t.id)}
                >
                  <small>{t.index}</small>
                  {t.label}
                </button>
              );
            })}
          </nav>
        )}

        <div className="top-r">
          <div className="mode-switch" role="group" aria-label={strings.uiMode.switcherLabel}>
            <button
              type="button"
              aria-pressed={uiMode === "easy"}
              onClick={() => onUiModeChange("easy")}
            >
              {strings.uiMode.easy}
            </button>
            <button
              type="button"
              aria-pressed={uiMode === "expert"}
              onClick={() => onUiModeChange("expert")}
            >
              {strings.uiMode.expert}
            </button>
          </div>

          {/* Desktop-only like the locale/theme toggles; on ≤720px the docs link lives in Settings › About */}
          <a
            className="ibtn is-desk"
            href={docsUrl(locale)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={locale === "zh-CN" ? "打开文档站（新标签页）" : "Open documentation (new tab)"}
            title={locale === "zh-CN" ? "文档" : "Docs"}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 4.2C6.6 3.2 4.6 2.8 2 3v9.4c2.6-.2 4.6.2 6 1.2 1.4-1 3.4-1.4 6-1.2V3c-2.6-.2-4.6.2-6 1.2z" />
              <path d="M8 4.2v9.4" />
            </svg>
          </a>

          <button
            type="button"
            className="ibtn is-desk"
            onClick={onToggleLocale}
            aria-label={locale === "zh-CN" ? "Switch to English" : "切换为简体中文"}
            title={locale === "zh-CN" ? "Switch to English" : "切换为简体中文"}
          >
            {locale === "zh-CN" ? "EN" : "中"}
          </button>

          <button
            type="button"
            className="ibtn is-desk"
            onClick={onQuickToggleTheme}
            aria-label={locale === "zh-CN" ? "切换深色与浅色主题" : "Toggle dark / light theme"}
            title={locale === "zh-CN" ? "切换深色 / 浅色" : "Toggle dark / light"}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <circle cx="8" cy="8" r="6" />
              <path d="M8 2a6 6 0 0 0 0 12z" fill="currentColor" />
            </svg>
          </button>

          <button
            type="button"
            className="ibtn"
            onClick={onOpenSettings}
            aria-label={strings.settingsTitle}
            title={strings.settingsTitle}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M2 4h7M12 4h2M2 12h2M7 12h7" />
              <circle cx="10.5" cy="4" r="1.6" />
              <circle cx="5.5" cy="12" r="1.6" />
            </svg>
          </button>
        </div>
      </header>
    </div>
  );
};
