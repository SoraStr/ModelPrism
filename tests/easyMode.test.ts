import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDictionary } from "../src/core/i18n.js";
import { formatBindingLabel } from "../src/core/modelBinding.js";
import type { VerificationReport } from "../src/core/types.js";
import { getLibrary, setCustomProbeFetch } from "../src/web/api.js";
import { EasyReportView } from "../src/web/components/EasyReportView.js";
import { LibraryView } from "../src/web/components/LibraryView.js";
import { ProofSheet } from "../src/web/components/ProofSheet.js";
import {
  findSiblingLibraryVariants,
  formatGroupAgentSummary,
  formatReleaseShortDate,
  formatVariantTabLabel,
  groupLibraryModelsByBase,
  pickGroupClickTarget,
  selectRecentModelGroups,
} from "../src/web/utils/libraryGroups.js";
import {
  buildModelsCandidateUrls,
  classifyDiscoveredModels,
  discoverEndpointModels,
  isLikelyNonChatModel,
  parseModelsListResponse,
  pickRecommendedModels,
} from "../src/web/easy/modelDiscovery.js";
import {
  MAX_EASY_BATCH_MODELS,
  buildEasyAuditPlan,
  buildEasyComparePlan,
  buildEasySiteExportPayload,
  evaluateSuspicionChecklist,
  synthesizeModelOutcome,
} from "../src/web/easy/planBuilder.js";
import type { EasyModelOutcome, EasyModelPlan } from "../src/web/easy/types.js";
import { getWebStrings } from "../src/web/i18n/webI18n.js";
import { RELEASE_NOTES } from "../src/web/releaseNotes.js";
import type { AuditResultPayload, CompareResultPayload, LibraryModelSummary } from "../src/web/types.js";
import {
  handleWorkerApiRequest,
  resetFallbackRateLimiterForTests,
} from "../worker/probeHandler.js";

function collectAllStrings(val: unknown): string[] {
  if (typeof val === "string") return [val];
  if (typeof val === "function") {
    const probes: unknown[][] = [
      ["modelA", "modelB", 82, 0.05, 0.1, false, false],
      ["modelA", 0.12, 0.05, "modelB", 71, 19, 84, true, false],
      ["modelA", 0.12, 0.05, 84, 0.01, false],
      [2, "40%", 1200, null],
      [2, 10, ["hex_warm|en: 90~107"]],
      [["reasonA", "reasonB"]],
    ];
    const results: string[] = [];
    for (const args of probes) {
      try {
        const sample = val(...args);
        if (typeof sample === "string") results.push(sample);
      } catch {}
    }
    return results;
  }
  if (Array.isArray(val)) return val.flatMap(collectAllStrings);
  if (val && typeof val === "object") {
    return Object.values(val).flatMap(collectAllStrings);
  }
  return [];
}

function makeFakeAuditPayload(overrides: Partial<VerificationReport>): AuditResultPayload {
  const baseReport: VerificationReport = {
    locale: "zh-CN",
    verdict: "match",
    matchScore: 92,
    headline: "与 openai/gpt-6.1-sol 一致（92/100）",
    summary: "色彩分布与基线吻合。",
    claimedModelInput: "gpt-6.1-sol",
    claimedModelResolved: null,
    topCandidate: null,
    topCandidates: [],
    sameFamilyDowngrade: false,
    recommendStage2: false,
    attributionConfirmed: true,
    stageUsed: "stage1",
    thresholdUsed: {
      protocol: "B3v3",
      metric: "u_reg_clipped",
      tauMid: 0.0725,
    },
    permutationPValue: 0.4,
    queryStats: {
      totalResponses: 30,
      validResponses: 30,
      validityRate: 1,
      activeCells: 10,
      medianHexEntropyBits: 2.1,
      medianVoxelEntropyBits: 1.8,
      medianLatencyMs: 650,
      signatureSwatches: ["#2A6F97"],
      reportedModels: ["gpt-6.1-sol"],
    },
    anomalies: [],
    ...overrides,
  };
  return {
    report: baseReport,
    samples: [],
    referencePointsByCell: {},
    queryPointsByCell: {},
  };
}

describe("HuePrintWeb Easy Mode Engine & Global Copy Invariants", () => {
  let libraryModels: LibraryModelSummary[] = [];

  beforeEach(async () => {
    resetFallbackRateLimiterForTests();
    if (libraryModels.length === 0) {
      const res = await getLibrary();
      libraryModels = res.models;
    }
  });

  afterEach(() => {
    setCustomProbeFetch(undefined);
  });

  it("enforces zero U+00B7 middle-dot policy across all modes and aligns About copy with TUI", () => {
    const zhStrings = getWebStrings("zh-CN");
    const enStrings = getWebStrings("en-US");

    for (const s of [...collectAllStrings(zhStrings), ...collectAllStrings(enStrings)]) {
      expect(s).not.toContain("·");
    }

    for (const s of collectAllStrings(RELEASE_NOTES)) {
      expect(s).not.toContain("·");
      expect(s).not.toContain("`");
    }

    const coreZh = getDictionary("zh-CN");
    for (const s of collectAllStrings(coreZh)) {
      expect(s).not.toContain("·");
    }

    for (const loc of ["zh-CN", "en-US"] as const) {
      for (const source of ["exact", "alias", "normalized", "manual", "none"] as const) {
        const label = formatBindingLabel(
          {
            requestModelId: "gpt-4o",
            claimedModelId: source === "none" ? null : "openai/gpt-4o",
            source,
            matchedAlias: source === "alias" ? "gw-gpt-4o" : undefined,
          },
          loc
        );
        expect(label).not.toContain("·");
      }
    }

    // TUI getAboutInfo parity check
    expect(zhStrings.settings.aboutTitle).toBe("关于影色舞 HuePrint");
    expect(zhStrings.settings.aboutAuthor).toBe("工具及论文作者: 琦拉铃 (kirarin@kirarin.dev)");
    expect(zhStrings.settings.aboutDoi).toBe("影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930");
    expect(zhStrings.settings.aboutLicense).toBe("本工具采用 MIT 协议。");
    expect(zhStrings.settings.aboutVersion).toBe("当前版本: v2.0.0");

    expect(enStrings.settings.aboutTitle).toBe("About HuePrint");
    expect(enStrings.settings.aboutAuthor).toBe("Tool & Paper Author: Kirarin (kirarin@kirarin.dev)");
    expect(enStrings.settings.aboutDoi).toBe("HuePrint Preprint DOI: 10.5281/zenodo.24340930");
    expect(enStrings.settings.aboutLicense).toBe("Licensed under the MIT License.");
    expect(enStrings.settings.aboutVersion).toBe("Version: v2.0.0");

    // Required Easy Mode user promises
    expect(zhStrings.easy.demoEntryLabel).toContain("演示");
    expect(zhStrings.easy.checkingClearLabel).toBe("检测中");
    expect(enStrings.easy.checkingClearLabel).toBe("Checking");
    expect(zhStrings.easy.singleSuspicions.cheap_swap.note).toContain("思考预算");
    expect(enStrings.easy.singleSuspicions.cheap_swap.note).toContain("reasoning_effort");
    expect(zhStrings.results.alignedCellsLabel(12, 16)).toBe("12/16 格贴合");
    expect(zhStrings.results.alignedCellsLabel(12, 16)).not.toContain("·");
    expect(zhStrings.results.alignedCellsHint(12, 16)).not.toContain("·");
    expect(enStrings.results.alignedCellsLabel(12, 16)).toBe("12/16 cells");
    expect(enStrings.results.alignedCellsHint(12, 16)).not.toContain("·");
  });

  it("builds deterministic audit & compare plans including Stealth fallback and batch cap", () => {
    const stealthCapable = libraryModels.find((m) => m.hasImplicitCanary)!.id;
    const standardOnly = libraryModels.find((m) => !m.hasImplicitCanary)!.id;

    // 1. Single regular suspicion -> standard 60 + autoStage2
    const p1 = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      selectedModels: [stealthCapable],
      libraryModels,
    });
    expect(p1.models[0].primaryPreset).toBe("standard");
    expect(p1.models[0].includeStealth).toBe(false);
    expect(p1.models[0].autoStage2).toBe(true);
    expect(p1.totalEstimatedCalls).toBe(60);

    // 2. mixed_routing -> standard 60 + autoStage2
    const p2 = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["mixed_routing"],
      selectedModels: [stealthCapable],
      libraryModels,
    });
    expect(p2.models[0].primaryPreset).toBe("standard");
    expect(p2.totalEstimatedCalls).toBe(60);

    // 3. prompt_injection -> Stealth dual-round when supported, skipped cleanly when missing or blind
    const p3 = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["prompt_injection", "mixed_routing"],
      selectedModels: [stealthCapable, standardOnly, "custom/unknown-model-v9"],
      libraryModels,
    });
    expect(p3.models).toHaveLength(3);
    expect(p3.models[0]).toMatchObject({
      primaryPreset: "standard",
      includeStealth: true,
      autoStage2: true,
      estimatedCalls: 92,
    });
    expect(p3.models[1]).toMatchObject({
      primaryPreset: "standard",
      includeStealth: false,
      stealthSkippedReason: "missing_baseline",
      estimatedCalls: 60,
    });
    expect(p3.models[2]).toMatchObject({
      blindOnly: true,
      includeStealth: false,
      stealthSkippedReason: "unlisted_model",
      estimatedCalls: 60,
    });
    expect(p3.anyStealthSkipped).toBe(true);
    expect(p3.totalEstimatedCalls).toBe(212);

    // 4a. Unlisted blind-test models always default to Standard (60 calls) to prevent Quick false attributions
    const pBlind = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      selectedModels: ["custom/unlisted-model-x"],
      libraryModels,
    });
    expect(pBlind.models[0]).toMatchObject({
      blindOnly: true,
      primaryPreset: "standard",
      autoStage2: false,
      estimatedCalls: 60,
    });

    // 4b. Single-model Deep upgrade vs multi-model ignoring Deep upgrade + max 6 cap
    const pDeep = buildEasyAuditPlan({
      scenario: "official_cloud",
      suspicions: ["unsure"],
      selectedModels: [stealthCapable],
      libraryModels,
      upgradeToDeep: true,
    });
    expect(pDeep.models[0].primaryPreset).toBe("deep");
    expect(pDeep.models[0].estimatedCalls).toBe(120);

    const tooMany = libraryModels.slice(0, 10).map((m) => m.id);
    const pCap = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      selectedModels: tooMany,
      libraryModels,
      upgradeToDeep: true,
    });
    expect(pCap.models).toHaveLength(MAX_EASY_BATCH_MODELS);
    expect(pCap.models[0].primaryPreset).toBe("standard"); // upgradeToDeep ignored for batch

    // 5. Compare branches (all non-stealth comparisons default to standard 60/side)
    expect(buildEasyComparePlan({ suspicions: ["different_weights"] }).totalEstimatedCalls).toBe(120);
    expect(buildEasyComparePlan({ suspicions: ["silent_drift"] }).totalEstimatedCalls).toBe(120);
    expect(buildEasyComparePlan({ suspicions: ["stealth_evasion"] }).totalEstimatedCalls).toBe(64);
    expect(
      buildEasyComparePlan({ suspicions: ["stealth_evasion", "silent_drift"] }).rounds
    ).toEqual(["standard", "stealth"]);
    // Cross-provider comparison upgrades default budget from quick (30/side) to standard (60/side, 20 prompts)
    expect(
      buildEasyComparePlan({
        suspicions: ["different_weights"],
        compareMode: "cross_provider",
      })
    ).toMatchObject({ rounds: ["standard"], callsPerSide: 60, totalEstimatedCalls: 120 });
    expect(
      buildEasyComparePlan({
        suspicions: ["stealth_evasion", "different_weights"],
        compareMode: "cross_provider",
      }).rounds
    ).toEqual(["standard", "stealth"]);
  });

  it("synthesizes dual-round cross-checks and neutral suspicion checklist accurately", () => {
    const plan: EasyModelPlan = {
      requestModelId: "gpt-6.1-sol",
      claimedModelId: "openai/gpt-6.1-sol",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "standard",
      includeStealth: true,
      autoStage2: false,
      estimatedCalls: 92,
    };

    // Case A: Standard diverged due to injected system prompt, Stealth matched -> base_match_with_prompt_offset
    const stdSkewed = makeFakeAuditPayload({
      verdict: "mismatch",
      matchScore: 42,
      attributionConfirmed: false,
      anomalies: [
        {
          code: "injected_system_prompt",
          severity: "warning",
          title: "疑似前置注入隐藏系统提示词",
          detail: "共 30 次请求消耗约 4500 input tokens",
        },
        {
          code: "mixed_upstream_telemetry",
          severity: "warning",
          title: "遥测实锤多渠道混流",
          detail: "resp_0[55] vs resp_[53]",
        },
      ],
    });
    const stlMatched = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 88,
      attributionConfirmed: true,
    });

    const baseOffsetOutcome = synthesizeModelOutcome({
      plan,
      standardResult: stdSkewed,
      stealthResult: stlMatched,
      locale: "zh-CN",
    });
    expect(baseOffsetOutcome.status).toBe("base_match_with_prompt_offset");
    expect(baseOffsetOutcome.explanation).toContain("系统提示词");

    // Case B: Suspected anti-probe (standard matches, stealth fails)
    const antiProbeOutcome = synthesizeModelOutcome({
      plan,
      standardResult: stlMatched,
      stealthResult: makeFakeAuditPayload({
        verdict: "mismatch",
        matchScore: 30,
        attributionConfirmed: true,
        attributionGate: {
          policy: "abg-core",
          mode: "stealth",
          modeCutoff: 78,
          passed: true,
          reason: "mode_cutoff",
          refMedianN: 6,
          top1ScoreU: 88,
          gap12: 12,
          excessDispersion: 0.01,
        },
      }),
      locale: "zh-CN",
    });
    expect(antiProbeOutcome.status).toBe("suspected_anti_probe");

    // Case C: Excess dispersion ABG-Core veto surfaced cleanly
    const dispOutcome = synthesizeModelOutcome({
      plan: { ...plan, requestModelId: "gpt-6-luna", includeStealth: false },
      standardResult: makeFakeAuditPayload({
        verdict: "mismatch",
        matchScore: 26,
        attributionConfirmed: false,
        attributionGate: {
          policy: "abg-core",
          mode: "deep",
          modeCutoff: 84,
          passed: false,
          reason: "excess_dispersion",
          refMedianN: 6,
          top1ScoreU: 79,
          gap12: 6,
          excessDispersion: 0.145,
        },
      }),
      locale: "zh-CN",
    });
    expect(dispOutcome.status).toBe("mismatch_unattributed");
    expect(dispOutcome.explanation).toContain("Δ=0.145");

    // Checklist: cheap_swap (no confirmed swap -> includes thinking-budget note), mixed_routing, AND neutral accessNotes even when prompt_injection was NOT selected
    const evalRes = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing"],
      modelOutcomes: [baseOffsetOutcome],
      locale: "zh-CN",
    });
    const cheapItem = evalRes.checklist.find((c) => c.id === "cheap_swap");
    const mixedItem = evalRes.checklist.find((c) => c.id === "mixed_routing");
    expect(cheapItem?.status).toBe("clear");
    expect(cheapItem?.note).toContain("思考预算");
    expect(mixedItem?.status).toBe("signal");
    expect(mixedItem?.summary).toContain("观测到");
    expect(mixedItem?.summary).toContain("尚不能");
    expect(evalRes.accessNotes.some((n) => n.code === "injected_system_prompt")).toBe(true);

    // Running checklist: clear items stay in pending wording while signals stay immediate
    const runningEmptyEvalZh = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing", "prompt_injection", "cache_replay"],
      modelOutcomes: [],
      locale: "zh-CN",
      running: true,
    });
    for (const item of runningEmptyEvalZh.checklist) {
      expect(item.status).toBe("clear");
      expect(item.summary).toBe("等待采样完成后更新。");
    }

    const runningEmptyEvalEn = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      modelOutcomes: [],
      locale: "en-US",
      running: true,
    });
    expect(runningEmptyEvalEn.checklist[0].summary).toBe("Waiting for samples to complete.");

    const runningPartialEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing"],
      modelOutcomes: [baseOffsetOutcome],
      locale: "zh-CN",
      running: true,
    });
    expect(runningPartialEval.checklist.find((c) => c.id === "cheap_swap")?.summary).toContain(
      "已完成 1 个模型，暂未发现异常"
    );
    expect(runningPartialEval.checklist.find((c) => c.id === "mixed_routing")?.status).toBe("signal");

    // Case D: Dual-round failure without injection prefers jointResult + surfaces near-neighbor clue + input_token_variance
    const tokenVarPayloadStd = makeFakeAuditPayload({
      verdict: "mismatch",
      matchScore: 34,
      headline: "与 anthropic/claude-fable-5.2 不符，核心色板接近 anthropic/claude-fable-5.1（未达硬归因门槛）",
      summary: "实测明显偏离 anthropic/claude-fable-5.2。",
      attributionConfirmed: false,
      anomalies: [
        {
          code: "input_token_variance",
          severity: "warning",
          title: "同探针输入 Token 账单跳变（疑似改写请求或多套壳混接）",
          detail: "共 4/20 个相同请求单元出现 input_tokens 上下波动（如 rgb_random|en: 90~107）。",
        },
      ],
    });
    const weakStealthPayload = makeFakeAuditPayload({
      verdict: "mismatch",
      matchScore: 46,
      headline: "与 anthropic/claude-fable-5.2 不符，指纹库无匹配基线（单模型收敛分布）",
      summary: "隐蔽模式未归因。",
      attributionConfirmed: false,
    });
    const strongJointPayload = makeFakeAuditPayload({
      verdict: "mismatch",
      matchScore: 41,
      headline: "与 anthropic/claude-fable-5.2 不符，核心色板接近 anthropic/claude-fable-5.1（未达硬归因门槛）",
      summary: "联合 36 格实测核心色板高度接近 anthropic/claude-fable-5.1（75/100，领先第 2 名 18 分）。",
      attributionConfirmed: false,
    });

    const jointOutcome = synthesizeModelOutcome({
      plan: { ...plan, requestModelId: "claude-fable-5-2", claimedModelId: "anthropic/claude-fable-5.2" },
      standardResult: tokenVarPayloadStd,
      stealthResult: weakStealthPayload,
      jointResult: strongJointPayload,
      locale: "zh-CN",
    });
    expect(jointOutcome.status).toBe("mismatch_unattributed");
    expect(jointOutcome.headline).toContain("核心色板接近 anthropic/claude-fable-5.1");
    expect(jointOutcome.explanation).toContain("联合 36 格");

    const longInput = makeFakeAuditPayload({
      ...tokenVarPayloadStd.report,
      anomalies: [{ code: "injected_system_prompt", severity: "warning",
        title: "输入 Token 数偏高", detail: "仅凭长度无法确认提示词注入，本项不扣分。" }],
    });
    const unchanged = synthesizeModelOutcome({
      plan: jointOutcome.plan,
      standardResult: longInput,
      stealthResult: weakStealthPayload,
      jointResult: strongJointPayload,
      locale: "zh-CN",
    });
    expect(unchanged.headline).toEqual(jointOutcome.headline);
    expect(unchanged.compositeScore).toBe(strongJointPayload.report.matchScore);
    expect(unchanged.status).toBe(jointOutcome.status);
    const inputNotes = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["prompt_injection"],
      modelOutcomes: [unchanged],
      locale: "zh-CN",
    });
    expect(inputNotes.accessNotes.find((a) => a.code === "injected_system_prompt")?.title)
      .toBe("输入 Token 数偏高");
    expect(inputNotes.checklist[0].summary).toContain("不扣分");
    expect(inputNotes.checklist[0].status).toBe("note");

    const single = synthesizeModelOutcome({
      plan,
      standardResult: makeFakeAuditPayload({ verdict: "match", anomalies: longInput.report.anomalies }),
      locale: "zh-CN",
    });
    const overall = evaluateSuspicionChecklist({
      scenario: "third_party_relay", suspicions: ["unsure"], modelOutcomes: [single], locale: "zh-CN",
    });
    expect(overall.checklist[0].status).toBe("clear");
    expect(overall.accessNotes[0].code).toBe("injected_system_prompt");

    const label = getDictionary("zh-CN").anomalies.awq_deployment_label;
    const awq = synthesizeModelOutcome({
      plan,
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        anomalies: [{ code: "awq_deployment_label", severity: "info", title: label.title,
          detail: label.detail("deepseek/deepseek-v3.2") }],
      }),
      locale: "zh-CN",
    });
    const labelOnly = evaluateSuspicionChecklist({
      scenario: "third_party_relay", suspicions: ["unsure"], modelOutcomes: [awq], locale: "zh-CN",
    });
    expect(labelOnly.checklist[0].status).toBe("clear");
    expect(labelOnly.accessNotes[0].code).toBe("awq_deployment_label");
    expect(labelOnly.accessNotes[0].detail).toContain("不扣分");

    // Without a joint report, prefer the standard round regardless of input length.
    const noJointOutcome = synthesizeModelOutcome({
      plan: { ...plan, requestModelId: "claude-fable-5-2", claimedModelId: "anthropic/claude-fable-5.2" },
      standardResult: tokenVarPayloadStd,
      stealthResult: weakStealthPayload,
      locale: "zh-CN",
    });
    expect(noJointOutcome.headline).toBe(tokenVarPayloadStd.report.headline);

    const tokenVarEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing", "prompt_injection"],
      modelOutcomes: [jointOutcome],
      locale: "zh-CN",
    });
    expect(tokenVarEval.checklist.find((c) => c.id === "cheap_swap")?.summary).toContain(
      "核心色板接近 anthropic/claude-fable-5.1"
    );
    expect(tokenVarEval.checklist.find((c) => c.id === "mixed_routing")?.status).toBe("signal");
    expect(tokenVarEval.checklist.find((c) => c.id === "mixed_routing")?.summary).toContain(
      "输入 Token"
    );
    expect(tokenVarEval.checklist.find((c) => c.id === "prompt_injection")?.status).toBe("signal");
    expect(tokenVarEval.checklist.find((c) => c.id === "prompt_injection")?.summary).toContain(
      "系统提示词"
    );
    expect(tokenVarEval.accessNotes.some((n) => n.code === "input_token_variance")).toBe(true);
  });
  it("reports inconclusive instead of a false all-clear when no evidence was collected", () => {
    const plan: EasyModelPlan = {
      requestModelId: "gpt-6.1-sol",
      claimedModelId: "openai/gpt-6.1-sol",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "quick",
      includeStealth: false,
      autoStage2: true,
      estimatedCalls: 30,
    };
    const failedOutcome = synthesizeModelOutcome({
      plan,
      error: "HTTP 401: unauthorized",
      locale: "zh-CN",
    });
    expect(failedOutcome.status).toBe("failed");

    // Every probe failed: no item may claim "未发现异常".
    const allFailed = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: [
        "cheap_swap",
        "mixed_routing",
        "prompt_injection",
        "cache_replay",
        "billing_overhead",
        "unsure",
      ],
      modelOutcomes: [failedOutcome],
      locale: "zh-CN",
    });
    expect(allFailed.checklist).toHaveLength(6);
    for (const item of allFailed.checklist) {
      expect(item.status).toBe("inconclusive");
      expect(item.summary).toContain("无法判断");
      expect(item.note).toBeUndefined();
    }

    const allFailedEn = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "unsure"],
      modelOutcomes: [failedOutcome],
      locale: "en-US",
    });
    for (const item of allFailedEn.checklist) {
      expect(item.status).toBe("inconclusive");
      expect(item.summary).toContain("cannot be judged");
    }

    // A run still in progress keeps the pending wording.
    const runningEmpty = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      modelOutcomes: [],
      locale: "zh-CN",
      running: true,
    });
    expect(runningEmpty.checklist[0].status).toBe("clear");

    // Blind-only run: weight items cannot be judged, sample-based items still can.
    const blindOutcome: EasyModelOutcome = {
      requestModelId: "custom/unlisted-model",
      plan: {
        ...plan,
        requestModelId: "custom/unlisted-model",
        claimedModelId: null,
        blindOnly: true,
      },
      status: "blind_completed",
      headline: "盲测完成",
      explanation: "盲测完成。",
    };
    const blindEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "unsure", "mixed_routing", "cache_replay"],
      modelOutcomes: [blindOutcome],
      locale: "zh-CN",
    });
    expect(blindEval.checklist.find((c) => c.id === "cheap_swap")?.status).toBe("inconclusive");
    expect(blindEval.checklist.find((c) => c.id === "unsure")?.status).toBe("inconclusive");
    expect(blindEval.checklist.find((c) => c.id === "mixed_routing")?.status).toBe("clear");
    expect(blindEval.checklist.find((c) => c.id === "cache_replay")?.status).toBe("clear");

    // Compare: no comparison result at all.
    const comparePlan = buildEasyComparePlan({ suspicions: ["stealth_evasion", "silent_drift"] });
    const cmpNoData = evaluateSuspicionChecklist({
      scenario: "compare_two",
      suspicions: ["different_weights", "silent_drift", "stealth_evasion"],
      modelOutcomes: [],
      compareOutcome: { plan: comparePlan, error: "HTTP 401: unauthorized" },
      locale: "zh-CN",
    });
    for (const item of cmpNoData.checklist) {
      expect(item.status).toBe("inconclusive");
      expect(item.summary).toContain("无法判断");
    }

    // Compare: the Stealth round failed, so the cross-context check cannot be judged.
    const stdOnly = {
      report: { verdict: "match", headline: "两端一致", summary: "色彩分布一致。", anomalies: [] },
    } as unknown as CompareResultPayload;
    const cmpOneRound = evaluateSuspicionChecklist({
      scenario: "compare_two",
      suspicions: ["different_weights", "stealth_evasion"],
      modelOutcomes: [],
      compareOutcome: { plan: comparePlan, standardResult: stdOnly, error: "HTTP 500" },
      locale: "zh-CN",
    });
    expect(cmpOneRound.checklist.find((c) => c.id === "different_weights")?.status).toBe("clear");
    expect(cmpOneRound.checklist.find((c) => c.id === "stealth_evasion")?.status).toBe("inconclusive");

    // Compare: verdict === "insufficient_data" must NEVER map to "clear" for any compare suspicion.
    const cmpInsufficientRes = {
      report: {
        verdict: "insufficient_data",
        headline: "有效采样不足，无法对比",
        summary: "计划调用 A 30 次 / B 30 次，仅重合 1 组，无法对比。",
        anomalies: [],
      },
    } as unknown as CompareResultPayload;
    const cmpInsufficientEval = evaluateSuspicionChecklist({
      scenario: "compare_two",
      suspicions: ["different_weights", "silent_drift", "stealth_evasion"],
      modelOutcomes: [],
      compareOutcome: {
        plan: comparePlan,
        standardResult: cmpInsufficientRes,
        stealthResult: cmpInsufficientRes,
      },
      locale: "zh-CN",
    });
    for (const item of cmpInsufficientEval.checklist) {
      expect(item.status).toBe("inconclusive");
      expect(item.summary).toContain("无法对比");
    }

    // Single-model: insufficientData stops cleanly at "insufficient_data" and propagates to checklist + export.
    const insuffPayload = makeFakeAuditPayload({
      verdict: "unknown",
      insufficientData: true,
      matchScore: 0,
      headline: "有效颜色样本不足，无法完成校验",
      summary: "计划 30 次中仅 2 次取得有效颜色（成功响应 2 次，失败 28 次，达到所需重复数的题目 0 组），无法核验。",
      queryStats: {
        plannedCalls: 30,
        failedCalls: 28,
        completedResponses: 2,
        totalResponses: 2,
        validResponses: 2,
        validityRate: 2 / 30,
        activeCells: 2,
        qualifiedCells: 0,
        medianHexEntropyBits: 0,
        medianVoxelEntropyBits: 0,
        medianLatencyMs: 500,
        signatureSwatches: ["#1D4ED8"],
        reportedModels: ["gpt-4o"],
      },
    });
    const insuffOutcome = synthesizeModelOutcome({
      plan,
      standardResult: insuffPayload,
      locale: "zh-CN",
    });
    expect(insuffOutcome.status).toBe("insufficient_data");
    expect(insuffOutcome.explanation).toContain("计划 30 次中仅 2 次取得有效颜色");

    const insuffEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing", "unsure"],
      modelOutcomes: [insuffOutcome],
      locale: "zh-CN",
    });
    for (const item of insuffEval.checklist) {
      expect(item.status).toBe("inconclusive");
      expect(item.summary).toContain("有效采样不足");
    }

    // Observation vs. confirmed cause: telemetry split + excess dispersion stays "signal" (not "confirmed").
    const bothMixedSignals = synthesizeModelOutcome({
      plan: { ...plan, includeStealth: false },
      standardResult: makeFakeAuditPayload({
        verdict: "mismatch",
        matchScore: 35,
        attributionConfirmed: false,
        attributionGate: {
          policy: "abg-core",
          mode: "standard",
          modeCutoff: 81,
          passed: false,
          reason: "excess_dispersion",
          refMedianN: 6,
          top1ScoreU: 74,
          gap12: 5,
          excessDispersion: 0.14,
        },
        anomalies: [
          {
            code: "mixed_upstream_telemetry",
            severity: "warning",
            title: "观测到多种响应特征",
            detail: "resp_0 vs resp_",
          },
          {
            code: "response_caching_suspect",
            severity: "warning",
            title: "疑似返回固定缓存",
            detail: "hex_warm|en",
          },
        ],
      }),
      locale: "zh-CN",
    });
    const obsEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["mixed_routing", "cache_replay"],
      modelOutcomes: [bothMixedSignals],
      locale: "zh-CN",
    });
    expect(obsEval.checklist.find((c) => c.id === "mixed_routing")?.status).toBe("signal");
    expect(obsEval.checklist.find((c) => c.id === "mixed_routing")?.summary).toContain("观测到");
    expect(obsEval.checklist.find((c) => c.id === "mixed_routing")?.summary).toContain("不必然");
    expect(obsEval.checklist.find((c) => c.id === "cache_replay")?.status).toBe("signal");
  });

  it("normalizes /models URLs, filters non-chat models, ranks library capabilities, and integrates with Worker relay", async () => {
    expect(buildModelsCandidateUrls("https://relay.example.com")).toEqual([
      "https://relay.example.com/v1/models",
      "https://relay.example.com/models",
    ]);
    expect(buildModelsCandidateUrls("https://relay.example.com/v1/chat/completions")).toEqual([
      "https://relay.example.com/v1/models",
      "https://relay.example.com/models",
    ]);

    expect(isLikelyNonChatModel("text-embedding-3-large")).toBe(true);
    expect(isLikelyNonChatModel("whisper-1")).toBe(true);
    expect(isLikelyNonChatModel("dall-e-3")).toBe(true);
    expect(isLikelyNonChatModel("claude-sonnet-5")).toBe(false);

    const parsed = parseModelsListResponse(
      JSON.stringify({
        data: [
          { id: "text-embedding-3-small" },
          { id: "gpt-4o" },
          { id: "gpt-4o" },
          { id: "whisper-1" },
          { id: "my-custom-lora" },
        ],
      })
    );
    expect(parsed).toEqual(["gpt-4o", "my-custom-lora"]);

    const stealthModel = libraryModels.find((m) => m.hasImplicitCanary)!;
    const classified = classifyDiscoveredModels(
      ["my-custom-lora", stealthModel.id],
      libraryModels
    );
    expect(classified[0].tier).toBe("library_stealth");
    expect(classified[1].tier).toBe("blind");
    expect(pickRecommendedModels(classified, 3)).toEqual([stealthModel.id]);

    // End-to-end discovery routed through handleWorkerApiRequest /api/models + 404 fallback + Anthropic headers
    const upstreamRequests: { url: string; headers: Headers }[] = [];
    const ORIGIN = "https://hueprint.example.com";
    setCustomProbeFetch(async (input, init) => {
      const req = new Request(`${ORIGIN}${String(input)}`, {
        method: init?.method,
        headers: {
          ...(init?.headers as Record<string, string>),
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
        },
        body: init?.body,
      });
      return handleWorkerApiRequest(
        req,
        {},
        {
          upstreamFetch: async (upUrl, upInit) => {
            const urlStr = String(upUrl);
            upstreamRequests.push({ url: urlStr, headers: new Headers(upInit?.headers) });
            if (urlStr.endsWith("/v1/models")) {
              return new Response("Not Found", { status: 404 });
            }
            return new Response(
              JSON.stringify({
                data: [{ id: "claude-sonnet-5" }, { id: "embedding-001" }],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          },
        }
      );
    });

    const discRes = await discoverEndpointModels({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-ant-test-key-123456",
      transport: "relay",
      libraryModels,
    });
    expect(upstreamRequests).toHaveLength(2);
    expect(upstreamRequests[0].headers.get("x-api-key")).toBe("sk-ant-test-key-123456");
    expect(upstreamRequests[0].headers.get("anthropic-version")).toBe("2023-06-01");
    expect(discRes.entries.map((e) => e.id)).toEqual(["claude-sonnet-5"]);
  });

  it("exports full Easy Mode JSON including raw samples, usage, point clouds, and joint results", () => {
    const plan: EasyModelPlan = {
      requestModelId: "claude-fable-5-2",
      claimedModelId: "anthropic/claude-fable-5.2",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "standard",
      includeStealth: true,
      autoStage2: true,
      estimatedCalls: 92,
    };
    const fakeSample = {
      trial_key: "claude-fable-5-2|hex_favorite|en|r1",
      task_id: "hex_favorite",
      format: "hex" as const,
      lang: "en",
      temperature: 1.0,
      rep: 1,
      raw_text: "#4A6FA5",
      explicit_reasoning: "Picking a calm blue.",
      usage: { input_tokens: 92, output_tokens: 45, reasoning_tokens: 38, cached_tokens: 0 },
      parsed: {
        parser_version: "3.0" as const,
        visible_text: "#4A6FA5",
        has_reasoning_trace: true,
        reasoning_char_len: 20,
        first_think_word: "picking",
        status: "valid" as const,
        rgb: [74, 111, 165] as [number, number, number],
        voxel_bin_8: "2_3_5",
        canonical_hex: "#4A6FA5",
        syntax: {
          has_hash: true,
          letter_case: "upper" as const,
          is_websafe_pair: false,
          strict_single_token_format: true,
        },
      },
    };
    const stdPayload: AuditResultPayload = {
      report: {
        locale: "zh-CN",
        verdict: "mismatch",
        matchScore: 42,
        headline: "Mismatch",
        summary: "Mismatch summary",
        claimedModelInput: "anthropic/claude-fable-5.2",
        claimedModelResolved: null,
        topCandidate: null,
        topCandidates: [],
        sameFamilyDowngrade: false,
        recommendStage2: false,
        stageUsed: "stage2",
        thresholdUsed: { protocol: "B6v6", metric: "u_reg_clipped", tauMid: 0.059 },
        permutationPValue: 0.001,
        queryStats: {
          totalResponses: 1,
          validResponses: 1,
          validityRate: 1,
          activeCells: 1,
          medianHexEntropyBits: 0,
          medianVoxelEntropyBits: 0,
          medianLatencyMs: 1200,
          signatureSwatches: ["#4A6FA5"],
          reportedModels: ["claude-fable-5-2"],
        },
        anomalies: [],
      },
      samples: [fakeSample],
      referencePointsByCell: { "hex_favorite|en": [[29, 44, 65]] },
      queryPointsByCell: { "hex_favorite|en": [[29, 44, 65]] },
      cellDistancesByCell: { "hex_favorite|en": 0.12 },
      targetModelId: "anthropic/claude-fable-5.2",
      usageSummary: { inputTokens: 92, outputTokens: 45, reasoningTokens: 38 },
    };
    const outcome: EasyModelOutcome = {
      requestModelId: "claude-fable-5-2",
      plan,
      status: "mismatch_unattributed",
      headline: "Mismatch",
      explanation: "Mismatch explanation",
      standardResult: stdPayload,
      stealthResult: stdPayload,
      jointResult: stdPayload,
    };

    const exported = buildEasySiteExportPayload({
      scenario: "third_party_relay",
      suspicions: ["unsure"],
      evaluation: { checklist: [], accessNotes: [] },
      modelOutcomes: [outcome],
      exportedAt: "2026-12-05T00:00:00.000Z",
    });

    expect(exported.exportedAt).toBe("2026-12-05T00:00:00.000Z");
    expect(exported.outcomes).toHaveLength(1);
    const item = exported.outcomes[0];
    expect(item.plan).toEqual(plan);
    expect(item.standardReport).toEqual(stdPayload.report);
    expect(item.stealthReport).toEqual(stdPayload.report);
    expect(item.jointReport).toEqual(stdPayload.report);
    expect(item.standardResult?.samples).toEqual([fakeSample]);
    expect(item.standardResult?.usageSummary).toEqual(stdPayload.usageSummary);
    expect(item.standardResult?.queryPointsByCell).toEqual(stdPayload.queryPointsByCell);
    expect(item.stealthResult?.samples).toEqual([fakeSample]);
    expect(item.jointResult?.samples).toEqual([fakeSample]);
  });

  it("separates connection failures from model anomalies on report hero and guards low-budget cross-provider checklists", () => {
    const zhStrings = getWebStrings("zh-CN");
    const plan: EasyModelPlan = {
      requestModelId: "gpt-4o",
      claimedModelId: "openai/gpt-4o",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "quick",
      includeStealth: false,
      autoStage2: true,
      estimatedCalls: 30,
    };

    // 1. Single HTTP 401 failure must NOT show "发现不符或异常" or "停用或切换异常模型"
    const failedOutcome: EasyModelOutcome = {
      requestModelId: "gpt-4o",
      plan,
      status: "failed",
      headline: "检测失败",
      explanation: "HTTP 401 Unauthorized: Invalid API key",
      error: "HTTP 401 Unauthorized: Invalid API key",
    };
    const evalFailed = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      modelOutcomes: [failedOutcome],
      locale: "zh-CN",
    });
    expect(evalFailed.checklist[0].status).toBe("inconclusive");

    const html401 = renderToStaticMarkup(
      React.createElement(EasyReportView, {
        scenario: "third_party_relay",
        locale: "zh-CN",
        libraryCount: 203,
        running: false,
        aborted: false,
        progressText: "",
        progressCurrent: 0,
        progressTotal: 30,
        modelOutcomes: [failedOutcome],
        compareOutcome: null,
        evaluation: evalFailed,
        prompts: null,
        strings: zhStrings,
        onAbort: () => {},
        onRetryModel: () => {},
        onInspectModel: () => {},
        onOpenAuditInExpert: () => {},
        onOpenCompareInExpert: () => {},
        onExportJson: () => {},
        onRestart: () => {},
      })
    );
    expect(html401).toContain("连接或接口请求失败");
    expect(html401).toContain("API Key");
    expect(html401).not.toContain("发现不符或异常");
    expect(html401).not.toContain("停用或切换异常模型");

    // 2. Stage-1 quick mismatch reads recommendedStage2 (+60) directly onto hero
    const mismatchOutcome: EasyModelOutcome = {
      requestModelId: "claude-opus-5-5",
      plan,
      status: "mismatch_unattributed",
      headline: "与 anthropic/claude-opus-5.5 不符",
      explanation: "明显偏离，建议执行独立复核（+60 题）确认。",
      standardResult: makeFakeAuditPayload({
        verdict: "mismatch",
        stageUsed: "stage1",
        recommendStage2: true,
        recommendedStage2: { preset: "stage2_confirm", mode: "independent", calls: 60 },
      }),
    };
    const evalMismatch = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      modelOutcomes: [mismatchOutcome],
      locale: "zh-CN",
    });
    const htmlMismatch = renderToStaticMarkup(
      React.createElement(EasyReportView, {
        scenario: "third_party_relay",
        locale: "zh-CN",
        libraryCount: 203,
        running: false,
        aborted: false,
        progressText: "",
        progressCurrent: 30,
        progressTotal: 30,
        modelOutcomes: [mismatchOutcome],
        compareOutcome: null,
        evaluation: evalMismatch,
        prompts: null,
        strings: zhStrings,
        onAbort: () => {},
        onRetryModel: () => {},
        onInspectModel: () => {},
        onOpenAuditInExpert: () => {},
        onOpenCompareInExpert: () => {},
        onExportJson: () => {},
        onRestart: () => {},
      })
    );
    expect(htmlMismatch).toContain("独立复核（+60 题）");

    const screen = makeFakeAuditPayload({ matchScore: 92 });
    const renderMatch = (locale: "zh-CN" | "en-US" = "zh-CN", other: EasyModelOutcome[] = []) => {
      const result = synthesizeModelOutcome({ plan, standardResult: screen, locale });
      const modelOutcomes = [result, ...other];
      return renderToStaticMarkup(React.createElement(EasyReportView, {
        scenario: "third_party_relay", locale, libraryCount: 220,
        running: false, aborted: false, progressText: "", progressCurrent: 30, progressTotal: 30,
        modelOutcomes, compareOutcome: null, prompts: null, strings: getWebStrings(locale),
        evaluation: evaluateSuspicionChecklist({
          scenario: "third_party_relay", suspicions: ["cheap_swap"], modelOutcomes, locale,
        }),
        onAbort: () => {}, onRetryModel: () => {}, onInspectModel: () => {},
        onOpenAuditInExpert: () => {}, onOpenCompareInExpert: () => {},
        onExportJson: () => {}, onRestart: () => {},
      }));
    };
    const quickHtml = renderMatch();
    expect(quickHtml).toContain("初筛一致");
    expect(quickHtml).toContain("快速初筛可能混淆相近型号");
    expect(quickHtml).toContain('class="k">初筛</span>');
    expect(quickHtml).not.toContain("全部验证一致");
    screen.report.stageUsed = "stage2";
    expect(renderMatch()).not.toContain("初筛一致");

    // A single 60-call score has one visible score chip. A sparse reference
    // must not produce an all-clear cover or a green per-model badge.
    plan.primaryPreset = "standard";
    plan.estimatedCalls = 60;
    screen.report.stageUsed = "stage1";
    screen.report.scoreBreakdown = {
      scoringMode: "endpoint", channelSignalsExcluded: false, baseColorScore: 92,
      primaryColorScore: 92, hybridColorScore: 92, channelPenaltyRaw: 0, channelPenaltyApplied: 0,
      channelPenaltyCap: 15, adjustments: [], effectiveCap: null, finalScore: 92,
      standardScore: {
        version: "standard60-v16", pairedCells: 20, meanExcess: 0, ceiling: 100, reason: "color",
        method: "exact-histogram", seed: null, permutations: 1, pNumerator: "1", pDenominator: "1",
        omnibusP: 1, statScore: 0, withinZ: 0, crossZ: 0, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
      },
    };
    const standardHtml = renderMatch();
    expect(standardHtml.match(/class="easy-score-chip/g)).toHaveLength(1);
    expect(standardHtml).not.toContain("相近型号也可能拿到高分");
    expect(standardHtml).not.toContain("初筛一致");
    expect(standardHtml).toContain("与参考相符");
    expect(standardHtml).toContain("不能换算成真品概率");
    expect(standardHtml).toContain('class="single-reference"');
    expect(standardHtml).toContain("仅凭颜色无法排除相近型号替换");
    expect(standardHtml).not.toContain("未发现模型替换");
    expect(standardHtml).not.toContain("验证一致");
    const english = renderMatch("en-US");
    expect(english).toContain("Reference match");
    expect(english).not.toContain("Similar models can also score highly");
    expect(english).not.toContain("Verified Match");
    expect(english).not.toContain("No Anomaly");
    const matched = synthesizeModelOutcome({ plan, standardResult: screen, locale: "zh-CN" });
    expect(matched.status).toBe("verified_match");
    expect(matched.compositeScore).toBe(92);
    const checks = evaluateSuspicionChecklist({
      scenario: "third_party_relay", suspicions: ["unsure"], modelOutcomes: [matched], locale: "zh-CN",
    });
    expect(checks.checklist[0].status).toBe("clear");
    expect(checks.checklist[0].summary).toContain("无法排除相近型号替换");
    const second = { ...matched, requestModelId: "another/requested-model" };
    const multi = renderMatch("zh-CN", [second]);
    expect(multi).toContain("2 个模型的回答均与各自的参考样本相符");
    expect(multi).not.toContain('class="single-reference"');
    expect(multi).not.toContain("相近型号也可能拿到高分");
    expect(multi).not.toContain("验证一致");
    const failure = renderMatch("zh-CN", [{ ...failedOutcome, requestModelId: "failed/setup" }]);
    expect(failure).toContain("部分模型请求失败");
    expect(failure).not.toContain("均与各自的参考样本相符");
    screen.report.matchScore = 84;
    screen.report.headline = "与 openai/gpt-4o 可比较的题组仅 14/20（84/100）";
    screen.report.scoreBreakdown = {
      ...screen.report.scoreBreakdown, effectiveCap: 84, finalScore: 84,
      standardScore: {
        version: "standard60-v16", pairedCells: 14, meanExcess: 0, ceiling: 84, reason: "coverage",
        method: "exact-histogram", seed: null, permutations: 0, pNumerator: "1", pDenominator: "1",
        omnibusP: 1, statScore: 0, withinZ: 0, crossZ: 0, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
      },
    };
    const limitedHtml = renderMatch();
    expect(limitedHtml).toContain('class="easy-verdict is-warn"');
    expect(limitedHtml).toContain('class="easy-pill is-warn">可比题组有限');
    expect(limitedHtml).not.toContain("全部验证一致");
    expect(limitedHtml).not.toContain("未发现模型替换");
    expect(limitedHtml).toContain('class="v">84</span>');
    const sparseExpert = renderToStaticMarkup(React.createElement(ProofSheet, {
      mode: "verify", phase: "done", locale: "zh-CN", strings: zhStrings,
      libraryCount: 220, samples: [], totalExpected: 60, verifyReport: screen.report,
    }));
    expect(sparseExpert).toContain('class="stamp warn stamped">可比题组有限');
    expect(sparseExpert).toContain("14/20");
    plan.primaryPreset = "quick";
    plan.estimatedCalls = 30;

    // 2b. Zero-key demo replay Stage-1 mismatch guides user to offline "回放追加 30 题"
    const demoSwapOutcome: EasyModelOutcome = {
      requestModelId: "anthropic/claude-opus-5.5",
      plan,
      status: "mismatch_unattributed",
      headline: "与 anthropic/claude-opus-5.5 不符",
      explanation: "明显偏离，建议加测复核（+30 题）确认。",
      standardResult: makeFakeAuditPayload({
        verdict: "mismatch",
        stageUsed: "stage1",
        recommendStage2: true,
        recommendedStage2: { preset: "stage2", mode: "append", calls: 30 },
      }),
    };
    const htmlDemoSwap = renderToStaticMarkup(
      React.createElement(EasyReportView, {
        scenario: "third_party_relay",
        isDemoReplay: true,
        locale: "zh-CN",
        libraryCount: 203,
        running: false,
        aborted: false,
        progressText: "",
        progressCurrent: 30,
        progressTotal: 30,
        modelOutcomes: [demoSwapOutcome],
        compareOutcome: null,
        evaluation: evalMismatch,
        prompts: null,
        strings: zhStrings,
        onAbort: () => {},
        onRetryModel: () => {},
        onInspectModel: () => {},
        onOpenAuditInExpert: () => {},
        onOpenCompareInExpert: () => {},
        onExportJson: () => {},
        onRestart: () => {},
      })
    );
    expect(htmlDemoSwap).toContain("回放追加 30 题");
    expect(htmlDemoSwap).not.toContain("独立复核（+60 题）");

    // 3. Low-budget cross-provider compare caps different_model from confirmed -> signal
    const lowBudgetCmpPayload: CompareResultPayload = {
      report: {
        locale: "zh-CN",
        compareMode: "cross_provider",
        verdict: "different_model",
        lowBudgetScreening: true,
        similarityScore: 48,
        headline: "初筛差异较大，低预算待复核（48/100）",
        summary: "跨供应商混合距离超出容差，但仅覆盖不超过 12 组共同题目。",
        sharedCells: 10,
        metrics: {
          robust_manifold: 0.4,
          hybrid: 0.62,
          hybrid_reg: 0.6,
          soft_voxel_jsd: 0.5,
          energy_reg: 0.25,
          voxel_jsd: 0.55,
          hex_jsd: 0.7,
          energy_norm: 0.4,
          energy_raw: 28,
          w2_norm: 0.4,
          w2_raw: 22,
          w2_centroid: 18,
          w2_cov: 6,
          side_jsd: 0.1,
          u_e2: 0.2,
          u_reg_signed: 0.12,
          u_reg_clipped: 0.12,
        },
        permutationPValue: 0.01,
        thresholdTauMid: 0.5,
        thresholdDriftMax: 0.575,
        thresholdMetric: "hybrid",
        anomalies: [],
      },
      samplesA: [],
      samplesB: [],
      pointsAByCell: {},
      pointsBByCell: {},
      cellDistancesByCell: {},
    };
    const cmpEval = evaluateSuspicionChecklist({
      scenario: "compare_two",
      suspicions: ["different_weights", "silent_drift"],
      modelOutcomes: [],
      compareOutcome: {
        plan: { rounds: ["quick"], callsPerSide: 30, totalEstimatedCalls: 60 },
        compareMode: "cross_provider",
        standardResult: lowBudgetCmpPayload,
      },
      locale: "zh-CN",
    });
    expect(cmpEval.checklist.find((i) => i.id === "different_weights")?.status).toBe("signal");
    expect(cmpEval.checklist.find((i) => i.id === "silent_drift")?.status).toBe("signal");

    const preliminary = evaluateSuspicionChecklist({
      scenario: "compare_two",
      suspicions: ["different_weights", "silent_drift"],
      modelOutcomes: [],
      compareOutcome: {
        plan: { rounds: ["standard"], callsPerSide: 60, totalEstimatedCalls: 120 },
        compareMode: "cross_provider",
        standardResult: {
          ...lowBudgetCmpPayload,
          report: { ...lowBudgetCmpPayload.report, verdict: "same_model", sharedCells: 20 },
        },
      },
      locale: "zh-CN",
    });
    expect(preliminary.checklist.map((item) => item.status)).toEqual(["inconclusive", "inconclusive"]);
    expect(preliminary.checklist[0].note).toContain("120");

    // 4. ProofSheet renders display-only rare signature color corroboration in the bottom-left .anomaly-list info card
    const rareReport: VerificationReport = {
      ...makeFakeAuditPayload({
        verdict: "match",
        matchScore: 95,
        headline: "与 openai/gpt-5.5 一致（95/100）",
      }).report,
      rareColorEvidence: {
        modelId: "openai/gpt-5.5",
        librarySize: 203,
        hits: [
          {
            hex: "#4FA7D9",
            queryCount: 3,
            refCount: 21,
            libraryModelCount: 1,
            cells: ["hex_random|en"],
          },
        ],
      },
    };
    const htmlProof = renderToStaticMarkup(
      React.createElement(ProofSheet, {
        mode: "verify",
        phase: "done",
        locale: "zh-CN",
        strings: zhStrings,
        libraryCount: 203,
        samples: [],
        totalExpected: 30,
        verifyReport: rareReport,
      })
    );
    expect(htmlProof).toContain('class="anomaly-list"');
    expect(htmlProof).toContain("命中稀有特征色（全库仅 1/203 模型出现）");
    expect(htmlProof).toContain("#4FA7D9");
    expect(htmlProof).toContain('class="rare-chip"');
    expect(htmlProof).toContain("提示词注入也可改变模型行为，使其吐出稀有色。仅作为提示，请注意甄别。");

    // 5. Dual-track Easy Mode composite score: anti-probe caps <= 45; Stealth match retains independent channel checks
    const samplePlan: EasyModelPlan = {
      requestModelId: "claude-opus-5-5",
      claimedModelId: "anthropic/claude-opus-5.5",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "quick",
      includeStealth: true,
      autoStage2: false,
      estimatedCalls: 62,
    };
    // Borderline Stealth suspicious must NOT trigger false suspected_anti_probe
    const borderlineStlOut = synthesizeModelOutcome({
      plan: samplePlan,
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 91,
        headline: "match",
      }),
      stealthResult: makeFakeAuditPayload({
        verdict: "suspicious",
        matchScore: 62,
        headline: "suspicious",
      }),
      locale: "zh-CN",
    });
    expect(borderlineStlOut.status).toBe("verified_match");

    // Clear Stealth mismatch alongside Standard match DOES trigger suspected_anti_probe (hard cap <= 45)
    const antiProbeOut = synthesizeModelOutcome({
      plan: samplePlan,
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 91,
        headline: "match",
      }),
      stealthResult: makeFakeAuditPayload({
        verdict: "mismatch",
        matchScore: 34,
        headline: "mismatch",
      }),
      locale: "zh-CN",
    });
    expect(antiProbeOut.status).toBe("suspected_anti_probe");
    expect(antiProbeOut.compositeScore).toBeLessThanOrEqual(45);
    expect(
      antiProbeOut.scoreBreakdown?.adjustments.some((a) => a.code === "cap_suspected_anti_probe")
    ).toBe(true);

    const kiroOut = synthesizeModelOutcome({
      plan: samplePlan,
      standardResult: makeFakeAuditPayload({
        verdict: "mismatch",
        matchScore: 41,
        headline: "mismatch",
        anomalies: [
          { code: "injected_system_prompt", severity: "warning", title: "inj", detail: "inj" },
          { code: "forged_thinking_signature", severity: "critical", title: "sig", detail: "sig" },
          { code: "non_canonical_anthropic_id", severity: "warning", title: "id", detail: "id" },
        ],
      }),
      stealthResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 92,
        headline: "match",
      }),
      locale: "zh-CN",
    });
    expect(kiroOut.status).toBe("base_match_with_prompt_offset");
    expect(kiroOut.scoreBreakdown?.channelPenaltyRaw).toBe(12);
    expect(kiroOut.scoreBreakdown?.channelPenaltyApplied).toBe(12);
    // 92 base + 3 permutation corroboration - 8 signature - 4 response ID.
    expect(kiroOut.compositeScore).toBe(83);

    // 6. Promoted channel anomalies (leaked_control_tag, impossible_token_arithmetic, constant_pegged_output_tokens)
    //    surface in Easy Mode checklist (prompt_injection, billing_overhead, unsure) and accessNotes without contradictory copy
    const channelFlawOut = synthesizeModelOutcome({
      plan: samplePlan,
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 82,
        headline: "与 anthropic/claude-opus-5.5 一致（82/100）",
        anomalies: [
          {
            code: "leaked_control_tag",
            severity: "critical",
            title: "正文漏出非官方控制标签",
            detail: "共 1 条回答（0.8%）的正文直接出现非官方控制标签（<thinking_mode>）。",
          },
          {
            code: "impossible_token_arithmetic",
            severity: "warning",
            title: "Token 计费算术异常",
            detail: "共 5 条有效色值回答（4.2%）扣除思考后剩余可见输出 Token 低于物理下限。",
          },
          {
            code: "constant_pegged_output_tokens",
            severity: "warning",
            title: "输出 Token 恒定锁死",
            detail: "共 120/120 条未截断回答一律上报恒定的 64 个输出 Token。",
          },
        ],
      }),
      locale: "zh-CN",
    });
    const flawEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["prompt_injection", "billing_overhead", "unsure"],
      modelOutcomes: [channelFlawOut],
      locale: "zh-CN",
    });
    expect(flawEval.checklist.find((c) => c.id === "prompt_injection")?.status).toBe("signal");
    expect(flawEval.checklist.find((c) => c.id === "billing_overhead")?.status).toBe("signal");
    const unsureItem = flawEval.checklist.find((c) => c.id === "unsure");
    expect(unsureItem?.status).toBe("signal");
    expect(unsureItem?.summary).toContain("渠道异常特征");
    expect(flawEval.accessNotes.map((n) => n.code)).toEqual(
      expect.arrayContaining([
        "leaked_control_tag",
        "impossible_token_arithmetic",
        "constant_pegged_output_tokens",
      ])
    );
  });

  it("merges bare-API and Agent-enrolled baselines by baseModelId in LibraryView while keeping dated checkpoints separate and supporting variant switching", () => {
    const groups = groupLibraryModelsByBase(libraryModels);
    expect(libraryModels).toHaveLength(226);
    expect(groups).toHaveLength(218);
    const claudeUnknown = libraryModels.find((m) => m.id === "anthropic/claude-unknown-1");
    expect(claudeUnknown?.displayName).toBe("Claude Unknown I");
    expect(claudeUnknown?.displayNameZh).toBe("Claude 未知权重模型 I");
    expect(claudeUnknown?.sourceLabel?.["zh-CN"]).toBe("未知来源");
    expect(claudeUnknown?.sourceLabel?.["en-US"]).toBe("Unknown source");
    expect(libraryModels.some((m) => m.id === "openai/gpt-6.3-astra")).toBe(true);
    expect(libraryModels.some((m) => m.id === "openai/gpt-chat-latest")).toBe(false);
    expect(groups.length).toBeLessThan(libraryModels.length);

    // Direct-API Gemini Helium and Antigravity Gemini Helium (low) collapse into one group with bare API as primary
    const heliumGroup = groups.find((g) => g.baseKey === "google/gemini-helium");
    expect(heliumGroup).toBeDefined();
    expect(heliumGroup!.primary.id).toBe("google/gemini-helium");
    expect(heliumGroup!.variants).toHaveLength(2);
    expect(heliumGroup!.agentVariants.map((v) => v.id)).toEqual([
      "google/gemini-helium@agent:antigravity-desktop:google-ai-ultra-5x:low",
    ]);
    expect(heliumGroup!.hasCotProfile).toBe(true);
    expect(heliumGroup!.hasImplicitCanary).toBe(true);

    // ChatGPT Dot GPT-6.2/6.3 Astra agent baselines collapse cleanly under their bare base models
    const astra62Group = groups.find((g) => g.baseKey === "openai/gpt-6.2-astra");
    const astra63Group = groups.find((g) => g.baseKey === "openai/gpt-6.3-astra");
    expect(astra62Group?.agentVariants.map((v) => v.id)).toContain(
      "openai/gpt-6.2-astra@agent:chatgpt-dot:chatgpt-plus:high"
    );
    expect(astra63Group?.agentVariants.map((v) => v.id)).toContain(
      "openai/gpt-6.3-astra@agent:chatgpt-dot:chatgpt-plus:high"
    );

    // 1. Bare + Agent baselines collapse into one group with bare API as primary
    const solGroup = groups.find((g) => g.baseKey === "openai/gpt-6.2-sol");
    expect(solGroup).toBeDefined();
    expect(solGroup!.primary.id).toBe("openai/gpt-6.2-sol");
    expect(solGroup!.variants.length).toBeGreaterThanOrEqual(2);
    expect(solGroup!.agentVariants.length).toBeGreaterThanOrEqual(1);
    expect(solGroup!.hasCotProfile).toBe(true);
    expect(solGroup!.hasImplicitCanary).toBe(true);

    // 2. Distinct dated checkpoints stay separate
    expect(groups.some((g) => g.baseKey === "deepseek/deepseek-v4.1-flash")).toBe(true);
    expect(groups.some((g) => g.baseKey === "deepseek/deepseek-v4.1-flash-1017")).toBe(true);
    expect(groups.some((g) => g.baseKey === "deepseek/deepseek-v4.1-flash-1214")).toBe(true);

    // 3. Smart search jump opens matched Agent variant directly
    expect(pickGroupClickTarget(solGroup!, "", "all", "openai")).toBe("openai/gpt-6.2-sol");
    expect(pickGroupClickTarget(solGroup!, "chatgpt dot", "all", "openai")).toBe(
      "openai/gpt-6.2-sol@agent:chatgpt-dot:chatgpt-plus:cot_adaptive"
    );

    // 4. Sibling lookup + tab labels + multi-agent badge (+N 封装 / disambiguation) without middle-dot
    const solSiblings = findSiblingLibraryVariants(
      libraryModels,
      "openai/gpt-6.2-sol@agent:chatgpt-dot:chatgpt-plus:cot_adaptive"
    );
    expect(solSiblings[0].id).toBe("openai/gpt-6.2-sol");
    expect(formatVariantTabLabel(solSiblings[0], solSiblings, "zh-CN")).toBe("裸 API");
    expect(formatVariantTabLabel(solSiblings[0], solSiblings, "en-US")).toBe("Bare API");
    expect(formatVariantTabLabel(solSiblings[1], solSiblings, "zh-CN")).toBe("ChatGPT Dot");

    const singleAgentSummary = formatGroupAgentSummary(solGroup!, "zh-CN");
    expect(singleAgentSummary?.badge).toBe("ChatGPT Dot");
    expect(singleAgentSummary?.tooltip).not.toContain("·");

    // Multi-agent group disambiguation & "+2 封装" / "+2 Agents" rollup
    const syntheticMulti: LibraryModelSummary[] = [
      solGroup!.primary,
      {
        ...solGroup!.agentVariants[0],
        id: "openai/gpt-6.2-sol@agent:antigravity-desktop:google-ai-pro:high",
        agentEnrollment: {
          sourceType: "subagent_enrollment",
          baseModelId: "openai/gpt-6.2-sol",
          agentName: "Antigravity Desktop",
          subscriptionTier: "Google AI Pro",
          reasoningEffort: "high",
          enrolledAt: "2026-12-08T00:00:00Z",
        },
      },
      {
        ...solGroup!.agentVariants[0],
        id: "openai/gpt-6.2-sol@agent:antigravity-desktop:google-ai-ultra-5x:extra_high",
        agentEnrollment: {
          sourceType: "subagent_enrollment",
          baseModelId: "openai/gpt-6.2-sol",
          agentName: "Antigravity Desktop",
          subscriptionTier: "Google AI Ultra 5x",
          reasoningEffort: "extra_high",
          enrolledAt: "2026-12-08T00:00:00Z",
        },
      },
    ];
    const multiGroup = groupLibraryModelsByBase(syntheticMulti)[0];
    expect(formatGroupAgentSummary(multiGroup, "zh-CN")?.badge).toBe("+2 封装");
    expect(formatGroupAgentSummary(multiGroup, "en-US")?.badge).toBe("+2 Agents");
    expect(formatVariantTabLabel(multiGroup.agentVariants[0], multiGroup.variants, "zh-CN")).toBe(
      "Antigravity (Extra High)"
    );
    expect(formatVariantTabLabel(multiGroup.agentVariants[1], multiGroup.variants, "zh-CN")).toBe(
      "Antigravity (High)"
    );

    // 5. SSR render check: merged row renders once per baseModelId, New Models capsules sit inline beside legend, zero middle-dot
    const zhHtml = renderToStaticMarkup(
      React.createElement(LibraryView, {
        models: libraryModels,
        locale: "zh-CN",
        strings: getWebStrings("zh-CN"),
        onSelectModel: () => {},
        onOpenEnroll: () => {},
      })
    );
    expect(zhHtml.match(/gpt-6\.2-sol<\/span>/g)?.length).toBe(1);
    expect(zhHtml).toContain("ChatGPT Dot");
    expect(zhHtml).toContain('class="lib-subbar"');
    expect(zhHtml).toContain('class="lib-recent"');
    expect(zhHtml).toContain("新上线模型");
    expect(zhHtml.match(/class="lib-recent-pill"/g)?.length).toBe(3);
    expect(zhHtml.indexOf("lib-recent")).toBeGreaterThan(zhHtml.indexOf("lib-legend"));
    expect(zhHtml.indexOf("lib-recent")).toBeLessThan(zhHtml.indexOf("<span>OpenAI</span>"));
    expect(zhHtml).not.toContain("·");

    const enHtml = renderToStaticMarkup(
      React.createElement(LibraryView, {
        models: libraryModels,
        locale: "en-US",
        strings: getWebStrings("en-US"),
        onSelectModel: () => {},
        onOpenEnroll: () => {},
      })
    );
    expect(enHtml).toContain('class="lib-recent"');
    expect(enHtml).toContain("New Models");
    expect(enHtml.match(/class="lib-recent-pill"/g)?.length).toBe(3);

    // 6. Automatic "New Models" selection picks the 3 newest built-in models and rotates automatically
    const recent3 = selectRecentModelGroups(groups);
    expect(recent3.map((g) => g.baseModelId)).toEqual([
      "anthropic/claude-unknown-1",
      "google/gemini-helium",
      "deepseek/deepseek-v4.1-flash-1214",
    ]);
    expect(formatReleaseShortDate(recent3[0].releasedAt)).toBe("12-20");

    const withFutureAndCustom: LibraryModelSummary[] = [
      ...libraryModels,
      {
        ...solGroup!.primary,
        id: "anthropic/claude-future-6",
        displayName: "Claude Future 6",
        vendor: "anthropic",
        releasedAt: "2026-12-20T00:00:00.000Z",
        isCustom: false,
      },
      {
        ...solGroup!.primary,
        id: "custom/my-local-model",
        displayName: "My Local Model",
        vendor: "custom",
        releasedAt: "2026-12-30T00:00:00.000Z",
        isCustom: true,
      },
    ];
    const rotated = selectRecentModelGroups(groupLibraryModelsByBase(withFutureAndCustom));
    expect(rotated.map((g) => g.baseModelId)).toEqual([
      "anthropic/claude-future-6",
      "anthropic/claude-unknown-1",
      "google/gemini-helium",
    ]);
  });

  it("unifies restrained match wording and surfaces non-deducting routing notice only for mixed_upstream_telemetry", () => {
    const plan: EasyModelPlan = {
      requestModelId: "openai/gpt-4o",
      claimedModelId: "openai/gpt-4o",
      blindOnly: false,
      hasImplicitCanary: false,
      primaryPreset: "standard",
      includeStealth: false,
      autoStage2: true,
      estimatedCalls: 60,
    };

    // 1. Fallback match (e.g., stage2 without standardScore) never overclaims "全部验证一致" / "未发现模型替换"
    const stage2Match = makeFakeAuditPayload({ verdict: "match", matchScore: 95, stageUsed: "stage2" });
    for (const locale of ["zh-CN", "en-US"] as const) {
      const outcome = synthesizeModelOutcome({ plan, standardResult: stage2Match, locale });
      const evaluation = evaluateSuspicionChecklist({
        scenario: "third_party_relay",
        suspicions: ["cheap_swap", "unsure"],
        modelOutcomes: [outcome],
        locale,
      });
      const html = renderToStaticMarkup(
        React.createElement(EasyReportView, {
          scenario: "third_party_relay",
          locale,
          libraryCount: 220,
          running: false,
          aborted: false,
          progressText: "",
          progressCurrent: 60,
          progressTotal: 60,
          modelOutcomes: [outcome],
          compareOutcome: null,
          prompts: null,
          strings: getWebStrings(locale),
          evaluation,
          onAbort: () => {},
          onRetryModel: () => {},
          onInspectModel: () => {},
          onOpenAuditInExpert: () => {},
          onOpenCompareInExpert: () => {},
          onExportJson: () => {},
          onRestart: () => {},
        })
      );
      expect(html).not.toContain("全部验证一致");
      expect(html).not.toContain("未发现模型替换");
      expect(html).not.toContain("All models verified");
      expect(html).not.toContain("No model substitution detected");
      expect(html).not.toContain(getWebStrings(locale).results.routingChangeNotice);
    }

    // 2. Bimodal billing mixed_upstream_telemetry (no response_id) surfaces neutral routing notice on collapsed match card without false "响应标识" wording
    const mixedBilling = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 96,
      stageUsed: "stage1",
      anomalies: [
        {
          code: "mixed_upstream_telemetry",
          severity: "warning",
          title: "观测到多种上游响应或计费特征",
          detail: "同一次检测中观测到多种上游响应或计费特征（输入 Token 双峰断层）。可能存在多供应商负载均衡或混合路由。",
        },
      ],
    });
    for (const locale of ["zh-CN", "en-US"] as const) {
      const outcome = synthesizeModelOutcome({ plan, standardResult: mixedBilling, locale });
      expect(outcome.status).toBe("verified_match");
      expect(outcome.compositeScore).toBe(96);
      const evaluation = evaluateSuspicionChecklist({
        scenario: "third_party_relay",
        suspicions: ["mixed_routing", "unsure"],
        modelOutcomes: [outcome],
        locale,
      });
      const routingSummary = evaluation.checklist.find((c) => c.id === "mixed_routing")!.summary;
      expect(routingSummary).not.toContain("响应标识");
      expect(routingSummary).not.toContain("response signature formats");
      const html = renderToStaticMarkup(
        React.createElement(EasyReportView, {
          scenario: "third_party_relay",
          locale,
          libraryCount: 220,
          running: false,
          aborted: false,
          progressText: "",
          progressCurrent: 60,
          progressTotal: 60,
          modelOutcomes: [outcome],
          compareOutcome: null,
          prompts: null,
          strings: getWebStrings(locale),
          evaluation,
          onAbort: () => {},
          onRetryModel: () => {},
          onInspectModel: () => {},
          onOpenAuditInExpert: () => {},
          onOpenCompareInExpert: () => {},
          onExportJson: () => {},
          onRestart: () => {},
        })
      );
      expect(html).toContain(getWebStrings(locale).results.routingChangeNotice);
    }

    // 3. Plain input_token_variance alone does NOT trigger the collapsed routing notice
    const plainVariance = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 96,
      stageUsed: "stage1",
      anomalies: [
        {
          code: "input_token_variance",
          severity: "info",
          title: "相同题目的输入 Token 数有波动",
          detail: "2/20 组存在波动",
        },
      ],
    });
    const varianceOutcome = synthesizeModelOutcome({ plan, standardResult: plainVariance, locale: "zh-CN" });
    const varianceHtml = renderToStaticMarkup(
      React.createElement(EasyReportView, {
        scenario: "third_party_relay",
        locale: "zh-CN",
        libraryCount: 220,
        running: false,
        aborted: false,
        progressText: "",
        progressCurrent: 60,
        progressTotal: 60,
        modelOutcomes: [varianceOutcome],
        compareOutcome: null,
        prompts: null,
        strings: getWebStrings("zh-CN"),
        evaluation: evaluateSuspicionChecklist({
          scenario: "third_party_relay",
          suspicions: ["unsure"],
          modelOutcomes: [varianceOutcome],
          locale: "zh-CN",
        }),
        onAbort: () => {},
        onRetryModel: () => {},
        onInspectModel: () => {},
        onOpenAuditInExpert: () => {},
        onOpenCompareInExpert: () => {},
        onExportJson: () => {},
        onRestart: () => {},
      })
    );
    expect(varianceHtml).not.toContain(getWebStrings("zh-CN").results.routingChangeNotice);
  });

  it("attributes multi-model mixed_routing signals accurately, shows Stealth routing notice, and avoids dual-track overclaims", () => {
    const basePlan: EasyModelPlan = {
      requestModelId: "model-a",
      claimedModelId: "openai/model-a",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "standard",
      includeStealth: true,
      autoStage2: true,
      estimatedCalls: 92,
    };
    const renderEasyReport = (modelOutcomes: EasyModelOutcome[], locale: "zh-CN" | "en-US" = "zh-CN") =>
      renderToStaticMarkup(
        React.createElement(EasyReportView, {
          scenario: "third_party_relay",
          locale,
          libraryCount: 220,
          running: false,
          aborted: false,
          progressText: "",
          progressCurrent: 92,
          progressTotal: 92,
          modelOutcomes,
          compareOutcome: null,
          prompts: null,
          strings: getWebStrings(locale),
          evaluation: evaluateSuspicionChecklist({
            scenario: "third_party_relay",
            suspicions: ["mixed_routing", "unsure"],
            modelOutcomes,
            locale,
          }),
          onAbort: () => {},
          onRetryModel: () => {},
          onInspectModel: () => {},
          onOpenAuditInExpert: () => {},
          onOpenCompareInExpert: () => {},
          onExportJson: () => {},
          onRestart: () => {},
        })
      );

    // 1. Multi-model mixed_routing: Model A has mixed_upstream_telemetry, Model B has ONLY input_token_variance
    const modelAMixed = synthesizeModelOutcome({
      plan: basePlan,
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 95,
        anomalies: [
          {
            code: "mixed_upstream_telemetry",
            severity: "warning",
            title: "观测到多种上游响应或计费特征",
            detail: "输入 Token 双峰断层",
          },
        ],
      }),
      locale: "zh-CN",
    });
    const modelBTokenVar = synthesizeModelOutcome({
      plan: { ...basePlan, requestModelId: "model-b", claimedModelId: "openai/model-b" },
      standardResult: makeFakeAuditPayload({
        verdict: "match",
        matchScore: 94,
        anomalies: [
          {
            code: "input_token_variance",
            severity: "info",
            title: "相同题目的输入 Token 数有波动",
            detail: "3/20 组存在波动",
          },
        ],
      }),
      locale: "zh-CN",
    });

    for (const locale of ["zh-CN", "en-US"] as const) {
      const multiEval = evaluateSuspicionChecklist({
        scenario: "third_party_relay",
        suspicions: ["mixed_routing"],
        modelOutcomes: [modelAMixed, modelBTokenVar],
        locale,
      });
      const item = multiEval.checklist.find((c) => c.id === "mixed_routing")!;
      expect(item.status).toBe("signal");
      expect(item.affectedModels).toEqual(["model-a", "model-b"]);
      if (locale === "zh-CN") {
        expect(item.summary).toContain("在 model-a 中观测到同一次检测出现多种上游响应或计费特征。");
        expect(item.summary).toContain("在 model-b 中观测到相同题目的输入 Token 账单上下波动。");
        expect(item.summary).not.toContain("model-a、model-b 中观测到");
      } else {
        expect(item.summary).toContain(
          "Observed multiple upstream response or billing patterns within one run on model-a."
        );
        expect(item.summary).toContain(
          "Observed fluctuating input token counts on identical prompts for model-b."
        );
        expect(item.summary).not.toContain("model-a, model-b.");
      }
    }

    // 2. Collapsed card routing notice on Stealth fallback & dual-track Stealth-only mixed_upstream_telemetry
    const insuffStd = makeFakeAuditPayload({
      verdict: "unknown",
      insufficientData: true,
      matchScore: 0,
      anomalies: [],
    });
    const cleanStd = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 93,
      anomalies: [],
    });
    const stealthMixed = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 91,
      anomalies: [
        {
          code: "mixed_upstream_telemetry",
          severity: "warning",
          title: "观测到多种上游响应或计费特征",
          detail: "隐蔽探测出现多种响应特征",
        },
      ],
    });

    for (const locale of ["zh-CN", "en-US"] as const) {
      // (a) Standard insufficientData + Stealth match with mixed_upstream_telemetry
      const fallbackOutcome = synthesizeModelOutcome({
        plan: basePlan,
        standardResult: insuffStd,
        stealthResult: stealthMixed,
        locale,
      });
      expect(fallbackOutcome.status).toBe("verified_match");
      expect(renderEasyReport([fallbackOutcome], locale)).toContain(
        getWebStrings(locale).results.routingChangeNotice
      );

      // (b) Standard clean match + Stealth match with mixed_upstream_telemetry
      const dualStealthMixedOutcome = synthesizeModelOutcome({
        plan: basePlan,
        standardResult: cleanStd,
        stealthResult: stealthMixed,
        locale,
      });
      expect(dualStealthMixedOutcome.status).toBe("verified_match");
      expect(renderEasyReport([dualStealthMixedOutcome], locale)).toContain(
        getWebStrings(locale).results.routingChangeNotice
      );

      // (c) Dual-track and stage2 fallback wording avoid overclaim terms
      expect(dualStealthMixedOutcome.headline).not.toContain("验证一致");
      expect(dualStealthMixedOutcome.headline).not.toContain("Verified Match");
      expect(dualStealthMixedOutcome.explanation).not.toContain("未发现替换");
      expect(renderEasyReport([dualStealthMixedOutcome], locale)).not.toContain("验证一致");
      expect(renderEasyReport([dualStealthMixedOutcome], locale)).not.toContain("未发现替换");
      expect(renderEasyReport([dualStealthMixedOutcome], locale)).not.toContain("Verified Match");

      const stage2FallbackOutcome = synthesizeModelOutcome({
        plan: { ...basePlan, includeStealth: false },
        standardResult: makeFakeAuditPayload({ verdict: "match", matchScore: 94, stageUsed: "stage2" }),
        locale,
      });
      const stage2Html = renderEasyReport([stage2FallbackOutcome], locale);
      expect(stage2Html).not.toContain("验证一致");
      expect(stage2Html).not.toContain("未发现替换");
      expect(stage2Html).not.toContain("Verified Match");
    }
  });

  it("surfaces decoded Claude thinking signature f-values (and stripped notice) in Easy Mode accessNotes without altering verdict or checklist", () => {
    const claudePlan: EasyModelPlan = {
      requestModelId: "claude-fable-5-2",
      claimedModelId: "anthropic/claude-fable-5.2",
      blindOnly: false,
      hasImplicitCanary: true,
      primaryPreset: "standard",
      includeStealth: false,
      autoStage2: false,
      estimatedCalls: 60,
    };

    const mkSignedSample = (i: number, prefix: string) => ({
      trial_key: `hex_ocean|en|r${i}`,
      task_id: "hex_ocean",
      format: "hex" as const,
      condition: "ocean" as const,
      lang: "en" as const,
      rep: i,
      claimed_model: "claude-fable-5-2",
      reported_model: "claude-fable-5-2",
      provider: "relay",
      raw_text: "#003366",
      explicit_reasoning: "",
      finish_reason: "end_turn",
      latency_ms: 400,
      parsed: {
        parser_version: "3.0" as const,
        visible_text: "#003366",
        has_reasoning_trace: true,
        reasoning_char_len: 0,
        first_think_word: null,
        status: "valid" as const,
        rgb: [0, 51, 102] as [number, number, number],
        voxel_bin_8: "0,1,3",
        canonical_hex: "#003366",
        syntax: null,
      },
      anthropic_telemetry: {
        has_thinking_block: true,
        thinking_signature_kind: "anthropic_proto" as const,
        thinking_signature_len: 1120,
        thinking_signature_prefix: prefix,
      },
    });

    const signedPayload = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 93,
      claimedModelInput: "claude-fable-5-2",
      anomalies: [],
    });
    signedPayload.protocolUsed = "anthropic-messages";
    signedPayload.samples = [
      mkSignedSample(1, "CAQSuAUKEAgTGAI4"),
      mkSignedSample(2, "CAQSuAUKEAgTGAI4"),
      mkSignedSample(3, "CAQSyQYKEAgUGAI4"),
      mkSignedSample(4, "CAQSiQYKEAgkGAI4"),
    ];

    const signedOutcome = synthesizeModelOutcome({
      plan: claudePlan,
      standardResult: signedPayload,
      locale: "zh-CN",
    });
    const signedEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["unsure"],
      modelOutcomes: [signedOutcome],
      locale: "zh-CN",
    });
    expect(signedEval.checklist[0].status).toBe("clear");
    const fNote = signedEval.accessNotes.find((n) => n.code === "anthropic_signature_f_values");
    expect(fNote).toBeDefined();
    expect(fNote?.title).toBe("Claude 思考签名 f 值");
    expect(fNote?.detail).toContain("f1=19 (2)");
    expect(fNote?.detail).toContain("f1=20 (1)");
    expect(fNote?.detail).toContain("f1=36 (1)");
    expect(fNote?.detail).not.toContain("\u00b7");

    // Stripped Claude endpoint (samples present, 0 signatures) surfaces stripped note in accessNotes
    const strippedPayload = makeFakeAuditPayload({
      verdict: "match",
      matchScore: 93,
      claimedModelInput: "claude-fable-5-2",
      anomalies: [],
    });
    strippedPayload.protocolUsed = "anthropic-messages";
    strippedPayload.samples = [
      {
        ...mkSignedSample(1, "CAQSiQYKEAgkGAI4"),
        anthropic_telemetry: {
          has_thinking_block: false,
          thinking_signature_kind: "none",
          thinking_signature_len: 0,
          thinking_signature_prefix: null,
        },
      },
    ];
    const strippedOutcome = synthesizeModelOutcome({
      plan: claudePlan,
      standardResult: strippedPayload,
      locale: "zh-CN",
    });
    const strippedEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["unsure"],
      modelOutcomes: [strippedOutcome],
      locale: "zh-CN",
    });
    expect(strippedEval.checklist[0].status).toBe("clear");
    const strippedNote = strippedEval.accessNotes.find((n) => n.code === "anthropic_signature_f_values");
    expect(strippedNote?.detail).toContain("剥离");
  });
});
