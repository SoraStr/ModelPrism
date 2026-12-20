import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { AppTab, DemoScenarioSummary } from "../types.js";
import { docsUrl } from "../links.js";
import { hexHue, safeCssHex } from "../utils/color.js";
import {
  IconBook,
  IconChevronDown,
  IconLayers,
  IconMoon,
  IconPlay,
  IconScanLine,
  IconSliders,
  IconSun,
} from "./shared/BrandIcons.js";

const BAR_CELLS = 16;

interface HeaderProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onBrandHome?: () => void;
  demos?: readonly DemoScenarioSummary[];
  onReplayDemo?: (scenarioId: string) => void;
  locale: Locale;
  onToggleLocale: () => void;
  onQuickToggleTheme: () => void;
  onOpenSettings: () => void;
  stampColors?: readonly string[];
  strings: WebStrings;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  onBrandHome,
  demos = [],
  onReplayDemo,
  locale,
  onToggleLocale,
  onQuickToggleTheme,
  onOpenSettings,
  stampColors,
  strings,
}) => {
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);
  const demoWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!demoMenuOpen) return;
    const onDocDown = (e: PointerEvent) => {
      if (demoWrapRef.current && !demoWrapRef.current.contains(e.target as Node)) {
        setDemoMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDemoMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [demoMenuOpen]);

  const tabs: Array<{ id: AppTab; label: string; icon: React.ReactNode }> = [
    {
      id: "check",
      label: locale === "zh-CN" ? "检测" : "Check",
      icon: <IconScanLine size={15} />,
    },
    {
      id: "library",
      label: locale === "zh-CN" ? "指纹库" : "Library",
      icon: <IconLayers size={15} />,
    },
  ];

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

      <header className="top">
        <button
          type="button"
          className="brand-btn"
          title={strings.brandSubtitle}
          onClick={() => {
            onTabChange("check");
            onBrandHome?.();
          }}
        >
          <span className="mp-logo" aria-hidden="true">
            <svg viewBox="0 0 32 32">
              <use href="#mp-mark" />
            </svg>
          </span>
          <b>ModelPrism</b>
          {locale === "zh-CN" && <span>棱镜</span>}
        </button>

        <nav
          className="top-tabs rimglass"
          aria-label={locale === "zh-CN" ? "主导航" : "Primary navigation"}
        >
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onTabChange(t.id)}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="top-r">
          {demos.length > 0 && onReplayDemo && (
            <div className="top-demo-wrap" ref={demoWrapRef}>
              <button
                type="button"
                className="btn glass top-demo-btn"
                aria-expanded={demoMenuOpen}
                aria-haspopup="menu"
                onClick={() => setDemoMenuOpen((v) => !v)}
              >
                <IconPlay size={13} />
                <span>{locale === "zh-CN" ? "离线示例" : "Demos"}</span>
                <IconChevronDown size={13} />
              </button>

              {demoMenuOpen && (
                <div
                  className="top-demo-menu"
                  role="menu"
                  aria-label={strings.check.demosTitle}
                >
                  {demos.map((d) => {
                    const vCls =
                      d.expectedVerdict === "match"
                        ? "ok"
                        : d.expectedVerdict === "suspicious"
                          ? "warn"
                          : "bad";
                    const label =
                      d.id === "match"
                        ? strings.check.demoPills.match
                        : d.id === "swap"
                          ? strings.check.demoPills.swap
                          : d.id === "downgrade"
                            ? strings.check.demoPills.downgrade
                            : strings.check.demoPills.drift;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        role="menuitem"
                        className="top-demo-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          onReplayDemo(d.id);
                        }}
                      >
                        <span className={`vdot ${vCls}`} />
                        <span>
                          <b>{label}</b>
                          <small>{d.description[locale]}</small>
                        </span>
                      </button>
                    );
                  })}
                  <div className="top-demo-foot">
                    {locale === "zh-CN"
                      ? "无需 API Key，不消耗额度，本地即时回放"
                      : "No API key needed, zero billing, replays locally"}
                  </div>
                </div>
              )}
            </div>
          )}

          <a
            className="ibtn is-desk"
            href={docsUrl(locale)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={locale === "zh-CN" ? "打开文档站（新标签页）" : "Open documentation (new tab)"}
            title={locale === "zh-CN" ? "文档" : "Docs"}
          >
            <IconBook size={17} />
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
            className="ibtn"
            onClick={onQuickToggleTheme}
            aria-label={locale === "zh-CN" ? "切换深色与浅色主题" : "Toggle dark / light theme"}
            title={locale === "zh-CN" ? "切换明暗主题" : "Toggle light / dark theme"}
          >
            <span className="theme-ico-moon">
              <IconMoon size={17} />
            </span>
            <span className="theme-ico-sun">
              <IconSun size={18} />
            </span>
          </button>

          <button
            type="button"
            className="ibtn"
            onClick={onOpenSettings}
            aria-label={strings.settingsTitle}
            title={strings.settingsTitle}
          >
            <IconSliders size={17} />
          </button>
        </div>
      </header>

      <nav
        className="mobile-tabs rimglass"
        aria-label={locale === "zh-CN" ? "移动端导航" : "Mobile navigation"}
      >
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onTabChange(t.id)}
            >
              {t.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
