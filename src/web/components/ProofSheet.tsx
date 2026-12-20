import React, { useEffect, useMemo, useState } from "react";
import { formatModelDisplayLabel } from "../../core/i18n.js";
import type {
  CompareReport,
  CompositeScoreBreakdown,
  Locale,
  ProbeSample,
  RareColorEvidence,
  VerificationReport,
} from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import { renderMidifiedText, rgb255ToHex, safeCssHex } from "../utils/color.js";
import {
  IconCircleCheck,
  IconCircleX,
  IconInfo,
  IconTriangleAlert,
} from "./shared/BrandIcons.js";
import { resolveDescribedWeight, WeightInfoPill } from "./shared/WeightInfoPill.js";

export interface FactEntry {
  label: string;
  value: string;
  /** prose value (not a technical token): render in the sans face */
  plain?: boolean;
}

export const ScoreBreakdownStrip: React.FC<{
  breakdown: CompositeScoreBreakdown;
  baseLabel: string;
  isMatch?: boolean;
}> = ({ breakdown, baseLabel, isMatch = false }) => {
  const hasVisibleAdjustments = breakdown.adjustments.length > 0;
  if (!hasVisibleAdjustments && breakdown.finalScore === breakdown.baseColorScore) {
    return null;
  }
  return (
    <div className="score-breakdown" role="list">
      <span className="sb-chip" role="listitem">
        <span>{baseLabel}</span>
        <b>{breakdown.baseColorScore}</b>
      </span>
      {breakdown.adjustments.map((adj) => {
        const isMildNoise = isMatch && adj.category !== "integrity_cap" && adj.delta < 0 && adj.delta >= -3;
        const cls =
          adj.category === "integrity_cap"
            ? "sb-chip is-bad"
            : isMildNoise
              ? "sb-chip"
              : adj.category === "channel_purity"
                ? adj.delta < 0
                  ? "sb-chip is-warn"
                  : "sb-chip"
                : adj.delta > 0
                  ? "sb-chip is-ok"
                  : "sb-chip";
        const valText =
          adj.delta !== 0
            ? adj.delta > 0
              ? `+${adj.delta}`
              : String(adj.delta)
            : adj.cap != null
              ? `≤${adj.cap}`
              : null;
        return (
          <span key={adj.code} className={cls} role="listitem">
            <span>{adj.label}</span>
            {valText && <b>{valText}</b>}
          </span>
        );
      })}
    </div>
  );
};

export const RareColorEvidenceItem: React.FC<{
  evidence: RareColorEvidence;
  locale: Locale;
}> = ({ evidence, locale }) => {
  if (evidence.hits.length === 0) return null;
  const minDf = Math.min(...evidence.hits.map((h) => h.libraryModelCount));
  const maxDf = Math.max(...evidence.hits.map((h) => h.libraryModelCount));
  const dfRange = minDf === maxDf ? String(minDf) : `${minDf}~${maxDf}`;
  const isZh = locale === "zh-CN";
  const displayModelId = formatModelDisplayLabel(evidence.modelId);
  const title = isZh
    ? `命中稀有特征色（全库仅 ${dfRange}/${evidence.librarySize} 模型出现）`
    : `Rare signature color hit (only ${dfRange}/${evidence.librarySize} in library)`;

  return (
    <li key="rare_color_evidence">
      <span>
        <strong>{title}</strong>
        {isZh ? (
          <>
            整体分布吻合 <code className="mid">{displayModelId}</code>，同时命中高频稀有色{" "}
            {evidence.hits.map((h, idx) => (
              <React.Fragment key={h.hex}>
                {idx > 0 ? "、" : null}
                <span className="rare-hit">
                  <i
                    className="rare-chip"
                    style={{ backgroundColor: safeCssHex(h.hex) }}
                    aria-hidden="true"
                  />
                  <code className="mid">{h.hex}</code>
                </span>
                {`（实测 ${h.queryCount} 次，参考 ${h.refCount} 次${
                  minDf !== maxDf ? `，${h.libraryModelCount}/${evidence.librarySize} 模型` : ""
                }）`}
              </React.Fragment>
            ))}
            ，可作为额外佐证，不影响评分与阈值。提示词注入也可改变模型行为，使其吐出稀有色。仅作为提示，请注意甄别。
          </>
        ) : (
          <>
            Overall distribution aligns with <code className="mid">{displayModelId}</code> and
            hit recurring rare color{" "}
            {evidence.hits.map((h, idx) => (
              <React.Fragment key={h.hex}>
                {idx > 0 ? ", " : null}
                <span className="rare-hit">
                  <i
                    className="rare-chip"
                    style={{ backgroundColor: safeCssHex(h.hex) }}
                    aria-hidden="true"
                  />
                  <code className="mid">{h.hex}</code>
                </span>
                {` (${h.queryCount} in run, ${h.refCount} in ref${
                  minDf !== maxDf ? `, ${h.libraryModelCount}/${evidence.librarySize} models` : ""
                })`}
              </React.Fragment>
            ))}
            ; corroborating clue only, does not affect score or threshold. Prompt injection can
            also alter model behavior and produce rare colors — treat this as a hint only.
          </>
        )}
      </span>
    </li>
  );
};

interface ProofSheetProps {
  mode: "verify" | "compare";
  phase: "idle" | "running" | "done";
  locale: Locale;
  strings: WebStrings;
  libraryCount: number;
  // Running / live state
  samples: readonly ProbeSample[];
  totalExpected: number;
  /** probes currently in flight (measured from concurrency, never invented) */
  inFlight?: number;
  runningHeadline?: string;
  runningSummary?: string;
  runningFacts?: readonly FactEntry[];
  onAbort?: () => void;
  // Done state (verify or compare)
  verifyReport?: VerificationReport | null;
  compareReport?: CompareReport | null;
  doneFacts?: readonly FactEntry[];
  // Actions
  canStage2?: boolean;
  stage2ExtraCalls?: number;
  stage2Label?: string;
  onStage2?: () => void;
  stage2AppendExtraCalls?: number;
  onStage2Append?: () => void;
  onExportJson?: () => void;
  canSaveBaseline?: boolean;
  baselineSaved?: boolean;
  onSaveBaseline?: () => void;
  extraActions?: React.ReactNode;
  extraNotice?: React.ReactNode;
}

function niceStep(maxVal: number): number {
  if (maxVal <= 0.12) return 0.02;
  if (maxVal <= 0.4) return 0.05;
  return 0.1;
}

function resolveSampleHex(sample: ProbeSample | undefined): string | null {
  if (!sample || sample.parsed?.status !== "valid" || !sample.parsed.rgb) return null;
  return sample.parsed.canonical_hex ?? rgb255ToHex(sample.parsed.rgb);
}

/** Four-state legend for the acquisition strip (shared with Compare). */
export const AcqLegend: React.FC<{ strings: WebStrings }> = ({ strings }) => (
  <div className="acq-legend">
    <span>
      <i className="acq-c on" aria-hidden="true" />
      {strings.probing.acqRecovered}
    </span>
    <span>
      <i className="acq-c bad" aria-hidden="true" />
      {strings.probing.acqInvalid}
    </span>
    <span>
      <i className="acq-c fly" aria-hidden="true" />
      {strings.probing.acqInFlight}
    </span>
    <span>
      <i className="acq-c wait" aria-hidden="true" />
      {strings.probing.acqPending}
    </span>
  </div>
);

export const ProofSheet: React.FC<ProofSheetProps> = ({
  mode,
  phase,
  locale,
  strings,
  libraryCount,
  samples,
  totalExpected,
  inFlight = 0,
  runningHeadline,
  runningSummary,
  runningFacts,
  onAbort,
  verifyReport,
  compareReport,
  doneFacts,
  canStage2 = false,
  stage2ExtraCalls = 30,
  stage2Label,
  onStage2,
  stage2AppendExtraCalls,
  onStage2Append,
  onExportJson,
  canSaveBaseline = false,
  baselineSaved = false,
  onSaveBaseline,
  extraActions,
  extraNotice,
}) => {
  const [animatedScore, setAnimatedScore] = useState<number>(0);
  const [pinReady, setPinReady] = useState(false);

  const targetScore = useMemo(() => {
    if (phase !== "done") return 0;
    if (mode === "verify" && verifyReport) return verifyReport.matchScore;
    if (mode === "compare" && compareReport) return compareReport.similarityScore;
    return 0;
  }, [phase, mode, verifyReport, compareReport]);

  useEffect(() => {
    if (phase !== "done") {
      setAnimatedScore(0);
      setPinReady(false);
      return;
    }
    const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    if (reduced) {
      setAnimatedScore(targetScore);
      setPinReady(true);
      return;
    }
    setPinReady(false);
    let rafPin2 = 0;
    const rafPin = requestAnimationFrame(() => {
      rafPin2 = requestAnimationFrame(() => setPinReady(true));
    });

    const t0 = performance.now();
    const dur = 640;
    let rafScore = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      setAnimatedScore(Math.round(targetScore * ease));
      if (p < 1) rafScore = requestAnimationFrame(tick);
    };
    rafScore = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafPin);
      if (rafPin2) cancelAnimationFrame(rafPin2);
      cancelAnimationFrame(rafScore);
    };
  }, [phase, targetScore, verifyReport, compareReport]);

  // Verdict stamp metadata — always a word, never a colour alone.
  const stampMeta = useMemo((): { text: string; cls: string } => {
    if (phase === "idle") {
      return { text: locale === "zh-CN" ? "待命" : "Idle", cls: "" };
    }
    if (phase === "running") {
      return { text: locale === "zh-CN" ? "采样中" : "Sampling", cls: "run" };
    }
    if (mode === "verify" && verifyReport) {
      if (verifyReport.insufficientData) {
        return locale === "zh-CN"
          ? { text: "样本不足", cls: "stamped" }
          : { text: "INSUFFICIENT", cls: "stamped" };
      }
      if (verifyReport.scoreBreakdown?.standardScore?.reason === "coverage") {
        return { text: strings.results.limitedCoverage, cls: "warn stamped" };
      }
      if (verifyReport.tentativeMatch) {
        return locale === "zh-CN"
          ? { text: "暂定吻合", cls: "warn stamped" }
          : { text: "TENTATIVE MATCH", cls: "warn stamped" };
      }
      const map: Record<VerificationReport["verdict"], { text: string; cls: string }> =
        locale === "zh-CN"
          ? {
              match: { text: "一致", cls: "ok stamped" },
              suspicious: { text: "可疑", cls: "warn stamped" },
              mismatch: { text: "不符", cls: "bad stamped" },
              unknown: { text: "未收录", cls: "stamped" },
            }
          : {
              match: { text: "MATCH", cls: "ok stamped" },
              suspicious: { text: "SUSPICIOUS", cls: "warn stamped" },
              mismatch: { text: "MISMATCH", cls: "bad stamped" },
              unknown: { text: "UNKNOWN", cls: "stamped" },
            };
      return map[verifyReport.verdict];
    }
    if (mode === "compare" && compareReport) {
      if (compareReport.lowBudgetScreening && compareReport.verdict !== "insufficient_data") {
        return { text: locale === "zh-CN" ? "初筛待复核" : "PRELIMINARY", cls: "warn stamped" };
      }
      const map: Record<CompareReport["verdict"], { text: string; cls: string }> =
        locale === "zh-CN"
          ? {
              same_model: { text: "同源一致", cls: "ok stamped" },
              drifted: { text: "轻微漂移", cls: "warn stamped" },
              different_model: { text: "显著不同", cls: "bad stamped" },
              insufficient_data: { text: "数据不足", cls: "stamped" },
            }
          : {
              same_model: { text: "SAME MODEL", cls: "ok stamped" },
              drifted: { text: "DRIFTED", cls: "warn stamped" },
              different_model: { text: "DIFFERENT", cls: "bad stamped" },
              insufficient_data: { text: "INSUFFICIENT", cls: "stamped" },
            };
      return map[compareReport.verdict];
    }
    return { text: locale === "zh-CN" ? "待命" : "Idle", cls: "" };
  }, [phase, mode, locale, verifyReport, compareReport, strings.results.limitedCoverage]);

  // Distance & cutoff for linear ruler
  const rulerData = useMemo(() => {
    if (phase !== "done") return null;
    if (mode === "verify" && verifyReport) {
      const cand = verifyReport.claimedModelResolved;
      if (!cand) return null;
      const metric = verifyReport.thresholdUsed.metric;
      const d =
        metric === "u_reg_clipped" && cand.metrics.u_reg_clipped != null
          ? cand.metrics.u_reg_clipped
          : cand.metrics.energy_reg;
      const tau = verifyReport.thresholdUsed.tauMid;
      const colorVar =
        verifyReport.verdict === "match"
          ? "ok"
          : verifyReport.verdict === "suspicious"
            ? "warn"
            : verifyReport.verdict === "mismatch"
              ? "bad"
              : "ink";
      return { d, tau, driftMax: tau * 1.35, colorVar };
    }
    if (mode === "compare" && compareReport && compareReport.verdict !== "insufficient_data") {
      const metric = compareReport.thresholdMetric ?? "u_reg_clipped";
      const d =
        metric === "hybrid"
          ? compareReport.metrics.hybrid
          : metric === "u_reg_clipped" && compareReport.metrics.u_reg_clipped != null
            ? compareReport.metrics.u_reg_clipped
            : compareReport.metrics.energy_reg;
      const tau = compareReport.thresholdTauMid;
      const driftMax = compareReport.thresholdDriftMax ?? tau * 1.5;
      const colorVar = compareReport.lowBudgetScreening ? "warn" :
        compareReport.verdict === "same_model"
          ? "ok"
          : compareReport.verdict === "drifted"
            ? "warn"
            : "bad";
      return { d, tau, driftMax, colorVar };
    }
    return null;
  }, [phase, mode, verifyReport, compareReport]);

  // null while the library is still loading (or failed to load): never show a stale count.
  const countLabel = libraryCount > 0 ? String(libraryCount) : null;

  const headlineText =
    phase === "idle"
      ? mode === "verify"
        ? strings.check.idleHeadline
        : strings.compare.heroTitle
      : phase === "running"
        ? runningHeadline ?? strings.probing.running
        : mode === "verify"
          ? verifyReport?.headline ?? ""
          : compareReport?.headline ?? "";

  const summaryText =
    phase === "idle"
      ? mode === "verify"
        ? strings.check.idleSummary(countLabel)
        : strings.compare.heroDesc
      : phase === "running"
        ? runningSummary ?? ""
        : mode === "verify"
          ? verifyReport?.summary ?? ""
          : compareReport?.summary ?? "";

  const anomalies =
    phase === "done"
      ? mode === "verify"
        ? verifyReport?.anomalies ?? []
        : compareReport?.anomalies ?? []
      : [];

  const facts: readonly FactEntry[] = useMemo(() => {
    if (phase === "idle") return [];
    if (phase === "running") {
      return runningFacts ?? [];
    }
    return doneFacts ?? [];
  }, [phase, runningFacts, doneFacts]);

  const slotCount = Math.max(12, Math.min(120, totalExpected || 30));

  const isZh = locale === "zh-CN";

  const renderDaylightRuler = () => {
    if (!rulerData) return null;
    const { d, tau, driftMax } = rulerData;
    const step0 = Math.max(driftMax * 1.35, tau * 2.1, d * 1.18, 0.1);
    const step = niceStep(step0);
    const max = Math.ceil(step0 / step) * step;
    const pct = (v: number) => Math.max(0, Math.min(100, (v / max) * 100));
    const b1 = pct(tau);
    const b2 = pct(driftMax);
    const pinLeft = pinReady ? pct(d) : 0;

    return (
      <div
        className="distance"
        role="img"
        aria-label={
          isZh
            ? `分布距离 ${d.toFixed(4)}，判定门槛 τ ${tau.toFixed(4)}`
            : `Distribution distance ${d.toFixed(4)}, threshold tau ${tau.toFixed(4)}`
        }
      >
        <div className="distance-top">
          <span>
            <i className="dot" aria-hidden="true" />
            {isZh ? "实测距离 d" : "Observed d"} <b>{d.toFixed(4)}</b>
          </span>
          <span>
            <i className="dash" aria-hidden="true" />
            {isZh ? "门槛 τ" : "Cutoff τ"} <b>{tau.toFixed(4)}</b>
          </span>
        </div>

        <div className="dl-gauge">
          <div className="dl-gauge-safe" style={{ width: `${b1}%` }} />
          <div
            className="dl-gauge-warn"
            style={{ left: `${b1}%`, width: `${Math.max(0, b2 - b1)}%` }}
          />
          <div className="dl-gauge-tau" style={{ left: `${b1}%` }} />
          <div className="dl-gauge-pin" style={{ left: `${pinLeft}%` }} />
        </div>

        <div className="distance-ends">
          <small>0.00</small>
          <span>{isZh ? "距离越小，回答分布越接近" : "Smaller distance means closer distribution"}</span>
          <small>{max.toFixed(2)}</small>
        </div>
      </div>
    );
  };

  const renderAcqStrip = () => {
    if (phase === "idle") {
      return (
        <div className="ticks is-idle" aria-hidden="true">
          {Array.from({ length: 16 }).map((_, idx) => (
            <i key={idx} />
          ))}
        </div>
      );
    }
    const inflight = Math.max(0, Math.min(inFlight, slotCount - samples.length));
    return (
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: slotCount }).map((_, idx) => {
          const smp = samples[idx];
          if (!smp) {
            return (
              <i
                key={idx}
                className={idx < samples.length + inflight ? "acq-c fly" : "acq-c wait"}
              />
            );
          }
          const hex = resolveSampleHex(smp);
          if (!hex) {
            return <i key={idx} className="acq-c bad" title={strings.probing.acqInvalid} />;
          }
          return (
            <i
              key={idx}
              className="acq-c on"
              style={{ backgroundColor: safeCssHex(hex) }}
              data-hex={hex}
              data-tip={`#${idx + 1} ${smp.task_id}`}
            />
          );
        })}
      </div>
    );
  };

  const showRuler = phase === "done" && Boolean(rulerData);
  const showStrip = !showRuler && phase === "running" && mode !== "compare";

  const proofToneClass =
    phase === "done"
      ? stampMeta.cls.includes("ok")
        ? " is-ok"
        : stampMeta.cls.includes("warn")
          ? " is-warn"
          : stampMeta.cls.includes("bad")
            ? " is-bad"
            : ""
      : "";

  const isCleanMatch = Boolean(
    phase === "done" &&
      mode === "verify" &&
      verifyReport &&
      verifyReport.verdict === "match" &&
      !verifyReport.insufficientData &&
      !verifyReport.insufficientReference &&
      verifyReport.scoreBreakdown?.standardScore?.reason !== "coverage"
  );

  const isScoreUnavailable =
    phase === "idle" ||
    (mode === "verify" && verifyReport?.verdict === "unknown") ||
    (mode === "compare" && compareReport?.verdict === "insufficient_data");

  const scoreTitle =
    phase === "running"
      ? isZh
        ? "已回收样本"
        : "Samples collected"
      : mode === "compare"
        ? isZh
          ? "两端相似指数"
          : "Similarity Index"
        : phase === "done" && verifyReport?.scoreBreakdown?.standardScore?.reason === "coverage"
          ? strings.results.limitedCoverage
          : phase === "done" &&
              verifyReport?.stageUsed === "stage1" &&
              verifyReport.attributionGate?.mode === "quick"
            ? strings.results.screeningLabel
            : isZh
              ? "指纹贴合指数"
              : "Match Index";

  const scoreSubCaption =
    phase === "done" && mode === "verify" && !isScoreUnavailable
      ? isZh
        ? "非纯血概率，88–99 属正常区间"
        : "Not purity %, 88–99 is typical"
      : phase === "done" && mode === "compare" && !isScoreUnavailable
        ? isZh
          ? "衡量两端颜色分布贴合度"
          : "Distribution closeness index"
        : null;

  const VerdictIcon = stampMeta.cls.includes("ok")
    ? IconCircleCheck
    : stampMeta.cls.includes("bad")
      ? IconCircleX
      : stampMeta.cls.includes("warn")
        ? IconTriangleAlert
        : IconInfo;

  const describedWeight =
    phase === "done" && mode === "verify"
      ? resolveDescribedWeight(verifyReport, locale)
      : null;

  return (
    <section
      className={`proof${phase === "idle" ? " is-idle" : ""}${
        phase === "running" ? " is-running" : ""
      }${proofToneClass}`.trim()}
      aria-live="polite"
    >
      <div className="verdict-card">
        <div className="verdict-grid">
          <div className="verdict-word">
            <div className="verdict-head-row">
              {phase === "done" && (
                <span className="verdict-icon-orb" aria-hidden="true">
                  <VerdictIcon size={22} />
                </span>
              )}
              <div className={`stamp ${stampMeta.cls}`.trim()}>{stampMeta.text}</div>
              {describedWeight && (
                <WeightInfoPill candidate={describedWeight} locale={locale} />
              )}
            </div>

            <h1 className="headline">{renderMidifiedText(headlineText)}</h1>
            {summaryText && <p className="summary">{renderMidifiedText(summaryText)}</p>}

            {isCleanMatch && (
              <div className="purity-note" role="note">
                <IconInfo size={15} />
                <span>
                  {isZh ? (
                    <>
                      <b>为什么纯血模型通常不是 100？</b>
                      单次 60 题随机采样存在自然波动，真实模型的贴合指数通常落在 <b>88–99</b>{" "}
                      之间。未满 100 是正常采样方差，不代表被掺水或降级。
                    </>
                  ) : (
                    <>
                      <b>Why authentic models rarely score 100:</b>{" "}
                      Random 60-probe sampling has natural variance, placing genuine endpoints in
                      the <b>88–99</b> range. Below 100 is expected noise, not tampering.
                    </>
                  )}
                </span>
              </div>
            )}

            {phase === "done" &&
              mode === "verify" &&
              verifyReport?.scoreBreakdown &&
              !verifyReport.insufficientData &&
              !verifyReport.insufficientReference &&
              verifyReport.verdict !== "unknown" && (
                <ScoreBreakdownStrip
                  breakdown={verifyReport.scoreBreakdown}
                  baseLabel={strings.results.scoreBaseLabel}
                  isMatch={isCleanMatch}
                />
              )}

            {(anomalies.length > 0 ||
              (phase === "done" &&
                mode === "verify" &&
                (Boolean(verifyReport?.rareColorEvidence?.hits.length) ||
                  Boolean(verifyReport?.nearestAgentBaselineNotice)))) && (
              <ul className="anomaly-list">
                {phase === "done" &&
                  mode === "verify" &&
                  verifyReport?.nearestAgentBaselineNotice && (
                    <li key="nearest-agent-baseline">
                      <span>
                        <strong>
                          {isZh ? "最近邻命中子代理封装基准" : "Nearest Agent-Wrapped Baseline"}
                        </strong>{" "}
                        {verifyReport.nearestAgentBaselineNotice.message}
                      </span>
                    </li>
                  )}
                {phase === "done" && mode === "verify" && verifyReport?.rareColorEvidence && (
                  <RareColorEvidenceItem
                    evidence={verifyReport.rareColorEvidence}
                    locale={locale}
                  />
                )}
                {anomalies.map((a) => (
                  <li key={a.code}>
                    <span>
                      <strong>{a.title}</strong> {renderMidifiedText(a.detail)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {phase !== "idle" && (
            <div className="verdict-score">
              <div className="score-hero-row">
                <div className="score-num-wrap">
                  <b style={isScoreUnavailable ? { color: "var(--ink-3)" } : undefined}>
                    {phase === "running"
                      ? String(samples.length)
                      : isScoreUnavailable
                        ? "--"
                        : String(animatedScore)}
                  </b>
                  <span>{phase === "running" ? `/ ${totalExpected}` : "/ 100"}</span>
                </div>
                <div className="score-cap-meta">
                  <span className="cap-title">{scoreTitle}</span>
                  {scoreSubCaption && <span className="cap-sub">{scoreSubCaption}</span>}
                </div>
              </div>

              {showRuler && renderDaylightRuler()}
              {showStrip && (
                <div>
                  {renderAcqStrip()}
                  <AcqLegend strings={strings} />
                </div>
              )}
            </div>
          )}
        </div>

        {extraNotice && <div className="proof-extra-notice">{extraNotice}</div>}

        <div className="actions">
          {phase === "running" && onAbort && (
            <button type="button" className="btn danger" onClick={onAbort}>
              {mode === "compare" ? strings.compare.stopBtn : strings.check.stopBtn}
            </button>
          )}

          {phase === "done" && canStage2 && onStage2 && (
            <button type="button" className="btn primary" onClick={onStage2}>
              {stage2Label ?? strings.results.stage2Btn(stage2ExtraCalls)}
            </button>
          )}

          {phase === "done" &&
            canStage2 &&
            onStage2Append &&
            stage2AppendExtraCalls != null && (
              <button type="button" className="btn" onClick={onStage2Append}>
                {strings.results.stage2AppendBtn(stage2AppendExtraCalls)}
              </button>
            )}

          {phase === "done" && onExportJson && (
            <button type="button" className="btn" onClick={onExportJson}>
              {strings.results.exportBtn}
            </button>
          )}

          {phase === "done" && mode === "verify" && onSaveBaseline && (
            <button
              type="button"
              className="btn"
              disabled={!canSaveBaseline || baselineSaved}
              title={
                !canSaveBaseline
                  ? isZh
                    ? "演示数据不可存为我的样本"
                    : "Demo replays cannot be saved as references"
                  : undefined
              }
              onClick={onSaveBaseline}
            >
              {baselineSaved ? strings.results.savedBaselineDone : strings.results.saveBaselineBtn}
            </button>
          )}

          {phase === "done" && extraActions}
        </div>
      </div>

      {facts.length > 0 && (
        <dl className="facts-bar" style={{ marginTop: "8px" }}>
          {facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd className={f.plain ? "is-plain" : undefined} title={f.value}>
                {f.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
};
