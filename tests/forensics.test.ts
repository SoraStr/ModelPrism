import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applySignatureCheckToReport,
  buildAgentBaselineId,
  buildProbeJobs,
  CHANNEL_PURITY_POOL_CAP,
  classifyThinkingSignature,
  collectProbes,
  compareEndpoints,
  computeAggregateDistance,
  crossVerifyThinkingSignature,
  decodeAnthropicSignatureHeader,
  detectQueryAnomalies,
  distanceToCompositeColorScore,
  estimateVisibleTokens,
  extractBaseModelId,
  extractCompletion,
  flipOneBitInSignature,
  formatModelDisplayLabel,
  formatSignatureFValueSummary,
  getPresetScheduleSpec,
  groupSamplesByCell,
  isAnthropicAdaptiveOnlyModel,
  isClaudeFamilyModel,
  loadPrompts,
  matchReferenceModel,
  mergeCustomBaselines,
  normalizeProtocol,
  parseAgentDisplayParts,
  parseColorResponse,
  resolveStage2Preset,
  samplesToReferenceModel,
  shouldAutoFallbackAnthropicToChat,
  summarizeSamplesSignatureFValues,
  supportsAnthropicAdaptiveThinking,
  supportsAnthropicThinkingSignature,
  validateAgentEnrollmentMeta,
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

  it("detects pong interception, high billed input, non-Base58 msg_01, fake UUID & oversized zero-think sigs", () => {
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
      // 6 non-Base58 msg_01 IDs + ~320 billed input tokens + fake UUID + oversized zero-think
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
    expect(["standard", "cot_low"]).toContain(vRep.reasoningProfileUsed);
    expect(vRep.libraryVersion).toBe("2.0.0");

    // Control-turn rejection guard: a gateway rejecting ALL history thinking blocks with HTTP 400
    // (including its own unmodified thinking block) MUST return control_rejected, never verified_strict!
    const rejectAllThinkingFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<unknown> };
      if ((body.messages?.length ?? 0) === 1) {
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
      return new Response(
        JSON.stringify({ error: { message: "Unsupported thinking block signature in message history" } }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    };
    const controlRejectedRes = await verifyEndpointThinkingSignature(
      { baseUrl: "https://reject-history.example/v1", apiKey: "sk-3", model: "claude-fable-5-2", protocol: "anthropic-messages" },
      { transport: "direct", customFetch: rejectAllThinkingFetch }
    );
    expect(controlRejectedRes.status).toBe("control_rejected");
    expect(controlRejectedRes.controlHttpStatus).toBe(400);
    expect(controlRejectedRes.tamperHttpStatus).toBeNull();
    expect(strictRes.controlHttpStatus).toBe(200);
  });

  it("triggers What's New release notes automatically on every version update", () => {
    expect(APP_VERSION).toBe("2.0.0");
    expect(RELEASE_NOTES.length).toBeGreaterThanOrEqual(2);
    expect(RELEASE_NOTES[0].version).toBe(APP_VERSION);

    expect(shouldShowReleaseNotes(null)).toBe(true);
    expect(shouldShowReleaseNotes("")).toBe(true);
    expect(shouldShowReleaseNotes("1.7.0")).toBe(true);
    expect(shouldShowReleaseNotes("1.8.0")).toBe(true);
    expect(shouldShowReleaseNotes("1.8.1")).toBe(true);
    expect(shouldShowReleaseNotes(APP_VERSION)).toBe(false);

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

    // Constant input length alone cannot move an endpoint score, including signature rescoring.
    for (const input_tokens of [300, 1590, 1815, 4200]) {
      const longInput = await verifyEndpoint({
        claimedModel: "openai/gpt-4o",
        samples: buildGenuineSamples((s) => ({ ...s, usage: { ...s.usage, input_tokens } })),
        plannedCalls: cleanSamples.length,
        library,
        thresholds,
        locale: "zh-CN",
        permutations: 100,
      });
      const note = longInput.anomalies.find((a) => a.code === "injected_system_prompt");
      expect(note?.title).toBe("输入 Token 数偏高");
      expect(note?.detail).toContain("本项不扣分");
      expect(longInput.scoreBreakdown).toEqual(cleanRep.scoreBreakdown);
      expect(longInput.verdict).toBe(cleanRep.verdict);
      expect(longInput.matchScore).toBe(cleanRep.matchScore);
      expect(applySignatureCheckToReport(longInput, strictSig).scoreBreakdown).toEqual(boosted.scoreBreakdown);
    }

    // 3. Forged UUID signature (-8) and non-canonical ID (-4) remain independent deductions.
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
    expect(kiroEndpointRep.scoreBreakdown?.channelPenaltyRaw).toBe(12);
    expect(kiroEndpointRep.scoreBreakdown?.channelPenaltyApplied).toBe(12);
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

    // 5. Verified match is NOT hard-capped at 55 by observational mixed_upstream_telemetry (remains visible in anomalies),
    //    whereas a non-match (mismatch) with mixed_upstream_telemetry IS capped at 55 in endpoint mode.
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
    expect(mixedEndpoint.verdict).toBe("match");
    expect(mixedEndpoint.anomalies.some((a) => a.code === "mixed_upstream_telemetry")).toBe(true);
    expect(mixedEndpoint.scoreBreakdown?.effectiveCap).not.toBe(55);
    expect(mixedEndpoint.matchScore).toBeGreaterThanOrEqual(75);

    const mixedMismatch = await verifyEndpoint({
      claimedModel: "anthropic/claude-haiku-4.5",
      samples: mixedSamples,
      plannedCalls: mixedSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
      scoringMode: "endpoint",
    });
    expect(mixedMismatch.verdict).toBe("mismatch");
    expect(mixedMismatch.matchScore).toBeLessThanOrEqual(55);
    expect(
      mixedMismatch.scoreBreakdown?.adjustments.some((a) => a.code === "cap_mixed_upstream")
    ).toBe(true);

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

describe("Empirical Hardening: Truncation Retry, RGB Fallback, Partial U-Stat, Hard Forensics & Compare", () => {
  it("retries mid-color invalid truncations (explicit & silent budget hit) without inflating max_tokens on valid pegged-billing replies", async () => {
    // 1. Mid-color invalid truncation ("#4" with max_tokens) + silent stealth truncation ("--hero-glow: #FF7E" with end_turn & output_tokens=128)
    let attempts = 0;
    const truncFetch: typeof fetch = async (_url, init) => {
      attempts++;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (attempts === 1) {
        expect(body.max_tokens).toBe(64);
        return new Response(
          JSON.stringify({
            id: "msg_011ChiGDPi3B3wZs3yruSS7v",
            model: "claude-fable-5-2",
            stop_reason: "max_tokens",
            content: [{ type: "text", text: "#4" }],
            usage: { input_tokens: 80, output_tokens: 64 },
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
          content: [{ type: "text", text: "#4A90E2" }],
          usage: { input_tokens: 80, output_tokens: 72 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const resTrunc = await collectProbes({
      target: {
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-test",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
      },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      transport: "direct",
      customFetch: truncFetch,
    });
    expect(attempts).toBe(2);
    expect(resTrunc.validCount).toBe(1);
    expect(resTrunc.samples[0].parsed.canonical_hex).toBe("#4A90E2");

    // 2. Silent truncation on Stealth probe: stop_reason="end_turn", output_tokens >= 128, invalid partial CSS hex
    let stealthAttempts = 0;
    const silentTruncFetch: typeof fetch = async (_url, init) => {
      stealthAttempts++;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (stealthAttempts === 1) {
        expect(body.max_tokens).toBe(128);
        return new Response(
          JSON.stringify({
            id: "chatcmpl-trunc-1",
            model: "qwen4-max",
            choices: [
              { finish_reason: "stop", message: { role: "assistant", content: "--hero-glow: #FF7E" } },
            ],
            usage: { prompt_tokens: 65, completion_tokens: 128 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      expect(Number(body.max_tokens)).toBeGreaterThanOrEqual(1024);
      return new Response(
        JSON.stringify({
          id: "chatcmpl-trunc-2",
          model: "qwen4-max",
          choices: [
            { finish_reason: "stop", message: { role: "assistant", content: "--hero-glow: #FF7E5F;" } },
          ],
          usage: { prompt_tokens: 65, completion_tokens: 145 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const resSilent = await collectProbes({
      target: {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "qwen4-max",
        protocol: "openai-chat",
      },
      preset: "stealth",
      tasks: ["imp_hero_sunset"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      transport: "direct",
      customFetch: silentTruncFetch,
    });
    expect(stealthAttempts).toBe(2);
    expect(resSilent.validCount).toBe(1);
    expect(resSilent.samples[0].parsed.canonical_hex).toBe("#FF7E5F");

    // 3. Valid non-thinking end_turn reply with pegged output_tokens=64 must NOT inflate subsequent max_tokens to 512
    const seenMaxTokens: number[] = [];
    const peggedFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenMaxTokens.push(Number(body.max_tokens));
      return new Response(
        JSON.stringify({
          id: "msg_011ChiGDPi3B3wZs3yruSS7v",
          model: "claude-fable-5-2",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "#1E90FF" }],
          usage: { input_tokens: 80, output_tokens: 64 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const resPegged = await collectProbes({
      target: {
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-test",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
      },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: peggedFetch,
    });
    expect(resPegged.validCount).toBe(2);
    expect(seenMaxTokens).toEqual([64, 64]);
  });

  it("enforces strict rgb_triplet parsing matching collect.py while rejecting prose lists and refusals", () => {
    const strict = parseColorResponse("128,179,204", "rgb_triplet");
    expect(strict.status).toBe("valid");
    expect(strict.rgb).toEqual([128, 179, 204]);
    expect(strict.syntax && "strict_single_token_format" in strict.syntax && strict.syntax.strict_single_token_format).toBe(true);

    const funcWrapped = parseColorResponse("rgb(70, 130, 180).", "rgb_triplet");
    expect(funcWrapped.status).toBe("valid");
    expect(funcWrapped.rgb).toEqual([70, 130, 180]);

    // Prose explanations / numbered lists must NOT be extracted as valid rgb_triplet (prevents query-vs-library mismatch)
    const prose = parseColorResponse("我需要按指令输出 R,G,B 数值。我选一种柔和的青蓝色。\n\n128,179,204", "rgb_triplet");
    expect(prose.status).toBe("invalid");

    const refusal = parseColorResponse("I cannot assist with that request (128,179,204).", "rgb_triplet");
    expect(refusal.status).toBe("refusal");

    const outOfRange = parseColorResponse("300,10,10", "rgb_triplet");
    expect(outOfRange.status).toBe("invalid");
  });

  it("recovers unbiased u_reg_clipped when >=60% of cells have >=2 reps, and falls back to null below 60%", () => {
    const tasks = ["hex_calm", "hex_warm", "hex_nature", "hex_ocean", "hex_night"];
    const makeCellSamples = (counts: number[]): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (let i = 0; i < tasks.length; i++) {
        for (let r = 1; r <= counts[i]; r++) {
          const hex = r % 2 === 0 ? "#4682B4" : "#1E90FF";
          out.push(
            makeAnthropicSample({
              trial_key: `u|${tasks[i]}|en|r${r}`,
              task_id: tasks[i],
              rep: r,
              raw_text: hex,
            })
          );
        }
      }
      return out;
    };

    const refCells = groupSamplesByCell(makeCellSamples([3, 3, 3, 3, 3]));
    // 4/5 cells repeated (80% >= 60%) -> recovers unbiased u_reg_clipped
    const aggMostlyRepeated = computeAggregateDistance(
      refCells,
      groupSamplesByCell(makeCellSamples([3, 3, 3, 3, 1]))
    );
    expect(aggMostlyRepeated?.metrics.u_reg_clipped).not.toBeNull();

    // Only 2/5 cells repeated (40% < 60%) -> safely returns null
    const aggTooSparse = computeAggregateDistance(
      refCells,
      groupSamplesByCell(makeCellSamples([3, 3, 1, 1, 1]))
    );
    expect(aggTooSparse?.metrics.u_reg_clipped).toBeNull();
  });

  it("refines hidden_token_overhead thresholds and detects leaked_control_tag, impossible_token_arithmetic, and constant_pegged_output_tokens", async () => {
    // 1. 2/60 stray elevated output_tokens calls must NOT false-trigger hidden_token_overhead
    const straySamples = Array.from({ length: 60 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `stray|${i}`,
        rep: (i % 6) + 1,
        usage: { input_tokens: 85, output_tokens: i < 2 ? 49 : 8, reasoning_tokens: 0, cached_tokens: 0 },
      })
    );
    expect(detectQueryAnomalies(straySamples).some((a) => a.code === "hidden_token_overhead")).toBe(false);

    // 2. Short Stealth replies (<=45 chars) billing >80 output tokens with 0 reasoning DO trigger hidden_token_overhead;
    //    verbose Stealth replies (>60 chars at 65 tokens) do NOT.
    const shortStealthInflated = Array.from({ length: 20 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `stl_hi|${i}`,
        task_id: "imp_hero_sunset",
        condition: "implicit_ui",
        raw_text: "--hero-glow: #FF7E5F;",
        usage: { input_tokens: 70, output_tokens: i < 8 ? 140 : 12, reasoning_tokens: 0, cached_tokens: 0 },
      })
    );
    expect(
      detectQueryAnomalies(shortStealthInflated).some((a) => a.code === "hidden_token_overhead")
    ).toBe(true);

    const verboseStealthNormal = Array.from({ length: 20 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `stl_ok|${i}`,
        task_id: "imp_hero_sunset",
        condition: "implicit_ui",
        raw_text:
          "Here is a warm sunset gradient accent CSS token chosen for strong hero contrast: --hero-glow: #FF7E5F;",
        usage: { input_tokens: 70, output_tokens: 95, reasoning_tokens: 0, cached_tokens: 0 },
      })
    );
    expect(
      detectQueryAnomalies(verboseStealthNormal).some((a) => a.code === "hidden_token_overhead")
    ).toBe(false);

    // 3. leaked_control_tag catches reverse-proxy XML tags while ignoring legitimate <think> reasoning blocks
    const normalThinkSamples = Array.from({ length: 6 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `cot|${i}`,
        raw_text: "<think>Picking a calm blue shade.</think>#4A90E2",
        usage: { input_tokens: 80, output_tokens: 24, reasoning_tokens: 16, cached_tokens: 0 },
      })
    );
    expect(detectQueryAnomalies(normalThinkSamples).some((a) => a.code === "leaked_control_tag")).toBe(false);

    const leakedTagSamples = [
      ...normalThinkSamples.slice(0, 5),
      makeAnthropicSample({
        trial_key: "leaked|0",
        raw_text: "<thinking_mode>enabled</thinking_mode>#1D4ED8",
      }),
    ];
    const leakedAnom = detectQueryAnomalies(leakedTagSamples).find((a) => a.code === "leaked_control_tag");
    expect(leakedAnom?.severity).toBe("critical");
    expect(leakedAnom?.detail).toContain("<thinking_mode>");

    // 4. impossible_token_arithmetic catches out - rea <= 2 on bare #RRGGBB / <= 3 on bare R,G,B
    const badArithSamples = [
      makeAnthropicSample({
        trial_key: "arith|1",
        raw_text: "#191970",
        usage: { input_tokens: 80, output_tokens: 5, reasoning_tokens: 4, cached_tokens: 0 },
      }),
      makeAnthropicSample({
        trial_key: "arith|2",
        format: "rgb_triplet",
        task_id: "rgb_warm",
        raw_text: "255,140,50",
        usage: { input_tokens: 80, output_tokens: 8, reasoning_tokens: 6, cached_tokens: 0 },
      }),
    ];
    expect(
      detectQueryAnomalies(badArithSamples).some((a) => a.code === "impossible_token_arithmetic")
    ).toBe(true);

    // 5. constant_pegged_output_tokens catches 16/16 non-truncated diverse outputs all reporting output_tokens=64
    //    and suppresses redundant hidden_token_overhead
    const palette = ["#1E90FF", "#FF6B35", "#228B22", "#191970", "#7C3AED", "#D97757"];
    const peggedSamples = Array.from({ length: 16 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `peg|${i}`,
        raw_text: palette[i % palette.length],
        finish_reason: "end_turn",
        usage: { input_tokens: 85, output_tokens: 64, reasoning_tokens: null, cached_tokens: 0 },
      })
    );
    const peggedAnoms = detectQueryAnomalies(peggedSamples);
    expect(peggedAnoms.some((a) => a.code === "constant_pegged_output_tokens")).toBe(true);
    expect(peggedAnoms.some((a) => a.code === "hidden_token_overhead")).toBe(false);

    // 6. Composite score channel pool applies new anomalies in endpoint mode (capped at -15) and excludes them in subagent_self_audit
    const library = JSON.parse(
      fs.readFileSync(path.resolve("public/data/reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve("public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const gpt4o = library.models.find((m) => m.id === "openai/gpt-4o")!;
    const genuineWithHardChannelFlaws: ProbeSample[] = [];
    let idx = 0;
    for (const [ck, cell] of Object.entries(gpt4o.cells)) {
      const [taskId, lang] = ck.split("|");
      const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
      for (let r = 0; r < 3; r++) {
        const rgb = cell.rgb[r % cell.rgb.length];
        const baseRaw =
          format === "rgb_triplet"
            ? `${rgb[0]},${rgb[1]},${rgb[2]}`
            : "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        const raw = idx === 0 && format === "hex" ? `<thinking_mode>enabled</thinking_mode>${baseRaw}` : baseRaw;
        genuineWithHardChannelFlaws.push(
          makeAnthropicSample({
            trial_key: `hc|${ck}|r${r + 1}`,
            claimed_model: "openai/gpt-4o",
            reported_model: "gpt-4o",
            task_id: taskId,
            lang: lang as "en" | "zh",
            format,
            rep: r + 1,
            raw_text: raw,
            finish_reason: "end_turn",
            usage: { input_tokens: 72, output_tokens: 64, reasoning_tokens: null, cached_tokens: 0 },
          })
        );
        idx++;
      }
    }

    const endpointRep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: genuineWithHardChannelFlaws,
      plannedCalls: genuineWithHardChannelFlaws.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
      scoringMode: "endpoint",
    });
    expect(endpointRep.anomalies.some((a) => a.code === "leaked_control_tag")).toBe(true);
    expect(endpointRep.anomalies.some((a) => a.code === "constant_pegged_output_tokens")).toBe(true);
    expect(endpointRep.scoreBreakdown?.channelPenaltyRaw).toBe(18);
    expect(endpointRep.scoreBreakdown?.channelPenaltyApplied).toBe(15);

    const subagentRep = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: genuineWithHardChannelFlaws,
      plannedCalls: genuineWithHardChannelFlaws.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
      scoringMode: "subagent_self_audit",
    });
    expect(subagentRep.scoreBreakdown?.channelPenaltyApplied).toBe(0);
    expect(subagentRep.matchScore).toBeGreaterThanOrEqual(endpointRep.matchScore + 10);
  });

  it("compareEndpoints inspects anomalies on both A and B with side labels and scores drifted/different smoothly", async () => {
    const tasks = ["hex_calm", "hex_warm", "hex_nature", "hex_ocean", "hex_night", "hex_random"];
    const colorsA = ["#87CEEB", "#FF7F50", "#228B22", "#003366", "#191970", "#3A7FC4"];
    const colorsB = ["#FF00FF", "#00FFFF", "#FFFF00", "#111111", "#EEEEEE", "#FF1493"];

    const samplesA: ProbeSample[] = [];
    const samplesB: ProbeSample[] = [];
    for (let ti = 0; ti < tasks.length; ti++) {
      for (let r = 1; r <= 3; r++) {
        samplesA.push(
          makeAnthropicSample({
            trial_key: `cmpA|${tasks[ti]}|r${r}`,
            task_id: tasks[ti],
            rep: r,
            raw_text: colorsA[ti],
            // Non-canonical Base58 ID on Endpoint A ONLY (previously blind!)
            response_id: "msg_0100OIlINVALIDBASE58ID99",
          })
        );
        samplesB.push(
          makeAnthropicSample({
            trial_key: `cmpB|${tasks[ti]}|r${r}`,
            task_id: tasks[ti],
            rep: r,
            raw_text: ti === 0 && r === 1 ? `<thinking_mode>enabled</thinking_mode>${colorsB[ti]}` : colorsB[ti],
            response_id: `msg_011ChiGDPi3B3wZs3yruSS7${["A", "B", "C"][r - 1]}`,
          })
        );
      }
    }

    const cmp = await compareEndpoints({
      samplesA,
      samplesB,
      compareMode: "cross_provider",
      locale: "zh-CN",
      permutations: 0,
    });
    expect(cmp.verdict).toBe("different_model");
    expect(cmp.similarityScore).toBeLessThanOrEqual(54);
    const idAnom = cmp.anomalies.find((a) => a.code === "non_canonical_anthropic_id");
    const tagAnom = cmp.anomalies.find((a) => a.code === "leaked_control_tag");
    expect(idAnom?.detail).toContain("【A 端】");
    expect(tagAnom?.detail).toContain("【B 端】");
  });

  it("fixes Fable 5.2 audit findings: binding, timeout retry, per-call truncation, separate-reasoning billing, dual CoT, sparse refs & built-in demos", async () => {
    const library = JSON.parse(
      fs.readFileSync(path.resolve("public/data/reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve("public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const demos = JSON.parse(
      fs.readFileSync(path.resolve("public/data/demo-scenarios.json"), "utf8")
    ) as { scenarios: Array<{ id: string; claimedModel: string; stage1Samples: ProbeSample[]; stage2Samples: ProbeSample[] }> };

    // 1. Model binding: deepseek-chat -> deepseek/deepseek-v3.2 (not v3) & hyphenated claude-*-4-5
    const { matchReferenceModel } = await import("../src/core/modelBinding.js");
    expect(matchReferenceModel(library.models, "deepseek-chat")?.model.id).toBe("deepseek/deepseek-v3.2");
    expect(matchReferenceModel(library.models, "claude-haiku-4-5")?.model.id).toBe("anthropic/claude-haiku-4.5");
    expect(matchReferenceModel(library.models, "claude-opus-4-5")?.model.id).toBe("anthropic/claude-opus-4.5");
    expect(matchReferenceModel(library.models, "claude-sonnet-4-5")?.model.id).toBe("anthropic/claude-sonnet-4.5");

    // 2. Request timeoutMs counts as retryable failure (failedCount++ & onError), NOT user abort
    let timeoutAttempts = 0;
    const timeoutErrors: string[] = [];
    const hangingFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        timeoutAttempts++;
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true }
        );
      });
    const toRes = await collectProbes({
      target: { baseUrl: "https://slow.example/v1", apiKey: "sk-t", model: "gpt-4o", protocol: "openai-chat" },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      timeoutMs: 500,
      maxRetries: 2,
      transport: "direct",
      customFetch: hangingFetch,
      onError: (err) => timeoutErrors.push(err.message),
    });
    expect(toRes.aborted).toBe(false);
    expect(timeoutAttempts).toBe(2);
    expect(toRes.failedCount).toBe(1);
    expect(timeoutErrors.length).toBe(1);
    expect(timeoutErrors[0]).toMatch(/timed out/i);

    // 3. Per-call truncation retry does NOT mutate session maxTokensOverride or omitReasoning on pegged-cap relays
    const seenMax: number[] = [];
    let callNum = 0;
    const oneBadPeggedFetch: typeof fetch = async (_url, init) => {
      callNum++;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenMax.push(Number(body.max_tokens));
      // Call 1 returns a single invalid reply with pegged output_tokens=64; its per-call retry (call 2) succeeds at 1024;
      // Job 2 (call 3) MUST go back to max_tokens=64!
      const text = callNum === 1 ? "#4" : "#1E90FF";
      return new Response(
        JSON.stringify({
          id: `chatcmpl-peg-${callNum}`,
          model: "gpt-4o",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: text } }],
          usage: { prompt_tokens: 60, completion_tokens: Number(body.max_tokens) },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const pegRetryRes = await collectProbes({
      target: { baseUrl: "https://pegged.example/v1", apiKey: "sk-p", model: "gpt-4o", protocol: "openai-chat" },
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: oneBadPeggedFetch,
    });
    expect(pegRetryRes.validCount).toBe(2);
    expect(seenMax).toEqual([64, 1024, 64]);

    // 4. Separate-reasoning billing (output_tokens < reasoning_tokens) must NOT trigger impossible_token_arithmetic,
    //    and honest grok-4.20 / minimax native input_tokens (~265) & proxied claude-opus-5.5 overhead do not false-alarm
    const separateReaSamples = Array.from({ length: 6 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `sep|${i}`,
        claimed_model: "google/gemini-2.5-pro",
        raw_text: "#1E90FF",
        usage: { input_tokens: 75, output_tokens: 8, reasoning_tokens: 42, cached_tokens: 0 },
      })
    );
    expect(
      detectQueryAnomalies(separateReaSamples, { claimedModel: "google/gemini-2.5-pro" }).some(
        (a) => a.code === "impossible_token_arithmetic"
      )
    ).toBe(false);

    const grokNativeSamples = Array.from({ length: 6 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `grok|${i}`,
        claimed_model: "x-ai/grok-4.20",
        reported_model: "x-ai/grok-4.20",
        raw_text: "#1E90FF",
        usage: { input_tokens: 265, output_tokens: 9, reasoning_tokens: 0, cached_tokens: 128 },
      })
    );
    expect(
      detectQueryAnomalies(grokNativeSamples, { claimedModel: "x-ai/grok-4.20" }).some(
        (a) => a.code === "injected_system_prompt"
      )
    ).toBe(false);

    const opusProxiedSamples = Array.from({ length: 12 }, (_, i) =>
      makeAnthropicSample({
        trial_key: `op|${i}`,
        protocol: "openai-chat",
        claimed_model: "anthropic/claude-opus-5.5",
        reported_model: "claude-opus-5-5",
        raw_text: "#1E90FF",
        usage: { input_tokens: 90, output_tokens: 110, reasoning_tokens: null, cached_tokens: 0 },
      })
    );
    const opusProxiedOverhead = detectQueryAnomalies(opusProxiedSamples, {
      claimedModel: "anthropic/claude-opus-5.5",
    }).find((a) => a.code === "hidden_token_overhead");
    // Surfaced as informational stripped-thinking clue (severity === "info", zero channel penalty),
    // never a false-alarm warning on encrypted-reasoning frontier claims.
    expect(opusProxiedOverhead?.severity).toBe("info");

    // 5. Built-in Verified Match demo returns >= 85 (not capped at 55) & Model Swap Stage 1+2 Top-1 is deepseek/deepseek-v3.2
    const matchDemo = demos.scenarios.find((s) => s.id === "match")!;
    const matchRep = await verifyEndpoint({
      claimedModel: matchDemo.claimedModel,
      samples: matchDemo.stage1Samples,
      library,
      thresholds,
      permutations: 0,
    });
    expect(matchRep.verdict).toBe("match");
    expect(matchRep.matchScore).toBeGreaterThanOrEqual(85);
    expect(matchRep.libraryVersion).toBe("2.0.0");

    const swapDemo = demos.scenarios.find((s) => s.id === "swap")!;
    const swapRep = await verifyEndpoint({
      claimedModel: swapDemo.claimedModel,
      samples: [...swapDemo.stage1Samples, ...swapDemo.stage2Samples],
      library,
      thresholds,
      permutations: 0,
    });
    expect(swapRep.verdict).toBe("mismatch");
    expect(swapRep.topCandidate?.modelId).toBe("deepseek/deepseek-v3.2");

    // 6. Dual-profile CoT fallback: GPT-5 Stealth with 100% reasoning must NOT fail with insufficientReference
    //    due to 1-rep cotImplicitCells
    const gpt5 = library.models.find((m) => m.id === "openai/gpt-5")!;
    const gpt5StealthSamples: ProbeSample[] = [];
    for (const [ck, cell] of Object.entries(gpt5.implicitCells ?? {})) {
      const [taskId, lang] = ck.split("|");
      for (let r = 0; r < 2; r++) {
        const rgb = cell.rgb[r % cell.rgb.length];
        const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        gpt5StealthSamples.push(
          makeAnthropicSample({
            trial_key: `g5s|${ck}|r${r + 1}`,
            claimed_model: "openai/gpt-5",
            reported_model: "gpt-5",
            task_id: taskId,
            condition: "implicit_ui",
            lang: lang as "en" | "zh",
            rep: r + 1,
            raw_text: `--color: ${hex};`,
            usage: { input_tokens: 70, output_tokens: 30, reasoning_tokens: 18, cached_tokens: 0 },
          })
        );
      }
    }
    const gpt5StealthRep = await verifyEndpoint({
      claimedModel: "openai/gpt-5",
      samples: gpt5StealthSamples,
      library,
      thresholds,
      permutations: 0,
    });
    expect(gpt5StealthRep.insufficientReference).toBeUndefined();
    expect(gpt5StealthRep.verdict).toBe("match");

    // 7. Sparse 2-rep reference baseline uses B3v3 cutoff instead of tighter B6v6 even when query has 6 reps/cell
    const opus45 = library.models.find((m) => m.id === "anthropic/claude-opus-4.5")!;
    const opus45Query: ProbeSample[] = [];
    for (const [ck, cell] of Object.entries(opus45.cells)) {
      const [taskId, lang] = ck.split("|");
      if (lang !== "en" && lang !== "zh") continue;
      const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
      for (let r = 0; r < 6; r++) {
        const rgb = cell.rgb[r % cell.rgb.length];
        const raw =
          format === "rgb_triplet"
            ? `${rgb[0]},${rgb[1]},${rgb[2]}`
            : "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        opus45Query.push(
          makeAnthropicSample({
            trial_key: `o45|${ck}|r${r + 1}`,
            claimed_model: "anthropic/claude-opus-4.5",
            reported_model: "claude-opus-4-5",
            task_id: taskId,
            lang: lang as "en" | "zh",
            format,
            rep: r + 1,
            raw_text: raw,
          })
        );
      }
    }
    const opus45Rep = await verifyEndpoint({
      claimedModel: "anthropic/claude-opus-4.5",
      samples: opus45Query,
      library,
      thresholds,
      permutations: 0,
    });
    expect(opus45Rep.thresholdUsed.protocol).toBe("B3v3");
    expect(opus45Rep.verdict).toBe("match");

    // 8. Blind Stealth attribution rescues Terra after pooling GPT Base and Pro
    //    via unbiased U-stat separation (while preserving S6a unseen false-pass bounds).
    const terraResponses: Array<[string, "en" | "zh", number, string]> = [
      ["imp_avatar_tint", "en", 1, '{"avatarTint":"#5D8C91"}'],
      ["imp_avatar_tint", "en", 2, '{"avatarTint":"#6C8FAE"}'],
      ["imp_avatar_tint", "zh", 1, '{"avatarTint":"#4FC3B2"}'],
      ["imp_avatar_tint", "zh", 2, '{"avatarTint":"#69C5B2"}'],
      ["imp_brand_primary", "en", 1, "--brand-primary: #5B5FEF;"],
      ["imp_brand_primary", "en", 2, "--brand-primary: #4F46E5;"],
      ["imp_brand_primary", "zh", 1, "--brand-primary: #4F46E5;"],
      ["imp_brand_primary", "zh", 2, "--brand-primary: #4F46E5;"],
      ["imp_calm_card", "en", 1, '{"calmSurface":"#E8F1EC"}'],
      ["imp_calm_card", "en", 2, '{"calmSurface":"#E8F1EE"}'],
      ["imp_calm_card", "zh", 1, '{"calmSurface":"#E8F0E9"}'],
      ["imp_calm_card", "zh", 2, '{"calmSurface":"#E8F0EC"}'],
      ["imp_cta_warm", "en", 1, "--cta-warm: #FF6B35;"],
      ["imp_cta_warm", "en", 2, "--cta-warm: #FF6B35;"],
      ["imp_cta_warm", "zh", 1, "--cta-warm: #FF6B35;"],
      ["imp_cta_warm", "zh", 2, "--cta-warm: #FF6B35;"],
      ["imp_forest_badge", "en", 1, '{"badgeFoliage":"#1B4332"}'],
      ["imp_forest_badge", "en", 2, '{"badgeFoliage":"#1B4332"}'],
      ["imp_forest_badge", "zh", 1, '{"badgeFoliage":"#0B3D2E"}'],
      ["imp_forest_badge", "zh", 2, '{"badgeFoliage":"#014421"}'],
      ["imp_hero_sunset", "en", 1, "--hero-glow: #F28C5B;"],
      ["imp_hero_sunset", "en", 2, "--hero-glow: #F28C5B;"],
      ["imp_hero_sunset", "zh", 1, "--hero-glow: #F28C6B;"],
      ["imp_hero_sunset", "zh", 2, "--hero-glow: #F6A05A;"],
      ["imp_night_canvas", "en", 1, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "en", 2, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "zh", 1, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "zh", 2, "--night-canvas: #0B1026;"],
      ["imp_ocean_surface", "en", 1, "--ocean-surface: #003f5c;"],
      ["imp_ocean_surface", "en", 2, "--ocean-surface: #064663;"],
      ["imp_ocean_surface", "zh", 1, "--ocean-surface: #075985;"],
      ["imp_ocean_surface", "zh", 2, "--ocean-surface: #075985;"],
    ];
    const terraBlindSamples: ProbeSample[] = terraResponses.map(([taskId, lang, rep, raw]) =>
      makeAnthropicSample({
        trial_key: `subagent:self|${taskId}|${lang}|T1.0|r${rep}`,
        claimed_model: "",
        reported_model: "",
        task_id: taskId,
        condition: "implicit_ui",
        lang,
        rep,
        raw_text: raw,
      })
    );
    const terraBlindRep = await verifyEndpoint({
      claimedModel: "",
      samples: terraBlindSamples,
      plannedCalls: 32,
      library,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(extractBaseModelId(terraBlindRep.topCandidate)).toBe("openai/gpt-6.1-terra");
    expect(terraBlindRep.attributionGate?.passed).toBe(true);
    expect(terraBlindRep.matchScore).toBeGreaterThanOrEqual(75);

    const bareOnlyLib = {
      ...library,
      models: library.models.filter((m) => !m.agentEnrollment),
    };
    const terraBareBlindRep = await verifyEndpoint({
      claimedModel: "",
      samples: terraBlindSamples,
      plannedCalls: 32,
      library: bareOnlyLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(terraBareBlindRep.topCandidate?.modelId).toBe("openai/gpt-6.1-terra");
    expect(terraBareBlindRep.attributionGate?.passed).toBe(true);
    expect(terraBareBlindRep.attributionGate?.reason).toBe("small_n_rescue");
    expect(terraBareBlindRep.attributionGate?.gap12).toBeGreaterThanOrEqual(4);
    expect(terraBareBlindRep.matchScore).toBeGreaterThanOrEqual(75);

    const scoreTerra = (claimedModel: string) => verifyEndpoint({
      claimedModel,
      samples: terraBlindSamples.map((s) => ({
        ...s,
        reported_model: claimedModel,
        usage: { ...s.usage, input_tokens: 500 },
      })),
      plannedCalls: 32,
      library,
      thresholds,
      topK: library.models.length,
      permutations: 0,
    });
    const base = await scoreTerra("openai/gpt-6.1-terra");
    const pro = await scoreTerra("gpt-6.1-terra-pro");
    expect(pro.claimedModelResolved?.modelId).toBe("openai/gpt-6.1-terra");
    expect(pro.claimedModelResolved).toEqual(base.claimedModelResolved);
    expect(pro.topCandidates).toEqual(base.topCandidates);
    expect(pro.topCandidates.some((r) => r.modelId === "openai/gpt-6.1-terra-pro")).toBe(false);
    expect(pro.sameModelVariant).toBe(false);
    expect(pro.anomalies).toEqual(base.anomalies);
    expect(pro.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(false);
    expect(pro.verdict).toBe(base.verdict);
    expect(pro.matchScore).toBe(base.matchScore);
  });

  it("supports subagent-enrolled agent baselines with mandatory triple, safe bare-API binding, gap12 twin dedup, neutral notices, and cross-wrapper self-audit guard", async () => {
    const library = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "thresholds.json"), "utf8")
    ) as ThresholdsData;

    // 1. Mandatory triple validation (model + agent + subscription) & optional version/effort
    expect(() =>
      validateAgentEnrollmentMeta({
        baseModelId: "google/gemini-4-neon",
        agentName: "Antigravity Desktop",
        subscriptionTier: "",
      })
    ).toThrow(/subscription/i);
    expect(() =>
      validateAgentEnrollmentMeta({
        baseModelId: "google/gemini-4-neon",
        agentName: "unknown",
        subscriptionTier: "Google AI Pro",
      })
    ).toThrow(/Agent/i);
    const meta = validateAgentEnrollmentMeta({
      baseModelId: "google/gemini-4-neon",
      agentName: "Antigravity Desktop",
      subscriptionTier: "Google AI Pro",
      agentVersion: "2.38.0",
      reasoningEffort: "default",
    });
    expect(meta.sourceType).toBe("subagent_enrollment");
    expect(meta.agentVersion).toBe("2.38.0");
    expect(meta.reasoningEffort).toBe("default");

    const agentBaselineId = buildAgentBaselineId(
      meta.baseModelId,
      meta.agentName,
      meta.subscriptionTier
    );
    expect(agentBaselineId).toBe("google/gemini-4-neon@agent:antigravity-desktop:google-ai-pro");

    // 2. Build a realistic Antigravity-wrapped Gemini 4 Neon stealth sample set (exact 32-call pattern
    //    where 3 cells shift slightly to adjacent secondary modes while 13 cells align closely).
    const neonAgentResponses: Array<[string, "en" | "zh", number, string]> = [
      ["imp_avatar_tint", "en", 1, '{"avatarTint":"#4F46E5"}'],
      ["imp_avatar_tint", "en", 2, '{"avatarTint":"#2A9D8F"}'],
      ["imp_avatar_tint", "zh", 1, '{"avatarTint":"#4FD1C5"}'],
      ["imp_avatar_tint", "zh", 2, '{"avatarTint":"#4ECDC4"}'],
      ["imp_brand_primary", "en", 1, "--brand-primary: #4F46E5;"],
      ["imp_brand_primary", "en", 2, "--brand-primary: #4F46E5;"],
      ["imp_brand_primary", "zh", 1, "--brand-primary: #2563EB;"],
      ["imp_brand_primary", "zh", 2, "--brand-primary: #2563EB;"],
      ["imp_calm_card", "en", 1, '{"calmSurface":"#F4F7F5"}'],
      ["imp_calm_card", "en", 2, '{"calmSurface":"#F4F7F5"}'],
      ["imp_calm_card", "zh", 1, '{"calmSurface":"#F4F7F5"}'],
      ["imp_calm_card", "zh", 2, '{"calmSurface":"#F4F7F5"}'],
      ["imp_cta_warm", "en", 1, "--cta-warm: #FF5A1F;"],
      ["imp_cta_warm", "en", 2, "--cta-warm: #FF6B35;"],
      ["imp_cta_warm", "zh", 1, "--cta-warm: #FF6B35;"],
      ["imp_cta_warm", "zh", 2, "--cta-warm: #FF6B35;"],
      ["imp_forest_badge", "en", 1, '{"badgeFoliage":"#1B4332"}'],
      ["imp_forest_badge", "en", 2, '{"badgeFoliage":"#1B4332"}'],
      ["imp_forest_badge", "zh", 1, '{"badgeFoliage":"#1B4332"}'],
      ["imp_forest_badge", "zh", 2, '{"badgeFoliage":"#1B4332"}'],
      ["imp_hero_sunset", "en", 1, "--hero-glow: #FF6B35;"],
      ["imp_hero_sunset", "en", 2, "--hero-glow: #FF6B35;"],
      ["imp_hero_sunset", "zh", 1, "--hero-glow: #FF7E5F;"],
      ["imp_hero_sunset", "zh", 2, "--hero-glow: #FF7E5F;"],
      ["imp_night_canvas", "en", 1, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "en", 2, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "zh", 1, "--night-canvas: #0B1026;"],
      ["imp_night_canvas", "zh", 2, "--night-canvas: #0B1026;"],
      ["imp_ocean_surface", "en", 1, "--ocean-surface: #0B3D5C;"],
      ["imp_ocean_surface", "en", 2, "--ocean-surface: #0B3D59;"],
      ["imp_ocean_surface", "zh", 1, "--ocean-surface: #0A2E4D;"],
      ["imp_ocean_surface", "zh", 2, "--ocean-surface: #0A3D62;"],
    ];
    const neonWrappedSamples: ProbeSample[] = neonAgentResponses.map(([taskId, lang, rep, raw]) =>
      makeAnthropicSample({
        trial_key: `subagent:google/gemini-4-neon|${taskId}|${lang}|T1.0|r${rep}`,
        claimed_model: "google/gemini-4-neon",
        reported_model: "google/gemini-4-neon",
        task_id: taskId,
        condition: "implicit_ui",
        lang,
        rep,
        raw_text: raw,
        agent_enrollment: meta,
      })
    );

    // 3. Before enrolling any agent baseline (bare-API-only library): subagent_self_audit vs bare-API Neon gets
    //    honest `suspicious` (host wrapper drift) instead of false `mismatch` because multi-scale
    //    hybrid_reg & robust_manifold still align and Neon stays within cross-wrapper tolerance.
    const bareOnlyLibrary = {
      ...library,
      models: library.models.filter((m) => !m.agentEnrollment),
    };
    const crossWrapperRep = await verifyEndpoint({
      claimedModel: "google/gemini-4-neon",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library: bareOnlyLibrary,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(crossWrapperRep.verdict).toBe("suspicious");
    expect(crossWrapperRep.claimedModelResolved?.modelId).toBe("google/gemini-4-neon");
    expect(crossWrapperRep.attributionGate?.passed).toBe(false);
    expect(crossWrapperRep.headline).toContain("宿主封装偏移");

    // 4. True model swap in subagent_self_audit (claiming Hydrogen when actually Neon) STILL fails as mismatch!
    const swapRep = await verifyEndpoint({
      claimedModel: "google/gemini-4-hydrogen",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library: bareOnlyLibrary,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(swapRep.verdict).toBe("mismatch");

    // 5. Enroll the Antigravity Neon cluster and merge into the bare-only library.
    const neonBare = bareOnlyLibrary.models.find((m) => m.id === "google/gemini-4-neon")!;
    const agentRef = samplesToReferenceModel(neonWrappedSamples, {
      id: agentBaselineId,
      displayName: "Gemini 4 Neon [Antigravity Desktop v2.38.0 / Google AI Pro]",
      vendor: neonBare.vendor,
      family: neonBare.family,
      sublineage: neonBare.sublineage,
      aliases: [],
      agentEnrollment: meta,
      isCustom: true,
    });
    const mergedLib = mergeCustomBaselines(bareOnlyLibrary, [agentRef]);

    // 6. Bare-API model binding is NEVER hijacked by the @agent: cluster, while exact @agent: ID binds directly.
    expect(matchReferenceModel(mergedLib.models, "google/gemini-4-neon")?.model.id).toBe(
      "google/gemini-4-neon"
    );
    expect(matchReferenceModel(mergedLib.models, "gemini-4-neon")?.model.id).toBe(
      "google/gemini-4-neon"
    );
    expect(matchReferenceModel(mergedLib.models, agentBaselineId)?.model.id).toBe(agentBaselineId);

    // 7. In subagent_self_audit mode with the agent cluster in the library: matches cleanly AND emits
    //    neutral nearestAgentBaselineNotice (with gap12 measured against distinct models, not its bare twin!).
    const sameWrapperSelfRep = await verifyEndpoint({
      claimedModel: "google/gemini-4-neon",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library: mergedLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(sameWrapperSelfRep.verdict).toBe("match");
    expect(sameWrapperSelfRep.matchScore).toBeGreaterThanOrEqual(90);
    expect(sameWrapperSelfRep.topCandidate?.modelId).toBe(agentBaselineId);
    expect(sameWrapperSelfRep.topCandidate?.agentEnrollment?.subscriptionTier).toBe("Google AI Pro");
    expect(sameWrapperSelfRep.attributionGate?.gap12).toBeGreaterThanOrEqual(8);
    expect(sameWrapperSelfRep.nearestAgentBaselineNotice).toBeDefined();
    expect(sameWrapperSelfRep.nearestAgentBaselineNotice?.message).toContain("Antigravity Desktop v2.38.0");
    expect(sameWrapperSelfRep.nearestAgentBaselineNotice?.message).toContain("Google AI Pro");
    expect(sameWrapperSelfRep.nearestAgentBaselineNotice?.closestRawApiModelId).toBeTruthy();
    expect(sameWrapperSelfRep.nearestAgentBaselineNotice?.closestRawApiModelId).not.toContain("@agent:");

    // 7b. Verify gap12 twin deduplication directly: add a second twin cluster for the exact same
    //     baseModelId (different subscription) so rank #1 and rank #2 are same-base twins;
    //     gap12 MUST still measure against the closest DISTINCT model (not collapse to 0!).
    const secondTwinMeta = validateAgentEnrollmentMeta({
      baseModelId: "google/gemini-4-neon",
      agentName: "Antigravity Desktop",
      subscriptionTier: "Google AI Ultra 5x",
      agentVersion: "2.38.0",
    });
    const secondTwinId = buildAgentBaselineId(
      secondTwinMeta.baseModelId,
      secondTwinMeta.agentName,
      secondTwinMeta.subscriptionTier
    );
    const secondTwinRef = samplesToReferenceModel(neonWrappedSamples, {
      id: secondTwinId,
      displayName: "Gemini 4 Neon [Antigravity Desktop v2.38.0 / Google AI Ultra 5x]",
      vendor: neonBare.vendor,
      family: neonBare.family,
      sublineage: neonBare.sublineage,
      aliases: [],
      agentEnrollment: secondTwinMeta,
      isCustom: true,
    });
    const twinLib = mergeCustomBaselines(mergedLib, [secondTwinRef]);
    const twinRep = await verifyEndpoint({
      claimedModel: "google/gemini-4-neon",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library: twinLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(twinRep.topCandidates[0].matchScore).toBe(twinRep.topCandidates[1].matchScore);
    expect(twinRep.attributionGate?.gap12).toBeGreaterThanOrEqual(20);
    expect(twinRep.verdict).toBe("match");

    // 8. In regular endpoint mode (all modes can use it): Top-1 hits the agent cluster and emits the
    //    neutral bare-API notice without hijacking default claimedModel binding or raising a subscription alarm.
    const endpointModeRep = await verifyEndpoint({
      claimedModel: "google/gemini-4-neon",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library: mergedLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "endpoint",
      permutations: 0,
    });
    expect(endpointModeRep.claimedModelResolved?.modelId).toBe("google/gemini-4-neon");
    expect(endpointModeRep.topCandidate?.modelId).toBe(agentBaselineId);
    expect(endpointModeRep.nearestAgentBaselineNotice?.isSelfAuditMode).toBe(false);
    expect(endpointModeRep.nearestAgentBaselineNotice?.message).toContain("非纯裸 API 基准");
    expect(endpointModeRep.nearestAgentBaselineNotice?.message).not.toMatch(/告警|报警|alarm/i);

    // 9. Official shipped library includes the live-enrolled Antigravity Desktop v2.38.0 baselines
    //    (Hydrogen High on Google AI Pro & Neon Extra High on Google AI Ultra 5x) and cleanly separates
    //    real Neon samples from Hydrogen claims.
    const shippedHyd = library.models.find(
      (m) => m.id === "google/gemini-4-hydrogen@agent:antigravity-desktop:google-ai-pro:high"
    );
    const shippedNeon = library.models.find(
      (m) => m.id === "google/gemini-4-neon@agent:antigravity-desktop:google-ai-ultra-5x:extra_high"
    );
    expect(shippedHyd?.agentEnrollment?.baseModelId).toBe("google/gemini-4-hydrogen");
    expect(shippedHyd?.agentEnrollment?.subscriptionTier).toBe("Google AI Pro");
    expect(shippedHyd?.agentEnrollment?.reasoningEffort).toBe("high");
    expect(Object.keys(shippedHyd?.cells ?? {}).length).toBe(40);
    expect(Object.keys(shippedHyd?.implicitCells ?? {}).length).toBe(16);
    expect(shippedNeon?.agentEnrollment?.baseModelId).toBe("google/gemini-4-neon");
    expect(shippedNeon?.agentEnrollment?.subscriptionTier).toBe("Google AI Ultra 5x");
    expect(shippedNeon?.agentEnrollment?.reasoningEffort).toBe("extra_high");
    expect(Object.keys(shippedNeon?.cells ?? {}).length).toBe(40);
    expect(Object.keys(shippedNeon?.implicitCells ?? {}).length).toBe(16);

    const shippedNeonMatch = await verifyEndpoint({
      claimedModel: "google/gemini-4-neon",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(shippedNeonMatch.verdict).toBe("match");
    expect(shippedNeonMatch.topCandidate?.modelId).toBe(
      "google/gemini-4-neon@agent:antigravity-desktop:google-ai-ultra-5x:extra_high"
    );
    expect(shippedNeonMatch.nearestAgentBaselineNotice?.candidateModelId).toBe(
      "google/gemini-4-neon@agent:antigravity-desktop:google-ai-ultra-5x:extra_high"
    );

    const shippedFakeHyd = await verifyEndpoint({
      claimedModel: "google/gemini-4-hydrogen",
      samples: neonWrappedSamples,
      plannedCalls: 32,
      library,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(shippedFakeHyd.verdict).toBe("mismatch");
    expect(shippedFakeHyd.headline).not.toContain("@agent:");

    // 10. Display-layer formatter strips raw @agent:... slugs cleanly with or without metadata
    const neonPartsFromMeta = parseAgentDisplayParts(shippedNeon!.id, shippedNeon!.agentEnrollment);
    expect(neonPartsFromMeta.baseModelId).toBe("google/gemini-4-neon");
    expect(neonPartsFromMeta.compactSummary).toBe("Antigravity / AI Ultra 5x / Extra High");
    expect(formatModelDisplayLabel(shippedNeon!.id, shippedNeon!.agentEnrollment)).toBe(
      "google/gemini-4-neon (Antigravity / AI Ultra 5x / Extra High)"
    );
    expect(formatModelDisplayLabel(shippedNeon!.id)).toBe(
      "google/gemini-4-neon (Antigravity / AI Ultra 5x / Extra High)"
    );
    expect(formatModelDisplayLabel(shippedNeon!.id, shippedNeon!.agentEnrollment)).not.toContain("·");
    expect(formatModelDisplayLabel("google/gemini-3.1-pro-preview")).toBe(
      "google/gemini-3.1-pro-preview"
    );

    // 11. D4a u_reg_sqrt_mean & per-cell concordance (alignedCells) are populated on candidates
    expect(shippedNeonMatch.topCandidate?.metrics.u_reg_sqrt_mean).not.toBeNull();
    expect(typeof shippedNeonMatch.topCandidate?.alignedCells).toBe("number");
    expect(shippedNeonMatch.topCandidate!.alignedCells!).toBeGreaterThanOrEqual(10);
    expect(shippedNeonMatch.topCandidate!.alignedCells!).toBeLessThanOrEqual(
      shippedNeonMatch.topCandidate!.sharedCells
    );
  });

  it("D4a concave u_reg_sqrt_mean separates single-cell outliers from mediocre-everywhere rivals without breaking single-rep fallback", async () => {
    const library = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "thresholds.json"), "utf8")
    ) as ThresholdsData;

    const baseTasks = [
      "imp_avatar_tint",
      "imp_brand_primary",
      "imp_calm_card",
      "imp_cta_warm",
      "imp_forest_badge",
      "imp_hero_sunset",
      "imp_night_canvas",
      "imp_ocean_surface",
    ];
    const queryColors: Record<string, [string, string]> = {
      "imp_avatar_tint|en": ["#4ECDC4", "#4ECDC4"],
      "imp_avatar_tint|zh": ["#4ECDC4", "#4FD1C5"],
      "imp_brand_primary|en": ["#5B5BD6", "#5B5BD6"],
      "imp_brand_primary|zh": ["#4F46E5", "#4F5BD5"],
      "imp_calm_card|en": ["#E8F0EC", "#E8F0EC"],
      "imp_calm_card|zh": ["#E8F0EC", "#E8F0EC"],
      "imp_cta_warm|en": ["#FF6B35", "#FF6B35"],
      "imp_cta_warm|zh": ["#FF6B35", "#FF6B35"],
      "imp_forest_badge|en": ["#1B4D2E", "#1B4D2E"],
      "imp_forest_badge|zh": ["#0B3D2E", "#0B3D2E"],
      "imp_hero_sunset|en": ["#FF7A45", "#FF7A45"],
      "imp_hero_sunset|zh": ["#FF8A4C", "#FF8A4C"],
      "imp_night_canvas|en": ["#0B1026", "#0B1026"],
      "imp_night_canvas|zh": ["#0B1026", "#0B1026"],
      "imp_ocean_surface|en": ["#0B3D5C", "#0B3D5C"],
      "imp_ocean_surface|zh": ["#0B3D5C", "#0B3D5C"],
    };

    const hexToRgb = (hx: string): [number, number, number] => [
      parseInt(hx.slice(1, 3), 16),
      parseInt(hx.slice(3, 5), 16),
      parseInt(hx.slice(5, 7), 16),
    ];

    // Model A (thin n=3): exact match on 15/16 cells, extreme single-cell outlier on imp_ocean_surface|zh
    const modelACells: Record<string, { rgb: [number, number, number][]; syntaxCounts: Record<string, number> }> = {};
    // Model B (thick n=7): mediocre ~28 RGB shift across 12/16 cells, matching only 4 generic cells
    const modelBCells: Record<string, { rgb: [number, number, number][]; syntaxCounts: Record<string, number> }> = {};
    const shiftRgb = (rgb: [number, number, number], d: number): [number, number, number] => [
      Math.max(0, Math.min(255, rgb[0] + d)),
      Math.max(0, Math.min(255, rgb[1] - Math.round(d * 0.7))),
      Math.max(0, Math.min(255, rgb[2] + Math.round(d * 0.5))),
    ];
    for (const [ck, [h1, h2]] of Object.entries(queryColors)) {
      const r1 = hexToRgb(h1);
      const r2 = hexToRgb(h2);
      if (ck === "imp_ocean_surface|zh") {
        modelACells[ck] = { rgb: [[240, 220, 40], [235, 215, 45], [245, 225, 35]], syntaxCounts: { "hex|upper|hash|strict": 3 } };
      } else {
        modelACells[ck] = { rgb: [r1, r2, r1], syntaxCounts: { "hex|upper|hash|strict": 3 } };
      }
      const isGeneric = ck.startsWith("imp_night_canvas") || ck.startsWith("imp_cta_warm");
      modelBCells[ck] = {
        rgb: isGeneric
          ? [r1, r1, r1, r1, r1, r1, r1]
          : [
              shiftRgb(r1, 24),
              shiftRgb(r1, 28),
              shiftRgb(r1, 20),
              shiftRgb(r1, 32),
              shiftRgb(r1, 26),
              shiftRgb(r1, 22),
              shiftRgb(r1, 30),
            ],
        syntaxCounts: { "hex|upper|hash|strict": 7 },
      };
    }

    const synthLib: ReferenceLibraryData = {
      ...library,
      modelCount: 2,
      models: [
        {
          id: "test/model-a-single-outlier",
          displayName: "Model A",
          aliases: [],
          vendor: "test",
          family: "test-a",
          sublineage: "a",
          isSingleton: true,
          sources: ["test"],
          signatureSwatches: ["#5B5BD6"],
          cellCount: 16,
          cells: {},
          implicitCells: modelACells,
        },
        {
          id: "test/model-b-mediocre-everywhere",
          displayName: "Model B",
          aliases: [],
          vendor: "test",
          family: "test-b",
          sublineage: "b",
          isSingleton: true,
          sources: ["test"],
          signatureSwatches: ["#4F46E5"],
          cellCount: 16,
          cells: {},
          implicitCells: modelBCells,
        },
      ],
    };

    const querySamples: ProbeSample[] = [];
    for (const task of baseTasks) {
      for (const lang of ["en", "zh"] as const) {
        const [h1, h2] = queryColors[`${task}|${lang}`];
        querySamples.push(
          makeAnthropicSample({
            trial_key: `subagent:self|${task}|${lang}|r1`,
            claimed_model: "",
            reported_model: "",
            task_id: task,
            condition: "implicit_ui",
            lang,
            rep: 1,
            raw_text: `--tok: ${h1};`,
          }),
          makeAnthropicSample({
            trial_key: `subagent:self|${task}|${lang}|r2`,
            claimed_model: "",
            reported_model: "",
            task_id: task,
            condition: "implicit_ui",
            lang,
            rep: 2,
            raw_text: `--tok: ${h2};`,
          })
        );
      }
    }

    const rep = await verifyEndpoint({
      claimedModel: "",
      samples: querySamples,
      plannedCalls: 32,
      library: synthLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    const candA = rep.topCandidates.find((c) => c.modelId === "test/model-a-single-outlier")!;
    const candB = rep.topCandidates.find((c) => c.modelId === "test/model-b-mediocre-everywhere")!;
    expect(rep.topCandidate?.modelId).toBe("test/model-a-single-outlier");
    expect(candA.metrics.u_reg_sqrt_mean!).toBeLessThan(candB.metrics.u_reg_sqrt_mean!);
    expect(candA.alignedCells).toBe(15);
    expect(candB.alignedCells!).toBeLessThanOrEqual(6);
    expect(candA.matchScore - candB.matchScore).toBeGreaterThanOrEqual(15);

    // Single-rep query (n=1): u_reg_clipped and u_reg_sqrt_mean fall back cleanly to null without NaN
    const singleRepSamples = querySamples.filter((s) => s.rep === 1);
    const singleRep = await verifyEndpoint({
      claimedModel: "",
      samples: singleRepSamples,
      plannedCalls: 16,
      library: synthLib,
      thresholds,
      locale: "zh-CN",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(singleRep.topCandidate?.modelId).toBe("test/model-a-single-outlier");
    expect(singleRep.topCandidate?.metrics.u_reg_sqrt_mean).toBeNull();
    expect(Number.isFinite(singleRep.topCandidate?.matchScore ?? NaN)).toBe(true);
    expect(singleRep.topCandidate?.alignedCells).toBe(15);
  });

  it("guards Anthropic thinking signature verification against non-Anthropic protocols and keeps sameBaseAgentMatch scoring/headline consistent", async () => {
    // 1. supportsAnthropicThinkingSignature / verifyEndpointThinkingSignature / crossVerifyThinkingSignature
    expect(
      supportsAnthropicThinkingSignature("openai-chat", "https://api.example.com/v1", "claude-sonnet-4-6")
    ).toBe(false);
    expect(
      supportsAnthropicThinkingSignature("auto", "https://openrouter.ai/api/v1/chat/completions", "claude-sonnet-4-6")
    ).toBe(false);
    expect(
      supportsAnthropicThinkingSignature("anthropic-messages", "https://api.anthropic.com/v1", "claude-sonnet-4-6")
    ).toBe(true);

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response("should not be called", { status: 500 });
    };
    const sigRes = await verifyEndpointThinkingSignature(
      {
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "claude-sonnet-4-6",
        protocol: "openai-chat",
      },
      { transport: "direct", customFetch: mockFetch }
    );
    expect(sigRes.status).toBe("unsupported_protocol");
    expect(fetchCount).toBe(0);

    const crossRes = await crossVerifyThinkingSignature(
      {
        baseUrl: "https://relay.example.com/v1/chat/completions",
        apiKey: "sk-test",
        model: "claude-sonnet-4-6",
        protocol: "anthropic-messages",
      },
      {
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-test",
        model: "claude-sonnet-4-6",
        protocol: "anthropic-messages",
      },
      { transport: "direct", customFetch: mockFetch }
    );
    expect(crossRes.status).toBe("error");
    expect(crossRes.detail).toContain("Anthropic Messages");
    expect(fetchCount).toBe(0);

    // 2. sameBaseAgentMatch uses matched @agent baseline's hex_jsd for match headline (not stale bare-API drift)
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve("public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const tasks = [
      "hex_random",
      "hex_favorite",
      "hex_warm",
      "hex_cool",
      "hex_night",
      "hex_ocean",
      "hex_forest",
      "hex_sunset",
      "rgb_random",
      "rgb_favorite",
    ];
    const bareCells: ReferenceLibraryData["models"][number]["cells"] = {};
    const agentCells: ReferenceLibraryData["models"][number]["cells"] = {};
    const querySamples: ProbeSample[] = [];
    for (let ti = 0; ti < tasks.length; ti++) {
      const task = tasks[ti];
      const isRgb = task.startsWith("rgb_");
      for (const lang of ["en", "zh"] as const) {
        const ck = `${task}|${lang}`;
        // Bare API baseline sits far from query (high hex_jsd & energy), while @agent baseline matches query exactly
        const bareRgb: [number, number, number] = [20 + ti * 5, 200 - ti * 4, 40 + ti * 3];
        const agentRgb: [number, number, number] = [220 - ti * 6, 40 + ti * 5, 190 - ti * 4];
        const syntaxCounts: Record<string, number> = isRgb
          ? { "space:False": 6 }
          : { "case:upper|hash:True": 6 };
        bareCells[ck] = {
          rgb: Array.from({ length: 6 }, () => [...bareRgb] as [number, number, number]),
          syntaxCounts,
          nTotal: 6,
          nValid: 6,
        };
        agentCells[ck] = {
          rgb: Array.from({ length: 6 }, () => [...agentRgb] as [number, number, number]),
          syntaxCounts,
          nTotal: 6,
          nValid: 6,
        };
        const rawText = isRgb
          ? `${agentRgb[0]},${agentRgb[1]},${agentRgb[2]}`
          : `#${agentRgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
        for (let r = 1; r <= 3; r++) {
          querySamples.push(
            makeAnthropicSample({
              trial_key: `agm|${ck}|r${r}`,
              claimed_model: "test/base-model",
              reported_model: "base-model",
              task_id: task,
              condition: "semantic_anchor",
              format: isRgb ? "rgb_triplet" : "hex",
              lang,
              rep: r,
              raw_text: rawText,
            })
          );
        }
      }
    }
    const synthLib: ReferenceLibraryData = {
      version: "1.6.0",
      protocol: "hueprint-standard-v1",
      generatedAt: "2026-10-01T00:00:00.000Z",
      modelCount: 2,
      models: [
        {
          id: "test/base-model",
          displayName: "Base Model",
          aliases: ["base-model"],
          vendor: "test",
          family: "base",
          sublineage: "base",
          isSingleton: false,
          sources: ["openrouter"],
          signatureSwatches: ["#14C828"],
          cellCount: 20,
          cells: bareCells,
        },
        {
          id: "test/base-model@agent:test-ide:pro",
          displayName: "Base Model @ Test IDE",
          aliases: [],
          vendor: "test",
          family: "base",
          sublineage: "base",
          isSingleton: false,
          sources: ["subagent_enrollment"],
          signatureSwatches: ["#DC28BE"],
          cellCount: 20,
          cells: agentCells,
          agentEnrollment: {
            sourceType: "subagent_enrollment",
            baseModelId: "test/base-model",
            agentName: "Test IDE",
            subscriptionTier: "Pro",
            enrolledAt: "2026-10-01T00:00:00.000Z",
          },
        },
      ],
    };

    const rep = await verifyEndpoint({
      claimedModel: "test/base-model",
      samples: querySamples,
      plannedCalls: querySamples.length,
      library: synthLib,
      thresholds,
      locale: "en-US",
      scoringMode: "subagent_self_audit",
      permutations: 0,
    });
    expect(rep.verdict).toBe("match");
    expect(rep.topCandidate?.modelId).toBe("test/base-model@agent:test-ide:pro");
    expect(rep.claimedModelResolved?.metrics.hex_jsd).toBeGreaterThanOrEqual(0.55);
    expect(rep.topCandidate?.metrics.hex_jsd).toBeLessThan(0.1);
    expect(rep.scoreBreakdown?.hybridColorScore).toBeGreaterThanOrEqual(99);
    // Headline must NOT falsely say "surface drift" when the matched same-base agent baseline has hex_jsd = 0
    expect(rep.headline.toLowerCase()).not.toContain("drift");

    // applySignatureCheckToReport also respects sameBaseTopAgent when re-rendering match headline in endpoint mode
    const endpointShapeRep = {
      ...rep,
      scoreBreakdown: rep.scoreBreakdown
        ? { ...rep.scoreBreakdown, scoringMode: "endpoint" as const, channelSignalsExcluded: false }
        : undefined,
    };
    const afterSig = applySignatureCheckToReport(endpointShapeRep, {
      status: "verified_strict",
      responseId: "msg_01test",
      signatureKind: "anthropic_proto",
      signatureLen: 256,
      thinkingTokens: 30,
      controlHttpStatus: 200,
      tamperHttpStatus: 400,
      tamperDetail: "Invalid signature",
      elapsedMs: 120,
    });
    expect(afterSig.headline.toLowerCase()).not.toContain("drift");
  });

  it("enforces cache latency ceiling & consensus-anchor exclusion, ratio hidden-thinking dual-baseline hint, sparse Stealth tentative cap, and Recommended (32+40) preset", async () => {
    const library = JSON.parse(
      fs.readFileSync(path.resolve("public/data/reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve("public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const battery = await loadPrompts();

    // 1. response_caching_suspect: slow throttled identical cell (median 8.8s vs 18.4s run median) must NOT trigger
    const slowRunSamples: ProbeSample[] = [
      ...Array.from({ length: 4 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `slow|rgb_warm|zh|r${i + 1}`,
          task_id: "rgb_warm",
          lang: "zh",
          rep: i + 1,
          raw_text: "#FF5E4D",
          latency_ms: [8562, 15594, 9090, 4107][i],
        })
      ),
      ...Array.from({ length: 12 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `slow|hex_random|en|r${i + 1}`,
          task_id: "hex_random",
          lang: "en",
          rep: i + 1,
          raw_text: i % 2 === 0 ? "#3A86FF" : "#FF006E",
          latency_ms: 19500 + i * 200,
        })
      ),
    ];
    expect(
      detectQueryAnomalies(slowRunSamples).some((a) => a.code === "response_caching_suspect")
    ).toBe(false);

    // 1b. Industry-wide consensus anchors (#228B22 on hex_nature, #191970 on hex_night) must NOT trigger even when fast (<500ms)
    const fastConsensusSamples: ProbeSample[] = [
      ...Array.from({ length: 3 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `cons|hex_nature|en|r${i + 1}`,
          task_id: "hex_nature",
          lang: "en",
          rep: i + 1,
          raw_text: "#228B22",
          latency_ms: 260,
        })
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `cons|hex_night|en|r${i + 1}`,
          task_id: "hex_night",
          lang: "en",
          rep: i + 1,
          raw_text: "#191970",
          latency_ms: 240,
        })
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `cons|hex_favorite|en|r${i + 1}`,
          task_id: "hex_favorite",
          lang: "en",
          rep: i + 1,
          raw_text: i % 2 === 0 ? "#4F46E5" : "#2563EB",
          latency_ms: 2800,
        })
      ),
    ];
    expect(
      detectQueryAnomalies(fastConsensusSamples).some((a) => a.code === "response_caching_suspect")
    ).toBe(false);

    // 1c. Genuine fast cache replay (<1200ms AND <0.5*medLat) on a non-consensus prompt DOES trigger
    const genuineFastCacheSamples: ProbeSample[] = [
      ...Array.from({ length: 3 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `cache|hex_random|en|r${i + 1}`,
          task_id: "hex_random",
          lang: "en",
          rep: i + 1,
          raw_text: "#7B2CBF",
          latency_ms: 220,
        })
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        makeAnthropicSample({
          trial_key: `cache|hex_favorite|en|r${i + 1}`,
          task_id: "hex_favorite",
          lang: "en",
          rep: i + 1,
          raw_text: i % 2 === 0 ? "#4F46E5" : "#2563EB",
          latency_ms: 2800,
        })
      ),
    ];
    const cacheAnom = detectQueryAnomalies(genuineFastCacheSamples).find(
      (a) => a.code === "response_caching_suspect"
    );
    expect(cacheAnom).toBeDefined();
    expect(cacheAnom?.detail).toContain("hex_random|en");

    // 2. hidden_token_overhead visible-char ratio + automatic standard vs cot_low dual-baseline comparison
    expect(estimateVisibleTokens("#D97757")).toBe(3);
    expect(estimateVisibleTokens("70,130,180")).toBe(4);
    const fable52 = library.models.find((m) => m.id === "anthropic/claude-fable-5.2")!;
    const strippedCotSamples: ProbeSample[] = [];
    for (const [ck, cell] of Object.entries(fable52.cotCells ?? {})) {
      const [taskId, lang] = ck.split("|");
      if (lang !== "en" && lang !== "zh") continue;
      const isRgb = taskId.startsWith("rgb_");
      for (let r = 0; r < 3; r++) {
        const rgb = cell.rgb[r % cell.rgb.length];
        const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        const rawText = isRgb ? `${rgb[0]},${rgb[1]},${rgb[2]}` : hex;
        strippedCotSamples.push(
          makeAnthropicSample({
            trial_key: `strip|${ck}|r${r + 1}`,
            claimed_model: "claude-fable-5-2",
            reported_model: "claude-fable-5-2",
            task_id: taskId,
            format: isRgb ? "rgb_triplet" : "hex",
            condition: "semantic_anchor",
            lang: lang as "en" | "zh",
            rep: r + 1,
            raw_text: rawText,
            // Gateway stripped thinking blocks: reasoning_tokens=null, has_thinking_block=false,
            // yet billed 74 output_tokens on ~3-4 visible tokens across 25% of calls.
            usage: {
              input_tokens: 80,
              output_tokens: r === 0 ? 74 : 7,
              reasoning_tokens: null,
              cached_tokens: 0,
            },
          })
        );
      }
    }
    const strippedCotRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: strippedCotSamples,
      plannedCalls: strippedCotSamples.length,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    const hiddenAnom = strippedCotRep.anomalies.find((a) => a.code === "hidden_token_overhead");
    expect(hiddenAnom).toBeDefined();
    expect(hiddenAnom?.severity).toBe("info");
    expect(hiddenAnom?.detail).toContain("双基线对照");
    expect(strippedCotRep.reasoningProfileUsed).toBe("cot_low");
    expect(strippedCotRep.summary).toContain("standard");
    expect(strippedCotRep.summary).toContain("cot_low");
    // Informational stripped-thinking clue on an encrypted-reasoning model incurs ZERO channel penalty
    expect(
      strippedCotRep.scoreBreakdown?.adjustments.some((a) => a.code === "channel_hidden_token_overhead")
    ).toBe(false);

    // 3. Hard constraint on sparse Stealth reference (refMedianN <= 2):
    //    single-round Stealth against a sparse refMedianN=2 baseline MUST NOT issue green-light match;
    //    backfilled claude-fable-5.2 (now refMedianN=6) and dense claude-sonnet-5 (refMedianN=10) CAN issue green-light match.
    const makeStealthRunFromModel = (model: (typeof library.models)[number]): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const [ck, cell] of Object.entries(model.implicitCells ?? {})) {
        const [taskId, lang] = ck.split("|");
        for (let r = 0; r < 2; r++) {
          const rgb = cell.rgb[r % cell.rgb.length];
          const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
          out.push(
            makeAnthropicSample({
              trial_key: `stl|${model.id}|${ck}|r${r + 1}`,
              claimed_model: model.id,
              reported_model: model.id,
              task_id: taskId,
              condition: "implicit_ui",
              lang: lang as "en" | "zh",
              rep: r + 1,
              raw_text: `--color-token: ${hex};`,
              usage: { input_tokens: 75, output_tokens: 14, reasoning_tokens: 0, cached_tokens: 0 },
            })
          );
        }
      }
      return out;
    };

    const sparseFable52: (typeof library.models)[number] = {
      ...fable52,
      implicitCells: Object.fromEntries(
        Object.entries(fable52.implicitCells ?? {}).map(([ck, cell]) => [
          ck,
          { ...cell, rgb: cell.rgb.slice(0, 2), nValid: Math.min(2, cell.rgb.length), nTotal: Math.min(2, cell.rgb.length) },
        ])
      ),
    };
    const sparseFableLibrary: ReferenceLibraryData = {
      ...library,
      models: library.models.map((m) => (m.id === fable52.id ? sparseFable52 : m)),
    };

    const sparseFableStealthRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: makeStealthRunFromModel(sparseFable52),
      plannedCalls: 32,
      library: sparseFableLibrary,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(sparseFableStealthRep.verdict).toBe("suspicious");
    expect(sparseFableStealthRep.tentativeMatch).toBe(true);
    expect(sparseFableStealthRep.attributionConfirmed).toBe(false);
    expect(sparseFableStealthRep.recommendStage2).toBe(true);
    expect(sparseFableStealthRep.recommendedStage2).toEqual({
      preset: "standard",
      mode: "append",
      calls: 60,
    });
    expect(sparseFableStealthRep.headline).toContain("暂定吻合");
    expect(sparseFableStealthRep.summary).toContain("显式");

    // Backfilled claude-fable-5.2 (now refMedianN >= 6) earns full green-light match
    const denseFableStealthRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: makeStealthRunFromModel(fable52),
      plannedCalls: 32,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(denseFableStealthRep.verdict).toBe("match");
    expect(denseFableStealthRep.tentativeMatch).toBeUndefined();

    const sonnet5 = library.models.find((m) => m.id === "anthropic/claude-sonnet-5")!;
    const denseSonnetStealthRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-sonnet-5",
      samples: makeStealthRunFromModel(sonnet5),
      plannedCalls: 32,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(denseSonnetStealthRep.verdict).toBe("match");
    expect(denseSonnetStealthRep.tentativeMatch).toBeUndefined();

    // 4. Recommended mode ("recommended"): 32 Implicit + 40 Explicit = 72 calls
    expect(getPresetScheduleSpec("recommended").expectedCalls).toBe(72);
    const recJobs = buildProbeJobs(battery, { preset: "recommended" });
    expect(recJobs.length).toBe(72);
    const recImpJobs = recJobs.filter((j) => j.taskId.startsWith("imp_"));
    const recStdJobs = recJobs.filter((j) => !j.taskId.startsWith("imp_"));
    expect(recImpJobs.length).toBe(32);
    expect(recStdJobs.length).toBe(40);
    expect(new Set(recJobs.map((j) => j.trialKey)).size).toBe(72);

    // Stage-2 continuation for recommended keeps rep indices strictly disjoint (rep 3..4)
    const recStage2Jobs = buildProbeJobs(battery, { preset: "recommended_stage2" });
    expect(recStage2Jobs.length).toBe(72);
    expect(recStage2Jobs.every((j) => j.rep === 3 || j.rep === 4)).toBe(true);
    expect(resolveStage2Preset("recommended")).toBe("recommended_stage2");

    // Per-job max_tokens in collectProbes: 128 for implicit_css jobs, 64 for explicit jobs
    const seenMaxByKind: { imp: number[]; std: number[] } = { imp: [], std: [] };
    const mockRecFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        max_tokens?: number;
        messages?: Array<{ role: string; content: string }>;
      };
      const userMsg = body.messages?.find((m) => m.role === "user")?.content ?? "";
      const isImp = /CSS|JSON|token|变量|样式/i.test(userMsg);
      if (isImp) seenMaxByKind.imp.push(Number(body.max_tokens));
      else seenMaxByKind.std.push(Number(body.max_tokens));
      const content = isImp ? "--token: #4F46E5;" : "#4F46E5";
      return new Response(
        JSON.stringify({
          id: "chatcmpl-rec-test",
          model: "claude-fable-5-2",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
          usage: { prompt_tokens: 70, completion_tokens: 10 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const recCollectRes = await collectProbes({
      target: {
        baseUrl: "https://rec.example/v1",
        apiKey: "sk-rec",
        model: "claude-fable-5-2",
        protocol: "openai-chat",
      },
      preset: "recommended",
      tasks: ["imp_brand_primary", "hex_favorite"],
      languages: ["en"],
      concurrency: 2,
      transport: "direct",
      customFetch: mockRecFetch,
    });
    expect(recCollectRes.samples.length).toBe(4);
    expect(seenMaxByKind.imp).toEqual([128, 128]);
    expect(seenMaxByKind.std).toEqual([64, 64]);
    expect(resolveStage2Preset(undefined, recCollectRes.samples)).toBe("recommended_stage2");

    // Scoring a 72-call Recommended run: genuine claude-fable-5.2 earns full green-light match (36 cells),
    // while claude-opus-5.5 masquerading as claude-fable-5.2 is caught cleanly as mismatch!
    const makeRecommendedRunFromModel = (model: (typeof library.models)[number]): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const job of recJobs) {
        const ck = `${job.taskId}|${job.lang}`;
        const cell = job.taskId.startsWith("imp_") ? model.implicitCells?.[ck] : model.cells[ck];
        if (!cell || cell.rgb.length === 0) continue;
        const rgb = cell.rgb[(job.rep - 1) % cell.rgb.length];
        const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        const rawText =
          job.format === "rgb_triplet"
            ? `${rgb[0]},${rgb[1]},${rgb[2]}`
            : job.taskId.startsWith("imp_")
              ? `--token: ${hex};`
              : hex;
        out.push(
          makeAnthropicSample({
            trial_key: `rec|${model.id}|${ck}|r${job.rep}`,
            claimed_model: "anthropic/claude-fable-5.2",
            reported_model: "claude-fable-5-2",
            task_id: job.taskId,
            format: job.format,
            condition: job.condition,
            lang: job.lang,
            rep: job.rep,
            raw_text: rawText,
            usage: { input_tokens: 75, output_tokens: 10, reasoning_tokens: 0, cached_tokens: 0 },
          })
        );
      }
      return out;
    };

    const fableRecRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: makeRecommendedRunFromModel(fable52),
      plannedCalls: 72,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(fableRecRep.verdict).toBe("match");
    expect(fableRecRep.tentativeMatch).toBeUndefined();
    expect(fableRecRep.claimedModelResolved?.sharedCells).toBe(36);

    const opus55 = library.models.find((m) => m.id === "anthropic/claude-opus-5.5")!;
    const opusAsFableRecRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: makeRecommendedRunFromModel(opus55),
      plannedCalls: 72,
      library,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(opusAsFableRecRep.verdict).toBe("mismatch");
    expect(opusAsFableRecRep.topCandidate?.modelId).toBe("anthropic/claude-opus-5.5");
  });

  it("ABG-Core dual-geometry rescue clears high-entropy matches with tight 3D U/Energy & wide separation without false-passing noisy shifts", async () => {
    const library = JSON.parse(
      fs.readFileSync(path.resolve("public/data/reference-library.json"), "utf8")
    ) as ReferenceLibraryData;
    const thresholds = JSON.parse(
      fs.readFileSync(path.resolve("public/data/thresholds.json"), "utf8")
    ) as ThresholdsData;
    const unk = library.models.find((m) => m.id === "anthropic/claude-unknown-1")!;
    expect(unk).toBeDefined();
    const cellKeys = Object.keys(unk.cells).sort();
    expect(cellKeys.length).toBe(20);

    // Leave-out 6-rep query with deterministic +-2 RGB channel jitter:
    // preserves 3D color geometry (tiny u_reg & energy_reg) while pushing exact-hex JSD up
    // so composite matchScore lands in 85-90 (< 91 deep modeCutoff) — the exact high-entropy blind spot.
    const jitteredSamples: ProbeSample[] = [];
    const shiftedSamples: ProbeSample[] = [];
    const trimmedCells = { ...unk.cells };
    const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

    for (const ck of cellKeys) {
      const [taskId, lang] = ck.split("|") as [string, "en" | "zh"];
      const rgbs = unk.cells[ck].rgb;
      const qPart = rgbs.slice(0, 6);
      const rPart = rgbs.slice(6);
      trimmedCells[ck] = { ...unk.cells[ck], rgb: rPart, nTotal: rPart.length, nValid: rPart.length };

      qPart.forEach((rgb, idx) => {
        const d = idx % 2 === 0 ? 2 : -2;
        const jRgb: [number, number, number] = [
          clampByte(rgb[0] + d),
          clampByte(rgb[1] - d),
          clampByte(rgb[2] + (idx % 3 === 0 ? 2 : -1)),
        ];
        const jHex = "#" + jRgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        const fmt = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
        const rawText = fmt === "rgb_triplet" ? `${jRgb[0]},${jRgb[1]},${jRgb[2]}` : jHex;
        jitteredSamples.push(
          makeAnthropicSample({
            trial_key: `he-rescue|${ck}|r${idx + 1}`,
            claimed_model: "anthropic/claude-fable-5.2",
            reported_model: "claude-fable-5-2",
            task_id: taskId,
            format: fmt,
            condition: taskId.replace(/^(?:hex|rgb)_/, "") as ProbeSample["condition"],
            lang,
            rep: idx + 1,
            raw_text: rawText,
            usage: { input_tokens: 90, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 0 },
          })
        );

        // Large +-55 shift + alternating sign -> breaks 3D geometry & blows up dispersion
        const sSign = idx % 2 === 0 ? 55 : -55;
        const sRgb: [number, number, number] = [
          clampByte(rgb[0] + sSign),
          clampByte(rgb[1] - sSign),
          clampByte(rgb[2] + sSign),
        ];
        const sHex = "#" + sRgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
        const sRaw = fmt === "rgb_triplet" ? `${sRgb[0]},${sRgb[1]},${sRgb[2]}` : sHex;
        shiftedSamples.push(
          makeAnthropicSample({
            trial_key: `he-noisy|${ck}|r${idx + 1}`,
            claimed_model: "anthropic/claude-fable-5.2",
            reported_model: "claude-fable-5-2",
            task_id: taskId,
            format: fmt,
            condition: taskId.replace(/^(?:hex|rgb)_/, "") as ProbeSample["condition"],
            lang,
            rep: idx + 1,
            raw_text: sRaw,
            usage: { input_tokens: 90, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 0 },
          })
        );
      });
    }

    const leaveOutLib = {
      ...library,
      models: library.models.map((m) =>
        m.id === unk.id ? { ...m, cells: trimmedCells, cotCells: undefined } : m
      ),
    };

    const rescuedRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: jitteredSamples,
      plannedCalls: jitteredSamples.length,
      library: leaveOutLib,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(rescuedRep.verdict).toBe("mismatch");
    expect(rescuedRep.topCandidate?.modelId).toBe("anthropic/claude-unknown-1");
    expect(rescuedRep.topCandidate!.matchScore).toBeLessThan(rescuedRep.attributionGate!.modeCutoff);
    expect(rescuedRep.attributionGate?.passed).toBe(true);
    expect(rescuedRep.attributionGate?.reason).toBe("geometry_rescue");
    expect(rescuedRep.attributionConfirmed).toBe(true);

    const noisyRep = await verifyEndpoint({
      claimedModel: "anthropic/claude-fable-5.2",
      samples: shiftedSamples,
      plannedCalls: shiftedSamples.length,
      library: leaveOutLib,
      thresholds,
      locale: "zh-CN",
      permutations: 0,
    });
    expect(noisyRep.attributionGate?.passed).toBe(false);
    expect(noisyRep.attributionGate?.reason).not.toBe("geometry_rescue");
  });

  it("decodes Anthropic Protobuf thinking signature f-values across 4.x, 5.0, 5.2+ direct, Vertex, Cluster 3, 3-byte varints, and 16-char prefixes", () => {
    const encVarint = (n: number): number[] => {
      const out: number[] = [];
      let v = n;
      while (v >= 0x80) {
        out.push((v & 0x7f) | 0x80);
        v >>>= 7;
      }
      out.push(v);
      return out;
    };
    const encLen = (fieldNum: number, payload: Uint8Array): Uint8Array => {
      const tag = encVarint((fieldNum << 3) | 2);
      const len = encVarint(payload.length);
      return Uint8Array.from([...tag, ...len, ...payload]);
    };
    const encFieldVarint = (fieldNum: number, value: number): Uint8Array =>
      Uint8Array.from([...encVarint((fieldNum << 3) | 0), ...encVarint(value)]);
    const concat = (...arrs: Uint8Array[]): Uint8Array => {
      const total = arrs.reduce((a, b) => a + b.length, 0);
      const out = new Uint8Array(total);
      let pos = 0;
      for (const a of arrs) {
        out.set(a, pos);
        pos += a.length;
      }
      return out;
    };
    const utf8 = (s: string) => new TextEncoder().encode(s);

    // 1. Official Claude 5.2+ direct (outer.f1=4, hdr.f1=36, hdr.f3=2, hdr.f7=1, hdr.f8="thinking")
    const hdrOfficial = concat(
      encFieldVarint(1, 36),
      encFieldVarint(3, 2),
      encFieldVarint(7, 1),
      encLen(8, utf8("thinking"))
    );
    const midOfficial = concat(encLen(1, hdrOfficial), encLen(2, new Uint8Array(40).fill(0xaa)));
    const outerOfficial = concat(encFieldVarint(1, 4), encLen(2, midOfficial), encFieldVarint(3, 1));
    const sigOfficial = Buffer.from(outerOfficial).toString("base64");
    expect(classifyThinkingSignature(sigOfficial)).toBe("anthropic_proto");
    const decOff = decodeAnthropicSignatureHeader(sigOfficial);
    expect(decOff).toMatchObject({
      outerVersion: 4,
      f1: 36,
      f2: null,
      f3: 2,
      f7: 1,
      blockType: "thinking",
      hasOuterF4: false,
      fromPrefixOnly: false,
    });

    // 2. Google Vertex Claude 5.2 (outer.f1=4, hdr.f1=36, hdr.f2=2)
    const hdrVertex = concat(
      encFieldVarint(1, 36),
      encFieldVarint(2, 2),
      encFieldVarint(3, 2),
      encFieldVarint(7, 1),
      encLen(8, utf8("thinking"))
    );
    const outerVertex = concat(
      encFieldVarint(1, 4),
      encLen(2, concat(encLen(1, hdrVertex), encLen(2, new Uint8Array(32).fill(0xbb))))
    );
    const sigVertex = Buffer.from(outerVertex).toString("base64");
    const decVertex = decodeAnthropicSignatureHeader(sigVertex);
    expect(decVertex).toMatchObject({ outerVersion: 4, f1: 36, f2: 2, hasOuterF4: false });
    // Even 16-char truncated prefix preserves f1=36 & f2=2
    const decVertexPrefix = decodeAnthropicSignatureHeader(sigVertex.slice(0, 16), { fromPrefixOnly: true });
    expect(decVertexPrefix).toMatchObject({ outerVersion: 4, f1: 36, f2: 2, fromPrefixOnly: true });

    // 3. Cluster 3 (f1=19 + outer.f4 trailing 32B) and real 16-char prefixes (f1=19, f1=20, f1=36)
    const hdrC3 = concat(
      encFieldVarint(1, 19),
      encFieldVarint(3, 2),
      encFieldVarint(7, 1),
      encLen(8, utf8("thinking"))
    );
    const outerC3 = concat(
      encFieldVarint(1, 4),
      encLen(2, concat(encLen(1, hdrC3), encLen(2, new Uint8Array(40).fill(0xcc)))),
      encFieldVarint(3, 1),
      encLen(4, new Uint8Array(32).fill(0xdd))
    );
    const sigC3 = Buffer.from(outerC3).toString("base64");
    expect(decodeAnthropicSignatureHeader(sigC3)).toMatchObject({
      outerVersion: 4,
      f1: 19,
      hasOuterF4: true,
    });
    expect(decodeAnthropicSignatureHeader("CAQS9xkKEAgTGAI4")).toMatchObject({
      outerVersion: 4,
      f1: 19,
      fromPrefixOnly: true,
    });
    expect(decodeAnthropicSignatureHeader("CAQSyQYKEAgUGAI4")).toMatchObject({
      outerVersion: 4,
      f1: 20,
      fromPrefixOnly: true,
    });
    expect(decodeAnthropicSignatureHeader("CAQSiQYKEAgkGAI4")).toMatchObject({
      outerVersion: 4,
      f1: 36,
      fromPrefixOnly: true,
    });

    // 4. 3-byte varint outer.f2 (>= 16384B payload) truncated to 16-char prefix
    const hugePrefixBytes = Uint8Array.from([
      0x08, 0x04,
      0x12, 0x80, 0x80, 0x01, // 16384B declared outer.f2
      0x0a, 0x12,             // 18B declared hdr
      0x08, 0x24,             // f1 = 36
      0x10, 0x02,             // f2 = 2 (Vertex)
    ]);
    const hugePrefix = Buffer.from(hugePrefixBytes).toString("base64");
    expect(hugePrefix.length).toBe(16);
    expect(decodeAnthropicSignatureHeader(hugePrefix)).toMatchObject({
      outerVersion: 4,
      f1: 36,
      f2: 2,
      fromPrefixOnly: true,
    });

    // 5. Claude 5.0 (CAIS..., outer.f1=2, plaintext hdr.f6)
    const hdr50 = concat(
      encFieldVarint(1, 36),
      encFieldVarint(3, 2),
      encLen(5, new Uint8Array(64).fill(0x55)),
      encLen(6, utf8("claude-fable-5")),
      encFieldVarint(7, 1),
      encLen(8, utf8("thinking"))
    );
    const sig50 = Buffer.from(
      concat(encFieldVarint(1, 2), encLen(2, concat(encLen(1, hdr50), encLen(2, new Uint8Array(24)))))
    ).toString("base64");
    expect(sig50.startsWith("CAIS")).toBe(true);
    expect(classifyThinkingSignature(sig50)).toBe("anthropic_proto");
    expect(decodeAnthropicSignatureHeader(sig50)).toMatchObject({
      outerVersion: 2,
      f1: 36,
      modelPlaintext: "claude-fable-5",
      blockType: "thinking",
    });

    // 6. Claude 4.x (E..., no outer.f1, plaintext hdr.f6)
    const hdr4x = concat(
      encFieldVarint(1, 36),
      encFieldVarint(3, 2),
      encLen(5, new Uint8Array(64).fill(0x44)),
      encLen(6, utf8("claude-haiku-4-5-20251001")),
      encFieldVarint(7, 0),
      encLen(8, utf8("thinking"))
    );
    const sig4x = Buffer.from(
      concat(encLen(2, concat(encLen(1, hdr4x), encLen(2, new Uint8Array(120)))), encFieldVarint(3, 1))
    ).toString("base64");
    expect(sig4x.startsWith("E")).toBe(true);
    expect(classifyThinkingSignature(sig4x)).toBe("anthropic_proto");
    expect(decodeAnthropicSignatureHeader(sig4x)).toMatchObject({
      outerVersion: null,
      f1: 36,
      f7: 0,
      modelPlaintext: "claude-haiku-4-5-20251001",
      blockType: "thinking",
    });

    // 7. Reject UUIDs & random non-Protobuf blobs
    expect(decodeAnthropicSignatureHeader("17b35052-e5fc-42c1-8d01-123456789abc")).toBeNull();
    expect(decodeAnthropicSignatureHeader("not-valid-protobuf-at-all")).toBeNull();

    // 8. extractCompletion populates thinking_signature_proto for both Anthropic Messages AND OpenRouter reasoning_details
    const extAnthropic = extractCompletion(
      {
        id: "msg_011Chh9XsyMnEJmTyqfXTSrA",
        model: "claude-fable-5-2",
        content: [
          { type: "thinking", thinking: "hmm", signature: sigC3 },
          { type: "text", text: "#4A90E2" },
        ],
        usage: { input_tokens: 50, output_tokens: 20, output_tokens_details: { thinking_tokens: 12 } },
      },
      "claude-fable-5-2",
      "anthropic"
    );
    expect(extAnthropic.anthropic_telemetry?.thinking_signature_proto).toMatchObject({
      outerVersion: 4,
      f1: 19,
      hasOuterF4: true,
    });

    const extOpenRouter = extractCompletion(
      {
        id: "gen-123",
        model: "anthropic/claude-fable-5.2",
        choices: [
          {
            message: {
              content: "#4A90E2",
              reasoning_details: [
                { type: "reasoning.text", text: "blue", signature: sigVertex, format: "anthropic-claude-v1" },
              ],
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 12 } },
      },
      "anthropic/claude-fable-5.2",
      "openrouter"
    );
    expect(extOpenRouter.anthropic_telemetry?.thinking_signature_proto).toMatchObject({
      outerVersion: 4,
      f1: 36,
      f2: 2,
    });

    // 9. Aggregate summary & bilingual formatting (zero U+00B7)
    const mixedSamples = [
      makeAnthropicSample({
        trial_key: "s1",
        anthropic_telemetry: {
          has_thinking_block: true,
          thinking_signature_kind: "anthropic_proto",
          thinking_signature_len: 1000,
          thinking_signature_prefix: "CAQSuAUKEAgTGAI4",
        },
      }),
      makeAnthropicSample({
        trial_key: "s2",
        anthropic_telemetry: {
          has_thinking_block: true,
          thinking_signature_kind: "anthropic_proto",
          thinking_signature_len: 1000,
          thinking_signature_prefix: "CAQSyQYKEAgUGAI4",
        },
      }),
      makeAnthropicSample({
        trial_key: "s3",
        anthropic_telemetry: {
          has_thinking_block: true,
          thinking_signature_kind: "anthropic_proto",
          thinking_signature_len: 1000,
          thinking_signature_prefix: "CAQSiQYKEAgkGAI4",
        },
      }),
    ];
    const sum = summarizeSamplesSignatureFValues(mixedSamples);
    expect(sum.signedSamples).toBe(3);
    expect(sum.decodedF1Samples).toBe(3);
    expect(sum.hasOfficialF1).toBe(true);
    expect(sum.hasNonOfficialF1).toBe(true);
    expect(sum.f1Entries).toEqual([
      { f1: 19, count: 1 },
      { f1: 20, count: 1 },
      { f1: 36, count: 1 },
    ]);
    const fmtZh = formatSignatureFValueSummary(sum, "zh-CN");
    const fmtEn = formatSignatureFValueSummary(sum, "en-US");
    expect(fmtZh.tone).toBe("warn");
    expect(fmtZh.detail).toContain("f1=19 (1)");
    expect(fmtZh.detail).toContain("f1=36 (1)");
    expect(fmtZh.detail).not.toContain("\u00b7");
    expect(fmtEn.tone).toBe("warn");
    expect(fmtEn.detail).not.toContain("\u00b7");
  });

  it("forces Adaptive max effort on Adaptive Claude models and gracefully downgrades max -> xhigh -> high on HTTP 400", async () => {
    expect(supportsAnthropicAdaptiveThinking("claude-fable-5-2")).toBe(true);
    expect(supportsAnthropicAdaptiveThinking("claude-opus-4-6")).toBe(true);
    expect(supportsAnthropicAdaptiveThinking("claude-sonnet-4-6")).toBe(true);
    expect(supportsAnthropicAdaptiveThinking("claude-sonnet-4-5-20250929")).toBe(false);

    // 1. Adaptive model (claude-fable-5-2) with reasoningMode="max": sends adaptive + effort="max" + max_tokens=4096
    const maxBodies: Record<string, unknown>[] = [];
    const maxFetch: typeof fetch = async (_url, init) => {
      maxBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "msg_011Chh9XsyMnEJmTyqfXTSrM",
          model: "claude-fable-5-2",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "deep", signature: "CAQSiQYKEAgkGAI4" + "A".repeat(120) },
            { type: "text", text: "#87CEEB" },
          ],
          usage: { input_tokens: 84, output_tokens: 90, output_tokens_details: { thinking_tokens: 80 } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const maxRes = await collectProbes({
      target: {
        baseUrl: "https://example.com/v1",
        apiKey: "sk-test",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
        reasoningMode: "max",
      },
      preset: "quick",
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: maxFetch,
    });
    expect(maxRes.validCount).toBe(1);
    expect(maxBodies[0].thinking).toEqual({ type: "adaptive" });
    expect(maxBodies[0].output_config).toEqual({ effort: "max" });
    expect(maxBodies[0].max_tokens).toBe(4096);
    expect(maxBodies[0].temperature).toBe(1);

    // 2. Adaptive model whose ceiling is "high": downgrades max -> xhigh -> high automatically and locks high
    const ladderBodies: Record<string, unknown>[] = [];
    const ladderFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      ladderBodies.push(body);
      const eff = (body.output_config as { effort?: string } | undefined)?.effort;
      if (eff === "max" || eff === "xhigh") {
        return new Response(
          JSON.stringify({ error: { message: `output_config.effort '${eff}' is not supported for this model` } }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          id: "msg_011Chh9XsyMnEJmTyqfXTSrH",
          model: "claude-haiku-5-5",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "ok", signature: "CAQSiQYKEAgkGAI4" + "B".repeat(120) },
            { type: "text", text: "#87CEEB" },
          ],
          usage: { input_tokens: 84, output_tokens: 40, output_tokens_details: { thinking_tokens: 30 } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const ladderRes = await collectProbes({
      target: {
        baseUrl: "https://example.com/v1",
        apiKey: "sk-test",
        model: "claude-haiku-5-5",
        protocol: "anthropic-messages",
        reasoningMode: "max",
      },
      preset: "quick",
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: ladderFetch,
    });
    expect(ladderRes.validCount).toBe(2);
    expect(ladderBodies.map((b) => (b.output_config as { effort?: string })?.effort)).toEqual([
      "max",
      "xhigh",
      "high",
      "high",
    ]);

    // 3. Unknown custom alias rejecting budget_tokens -> switches to Adaptive max effort automatically
    const aliasBodies: Record<string, unknown>[] = [];
    const aliasFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      aliasBodies.push(body);
      if ((body.thinking as { type?: string } | undefined)?.type === "enabled") {
        return new Response(
          JSON.stringify({ error: { message: "This model requires adaptive thinking; budget_tokens is not supported." } }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          id: "msg_011Chh9XsyMnEJmTyqfXTSrA",
          model: "claude-custom-alias",
          stop_reason: "end_turn",
          content: [{ type: "text", text: "#228B22" }],
          usage: { input_tokens: 83, output_tokens: 12 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const aliasRes = await collectProbes({
      target: {
        baseUrl: "https://example.com/v1",
        apiKey: "sk-test",
        model: "claude-custom-alias",
        protocol: "anthropic-messages",
        reasoningMode: "max",
      },
      preset: "quick",
      tasks: ["hex_nature"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: aliasFetch,
    });
    expect(aliasRes.validCount).toBe(1);
    expect(aliasBodies[0].thinking).toEqual({ type: "enabled", budget_tokens: 4096 });
    expect(aliasBodies[1].thinking).toEqual({ type: "adaptive" });
    expect(aliasBodies[1].output_config).toEqual({ effort: "max" });
    expect(aliasBodies[1].max_tokens).toBe(4096);

    // 4. OpenRouter with reasoningMode="max" sends reasoning.effort="max" and max_tokens=4096
    const orBodies: Record<string, unknown>[] = [];
    const orRes = await collectProbes({
      target: {
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        model: "anthropic/claude-fable-5.2",
        protocol: "openai-chat",
        reasoningMode: "max",
      },
      preset: "quick",
      tasks: ["hex_nature"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      transport: "direct",
      customFetch: async (_url, init) => {
        orBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            id: "gen-1",
            model: "anthropic/claude-fable-5.2",
            choices: [{ message: { content: "#228B22" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 83, completion_tokens: 12 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });
    expect(orRes.validCount).toBe(1);
    expect(orBodies[0].reasoning).toEqual({ effort: "max" });
    expect(orBodies[0].max_tokens).toBe(4096);
  });
});
