import React from "react";
import type { ApiProtocol, Locale, ProbePreset, TransportMode } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";

export type ProviderKey = "openai" | "anthropic" | "openrouter" | "deepseek" | "custom";

export interface ProviderPresetDef {
  baseUrl: string;
  protocol: ApiProtocol;
  defaultModel: string;
}

export const PROVIDER_PRESETS: Record<ProviderKey, ProviderPresetDef> = {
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
    defaultModel: "claude-sonnet-5",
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

export const OFFICIAL_PROVIDER_KEYS: readonly Exclude<ProviderKey, "custom">[] = [
  "openai",
  "anthropic",
  "openrouter",
  "deepseek",
];

export const ALL_PROVIDER_KEYS: readonly ProviderKey[] = [
  "openai",
  "anthropic",
  "openrouter",
  "deepseek",
  "custom",
];

/** Unified 1.5px stroke close icon (replaces misaligned Unicode "×"). */
export const CloseIcon: React.FC = () => (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

/** Unified 1.5px stroke password-visibility icon. */
export const EyeIcon: React.FC<{ hidden?: boolean }> = ({ hidden = false }) => (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="1.9" />
    {hidden && <path d="M2.5 13.5l11-11" />}
  </svg>
);

interface TransportSwitchProps {
  value: TransportMode;
  onChange: (next: TransportMode) => void;
  strings: WebStrings;
  className?: string;
}

export const TransportSwitch: React.FC<TransportSwitchProps> = ({
  value,
  onChange,
  strings,
  className,
}) => (
  <div
    className={`seg${className ? ` ${className}` : ""}`}
    role="group"
    aria-label={strings.check.transportLabel}
  >
    <button
      type="button"
      aria-pressed={value === "relay"}
      title={strings.check.transportRelayHint}
      onClick={() => onChange("relay")}
    >
      {strings.check.transportRelay}
    </button>
    <button
      type="button"
      aria-pressed={value === "direct"}
      title={strings.check.transportDirectHint}
      onClick={() => onChange("direct")}
    >
      {strings.check.transportDirect}
    </button>
  </div>
);

interface ApiKeyInputProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  showKey: boolean;
  onToggleShowKey: () => void;
  strings: WebStrings;
}

export const ApiKeyInput: React.FC<ApiKeyInputProps> = ({
  id,
  value,
  onChange,
  showKey,
  onToggleShowKey,
  strings,
}) => (
  <div className="in-wrap">
    <input
      id={id}
      type={showKey ? "text" : "password"}
      className="in mono"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={strings.check.apiKeyPlaceholder}
      autoComplete="off"
    />
    <button
      type="button"
      className="ibtn"
      aria-label={showKey ? strings.check.hideKey : strings.check.showKey}
      aria-pressed={showKey}
      onClick={onToggleShowKey}
    >
      <EyeIcon hidden={showKey} />
    </button>
  </div>
);

interface ProviderPresetChipsProps {
  selected?: ProviderKey | null;
  keys?: readonly ProviderKey[];
  ariaLabel: string;
  onSelect: (key: ProviderKey) => void;
  strings: WebStrings;
}

export const ProviderPresetChips: React.FC<ProviderPresetChipsProps> = ({
  selected,
  keys = ALL_PROVIDER_KEYS,
  ariaLabel,
  onSelect,
  strings,
}) => (
  <div className="chips" role="group" aria-label={ariaLabel}>
    {keys.map((k) => (
      <button
        key={k}
        type="button"
        aria-pressed={selected != null ? selected === k : undefined}
        onClick={() => onSelect(k)}
      >
        {strings.check.providers[k]}
      </button>
    ))}
  </div>
);

interface PresetModeGridProps {
  name: string;
  value: ProbePreset;
  onChange: (next: ProbePreset) => void;
  locale: Locale;
  strings: WebStrings;
}

export const PresetModeGrid: React.FC<PresetModeGridProps> = ({
  name,
  value,
  onChange,
  locale,
  strings,
}) => {
  const options = [
    {
      key: "quick" as const,
      title: locale === "zh-CN" ? "快速" : "Quick",
      n: 30,
      sub: locale === "zh-CN" ? "基础" : "Fast",
    },
    {
      key: "standard" as const,
      title: locale === "zh-CN" ? "标准" : "Standard",
      n: 60,
      sub: locale === "zh-CN" ? "均衡" : "Balanced",
    },
    {
      key: "deep" as const,
      title: locale === "zh-CN" ? "深度" : "Deep",
      n: 120,
      sub: locale === "zh-CN" ? "全面" : "Full",
    },
    {
      key: "stealth" as const,
      title: locale === "zh-CN" ? "伪装" : "Stealth",
      n: 32,
      sub: locale === "zh-CN" ? "防识别" : "Implicit",
    },
  ];

  return (
    <div className="modes" role="radiogroup" aria-label={strings.check.modeLabel}>
      {options.map((m) => (
        <label key={m.key} className="mode">
          <input
            type="radio"
            name={name}
            value={m.key}
            checked={value === m.key}
            onChange={() => onChange(m.key)}
          />
          <b>{m.title}</b>
          <span className="n">{m.n}</span>
          <small>{m.sub}</small>
        </label>
      ))}
    </div>
  );
};

interface RunActionButtonProps {
  running: boolean;
  disabled?: boolean;
  formId?: string;
  startLabel: string;
  stopLabel: string;
  badgeContent?: React.ReactNode;
  showPrismIcon?: boolean;
  onStop: () => void;
}

/**
 * Shared Start / Stop submit control.
 * Distinct keys on purpose: without them React reuses one DOM node and patches
 * its type from "button" to "submit" the moment the run ends.
 */
export const RunActionButton: React.FC<RunActionButtonProps> = ({
  running,
  disabled = false,
  formId,
  startLabel,
  stopLabel,
  badgeContent,
  showPrismIcon = true,
  onStop,
}) => {
  if (running) {
    return (
      <button
        key="stop"
        type="button"
        className="btn-run is-stop"
        onClick={onStop}
      >
        <span>{stopLabel}</span>
        <span>ESC</span>
      </button>
    );
  }
  return (
    <button
      key="run"
      type="submit"
      form={formId}
      className="btn-run"
      disabled={disabled}
    >
      <span>
        {showPrismIcon && (
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10 3.2 17 16H3z" />
          </svg>
        )}
        {startLabel}
      </span>
      {badgeContent != null && <span>{badgeContent}</span>}
    </button>
  );
};

export const ColophonFooter: React.FC<{ strings: WebStrings }> = ({ strings }) => (
  <footer className="colophon">
    <span className="colophon-brand">
      <span className="mp-logo" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <use href="#mp-mark" />
        </svg>
      </span>
    </span>
    <span>{strings.common.colophon}</span>
    <span className="mono">rgb100_v1</span>
  </footer>
);
