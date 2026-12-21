import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CandidateMatch, ProbeSample, VerificationReport } from "../src/core/types.js";
import { LiveSpectrometer } from "../src/web/components/LiveSpectrometer.js";
import { MatchRanking } from "../src/web/components/MatchRanking.js";
import { ProofSheet } from "../src/web/components/ProofSheet.js";
import {
  SignatureFValueButton,
  SignatureFValueNotice,
} from "../src/web/components/shared/SignatureFValueControls.js";
import { getWebStrings } from "../src/web/i18n/webI18n.js";

function makeCandidate(
  modelId: string,
  vendor: string,
  matchScore: number,
  overrides: Partial<CandidateMatch> = {}
): CandidateMatch {
  return {
    modelId,
    displayName: modelId,
    vendor,
    family: vendor,
    sublineage: vendor,
    sameFamilyAsClaimed: false,
    matchScore,
    sharedCells: 20,
    alignedCells: Math.round((matchScore / 100) * 20),
    signatureSwatches: ["#305ECA", "#E56A3B", "#2F9E68", "#F4B400", "#8B5CF6", "#1F2937"],
    metrics: {
      robust_manifold: 0.03,
      hybrid: 0.025,
      hybrid_reg: 0.025,
      soft_voxel_jsd: 0.02,
      energy_reg: 0.03,
      voxel_jsd: 0.02,
      hex_jsd: 0.02,
      energy_norm: 0.03,
      energy_raw: 0.03,
      w2_norm: 0.03,
      w2_raw: 0.03,
      w2_centroid: 0.02,
      w2_cov: 0.02,
      side_jsd: 0.01,
      u_e2: 0.025,
      u_reg_signed: 0.025,
      u_reg_clipped: 0.025,
    },
    ...overrides,
  };
}

describe("Daylight v2 UI — Pure-Model UX & Upgraded Top-5 MatchRanking", () => {
  const zhStrings = getWebStrings("zh-CN");
  const enStrings = getWebStrings("en-US");

  it("renders MatchRanking without /100, marks below-cutoff runners-up, shows relative gap and claimed anchor", () => {
    const candidates = [
      makeCandidate("deepseek/deepseek-v3.2", "deepseek", 92),
      makeCandidate("openai/gpt-4o", "openai", 78),
      makeCandidate("anthropic/claude-haiku-4.5", "anthropic", 65),
      makeCandidate("google/gemini-3.1-pro", "google", 60),
      makeCandidate("meta/llama-4-scout", "meta", 56),
    ];
    const claimedOutside = makeCandidate("anthropic/claude-sonnet-5", "anthropic", 31);

    const html = renderToStaticMarkup(
      React.createElement(MatchRanking, {
        candidates,
        verdict: "mismatch",
        claimedModelId: claimedOutside.modelId,
        claimedCandidate: claimedOutside,
        attributionGate: {
          policy: "abg-core",
          passed: true,
          mode: "standard",
          modeCutoff: 74,
          reason: "mode_cutoff",
          refMedianN: 12,
          top1ScoreU: 92,
          gap12: 14,
          excessDispersion: 0,
        },
        libraryCount: 225,
        locale: "zh-CN",
        strings: zhStrings,
      })
    );

    expect(html).not.toContain("/100");
    expect(html).toContain("贴合 92");
    expect(html).toContain("低 14");
    expect(html).toContain("低于归因门限");
    expect(html).toContain("rk-bar-cut");
    expect(html).toContain("prism-ribbon");
    expect(html).toContain("linear-gradient(90deg");
    expect(html).toContain("标称模型未进前五");
    expect(html).toContain("anthropic/claude-sonnet-5");
    expect(html).toContain("较 #1 低 61");
  });

  it("never contradicts a 1:1 verified match with below-gate warnings when top1 is below 1:N attribution cutoff", () => {
    const candidates = [
      makeCandidate("deepseek/deepseek-v4.1-flash-1214", "deepseek", 88, {
        sameFamilyAsClaimed: true,
      }),
      makeCandidate("deepseek/deepseek-v4.1-flash", "deepseek", 85, {
        sameFamilyAsClaimed: true,
      }),
      makeCandidate("tencent/hy4-preview", "tencent", 80),
      makeCandidate("deepseek/deepseek-v4.1-flash-1017", "deepseek", 80, {
        sameFamilyAsClaimed: true,
      }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(MatchRanking, {
        candidates,
        verdict: "match",
        claimedModelId: "deepseek/deepseek-v4.1-flash-1214",
        claimedCandidate: candidates[0],
        attributionGate: {
          policy: "abg-core",
          passed: false,
          mode: "standard",
          modeCutoff: 90,
          reason: "below_cutoff",
          refMedianN: 6,
          top1ScoreU: 94,
          gap12: 3,
          excessDispersion: 0.01,
        },
        libraryCount: 225,
        locale: "zh-CN",
        strings: zhStrings,
      })
    );

    expect(html).toContain("贴合 88");
    expect(html).not.toContain("未过门槛");
    expect(html).not.toContain("低于归因门限");
    expect(html).not.toContain("明显偏离");
    expect(html).toContain("1:1 一致基准线（75）");
    expect(html).toContain("对照模型位居第 1");
  });

  it("consolidates below-gate warning into a single top banner without duplicate rk-note or 5x card pill spam", () => {
    const candidates = [
      makeCandidate("deepseek/deepseek-v4.1-flash", "deepseek", 81, { sameFamilyAsClaimed: true }),
      makeCandidate("deepseek/deepseek-v4.1-flash-1017", "deepseek", 81, { sameFamilyAsClaimed: true }),
      makeCandidate("deepseek/deepseek-v4-pro-0813", "deepseek", 79, { sameFamilyAsClaimed: true }),
      makeCandidate("ricursiveai/ripple-65b-preview", "ricursiveai", 77),
      makeCandidate("particle-ai/particle-1", "particle-ai", 77),
    ];
    const claimedOutside = makeCandidate("deepseek/deepseek-v4-pro", "deepseek", 68);

    const html = renderToStaticMarkup(
      React.createElement(MatchRanking, {
        candidates,
        verdict: "mismatch",
        claimedModelId: claimedOutside.modelId,
        claimedCandidate: claimedOutside,
        attributionGate: {
          policy: "abg-core",
          passed: false,
          mode: "deep",
          modeCutoff: 91,
          reason: "below_cutoff",
          refMedianN: 6,
          top1ScoreU: 74,
          gap12: 0,
          excessDispersion: 0.04,
        },
        libraryCount: 225,
        locale: "zh-CN",
        strings: zhStrings,
      })
    );

    expect(html).toContain("Top-10 最近邻均低于 1:N 归因门限（91）");
    expect(html).not.toContain('class="rk-note"');
    expect(html).not.toContain("低于归因门限");
    expect(html).toContain("过门限 0/5");
  });

  it("renders ProofSheet pure-model reassurance callout and softens mild -2pt variance chips under clean match", () => {
    const matched = makeCandidate("anthropic/claude-sonnet-5", "anthropic", 94, {
      sameFamilyAsClaimed: true,
    });
    const report: VerificationReport = {
      locale: "zh-CN",
      verdict: "match",
      matchScore: 94,
      headline: "与 anthropic/claude-sonnet-5 一致",
      summary: "分布高度吻合。",
      claimedModelInput: "claude-sonnet-5",
      claimedModelResolved: matched,
      topCandidate: matched,
      topCandidates: [matched],
      sameFamilyDowngrade: false,
      thresholdUsed: {
        metric: "u_reg_clipped",
        tauMid: 0.0599,
        protocol: "B20_stage1",
      },
      permutationPValue: 0.42,
      stageUsed: "stage1",
      recommendStage2: false,
      anomalies: [],
      queryStats: {
        totalResponses: 60,
        validResponses: 60,
        validityRate: 1,
        activeCells: 20,
        qualifiedCells: 20,
        medianHexEntropyBits: 1.8,
        medianVoxelEntropyBits: 1.5,
        medianLatencyMs: 1200,
        signatureSwatches: matched.signatureSwatches,
        reportedModels: ["claude-sonnet-5"],
      },
      scoreBreakdown: {
        scoringMode: "endpoint",
        channelSignalsExcluded: false,
        baseColorScore: 96,
        primaryColorScore: 96,
        hybridColorScore: 95,
        channelPenaltyRaw: 2,
        channelPenaltyApplied: 2,
        channelPenaltyCap: 15,
        finalScore: 94,
        effectiveCap: null,
        adjustments: [
          {
            code: "standard_v16_adj",
            category: "channel_purity",
            label: "细粒度波动",
            delta: -2,
          },
        ],
      },
    };

    const htmlZh = renderToStaticMarkup(
      React.createElement(ProofSheet, {
        mode: "verify",
        phase: "done",
        locale: "zh-CN",
        strings: zhStrings,
        libraryCount: 225,
        samples: [],
        totalExpected: 60,
        verifyReport: report,
      })
    );

    expect(htmlZh).toContain("为什么纯血模型通常不是 100");
    expect(htmlZh).toContain("88–99");
    expect(htmlZh).toContain("指纹贴合指数");
    expect(htmlZh).toContain("dl-gauge");
    expect(htmlZh).not.toContain("sb-chip is-warn");
    expect(htmlZh).not.toContain("sb-chip is-bad");

    const htmlEn = renderToStaticMarkup(
      React.createElement(ProofSheet, {
        mode: "verify",
        phase: "done",
        locale: "en-US",
        strings: enStrings,
        libraryCount: 225,
        samples: [],
        totalExpected: 60,
        verifyReport: { ...report, locale: "en-US" },
      })
    );
    expect(htmlEn).toContain("Why authentic models rarely score 100");
    expect(htmlEn).toContain("Match Index");
  });

  it("renders LiveSpectrometer dual-track optical slits, deviation stems, and prompt comparison swatch cards", () => {
    const sampleMatch: ProbeSample = {
      trial_key: "t1",
      task_id: "hex_ocean",
      lang: "en",
      format: "hex",
      rep: 0,
      raw_text: "#001F3F",
      parsed: {
        parser_version: "3.0",
        visible_text: "#001F3F",
        has_reasoning_trace: false,
        reasoning_char_len: 0,
        first_think_word: null,
        status: "valid",
        rgb: [0, 31, 63],
        voxel_bin_8: "0_0_1",
        canonical_hex: "#001F3F",
        syntax: null,
      },
    };
    const sampleDrift: ProbeSample = {
      trial_key: "t2",
      task_id: "hex_warm",
      lang: "en",
      format: "hex",
      rep: 0,
      raw_text: "#10B981",
      parsed: {
        parser_version: "3.0",
        visible_text: "#10B981",
        has_reasoning_trace: false,
        reasoning_char_len: 0,
        first_think_word: null,
        status: "valid",
        rgb: [16, 185, 129],
        voxel_bin_8: "0_5_4",
        canonical_hex: "#10B981",
        syntax: null,
      },
    };
    const refPoints = {
      "hex_ocean|en": [[0, 12.2, 24.7] as [number, number, number]],
      "hex_warm|en": [[95, 42, 16] as [number, number, number]],
    };

    const html = renderToStaticMarkup(
      React.createElement(LiveSpectrometer, {
        variant: "verify",
        running: true,
        locale: "zh-CN",
        strings: zhStrings,
        prompts: null,
        totalExpected: 30,
        expectedSlotsPerCell: 3,
        inFlight: 6,
        samples: [sampleMatch, sampleDrift],
        referencePointsByCell: refPoints,
        refLabel: "anthropic/claude-sonnet-5",
      })
    );

    expect(html).toContain("spec-ribbon-bay");
    expect(html).toContain("spec-ribbon-grad");
    expect(html).toContain("linear-gradient(90deg");
    expect(html).toContain("spec-stem is-ok");
    expect(html).toContain("spec-stem is-bad");
    expect(html).not.toContain("DNA");
    expect(html).not.toContain("spec-card");
    expect(html).toContain("#001F3F");
    expect(html).toContain("#10B981");
  });

  it("renders WeightInfoPill hover toggletip on ProofSheet and MatchRanking when Claude Unknown I is detected", () => {
    const unknownCand: CandidateMatch = {
      ...makeCandidate("anthropic/claude-unknown-1", "anthropic", 92, {
        alignedCells: 18,
        sameFamilyAsClaimed: true,
      }),
      displayName: "Claude Unknown I",
      displayNameZh: "Claude 未知权重模型 I",
      sourceLabel: { "zh-CN": "未知来源", "en-US": "Unknown source" },
      description: {
        "zh-CN": "第一段说明。\n\n注：社区项目逆向推定，官方未公开说明。",
        "en-US": "First paragraph.\n\nNote: Reverse-engineered by community, undocumented by Anthropic.",
      },
    };
    const claimedCand = makeCandidate("anthropic/claude-fable-5.2", "anthropic", 29, {
      alignedCells: 4,
    });
    const report: VerificationReport = {
      locale: "zh-CN",
      libraryVersion: "2.0.0",
      verdict: "mismatch",
      matchScore: 29,
      rawColorMatchScore: 29,
      headline: "与 anthropic/claude-fable-5.2 不符，核心色板接近 Claude 未知权重模型 I",
      summary: "检测到显著偏离。",
      claimedModelInput: "claude-fable-5-2",
      claimedModelResolved: claimedCand,
      topCandidate: unknownCand,
      topCandidates: [unknownCand, claimedCand],
      insufficientData: false,
      sameFamilySubstitution: true,
      sameFamilyDowngrade: false,
      sameModelVariant: false,
      recommendStage2: false,
      attributionMetric: "energy_hybrid",
      attributionConfirmed: true,
      stageUsed: "stage1",
      thresholdUsed: {
        metric: "u_reg_clipped",
        tauMid: 0.06,
        protocol: "B3v3_std20",
      },
      permutationPValue: 0.002,
      queryStats: {
        plannedCalls: 60,
        failedCalls: 0,
        completedResponses: 60,
        totalResponses: 60,
        validResponses: 60,
        validityRate: 1,
        activeCells: 20,
        qualifiedCells: 20,
        medianHexEntropyBits: 1.1,
        medianVoxelEntropyBits: 0.8,
        medianLatencyMs: 2100,
        signatureSwatches: ["#7FB3D5"],
        reportedModels: ["claude-fable-5-2"],
      },
      anomalies: [],
    };

    const proofZh = renderToStaticMarkup(
      React.createElement(ProofSheet, {
        mode: "verify",
        phase: "done",
        locale: "zh-CN",
        strings: zhStrings,
        libraryCount: 226,
        samples: [],
        totalExpected: 60,
        verifyReport: report,
      })
    );
    expect(proofZh).toContain("weight-info-pill");
    expect(proofZh).toContain("关于该权重的说明");
    expect(proofZh).toContain('popover="hint"');
    expect(proofZh).toContain('role="tooltip"');
    expect(proofZh).toContain("Claude 未知权重模型 I");
    expect(proofZh).toContain("未知来源");
    expect(proofZh).toContain("第一段说明。");
    expect(proofZh).toContain("is-note");
    expect(proofZh).not.toContain("\u00b7");

    const rankingEn = renderToStaticMarkup(
      React.createElement(MatchRanking, {
        candidates: [unknownCand, claimedCand],
        verdict: "mismatch",
        claimedModelId: "anthropic/claude-fable-5.2",
        claimedCandidate: claimedCand,
        libraryCount: 226,
        locale: "en-US",
        strings: enStrings,
      })
    );
    expect(rankingEn).toContain("About this weight");
    expect(rankingEn).toContain("Claude Unknown I");
    expect(rankingEn).toContain("Unknown source");
    expect(rankingEn).toContain("First paragraph.");

    // Ordinary models without description must NOT render WeightInfoPill
    const plainRanking = renderToStaticMarkup(
      React.createElement(MatchRanking, {
        candidates: [claimedCand],
        verdict: "match",
        claimedModelId: "anthropic/claude-fable-5.2",
        claimedCandidate: claimedCand,
        libraryCount: 226,
        locale: "zh-CN",
        strings: zhStrings,
      })
    );
    expect(plainRanking).not.toContain("weight-info-pill");
  });

  it("renders Claude Signature Check button as disabled with stripped tooltip when unsigned, and shows decoded f-values panel when signed", () => {
    const disabledHtmlZh = renderToStaticMarkup(
      React.createElement(SignatureFValueButton, {
        hasSignatures: false,
        open: false,
        strings: zhStrings,
        onToggle: () => {},
      })
    );
    expect(disabledHtmlZh).toContain("Claude 官方签名验证");
    expect(disabledHtmlZh).toContain("disabled");
    expect(disabledHtmlZh).toContain('title="该接口签名被剥离，无法执行。"');
    expect(disabledHtmlZh).toContain('data-tooltip="该接口签名被剥离，无法执行。"');
    expect(disabledHtmlZh).not.toContain("\u00b7");

    const disabledHtmlEn = renderToStaticMarkup(
      React.createElement(SignatureFValueButton, {
        hasSignatures: false,
        open: false,
        strings: enStrings,
        onToggle: () => {},
      })
    );
    expect(disabledHtmlEn).toContain("Claude Signature Check");
    expect(disabledHtmlEn).toContain("disabled");
    expect(disabledHtmlEn).toContain("stripped");

    const enabledHtmlZh = renderToStaticMarkup(
      React.createElement(SignatureFValueButton, {
        hasSignatures: true,
        open: true,
        strings: zhStrings,
        onToggle: () => {},
      })
    );
    expect(enabledHtmlZh).toContain("Claude 官方签名验证");
    expect(enabledHtmlZh).not.toContain("disabled");
    expect(enabledHtmlZh).toContain('aria-pressed="true"');

    const noticeHtml = renderToStaticMarkup(
      React.createElement(SignatureFValueNotice, {
        summary: {
          totalSamples: 60,
          signedSamples: 35,
          protoSamples: 35,
          decodedF1Samples: 35,
          forgedUuidSamples: 0,
          unparsedSigSamples: 0,
          f1Entries: [
            { f1: 19, count: 20 },
            { f1: 20, count: 13 },
            { f1: 36, count: 2 },
          ],
          f2Values: [2],
          outerVersions: [4],
          plaintextModels: [],
          outerF4Count: 3,
          hasAnySignature: true,
          hasOfficialF1: true,
          hasNonOfficialF1: true,
          hasVertexF2: true,
        },
        locale: "zh-CN",
        strings: zhStrings,
      })
    );
    expect(noticeHtml).toContain("sig-f-notice is-warn");
    expect(noticeHtml).toContain("f1=19 (20)");
    expect(noticeHtml).toContain("f1=20 (13)");
    expect(noticeHtml).toContain("f1=36 (2)");
    expect(noticeHtml).toContain("f2=2 (Google Vertex)");
    expect(noticeHtml).toContain("outer.f4 (3)");
    expect(noticeHtml).not.toContain("\u00b7");
  });
});
