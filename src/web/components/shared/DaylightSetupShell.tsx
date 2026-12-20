import React from "react";
import type { Locale } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import type { DemoScenarioSummary, DetectMode } from "../../types.js";
import { IconCompare, IconScanLine } from "./BrandIcons.js";

export const DEMO_SHORT_ZH: Record<string, string> = {
  match: "真实模型验证",
  swap: "跨厂商偷换",
  downgrade: "同家族降级",
  drift: "跨网关稳定性",
};

export const DEMO_SHORT_EN: Record<string, string> = {
  match: "Authentic Match",
  swap: "Cross-Vendor Swap",
  downgrade: "Same-Family Downgrade",
  drift: "Cross-Gateway Drift",
};

function shortModelId(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

export interface DetectModeSwitcherProps {
  mode: DetectMode;
  onChange: (next: DetectMode) => void;
  locale: Locale;
}

/**
 * Tactile 2-way segmented mode switcher living at the top of the Setup glass lens:
 * Single Endpoint (supports both 1-model check and 2–6 model batch scan) vs Dual Compare.
 */
export const DetectModeSwitcher: React.FC<DetectModeSwitcherProps> = ({
  mode,
  onChange,
  locale,
}) => {
  const isZh = locale === "zh-CN";
  const items: Array<{ id: DetectMode; label: string; icon: React.ReactNode }> = [
    {
      id: "single",
      label: isZh ? "单端检测" : "Single Endpoint",
      icon: <IconScanLine size={14} />,
    },
    {
      id: "compare",
      label: isZh ? "双端对比" : "Compare Endpoints",
      icon: <IconCompare size={14} />,
    },
  ];

  return (
    <div
      className="detect-mode-tabs"
      role="tablist"
      aria-label={isZh ? "检测模式" : "Detection mode"}
    >
      {items.map((it) => {
        const active = mode === it.id;
        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) onChange(it.id);
            }}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
};

export interface DaylightSetupShellProps {
  locale: Locale;
  libraryCount: number;
  demos: readonly DemoScenarioSummary[];
  onReplayDemo?: (scenarioId: string) => void;
  strings: WebStrings;
  children: React.ReactNode;
}

/**
 * Unified Daylight Split-Hero shell shared across Single Check, Dual Compare,
 * and Batch Scan. Locks the left brand headline, 3D glass prism, and quick
 * offline demo chips at identical coordinates so switching modes inside the
 * right-hand glass lens produces zero layout jump.
 */
export const DaylightSetupShell: React.FC<DaylightSetupShellProps> = ({
  locale,
  libraryCount,
  demos,
  onReplayDemo,
  strings,
  children,
}) => {
  const isZh = locale === "zh-CN";

  return (
    <section className="start-layout">
      <div className="identity">
        <div className="identity-copy">
          <h1>
            {isZh
              ? "接口背后，是你选的模型吗？"
              : "Is the model behind your API really what it claims?"}
          </h1>
          <p>
            {isZh
              ? `用一组轻量颜色偏好测试探测接口真实行为，与指纹库中 ${libraryCount || "220+"} 款已知模型基线比对分布，快速发现偷换与降级。`
              : `Probe your endpoint with a lightweight color-preference battery and compare its response distribution against ${libraryCount || "220+"} calibrated baselines to surface swaps and downgrades.`}
          </p>
        </div>

        <div className="hero-art" aria-hidden="true">
          <div className="shadow-light" />
          <img src="/prism.webp" alt="" decoding="async" />
        </div>

        {demos.length > 0 && onReplayDemo && (
          <div className="hero-quick-bar" role="group" aria-label={strings.check.demosTitle}>
            {demos.map((d) => {
              const vCls =
                d.expectedVerdict === "match"
                  ? "ok"
                  : d.expectedVerdict === "suspicious"
                    ? "warn"
                    : "bad";
              const shortTitle = isZh
                ? DEMO_SHORT_ZH[d.id] ?? d.title["zh-CN"]
                : DEMO_SHORT_EN[d.id] ?? d.title["en-US"];
              const pair = `${shortModelId(d.claimedModel)} → ${shortModelId(d.actualModel)}`;
              return (
                <button
                  key={d.id}
                  type="button"
                  className="btn glass hero-demo-chip"
                  title={`${shortTitle}（${pair}）：${d.description[locale]}`}
                  onClick={() => onReplayDemo(d.id)}
                >
                  <span className={`vdot ${vCls}`} />
                  <span>{shortTitle}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="lens">{children}</div>
    </section>
  );
};
