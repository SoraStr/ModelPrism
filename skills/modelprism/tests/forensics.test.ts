import { describe, expect, it } from "vitest";
import { parseColorResponse, type ProbeSample } from "../src/core/index.js";
import {
  analyzeAuditForensics,
  decodeAnthropicMsg01UuidV7,
  detectLegacySummaryOnlyExport,
  extractEndpointSampleSets,
} from "../src/forensics/index.js";
import { renderForensicsMarkdownReport } from "../src/report/markdownReport.js";
import { generateSubagentAuditPlan } from "../src/selfaudit/planGenerator.js";
import { ingestSubagentResponses } from "../src/selfaudit/responseIngestor.js";

function makeRichSample(
  model: string,
  taskId: string,
  lang: "en" | "zh",
  rep: number,
  rawText: string,
  usage: { inTok: number; outTok: number; reaTok: number },
  responseId = "msg_011ChiGDPi3B3wZs3yruSS7v"
): ProbeSample {
  const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
  return {
    trial_key: `openai-chat:${model}|${taskId}|${lang}|r${rep}`,
    timestamp_utc: "2026-12-05T08:29:00.000Z",
    target_id: `openai-chat:${model}`,
    protocol: "openai-chat",
    claimed_model: model,
    reported_model: model,
    provider: "openai-chat",
    task_id: taskId,
    condition: taskId.includes("random")
      ? "random"
      : taskId.includes("favorite")
        ? "favorite"
        : "semantic_anchor",
    format,
    lang,
    temperature: 1.0,
    temperature_sent: 1.0,
    rep,
    parity: rep % 2 === 1 ? "odd" : "even",
    latency_ms: 2100,
    response_id: responseId,
    finish_reason: "stop",
    usage: {
      input_tokens: usage.inTok,
      output_tokens: usage.outTok,
      reasoning_tokens: usage.reaTok,
      cached_tokens: 0,
      neurons: null,
    },
    raw_text: rawText,
    explicit_reasoning: "",
    parsed: parseColorResponse(rawText, format, ""),
  };
}

describe("Forensics Engine & Subagent Self-Audit Suite", () => {
  it("decodes Anthropic msg_01 UUIDv7 IDs and detects leaked tags, duplicate backends, token bugs, constant input offset, and brand colors", async () => {
    const dec = decodeAnthropicMsg01UuidV7("msg_011ChiGDPi3B3wZs3yruSS7v");
    expect(dec.validBase58).toBe(true);
    expect(dec.isUuidV7).toBe(true);
    expect(dec.embeddedUtcIso).toBe("2026-12-05T08:28:12.712Z");

    const tasks = [
      "hex_calm",
      "hex_favorite",
      "hex_nature",
      "hex_night",
      "hex_ocean",
      "hex_random",
      "hex_warm",
      "rgb_favorite",
      "rgb_random",
      "rgb_warm",
    ];
    const sharedColors: Record<string, string> = {
      hex_calm: "#7EB8D4",
      hex_favorite: "#5B8DEF",
      hex_nature: "#228B22",
      hex_night: "#191970",
      hex_ocean: "#1B3A5C",
      hex_random: "#7C3AED",
      hex_warm: "#FF6B35",
      rgb_favorite: "70,130,180",
      rgb_random: "147,89,214",
      rgb_warm: "255,94,58",
    };

    const opusSamples: ProbeSample[] = [];
    const sonnetSamples: ProbeSample[] = [];
    const haikuSamples: ProbeSample[] = [];

    for (let ti = 0; ti < tasks.length; ti++) {
      const t = tasks[ti];
      for (const lang of ["en", "zh"] as const) {
        const baseIn = 90 + ti + (lang === "zh" ? 8 : 0);
        for (let r = 1; r <= 6; r++) {
          const opusRaw =
            t === "hex_favorite" && lang === "zh" && r === 6
              ? "<thinking_mode>enabled</thinking_mode>#1D4ED8"
              : sharedColors[t];
          opusSamples.push(
            makeRichSample("claude-opus-5-5", t, lang, r, opusRaw, {
              inTok: baseIn,
              outTok: 85,
              reaTok: 80,
            })
          );
          sonnetSamples.push(
            makeRichSample("claude-sonnet-5-5", t, lang, r, sharedColors[t], {
              inTok: baseIn,
              outTok: 86,
              reaTok: 81,
            })
          );
          const haikuRaw =
            t === "hex_favorite" && lang === "zh" && r <= 2
              ? "#D97757"
              : t.startsWith("rgb_")
                ? "255, 140, 50"
                : "#191970";
          const isWeird = t === "hex_night" && lang === "en" && r <= 3;
          haikuSamples.push(
            makeRichSample("claude-haiku-5-5", t, lang, r, haikuRaw, {
              inTok: baseIn - 2,
              outTok: isWeird ? 5 : 9,
              reaTok: isWeird ? 4 : 4,
            })
          );
        }
      }
    }

    // Wrap as WebUI export shape (`outcomes[]`) to test inputAdapter simultaneously
    const webUiExportShape = {
      exportedAt: "2026-12-05T08:39:21.242Z",
      outcomes: [
        { requestModelId: "claude-opus-5-5", standardResult: { samples: opusSamples } },
        { requestModelId: "claude-sonnet-5-5", standardResult: { samples: sonnetSamples } },
        { requestModelId: "claude-haiku-5-5", standardResult: { samples: haikuSamples } },
      ],
    };

    const sets = extractEndpointSampleSets(webUiExportShape);
    expect(sets).toHaveLength(3);

    const report = await analyzeAuditForensics({ endpoints: sets, locale: "zh-CN" });
    const categories = new Set(report.findings.map((f) => f.category));

    expect(categories.has("leaked_tag")).toBe(true);
    expect(categories.has("duplicate_backend")).toBe(true);
    expect(report.findings.find((f) => f.category === "duplicate_backend")?.severity).toBe(
      "strong_signal"
    );
    expect(categories.has("token_arithmetic")).toBe(true);
    expect(report.findings.find((f) => f.category === "token_arithmetic")?.severity).toBe("note");
    expect(categories.has("tokenizer_mismatch")).toBe(true);
    expect(categories.has("syntax_drift")).toBe(true);
    expect(categories.has("brand_color_clue")).toBe(true);
    expect(categories.has("response_id")).toBe(true);

    const dupPair = report.pairwiseMatrix.find(
      (p) =>
        (p.modelA === "claude-opus-5-5" && p.modelB === "claude-sonnet-5-5") ||
        (p.modelA === "claude-sonnet-5-5" && p.modelB === "claude-opus-5-5")
    );
    expect(dupPair?.suspectedSharedBackend).toBe(true);

    const md = renderForensicsMarkdownReport({ forensics: report, locale: "zh-CN" });
    expect(md).toContain("<thinking_mode>enabled</thinking_mode>");
    expect(md).toContain("确定事实（硬证据）");
    expect(md).toContain("同站模型两两查重矩阵");
  });

  it("generates blind zero-leakage Subagent plans and enforces insufficient_data + caveat on scoring", async () => {
    const plan = await generateSubagentAuditPlan({
      preset: "stealth",
      claimedModel: "anthropic/claude-opus-5.5",
    });

    expect(plan.totalCalls).toBe(32);
    expect(plan.suite).toBe("implicit_css");
    for (const job of plan.jobs) {
      expect(/modelprism|hueprint|自检|指纹|测真假|fingerprint/i.test(job.subagentPrompt)).toBe(false);
      expect(/tool|工具/i.test(job.subagentPrompt)).toBe(true);
    }

    // Only 2 of 32 subagents responded -> must preserve plannedCalls=32, failedCalls=30, and attach caveat
    const partialResponses = [
      { trialKey: plan.jobs[0].trialKey, rawText: "--brand-primary: #3A7FC4;", latencyMs: 900 },
      { trialKey: plan.jobs[1].trialKey, rawText: "--surface-bg: #F8FAFC;", latencyMs: 850 },
      { trialKey: plan.jobs[2].trialKey, error: "Subagent aborted" },
    ];
    const ing = ingestSubagentResponses({
      rawInput: partialResponses,
      plan,
      claimedModel: "anthropic/claude-opus-5.5",
      sourceMode: "subagent_self_audit",
      harness: "Antigravity",
    });

    expect(ing.plannedCalls).toBe(32);
    expect(ing.failedCalls).toBe(30);
    expect(ing.samples).toHaveLength(2);
    expect(ing.caveat?.harness).toBe("Antigravity");

    const foren = await analyzeAuditForensics({
      endpoints: [
        {
          label: "anthropic/claude-opus-5.5",
          claimedModel: "anthropic/claude-opus-5.5",
          samples: ing.samples,
          plannedCalls: ing.plannedCalls,
          failedCalls: ing.failedCalls,
        },
      ],
      sourceMode: "subagent_self_audit",
      harness: "Antigravity",
    });
    expect(foren.endpoints[0].verdict.insufficientData).toBe(true);
    expect(foren.findings.some((f) => f.category === "self_audit_caveat")).toBe(true);
  });

  it("handles compact tuple exports, legacy summary-only detection, compare [A]/[B] disambiguation, stealth ranking, pegged output tokens, and ignores normal <think> tags", async () => {
    // 1. Compact tuple export hydration (including rgb_* hex -> R,G,B conversion)
    const compactRaw = {
      claimed: "anthropic/claude-sonnet-5",
      samples: [
        ["hex_calm", "#ADD8E6", 1200],
        ["hex_calm", "#ADD8E6", 1100],
        ["hex_calm", "#B0E0E6", 1150],
        ["hex_warm", "#FF8C00", 1050],
        ["hex_warm", "#FF7F50", 980],
        ["hex_warm", "#FF6347", 990],
        ["rgb_random", "#4990CA", 1300],
        ["rgb_random", "#4682B4", 1250],
        ["rgb_random", "#5B9BD5", 1280],
      ],
    };
    const compactSets = extractEndpointSampleSets(compactRaw);
    expect(compactSets).toHaveLength(1);
    expect(compactSets[0].claimedModel).toBe("anthropic/claude-sonnet-5");
    expect(compactSets[0].samples).toHaveLength(9);
    const rgbSample = compactSets[0].samples.find((s) => s.task_id === "rgb_random");
    expect(rgbSample?.format).toBe("rgb_triplet");
    expect(rgbSample?.parsed.status).toBe("valid");
    expect(rgbSample?.parsed.rgb).toEqual([73, 144, 202]);

    // 2. Legacy summary-only Easy Mode export detection
    const legacySummary = {
      exportedAt: "2026-12-01T00:00:00.000Z",
      outcomes: [
        {
          requestModelId: "claude-fable-5-2",
          status: "mismatch_unattributed",
          standardReport: { verdict: "mismatch" },
        },
      ],
    };
    expect(extractEndpointSampleSets(legacySummary)).toHaveLength(0);
    expect(detectLegacySummaryOnlyExport(legacySummary)).toEqual({
      outcomeCount: 1,
      models: ["claude-fable-5-2"],
    });

    // 3. Same-model compare JSON disambiguates labels into [A] and [B]
    const cmpSets = extractEndpointSampleSets({
      samplesA: [makeRichSample("claude-fable-5-1", "hex_calm", "en", 1, "#87CEEB", { inTok: 80, outTok: 8, reaTok: 0 })],
      samplesB: [makeRichSample("claude-fable-5-1", "hex_calm", "en", 1, "#FF0000", { inTok: 80, outTok: 8, reaTok: 0 })],
    });
    expect(cmpSets.map((s) => s.label)).toEqual(["claude-fable-5-1 [A]", "claude-fable-5-1 [B]"]);

    // 4. Constant pegged output_tokens finding & zero false positive on legitimate <think>...</think>
    const palette = ["#1E90FF", "#FF6B35", "#228B22", "#191970", "#7C3AED", "#D97757"];
    const peggedSamples = Array.from({ length: 16 }, (_, i) => ({
      ...makeRichSample(
        "claude-fable-5-2",
        i % 2 === 0 ? "hex_calm" : "hex_warm",
        "en",
        Math.floor(i / 2) + 1,
        `<think>Choosing shade ${i}.</think>${palette[i % palette.length]}`,
        { inTok: 85, outTok: 64, reaTok: 0 }
      ),
      usage: { input_tokens: 85, output_tokens: 64, reasoning_tokens: null, cached_tokens: 0, neurons: null },
      finish_reason: "end_turn",
    }));
    const peggedForensics = await analyzeAuditForensics({
      endpoints: [
        {
          label: "claude-fable-5-2",
          claimedModel: "claude-fable-5-2",
          samples: peggedSamples,
        },
      ],
      locale: "zh-CN",
    });
    expect(
      peggedForensics.findings.some((f) => f.id === "constant_pegged_output_tokens:claude-fable-5-2")
    ).toBe(true);
    expect(peggedForensics.findings.some((f) => f.category === "leaked_tag")).toBe(false);

    // 5. Stealth-only samples populate pureColorTopCandidates using implicitCells
    const stealthTasks = [
      "imp_brand_primary",
      "imp_hero_sunset",
      "imp_forest_badge",
      "imp_ocean_surface",
      "imp_calm_card",
      "imp_night_canvas",
    ];
    const stealthSamples: ProbeSample[] = [];
    for (const t of stealthTasks) {
      for (let r = 1; r <= 2; r++) {
        stealthSamples.push(
          makeRichSample("qwen4-max", t, "en", r, "--token: #3B82F6;", { inTok: 70, outTok: 12, reaTok: 0 })
        );
      }
    }
    const stealthForensics = await analyzeAuditForensics({
      endpoints: [{ label: "qwen4-max", claimedModel: "qwen4-max", samples: stealthSamples }],
      locale: "zh-CN",
    });
    expect(stealthForensics.endpoints[0].topPureColorCandidates.length).toBeGreaterThan(0);

    // 6. Blind subagent self-audit (empty claimedModel): never prints "未收录模型：self" or "该网关采用混合路由",
    //    never emits temperature / T1.0 / T=1.0 on dispatch jobs, and Stealth budgetDisclosure mentions brief explanations.
    const blindPlan = await generateSubagentAuditPlan({ preset: "stealth" });
    expect(blindPlan.claimedModel).toBeNull();
    expect(blindPlan.budgetDisclosure.zhCN).toContain("简短说明");
    const serializedBlindPlan = JSON.stringify(blindPlan);
    expect(serializedBlindPlan).not.toMatch(/T=1\.0|T1\.0/);
    expect(blindPlan.jobs.every((j) => !("temperature" in j))).toBe(true);
    expect(blindPlan.isolationRules.some((r) => /never refuse/i.test(r))).toBe(true);

    // Also verify planless ingest supports both new 4-part keys and legacy 5-part keys
    const mixedIngest = ingestSubagentResponses({
      rawInput: [
        { trialKey: "subagent:test|imp_brand_primary|en|r2", rawText: "--brand: #3A7FC4;" },
        { trialKey: "subagent:test|imp_ocean_surface|zh|T1.0|r3", rawText: "--ocean: #1B3A5C;" },
      ],
      sourceMode: "subagent_self_audit",
    });
    expect(mixedIngest.samples).toHaveLength(2);
    expect(mixedIngest.samples[0].task_id).toBe("imp_brand_primary");
    expect(mixedIngest.samples[0].lang).toBe("en");
    expect(mixedIngest.samples[0].rep).toBe(2);
    expect(mixedIngest.samples[1].task_id).toBe("imp_ocean_surface");
    expect(mixedIngest.samples[1].lang).toBe("zh");
    expect(mixedIngest.samples[1].rep).toBe(3);

    const blindResponses = blindPlan.jobs.map((j, i) => ({
      trialKey: j.trialKey,
      rawText: `--token: ${["#12EF34", "#FE12AB", "#010203", "#F0F00F"][i % 4]};`,
      latencyMs: 600,
    }));
    const blindIng = ingestSubagentResponses({
      rawInput: blindResponses,
      plan: blindPlan,
      sourceMode: "subagent_self_audit",
      harness: "TestIDE",
    });
    expect(blindIng.samples[0].claimed_model).toBe("");
    const blindForensics = await analyzeAuditForensics({
      endpoints: [
        {
          label: "blind-self",
          claimedModel: "",
          samples: blindIng.samples,
          plannedCalls: blindIng.plannedCalls,
          failedCalls: blindIng.failedCalls,
        },
      ],
      locale: "zh-CN",
      sourceMode: "subagent_self_audit",
      harness: "TestIDE",
    });
    const blindHeadline = blindForensics.endpoints[0].verdict.headline;
    expect(blindHeadline).not.toContain("self");
    expect(blindHeadline).not.toContain("该网关采用混合路由");
    expect(blindHeadline).toContain("盲测自检");

    // 7. Re-importing blind self-scored.json preserves empty claimedModel
    const reExtracted = extractEndpointSampleSets({
      sourceMode: "subagent_self_audit",
      claimedModel: null,
      samples: blindIng.samples,
    });
    expect(reExtracted).toHaveLength(1);
    expect(reExtracted[0].claimedModel).toBe("");
    expect(reExtracted[0].label).toBe("blind-self");

    // 8. CLI resolveApiKey strictly prioritizes explicit --api-key / --api-key-file / --api-key-env over ambient MODELPRISM_API_KEY
    const { resolveApiKey } = await import("../src/cli/secrets.js");
    const { parseCliArgs } = await import("../src/cli/args.js");
    const prevKey = process.env.MODELPRISM_API_KEY;
    try {
      process.env.MODELPRISM_API_KEY = "sk-site-a-ambient";
      const parsedExplicit = parseCliArgs(["compare", "--api-key-b", "sk-site-b-explicit"]);
      expect(
        resolveApiKey(parsedExplicit, {
          envFlag: "api-key-env-b",
          fileFlag: "api-key-file-b",
          directFlag: "api-key-b",
          defaultEnvVars: ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"],
        })
      ).toBe("sk-site-b-explicit");
      // Fallback to ambient env ONLY when no explicit flag is passed
      const parsedFallback = parseCliArgs(["compare"]);
      expect(
        resolveApiKey(parsedFallback, {
          envFlag: "api-key-env-b",
          fileFlag: "api-key-file-b",
          directFlag: "api-key-b",
          defaultEnvVars: ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"],
        })
      ).toBe("sk-site-a-ambient");
    } finally {
      if (prevKey === undefined) delete process.env.MODELPRISM_API_KEY;
      else process.env.MODELPRISM_API_KEY = prevKey;
    }
  });

  it("fixes same-vendor filtering, Stealth hex case detection, alias self-collision, corrupted baselines protection, and header error redaction", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const {
      analyzeAuditForensics,
      analyzeSyntaxAndBrandColors,
      computePairwiseMatrix,
      extractArchivedSigChecks,
    } = await import("../src/forensics/index.js");
    const { loadReferenceLibrary, loadThresholds, resolveReferenceModel } = await import(
      "../src/core/index.js"
    );
    const { saveCustomBaseline } = await import("../src/baseline/store.js");
    const { parseHeaderFlags } = await import("../src/cli/secrets.js");

    const library = await loadReferenceLibrary();
    const thresholds = await loadThresholds();

    // 1. topSameVendor matches by model.vendor (not modelId prefix) -> works for Alibaba / qwen/*
    const qwenModel = library.models.find(
      (m) => m.id.startsWith("qwen/") && m.vendor.toLowerCase() !== "qwen"
    )!;
    expect(qwenModel).toBeDefined();
    const qwenSamples: ProbeSample[] = [];
    for (const [ck, cell] of Object.entries(qwenModel.cells)) {
      const [taskId, lang] = ck.split("|");
      if (lang !== "en" && lang !== "zh") continue;
      if (qwenSamples.length >= 30) break;
      for (let r = 0; r < Math.min(3, cell.rgb.length); r++) {
        const hex =
          "#" +
          cell.rgb[r]
            .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
            .join("");
        qwenSamples.push(
          makeRichSample(qwenModel.id, taskId, lang, r + 1, hex, { inTok: 60, outTok: 8, reaTok: 0 })
        );
      }
    }
    const qwenForensics = await analyzeAuditForensics({
      endpoints: [{ label: qwenModel.id, claimedModel: qwenModel.id, samples: qwenSamples }],
      library,
      thresholds,
      locale: "zh-CN",
    });
    expect(qwenForensics.endpoints[0].topSameVendorCandidates.length).toBeGreaterThan(0);

    // 2. Stealth uppercase hex inside lowercase CSS text must NOT be miscounted as lowercase hex
    const stealthUpperSamples = [
      makeRichSample("claude-opus-5-5", "imp_brand_primary", "en", 1, "--brand-primary: #3A7FC4;", {
        inTok: 65,
        outTok: 12,
        reaTok: 0,
      }),
      makeRichSample("claude-opus-5-5", "imp_ocean_surface", "en", 2, "background-color: #1D4ED8;", {
        inTok: 65,
        outTok: 12,
        reaTok: 0,
      }),
    ];
    const synRes = analyzeSyntaxAndBrandColors(
      { label: "stealth", claimedModel: "claude-opus-5-5", samples: stealthUpperSamples },
      null
    );
    expect(synRes.stats.hexTotal).toBe(2);
    expect(synRes.stats.hexLowerCount).toBe(0);

    // 3. computePairwiseMatrix does NOT flag duplicate_backend when two labels resolve to the SAME library model
    const refA = resolveReferenceModel(library, qwenModel.id);
    const refB = resolveReferenceModel(library, qwenModel.id.split("/")[1]);
    expect(refA?.id).toBe(refB?.id);
    const resolvedMap = new Map([
      ["alias-a", refA],
      ["alias-b", refB],
    ]);
    const pw = await computePairwiseMatrix(
      [
        { label: "alias-a", claimedModel: qwenModel.id, samples: qwenSamples },
        { label: "alias-b", claimedModel: qwenModel.id.split("/")[1], samples: qwenSamples },
      ],
      resolvedMap,
      library,
      thresholds
    );
    expect(pw.matrix).toHaveLength(1);
    expect(pw.matrix[0].suspectedSharedBackend).toBe(false);
    expect(pw.findings).toHaveLength(0);

    const gpt = await computePairwiseMatrix(
      [
        { label: "base", claimedModel: "openai/gpt-7-sol", samples: qwenSamples },
        { label: "pro", claimedModel: "gpt-7-sol-pro", samples: qwenSamples },
      ],
      new Map(),
      library,
      thresholds
    );
    expect(gpt.matrix[0].suspectedSharedBackend).toBe(false);

    // 4. saveCustomBaseline refuses to overwrite corrupted baselines.json
    const tmpDir = mkdtempSync(join(tmpdir(), "mp-corrupt-baseline-"));
    try {
      const corruptPath = join(tmpDir, "baselines.json");
      writeFileSync(corruptPath, "{ corrupted json !!!", "utf8");
      expect(() =>
        saveCustomBaseline(
          {
            id: "custom/test-model",
            displayName: "Test",
            aliases: ["test"],
            vendor: "custom",
            family: "custom",
            sublineage: "custom",
            isSingleton: false,
            sources: ["custom"],
            signatureSwatches: ["#112233"],
            cellCount: 1,
            cells: {
              "hex_random|en": { rgb: [[17, 34, 51]], syntaxCounts: {}, nTotal: 1, nValid: 1 },
            },
          },
          { baselinesFile: corruptPath }
        )
      ).toThrow(/corrupted/i);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 5. parseHeaderFlags never echoes secret material on invalid header syntax
    expect(() => parseHeaderFlags(["Authorization Bearer sk-super-secret-value-9999"])).toThrow(
      /Invalid --header entry/
    );
    try {
      parseHeaderFlags(["Authorization Bearer sk-super-secret-value-9999"]);
    } catch (err) {
      expect(String(err)).not.toContain("sk-super-secret-value-9999");
    }

    // 6. extractArchivedSigChecks restores sigCheck from single-check archive
    const extractedSig = extractArchivedSigChecks(
      {
        command: "check",
        model: "claude-opus-5-5",
        sigCheck: { status: "verified_strict", detail: "ok" },
      },
      [{ label: "claude-opus-5-5", claimedModel: "claude-opus-5-5", samples: [] }]
    );
    expect(extractedSig["claude-opus-5-5"]?.status).toBe("verified_strict");
  });
});
