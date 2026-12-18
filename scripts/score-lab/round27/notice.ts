import type { ProbeSample, VerificationReport } from "../../../src/core/index.js";
import { evaluateSuspicionChecklist, synthesizeModelOutcome } from "../../../src/web/easy/planBuilder.js";

// Offline only. A change of channel can coexist with a reference match.
// Never request another batch, change the score or assert a model swap.
export function observe(report: VerificationReport, samples: ProbeSample[]) {
  const id = report.claimedModelResolved!.modelId;
  const outcome = synthesizeModelOutcome({
    plan: { requestModelId: id, claimedModelId: id, blindOnly: false, hasImplicitCanary: false,
      primaryPreset: "standard", includeStealth: false, autoStage2: true, estimatedCalls: 60 },
    standardResult: { report, samples, referencePointsByCell: {}, queryPointsByCell: {} },
    locale: "zh-CN",
  });
  const matched = report.verdict === "match" && outcome.status === "verified_match" && !report.insufficientData;
  const split = report.anomalies.find((a) => a.code === "mixed_upstream_telemetry");
  const tokenOnly = !split && report.anomalies.some((a) => a.code === "input_token_variance");
  const notice = matched && !!split;
  // These are separate user choices. A generic signal may be about something
  // else; only count an explicit mention if the actual routing title is shown.
  const check = (id: "unsure" | "mixed_routing") => evaluateSuspicionChecklist({
    scenario: "third_party_relay", suspicions: [id], modelOutcomes: [outcome], locale: "zh-CN",
  }).checklist[0];
  const general = notice ? check("unsure") : null;
  return {
    matched, high: matched && outcome.compositeScore! >= 90, notice,
    varianceOnly: matched && tokenOnly,
    generalSignal: general?.status === "signal",
    generalNamesSplit: !!general && !!split && general.summary.includes(split.title),
    routingSignal: notice && check("mixed_routing").status === "signal",
    alreadyRechecking: notice && report.recommendStage2,
  };
}
