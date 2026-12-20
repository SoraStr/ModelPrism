import React, { useEffect, useRef, useState } from "react";
import { rowsToExtraHeaders, type CustomHeaderRow } from "../../../core/customHeaders.js";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../../core/i18n.js";
import type {
  ApiProtocol,
  Locale,
  ProbePreset,
  ProbeSample,
  ReferenceModel,
  TransportMode,
} from "../../../core/types.js";
import { runEnrollStream } from "../../api.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import { rgb255ToHex, safeCssHex } from "../../utils/color.js";
import { Select } from "../Select.js";
import {
  ApiKeyInput,
  CustomHeadersEditor,
  EndpointHttpHint,
  RunActionButton,
  TransportSwitch,
} from "../shared/FormControls.js";
import { NativeModal } from "./NativeModal.js";

export interface EnrollBaselineDialogProps {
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
  const [customHeaders, setCustomHeaders] = useState<CustomHeaderRow[]>([]);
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

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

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
      preset === "recommended"
        ? 72
        : preset === "standard"
          ? 60
          : preset === "deep"
            ? 120
            : 32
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
          extraHeaders: rowsToExtraHeaders(customHeaders),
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
            if (runSeqRef.current !== seq) return;
            if (typeof d.total === "number" && d.total > 0) setTotal(d.total);
          },
          onSample: (d) => {
            if (runSeqRef.current !== seq) return;
            setSamples((prev) => [...prev, d.sample]);
          },
          onResult: (res) => {
            if (runSeqRef.current !== seq) return;
            onAnnounce(strings.results.savedBaselineDone);
            onSaved(res.savedModel);
            setRunning(false);
            onClose();
          },
          onError: (msg) => {
            if (runSeqRef.current !== seq) return;
            setError(msg);
          },
        },
        controller.signal
      );
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message);
      }
    } finally {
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
        <TransportSwitch value={transport} onChange={onTransportChange} strings={strings} />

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
        <EndpointHttpHint
          baseUrl={baseUrl}
          transport={transport}
          onSwitchTransport={onTransportChange}
          strings={strings}
        />

        <label className="fl" htmlFor="enroll-key">
          <span>{strings.check.apiKeyLabel}</span>
        </label>
        <ApiKeyInput
          id="enroll-key"
          value={apiKey}
          onChange={setApiKey}
          showKey={showKey}
          onToggleShowKey={() => setShowKey((v) => !v)}
          strings={strings}
        />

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
                { value: "standard", label: strings.check.modes.standard },
                { value: "deep", label: strings.check.modes.deep },
                { value: "stealth", label: strings.check.modes.stealth },
                {
                  value: "recommended",
                  label: locale === "zh-CN" ? "混合实验（72 题）" : "Mixed beta (72)",
                },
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

        <details className="adv" style={{ marginTop: "12px" }}>
          <summary>{strings.check.customHeadersLabel}</summary>
          <CustomHeadersEditor
            rows={customHeaders}
            onChange={setCustomHeaders}
            strings={strings}
            idPrefix="enroll-hdr"
            hideLabel
            disabled={running}
          />
        </details>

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
          <RunActionButton
            running={running}
            startLabel={strings.library.enrollSubmitBtn}
            stopLabel={strings.check.stopBtn}
            showPrismIcon={false}
            badgeContent="↵"
            onStop={() => abortRef.current?.abort()}
          />
        </div>
      </form>
    </NativeModal>
  );
};
