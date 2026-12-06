import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applySignatureCheckToReport,
  CHANNEL_PURITY_POOL_CAP,
  classifyThinkingSignature,
  collectProbes,
  crossVerifyThinkingSignature,
  detectQueryAnomalies,
  distanceToCompositeColorScore,
  extractCompletion,
  flipOneBitInSignature,
  isAnthropicAdaptiveOnlyModel,
  isClaudeFamilyModel,
  normalizeProtocol,
  parseColorResponse,
  shouldAutoFallbackAnthropicToChat,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
  type ProbeSample,
  type ReferenceLibraryData,
  type ThresholdsData,
} from "../src/core/index.js";
import {
  APP_VERSION,
  RELEASE_NOTES,
  shouldShowReleaseNotes,
} from "../src/web/releaseNotes.js";

function makeAnthropicSample(overrides: Partial<ProbeSample> = {}): ProbeSample {
  const rawText = overrides.raw_text ?? "#87CEEB";
  const format = overrides.format ?? "hex";
  return {
    trial_key: overrides.trial_key ?? "t|hex_calm|en|T1.0|r1",
    protocol: "anthropic-messages",
    claimed_model: "claude-fable-5-2",
    reported_model: "claude-fable-5-2",
    task_id: "hex_calm",
    condition: "semantic_anchor",
    format,
    lang: "en",
    temperature: 1.0,
    rep: 1,
    latency_ms: 1200,
    response_id: "msg_011Chh9XsyMnEJmTyqfXTSrP",
    finish_reason: "end_turn",
    usage: {
      input_tokens: 84,
      output_tokens: 9,
      reasoning_tokens: 0,
      cached_tokens: 0,
    },
    raw_text: rawText,
    explicit_reasoning: "",
    parsed: parseColorResponse(rawText, format, ""),
    ...overrides,
  };
}

describe("Anthropic Adaptive Thinking, Forensic Anomalies & 1-bit Signature Verification", () => {
  it("extracts thinking_tokens and redacted thinking block metadata from Anthropic /v1/messages", () => {
    const fakeProtoSig =
      "CAQS7gUKEAgUGAI4AUIIdGhpbmtpbmcSD" + "A".repeat(80);
    const extracted = extractCompletion(
      {
        id: "msg_011Chh9NFQHuPAewK5TUWrr3",
        model: "claude-fable-5-2",
        stop_reason: "end_turn",
        content: [
          { type: "thinking", thinking: "", signature: fakeProtoSig },
          { type: "text", text: "#87CEEB" },
        ],
        usage: {
          input_tokens: 84,
          output_tokens: 41,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens_details: { thinking_tokens: 32 },
          service_tier: "standard",
          inference_geo: "global",
          speed: "standard",
        },
      },
      "claude-fable-5-2",
      "anthropic"
    );

    expect(extracted.raw_text).toBe("#87CEEB");
    expect(extracted.usage.reasoning_tokens).toBe(32);
    expect(extracted.anthropic_telemetry?.has_thinking_block).toBe(true);
    expect(extracted.anthropic_telemetry?.thinking_signature_kind).toBe("anthropic_proto");
    expect(extracted.anthropic_telemetry?.thinking_signature_len).toBe(fakeProtoSig.length);
    expect(extracted.anthropic_telemetry?.speed).toBe("standard");
    expect(extracted.anthropic_telemetry?.inference_geo).toBe("global");

    expect(classifyThinkingSignature("17b35052-e5fc-4277-9c0b-651988e604d4")).toBe("fake_uuid");
    expect(isAnthropicAdaptiveOnlyModel("claude-fable-5-2")).toBe(true);
    expect(isAnthropicAdaptiveOnlyModel("anthropic/claude-opus-5.5")).toBe(true);
    expect(isAnthropicAdaptiveOnlyModel("claude-sonnet-4-5-20250929")).toBe(false);
  });

  it("sends adaptive thinking on Claude 5.x, folds system prompt, and retries on max_tokens truncation", async () => {
    const seenBodies: Record<string, unknown>[] = [];
    let callIdx = 0;

    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenBodies.push(body);
      callIdx++;

      // First call truncates inside thinking at max_tokens=512 -> should retry with 1024
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            id: "msg_011Chh9XsyMnEJmTyqfXTSrP",
            model: "claude-fable-5-2",
            stop_reason: "max_tokens",
            content: [{ type: "thinking", thinking: "", signature: "CAQS" + "A".repeat(120) }],
            usage: {
              input_tokens: 88,
              output_tokens: 512,
              output_tokens_details: { thinking_tokens: 512 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          id: "msg_011Chh9XsyMnEJmTyqfXTSrQ",
          model: "claude-fable-5-2",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "", signature: "CAQS" + "B".repeat(120) },
            { type: "text", text: "#87CEEB" },
          ],
          usage: {
            input_tokens: 88,
            output_tokens: 42,
            output_tokens_details: { thinking_tokens: 33 },
            service_tier: "standard",
            speed: "standard",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const res = await collectProbes({
      target: {
        baseUrl: "https://example.com/v1",
        apiKey: "sk-test-key",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
        reasoningMode: "high",
        foldSystemIntoUser: true,
      },
      preset: "quick",
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: mockFetch,
    });

    expect(seenBodies.length).toBe(2);
    expect(seenBodies[0].system).toBeUndefined();
    expect(seenBodies[0].thinking).toEqual({ type: "adaptive" });
    expect(seenBodies[0].output_config).toEqual({ effort: "high" });
    expect(seenBodies[0].max_tokens).toBe(512);
    expect(seenBodies[1].max_tokens).toBe(1024);
    expect(res.validCount).toBe(1);
    expect(res.samples[0].usage?.reasoning_tokens).toBe(33);
    expect(res.samples[0].anthropic_telemetry?.thinking_signature_kind).toBe("anthropic_proto");
  });

  it("detects pong interception, mild ~300 tok prompt injection, non-Base58 msg_01, fake UUID & oversized zero-think sigs", () => {
    const samples: ProbeSample[] = [
      // 2 pong stubs
      makeAnthropicSample({
        trial_key: "p1",
        response_id: "msg_ping1796408127486488799",
        raw_text: "pong",
        parsed: parseColorResponse("pong", "hex", ""),
        usage: { input_tokens: 1, output_tokens: 1, reasoning_tokens: 0 },
      }),
      makeAnthropicSample({
        trial_key: "p2",
        response_id: "msg_ping1796408127486488800",
        raw_text: "pong",
        parsed: parseColorResponse("pong", "hex", ""),
        usage: { input_tokens: 1, output_tokens: 1, reasoning_tokens: 0 },
      }),
      // 6 non-Base58 msg_01 IDs + mild ~320 token injection + fake UUID + oversized zero-think
      ...Array.from({ length: 6 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `n${i}`,
          rep: i + 1,
          // Contains forbidden Base62 chars '0', 'O', 'I', 'l' after msg_01
          response_id: `msg_011Chh9YAJ9tM2jL0OIl1vS${i}`,
          usage: { input_tokens: 320, output_tokens: 45, reasoning_tokens: 0 },
          anthropic_telemetry: {
            has_thinking_block: true,
            thinking_signature_kind: i < 2 ? "fake_uuid" : "anthropic_proto",
            thinking_signature_len: i < 2 ? 36 : 4200,
            thinking_signature_prefix: i < 2 ? "17b35052-e5fc-42" : "CAQS9xkKEAgTGAI4",
          },
        })
      ),
    ];

    const anomalies = detectQueryAnomalies(samples, {
      locale: "zh-CN",
      claimedModel: "claude-fable-5-2",
    });
    const codes = new Set(anomalies.map((a) => a.code));

    expect(codes.has("probe_interception_pong")).toBe(true);
    expect(codes.has("injected_system_prompt")).toBe(true);
    expect(codes.has("non_canonical_anthropic_id")).toBe(true);
    expect(codes.has("forged_thinking_signature")).toBe(true);
    expect(codes.has("thinking_signature_size_anomaly")).toBe(true);
    // Should NOT falsely flag hidden_token_overhead when has_thinking_block is true
    expect(codes.has("hidden_token_overhead")).toBe(false);
  });

  it("does not flag canonical 100% Base58 msg_01 IDs or normal ~85 input tokens", () => {
    const cleanSamples = Array.from({ length: 8 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `c${i}`,
        rep: i + 1,
        response_id: `msg_011Chh9XsyMnEJmTyqfXTSr${"ABCDEFGH"[i]}`,
        usage: { input_tokens: 84, output_tokens: 9, reasoning_tokens: 0 },
        anthropic_telemetry: {
          has_thinking_block: false,
          thinking_signature_kind: "none",
          thinking_signature_len: 0,
        },
      })
    );
    const anomalies = detectQueryAnomalies(cleanSamples, {
      locale: "en-US",
      claimedModel: "claude-fable-5-2",
    });
    const codes = new Set(anomalies.map((a) => a.code));
    expect(codes.has("non_canonical_anthropic_id")).toBe(false);
    expect(codes.has("injected_system_prompt")).toBe(false);
    expect(codes.has("probe_interception_pong")).toBe(false);
    expect(codes.has("forged_thinking_signature")).toBe(false);
  });

  it("runs 1-bit thinking signature self-check and cross-endpoint verification accurately", async () => {
    const validSig = Buffer.concat([
      Buffer.from([0x08, 0x04, 0x12, 0x30]),
      Buffer.alloc(48, 0x42),
    ]).toString("base64");
    const flipped = flipOneBitInSignature(validSig);
    expect(flipped).not.toBe(validSig);
    expect(flipped.length).toBe(validSig.length);

    // Strict endpoint: rejects any signature !== validSig with HTTP 400
    const strictFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: unknown }> };
      const msgs = body.messages ?? [];
      if (msgs.length === 1) {
        return new Response(
          JSON.stringify({
            id: "msg_011Chh9XsyMnEJmTyqfXTSrP",
            model: "claude-fable-5-2",
            content: [
              { type: "thinking", thinking: "", signature: validSig },
              { type: "text", text: "#4A90E2" },
            ],
            usage: { input_tokens: 32, output_tokens: 30, output_tokens_details: { thinking_tokens: 21 } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      const assistantBlocks = Array.isArray(msgs[1]?.content)
        ? (msgs[1].content as Array<{ type?: string; signature?: string }>)
        : [];
      const tb = assistantBlocks.find((b) => b.type === "thinking");
      if (tb?.signature === validSig) {
        return new Response(
          JSON.stringify({ id: "msg_011Chh9XsyMnEJmTyqfXTSrQ", content: [{ type: "text", text: "OK" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ error: { message: "messages.1.content.0: Invalid `signature` in `thinking` block" } }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    };

    const strictRes = await verifyEndpointThinkingSignature(
      { baseUrl: "https://strict.example/v1", apiKey: "sk-1", model: "claude-fable-5-2", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: strictFetch }
    );
    expect(strictRes.status).toBe("verified_strict");
    expect(strictRes.tamperHttpStatus).toBe(400);

    // Loose proxy: accepts tampered signature with HTTP 200
    const looseFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          id: "msg_011Chh9YAJ9tM2jL0BS61vSt",
          model: "claude-fable-5-2",
          content: [
            { type: "thinking", thinking: "", signature: validSig },
            { type: "text", text: "#4A7C9B" },
          ],
          usage: { input_tokens: 32, output_tokens: 30, output_tokens_details: { thinking_tokens: 21 } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const looseRes = await verifyEndpointThinkingSignature(
      { baseUrl: "https://loose.example/v1", apiKey: "sk-2", model: "claude-fable-5-2", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: looseFetch }
    );
    expect(looseRes.status).toBe("ignored_by_proxy");
    expect(looseRes.tamperHttpStatus).toBe(200);

    // Cross-verify: loose source -> strict verifier (accepts unmodified 200, rejects 1-bit flip 400)
    const crossFetch: typeof fetch = async (url, init) => {
      if (String(url).includes("strict.example")) return strictFetch(url, init);
      return looseFetch(url, init);
    };
    const crossRes = await crossVerifyThinkingSignature(
      { baseUrl: "https://loose.example/v1", apiKey: "sk-2", model: "claude-fable-5-2", protocol: "anthropic-messages" },
      { baseUrl: "https://strict.example/v1", apiKey: "sk-1", model: "claude-fable-5-2", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: crossFetch }
    );
    expect(crossRes.status).toBe("cryptographically_verified");
    expect(crossRes.originalHttpStatus).toBe(200);
    expect(crossRes.tamperedHttpStatus).toBe(400);

    // Verify observedCotRate is populated on VerificationReport
    const dummySamples = [
      makeAnthropicSample({
        trial_key: "v1",
        task_id: "hex_calm",
        lang: "en",
        usage: { input_tokens: 84, output_tokens: 30, reasoning_tokens: 22 },
      }),
      makeAnthropicSample({
        trial_key: "v2",
        task_id: "hex_warm",
        lang: "en",
        raw_text: "#FF7E5F",
        parsed: parseColorResponse("#FF7E5F", "hex", ""),
        usage: { input_tokens: 84, output_tokens: 9, reasoning_tokens: 0 },
      }),
    ];
    const vRep = await verifyEndpoint({
      claimedModel: "claude-fable-5-2",
      samples: dummySamples,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(vRep.observedCotRate).toBe(0.5);
    expect(vRep.reasoningProfileUsed).toBe("cot_low");
  });

  it("triggers What's New release notes automatically on every version update", () => {
    expect(APP_VERSION).toBe("1.5.2");
    expect(RELEASE_NOTES.length).toBeGreaterThanOrEqual(2);
    expect(RELEASE_NOTES[0].version).toBe(APP_VERSION);

    expect(shouldShowReleaseNotes(null)).toBe(true);
    expect(shouldShowReleaseNotes("")).toBe(true);
    expect(shouldShowReleaseNotes("1.5.1")).toBe(true);
    expect(shouldShowReleaseNotes("1.5.2")).toBe(false);
    expect(shouldShowReleaseNotes("1.5.2", "1.5.3")).toBe(true);

    for (const rel of RELEASE_NOTES) {
      expect(rel.headline["zh-CN"].length).toBeGreaterThan(0);
      expect(rel.headline["en-US"].length).toBeGreaterThan(0);
      expect(rel.items.length).toBeGreaterThan(0);
      for (const item of rel.items) {
        expect(item.title["zh-CN"].length).toBeGreaterThan(0);
        expect(item.title["en-US"].length).toBeGreaterThan(0);
        expect(item.detail["zh-CN"].length).toBeGreaterThan(0);
        expect(item.detail["en-US"].length).toBeGreaterThan(0);
      }
    }
  });

  it("computes composite match score with capped -15 channel pool, hard caps, live 1-bit boost, and channel-free subagent self-audit mode", async () => {
    // 1. Scale-invariant curve check across different tau scales
    expect(distanceToCompositeColorScore(0, 0.059)).toBe(100);
    expect(distanceToCompositeColorScore(0.059, 0.059)).toBe(75);
    expect(distanceToCompositeColorScore(0.348, 0.348)).toBe(75);
    expect(distanceToCompositeColorScore(0.059 * 1.35, 0.059)).toBe(59);
    expect(distanceToCompositeColorScore(0.348 * 1.35, 0.348)).toBe(59);

    const library = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "public/data/reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const gpt4o = library.models.find((m) => m.id === "openai/gpt-4o")!;
    expect(gpt4o).toBeTruthy();

    const buildGenuineSamples = (
      mutator?: (s: ProbeSample, idx: number) => ProbeSample
    ): ProbeSample[] => {
      const cells = Object.entries(gpt4o.cells)
        .filter(([k]) => k.endsWith("|en") || k.endsWith("|zh"))
        .slice(0, 14);
      const out: ProbeSample[] = [];
      let idx = 0;
      for (const [ck, cell] of cells) {
        const [taskId, lang] = ck.split("|");
        const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
        for (let r = 0; r < 3; r++) {
          const rgb = cell.rgb[r % cell.rgb.length];
          const raw =
            format === "rgb_triplet"
              ? `${rgb[0]},${rgb[1]},${rgb[2]}`
              : "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
          const base: ProbeSample = makeAnthropicSample({
            trial_key: `t|${taskId}|${lang}|T1.0|r${r + 1}`,
            claimed_model: "openai/gpt-4o",
            reported_model: "gpt-4o",
            task_id: taskId,
            lang: lang as "en" | "zh",
            format,
            rep: r + 1,
            raw_text: raw,
            response_id: `msg_011ChiGDPi3B3wZs3yruSS7${["A", "B", "C"][r]}`,
            usage: { input_tokens: 72, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 0 },
          });
          out.push(mutator ? mutator(base, idx) : base);
          idx++;
        }
      }
      return out;
    };

    // 2. Clean genuine endpoint + live 1-bit signature boost (idempotent)
    const cleanSamples = buildGenuineSamples();
    const cleanRep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: cleanSamples,
      plannedCalls: cleanSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 100,
    });
    expect(cleanRep.verdict).toBe("match");
    expect(cleanRep.matchScore).toBeGreaterThanOrEqual(85);
    expect(cleanRep.scoreBreakdown?.channelSignalsExcluded).toBe(false);
    expect(cleanRep.scoreBreakdown?.channelPenaltyApplied).toBe(0);

    const strictSig = {
      status: "verified_strict" as const,
      responseId: "msg_011ChiGDPi3B3wZs3yruSS7v",
      signatureKind: "anthropic_proto" as const,
      signatureLen: 140,
      thinkingTokens: 32,
      tamperHttpStatus: 400,
      tamperDetail: "Invalid signature",
      elapsedMs: 320,
    };
    const boosted = applySignatureCheckToReport(cleanRep, strictSig);
    const boostedTwice = applySignatureCheckToReport(boosted, strictSig);
    expect(boosted.matchScore).toBe(Math.min(100, cleanRep.matchScore + 4));
    expect(boostedTwice.matchScore).toBe(boosted.matchScore);
    expect(boosted.scoreBreakdown?.adjustments.some((a) => a.code === "sig_verified_strict")).toBe(
      true
    );

    // 3. Reverse-engineered Kiro-style genuine base: forged UUID sig (-8) + heavy injection (-10) + non-canon ID (-4) = -22 raw -> capped at -15 pool!
    const kiroSamples = buildGenuineSamples((s) => ({
      ...s,
      response_id: "msg_0100OIlINVALIDBASE58ID99",
      usage: { input_tokens: 4200, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 3800 },
      anthropic_telemetry: {
        has_thinking_block: true,
        has_redacted_thinking: false,
        thinking_signature_kind: "fake_uuid",
        thinking_signature_len: 36,
      },
    }));
    const kiroEndpointRep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: kiroSamples,
      plannedCalls: kiroSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 100,
      scoringMode: "endpoint",
    });
    expect(kiroEndpointRep.verdict).toBe("match");
    expect(kiroEndpointRep.scoreBreakdown?.channelPenaltyCap).toBe(CHANNEL_PURITY_POOL_CAP);
    expect(kiroEndpointRep.scoreBreakdown?.channelPenaltyRaw).toBe(22);
    expect(kiroEndpointRep.scoreBreakdown?.channelPenaltyApplied).toBe(15);
    // Genuine base model behind reverse proxy stays clearly above swap territory (73-88), NOT crushed to <50!
    expect(kiroEndpointRep.matchScore).toBeGreaterThanOrEqual(73);
    expect(kiroEndpointRep.matchScore).toBeLessThanOrEqual(88);

    // 4. Same samples under `subagent_self_audit`: ALL channel/signature/token/ID signals excluded!
    const subagentRep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: kiroSamples,
      plannedCalls: kiroSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 100,
      scoringMode: "subagent_self_audit",
      signatureCheck: strictSig, // must be ignored in subagent_self_audit!
    });
    expect(subagentRep.scoreBreakdown?.scoringMode).toBe("subagent_self_audit");
    expect(subagentRep.scoreBreakdown?.channelSignalsExcluded).toBe(true);
    expect(subagentRep.scoreBreakdown?.channelPenaltyApplied).toBe(0);
    expect(subagentRep.scoreBreakdown?.channelPenaltyCap).toBe(0);
    expect(
      subagentRep.scoreBreakdown?.adjustments.some(
        (a) => a.category === "channel_purity" || a.code === "sig_verified_strict"
      )
    ).toBe(false);
    expect(subagentRep.matchScore).toBeGreaterThanOrEqual(cleanRep.matchScore - 1);

    // 5. Hard red-line cap: mixed_upstream_telemetry caps endpoint mode at <= 55, but is ignored in subagent_self_audit
    const mixedSamples = buildGenuineSamples((s, i) => ({
      ...s,
      usage: {
        input_tokens: i % 2 === 0 ? 75 : 2800,
        output_tokens: 8,
        reasoning_tokens: 0,
        cached_tokens: 0,
      },
    }));
    const mixedEndpoint = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: mixedSamples,
      plannedCalls: mixedSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
      scoringMode: "endpoint",
    });
    expect(mixedEndpoint.matchScore).toBeLessThanOrEqual(55);
    expect(mixedEndpoint.scoreBreakdown?.effectiveCap).toBe(55);

    // 6. Unattributed blind run fails ABG-Core and caps <= 58 in BOTH endpoint and subagent_self_audit
    const randomUnlistedSamples = buildGenuineSamples((s, i) => {
      const syntheticHex = i % 3 === 0 ? "#12EF34" : i % 3 === 1 ? "#FE12AB" : "#010203";
      return {
        ...s,
        claimed_model: "mystery/unlisted-x",
        reported_model: "mystery/unlisted-x",
        format: "hex",
        task_id: s.task_id.replace(/^rgb_/, "hex_"),
        raw_text: syntheticHex,
        parsed: parseColorResponse(syntheticHex, "hex", ""),
      };
    });
    const blindSubagent = await verifyEndpoint({
      claimedModel: "mystery/unlisted-x",
      samples: randomUnlistedSamples,
      plannedCalls: randomUnlistedSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
      scoringMode: "subagent_self_audit",
    });
    expect(blindSubagent.verdict).toBe("unknown");
    expect(blindSubagent.attributionGate?.passed).toBe(false);
    expect(blindSubagent.matchScore).toBeLessThanOrEqual(58);
  });
});

describe("Auto protocol for Claude-family models (Anthropic Messages first, Chat fallback)", () => {
  it("detects Claude-family model IDs and chooses Anthropic-first with fallback only for ambiguous auto URLs", () => {
    expect(isClaudeFamilyModel("claude-opus-5-5")).toBe(true);
    expect(isClaudeFamilyModel("anthropic/claude-fable-5.2")).toBe(true);
    expect(isClaudeFamilyModel("[次]claude-sonnet-4-6")).toBe(true);
    expect(isClaudeFamilyModel("claude35-sonnet")).toBe(true);
    expect(isClaudeFamilyModel("gpt-4o")).toBe(false);
    expect(isClaudeFamilyModel("gemini-3.8-flash")).toBe(false);
    expect(isClaudeFamilyModel("claudette-7b")).toBe(false);

    // Ambiguous relay URL + auto + Claude model -> Anthropic Messages with Chat fallback
    expect(normalizeProtocol("auto", "https://relay.example.com/v1", "claude-opus-5-5")).toBe(
      "anthropic-messages"
    );
    expect(
      shouldAutoFallbackAnthropicToChat("auto", "https://relay.example.com/v1", "claude-opus-5-5")
    ).toBe(true);
    expect(
      shouldAutoFallbackAnthropicToChat("auto", "https://relay.example.com", "anthropic/claude-sonnet-5.5")
    ).toBe(true);

    // Non-Claude model on relay -> stays openai-chat without Anthropic handshake
    expect(normalizeProtocol("auto", "https://relay.example.com/v1", "gpt-4o")).toBe("openai-chat");
    expect(shouldAutoFallbackAnthropicToChat("auto", "https://relay.example.com/v1", "gpt-4o")).toBe(
      false
    );

    // Explicit URL paths / official Anthropic / OpenAI-only prefixes do not trigger fallback
    expect(
      normalizeProtocol("auto", "https://relay.example.com/v1/chat/completions", "claude-opus-5-5")
    ).toBe("openai-chat");
    expect(
      shouldAutoFallbackAnthropicToChat(
        "auto",
        "https://relay.example.com/v1/chat/completions",
        "claude-opus-5-5"
      )
    ).toBe(false);
    expect(normalizeProtocol("auto", "https://api.anthropic.com", "claude-opus-5-5")).toBe(
      "anthropic-messages"
    );
    expect(shouldAutoFallbackAnthropicToChat("auto", "https://api.anthropic.com", "claude-opus-5-5")).toBe(
      false
    );
    expect(
      normalizeProtocol("auto", "https://relay.example.com/v1/messages", "claude-opus-5-5")
    ).toBe("anthropic-messages");
    expect(
      shouldAutoFallbackAnthropicToChat("auto", "https://relay.example.com/v1/messages", "claude-opus-5-5")
    ).toBe(false);
    expect(
      normalizeProtocol("auto", "https://dashscope.aliyuncs.com/compatible-mode/v1", "claude-opus-5-5")
    ).toBe("openai-chat");
    expect(
      normalizeProtocol("auto", "https://generativelanguage.googleapis.com/v1beta/openai", "claude-opus-5-5")
    ).toBe("openai-chat");

    // Explicit user protocol selection never auto-falls back
    expect(
      shouldAutoFallbackAnthropicToChat("anthropic-messages", "https://relay.example.com/v1", "claude-opus-5-5")
    ).toBe(false);
    expect(
      shouldAutoFallbackAnthropicToChat("openai-chat", "https://relay.example.com/v1", "claude-opus-5-5")
    ).toBe(false);
  });

  it("uses Anthropic Messages when relay supports /v1/messages under auto protocol", async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      expect(url).toBe("https://relay.example.com/v1/messages");
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["x-api-key"]).toBe("sk-relay-test");
      expect(headers["anthropic-version"]).toBe("2023-06-01");
      return new Response(
        JSON.stringify({
          id: "msg_011ChiGDPi3B3wZs3yruSS7v",
          model: "claude-opus-5-5",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "", signature: "CAQS" + "A".repeat(80) },
            { type: "text", text: "#3A7FC4" },
          ],
          usage: {
            input_tokens: 84,
            output_tokens: 30,
            output_tokens_details: { thinking_tokens: 21 },
            service_tier: "standard",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const res = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-relay-test",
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

    expect(res.protocolUsed).toBe("anthropic-messages");
    expect(res.protocolFallbackFrom).toBeUndefined();
    expect(res.validCount).toBe(4);
    expect(res.failedCount).toBe(0);
    expect(calledUrls).toHaveLength(4);
    expect(calledUrls.every((u) => u.endsWith("/v1/messages"))).toBe(true);
    expect(res.samples.every((s) => s.protocol === "anthropic-messages")).toBe(true);
    expect(res.samples.every((s) => s.trial_key.startsWith("anthropic-messages:claude-opus-5-5|"))).toBe(true);
    expect(res.samples[0].anthropic_telemetry?.thinking_signature_kind).toBe("anthropic_proto");
  });

  it("probes /v1/messages once and cleanly falls back to /v1/chat/completions on 404/401/500/empty-JSON", async () => {
    const failureCases: Array<{
      name: string;
      failResponse: () => Promise<Response> | Response;
    }> = [
      {
        name: "HTTP 404",
        failResponse: () => new Response(JSON.stringify({ error: "Not found" }), { status: 404 }),
      },
      {
        name: "HTTP 401 x-api-key rejected",
        failResponse: () => new Response(JSON.stringify({ error: "Bearer token required" }), { status: 401 }),
      },
      {
        name: "HTTP 502 bad gateway on messages",
        failResponse: () => new Response("Bad Gateway", { status: 502 }),
      },
      {
        name: "HTTP 200 HTML page",
        failResponse: () => new Response("<!doctype html><html>Not Found</html>", { status: 200 }),
      },
      {
        name: "HTTP 200 JSON error envelope",
        failResponse: () =>
          new Response(JSON.stringify({ error: { message: "Unsupported endpoint" } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      },
      {
        name: "Network/CORS TypeError on /messages",
        failResponse: () => Promise.reject(new TypeError("Failed to fetch")),
      },
    ];

    for (const tc of failureCases) {
      let messagesCalls = 0;
      let chatCalls = 0;
      const errors: Error[] = [];

      const mockFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url.endsWith("/v1/messages")) {
          messagesCalls++;
          return tc.failResponse();
        }
        if (url.endsWith("/v1/chat/completions")) {
          chatCalls++;
          const headers = (init?.headers ?? {}) as Record<string, string>;
          expect(headers.Authorization).toBe("Bearer sk-relay-test");
          return new Response(
            JSON.stringify({
              id: "chatcmpl-fallback",
              model: "claude-sonnet-5-5",
              choices: [
                {
                  finish_reason: "stop",
                  message: { role: "assistant", content: "#3FA7C9" },
                },
              ],
              usage: { prompt_tokens: 80, completion_tokens: 8 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Unexpected URL in ${tc.name}: ${url}`);
      };

      const res = await collectProbes({
        target: {
          baseUrl: "https://relay.example.com/v1",
          apiKey: "sk-relay-test",
          model: "claude-sonnet-5-5",
          protocol: "auto",
        },
        tasks: ["hex_calm", "hex_warm"],
        languages: ["en"],
        repsT1: 2,
        repsT0: 0,
        concurrency: 4,
        transport: "direct",
        customFetch: mockFetch,
        onError: (err) => errors.push(err),
      });

      expect(messagesCalls, `${tc.name}: single-flight /messages probe`).toBe(1);
      expect(chatCalls, `${tc.name}: all 4 jobs run on /chat/completions`).toBe(4);
      expect(res.protocolUsed, tc.name).toBe("openai-chat");
      expect(res.protocolFallbackFrom, tc.name).toBe("anthropic-messages");
      expect(res.validCount, tc.name).toBe(4);
      expect(res.failedCount, tc.name).toBe(0);
      expect(errors, tc.name).toHaveLength(0);
      expect(res.samples.every((s) => s.protocol === "openai-chat"), tc.name).toBe(true);
      expect(
        res.samples.every((s) => s.trial_key.startsWith("openai-chat:claude-sonnet-5-5|")),
        tc.name
      ).toBe(true);
    }
  });

  it("does NOT fall back to Chat when user explicitly selects anthropic-messages", async () => {
    let chatCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/chat/completions")) chatCalls++;
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const res = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "claude-opus-5-5",
        protocol: "anthropic-messages",
      },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      transport: "direct",
      customFetch: mockFetch,
    });

    expect(chatCalls).toBe(0);
    expect(res.protocolUsed).toBe("anthropic-messages");
    expect(res.protocolFallbackFrom).toBeUndefined();
    expect(res.failedCount).toBe(1);
  });

  it("keeps Anthropic Messages when Job-0 truncates inside thinking and recovers on max_tokens retry, and skips handshake for non-Claude models", async () => {
    let claudeAttempts = 0;
    let claudeChatCalls = 0;
    const claudeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/chat/completions")) {
        claudeChatCalls++;
        return new Response("unexpected", { status: 500 });
      }
      claudeAttempts++;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (claudeAttempts === 1) {
        expect(body.max_tokens).toBe(64);
        return new Response(
          JSON.stringify({
            id: "msg_011ChiGDPi3B3wZs3yruSS7v",
            model: "claude-fable-5-2",
            stop_reason: "max_tokens",
            content: [{ type: "thinking", thinking: "", signature: "CAQS" + "B".repeat(90) }],
            usage: {
              input_tokens: 84,
              output_tokens: 64,
              output_tokens_details: { thinking_tokens: 64 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      expect(Number(body.max_tokens)).toBeGreaterThanOrEqual(1024);
      return new Response(
        JSON.stringify({
          id: "msg_011ChiGDQonE1WvsFzQRrXvR",
          model: "claude-fable-5-2",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "", signature: "CAQS" + "C".repeat(90) },
            { type: "text", text: "#4A90E2" },
          ],
          usage: {
            input_tokens: 84,
            output_tokens: 180,
            output_tokens_details: { thinking_tokens: 171 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const claudeRes = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "claude-fable-5-2",
        protocol: "auto",
      },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 2,
      transport: "direct",
      customFetch: claudeFetch,
    });

    expect(claudeChatCalls).toBe(0);
    expect(claudeRes.protocolUsed).toBe("anthropic-messages");
    expect(claudeRes.protocolFallbackFrom).toBeUndefined();
    expect(claudeRes.validCount).toBe(2);
    // Job 0 took 2 attempts (64 -> 1024); Job 1 started directly at 1024 without truncating!
    expect(claudeAttempts).toBe(3);

    // Non-Claude model under auto goes straight to /v1/chat/completions
    let messagesCalls = 0;
    let gptChatCalls = 0;
    const gptFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/messages")) messagesCalls++;
      if (url.endsWith("/chat/completions")) gptChatCalls++;
      return new Response(
        JSON.stringify({
          id: "chatcmpl-1",
          model: "gpt-4o",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "#87CEEB" } }],
          usage: { prompt_tokens: 60, completion_tokens: 7 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const gptRes = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        protocol: "auto",
      },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      transport: "direct",
      customFetch: gptFetch,
    });

    expect(messagesCalls).toBe(0);
    expect(gptChatCalls).toBe(2);
    expect(gptRes.protocolUsed).toBe("openai-chat");
    expect(gptRes.protocolFallbackFrom).toBeUndefined();
  });
});
