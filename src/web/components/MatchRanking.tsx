import React, { useEffect, useState } from "react";
import {
  buildNearestAgentBaselineNotice,
  formatAgentEnrollmentBadge,
  formatModelDisplayLabel,
  getLowNeighborNotice,
  getQuantTwinNotice,
  isQuantTwinModel,
  parseAgentDisplayParts,
} from "../../core/i18n.js";
import type { AttributionGateResult, CandidateMatch, Locale, VerdictLevel } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";

interface MatchRankingProps {
  candidates: readonly CandidateMatch[];
  verdict?: VerdictLevel;
  claimedModelId?: string | null;
  attributionTentative?: boolean;
  attributionGate?: AttributionGateResult;
  libraryCount?: number;
  onInspectModel?: (modelId: string) => void;
  locale?: Locale;
  /** rows = Expert canvas list; cards = Easy report evidence */
  variant?: "rows" | "cards";
  strings: WebStrings;
}

export const MatchRanking: React.FC<MatchRankingProps> = ({
  candidates,
  verdict,
  claimedModelId,
  attributionTentative = false,
  attributionGate,
  libraryCount,
  onInspectModel,
  locale = "zh-CN",
  variant = "rows",
  strings,
}) => {
  const [barsReady, setBarsReady] = useState(false);

  useEffect(() => {
    setBarsReady(false);
    let innerId = 0;
    const id = requestAnimationFrame(() => {
      innerId = requestAnimationFrame(() => setBarsReady(true));
    });
    return () => {
      cancelAnimationFrame(id);
      if (innerId) cancelAnimationFrame(innerId);
    };
  }, [candidates]);

  if (candidates.length === 0) return null;
  const lowNeighborNotice = getLowNeighborNotice(candidates, locale, {
    verdict,
    topN: 10,
    attributionGate,
  });
  // Top-10 contains GPT-6.1 Sol / GPT-6 Astra → caveat that the two may be indistinguishable
  const quantTwinNotice = getQuantTwinNotice(candidates, locale, 10);
  const nearestAgentNotice = buildNearestAgentBaselineNotice(candidates, locale);

  return (
    <section className="sec">
      <div className="sec-h">
        <div>
          <h2>{strings.results.rankingTitle}</h2>
        </div>
      </div>

      <div className={variant === "cards" ? "rk-cards" : undefined}>
        {candidates.slice(0, 5).map((c, idx) => {
          const isClaimed = claimedModelId ? c.modelId === claimedModelId : false;
          const isTop1 = idx === 0;
          const hasVendorBelow = Boolean(c.vendor && c.vendor.trim());
          const displayParts = parseAgentDisplayParts(c.modelId, c.agentEnrollment);
          const displayLabel = formatModelDisplayLabel(c.modelId, c.agentEnrollment);
          const idParts = displayParts.baseModelId.split("/").filter(Boolean);
          const displayModelName =
            hasVendorBelow && idParts.length > 0
              ? idParts[idParts.length - 1]
              : displayParts.baseModelId;

          const tags: Array<{ text: string; cls: string }> = [];
          if (isClaimed) {
            tags.push({ text: strings.results.tagClaimed, cls: "claimed" });
          } else if (c.sameModelVariantAsClaimed) {
            tags.push({ text: strings.results.tagSameModelVariant, cls: "" });
          } else if (c.sameFamilyAsClaimed) {
            tags.push({ text: strings.results.tagSameFamily, cls: "" });
          } else if (isTop1) {
            tags.push({ text: strings.results.tagClosest, cls: "closest" });
          }
          if (isTop1 && attributionTentative) {
            tags.push({ text: strings.results.tagTentative, cls: "" });
          }
          const isQuantTwin = Boolean(quantTwinNotice) && isQuantTwinModel(c.modelId);

          const content = (
            <span className="rk-inner">
              <span className="no">{String(idx + 1).padStart(2, "0")}</span>

              <span className="rk-main">
                <span className="id" title={displayLabel}>
                  {displayModelName}
                </span>
                <span className="meta">
                  {hasVendorBelow && <span>{c.vendor}</span>}
                  {tags.map((t) => (
                    <span key={t.text} className={`tag ${t.cls}`.trim()}>
                      {t.text}
                    </span>
                  ))}
                  {isQuantTwin && (
                    <span className="tag twin">{strings.results.tagQuantTwin}</span>
                  )}
                  {c.agentEnrollment && (
                    <span
                      className="tag agent"
                      title={formatAgentEnrollmentBadge(c.agentEnrollment, locale)}
                    >
                      {displayParts.agentShort ?? strings.results.tagAgentBaseline}
                    </span>
                  )}
                  {typeof c.alignedCells === "number" && c.sharedCells > 0 && (
                    <span
                      className="align"
                      title={strings.results.alignedCellsHint(c.alignedCells, c.sharedCells)}
                    >
                      {strings.results.alignedCellsLabel(c.alignedCells, c.sharedCells)}
                    </span>
                  )}
                </span>
              </span>

              <span className="sig" aria-hidden="true">
                {c.signatureSwatches.slice(0, 6).map((hx, si) => {
                  const safeHx = /^#[0-9A-Fa-f]{6}$/.test(hx) ? hx : "#808080";
                  return (
                    <i
                      key={`${c.modelId}-sw-${si}`}
                      style={{ backgroundColor: safeHx }}
                      data-hex={safeHx}
                      data-tip={displayLabel}
                    />
                  );
                })}
              </span>

              <span className="sc">
                {c.matchScore}
                <small>/100</small>
              </span>
            </span>
          );

          const barStyle = {
            "--w": barsReady ? c.matchScore / 100 : 0,
          } as React.CSSProperties;

          if (onInspectModel) {
            return (
              <button
                key={c.modelId}
                type="button"
                className={`rk ${isTop1 ? "top" : ""}`.trim()}
                style={barStyle}
                title={strings.results.rankingClickHint}
                onClick={() => onInspectModel(c.modelId)}
              >
                {content}
              </button>
            );
          }

          return (
            <div
              key={c.modelId}
              className={`rk ${isTop1 ? "top" : ""}`.trim()}
              style={barStyle}
            >
              {content}
            </div>
          );
        })}
      </div>

      {nearestAgentNotice && (
        <p className="rk-note" role="note">
          <span className="rk-note-mark" aria-hidden="true" />
          <span>{nearestAgentNotice.message}</span>
        </p>
      )}

      {lowNeighborNotice && (
        <p className="rk-note" role="note">
          <span className="rk-note-mark" aria-hidden="true" />
          <span>{lowNeighborNotice}</span>
        </p>
      )}

      {quantTwinNotice && (
        <p className="rk-note" role="note">
          <span className="rk-note-mark" aria-hidden="true" />
          <span>
            {quantTwinNotice.map((seg, i) =>
              seg.strong ? <b key={i}>{seg.text}</b> : <React.Fragment key={i}>{seg.text}</React.Fragment>
            )}
          </span>
        </p>
      )}
    </section>
  );
};
