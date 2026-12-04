import { describe, expect, it } from "vitest";
import {
  classifyThinkingSignature,
  collectProbes,
  crossVerifyThinkingSignature,
  detectQueryAnomalies,
  extractCompletion,
  flipOneBitInSignature,
  isAnthropicAdaptiveOnlyModel,
  parseColorResponse,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
  type ProbeSample,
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
    expect(APP_VERSION).toBe("1.3.0");
    expect(RELEASE_NOTES.length).toBeGreaterThanOrEqual(2);
    expect(RELEASE_NOTES[0].version).toBe(APP_VERSION);

    expect(shouldShowReleaseNotes(null)).toBe(true);
    expect(shouldShowReleaseNotes("")).toBe(true);
    expect(shouldShowReleaseNotes("1.2.1")).toBe(true);
    expect(shouldShowReleaseNotes("1.3.0")).toBe(false);
    expect(shouldShowReleaseNotes("1.3.0", "1.3.1")).toBe(true);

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
});
