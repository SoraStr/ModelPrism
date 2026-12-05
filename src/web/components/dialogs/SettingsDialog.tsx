import React, { useEffect, useState } from "react";
import type { Locale, TransportMode } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import type {
  ColorbarPreference,
  DensityPreference,
  LabelsPreference,
  ThemePreference,
} from "../../types.js";
import { DOCS_HOST, docsUrl } from "../../links.js";
import { TransportSwitch } from "../shared/FormControls.js";
import { NativeModal } from "./NativeModal.js";

export interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  theme: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
  locale: Locale;
  onLocaleChange: (next: Locale) => void;
  concurrency: number;
  onConcurrencyChange: (next: number) => void;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  labelsPref: LabelsPreference;
  onLabelsPrefChange: (next: LabelsPreference) => void;
  densityPref: DensityPreference;
  onDensityPrefChange: (next: DensityPreference) => void;
  colorbarPref: ColorbarPreference;
  onColorbarPrefChange: (next: ColorbarPreference) => void;
  customBaselineCount: number;
  onClearCustomBaselines: () => void;
  onOpenWhatsNew?: () => void;
  strings: WebStrings;
}

const MODELPRISM_REPO_TEXT = "SoraStr/ModelPrism";
const MODELPRISM_REPO_URL = "https://github.com/SoraStr/ModelPrism";
const HUEPRINT_DOI_TEXT = "10.5281/zenodo.24340930";
const HUEPRINT_DOI_URL = "https://doi.org/10.5281/zenodo.24340930";

function renderWithExternalLink(text: string, target: string, href: string): React.ReactNode {
  const idx = text.indexOf(target);
  if (idx < 0) return text;
  const before = text.slice(0, idx);
  const after = text.slice(idx + target.length);
  return (
    <>
      {before}
      <a href={href} target="_blank" rel="noopener noreferrer">
        {target}
      </a>
      {after}
    </>
  );
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  onClose,
  theme,
  onThemeChange,
  locale,
  onLocaleChange,
  concurrency,
  onConcurrencyChange,
  transport,
  onTransportChange,
  labelsPref,
  onLabelsPrefChange,
  densityPref,
  onDensityPrefChange,
  colorbarPref,
  onColorbarPrefChange,
  customBaselineCount,
  onClearCustomBaselines,
  onOpenWhatsNew,
  strings,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [showCoffeeQr, setShowCoffeeQr] = useState(false);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false
  );

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      setShowCoffeeQr(false);
    }
  }, [open]);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (ev: MediaQueryListEvent) => setSystemDark(ev.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const systemSchemeSuffix =
    locale === "zh-CN"
      ? systemDark
        ? "（深色）"
        : "（浅色）"
      : systemDark
        ? " (Dark)"
        : " (Light)";

  return (
    <NativeModal
      open={open}
      onClose={onClose}
      title={strings.settingsTitle}
      narrow
      closeLabel={strings.common.close}
    >
      <div className="dlg-sec">
        <div className="dlg-row is-stack">
          <div className="lbl">{strings.settings.appearanceLabel}</div>
          <div className="seg is-theme" role="group" aria-label={strings.settings.appearanceLabel}>
            {(["system", "light", "dark"] as ThemePreference[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`theme-opt is-${opt}`}
                aria-pressed={theme === opt}
                onClick={() => onThemeChange(opt)}
              >
                <span className="thumb" aria-hidden="true">
                  <i className="t-bar" />
                  <i className="t-dot" />
                  <i className="t-line" />
                </span>
                <span className="t-label">
                  {opt === "system"
                    ? `${strings.settings.appearanceSystem}${systemSchemeSuffix}`
                    : opt === "light"
                      ? strings.settings.appearanceLight
                      : strings.settings.appearanceDark}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="dlg-row">
          <div className="lbl">{strings.settings.languageLabel}</div>
          <div className="seg" role="group" aria-label={strings.settings.languageLabel}>
            <button
              type="button"
              aria-pressed={locale === "zh-CN"}
              onClick={() => onLocaleChange("zh-CN")}
            >
              简体中文
            </button>
            <button
              type="button"
              aria-pressed={locale === "en-US"}
              onClick={() => onLocaleChange("en-US")}
            >
              English
            </button>
          </div>
        </div>

        <div className="dlg-row">
          <div className="lbl">
            {strings.settings.labelsLabel}
            <small>{strings.settings.labelsHint}</small>
          </div>
          <div className="seg" role="group" aria-label={strings.settings.labelsLabel}>
            <button
              type="button"
              aria-pressed={labelsPref === "hover"}
              onClick={() => onLabelsPrefChange("hover")}
            >
              {strings.settings.labelsHover}
            </button>
            <button
              type="button"
              aria-pressed={labelsPref === "always"}
              onClick={() => onLabelsPrefChange("always")}
            >
              {strings.settings.labelsAlways}
            </button>
          </div>
        </div>

        <div className="dlg-row">
          <div className="lbl">{strings.settings.densityLabel}</div>
          <div className="seg" role="group" aria-label={strings.settings.densityLabel}>
            <button
              type="button"
              aria-pressed={densityPref === "comfy"}
              onClick={() => onDensityPrefChange("comfy")}
            >
              {strings.settings.densityComfy}
            </button>
            <button
              type="button"
              aria-pressed={densityPref === "compact"}
              onClick={() => onDensityPrefChange("compact")}
            >
              {strings.settings.densityCompact}
            </button>
          </div>
        </div>

        <div className="dlg-row">
          <div className="lbl">
            {strings.settings.colorbarLabel}
            <small>{strings.settings.colorbarHint}</small>
          </div>
          <div className="seg" role="group" aria-label={strings.settings.colorbarLabel}>
            <button
              type="button"
              aria-pressed={colorbarPref === "on"}
              onClick={() => onColorbarPrefChange("on")}
            >
              {strings.settings.colorbarOn}
            </button>
            <button
              type="button"
              aria-pressed={colorbarPref === "off"}
              onClick={() => onColorbarPrefChange("off")}
            >
              {strings.settings.colorbarOff}
            </button>
          </div>
        </div>

        <div className="dlg-row">
          <div className="lbl">
            {strings.check.transportLabel}
            <small>
              {transport === "relay"
                ? strings.check.transportRelayHint
                : strings.check.transportDirectHint}
            </small>
          </div>
          <TransportSwitch value={transport} onChange={onTransportChange} strings={strings} />
        </div>

        <div className="dlg-row">
          <div className="lbl">
            {strings.settings.concurrencyLabel}
            <small>{strings.settings.concurrencyHint}</small>
          </div>
          <input
            type="number"
            min={1}
            max={12}
            inputMode="numeric"
            value={concurrency}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                onConcurrencyChange(Math.max(1, Math.min(12, Math.round(v))));
              }
            }}
            className="in mono"
          />
        </div>
      </div>

      {/* Privacy & Local Custom References */}
      <div className="dlg-sec">
        <div className="dlg-h">{strings.settings.privacyTitle}</div>
        <p className="dlg-note">{strings.settings.privacyDesc}</p>

        <div className="dlg-inline-row">
          <span className="mono">
            {strings.settings.customBaselinesLabel(customBaselineCount)}
          </span>
          {customBaselineCount > 0 &&
            (confirmClear ? (
              <div className="dlg-confirm">
                <button
                  type="button"
                  className="btn danger sm"
                  onClick={() => {
                    setConfirmClear(false);
                    onClearCustomBaselines();
                  }}
                >
                  {strings.settings.clearBaselinesConfirm}
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setConfirmClear(false)}
                >
                  {strings.library.inspectorDeleteCancel}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn danger sm"
                onClick={() => setConfirmClear(true)}
              >
                {strings.settings.clearBaselinesBtn}
              </button>
            ))}
        </div>

        <p className="dlg-note is-sub">{strings.settings.cliHint}</p>
        <code className="mono dlg-code">npx --allow-git=all github:SoraStr/HuePrintTool</code>
      </div>

      <div className="dlg-sec">
        <div className="dlg-about">
          <div className="dlg-about-mp">
            <div className="dlg-about-brand">
              <span className="mp-logo" aria-hidden="true">
                <svg viewBox="0 0 32 32">
                  <use href="#mp-mark" />
                </svg>
              </span>
              <b>{strings.settings.aboutProductName}</b>
            </div>
            <span>{strings.brandSubtitle}</span>
            <span>
              {renderWithExternalLink(
                strings.settings.aboutOriginRepo,
                MODELPRISM_REPO_TEXT,
                MODELPRISM_REPO_URL
              )}
            </span>
            <span>
              {renderWithExternalLink(strings.settings.aboutDocs, DOCS_HOST, docsUrl(locale))}
            </span>
            <div className="dlg-about-coffee">
              <button
                type="button"
                className="dlg-coffee-btn"
                aria-expanded={showCoffeeQr}
                onClick={() => setShowCoffeeQr((v) => !v)}
              >
                {strings.settings.aboutCoffeeLabel}
              </button>
              {showCoffeeQr && (
                <div className="dlg-coffee-qr">
                  <img
                    src="/sponsor-qr.jpg"
                    alt={strings.settings.aboutCoffeeAlt}
                    width={240}
                    height={240}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              )}
            </div>
          </div>
          <div className="dlg-about-hp">
            <div className="dlg-h">{strings.settings.aboutTitle}</div>
            <div>{strings.settings.aboutAuthor}</div>
            <div>
              {renderWithExternalLink(
                strings.settings.aboutDoi,
                HUEPRINT_DOI_TEXT,
                HUEPRINT_DOI_URL
              )}
            </div>
            <div>{strings.settings.aboutLicense}</div>
            <div className="dlg-about-ver-row">
              <span className="mono">{strings.settings.aboutVersion}</span>
              {onOpenWhatsNew && (
                <button
                  type="button"
                  className="fl-link"
                  onClick={onOpenWhatsNew}
                >
                  {strings.whatsNew.releaseNotesBtn}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </NativeModal>
  );
};
