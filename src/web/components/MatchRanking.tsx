import React, { useEffect, useState } from "react";
import {
  buildNearestAgentBaselineNotice,
  formatAgentEnrollmentBadge,
  formatModelDisplayLabel,
  getQuantTwinNotice,
  isQuantTwinModel,
  parseAgentDisplayParts,
} from "../../core/i18n.js";
import type {
  AttributionGateResult,
  CandidateMatch,
  Locale,
  VerdictLevel,
} from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import {
  IconCircleCheck,
  IconInfo,
  IconTriangleAlert,
  VendorIcon,
} from "./shared/BrandIcons.js";
import { SpectrumRibbon } from "./shared/SpectrumRibbon.js";
import { resolveCandidateDescription, WeightInfoPill } from "./shared/WeightInfoPill.js";

interface MatchRankingProps {
  candidates: readonly CandidateMatch[];
  verdict?: VerdictLevel;
  claimedModelId?: string | null;
  claimedCandidate?: CandidateMatch | null;
  attributionTentative?: boolean;
  attributionGate?: AttributionGateResult;
  libraryCount?: number;
  ribbonByModelId?: ReadonlyMap<string, readonly string[]>;
  onInspectModel?: (modelId: string) => void;
  locale?: Locale;
  /** rows = Expert canvas list; cards = Easy report evidence */
  variant?: "rows" | "cards";
  strings: WebStrings;
}

function zoomPct(score: number): number {
  return Math.max(4, Math.min(100, ((score - 50) / 50) * 100));
}

export const MatchRanking: React.FC<MatchRankingProps> = ({
  candidates,
  verdict,
  claimedModelId,
  claimedCandidate,
  attributionTentative = false,
  attributionGate,
  libraryCount,
  ribbonByModelId,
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

  const isZh = locale === "zh-CN";
  const top5 = candidates.slice(0, 5);
  const top1 = top5[0];
  const top2 = top5[1];
  const isVerifiedMatch = verdict === "match";
  const attrCutoff = attributionGate?.modeCutoff ?? 90;
  // On a 1:1 verified match, Top-5 is a relative palette comparison anchored to the 1:1
  // consistency line (75). The stricter 1:N attribution gate (attrCutoff) applies only when
  // 1:1 verification did not pass (mismatch / suspicious / blind attribution).
  const displayCutoff = isVerifiedMatch ? 75 : attrCutoff;
  const cutLeft = zoomPct(displayCutoff);
  const gap12 = top1 && top2 ? Math.max(0, top1.matchScore - top2.matchScore) : null;
  const top1IsClaimed = Boolean(claimedModelId && top1.modelId === claimedModelId);
  const gateFailed = !isVerifiedMatch && (
    attributionGate ? !attributionGate.passed : top1.matchScore < attrCutoff
  );
  const aboveCutoffCount = isVerifiedMatch
    ? top5.filter((c) => c.matchScore >= displayCutoff).length
    : top5.filter((c, idx) =>
        idx === 0 && attributionGate ? attributionGate.passed : c.matchScore >= attrCutoff
      ).length;

  const quantTwinNotice = getQuantTwinNotice(candidates, locale, 10);
  const nearestAgentNotice = buildNearestAgentBaselineNotice(candidates, locale);

  // Dynamic 1-line distinguishability summary (strictly coherent with 1:1 verdict,
  // absorbing the ABG-Core low-neighbor diagnostic so it is never duplicated at the bottom)
  let summaryTone: "ok" | "warn" | "info" = "info";
  let summaryText = "";
  if (isVerifiedMatch) {
    if (top1IsClaimed && gap12 !== null && gap12 >= 6) {
      summaryTone = "ok";
      summaryText = isZh
        ? `对照模型位居全库第 1，领先第 2 名 ${gap12}，颜色指纹辨识度高。`
        : `Claimed baseline ranks #1, leading #2 by ${gap12} with clear palette separation.`;
    } else if (top1IsClaimed && gap12 !== null && gap12 <= 3 && top2?.sameFamilyAsClaimed) {
      summaryTone = "info";
      summaryText = isZh
        ? `对照模型位居第 1，与同系列近邻仅差 ${gap12}，同家族色板接近属正常现象。`
        : `Claimed baseline ranks #1; #2 is a close sibling (gap ${gap12}), which is normal within a model family.`;
    } else if (top1IsClaimed) {
      summaryTone = "ok";
      summaryText = isZh
        ? `对照模型位居全库第 1，领先第 2 名 ${gap12 ?? 0}，色板与库内其他模型区分清晰。`
        : `Claimed baseline ranks #1, ahead of #2 by ${gap12 ?? 0}.`;
    } else {
      summaryTone = "info";
      summaryText = isZh
        ? `标称模型已通过 1:1 一致性检验，库内相近模型（#1）色板与其高度接近。`
        : `Claimed baseline passed 1:1 verification; a closely related baseline (#1) shares a similar palette.`;
    }
  } else if (gateFailed) {
    summaryTone = "warn";
    if (
      attributionGate?.reason === "excess_dispersion" &&
      attributionGate.excessDispersion !== null
    ) {
      const delta = attributionGate.excessDispersion.toFixed(3);
      summaryText = isZh
        ? `样本内色彩离散度偏高（Δ=${delta}），无法在全库范围内可靠归因，疑似混流或多上游路由。`
        : `Within-cell color dispersion is elevated (Δ=${delta}); 1:N attribution is unreliable (possible mixed routing).`;
    } else if (
      attributionGate?.excessDispersion !== null &&
      attributionGate?.excessDispersion !== undefined &&
      attributionGate.excessDispersion <= 0.02
    ) {
      const delta = attributionGate.excessDispersion.toFixed(3);
      summaryText = isZh
        ? `Top-10 最近邻均低于 1:N 归因门限（${attrCutoff}），但样本内分布收敛（Δ=${delta}），疑似未收录模型或受提示词偏移。`
        : `All Top-10 neighbors scored below the 1:N attribution gate (${attrCutoff}) with tight within-cell dispersion (Δ=${delta}), pointing to an unlisted model or prompt shift.`;
    } else {
      summaryText = isZh
        ? `Top-10 最近邻均低于 1:N 归因门限（${attrCutoff}），未能可靠归因，可能为未收录模型或存在采样偏移。`
        : `All Top-10 neighbors scored below the 1:N attribution gate (${attrCutoff}); attribution is inconclusive (possible unlisted model or sampling shift).`;
    }
  } else if (gap12 !== null && gap12 <= 3 && top2?.sameFamilyAsClaimed) {
    summaryTone = "warn";
    summaryText = isZh
      ? `前两名同属相近家族且分差仅 ${gap12}，颜色分布高度重叠，细粒度区分需结合验签或深度档。`
      : `Top 2 are close siblings (gap ${gap12}); color alone cannot separate them cleanly.`;
  } else if (gap12 !== null && gap12 <= 3) {
    summaryTone = "warn";
    summaryText = isZh
      ? `前两名接近度很近（仅差 ${gap12}），归因仅供参考，建议结合深度档或盲复核确认。`
      : `Top 2 are tightly clustered (gap ${gap12}); treat attribution as tentative.`;
  } else if (gap12 !== null && gap12 >= 8) {
    summaryTone = "ok";
    summaryText = isZh
      ? `第 1 名通过 1:N 归因门限并领先第 2 名 ${gap12}，颜色指纹辨识度高。`
      : `Top match clears the 1:N attribution gate and leads #2 by ${gap12}.`;
  } else {
    summaryTone = "info";
    summaryText = isZh
      ? `第 1 名通过 1:N 归因门限（${attrCutoff}），领先第 2 名 ${gap12 ?? 0}。`
      : `Top match clears the 1:N attribution gate (${attrCutoff}), leading #2 by ${gap12 ?? 0}.`;
  }

  const SummaryIcon =
    summaryTone === "ok"
      ? IconCircleCheck
      : summaryTone === "warn"
        ? IconTriangleAlert
        : IconInfo;

  const claimedInTop5 = claimedCandidate
    ? top5.some((c) => c.modelId === claimedCandidate.modelId)
    : true;
  const showClaimedAnchor = Boolean(claimedCandidate && !claimedInTop5);
  const top1HasDesc = Boolean(resolveCandidateDescription(top1, locale));

  return (
    <section className="sec">
      <div className="sec-h">
        <div>
          <h2>{strings.results.rankingTitle}</h2>
          <p>
            {isZh
              ? `全库 ${libraryCount || "220+"} 套基线颜色近邻对照（仅衡量色板接近度，不代表纯血概率）`
              : `Closest palettes across ${libraryCount || "220+"} baselines (color closeness only, not purity %)`}
          </p>
        </div>
        {top1HasDesc && top1 && <WeightInfoPill candidate={top1} locale={locale} />}
      </div>

      <div className={`rk-summary${summaryTone !== "info" ? ` is-${summaryTone}` : ""}`}>
        <SummaryIcon size={15} />
        <span>{summaryText}</span>
      </div>

      <div className={variant === "cards" ? "rk-cards" : "rk-list"}>
        {top5.map((c, idx) => {
          const isClaimed = claimedModelId ? c.modelId === claimedModelId : false;
          const isTop1 = idx === 0;
          const isBelow = isVerifiedMatch
            ? !isClaimed && c.matchScore < displayCutoff
            : isTop1 && attributionGate
              ? !attributionGate.passed
              : c.matchScore < attrCutoff;
          const showBelowTag = !isVerifiedMatch && !gateFailed && isBelow;
          const deltaVsTop1 = top1 ? Math.max(0, top1.matchScore - c.matchScore) : 0;
          const hasVendorBelow = Boolean(c.vendor && c.vendor.trim());
          const displayParts = parseAgentDisplayParts(c.modelId, c.agentEnrollment);
          const displayLabel = formatModelDisplayLabel(c.modelId, c.agentEnrollment);
          const idParts = displayParts.baseModelId.split("/").filter(Boolean);
          const displayModelName = c.displayNameZh
            ? isZh
              ? c.displayNameZh
              : c.displayName
            : hasVendorBelow && idParts.length > 0
              ? idParts[idParts.length - 1]
              : displayParts.baseModelId;
          const sourceBadge = c.sourceLabel?.[locale] ?? c.sourceLabel?.["en-US"] ?? null;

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
          if (showBelowTag) {
            tags.push({
              text: isZh ? "低于归因门限" : "Below gate",
              cls: "below",
            });
          }
          const isQuantTwin = Boolean(quantTwinNotice) && isQuantTwinModel(c.modelId);

          const readoutText = isTop1
            ? isZh
              ? `贴合 ${c.matchScore}`
              : `Fit ${c.matchScore}`
            : deltaVsTop1 === 0
              ? isZh
                ? "并列 #1"
                : "Tied #1"
              : isZh
                ? `低 ${deltaVsTop1}`
                : `-${deltaVsTop1}`;

          const fillWidth = barsReady ? zoomPct(c.matchScore) : 0;
          const ribbonHexes = ribbonByModelId?.get(c.modelId) ?? c.signatureSwatches;

          const content = (
            <span className="rk-inner">
              <span className="no">{String(idx + 1).padStart(2, "0")}</span>

              <span className="rk-brand" aria-hidden="true">
                <VendorIcon vendor={c.vendor || c.modelId} size={15} />
              </span>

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
                  {sourceBadge && <span className="tag">{sourceBadge}</span>}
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

              <span className="rk-right">
                <span className="rk-right-top">
                  <span
                    className={`rk-gap${isTop1 ? "" : " is-delta"}`}
                    title={
                      isZh
                        ? `颜色贴合指数 ${c.matchScore}`
                        : `Color closeness index ${c.matchScore}`
                    }
                  >
                    {readoutText}
                  </span>
                </span>
                <span className="rk-bar" aria-hidden="true">
                  <span className="rk-bar-fill" style={{ width: `${fillWidth}%` }} />
                  <span className="rk-bar-cut" style={{ left: `${cutLeft}%` }} />
                </span>
              </span>

              {ribbonHexes.length > 0 && (
                <span className="rk-ribbon-row">
                  <SpectrumRibbon
                    hexes={ribbonHexes}
                    size={variant === "cards" ? "xs" : "sm"}
                    tipPrefix={displayLabel}
                  />
                </span>
              )}
            </span>
          );

          const rowCls = `rk${isTop1 ? " is-top" : ""}${isBelow ? " is-below" : ""}`;

          if (onInspectModel) {
            return (
              <button
                key={c.modelId}
                type="button"
                className={rowCls}
                title={strings.results.rankingClickHint}
                onClick={() => onInspectModel(c.modelId)}
              >
                {content}
              </button>
            );
          }

          return (
            <div key={c.modelId} className={rowCls}>
              {content}
            </div>
          );
        })}
      </div>

      <div className="rk-cut-legend">
        <span>
          <i className="rk-cut-mark" aria-hidden="true" />
          {isVerifiedMatch
            ? isZh
              ? `竖线表示 1:1 一致基准线（${displayCutoff}）`
              : `Tick marks 1:1 consistency line (${displayCutoff})`
            : isZh
              ? `竖线表示 1:N 归因门限（${attrCutoff}）`
              : `Tick marks 1:N attribution gate (${attrCutoff})`}
        </span>
        <span>
          {isVerifiedMatch
            ? isZh
              ? `刻度区间 50–100，达到基准线 ${aboveCutoffCount}/${top5.length}`
              : `Scale 50–100, ${aboveCutoffCount}/${top5.length} at or above line`
            : isZh
              ? `刻度区间 50–100，过门限 ${aboveCutoffCount}/${top5.length}`
              : `Scale 50–100, ${aboveCutoffCount}/${top5.length} above gate`}
        </span>
      </div>

      {showClaimedAnchor && claimedCandidate && (() => {
        const claimedDisplay = formatModelDisplayLabel(
          claimedCandidate.modelId,
          claimedCandidate.agentEnrollment
        );
        const claimedRibbonHexes =
          ribbonByModelId?.get(claimedCandidate.modelId) ?? claimedCandidate.signatureSwatches;
        return (
          <div className="rk-claimed-anchor">
            <div className="rk-claimed-top">
              <span>
                {isZh ? "标称模型未进前五：" : "Claimed model outside Top 5: "}
                {onInspectModel ? (
                  <button
                    type="button"
                    className="fl-link"
                    onClick={() => onInspectModel(claimedCandidate.modelId)}
                  >
                    <b>{claimedDisplay}</b>
                  </button>
                ) : (
                  <b>{claimedDisplay}</b>
                )}
              </span>
              <span className="rk-anchor-delta">
                {isZh
                  ? `贴合 ${claimedCandidate.matchScore}（较 #1 低 ${Math.max(
                      0,
                      top1.matchScore - claimedCandidate.matchScore
                    )}）`
                  : `Fit ${claimedCandidate.matchScore} (-${Math.max(
                      0,
                      top1.matchScore - claimedCandidate.matchScore
                    )} vs #1)`}
              </span>
            </div>
            {claimedRibbonHexes.length > 0 && (
              <SpectrumRibbon
                hexes={claimedRibbonHexes}
                size="xs"
                tipPrefix={claimedDisplay}
              />
            )}
          </div>
        );
      })()}

      {nearestAgentNotice && (
        <p className="rk-note" role="note">
          <span className="rk-note-mark" aria-hidden="true" />
          <span>{nearestAgentNotice.message}</span>
        </p>
      )}

      {quantTwinNotice && (
        <p className="rk-note" role="note">
          <span className="rk-note-mark" aria-hidden="true" />
          <span>
            {quantTwinNotice.map((seg, i) =>
              seg.strong ? (
                <b key={i}>{seg.text}</b>
              ) : (
                <React.Fragment key={i}>{seg.text}</React.Fragment>
              )
            )}
          </span>
        </p>
      )}
    </section>
  );
};
