import React, { useMemo, useState } from "react";
import { formatModelDisplayLabel } from "../../core/i18n.js";
import type { Locale, PromptsBatteryData } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { AuditResultPayload, CompareResultPayload } from "../types.js";
import type {
  EasyCompareOutcome,
  EasyModelOutcome,
  EasyModelStatus,
  EasyScenario,
  SuspicionCheckStatus,
  SuspicionEvaluation,
} from "../easy/types.js";
import { ColorDnaStrip } from "./ColorDnaStrip.js";
import { MatchRanking } from "./MatchRanking.js";
import { RareColorEvidenceItem, ScoreBreakdownStrip } from "./ProofSheet.js";
import {
  extractPointCloudSpectrumHexes,
  SpectrumRibbon,
} from "./shared/SpectrumRibbon.js";
import {
  resolveDescribedWeight,
  WeightInfoPill,
  type DescribedWeightCandidate,
} from "./shared/WeightInfoPill.js";

type Tone = "ok" | "warn" | "bad" | "info";

function statusTone(status: EasyModelStatus): Tone {
  switch (status) {
    case "verified_match":
      return "ok";
    case "base_match_with_prompt_offset":
    case "blind_completed":
      return "warn";
    case "insufficient_data":
      return "info";
    default:
      return "bad";
  }
}

/** 提示说明 is a scope note, not a pass: it must not borrow the ok tone. */
function checkTone(status: SuspicionCheckStatus): Tone {
  if (status === "clear") return "ok";
  // 能力说明 and 无法判断 are both neutral: neither is a pass nor a finding.
  if (status === "note" || status === "inconclusive") return "info";
  if (status === "signal") return "warn";
  return "bad";
}

/** worst first, for the cover index */
const STATUS_SEVERITY: Record<EasyModelStatus, number> = {
  mismatch_confirmed: 0,
  mismatch_unattributed: 1,
  suspected_anti_probe: 2,
  failed: 3,
  insufficient_data: 4,
  base_match_with_prompt_offset: 5,
  blind_completed: 6,
  verified_match: 7,
};

function primaryPayloadOf(outcome: EasyModelOutcome): AuditResultPayload | undefined {
  if (
    outcome.status === "base_match_with_prompt_offset" ||
    outcome.status === "suspected_anti_probe"
  ) {
    return outcome.stealthResult ?? outcome.standardResult;
  }
  return [outcome.jointResult, outcome.standardResult, outcome.stealthResult]
    .find((result) => result && !result.report.insufficientData)
    ?? outcome.standardResult ?? outcome.stealthResult;
}

function isQuickScreen(outcome: EasyModelOutcome): boolean {
  const report = outcome.standardResult?.report;
  return report?.stageUsed === "stage1" &&
    !report.insufficientData &&
    (report.attributionGate?.mode === "quick" ||
      (!report.attributionGate && outcome.plan.primaryPreset === "quick")) &&
    (!outcome.stealthResult || !!outcome.stealthResult.report.insufficientData) &&
    (!outcome.jointResult || !!outcome.jointResult.report.insufficientData);
}

function hasLimitedCoverage(outcome: EasyModelOutcome): boolean {
  return outcome.scoreBreakdown?.standardScore?.reason === "coverage";
}

function isReferenceMatch(outcome: EasyModelOutcome): boolean {
  return outcome.status === "verified_match" && !!outcome.scoreBreakdown?.standardScore &&
    !hasLimitedCoverage(outcome) && !isQuickScreen(outcome);
}

function hasRoutingChangeNotice(outcome: EasyModelOutcome): boolean {
  if (outcome.status !== "verified_match") return false;
  return [outcome.jointResult, outcome.standardResult, outcome.stealthResult].some((res) => {
    const rep = res?.report;
    return (
      !!rep &&
      !rep.insufficientData &&
      rep.verdict === "match" &&
      rep.anomalies.some((a) => a.code === "mixed_upstream_telemetry")
    );
  });
}

function outcomeTone(outcome: EasyModelOutcome): Tone {
  return hasLimitedCoverage(outcome) ? "warn" : statusTone(outcome.status);
}

function statusLabel(outcome: EasyModelOutcome, strings: WebStrings): string {
  if (hasLimitedCoverage(outcome)) return strings.results.limitedCoverage;
  if (outcome.status === "verified_match" && isQuickScreen(outcome)) {
    return strings.results.screeningMatch;
  }
  if (isReferenceMatch(outcome)) return strings.results.referenceMatch;
  return strings.easy.statusLabels[outcome.status];
}

function scoreOf(outcome: EasyModelOutcome): number | null {
  if (outcome.status === "insufficient_data" || outcome.status === "failed") return null;
  if (typeof outcome.compositeScore === "number") return outcome.compositeScore;
  const payload = primaryPayloadOf(outcome);
  if (!payload || payload.report.insufficientData) return null;
  return payload.report.matchScore;
}

function coverHeadlineOf(
  outcome: EasyModelOutcome,
  locale: Locale
): string {
  if (
    outcome.status === "verified_match" &&
    !hasLimitedCoverage(outcome) &&
    !isQuickScreen(outcome)
  ) {
    const payload = primaryPayloadOf(outcome);
    const rep = payload?.report;
    const top1 = rep?.topCandidates?.[0];
    const top2 = rep?.topCandidates?.[1];
    const claimedId = rep?.claimedModelResolved?.modelId;
    if (top1 && claimedId) {
      const top1IsClaimed = top1.modelId === claimedId;
      const gap12 = top2 ? Math.max(0, top1.matchScore - top2.matchScore) : null;
      if (top1IsClaimed && gap12 !== null && gap12 >= 6) {
        return locale === "zh-CN"
          ? `对照位居全库第 1，领先第 2 名 ${gap12}，指纹辨识度高`
          : `Claimed #1 across library (+${gap12} over #2), clear separation`;
      }
      if (top1IsClaimed && gap12 !== null && gap12 > 3) {
        return locale === "zh-CN"
          ? `对照位居全库第 1，领先第 2 名 ${gap12}`
          : `Claimed #1 across library (+${gap12} over #2)`;
      }
      if (top1IsClaimed && gap12 !== null && gap12 <= 3 && top2?.sameFamilyAsClaimed) {
        return locale === "zh-CN"
          ? `与参考相符，同系列近邻色板接近（差 ${gap12}）`
          : `Matches reference; close same-family sibling (gap ${gap12})`;
      }
      if (!top1IsClaimed) {
        return locale === "zh-CN"
          ? `与参考相符，库内相近变体色板高度接近`
          : `Matches reference; closely related library variant has similar palette`;
      }
    }
  }
  return outcome.headline;
}

function splitModelId(id: string): { vendor: string; shortName: string } {
  const parts = id.split("/");
  return parts.length > 1
    ? { vendor: parts[0], shortName: parts.slice(1).join("/") }
    : { vendor: "", shortName: id };
}

function SignatureRow(props: {
  label: string;
  idText: string;
  swatches: readonly string[];
  tipText: string;
}) {
  if (props.swatches.length === 0) return null;
  return (
    <div className="sig-row">
      <span className="sig-k">{props.label}</span>
      <span className="sig-ribbon-cell">
        <SpectrumRibbon hexes={props.swatches} size="sm" tipPrefix={props.tipText} />
      </span>
      <code className="sig-id">{props.idText}</code>
    </div>
  );
}

interface EasyReportViewProps {
  scenario: EasyScenario;
  isDemoReplay?: boolean;
  locale: Locale;
  libraryCount: number;
  running: boolean;
  aborted: boolean;
  progressText: string;
  progressCurrent: number;
  progressTotal: number;
  modelOutcomes: readonly EasyModelOutcome[];
  compareOutcome: EasyCompareOutcome | null;
  evaluation: SuspicionEvaluation;
  strings: WebStrings;
  prompts: PromptsBatteryData | null;
  ribbonByModelId?: ReadonlyMap<string, readonly string[]>;
  /** every model queued for this run; when absent the running ledger is not rendered */
  plannedModelIds?: readonly string[];
  /** estimated calls per planned model, used only by the running ledger */
  plannedCallsById?: Readonly<Record<string, number>>;
  onAbort: () => void;
  onRetryModel: (modelId: string) => void;
  onInspectModel: (id: string) => void;
  onOpenAuditInExpert: (outcome: EasyModelOutcome, round: "standard" | "stealth") => void;
  onOpenCompareInExpert: (payload: CompareResultPayload, round: "standard" | "stealth") => void;
  onExportJson: () => void;
  onRestart: () => void;
  onBack?: () => void;
  /** Hide the legacy inner header/buttons when wrapped by a parent .rep-top bar */
  hideHeader?: boolean;
}

export const EasyReportView: React.FC<EasyReportViewProps> = ({
  scenario,
  isDemoReplay = false,
  locale,
  libraryCount,
  running,
  aborted,
  progressText,
  progressCurrent,
  progressTotal,
  modelOutcomes,
  compareOutcome,
  evaluation,
  strings,
  prompts,
  ribbonByModelId,
  plannedModelIds,
  plannedCallsById,
  onAbort,
  onRetryModel,
  onInspectModel,
  onOpenAuditInExpert,
  onOpenCompareInExpert,
  onExportJson,
  onRestart,
  onBack,
  hideHeader = false,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const pct =
    progressTotal > 0 ? Math.min(100, Math.round((progressCurrent / progressTotal) * 100)) : 0;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderInlineEvidence = (outcome: EasyModelOutcome, payload: AuditResultPayload) => {
    const claimedId = payload.report.claimedModelResolved?.modelId ?? payload.report.claimedModelInput;
    const claimedDisplay = formatModelDisplayLabel(
      claimedId,
      payload.report.claimedModelResolved?.agentEnrollment
    );
    const topCandidateId = payload.report.topCandidate?.modelId ?? "";
    const topCandidateDisplay = topCandidateId
      ? payload.report.topCandidate?.displayNameZh
        ? locale === "zh-CN"
          ? payload.report.topCandidate.displayNameZh
          : payload.report.topCandidate.displayName
        : formatModelDisplayLabel(topCandidateId, payload.report.topCandidate?.agentEnrollment)
      : "—";
    const claimedResolvedId =
      payload.targetModelId ?? payload.report.claimedModelResolved?.modelId ?? "";
    const isCandSameAsClaimed = Boolean(topCandidateId && topCandidateId === claimedResolvedId);
    const tone = outcomeTone(outcome);
    const isStealthRound = payload === outcome.stealthResult;

    const pickRibbon = (
      modelId: string | undefined,
      points: AuditResultPayload["referencePointsByCell"] | undefined,
      fallback: readonly string[]
    ): readonly string[] => {
      const fromLib = modelId ? ribbonByModelId?.get(modelId) : undefined;
      if (fromLib && fromLib.length > 0) return fromLib;
      const fromPts = extractPointCloudSpectrumHexes(points, 2);
      if (fromPts.length > 0) return fromPts;
      return fallback;
    };

    const claimedSwatches = pickRibbon(
      claimedResolvedId || claimedId,
      payload.referencePointsByCell,
      payload.report.claimedModelResolved?.signatureSwatches ?? []
    );
    const measuredFromPts = extractPointCloudSpectrumHexes(payload.queryPointsByCell, 2);
    const measuredSwatches =
      measuredFromPts.length > 0
        ? measuredFromPts
        : payload.report.queryStats.signatureSwatches ?? [];
    const closestSwatches = pickRibbon(
      topCandidateId || undefined,
      payload.topCandidatePointsByCell,
      payload.report.topCandidate?.signatureSwatches ?? []
    );
    const hasSignatures =
      claimedSwatches.length > 0 || measuredSwatches.length > 0 || closestSwatches.length > 0;

    return (
      <div className="easy-evidence-box">
        {hasSignatures && (
          <div className="sig-compare">
            <SignatureRow
              label={strings.easy.sigClaimed}
              idText={claimedDisplay}
              swatches={claimedSwatches}
              tipText={claimedDisplay}
            />
            <SignatureRow
              label={strings.easy.sigMeasured}
              idText={strings.easy.sigThisRun}
              swatches={measuredSwatches}
              tipText={strings.easy.sigThisRun}
            />
            <SignatureRow
              label={strings.easy.sigClosest}
              idText={topCandidateDisplay}
              swatches={closestSwatches}
              tipText={topCandidateDisplay}
            />
            <p className="sig-verdict">
              <span className={`badge ${tone}`}>{statusLabel(outcome, strings)}</span>
              {payload.report.reasoningProfileUsed && (
                <span className="badge info">
                  {payload.report.reasoningProfileUsed === "cot_low"
                    ? locale === "zh-CN"
                      ? `思考模式样本${payload.report.observedCotRate != null ? `（思考 ${Math.round(payload.report.observedCotRate * 100)}%）` : ""}`
                      : `Thinking Ref${payload.report.observedCotRate != null ? ` (${Math.round(payload.report.observedCotRate * 100)}%)` : ""}`
                    : locale === "zh-CN"
                      ? `普通模式样本${payload.report.observedCotRate ? `（思考 ${Math.round(payload.report.observedCotRate * 100)}%）` : ""}`
                      : `Standard Ref${payload.report.observedCotRate ? ` (${Math.round(payload.report.observedCotRate * 100)}%)` : ""}`}
                </span>
              )}
              {payload.report.headline}
            </p>
          </div>
        )}

        {((payload.report.rareColorEvidence && payload.report.rareColorEvidence.hits.length > 0) ||
          payload.report.nearestAgentBaselineNotice) && (
          <ul className="anomaly-list" style={{ marginTop: 0, marginBottom: 12 }}>
            {payload.report.nearestAgentBaselineNotice && (
              <li key="nearest-agent-baseline">
                <span>
                  <strong>
                    {locale === "zh-CN" ? "最近邻命中子代理封装基准" : "Nearest Agent-Wrapped Baseline"}
                  </strong>{" "}
                  {payload.report.nearestAgentBaselineNotice.message}
                </span>
              </li>
            )}
            {payload.report.rareColorEvidence && payload.report.rareColorEvidence.hits.length > 0 && (
              <RareColorEvidenceItem
                evidence={payload.report.rareColorEvidence}
                locale={locale}
              />
            )}
          </ul>
        )}

        <ColorDnaStrip
          variant="verify"
          phase="done"
          compact
          collapsible
          title={strings.results.dnaTitle}
          subtitle={strings.results.dnaSubtitle}
          refLabel={payload.targetModelId ?? payload.report.claimedModelInput}
          candidateLabel={topCandidateId || "—"}
          isCandidateSameAsClaimed={isCandSameAsClaimed}
          referencePointsByCell={payload.referencePointsByCell}
          queryPointsByCell={payload.queryPointsByCell}
          candidatePointsByCell={payload.topCandidatePointsByCell}
          liveSamples={payload.samples}
          expectedSlotsPerCell={isStealthRound ? 2 : 3}
          cellDistancesByCell={payload.cellDistancesByCell}
          candidateDistancesByCell={payload.topCandidateCellDistancesByCell}
          selectedCell={selectedCell}
          onSelectCell={setSelectedCell}
          prompts={prompts}
          locale={locale}
          strings={strings}
        />

        <MatchRanking
          variant="cards"
          candidates={payload.report.topCandidates}
          verdict={payload.report.verdict}
          claimedModelId={claimedId || payload.report.claimedModelInput}
          claimedCandidate={payload.report.claimedModelResolved}
          attributionTentative={
            payload.report.verdict !== "match" && payload.report.attributionConfirmed === false
          }
          attributionGate={payload.report.attributionGate}
          libraryCount={libraryCount}
          ribbonByModelId={ribbonByModelId}
          onInspectModel={onInspectModel}
          locale={locale}
          strings={strings}
        />
      </div>
    );
  };

  const renderCompareCard = (cmp: EasyCompareOutcome) => {
    const activePayload = cmp.stealthResult ?? cmp.standardResult;
    const stdPayload = cmp.standardResult;
    const stlPayload = cmp.stealthResult;

    return (
      <div className="easy-model-card">
        <div className="easy-model-top">
          <div className="easy-model-title">
            <b>{activePayload?.report.headline ?? (cmp.error || strings.common.loading)}</b>
          </div>
          <div className="easy-score-group">
            {stdPayload && stdPayload.report.verdict !== "insufficient_data" && (
              <span className="easy-score-chip">
                <span className="k">{strings.easy.scoreStandardLabel}</span>
                <span className="v">{stdPayload.report.similarityScore}</span>
                <small>/100</small>
              </span>
            )}
            {stlPayload && stlPayload.report.verdict !== "insufficient_data" && (
              <span className="easy-score-chip">
                <span className="k">{strings.easy.scoreStealthLabel}</span>
                <span className="v">{stlPayload.report.similarityScore}</span>
                <small>/100</small>
              </span>
            )}
          </div>
        </div>

        {activePayload && (
          <p className="easy-model-desc">{activePayload.report.summary}</p>
        )}
        {cmp.error && (
          <p className="field-err">
            {activePayload
              ? locale === "zh-CN"
                ? `补充轮次失败：${cmp.error}`
                : `Follow-up round failed: ${cmp.error}`
              : cmp.error}
          </p>
        )}

        <div className="easy-model-actions">
          {stdPayload && (
            <button
              type="button"
              className="btn sm"
              onClick={() => onOpenCompareInExpert(stdPayload, "standard")}
            >
              {stlPayload ? strings.easy.openStandardInExpertBtn : strings.easy.openInExpertBtn}
            </button>
          )}
          {stlPayload && (
            <button
              type="button"
              className="btn sm"
              onClick={() => onOpenCompareInExpert(stlPayload, "stealth")}
            >
              {strings.easy.openStealthInExpertBtn}
            </button>
          )}
        </div>
      </div>
    );
  };

  const completedModels = modelOutcomes.filter(
    (m) => m.status !== "failed" && m.status !== "insufficient_data"
  );
  const insufficientCount = modelOutcomes.filter((m) => m.status === "insufficient_data").length;
  const matches = completedModels.filter((m) => m.status === "verified_match");
  const limitedCount = matches.filter(hasLimitedCoverage).length;
  const screenCount = matches.filter(m => isQuickScreen(m) && !hasLimitedCoverage(m)).length;
  const referenceCount = matches.filter(isReferenceMatch).length;
  const singleReference = referenceCount === 1 && modelOutcomes.length === 1;
  const matchCount = matches.length - screenCount - limitedCount - referenceCount;
  const promptOffsetCount = completedModels.filter(
    (m) => m.status === "base_match_with_prompt_offset"
  ).length;
  const mismatchCount = completedModels.filter(
    (m) =>
      m.status === "mismatch_confirmed" ||
      m.status === "mismatch_unattributed" ||
      m.status === "suspected_anti_probe"
  ).length;
  const failedCount = modelOutcomes.filter((m) => m.status === "failed").length;
  const failedOutcomes = modelOutcomes.filter((m) => m.status === "failed" && m.error);

  const sortedOutcomes = useMemo(
    () =>
      [...modelOutcomes].sort(
        (a, b) => STATUS_SEVERITY[a.status] - STATUS_SEVERITY[b.status]
      ),
    [modelOutcomes]
  );

  const uniqueDescribedWeights = useMemo(() => {
    const byId = new Map<string, DescribedWeightCandidate>();
    for (const o of modelOutcomes) {
      const rep = primaryPayloadOf(o)?.report;
      const w = resolveDescribedWeight(rep, locale);
      if (w && !byId.has(w.modelId)) {
        byId.set(w.modelId, w);
      }
    }
    return [...byId.values()];
  }, [modelOutcomes, locale]);

  const siteTone: Tone = useMemo(() => {
    if (modelOutcomes.length === 0) return "info";
    if (mismatchCount > 0) return "bad";
    if (
      failedCount > 0 ||
      (insufficientCount > 0 && completedModels.length > 0) ||
      modelOutcomes.some((m) => statusTone(m.status) === "warn")
    ) {
      return "warn";
    }
    if (completedModels.length === 0) return "info";
    return "ok";
  }, [modelOutcomes, completedModels.length, mismatchCount, failedCount, insufficientCount]);

  const coverTone = limitedCount > 0 && siteTone === "ok" ? "warn" : siteTone;
  const siteVerdict = useMemo(() => {
    const n = modelOutcomes.length;
    if (n === 0) return null;
    const warn = modelOutcomes.filter((m) => statusTone(m.status) === "warn").length;
    const stage1MismatchPlans = modelOutcomes
      .filter((m) => m.status === "mismatch_confirmed" || m.status === "mismatch_unattributed")
      .map((m) => primaryPayloadOf(m)?.report)
      .filter((rep): rep is NonNullable<typeof rep> => Boolean(rep && rep.stageUsed === "stage1"));
    const hasUnconfirmedStage1Mismatch = stage1MismatchPlans.length > 0;
    const stage2Rec = stage1MismatchPlans.find((r) => r.recommendedStage2)?.recommendedStage2;
    if (mismatchCount > 0) {
      const s2ActionText =
        stage2Rec && stage2Rec.mode === "independent"
          ? locale === "zh-CN"
            ? `独立复核（+${stage2Rec.calls} 题）`
            : `an independent re-check (+${stage2Rec.calls} calls)`
          : stage2Rec
            ? locale === "zh-CN"
              ? `加测复核（+${stage2Rec.calls} 题）`
              : `a re-check (+${stage2Rec.calls} calls)`
            : locale === "zh-CN"
              ? "独立复核"
              : "an independent re-check";
      return {
        badge: locale === "zh-CN" ? "发现不符或异常" : "Mismatch or anomaly found",
        lede:
          locale === "zh-CN"
            ? `共检测 ${n} 个模型，其中 ${mismatchCount} 个与对照不符或存在异常${failedCount > 0 ? `，${failedCount} 个请求失败` : ""}${insufficientCount > 0 ? `，${insufficientCount} 个有效采样不足` : ""}。`
            : `${mismatchCount} of ${n} checked model(s) mismatched or flagged${failedCount > 0 ? `, ${failedCount} failed` : ""}${insufficientCount > 0 ? `, ${insufficientCount} had insufficient samples` : ""}.`,
        note: hasUnconfirmedStage1Mismatch
          ? isDemoReplay
            ? locale === "zh-CN"
              ? `当前为免 Key 离线演示初筛，可在专业模式点击「${stage2Rec && stage2Rec.mode === "independent" ? `回放独立复核 (+${stage2Rec.calls} 题)` : `回放追加 ${stage2Rec?.calls ?? 30} 题`}」体验离线复核流程。`
              : `This is an offline zero-key demo screen; open Expert Mode and click "${stage2Rec && stage2Rec.mode === "independent" ? `Replay independent (+${stage2Rec.calls})` : `Replay append (+${stage2Rec?.calls ?? 30})`}" to replay Stage 2 offline.`
            : locale === "zh-CN"
              ? `部分结果仅基于初筛样本，建议在专业模式执行${s2ActionText}后再做停用或切换决策。`
              : `Some findings are from initial screening only; run ${s2ActionText} in Expert Mode before taking action.`
          : locale === "zh-CN"
            ? `建议核对后停用或切换异常模型，并导出报告留作凭证${failedCount > 0 ? "；请求失败的模型请检查密钥或接口后重试" : ""}。`
            : `Consider pausing or switching affected models and saving the exported report${failedCount > 0 ? "; check credentials or endpoint settings to retry failed models" : ""}.`,
      };
    }
    if (failedCount > 0 && completedModels.length === 0) {
      return {
        badge: locale === "zh-CN" ? "连接或接口请求失败" : "Connection or API request failed",
        lede:
          locale === "zh-CN"
            ? `共计划检测 ${n} 个模型，其中 ${failedCount} 个因接口报错未能取得模型响应${insufficientCount > 0 ? `，${insufficientCount} 个有效采样不足` : ""}。`
            : `${failedCount} of ${n} planned model(s) failed with an API or connection error before returning any valid response${insufficientCount > 0 ? `, and ${insufficientCount} had insufficient samples` : ""}.`,
        note:
          locale === "zh-CN"
            ? "尚未收到有效的模型响应，请先检查 API Key、接口地址、模型名称或配额后点击重试。"
            : "No valid model response was received yet. Check your API key, base URL, model ID, or quota and retry.",
      };
    }
    if (failedCount > 0) {
      return {
        badge: locale === "zh-CN" ? "部分模型请求失败" : "Some model requests failed",
        lede:
          locale === "zh-CN"
            ? `共检测 ${n} 个模型：${failedCount} 个接口调用失败，其余 ${completedModels.length} 个已完成${warn > 0 ? `（含 ${warn} 个存在迹象或盲测）` : "且均未发现不符"}${insufficientCount > 0 ? `，另有 ${insufficientCount} 个有效采样不足` : ""}。`
            : `${failedCount} of ${n} model(s) failed due to request errors; ${completedModels.length} completed${warn > 0 ? ` (${warn} with signals or blind)` : " with no mismatch"}${insufficientCount > 0 ? `, and ${insufficientCount} had insufficient samples` : ""}.`,
        note:
          locale === "zh-CN"
            ? "请检查失败模型的 API Key、权限、模型 ID 或限流配置后单独重试。"
            : "Check the API key, permissions, model ID, or rate limits for the failed models and retry.",
      };
    }
    if (siteTone === "warn") {
      if (warn === 0 && insufficientCount > 0) {
        return {
          badge: locale === "zh-CN" ? "部分模型样本不足" : "Some models had insufficient samples",
          lede:
            locale === "zh-CN"
              ? `共检测 ${n} 个模型：${completedModels.length} 个与参考样本一致，另有 ${insufficientCount} 个有效采样不足未能核验。`
              : `Checked ${n} model(s): ${completedModels.length} matched their references, and ${insufficientCount} had insufficient samples to verify.`,
          note:
            locale === "zh-CN"
              ? "请检查采样不足模型的接口稳定性、限流或参考基线覆盖后重试。"
              : "Check endpoint stability, rate limits, or baseline coverage for the insufficient model(s) and retry.",
        };
      }
      return {
        badge: locale === "zh-CN" ? "存在迹象或盲测" : "Signals or blind check",
        lede:
          locale === "zh-CN"
            ? `共检测 ${n} 个模型，其中 ${warn} 个存在迹象或仅完成盲测${insufficientCount > 0 ? `，${insufficientCount} 个有效采样不足` : ""}。`
            : `${warn} of ${n} checked model(s) showed signals or ran blind${insufficientCount > 0 ? `, ${insufficientCount} had insufficient samples` : ""}.`,
        note:
          locale === "zh-CN"
            ? "可在专业模式中进一步复核。"
            : "You can run a deeper check in Expert Mode.",
      };
    }
    if (siteTone === "info") {
      const refInsufficient = modelOutcomes.some(
        (m) => primaryPayloadOf(m)?.report.insufficientReference
      );
      if (refInsufficient) {
        return {
          badge: locale === "zh-CN" ? "参考样本不足，无法核验" : "Insufficient reference samples",
          lede:
            locale === "zh-CN"
              ? `共检测 ${n} 个模型，但对应参考基线的有效重合题目不足，无法完成核验。`
              : `Checked ${n} model(s), but the reference baseline lacks enough repeated overlapping prompts to verify.`,
          note:
            locale === "zh-CN"
              ? "请先补录该模型的参考基线样本后再重新核验。"
              : "Enroll more samples into this reference baseline before re-verifying.",
        };
      }
      return {
        badge: locale === "zh-CN" ? "有效采样不足，无法核验" : "Insufficient samples to verify",
        lede:
          locale === "zh-CN"
            ? `共计划检测 ${n} 个模型，但有效颜色响应不足，无法完成核验。`
            : `Checked ${n} model(s), but too few valid color replies were collected to verify.`,
        note:
          locale === "zh-CN"
            ? "请检查接口稳定性、限流或返回格式后重试。"
            : "Check endpoint stability, rate limits, or reply formatting before retrying.",
      };
    }
    if (limitedCount > 0) {
      return {
        badge: strings.results.limitedCoverage,
        lede: locale === "zh-CN"
          ? `有 ${limitedCount} 个模型的可比题组不足 16 组，匹配度设有上限。`
          : `${limitedCount} model(s) had fewer than 16 comparable groups. Scores are capped.`,
        note: locale === "zh-CN"
          ? "现有回答与参考相近，区分具体型号还需要更多有效样本。"
          : "Available responses resemble the reference. Similar models can still be confused.",
      };
    }
    if (screenCount > 0) {
      return {
        badge: strings.results.screeningMatch,
        lede: locale === "zh-CN"
          ? "本次回答与参考样本一致。快速初筛可能混淆相近型号。"
          : "Responses matched the references. Quick screening can confuse similar models.",
        note: locale === "zh-CN"
          ? "如需区分具体版本，建议用标准档复核。"
          : "Use Standard to check a specific version.",
      };
    }
    if (referenceCount > 0) {
      return {
        badge: strings.results.referenceMatch,
        lede: locale === "zh-CN"
          ? n === 1 ? "本次回答的颜色分布与参考样本接近。" : `${n} 个模型的回答均与各自的参考样本相符。`
          : n === 1 ? "The colors in these responses follow the reference pattern." : `Responses from all ${n} models match their references.`,
        note: locale === "zh-CN"
          ? "匹配分衡量回答的相似程度，不能换算成真品概率。"
          : "The score measures similarity. It cannot tell you the probability that a model is genuine.",
      };
    }
    return {
      badge: strings.results.referenceMatch,
      lede:
        locale === "zh-CN"
          ? n === 1
            ? "本次回答的颜色分布与参考样本接近。"
            : `${n} 个模型的回答均与各自的参考样本相符${insufficientCount > 0 ? `（另有 ${insufficientCount} 个样本不足）` : ""}。`
          : n === 1
            ? "The colors in these responses follow the reference pattern."
            : `Responses from all ${n} model(s) match their references${insufficientCount > 0 ? ` (${insufficientCount} insufficient)` : ""}.`,
      note:
        locale === "zh-CN"
          ? "匹配分衡量回答的相似程度，不能换算成真品概率。"
          : "The score measures similarity. It cannot tell you the probability that a model is genuine.",
    };
  }, [modelOutcomes, siteTone, locale, insufficientCount, mismatchCount, failedCount, completedModels.length, isDemoReplay, limitedCount, screenCount, referenceCount, strings.results.referenceMatch, strings.results.screeningMatch, strings.results.limitedCoverage]);

  /** Running ledger: every planned model with its live state (done / running / queued). */
  const ledger = useMemo(() => {
    if (!plannedModelIds || plannedModelIds.length === 0) return null;
    const doneById = new Map(modelOutcomes.map((m) => [m.requestModelId, m]));
    const inText = plannedModelIds
      .filter((id) => !doneById.has(id) && progressText.includes(id))
      .sort((a, b) => b.length - a.length);
    const runningId = inText[0] ?? null;
    const doneCalls = modelOutcomes.reduce(
      (sum, m) => sum + (plannedCallsById?.[m.requestModelId] ?? m.plan.estimatedCalls),
      0
    );
    const activeTotal = runningId ? (plannedCallsById?.[runningId] ?? 0) : 0;
    const activeCurrent = Math.max(
      0,
      Math.min(activeTotal > 0 ? activeTotal : 1, progressCurrent - doneCalls)
    );
    return plannedModelIds.map((id) => {
      const outcome = doneById.get(id);
      if (outcome) return { id, state: "done" as const, outcome };
      if (id === runningId) {
        return {
          id,
          state: "running" as const,
          current: activeCurrent,
          total: activeTotal,
        };
      }
      return { id, state: "queued" as const };
    });
  }, [plannedModelIds, plannedCallsById, modelOutcomes, progressText, progressCurrent]);

  const renderLedger = () => {
    if (!ledger || ledger.length <= 1) return null;
    return (
      <div className="easy-ledger">
        {ledger.map((row) => {
          if (row.state === "done" && row.outcome) {
            const tone = outcomeTone(row.outcome);
            const score = scoreOf(row.outcome);
            return (
              <div key={row.id} className="easy-ledger-row is-done">
                <span className={`lg-st vdot ${tone}`} aria-hidden="true" />
                <span>
                  <span className="id">{row.id}</span>
                  <span className="lg-sub">{statusLabel(row.outcome, strings)}</span>
                </span>
                <span className="lg-end">
                  {score !== null && (
                    <span className="easy-score-chip">
                      {isQuickScreen(row.outcome) && <span className="k">{strings.results.screeningLabel}</span>}
                      <span className="v">{score}</span>
                      <small>/100</small>
                    </span>
                  )}
                </span>
              </div>
            );
          }
          if (row.state === "running") {
            const width =
              row.total > 0 ? Math.min(100, Math.round((row.current / row.total) * 100)) : 0;
            return (
              <div key={row.id} className="easy-ledger-row is-running">
                <span className="lg-st is-live" aria-hidden="true" />
                <span>
                  <span className="id">{row.id}</span>
                  <span className="lg-sub">{strings.probing.running}</span>
                </span>
                <span className="lg-end">
                  <span className="prog-track lg-prog" aria-hidden="true">
                    <span className="prog-fill" style={{ width: `${width}%` }} />
                  </span>
                  {row.total > 0 && (
                    <span className="lg-n">
                      {row.current} / {row.total}
                    </span>
                  )}
                </span>
              </div>
            );
          }
          return (
            <div key={row.id} className="easy-ledger-row is-queued">
              <span className="lg-st" aria-hidden="true" />
              <span>
                <span className="id">{row.id}</span>
              </span>
              <span className="lg-end">
                <span className="lg-wells" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const isEmpty = !running && modelOutcomes.length === 0 && !compareOutcome;
  const hasAnyResults = modelOutcomes.length > 0 || Boolean(compareOutcome);

  return (
    <div className="easy-report">
      {running && (
        <section className="easy-progress-card" role="status" aria-live="polite">
          <div className="easy-progress-head">
            <b>{progressText || strings.probing.running}</b>
            <button type="button" className="btn sm danger" onClick={onAbort}>
              {strings.easy.abortBtn}
            </button>
          </div>
          <div className="prog-track">
            <div className="prog-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="mono easy-progress-num">
            {progressCurrent} / {progressTotal} ({pct}%)
          </div>
          {renderLedger()}
        </section>
      )}

      {aborted && !running && !isEmpty && (
        <div className="notice-bar is-warn" role="status">
          <span>{strings.easy.abortedNotice}</span>
        </div>
      )}

      {!running && failedOutcomes.length > 0 && (
        <div className="notice-bar is-error" role="alert">
          <span>
            <b>{strings.common.errorPrefix}</b>
            {failedOutcomes[0].error}
          </span>
          <button
            type="button"
            className="btn sm"
            onClick={() => onRetryModel(failedOutcomes[0].requestModelId)}
          >
            {strings.easy.retryModelBtn}
          </button>
        </div>
      )}

      {isEmpty ? (
        <section className="easy-panel">
          <div className="empty">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m16.5 16.5 4 4" strokeLinecap="round" />
            </svg>
            <p>
              {aborted
                ? strings.easy.abortedEmptyNotice
                : strings.easy.budgetSelectPrompt}
            </p>
            {onBack && (
              <button type="button" className="btn" onClick={onBack}>
                {strings.easy.navBack}
              </button>
            )}
          </div>
        </section>
      ) : hasAnyResults ? (
        <div className="easy-report-body">
          {!hideHeader && (
            <div className="easy-report-header">
              <div>
                <h2>{strings.easy.reportTitle}</h2>
              </div>

              <div className="easy-report-btns">
                {!running && (modelOutcomes.length > 0 || compareOutcome) && (
                  <button type="button" className="btn" onClick={onExportJson}>
                    {strings.easy.exportSiteJsonBtn}
                  </button>
                )}
                {!running && (
                  <button type="button" className="btn primary" onClick={onRestart}>
                    {strings.easy.restartBtn}
                  </button>
                )}
              </div>
            </div>
          )}

          {scenario !== "compare_two" && siteVerdict && (
            <section className={`easy-verdict is-${coverTone}`}>
              <div>
                <span className={`badge ${coverTone}`}>{siteVerdict.badge}</span>
                <p className="easy-verdict-lede">{siteVerdict.lede}</p>
                <p className="easy-verdict-note">{siteVerdict.note}</p>
                {!singleReference && (
                  <div className="easy-summary-pills">
                    {limitedCount > 0 && (
                      <span className="easy-pill is-warn">
                        {strings.results.limitedCoverage}
                        <span className="n">{limitedCount}</span>
                      </span>
                    )}
                    {screenCount > 0 && (
                      <span className="easy-pill is-ok">
                        {strings.results.screeningMatch}
                        <span className="n">{screenCount}</span>
                      </span>
                    )}
                    {referenceCount + matchCount > 0 && (
                      <span className="easy-pill is-ok">
                        {strings.results.referenceMatch}
                        <span className="n">{referenceCount + matchCount}</span>
                      </span>
                    )}
                    {promptOffsetCount > 0 && (
                      <span className="easy-pill is-warn">
                        {strings.easy.statusLabels.base_match_with_prompt_offset}
                        <span className="n">{promptOffsetCount}</span>
                      </span>
                    )}
                    {mismatchCount > 0 && (
                      <span className="easy-pill is-bad">
                        {locale === "zh-CN" ? "不符或异常" : "Mismatch / Issue"}
                        <span className="n">{mismatchCount}</span>
                      </span>
                    )}
                    {failedCount > 0 && (
                      <span className="easy-pill is-warn">
                        {strings.easy.statusLabels.failed}
                        <span className="n">{failedCount}</span>
                      </span>
                    )}
                    {insufficientCount > 0 && (
                      <span className="easy-pill">
                        {strings.easy.statusLabels.insufficient_data}
                        <span className="n">{insufficientCount}</span>
                      </span>
                    )}
                    {uniqueDescribedWeights.map((w) => (
                      <WeightInfoPill key={w.modelId} candidate={w} locale={locale} />
                    ))}
                  </div>
                )}
                {singleReference && uniqueDescribedWeights.length > 0 && (
                  <div className="easy-summary-pills">
                    {uniqueDescribedWeights.map((w) => (
                      <WeightInfoPill key={w.modelId} candidate={w} locale={locale} />
                    ))}
                  </div>
                )}
              </div>

              <ol className="cover-index" aria-label={strings.easy.coverIndexLabel}>
                {sortedOutcomes.map((o, i) => {
                  const { vendor, shortName } = splitModelId(o.requestModelId);
                  const score = scoreOf(o);
                  return (
                    <li key={o.requestModelId}>
                      <a href={`#easy-model-${o.requestModelId}`} className={singleReference ? "single-reference" : undefined}>
                        <span className="no">{String(i + 1).padStart(2, "0")}</span>
                        <span className="id">
                          {vendor && <span className="vp">{vendor}/</span>}
                          {shortName}
                        </span>
                        <span className="hl">
                          {coverHeadlineOf(o, locale)}
                        </span>
                        {!singleReference && (
                          <span className={`easy-pill is-${outcomeTone(o)}`}>
                            {statusLabel(o, strings)}
                          </span>
                        )}
                        <span className="sc">
                          {score ?? "—"}
                          <small>/100</small>
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {evaluation.checklist.length > 0 && (
            <div className="easy-subsec">
              <h3>{strings.easy.checklistTitle}</h3>
              <div className="easy-checklist grid-2">
                {evaluation.checklist.map((item) => {
                  const isCheckingClear = running && item.status === "clear";
                  const referenceOnly = item.status === "clear" && (item.id === "cheap_swap" || item.id === "unsure") &&
                    referenceCount > 0 && referenceCount === completedModels.length;
                  const tone = checkTone(item.status);
                  return (
                    <div
                      key={item.id}
                      className={`easy-check-item${tone === "info" ? " is-note" : ""}`}
                    >
                      <div className="easy-check-head">
                        <b>{item.title}</b>
                        <span className={isCheckingClear ? "easy-pill" : `easy-pill is-${tone}`}>
                          {isCheckingClear
                            ? strings.easy.checkingClearLabel
                            : referenceOnly
                              ? strings.results.referenceMatch
                              : strings.easy.checkStatusLabels[item.status]}
                        </span>
                      </div>
                      <p>{item.summary}</p>
                      {item.note && !isCheckingClear && (
                        <div className="easy-caveat">{item.note}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {evaluation.accessNotes.length > 0 && (
            <div className="easy-subsec">
              <h3>{strings.easy.accessNotesTitle}</h3>
              <div className="easy-checklist">
                {evaluation.accessNotes.map((note) => (
                  <div key={note.code} className="easy-check-item is-note">
                    <div className="easy-check-head">
                      <b>
                        <i className="easy-note-ico" aria-hidden="true" />
                        {note.title}
                      </b>
                      <span className="mono easy-inline-hint">
                        {note.affectedModels.join(", ")}
                      </span>
                    </div>
                    <p>{note.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {scenario === "compare_two" && compareOutcome && (
            <div className="easy-subsec">
              <h3>{strings.tabs.compare}</h3>
              {renderCompareCard(compareOutcome)}
            </div>
          )}

          {scenario !== "compare_two" && modelOutcomes.length > 0 && (
            <div className="easy-subsec">
              <h3>{strings.easy.modelsSectionTitle}</h3>
              <div className="easy-models-stack">
                {modelOutcomes.map((outcome) => {
                  const tone = outcomeTone(outcome);
                  const stdRep = outcome.standardResult?.report;
                  const stlRep = outcome.stealthResult?.report;
                  const singleScore = stdRep && (!stlRep || stlRep.insufficientData) &&
                    (!outcome.jointResult || outcome.jointResult.report.insufficientData) &&
                    outcome.compositeScore === stdRep.matchScore;
                  const primaryPayload = primaryPayloadOf(outcome);
                  const describedWeight = resolveDescribedWeight(primaryPayload?.report, locale);
                  const isExpanded = Boolean(expandedIds[outcome.requestModelId]);
                  const isFailed = outcome.status === "failed";
                  return (
                    <article
                      key={outcome.requestModelId}
                      id={`easy-model-${outcome.requestModelId}`}
                      className={`easy-model-card${isExpanded ? " is-open" : ""}${
                        isFailed ? " is-failed" : ""
                      }`}
                    >
                      <div className="easy-model-top">
                        <div className="easy-model-title">
                          <span className={`vdot ${tone}`} aria-hidden="true" />
                          <b className="mono">{outcome.requestModelId}</b>
                          <span className={`easy-pill is-${tone}`}>
                            {statusLabel(outcome, strings)}
                          </span>
                          {describedWeight && (
                            <WeightInfoPill candidate={describedWeight} locale={locale} />
                          )}
                        </div>
                        <div className="easy-score-group">
                          {typeof outcome.compositeScore === "number" &&
                            outcome.status !== "insufficient_data" &&
                            outcome.status !== "failed" && (
                              <span className={`easy-score-chip is-primary is-${tone}`}>
                                <span className="k">{isQuickScreen(outcome) ? strings.results.screeningLabel
                                  : singleScore ? strings.results.matchScoreLabel : strings.easy.scoreCompositeLabel}</span>
                                <span className="v">{outcome.compositeScore}</span>
                                <small>/100</small>
                              </span>
                            )}
                          {stdRep && !stdRep.insufficientData && !singleScore && (!isQuickScreen(outcome) || outcome.compositeScore == null) && (
                            <span className="easy-score-chip">
                              <span className="k">{strings.easy.scoreStandardLabel}</span>
                              <span className="v">{stdRep.matchScore}</span>
                              <small>/100</small>
                            </span>
                          )}
                          {stlRep && !stlRep.insufficientData && (
                            <span className="easy-score-chip">
                              <span className="k">{strings.easy.scoreStealthLabel}</span>
                              <span className="v">{stlRep.matchScore}</span>
                              <small>/100</small>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="easy-model-headline">{outcome.headline}</div>
                      <p className="easy-model-desc">{outcome.explanation}</p>
                      {hasRoutingChangeNotice(outcome) && (
                        <div className="easy-caveat">{strings.results.routingChangeNotice}</div>
                      )}
                      {outcome.scoreBreakdown &&
                        outcome.status !== "insufficient_data" &&
                        outcome.status !== "failed" && (
                          <ScoreBreakdownStrip
                            breakdown={outcome.scoreBreakdown}
                            baseLabel={strings.results.scoreBaseLabel}
                            isMatch={outcome.status === "verified_match"}
                          />
                        )}

                      <div className="easy-model-actions">
                        {primaryPayload && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => toggleExpand(outcome.requestModelId)}
                            aria-expanded={isExpanded}
                          >
                            {isExpanded
                              ? strings.easy.collapseEvidenceBtn
                              : strings.easy.expandEvidenceBtn}
                          </button>
                        )}

                        {outcome.standardResult && outcome.stealthResult ? (
                          <>
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => onOpenAuditInExpert(outcome, "standard")}
                            >
                              {strings.easy.openStandardInExpertBtn}
                            </button>
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => onOpenAuditInExpert(outcome, "stealth")}
                            >
                              {strings.easy.openStealthInExpertBtn}
                            </button>
                          </>
                        ) : primaryPayload ? (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() =>
                              onOpenAuditInExpert(
                                outcome,
                                outcome.stealthResult ? "stealth" : "standard"
                              )
                            }
                          >
                            {strings.easy.openInExpertBtn}
                          </button>
                        ) : null}

                        {isFailed && !running && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => onRetryModel(outcome.requestModelId)}
                          >
                            {strings.easy.retryModelBtn}
                          </button>
                        )}
                      </div>

                      {isExpanded && primaryPayload && renderInlineEvidence(outcome, primaryPayload)}
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
