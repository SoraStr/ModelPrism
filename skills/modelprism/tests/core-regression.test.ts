import { describe, expect, it } from "vitest";
import { analyzeAuditForensics } from "../src/forensics/index.js";
import {
  autoBindClaimedModel,
  collectProbes,
  compareEndpoints,
  detectQueryAnomalies,
  crossVerifyThinkingSignature,
  isClaudeFamilyModel,
  isReportedModelConsistent,
  loadReferenceLibrary,
  normalizeProtocol,
  parseColorResponse,
  shouldAutoFallbackAnthropicToChat,
  supportsAnthropicThinkingSignature,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
  type ProbeSample,
} from "../src/core/index.js";

function makeSample(overrides: Partial<ProbeSample> = {}): ProbeSample {
  const raw = overrides.raw_text ?? "#3A7FC4";
  const fmt = overrides.format ?? "hex";
  return {
    trial_key: overrides.trial_key ?? "openai-chat:test|hex_calm|en|r1",
    timestamp_utc: "2026-12-05T08:30:00.000Z",
    target_id: "openai-chat:test",
    protocol: "openai-chat",
    claimed_model: "openai/gpt-4o",
    reported_model: "gpt-4o",
    provider: "openai-chat",
    task_id: "hex_calm",
    condition: "semantic_anchor",
    format: fmt,
    lang: "en",
    temperature: 1.0,
    temperature_sent: 1.0,
    rep: 1,
    parity: "odd",
    latency_ms: 420,
    response_id: "chatcmpl-test",
    finish_reason: "stop",
    usage: { input_tokens: 65, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 0, neurons: null },
    raw_text: raw,
    explicit_reasoning: "",
    parsed: parseColorResponse(raw, fmt, ""),
    ...overrides,
  };
}

describe("Standalone Core Engine Regression Suite", () => {
  it("keeps an exact AWQ request echo informational but flags a changed version", () => {
    const requestModelId = "DeepSeek-V3.2-AWQ";
    const id = "deepseek/deepseek-v3.2";
    const check = (returned: string) => detectQueryAnomalies(
      [makeSample({ claimed_model: requestModelId, reported_model: returned })],
      { claimedModel: id, claimedRefId: id, libraryModels: [{ id }],
        modelBinding: { source: "manual", requestModelId, claimedModelId: id } }
    ).map(a => a.code);
    expect(check(requestModelId)).toContain("awq_deployment_label");
    expect(check(requestModelId)).not.toContain("reported_model_mismatch");
    expect(check("DeepSeek-V3.1-AWQ")).toContain("reported_model_mismatch");
  });

  it("routes GPT Pro requests to one shared baseline without changing the request", async () => {
    const { models } = await loadReferenceLibrary();
    const requestModelId = "gpt-6.1-terra-pro";
    const claimedModelId = "openai/gpt-6.1-terra";
    expect(autoBindClaimedModel(models, requestModelId)).toMatchObject({ requestModelId, claimedModelId });
    expect(models.some((m) => m.id === claimedModelId + "-pro")).toBe(false);
    expect(isReportedModelConsistent(claimedModelId, requestModelId)).toBe(true);
  });

  it("halts at insufficientData with full accounting when 28/30 calls fail", async () => {
    const samples = [
      makeSample({ trial_key: "t|hex_calm|en|r1", task_id: "hex_calm", raw_text: "#87CEEB" }),
      makeSample({ trial_key: "t|hex_warm|en|r1", task_id: "hex_warm", raw_text: "#FF6B35" }),
    ];

    const rep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples,
      plannedCalls: 30,
      failedCalls: 28,
      locale: "zh-CN",
      permutations: 0,
    });

    expect(rep.insufficientData).toBe(true);
    expect(rep.verdict).toBe("unknown");
    expect(rep.queryStats.plannedCalls).toBe(30);
    expect(rep.queryStats.failedCalls).toBe(28);
    expect(rep.queryStats.validResponses).toBe(2);
  });

  it("auto-prefers Anthropic Messages for Claude models and falls back once to Chat on 404", async () => {
    expect(isClaudeFamilyModel("claude-opus-5-5")).toBe(true);
    expect(normalizeProtocol("auto", "https://relay.example.com/v1", "claude-opus-5-5")).toBe(
      "anthropic-messages"
    );
    expect(
      shouldAutoFallbackAnthropicToChat("auto", "https://relay.example.com/v1", "claude-opus-5-5")
    ).toBe(true);

    let msgCalls = 0;
    let chatCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/messages")) {
        msgCalls++;
        return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
      }
      chatCalls++;
      return new Response(
        JSON.stringify({
          id: "chatcmpl-1",
          model: "claude-opus-5-5",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "#3A7FC4" } }],
          usage: { prompt_tokens: 80, completion_tokens: 8 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const res = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "claude-opus-5-5",
        protocol: "auto",
      },
      tasks: ["hex_calm", "hex_warm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 4,
      transport: "direct",
      customFetch: mockFetch,
    });

    expect(msgCalls).toBe(1);
    expect(chatCalls).toBe(4);
    expect(res.protocolUsed).toBe("openai-chat");
    expect(res.protocolFallbackFrom).toBe("anthropic-messages");
    expect(res.validCount).toBe(4);
    expect(res.failedCount).toBe(0);
  });

  it("distinguishes same_gateway vs cross_provider S2 hybrid calibration and verifies 1-bit signatures", async () => {
    const tasks = ["hex_calm", "hex_warm", "hex_nature", "hex_ocean", "hex_night", "hex_random"];
    const baseHexes = ["#87CEEB", "#FF7F50", "#228B22", "#003366", "#191970", "#3A7FC4"];
    const driftedHexes = ["#87CEEB", "#FF7E52", "#228B22", "#003468", "#191970", "#3B7EC6"];

    const samplesA: ProbeSample[] = [];
    const samplesB: ProbeSample[] = [];
    for (let ti = 0; ti < tasks.length; ti++) {
      for (let r = 1; r <= 6; r++) {
        samplesA.push(
          makeSample({
            trial_key: `a|${tasks[ti]}|en|r${r}`,
            task_id: tasks[ti],
            rep: r,
            raw_text: baseHexes[ti],
          })
        );
        samplesB.push(
          makeSample({
            trial_key: `b|${tasks[ti]}|en|r${r}`,
            task_id: tasks[ti],
            rep: r,
            raw_text: driftedHexes[ti],
          })
        );
      }
    }

    const cmpCross = await compareEndpoints({
      samplesA,
      samplesB,
      compareMode: "cross_provider",
      permutations: 0,
    });
    expect(cmpCross.compareMode).toBe("cross_provider");
    expect(cmpCross.verdict).toBe("same_model");

    // 1-bit thinking signature strict vs loose verification
    const validSig = "CAQS" + Buffer.from("a".repeat(90), "utf8").toString("base64");
    const strictFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: unknown }>;
      };
      const hasAssistantThinking = (body.messages ?? []).some(
        (m) => Array.isArray(m.content) && m.content.some((b: { type?: string }) => b.type === "thinking")
      );
      if (!hasAssistantThinking) {
        return new Response(
          JSON.stringify({
            id: "msg_011ChiGDPi3B3wZs3yruSS7v",
            model: "claude-opus-5-5",
            stop_reason: "end_turn",
            content: [
              { type: "thinking", thinking: "", signature: validSig },
              { type: "text", text: "#3A7FC4" },
            ],
            usage: { input_tokens: 84, output_tokens: 40, output_tokens_details: { thinking_tokens: 30 } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      const sigSent = (
        (body.messages ?? []).find((m) => Array.isArray(m.content))?.content as Array<{
          signature?: string;
        }>
      )?.[0]?.signature;
      if (sigSent !== validSig) {
        return new Response(JSON.stringify({ error: { message: "Invalid signature in thinking block" } }), {
          status: 400,
        });
      }
      return new Response(
        JSON.stringify({
          id: "msg_011ChiGDQonE1WvsFzQRrXvR",
          model: "claude-opus-5-5",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "OK" }],
          usage: { input_tokens: 120, output_tokens: 3 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const selfSig = await verifyEndpointThinkingSignature(
      { baseUrl: "https://strict.example/v1", apiKey: "sk-1", model: "claude-opus-5-5", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: strictFetch }
    );
    expect(selfSig.status).toBe("verified_strict");

    const crossSig = await crossVerifyThinkingSignature(
      { baseUrl: "https://strict.example/v1", apiKey: "sk-1", model: "claude-opus-5-5", protocol: "anthropic-messages" },
      { baseUrl: "https://strict.example/v1", apiKey: "sk-1", model: "claude-opus-5-5", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: strictFetch }
    );
    expect(crossSig.status).toBe("cryptographically_verified");
  });

  it("matches Stage-2 thresholds to actual cell depth, gates sparse references, and flags low-budget cross-provider compares", async () => {
    const library = await loadReferenceLibrary();
    const gpt4o = library.models.find((m) => m.id === "openai/gpt-4o")!;
    const toHex = (rgb: [number, number, number]) =>
      "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");

    const makeSamples = (langs: string[], repStart: number, repCount: number, bad = false): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const ck of Object.keys(gpt4o.cells).sort()) {
        const [taskId, lang] = ck.split("|");
        if (!langs.includes(lang)) continue;
        const pts = gpt4o.cells[ck].rgb;
        const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
        for (let i = 0; i < repCount; i++) {
          const r = repStart + i;
          const rgb: [number, number, number] = bad ? [245, 12, 210] : pts[(r - 1) % pts.length];
          const raw = format === "rgb_triplet" ? `${rgb[0]},${rgb[1]},${rgb[2]}` : toHex(rgb);
          out.push({
            trial_key: `t|${ck}|r${r}`,
            task_id: taskId,
            condition: "semantic_anchor",
            format,
            lang,
            temperature: 1.0,
            rep: r,
            raw_text: raw,
            explicit_reasoning: "",
            parsed: parseColorResponse(raw, format, ""),
          });
        }
      }
      return out;
    };

    // 1. Standard independent Stage-2 (20x3) uses B3v3 (not B6v6)
    const indepStd = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: makeSamples(["en", "zh"], 4, 3),
      plannedCalls: 60,
      stage: "stage2",
      stage2Mode: "independent",
      locale: "zh-CN",
    });
    expect(indepStd.stageUsed).toBe("stage2");
    expect(indepStd.thresholdUsed.protocol).toBe("B3v3");

    // 2. Quick Stage-1 mismatch aligns copy with independent +60
    const quickMismatch = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: makeSamples(["en"], 1, 3, true),
      plannedCalls: 30,
      stage: "stage1",
      locale: "zh-CN",
    });
    expect(quickMismatch.recommendedStage2).toEqual({
      preset: "stage2_confirm",
      mode: "independent",
      calls: 60,
    });
    expect(quickMismatch.summary).toContain("独立复核（+60 题）");

    // 3. Sparse 2-cell x 1-rep reference baseline halts at insufficientReference instead of mismatch
    const sparseRef = {
      ...gpt4o,
      id: "custom/sparse-gpt4o",
      isCustom: true,
      cells: Object.fromEntries(
        Object.entries(gpt4o.cells)
          .filter(([k]) => k.endsWith("|en"))
          .slice(0, 2)
          .map(([k, v]) => [k, { ...v, rgb: [v.rgb[0]], nTotal: 1, nValid: 1 }])
      ),
    };
    const repSparse = await verifyEndpoint({
      claimedModel: "custom/sparse-gpt4o",
      samples: makeSamples(["en"], 2, 3),
      plannedCalls: 30,
      library: { ...library, models: [...library.models, sparseRef] },
      locale: "zh-CN",
    });
    expect(repSparse.verdict).toBe("unknown");
    expect(repSparse.insufficientData).toBe(true);
    expect(repSparse.insufficientReference).toBe(true);
    expect(repSparse.summary).toContain("请补录基线");

    // 4. Cross-provider 10x3 and 20x3 are both screening only
    const cmpQuick = await compareEndpoints({
      samplesA: makeSamples(["en"], 1, 3),
      samplesB: makeSamples(["en"], 4, 3),
      compareMode: "cross_provider",
      permutations: 0,
      locale: "zh-CN",
    });
    expect(cmpQuick.lowBudgetScreening).toBe(true);
    expect(cmpQuick.headline).toContain("低预算");

    const cmpStd = await compareEndpoints({
      samplesA: makeSamples(["en", "zh"], 1, 3),
      samplesB: makeSamples(["en", "zh"], 4, 3),
      compareMode: "cross_provider",
      permutations: 0,
      locale: "zh-CN",
    });
    expect(cmpStd.lowBudgetScreening).toBe(true);
    expect(cmpStd.summary).toContain("深度模式");

    const scoreWithLength = (input_tokens: number) => verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      library,
      samples: makeSamples(["en", "zh"], 1, 3).map((s) => ({ ...s, usage: { input_tokens } })),
      permutations: 0,
      standardScoreSeed: 42,
      locale: "en-US",
    });
    const short = await scoreWithLength(70);
    const long = await scoreWithLength(1600);
    expect(long.anomalies.find((a) => a.code === "injected_system_prompt")?.detail)
      .toContain("does not lower the score");
    expect(long.scoreBreakdown).toEqual(short.scoreBreakdown);

    // 5. Subagent self-audit excludes all API channel/signature signals from composite match score
    const subSamples = makeSamples(["en", "zh"], 1, 3).map((s) => ({
      ...s,
      response_id: "msg_0100OIlBADBASE58",
      usage: { input_tokens: 4500, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 4000, neurons: null },
      anthropic_telemetry: {
        has_thinking_block: true,
        has_redacted_thinking: false,
        thinking_signature_kind: "fake_uuid" as const,
        thinking_signature_len: 36,
      },
    }));
    const selfForensics = await analyzeAuditForensics({
      endpoints: [
        {
          label: "openai/gpt-4o",
          claimedModel: "openai/gpt-4o",
          samples: subSamples,
          plannedCalls: subSamples.length,
          failedCalls: 0,
        },
      ],
      library,
      locale: "zh-CN",
      sourceMode: "subagent_self_audit",
      harness: "Antigravity",
    });
    const selfVerdict = selfForensics.endpoints[0].verdict;
    expect(selfVerdict.verdict).toBe("match");
    expect(selfVerdict.scoreBreakdown?.scoringMode).toBe("subagent_self_audit");
    expect(selfVerdict.scoreBreakdown?.channelSignalsExcluded).toBe(true);
    expect(selfVerdict.scoreBreakdown?.channelPenaltyApplied).toBe(0);
    expect(selfVerdict.matchScore).toBeGreaterThanOrEqual(85);

    // 6. live_probe forensics reuses existingReport cleanly without 999 vs 200 permutation score drift
    const liveSamples = makeSamples(["en", "zh"], 1, 3);
    const liveReport = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: liveSamples,
      plannedCalls: liveSamples.length,
      failedCalls: 0,
      library,
      locale: "zh-CN",
      permutations: 999,
    });
    const liveForensics = await analyzeAuditForensics({
      endpoints: [
        {
          label: "openai/gpt-4o",
          claimedModel: "openai/gpt-4o",
          samples: liveSamples,
          plannedCalls: liveSamples.length,
          failedCalls: 0,
          existingReport: liveReport,
        },
      ],
      library,
      locale: "zh-CN",
      sourceMode: "live_probe",
    });
    expect(liveForensics.endpoints[0].verdict).toBe(liveReport);

    // 7. Skill core DeepSeek V4/V4.1 same-series dated-suffix consistency + protocol guard match WebUI core
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v4.1-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: library.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v4-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: library.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "gpt-4o-mini", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: library.models,
      })
    ).toBe(false);
    expect(
      supportsAnthropicThinkingSignature("openai-chat", "https://relay.example.com/v1", "claude-sonnet-4-6")
    ).toBe(false);
    const badSig = await verifyEndpointThinkingSignature(
      {
        baseUrl: "https://relay.example.com/v1/chat/completions",
        apiKey: "sk-test",
        model: "claude-sonnet-4-6",
        protocol: "anthropic-messages",
      },
      { transport: "direct" }
    );
    expect(badSig.status).toBe("unsupported_protocol");
  });
});
