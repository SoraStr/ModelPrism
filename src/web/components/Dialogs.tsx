import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import type {
  ApiProtocol,
  Locale,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  ReferenceModel,
  TransportMode,
} from "../../core/types.js";
import { runEnrollStream } from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import { APP_VERSION, RELEASE_NOTES, type ReleaseChangeKind } from "../releaseNotes.js";
import { Select } from "./Select.js";
import type {
  ColorbarPreference,
  DensityPreference,
  LabelsPreference,
  PointCloudMap,
  ThemePreference,
} from "../types.js";
import { rgb255ToHex, safeCssHex } from "../utils/color.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { RgbCubeCanvas } from "./RgbCubeCanvas.js";

interface NativeModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  narrow?: boolean;
  className?: string;
  dismissible?: boolean;
  closeLabel: string;
  closeTitle?: string;
  children: React.ReactNode;
}

export const NativeModal: React.FC<NativeModalProps> = ({
  open,
  onClose,
  title,
  narrow = false,
  className,
  dismissible = true,
  closeLabel,
  closeTitle,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    dialog.setAttribute("closedby", dismissible ? "any" : "closerequest");
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [open, dismissible]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    onClose();
  };

  // Fallback for browsers without native `closedby="any"` support (per modern-web-guidance `dialog`)
  const isOutside = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className={`app-dialog ${narrow ? "is-narrow" : ""} ${className ?? ""}`.trim()}
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(e) => {
        if (!dismissible || "closedBy" in HTMLDialogElement.prototype) return;
        pressedOutsideRef.current = isOutside(e);
      }}
      onPointerUp={(e) => {
        if (!dismissible || "closedBy" in HTMLDialogElement.prototype) return;
        if (pressedOutsideRef.current && isOutside(e)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          {title}
        </h1>
        <button
          type="button"
          className="ibtn"
          aria-label={closeLabel}
          title={closeTitle}
          onClick={() => {
            dialogRef.current?.close();
          }}
        >
          ×
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
};

interface SettingsDialogProps {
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
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false
  );

  useEffect(() => {
    if (!open) setConfirmClear(false);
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

      {/* Public Edition Privacy & Local Custom Baselines */}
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
            <span>{strings.settings.aboutOriginRepo}</span>
            <span>{strings.settings.aboutCredit}</span>
          </div>
          <div className="dlg-about-hp">
            <div className="dlg-h">{strings.settings.aboutTitle}</div>
            <div>{strings.settings.aboutAuthor}</div>
            <div>{strings.settings.aboutDoi}</div>
            <div>{strings.settings.aboutLicense}</div>
            <div className="dlg-about-ver-row">
              <span className="mono">{strings.settings.aboutVersion}</span>
              {onOpenWhatsNew && (
                <button
                  type="button"
                  className="fl-link"
                  onClick={onOpenWhatsNew}
                >
                  {locale === "zh-CN" ? "查看更新日志" : "Release notes"}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="dlg-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            {strings.settings.closeBtn}
          </button>
        </div>
      </div>
    </NativeModal>
  );
};

interface LibraryInspectorDialogProps {
  model: ReferenceModel | null;
  loading: boolean;
  onClose: () => void;
  onDeleteCustom: (id: string) => void;
  onVerifyModel?: (id: string) => void;
  prompts: PromptsBatteryData | null;
  locale: Locale;
  theme: ThemePreference;
  strings: WebStrings;
}

export const LibraryInspectorDialog: React.FC<LibraryInspectorDialogProps> = ({
  model,
  loading,
  onClose,
  onDeleteCustom,
  onVerifyModel,
  prompts,
  locale,
  theme,
  strings,
}) => {
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [cellMode, setCellMode] = useState<"standard" | "stealth">("standard");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const hasStandard = Boolean(model && Object.keys(model.cells).length > 0);
  const hasStealth = Boolean(
    model && model.implicitCells && Object.keys(model.implicitCells).length > 0
  );

  useEffect(() => {
    setSelectedCell(null);
    setConfirmDelete(false);
    if (model) {
      setCellMode(Object.keys(model.cells).length > 0 ? "standard" : "stealth");
    }
  }, [model?.id]);

  const displayCells = useMemo(() => {
    if (!model) return {};
    if (cellMode === "stealth" && model.implicitCells && Object.keys(model.implicitCells).length > 0) {
      return model.implicitCells;
    }
    return Object.keys(model.cells).length > 0
      ? model.cells
      : model.implicitCells ?? {};
  }, [model, cellMode]);

  const pointsByCell = useMemo<PointCloudMap>(() => {
    if (!model) return {};
    const out: PointCloudMap = {};
    const scale = 100 / 255;
    for (const [ck, cell] of Object.entries(displayCells)) {
      out[ck] = cell.rgb.map((rgb) => [
        rgb[0] * scale,
        rgb[1] * scale,
        rgb[2] * scale,
      ]);
    }
    return out;
  }, [model, displayCells]);

  return (
    <NativeModal
      open={Boolean(model) || loading}
      onClose={onClose}
      title={model ? model.id : strings.library.inspectorTitle}
      className="is-inspector"
      closeLabel={strings.common.close}
    >
      {loading && !model ? (
        <p className="idle-note insp-note">{strings.common.loading}</p>
      ) : model ? (
        <div>
          <div className="insp-head">
            <div className="insp-id">
              <div className="insp-sw">
                <span className="sig" aria-hidden="true">
                  {model.signatureSwatches.map((hx, idx) => (
                    <i
                      key={`${hx}-${idx}`}
                      style={{ backgroundColor: safeCssHex(hx) }}
                      data-hex={hx}
                      data-tip={model.id}
                    />
                  ))}
                </span>
                <span className="insp-cap">{strings.library.inspectorSwatches}</span>
              </div>

              <p className="insp-meta">
                <span>{model.vendor}</span>
                <span>{model.family}</span>
                <span>
                  {Object.keys(displayCells).length} {strings.library.cellsUnit}
                </span>
                {hasStealth && (
                  <span className="badge">
                    <span className="imp">◇</span>
                    {strings.library.inspectorStealthTab}
                  </span>
                )}
                {model.isCustom && (
                  <span className="badge">
                    <span className="imp">◆</span>
                    {strings.library.customBadge}
                  </span>
                )}
              </p>
            </div>

            <div className="insp-actions">
              {hasStandard && hasStealth && (
                <div className="seg" role="group" aria-label={strings.library.inspectorProbes}>
                  <button
                    type="button"
                    aria-pressed={cellMode === "standard"}
                    onClick={() => {
                      setCellMode("standard");
                      setSelectedCell(null);
                    }}
                  >
                    {strings.library.inspectorStandardTab} ({Object.keys(model.cells).length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={cellMode === "stealth"}
                    onClick={() => {
                      setCellMode("stealth");
                      setSelectedCell(null);
                    }}
                  >
                    {strings.library.inspectorStealthTab} ({Object.keys(model.implicitCells ?? {}).length})
                  </button>
                </div>
              )}

              {onVerifyModel && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    const targetId = model.id;
                    onClose();
                    onVerifyModel(targetId);
                  }}
                >
                  {strings.library.inspectorVerifyBtn}
                </button>
              )}

              {model.isCustom &&
                (confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => {
                        setConfirmDelete(false);
                        onDeleteCustom(model.id);
                      }}
                    >
                      {strings.library.inspectorDeleteConfirm}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setConfirmDelete(false)}
                    >
                      {strings.library.inspectorDeleteCancel}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    {strings.library.inspectorDelete}
                  </button>
                ))}
            </div>
          </div>

          {Object.keys(displayCells).length === 0 ? (
            <p className="idle-note insp-note">{strings.results.noSamples}</p>
          ) : (
            <>
              <RgbCubeCanvas
                referencePointsByCell={pointsByCell}
                refLabel={model.id}
                selectedCell={selectedCell}
                onSelectCell={setSelectedCell}
                prompts={prompts}
                locale={locale}
                theme={theme}
                strings={strings}
                compact
              />

              <ColorDnaStrip
                variant="single"
                phase="done"
                title={strings.library.inspectorProbes}
                subtitle=""
                refLabel={model.id}
                referencePointsByCell={pointsByCell}
                selectedCell={selectedCell}
                onSelectCell={setSelectedCell}
                prompts={prompts}
                locale={locale}
                strings={strings}
              />
            </>
          )}
        </div>
      ) : null}
    </NativeModal>
  );
};

interface EnrollBaselineDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: (model: ReferenceModel) => void;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  locale: Locale;
  concurrency: number;
  strings: WebStrings;
  onAnnounce: (msg: string) => void;
}

export const EnrollBaselineDialog: React.FC<EnrollBaselineDialogProps> = ({
  open,
  onClose,
  onSaved,
  transport,
  onTransportChange,
  locale,
  concurrency,
  strings,
  onAnnounce,
}) => {
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("");
  const [protocol, setProtocol] = useState<ApiProtocol>("auto");
  const [accountId, setAccountId] = useState("");
  const [preset, setPreset] = useState<ProbePreset>("standard");
  const [id, setId] = useState("");
  const [idTouched, setIdTouched] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [vendor, setVendor] = useState("custom");
  const [family, setFamily] = useState("custom");

  const [urlInvalid, setUrlInvalid] = useState(false);
  const [modelInvalid, setModelInvalid] = useState(false);
  const [idInvalid, setIdInvalid] = useState(false);

  const [running, setRunning] = useState(false);
  const [samples, setSamples] = useState<ProbeSample[]>([]);
  const [total, setTotal] = useState(60);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);

  // acquisition strip: the cells right after the recovered ones are in flight
  const inflight = running
    ? Math.min(concurrency, Math.max(0, Math.min(120, total) - samples.length))
    : 0;

  const handleClose = () => {
    if (running) {
      abortRef.current?.abort();
      setRunning(false);
    }
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    setError(null);
    setSamples([]);
    setTotal(
      preset === "quick" ? 30 : preset === "standard" ? 60 : preset === "deep" ? 120 : 32
    );
    setRunning(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    try {
      await runEnrollStream(
        {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
          model: model.trim(),
          protocol,
          accountId: accountId.trim() || undefined,
          preset,
          id: id.trim(),
          displayName: displayName.trim() || id.trim(),
          vendor: vendor.trim() || "custom",
          family: family.trim() || "custom",
          locale,
          concurrency,
          transport,
        },
        {
          onStart: (d) => {
            if (typeof d.total === "number" && d.total > 0) setTotal(d.total);
          },
          onSample: (d) => setSamples((prev) => [...prev, d.sample]),
          onResult: (res) => {
            onAnnounce(strings.results.savedBaselineDone);
            onSaved(res.savedModel);
            setRunning(false);
            onClose();
          },
          onError: (msg) => setError(msg),
        },
        controller.signal
      );
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message);
      }
    } finally {
      // A superseded run must not clear the flag of the run that replaced it.
      if (runSeqRef.current === seq) setRunning(false);
    }
  };

  return (
    <NativeModal
      open={open}
      onClose={handleClose}
      title={strings.library.enrollTitle}
      narrow
      dismissible={!running}
      closeLabel={strings.common.close}
      closeTitle={running ? strings.check.stopBtn : undefined}
    >
      <p className="dlg-note">{strings.library.enrollDesc}</p>

      <form onSubmit={handleSubmit} noValidate>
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

        <label className={`fl${urlInvalid ? " is-bad" : ""}`} htmlFor="enroll-url">
          <span>{strings.check.baseUrlLabel}</span>
        </label>
        <input
          id="enroll-url"
          type="url"
          required
          className="in mono"
          value={baseUrl}
          aria-invalid={urlInvalid || undefined}
          aria-describedby={urlInvalid ? "enroll-url-err" : undefined}
          onBlur={(e) => setUrlInvalid(!e.currentTarget.validity.valid)}
          onInvalid={(e) => setUrlInvalid(!e.currentTarget.validity.valid)}
          onInput={(e) => {
            setBaseUrl(e.currentTarget.value);
            if (e.currentTarget.validity.valid) setUrlInvalid(false);
          }}
          placeholder={strings.check.baseUrlPlaceholder}
        />
        {urlInvalid && (
          <p className="fl-err" id="enroll-url-err">
            {strings.check.validationUrl}
          </p>
        )}

        <label className="fl" htmlFor="enroll-key">
          <span>{strings.check.apiKeyLabel}</span>
          <span className="hint">{strings.check.apiKeyHint}</span>
        </label>
        <div className="in-wrap">
          <input
            id="enroll-key"
            type={showKey ? "text" : "password"}
            className="in mono"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={strings.check.apiKeyPlaceholder}
            autoComplete="off"
          />
          <button
            type="button"
            className="ibtn"
            aria-label={showKey ? strings.check.hideKey : strings.check.showKey}
            aria-pressed={showKey}
            onClick={() => setShowKey((v) => !v)}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" />
              <circle cx="8" cy="8" r="2" />
            </svg>
          </button>
        </div>

        <label className={`fl${modelInvalid ? " is-bad" : ""}`} htmlFor="enroll-model">
          <span>{strings.check.modelLabel}</span>
        </label>
        <input
          id="enroll-model"
          type="text"
          required
          className="in mono"
          value={model}
          aria-invalid={modelInvalid || undefined}
          aria-describedby={modelInvalid ? "enroll-model-err" : undefined}
          onBlur={(e) => setModelInvalid(!e.currentTarget.validity.valid)}
          onInvalid={(e) => setModelInvalid(!e.currentTarget.validity.valid)}
          onInput={(e) => {
            const v = e.currentTarget.value;
            setModel(v);
            if (!idTouched) setId(v);
            if (e.currentTarget.validity.valid) setModelInvalid(false);
          }}
          placeholder={strings.check.modelPlaceholder}
        />
        {modelInvalid && (
          <p className="fl-err" id="enroll-model-err">
            {strings.check.validationModel}
          </p>
        )}

        <label className={`fl${idInvalid ? " is-bad" : ""}`} htmlFor="enroll-id">
          <span>{strings.library.enrollIdLabel}</span>
        </label>
        <input
          id="enroll-id"
          type="text"
          required
          className="in mono"
          value={id}
          aria-invalid={idInvalid || undefined}
          aria-describedby={idInvalid ? "enroll-id-err" : undefined}
          onBlur={(e) => setIdInvalid(!e.currentTarget.validity.valid)}
          onInvalid={(e) => setIdInvalid(!e.currentTarget.validity.valid)}
          onInput={(e) => {
            setIdTouched(true);
            setId(e.currentTarget.value);
            if (e.currentTarget.validity.valid) setIdInvalid(false);
          }}
          placeholder="my-team/private-model-v1"
        />
        {idInvalid && (
          <p className="fl-err" id="enroll-id-err">
            {strings.library.enrollIdInvalid}
          </p>
        )}

        <div className="enroll-grid">
          <div>
            <label className="fl" htmlFor="enroll-display">
              <span>{strings.library.enrollDisplayNameLabel}</span>
            </label>
            <input
              id="enroll-display"
              type="text"
              className="in"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Private Model v1"
            />
          </div>

          <div>
            <label className="fl" htmlFor="enroll-vendor">
              <span>{strings.library.enrollVendorLabel}</span>
            </label>
            <input
              id="enroll-vendor"
              type="text"
              className="in"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder="custom"
            />
          </div>

          <div>
            <label className="fl" htmlFor="enroll-family">
              <span>{strings.library.enrollFamilyLabel}</span>
            </label>
            <input
              id="enroll-family"
              type="text"
              className="in"
              value={family}
              onChange={(e) => setFamily(e.target.value)}
              placeholder="custom"
            />
          </div>
        </div>

        <div className="enroll-grid is-two">
          <div>
            <label className="fl" htmlFor="enroll-mode">
              <span>{strings.check.modeLabel}</span>
            </label>
            <Select
              id="enroll-mode"
              value={preset}
              ariaLabel={strings.check.modeLabel}
              onChange={(v) => setPreset(v as ProbePreset)}
              options={[
                { value: "quick", label: strings.check.modes.quick },
                { value: "standard", label: strings.check.modes.standard },
                { value: "deep", label: strings.check.modes.deep },
                { value: "stealth", label: strings.check.modes.stealth },
              ]}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />
          </div>

          <div>
            <label className="fl" htmlFor="enroll-protocol">
              <span>{strings.check.protocolLabel}</span>
            </label>
            <Select
              id="enroll-protocol"
              value={protocol}
              ariaLabel={strings.check.protocolLabel}
              onChange={(v) => setProtocol(v as ApiProtocol)}
              options={SELECTABLE_PROTOCOLS.map((p) => ({
                value: p,
                label: formatProtocolLabel(p, locale),
              }))}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />
          </div>
        </div>

        {(protocol === "cloudflare" || protocol === "cloudflare-gateway") && (
          <>
            <label className="fl" htmlFor="enroll-cf-account">
              <span>{strings.check.accountIdLabel}</span>
            </label>
            <input
              id="enroll-cf-account"
              type="text"
              className="in mono"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              placeholder={strings.check.accountIdPlaceholder}
              autoComplete="off"
            />
          </>
        )}

        {error && (
          <div className="notice-bar is-error enroll-error" role="alert">
            <span>
              {strings.common.errorPrefix}
              {error}
            </span>
          </div>
        )}

        {(running || samples.length > 0) && (
          <div className="enroll-prog">
            <div className="fl">
              <span>{strings.probing.progressLabel}</span>
              <span className="mono">
                {samples.length}/{total}
              </span>
            </div>
            <div className="ticks">
              {Array.from({ length: Math.min(120, total) }).map((_, idx) => {
                const s = samples[idx];
                if (!s) {
                  return idx < samples.length + inflight ? (
                    <i key={idx} className="acq-c fly" />
                  ) : (
                    <i key={idx} />
                  );
                }
                const hx =
                  s.parsed?.status === "valid" && s.parsed.rgb
                    ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
                    : null;
                return hx ? (
                  <i key={idx} className="on" style={{ backgroundColor: safeCssHex(hx) }} />
                ) : (
                  <i key={idx} className="bad" />
                );
              })}
            </div>
            <div className="acq-legend">
              <span>
                <i className="on" />
                {strings.probing.acqRecovered}
              </span>
              <span>
                <i className="bad" />
                {strings.probing.acqInvalid}
              </span>
              <span>
                <i className="fly" />
                {strings.probing.acqInFlight}
              </span>
              <span>
                <i />
                {strings.probing.acqPending}
              </span>
            </div>
          </div>
        )}

        <div className="enroll-actions">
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
              <span>{strings.check.stopBtn}</span>
              <span>ESC</span>
            </button>
          ) : (
            <button key="run" type="submit" className="btn-run">
              <span>{strings.library.enrollSubmitBtn}</span>
              <span>↵</span>
            </button>
          )}
        </div>
      </form>
    </NativeModal>
  );
};

interface WhatsNewDialogProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  strings: WebStrings;
}

const CHANGE_KIND_LABEL: Record<ReleaseChangeKind, Record<Locale, string>> = {
  new: { "zh-CN": "新增", "en-US": "NEW" },
  fix: { "zh-CN": "修复", "en-US": "FIX" },
  improve: { "zh-CN": "优化", "en-US": "IMPROVED" },
};

export const WhatsNewDialog: React.FC<WhatsNewDialogProps> = ({
  open,
  onClose,
  locale,
  strings,
}) => {
  const [latest, ...earlier] = RELEASE_NOTES;
  const title =
    locale === "zh-CN"
      ? `版本更新 · v${latest?.version ?? APP_VERSION}`
      : `What's New · v${latest?.version ?? APP_VERSION}`;

  return (
    <NativeModal
      open={open}
      onClose={onClose}
      title={title}
      className="is-whatsnew"
      closeLabel={strings.common.close}
      closeTitle={locale === "zh-CN" ? "关闭 (Esc)" : "Close (Esc)"}
    >
      {latest && (
        <div className="wn-latest">
          <div className="wn-meta">
            <span className="wn-ver mono">v{latest.version}</span>
            <span className="wn-date mono">{latest.date}</span>
          </div>
          <p className="wn-headline">{latest.headline[locale]}</p>

          <ul className="wn-list">
            {latest.items.map((item, idx) => (
              <li key={idx} className="wn-item">
                <span className={`wn-tag is-${item.kind}`}>
                  {CHANGE_KIND_LABEL[item.kind][locale]}
                </span>
                <div className="wn-copy">
                  <b>{item.title[locale]}</b>
                  <p>{item.detail[locale]}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {earlier.length > 0 && (
        <details className="wn-history">
          <summary>
            {locale === "zh-CN"
              ? `查看历史版本（${earlier.map((e) => `v${e.version}`).join(" / ")}）`
              : `Earlier releases (${earlier.map((e) => `v${e.version}`).join(" / ")})`}
          </summary>
          <div className="wn-history-body">
            {earlier.map((rel) => (
              <section key={rel.version} className="wn-past">
                <div className="wn-meta">
                  <span className="wn-ver mono">v{rel.version}</span>
                  <span className="wn-date mono">{rel.date}</span>
                </div>
                <p className="wn-past-head">{rel.headline[locale]}</p>
                <ul className="wn-list is-compact">
                  {rel.items.map((item, idx) => (
                    <li key={idx} className="wn-item">
                      <span className={`wn-tag is-${item.kind}`}>
                        {CHANGE_KIND_LABEL[item.kind][locale]}
                      </span>
                      <div className="wn-copy">
                        <b>{item.title[locale]}</b>
                        <p>{item.detail[locale]}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </details>
      )}

      <form method="dialog" className="dlg-actions">
        <button type="submit" className="btn primary" autoFocus>
          {locale === "zh-CN" ? "知道了" : "Got it"}
        </button>
      </form>
    </NativeModal>
  );
};
