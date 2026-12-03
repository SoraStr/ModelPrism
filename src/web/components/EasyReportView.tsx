import React, { useState } from "react";
import type { Locale } from "../../core/types.js";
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
import { MatchRanking } from "./MatchRanking.js";

function statusTone(status: EasyModelStatus): "ok" | "warn" | "bad" {
  switch (status) {
    case "verified_match":
      return "ok";
    case "base_match_with_prompt_offset":
    case "blind_completed":
      return "warn";
    default:
      return "bad";
  }
}

function checkTone(status: SuspicionCheckStatus): "ok" | "warn" | "bad" {
  if (status === "clear" || status === "note") return "ok";
  if (status === "signal") return "warn";
  return "bad";
}

interface EasyReportViewProps {
  scenario: EasyScenario;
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
  onAbort: () => void;
  onRetryModel: (modelId: string) => void;
  onInspectModel: (id: string) => void;
  onOpenAuditInExpert: (outcome: EasyModelOutcome, round: "standard" | "stealth") => void;
  onOpenCompareInExpert: (payload: CompareResultPayload, round: "standard" | "stealth") => void;
  onExportJson: () => void;
  onRestart: () => void;
}

export const EasyReportView: React.FC<EasyReportViewProps> = ({
  scenario,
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
  onAbort,
  onRetryModel,
  onInspectModel,
  onOpenAuditInExpert,
  onOpenCompareInExpert,
  onExportJson,
  onRestart,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const pct =
    progressTotal > 0 ? Math.min(100, Math.round((progressCurrent / progressTotal) * 100)) : 0;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderInlineEvidence = (payload: AuditResultPayload) => {
    const claimedId = payload.targetModelId ?? payload.report.claimedModelResolved?.modelId ?? "";
    return (
      <div className="easy-evidence-box">
        <MatchRanking
          candidates={payload.report.topCandidates}
          verdict={payload.report.verdict}
          claimedModelId={claimedId || payload.report.claimedModelInput}
          attributionTentative={
            payload.report.verdict !== "match" && payload.report.attributionConfirmed === false
          }
          attributionGate={payload.report.attributionGate}
          libraryCount={libraryCount}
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
          <div>
            <b>{activePayload?.report.headline ?? (cmp.error || strings.common.loading)}</b>
          </div>
          <div className="easy-score-group">
            {stdPayload && (
              <span className="easy-score-chip mono">
                {strings.easy.scoreStandardLabel}: {stdPayload.report.similarityScore}/100
              </span>
            )}
            {stlPayload && (
              <span className="easy-score-chip mono">
                {strings.easy.scoreStealthLabel}: {stlPayload.report.similarityScore}/100
              </span>
            )}
          </div>
        </div>

        {activePayload ? (
          <p className="easy-model-desc">{activePayload.report.summary}</p>
        ) : (
          cmp.error && <p className="field-err">{cmp.error}</p>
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

  const completedModels = modelOutcomes.filter((m) => m.status !== "failed");
  const matchCount = completedModels.filter((m) => m.status === "verified_match").length;
  const promptOffsetCount = completedModels.filter(
    (m) => m.status === "base_match_with_prompt_offset"
  ).length;
  const mismatchCount = completedModels.filter(
    (m) =>
      m.status === "mismatch_confirmed" ||
      m.status === "mismatch_unattributed" ||
      m.status === "suspected_anti_probe"
  ).length;

  return (
    <div className="easy-report">
      {running && (
        <section className="easy-progress-card" role="status" aria-live="polite">
          <div className="easy-progress-head">
            <b>{progressText || strings.probing.running}</b>
            <button type="button" className="btn sm" onClick={onAbort}>
              {strings.easy.abortBtn}
            </button>
          </div>
          <div className="prog-track">
            <div className="prog-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="mono easy-progress-num">
            {progressCurrent} / {progressTotal} ({pct}%)
          </div>
        </section>
      )}

      {aborted && !running && (
        <div className="easy-notice-warn" role="status">
          {strings.easy.abortedNotice}
        </div>
      )}

      <section className="easy-panel">
        <div className="easy-report-header">
          <div>
            <h2>{strings.easy.reportTitle}</h2>
            {scenario !== "compare_two" && modelOutcomes.length > 0 && (
              <div className="easy-summary-pills">
                <span className="easy-pill is-ok">
                  {strings.easy.statusLabels.verified_match}: {matchCount}
                </span>
                {promptOffsetCount > 0 && (
                  <span className="easy-pill is-warn">
                    {strings.easy.statusLabels.base_match_with_prompt_offset}: {promptOffsetCount}
                  </span>
                )}
                {mismatchCount > 0 && (
                  <span className="easy-pill is-bad">
                    {locale === "zh-CN" ? "不符或异常" : "Mismatch / Issue"}: {mismatchCount}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="easy-report-btns">
            {!running && (completedModels.length > 0 || compareOutcome) && (
              <button type="button" className="btn" onClick={onExportJson}>
                {strings.easy.exportSiteJsonBtn}
              </button>
            )}
            <button type="button" className="btn primary" disabled={running} onClick={onRestart}>
              {strings.easy.restartBtn}
            </button>
          </div>
        </div>

        {evaluation.checklist.length > 0 && (
          <div className="easy-subsec">
            <h3>{strings.easy.checklistTitle}</h3>
            <div className="easy-checklist">
              {evaluation.checklist.map((item) => {
                const isCheckingClear = running && item.status === "clear";
                return (
                  <div key={item.id} className="easy-check-item">
                    <div className="easy-check-head">
                      <b>{item.title}</b>
                      <span
                        className={
                          isCheckingClear
                            ? "easy-pill"
                            : `easy-pill is-${checkTone(item.status)}`
                        }
                      >
                        {isCheckingClear
                          ? strings.easy.checkingClearLabel
                          : strings.easy.checkStatusLabels[item.status]}
                      </span>
                    </div>
                    <p>{item.summary}</p>
                    {item.note && <div className="easy-caveat">{item.note}</div>}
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
                <div key={note.code} className="easy-check-item">
                  <div className="easy-check-head">
                    <b>{note.title}</b>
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
                const tone = statusTone(outcome.status);
                const stdRep = outcome.standardResult?.report;
                const stlRep = outcome.stealthResult?.report;
                const hasLargeInj = [
                  ...(stdRep?.anomalies ?? []),
                  ...(stlRep?.anomalies ?? []),
                ].some((a) => a.code === "injected_system_prompt");
                const primaryPayload =
                  outcome.status === "base_match_with_prompt_offset" ||
                  outcome.status === "suspected_anti_probe"
                    ? outcome.stealthResult ?? outcome.standardResult
                    : (!hasLargeInj && outcome.jointResult) ||
                      (hasLargeInj
                        ? outcome.stealthResult ?? outcome.standardResult
                        : outcome.standardResult ?? outcome.stealthResult);
                const isExpanded = Boolean(expandedIds[outcome.requestModelId]);
                return (
                  <article key={outcome.requestModelId} className="easy-model-card">
                    <div className="easy-model-top">
                      <div className="easy-model-title">
                        <span className={`vdot ${tone}`} />
                        <b className="mono">{outcome.requestModelId}</b>
                        <span className={`easy-pill is-${tone}`}>
                          {strings.easy.statusLabels[outcome.status]}
                        </span>
                      </div>
                      <div className="easy-score-group">
                        {stdRep && (
                          <span className="easy-score-chip mono">
                            {strings.easy.scoreStandardLabel}: {stdRep.matchScore}/100
                          </span>
                        )}
                        {stlRep && (
                          <span className="easy-score-chip mono">
                            {strings.easy.scoreStealthLabel}: {stlRep.matchScore}/100
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="easy-model-headline">{outcome.headline}</div>
                    <p className="easy-model-desc">{outcome.explanation}</p>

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

                      {outcome.status === "failed" && !running && (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => onRetryModel(outcome.requestModelId)}
                        >
                          {strings.easy.retryModelBtn}
                        </button>
                      )}
                    </div>

                    {isExpanded && primaryPayload && renderInlineEvidence(primaryPayload)}
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
