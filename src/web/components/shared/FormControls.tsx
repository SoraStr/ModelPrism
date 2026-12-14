import React from "react";
import { classifyUrlAddressSpace } from "../../../core/collector.js";
import {
  isForbiddenCustomHeaderName,
  isValidCustomHeaderName,
  MAX_CUSTOM_HEADERS,
  parsePastedHeaders,
  type CustomHeaderRow,
} from "../../../core/customHeaders.js";
import type { ApiProtocol, CompareMode, Locale, ProbePreset, TransportMode } from "../../../core/types.js";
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

/** Match a base URL against official provider presets; falls back to `"custom"` on any edit/mismatch. */
export function matchProviderPresetByUrl(rawUrl: string): ProviderKey {
  const norm = rawUrl.trim().replace(/\/+$/, "").toLowerCase();
  if (!norm) return "custom";
  for (const key of OFFICIAL_PROVIDER_KEYS) {
    if (PROVIDER_PRESETS[key].baseUrl.replace(/\/+$/, "").toLowerCase() === norm) {
      return key;
    }
  }
  return "custom";
}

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

interface CompareModeSwitchProps {
  value: CompareMode;
  onChange: (next: CompareMode) => void;
  strings: WebStrings;
  className?: string;
}

export const CompareModeSwitch: React.FC<CompareModeSwitchProps> = ({
  value,
  onChange,
  strings,
  className,
}) => (
  <div
    className={`seg${className ? ` ${className}` : ""}`}
    role="group"
    aria-label={strings.compare.compareModeLabel}
  >
    <button
      type="button"
      aria-pressed={value === "same_gateway"}
      title={strings.compare.compareModeSameGatewayHint}
      onClick={() => onChange("same_gateway")}
    >
      {strings.compare.compareModeSameGateway}
    </button>
    <button
      type="button"
      aria-pressed={value === "cross_provider"}
      title={strings.compare.compareModeCrossProviderHint}
      onClick={() => onChange("cross_provider")}
    >
      {strings.compare.compareModeCrossProvider}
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
  compareMode?: CompareMode;
}

export const PresetModeGrid: React.FC<PresetModeGridProps> = ({
  name,
  value,
  onChange,
  locale,
  strings,
  compareMode,
}) => {
  const isCrossProvider = compareMode === "cross_provider";
  const options: Array<{
    key: ProbePreset;
    title: string;
    n: number;
    sub: string;
    featured?: boolean;
  }> = [
    {
      key: "recommended",
      title: locale === "zh-CN" ? "混合实验" : "Mixed (beta)",
      n: 72,
      sub: locale === "zh-CN" ? "隐式 32 + 显式 40" : "32 Stealth + 40 Explicit",
    },
    {
      key: "quick",
      title: locale === "zh-CN" ? "快速" : "Quick",
      n: 30,
      sub: locale === "zh-CN" ? "显式 · 基础" : "Explicit · Fast",
    },
    {
      key: "standard",
      featured: !isCrossProvider,
      title: locale === "zh-CN" ? "标准" : "Standard",
      n: 60,
      sub: locale === "zh-CN" ? "显式 · 均衡" : "Explicit · Balanced",
    },
    {
      key: "deep",
      featured: isCrossProvider,
      title: locale === "zh-CN" ? "深度" : "Deep",
      n: 120,
      sub: isCrossProvider ? "20×6" : locale === "zh-CN" ? "显式 · 全面" : "Explicit · Full",
    },
    {
      key: "stealth",
      title: locale === "zh-CN" ? "伪装" : "Stealth",
      n: 32,
      sub: locale === "zh-CN" ? "隐式 · 防识别" : "Implicit · Stealth",
    },
  ];

  return (
    <div className="modes" role="radiogroup" aria-label={strings.check.modeLabel}>
      {options.map((m) => (
        <label key={m.key} className={m.featured ? "mode is-featured" : "mode"}>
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
      {value === "recommended" && (
        <small style={{ gridColumn: "1 / -1" }}>
          {locale === "zh-CN"
            ? "混合档尚未独立校准。库外盲测建议用标准档，跨供应商复核请用深度档。"
            : "Mixed probes lack separate calibration. Use Standard for blind checks and Deep across providers."}
        </small>
      )}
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

let nextHeaderRowSeq = 1;
function makeHeaderRowId(): string {
  nextHeaderRowSeq += 1;
  return `chdr-${Date.now().toString(36)}-${nextHeaderRowSeq}`;
}

interface CustomHeadersEditorProps {
  rows: readonly CustomHeaderRow[];
  onChange: (next: CustomHeaderRow[]) => void;
  strings: WebStrings;
  idPrefix?: string;
  label?: string;
  hideLabel?: boolean;
  disabled?: boolean;
}

export const CustomHeadersEditor: React.FC<CustomHeadersEditorProps> = ({
  rows,
  onChange,
  strings,
  idPrefix = "hdr",
  label,
  hideLabel = false,
  disabled = false,
}) => {
  const activeCount = rows.filter(
    (r) =>
      r.name.trim() !== "" &&
      r.value.trim() !== "" &&
      isValidCustomHeaderName(r.name) &&
      !isForbiddenCustomHeaderName(r.name)
  ).length;

  const forbiddenNames: string[] = [];
  const invalidNames: string[] = [];
  for (const r of rows) {
    const clean = r.name.trim();
    if (!clean) continue;
    if (!isValidCustomHeaderName(clean)) {
      if (!invalidNames.includes(clean)) invalidNames.push(clean);
    } else if (isForbiddenCustomHeaderName(clean)) {
      if (!forbiddenNames.includes(clean)) forbiddenNames.push(clean);
    }
  }

  const handleAddRow = () => {
    if (rows.length >= MAX_CUSTOM_HEADERS) return;
    onChange([...rows, { id: makeHeaderRowId(), name: "", value: "" }]);
  };

  const handleUpdate = (id: string, field: "name" | "value", val: string) => {
    onChange(rows.map((r) => (r.id === id ? { ...r, [field]: val } : r)));
  };

  const handleRemove = (id: string) => {
    onChange(rows.filter((r) => r.id !== id));
  };

  const handlePasteIntoName = (
    rowId: string,
    ev: React.ClipboardEvent<HTMLInputElement>
  ) => {
    const text = ev.clipboardData?.getData("text/plain") ?? "";
    const parsed = parsePastedHeaders(text);
    if (!parsed || parsed.length === 0) return;
    ev.preventDefault();
    const nextRows: CustomHeaderRow[] = [];
    for (const r of rows) {
      if (r.id === rowId) {
        for (const p of parsed) {
          if (nextRows.length >= MAX_CUSTOM_HEADERS) break;
          nextRows.push({ id: makeHeaderRowId(), name: p.name, value: p.value });
        }
      } else if (nextRows.length < MAX_CUSTOM_HEADERS) {
        nextRows.push(r);
      }
    }
    onChange(nextRows);
  };

  return (
    <div className="hdr-editor">
      {!hideLabel && (
        <div className="fl">
          <span>
            {label ?? strings.check.customHeadersLabel}
            {activeCount > 0 && <span className="hdr-count">{activeCount}</span>}
          </span>
          {rows.length > 0 && (
            <button
              type="button"
              className="fl-link"
              disabled={disabled}
              onClick={() => onChange([])}
            >
              {strings.check.customHeadersClearBtn}
            </button>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="hdr-list">
          {rows.map((row, idx) => {
            const clean = row.name.trim();
            const isBad =
              clean !== "" &&
              (!isValidCustomHeaderName(clean) || isForbiddenCustomHeaderName(clean));
            return (
              <div key={row.id} className="hdr-row">
                <input
                  id={`${idPrefix}-k-${idx}`}
                  type="text"
                  className={`in mono${isBad ? " is-bad" : ""}`}
                  value={row.name}
                  disabled={disabled}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={strings.check.customHeadersNamePlaceholder}
                  aria-label={`${strings.check.customHeadersNamePlaceholder} ${idx + 1}`}
                  aria-invalid={isBad || undefined}
                  onPaste={(ev) => handlePasteIntoName(row.id, ev)}
                  onChange={(e) => handleUpdate(row.id, "name", e.target.value)}
                />
                <input
                  id={`${idPrefix}-v-${idx}`}
                  type="text"
                  className="in mono"
                  value={row.value}
                  disabled={disabled}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={strings.check.customHeadersValuePlaceholder}
                  aria-label={`${strings.check.customHeadersValuePlaceholder} ${idx + 1}`}
                  onChange={(e) => handleUpdate(row.id, "value", e.target.value)}
                />
                <button
                  type="button"
                  className="ibtn"
                  disabled={disabled}
                  aria-label={strings.check.customHeadersRemoveAria}
                  title={strings.check.customHeadersRemoveAria}
                  onClick={() => handleRemove(row.id)}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {invalidNames.length > 0 && (
        <p className="field-err" role="alert">
          {strings.check.customHeadersInvalidWarn(invalidNames.join(", "))}
        </p>
      )}
      {forbiddenNames.length > 0 && (
        <p className="field-warn" role="note">
          {strings.check.customHeadersForbiddenWarn(forbiddenNames.join(", "))}
        </p>
      )}

      <div className="hdr-foot">
        <button
          type="button"
          className="btn sm hdr-add"
          disabled={disabled || rows.length >= MAX_CUSTOM_HEADERS}
          onClick={handleAddRow}
        >
          {strings.check.customHeadersAddBtn}
        </button>
        {hideLabel && rows.length > 0 && (
          <button
            type="button"
            className="fl-link"
            disabled={disabled}
            onClick={() => onChange([])}
          >
            {strings.check.customHeadersClearBtn}
          </button>
        )}
      </div>
      <p className="hdr-hint">{strings.check.customHeadersHint}</p>
    </div>
  );
};

interface EndpointHttpHintProps {
  baseUrl: string;
  transport: TransportMode;
  onSwitchTransport: (next: TransportMode) => void;
  strings: WebStrings;
}

export const EndpointHttpHint: React.FC<EndpointHttpHintProps> = ({
  baseUrl,
  transport,
  onSwitchTransport,
  strings,
}) => {
  const trimmed = baseUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!parsed.hostname) return null;

  const addrSpace = classifyUrlAddressSpace(parsed);
  if (addrSpace !== "public" && transport === "relay") {
    return (
      <p className="field-warn" role="note">
        <span>
          {strings.check.httpLocalNeedsDirect}
          <button
            type="button"
            className="fl-link"
            onClick={() => onSwitchTransport("direct")}
          >
            {strings.check.httpSwitchToDirect}
          </button>
        </span>
      </p>
    );
  }

  const isHttpsPage =
    typeof window === "undefined" || window.location?.protocol === "https:";
  if (
    parsed.protocol === "http:" &&
    addrSpace === "public" &&
    transport === "direct" &&
    isHttpsPage
  ) {
    return (
      <p className="field-warn" role="note">
        <span>
          {strings.check.httpPublicNeedsRelay}
          <button
            type="button"
            className="fl-link"
            onClick={() => onSwitchTransport("relay")}
          >
            {strings.check.httpSwitchToRelay}
          </button>
        </span>
      </p>
    );
  }

  if (parsed.protocol === "http:" && addrSpace === "public") {
    return <p className="hdr-hint">{strings.check.httpPlaintextNote}</p>;
  }

  return null;
};
