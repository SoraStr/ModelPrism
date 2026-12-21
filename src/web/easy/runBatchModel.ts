import type {
  ApiProtocol,
  Locale,
  ProbePreset,
  ProbeSample,
  ReasoningMode,
  TransportMode,
} from "../../core/types.js";
import { resolveStage2Preset } from "../../core/prompts.js";
import { reanalyzeVerify, runAuditStream } from "../api.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { AuditResultPayload, LibraryModelSummary } from "../types.js";
import { rgb255ToHex } from "../utils/color.js";
import { classifyDiscoveredModels } from "./modelDiscovery.js";
import {
  MAX_EASY_BATCH_MODELS,
  estimatePresetCalls,
  synthesizeModelOutcome,
} from "./planBuilder.js";
import type { EasyAuditPlan, EasyModelOutcome, EasyModelPlan } from "./types.js";

/**
 * Build a multi-model batch scan plan honoring the user's selected preset & options
 * directly inside the unified Single Endpoint Check card.
 */
export function buildUnifiedBatchPlan(params: {
  selectedModels: readonly string[];
  libraryModels: readonly LibraryModelSummary[];
  preset: ProbePreset;
  autoStage2: boolean;
  includeStealthExtra: boolean;
}): EasyAuditPlan {
  const uniqueModels: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.selectedModels) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    uniqueModels.push(clean);
    if (uniqueModels.length >= MAX_EASY_BATCH_MODELS) break;
  }

  const classified = classifyDiscoveredModels(uniqueModels, params.libraryModels);
  const byId = new Map(classified.map((c) => [c.id, c]));

  const models: EasyModelPlan[] = uniqueModels.map((modelId) => {
    const meta = byId.get(modelId);
    const claimedModelId = meta?.claimedModelId ?? null;
    const blindOnly = claimedModelId === null;
    const hasImplicitCanary = Boolean(meta?.hasImplicitCanary);

    let primaryPreset: ProbePreset = params.preset;
    let includeStealth = false;
    let stealthSkippedReason: "missing_baseline" | "unlisted_model" | undefined;

    if (params.preset === "stealth") {
      if (blindOnly) {
        primaryPreset = "standard";
        stealthSkippedReason = "unlisted_model";
      } else if (!hasImplicitCanary) {
        primaryPreset = "standard";
        stealthSkippedReason = "missing_baseline";
      }
    } else if (params.includeStealthExtra) {
      if (blindOnly) {
        stealthSkippedReason = "unlisted_model";
      } else if (hasImplicitCanary) {
        includeStealth = true;
      } else {
        stealthSkippedReason = "missing_baseline";
      }
    }

    const autoStage2 =
      params.autoStage2 && !blindOnly && primaryPreset !== "deep" && primaryPreset !== "stealth";

    const estimatedCalls =
      estimatePresetCalls(primaryPreset) + (includeStealth ? estimatePresetCalls("stealth") : 0);

    return {
      requestModelId: modelId,
      claimedModelId,
      blindOnly,
      hasImplicitCanary,
      primaryPreset,
      includeStealth,
      autoStage2,
      ...(stealthSkippedReason ? { stealthSkippedReason } : {}),
      estimatedCalls,
    };
  });

  const totalEstimatedCalls = models.reduce((acc, m) => acc + m.estimatedCalls, 0);
  const anyStealthSkipped = models.some((m) => Boolean(m.stealthSkippedReason));
  return { models, totalEstimatedCalls, anyStealthSkipped };
}

export interface ExecuteBatchModelParams {
  plan: EasyModelPlan;
  index: number;
  totalModels: number;
  baseUrl: string;
  apiKey?: string;
  protocol: ApiProtocol;
  accountId?: string;
  foldSystemIntoUser: boolean;
  reasoningMode?: ReasoningMode;
  extraHeaders?: Record<string, string>;
  transport: TransportMode;
  concurrency: number;
  locale: Locale;
  strings: WebStrings;
  signal: AbortSignal;
  isCurrent: () => boolean;
  onProgressText: (text: string) => void;
  onAddTotalCalls: (extra: number, modelId: string) => void;
  onSampleTick: (delta: number, sample?: ProbeSample) => void;
  onFinalizeModelTicks: (modelId: string, ticks: number) => void;
  onSwatches: (swatches: string[]) => void;
}

export async function executeBatchModelPlan(
  p: ExecuteBatchModelParams
): Promise<EasyModelOutcome> {
  const swatches: string[] = [];
  let modelTicks = 0;

  const onStepProgress = (delta: number, sample?: ProbeSample) => {
    if (!p.isCurrent()) return;
    modelTicks += delta;
    p.onSampleTick(delta, sample);
    if (sample?.parsed?.status === "valid" && sample.parsed.rgb) {
      swatches.push(sample.parsed.canonical_hex ?? rgb255ToHex(sample.parsed.rgb));
      p.onSwatches([...swatches]);
    }
  };

  const runSingleRound = async (round: {
    preset: ProbePreset;
    stage2Mode?: "independent" | "append";
    previousSamples?: ProbeSample[];
    previousRounds?: AuditResultPayload["rounds"];
    previousPlannedCalls?: number;
    previousFailedCalls?: number;
  }): Promise<AuditResultPayload> => {
    let payload: AuditResultPayload | null = null;
    let streamErr: string | null = null;
    let lastCount = 0;

    await runAuditStream(
      {
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.plan.requestModelId,
        protocol: p.protocol,
        accountId: p.accountId,
        foldSystemIntoUser: p.foldSystemIntoUser,
        reasoningMode: p.reasoningMode,
        preset: round.preset,
        stage2Mode: round.stage2Mode,
        refModelId: p.plan.claimedModelId ?? undefined,
        claimedBinding: p.plan.claimedModelId ? "auto" : "manual",
        locale: p.locale,
        concurrency: p.concurrency,
        previousSamples: round.previousSamples,
        previousRounds: round.previousRounds,
        previousPlannedCalls: round.previousPlannedCalls,
        previousFailedCalls: round.previousFailedCalls,
        transport: p.transport,
        extraHeaders: p.extraHeaders,
      },
      {
        onSample: (d) => {
          const cur = d.progress?.completed ?? lastCount + 1;
          const delta = Math.max(0, cur - lastCount);
          lastCount = cur;
          onStepProgress(delta, d.sample);
        },
        onResult: (res) => {
          payload = res;
        },
        onError: (msg) => {
          streamErr = msg;
        },
      },
      p.signal
    );

    if (p.signal.aborted) {
      throw Object.assign(new Error(p.strings.common.aborted), { name: "AbortError" });
    }
    if (!payload) {
      throw new Error(streamErr || "Verification stream did not complete");
    }
    return payload;
  };

  try {
    const primaryIsStealth = p.plan.primaryPreset === "stealth";
    if (p.isCurrent()) {
      p.onProgressText(
        p.strings.easy.runningQueueProgress(
          p.index + 1,
          p.totalModels,
          p.plan.requestModelId,
          primaryIsStealth
            ? p.strings.easy.roundStealthLabel
            : p.strings.easy.roundStandardLabel
        )
      );
    }

    let primaryResult = await runSingleRound({ preset: p.plan.primaryPreset });

    if (
      p.plan.autoStage2 &&
      p.isCurrent() &&
      !p.signal.aborted &&
      !primaryResult.report.insufficientData &&
      primaryResult.report.stageUsed === "stage1" &&
      (primaryResult.report.recommendStage2 ||
        primaryResult.report.verdict === "suspicious" ||
        primaryResult.report.verdict === "mismatch")
    ) {
      const stage2Preset = resolveStage2Preset(
        p.plan.primaryPreset,
        primaryResult.samples,
        "independent"
      );
      const stage2Mode: "independent" | "append" =
        stage2Preset === "stage2_confirm" ? "independent" : "append";
      const extra = estimatePresetCalls(stage2Preset);
      p.onAddTotalCalls(extra, p.plan.requestModelId);
      primaryResult = await runSingleRound({
        preset: stage2Preset,
        stage2Mode,
        previousSamples: primaryResult.samples,
        previousRounds: primaryResult.rounds,
        previousPlannedCalls: primaryResult.report.queryStats.plannedCalls,
        previousFailedCalls: primaryResult.report.queryStats.failedCalls,
      });
    }

    let standardResult: AuditResultPayload | undefined = primaryIsStealth
      ? undefined
      : primaryResult;
    let stealthResult: AuditResultPayload | undefined = primaryIsStealth
      ? primaryResult
      : undefined;

    if (p.plan.includeStealth && !primaryIsStealth && p.isCurrent() && !p.signal.aborted) {
      p.onProgressText(
        p.strings.easy.runningQueueProgress(
          p.index + 1,
          p.totalModels,
          p.plan.requestModelId,
          p.strings.easy.roundStealthLabel
        )
      );
      stealthResult = await runSingleRound({ preset: "stealth" });
    }

    let jointResult: AuditResultPayload | undefined;
    if (standardResult && stealthResult && !p.signal.aborted) {
      try {
        const jointSamples = [...standardResult.samples, ...stealthResult.samples];
        const jointPlannedCalls =
          (standardResult.report.queryStats.plannedCalls ?? standardResult.samples.length) +
          (stealthResult.report.queryStats.plannedCalls ?? stealthResult.samples.length);
        const jointFailedCalls =
          (standardResult.report.queryStats.failedCalls ?? 0) +
          (stealthResult.report.queryStats.failedCalls ?? 0);
        const jointReanalyzed = await reanalyzeVerify({
          kind: "verify",
          samples: jointSamples,
          claimedModel: standardResult.report.claimedModelInput,
          requestModelId: p.plan.requestModelId,
          refModelId: p.plan.claimedModelId ?? undefined,
          claimedBinding: p.plan.claimedModelId ? "auto" : "manual",
          stageUsed: standardResult.report.stageUsed,
          plannedCalls: jointPlannedCalls,
          failedCalls: jointFailedCalls,
          includeClouds: true,
          locale: p.locale,
        });
        const jointReport = jointReanalyzed.report;
        jointResult = {
          report: jointReport,
          samples: jointSamples,
          referencePointsByCell: jointReanalyzed.referencePointsByCell ?? {
            ...standardResult.referencePointsByCell,
            ...stealthResult.referencePointsByCell,
          },
          queryPointsByCell: jointReanalyzed.queryPointsByCell ?? {
            ...standardResult.queryPointsByCell,
            ...stealthResult.queryPointsByCell,
          },
          cellDistancesByCell: jointReanalyzed.cellDistancesByCell ?? {
            ...(standardResult.cellDistancesByCell ?? {}),
            ...(stealthResult.cellDistancesByCell ?? {}),
          },
          ...(jointReanalyzed.topCandidatePointsByCell
            ? { topCandidatePointsByCell: jointReanalyzed.topCandidatePointsByCell }
            : {}),
          ...(jointReanalyzed.topCandidateCellDistancesByCell
            ? {
                topCandidateCellDistancesByCell:
                  jointReanalyzed.topCandidateCellDistancesByCell,
              }
            : {}),
          targetModelId:
            jointReanalyzed.targetModelId ??
            jointReport.claimedModelResolved?.modelId ??
            jointReport.topCandidate?.modelId ??
            null,
          usageSummary: {
            inputTokens:
              (standardResult.usageSummary?.inputTokens ?? 0) +
              (stealthResult.usageSummary?.inputTokens ?? 0),
            outputTokens:
              (standardResult.usageSummary?.outputTokens ?? 0) +
              (stealthResult.usageSummary?.outputTokens ?? 0),
            reasoningTokens:
              (standardResult.usageSummary?.reasoningTokens ?? 0) +
              (stealthResult.usageSummary?.reasoningTokens ?? 0),
          },
        };
      } catch {}
    }

    if (p.isCurrent()) {
      p.onFinalizeModelTicks(p.plan.requestModelId, modelTicks);
    }

    return synthesizeModelOutcome({
      plan: p.plan,
      standardResult,
      stealthResult,
      jointResult,
      locale: p.locale,
    });
  } catch (err) {
    if (p.isCurrent()) {
      p.onFinalizeModelTicks(p.plan.requestModelId, modelTicks);
    }
    const msg = err instanceof Error ? err.message : String(err);
    return synthesizeModelOutcome({
      plan: p.plan,
      error: msg,
      locale: p.locale,
    });
  }
}
