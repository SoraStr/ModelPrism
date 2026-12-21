import React from "react";
import {
  formatOuterVersionLabel,
  formatSignatureFValueSummary,
} from "../../../core/signatureProto.js";
import type { Locale, SamplesSignatureFValueSummary } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";

export interface SignatureFValueButtonProps {
  hasSignatures: boolean;
  open: boolean;
  strings: WebStrings;
  onToggle: () => void;
}

export const SignatureFValueButton: React.FC<SignatureFValueButtonProps> = ({
  hasSignatures,
  open,
  strings,
  onToggle,
}) => {
  if (!hasSignatures) {
    return (
      <span
        className="btn-tip-wrap is-disabled"
        title={strings.check.sigStrippedDisabled}
        data-tooltip={strings.check.sigStrippedDisabled}
      >
        <button
          type="button"
          className="btn"
          disabled
          aria-label={`${strings.check.sigBtn} (${strings.check.sigStrippedDisabled})`}
        >
          {strings.check.sigBtn}
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      className="btn"
      aria-pressed={open}
      title={strings.check.sigPrompt}
      onClick={onToggle}
    >
      {strings.check.sigBtn}
    </button>
  );
};

export interface SignatureFValueNoticeProps {
  summary: SamplesSignatureFValueSummary;
  locale: Locale;
  strings: WebStrings;
  onClose?: () => void;
}

export const SignatureFValueNotice: React.FC<SignatureFValueNoticeProps> = ({
  summary,
  locale,
  strings,
  onClose,
}) => {
  const zh = locale === "zh-CN";
  const formatted = formatSignatureFValueSummary(summary, locale);

  return (
    <div
      className={`notice-bar sig-f-notice is-${formatted.tone}`}
      role="status"
    >
      <div className="sig-f-body">
        <div className="sig-f-head">
          <strong>{zh ? "Claude 思考签名 f 值" : "Claude Thinking Signature f-Values"}</strong>
          <span className="sig-f-count mono">
            {zh
              ? `签名样本 ${summary.signedSamples}/${summary.totalSamples}`
              : `Signed ${summary.signedSamples}/${summary.totalSamples}`}
          </span>
        </div>

        {(summary.f1Entries.length > 0 ||
          summary.hasVertexF2 ||
          summary.outerVersions.length > 0 ||
          summary.plaintextModels.length > 0 ||
          summary.forgedUuidSamples > 0 ||
          summary.outerF4Count > 0) && (
          <div className="sig-f-chips">
            {summary.f1Entries.map((entry) => (
              <span
                key={`f1-${entry.f1}`}
                className={`sig-f-chip mono ${entry.f1 === 36 ? "is-official" : "is-alt"}`}
              >
                f1={entry.f1} ({entry.count})
              </span>
            ))}
            {summary.hasVertexF2 && (
              <span className="sig-f-chip mono is-meta">
                {zh ? "f2=2 (Google Vertex)" : "f2=2 (Google Vertex)"}
              </span>
            )}
            {summary.f2Values
              .filter((v) => v !== 2)
              .map((v) => (
                <span key={`f2-${v}`} className="sig-f-chip mono is-meta">
                  f2={v}
                </span>
              ))}
            {summary.outerVersions.map((ver, idx) => (
              <span key={`outer-${ver ?? "4x"}-${idx}`} className="sig-f-chip mono is-meta">
                {formatOuterVersionLabel(ver, locale)}
              </span>
            ))}
            {summary.plaintextModels.map((m) => (
              <span key={`f6-${m}`} className="sig-f-chip mono is-meta">
                f6={m}
              </span>
            ))}
            {summary.outerF4Count > 0 && (
              <span className="sig-f-chip mono is-meta">
                outer.f4 ({summary.outerF4Count})
              </span>
            )}
            {summary.forgedUuidSamples > 0 && (
              <span className="sig-f-chip mono is-bad">
                {zh
                  ? `伪造 UUID (${summary.forgedUuidSamples})`
                  : `Forged UUID (${summary.forgedUuidSamples})`}
              </span>
            )}
          </div>
        )}

        <p className="sig-f-detail">{formatted.detail}</p>
      </div>

      {onClose && (
        <button
          type="button"
          className="ibtn sig-f-close"
          onClick={onClose}
          aria-label={strings.common.close}
          title={strings.common.close}
        >
          ×
        </button>
      )}
    </div>
  );
};
