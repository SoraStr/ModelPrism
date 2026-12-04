import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDictionary } from "../src/core/i18n.js";
import { formatBindingLabel } from "../src/core/modelBinding.js";
import type { VerificationReport } from "../src/core/types.js";
import { getLibrary, setCustomProbeFetch } from "../src/web/api.js";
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
    expect(zhStrings.settings.aboutAuthor).toBe("工具及论文作者: Kirarin (kirarin@kirarin.dev)");
    expect(zhStrings.settings.aboutDoi).toBe("影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930");
    expect(zhStrings.settings.aboutLicense).toBe("本工具采用 MIT 协议。");
    expect(zhStrings.settings.aboutVersion).toBe("当前版本: v1.2.1");

    expect(enStrings.settings.aboutTitle).toBe("About HuePrint");
    expect(enStrings.settings.aboutAuthor).toBe("Tool & Paper Author: Kirarin (kirarin@kirarin.dev)");
    expect(enStrings.settings.aboutDoi).toBe("HuePrint Preprint DOI: 10.5281/zenodo.24340930");
    expect(enStrings.settings.aboutLicense).toBe("Licensed under the MIT License.");
    expect(enStrings.settings.aboutVersion).toBe("Version: v1.2.1");

    // Required Easy Mode user promises
    expect(zhStrings.easy.demoEntryLabel).toContain("演示");
    expect(zhStrings.easy.checkingClearLabel).toBe("检测中：暂未发现异常");
    expect(enStrings.easy.checkingClearLabel).toBe("Checking: No anomaly so far");
    expect(zhStrings.easy.singleSuspicions.cheap_swap.note).toContain("思考预算");
    expect(enStrings.easy.singleSuspicions.cheap_swap.note).toContain("reasoning_effort");
  });

  it("builds deterministic audit & compare plans including Stealth fallback and batch cap", () => {
    const stealthCapable = libraryModels.find((m) => m.hasImplicitCanary)!.id;
    const standardOnly = libraryModels.find((m) => !m.hasImplicitCanary)!.id;

    // 1. Single regular suspicion -> quick 30 + autoStage2
    const p1 = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      selectedModels: [stealthCapable],
      libraryModels,
    });
    expect(p1.models[0].primaryPreset).toBe("quick");
    expect(p1.models[0].includeStealth).toBe(false);
    expect(p1.models[0].autoStage2).toBe(true);
    expect(p1.totalEstimatedCalls).toBe(30);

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
      autoStage2: false,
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

    // 4. Single-model Deep upgrade vs multi-model ignoring Deep upgrade + max 6 cap
    const pDeep = buildEasyAuditPlan({
      scenario: "official_cloud",
      suspicions: ["unsure"],
      selectedModels: [stealthCapable],
      libraryModels,
      upgradeToDeep: true,
    });
    expect(pDeep.models[0].primaryPreset).toBe("deep");
    expect(pDeep.models[0].estimatedCalls).toBe(120);

    const tooMany = Array.from({ length: 10 }, (_, i) => `custom/m-${i}`);
    const pCap = buildEasyAuditPlan({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      selectedModels: tooMany,
      libraryModels,
      upgradeToDeep: true,
    });
    expect(pCap.models).toHaveLength(MAX_EASY_BATCH_MODELS);
    expect(pCap.models[0].primaryPreset).toBe("quick"); // upgradeToDeep ignored for batch

    // 5. Compare branches
    expect(buildEasyComparePlan({ suspicions: ["different_weights"] }).totalEstimatedCalls).toBe(60);
    expect(buildEasyComparePlan({ suspicions: ["silent_drift"] }).totalEstimatedCalls).toBe(120);
    expect(buildEasyComparePlan({ suspicions: ["stealth_evasion"] }).totalEstimatedCalls).toBe(64);
    expect(
      buildEasyComparePlan({ suspicions: ["stealth_evasion", "silent_drift"] }).rounds
    ).toEqual(["quick", "stealth"]);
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
    expect(mixedItem?.status).toBe("confirmed");
    expect(evalRes.accessNotes.some((n) => n.code === "injected_system_prompt")).toBe(true);

    // Running checklist: clear items stay in pending "检测中：暂未发现异常..." wording while signals stay immediate
    const runningEmptyEvalZh = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing", "prompt_injection", "cache_replay"],
      modelOutcomes: [],
      locale: "zh-CN",
      running: true,
    });
    for (const item of runningEmptyEvalZh.checklist) {
      expect(item.status).toBe("clear");
      expect(item.summary.startsWith("检测中：暂未发现异常")).toBe(true);
    }

    const runningEmptyEvalEn = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap"],
      modelOutcomes: [],
      locale: "en-US",
      running: true,
    });
    expect(runningEmptyEvalEn.checklist[0].summary.startsWith("Checking: No anomaly so far")).toBe(true);

    const runningPartialEval = evaluateSuspicionChecklist({
      scenario: "third_party_relay",
      suspicions: ["cheap_swap", "mixed_routing"],
      modelOutcomes: [baseOffsetOutcome],
      locale: "zh-CN",
      running: true,
    });
    expect(runningPartialEval.checklist.find((c) => c.id === "cheap_swap")?.summary).toContain(
      "检测中：暂未发现异常（已完成 1 个模型"
    );
    expect(runningPartialEval.checklist.find((c) => c.id === "mixed_routing")?.status).toBe("confirmed");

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

    // Without jointResult, uninjected dual-round failure prefers standardResult over stealthResult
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
});
