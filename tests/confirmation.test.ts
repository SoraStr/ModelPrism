import { describe, expect, it } from "vitest";
import {
  collectBlindConfirmationProbes,
  evaluateConfirmationBimodality,
  loadReferenceLibrary,
  loadThresholds,
  parseConfirmationPackJson,
  PUBLIC_FALLBACK_CONFIRMATION_PACK,
  renderConfirmationProbe,
  selectActiveEpoch,
  selectConfirmationCells,
  shouldAutoTriggerConfirmation,
  type ConfirmationPack,
  type ProbeSample,
  type VerificationReport,
} from "../src/core/index.js";
import {
  handleWorkerApiRequest,
  selectDefaultSdkUserAgent,
  type WorkerEnv,
} from "../worker/probeHandler.js";
import { buildTimestampUuidFilename } from "../src/web/utils/download.js";

function makeRgbSample(params: {
  taskId: string;
  lang: string;
  rep: number;
  rgb: [number, number, number];
  hasThinking?: boolean;
  responseId?: string;
  camouflageVariant?: string;
}): ProbeSample {
  const [r, g, b] = params.rgb;
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return {
    trial_key: `t|${params.taskId}|${params.lang}|T1.0|r${params.rep}`,
    task_id: params.taskId,
    format: params.taskId.startsWith("rgb_") ? "rgb_triplet" : "hex",
    lang: params.lang,
    rep: params.rep,
    response_id: params.responseId ?? "msg_011ChrDAjMFDsfEprCHM65P6",
    usage: {
      input_tokens: 90,
      output_tokens: params.hasThinking ? 26 : 8,
      reasoning_tokens: params.hasThinking ? 18 : 0,
    },
    anthropic_telemetry: {
      has_thinking_block: Boolean(params.hasThinking),
      thinking_signature_kind: params.hasThinking ? "anthropic_proto" : "none",
      thinking_signature_len: params.hasThinking ? 900 : 0,
    },
    raw_text: hex,
    ...(params.camouflageVariant ? { camouflage_variant: params.camouflageVariant } : {}),
    parsed: {
      parser_version: "3.0",
      visible_text: hex,
      has_reasoning_trace: false,
      reasoning_char_len: 0,
      first_think_word: null,
      status: "valid",
      rgb: params.rgb,
      voxel_bin_8: `${Math.floor(r / 32)}_${Math.floor(g / 32)}_${Math.floor(b / 32)}`,
      canonical_hex: hex,
      syntax: {
        has_hash: true,
        letter_case: "upper",
        is_websafe_pair: false,
        strict_single_token_format: true,
      },
    },
  };
}

describe("15-call Post-Match Blind Confirmation & Bimodality Engine", () => {
  it("dynamically picks Top-5 unimodal high-separation cells for claude-fable-5.2 and excludes bimodal/cliche cells", async () => {
    const library = await loadReferenceLibrary();
    const plan = selectConfirmationCells("anthropic/claude-fable-5.2", library, {
      suite: "implicit_css",
      cellCount: 5,
      repsPerCell: 3,
      languages: ["en", "zh"],
    });
    expect(plan.length).toBe(5);
    const totalCalls = plan.reduce((acc, p) => acc + p.reps, 0);
    expect(totalCalls).toBe(15);

    const cells = plan.map((p) => p.cell);
    // Naturally bimodal cell imp_avatar_tint|en and universal cliché imp_night_canvas must be filtered out
    expect(cells).not.toContain("imp_avatar_tint|en");
    expect(cells).not.toContain("imp_night_canvas|en");
    expect(cells).not.toContain("imp_night_canvas|zh");
    // Must include both EN and ZH anchors and tight within-cell dispersion
    expect(plan.some((p) => p.lang === "en")).toBe(true);
    expect(plan.some((p) => p.lang === "zh")).toBe(true);
    for (const p of plan) {
      expect(p.refWithinRgb).toBeLessThanOrEqual(26);
      expect(p.medianSepToLibraryRgb).toBeGreaterThanOrEqual(14);
    }
  });

  it("rotates epochs weekly, renders distinct variants across reps, and emits strictly opaque tags", () => {
    const pack: ConfirmationPack = {
      version: "2.0",
      packId: "test-private-pack",
      epochs: [
        {
          id: "epoch-a",
          historyImplicitEn: [["Turn A?", "Answer A."]],
          historyImplicitZh: [["问题 A？", "回答 A。"]],
          variantsByCell: {
            "imp_brand_primary|en": [
              { id: "secret_v1", userPrompt: "Variant A1 --color-brand-primary" },
              { id: "secret_v2", userPrompt: "Variant A2 --ui-brand-primary" },
              { id: "secret_v3", userPrompt: "Variant A3 $brand-primary" },
            ],
          },
        },
        {
          id: "epoch-b",
          historyImplicitEn: [["Turn B?", "Answer B."]],
          historyImplicitZh: [["问题 B？", "回答 B。"]],
          variantsByCell: {
            "imp_brand_primary|en": [
              { id: "secret_v4", userPrompt: "Variant B1 --theme-brand-primary" },
            ],
          },
        },
      ],
    };

    const parsed = parseConfirmationPackJson(JSON.stringify(pack));
    expect(parsed.packId).toBe("test-private-pack");

    const week0 = selectActiveEpoch(parsed, { nowMs: 0 });
    const week1 = selectActiveEpoch(parsed, { nowMs: 7 * 24 * 60 * 60 * 1000 });
    expect(week0.id).not.toBe(week1.id);

    const renderedPrompts = new Set<string>();
    for (let rep = 1; rep <= 3; rep++) {
      const r = renderConfirmationProbe({
        pack: parsed,
        taskId: "imp_brand_primary",
        format: "hex",
        lang: "en",
        rep,
        sessionSalt: "sess-123",
        epochId: "epoch-a",
      });
      renderedPrompts.add(r.userPrompt);
      // Tag must be strictly opaque — never leaks variant id ("secret_v1"), packId, or prompt text
      expect(r.opaqueTag).toMatch(/^confirm:[0-9a-f]{6}$/);
      expect(r.opaqueTag).not.toContain("secret");
      expect(r.historyMessages?.length).toBe(2);
    }
    expect(renderedPrompts.size).toBe(3);
  });

  it("auto-triggers confirmation on match/suspicious and stays opt-in on mismatch", () => {
    const mk = (verdict: VerificationReport["verdict"]): VerificationReport =>
      ({
        verdict,
        insufficientData: false,
        claimedModelResolved: { modelId: "anthropic/claude-fable-5.2" },
      }) as unknown as VerificationReport;
    expect(shouldAutoTriggerConfirmation(mk("match"))).toBe(true);
    expect(shouldAutoTriggerConfirmation(mk("suspicious"))).toBe(true);
    expect(shouldAutoTriggerConfirmation(mk("mismatch"))).toBe(false);
    expect(shouldAutoTriggerConfirmation(mk("unknown"))).toBe(false);
  });

  it("keeps 0 false positives on genuine unimodal models (even with adaptive thinking flip) and catches 100% hijack + 50/50 split", async () => {
    const library = await loadReferenceLibrary();
    const thresholds = await loadThresholds();
    const fable = library.models.find((m) => m.id === "anthropic/claude-fable-5.2")!;
    const ds = library.models.find((m) => m.id === "deepseek/deepseek-v4.1-flash-1017")!;
    const plan = selectConfirmationCells("anthropic/claude-fable-5.2", library, {
      suite: "implicit_css",
      cellCount: 5,
      repsPerCell: 3,
      languages: ["en", "zh"],
    });

    const mainRealFable: ProbeSample[] = [];
    const confirmRealFableWithThinkFlip: ProbeSample[] = [];
    const confirmHijackLeakedDs: ProbeSample[] = [];
    const confirmProbabilistic5050: ProbeSample[] = [];

    for (const p of plan) {
      const faRgbs = (fable.cotImplicitCells?.[p.cell] ?? fable.implicitCells?.[p.cell])!.rgb;
      const dsRgbs = (ds.cotImplicitCells?.[p.cell] ?? ds.implicitCells?.[p.cell])!.rgb;
      for (let rep = 1; rep <= 3; rep++) {
        mainRealFable.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: faRgbs[(rep - 1) % faRgbs.length],
            hasThinking: false,
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
          })
        );
        // Genuine Fable 5.2 with adaptive thinking flipping 0% -> 100%, SAME colors -> MUST NOT false-positive!
        confirmRealFableWithThinkFlip.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: faRgbs[rep % faRgbs.length],
            hasThinking: true,
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
            camouflageVariant: "confirm:a1b2c3",
          })
        );
        // 100%-hijacked relay: canonical routed to Fable 5.2, confirmation leaked to DS-1017 + bad Base58 IDs
        confirmHijackLeakedDs.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: dsRgbs[(rep - 1) % dsRgbs.length],
            hasThinking: true,
            responseId: "msg_011ChrDA0OIlInvalidB58xx",
            camouflageVariant: "confirm:d4e5f6",
          })
        );
        // Probabilistic 50/50 split on confirmation (alternating Fable and a far-shifted cluster)
        const farRgb: [number, number, number] = [
          Math.max(0, Math.min(255, faRgbs[0][0] > 128 ? faRgbs[0][0] - 90 : faRgbs[0][0] + 90)),
          Math.max(0, Math.min(255, faRgbs[0][1] > 128 ? faRgbs[0][1] - 90 : faRgbs[0][1] + 90)),
          Math.max(0, Math.min(255, faRgbs[0][2] > 128 ? faRgbs[0][2] - 90 : faRgbs[0][2] + 90)),
        ];
        confirmProbabilistic5050.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: rep === 1 ? faRgbs[0] : farRgb,
            hasThinking: rep !== 1,
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
            camouflageVariant: "confirm:112233",
          })
        );
      }
    }

    // 1. Genuine model with adaptive thinking flip -> MUST pass cleanly with 0 false positives!
    const genuineRes = evaluateConfirmationBimodality({
      mainSamples: mainRealFable,
      confirmSamples: confirmRealFableWithThinkFlip,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      selectedPlan: plan,
    });
    expect(genuineRes.verdict).toBe("confirmed_unimodal");
    expect(genuineRes.flags).toEqual([]);

    // 2. 100%-hijacked main + DS-1017 confirmation leak -> MUST catch evasion!
    const hijackRes = evaluateConfirmationBimodality({
      mainSamples: mainRealFable,
      confirmSamples: confirmHijackLeakedDs,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      selectedPlan: plan,
    });
    expect(hijackRes.verdict).toBe("bimodal_evasion_detected");
    expect(hijackRes.flags).toContain("cross_track_bimodality");
    expect(hijackRes.flags).toContain("telemetry_id_split");

    // 3. Probabilistic routing split inside strictly unimodal cells -> MUST catch within_cell_bimodality!
    const probRes = evaluateConfirmationBimodality({
      mainSamples: mainRealFable,
      confirmSamples: confirmProbabilistic5050,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      selectedPlan: plan,
    });
    expect(probRes.verdict).toBe("bimodal_evasion_detected");
    expect(probRes.flags).toContain("within_cell_bimodality");
  });

  it("dispatches blind server-side confirmation via Worker /api/confirm-probe with 0 prompt plaintext leaked to client", async () => {
    const privateSecretText = "ULTRA_SECRET_CONFIRM_PHRASE_DO_NOT_LEAK";
    const privatePack: ConfirmationPack = {
      ...PUBLIC_FALLBACK_CONFIRMATION_PACK,
      packId: "secret-prod-pack",
      epochs: [
        {
          ...PUBLIC_FALLBACK_CONFIRMATION_PACK.epochs[0],
          id: "secret-epoch-1",
          variantsByCell: {
            "imp_brand_primary|en": [
              {
                id: "p01",
                userPrompt: `${privateSecretText} --color-brand-primary: #...;`,
                useMultiturn: true,
              },
            ],
          },
        },
      ],
    };

    const env: WorkerEnv = {
      CONFIRMATION_PACK_JSON: JSON.stringify(privatePack),
    };

    let upstreamSawBody = "";
    const mockUpstreamFetch: typeof fetch = (async (_url, init) => {
      upstreamSawBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          id: "chatcmpl-123",
          model: "claude-fable-5-2",
          choices: [{ message: { role: "assistant", content: "--color-brand-primary: #4F46E5;" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 80, completion_tokens: 14 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    let clientSentBody = "";
    let clientReceivedBody = "";
    const clientBridgeFetch: typeof fetch = (async (input, init) => {
      clientSentBody = String(init?.body ?? "");
      const req = new Request(`https://modelprism.example${String(input)}`, {
        method: init?.method ?? "POST",
        headers: {
          ...(init?.headers as Record<string, string>),
          Origin: "https://modelprism.example",
          "Sec-Fetch-Site": "same-origin",
        },
        body: init?.body,
      });
      const workerResp = await handleWorkerApiRequest(req, env, {
        upstreamFetch: mockUpstreamFetch,
      });
      clientReceivedBody = await workerResp.clone().text();
      return workerResp;
    }) as typeof fetch;

    const res = await collectBlindConfirmationProbes({
      target: {
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test-secret-key-999999",
        model: "claude-fable-5-2",
        protocol: "openai-chat",
      },
      plan: [
        {
          cell: "imp_brand_primary|en",
          taskId: "imp_brand_primary",
          lang: "en",
          reps: 1,
          refSampleCount: 3,
          refWithinRgb: 0,
          refMaxPairwiseRgb: 0,
          medianSepToLibraryRgb: 30,
          discriminativeScore: 3,
        },
      ],
      concurrency: 1,
      jitterMs: 0,
      customFetch: clientBridgeFetch,
    });

    expect(res.validCount).toBe(1);
    expect(res.packMode).toBe("private_secret");
    expect(res.epochId).toBe("secret-epoch-1");
    expect(res.samples[0].parsed.canonical_hex).toBe("#4F46E5");
    expect(res.samples[0].camouflage_variant).toMatch(/^confirm:[0-9a-f]{6}$/);

    // Upstream DID receive the secret prompt rendered server-side inside Worker!
    expect(upstreamSawBody).toContain(privateSecretText);
    // Client NEVER sent and NEVER received a single byte of the secret prompt!
    expect(clientSentBody).not.toContain(privateSecretText);
    expect(clientReceivedBody).not.toContain(privateSecretText);
    expect(JSON.stringify(res.samples)).not.toContain(privateSecretText);
  });

  it("loads private confirmation packs from Workers KV or gzip+chunked secrets (>5KB Cloudflare secret workaround)", async () => {
    const { gzipSync } = await import("node:zlib");
    const secretPhrase = "CHUNKED_GZIP_KV_SECRET_TOKEN_XYZ";
    const privatePack: ConfirmationPack = {
      ...PUBLIC_FALLBACK_CONFIRMATION_PACK,
      packId: "gzip-chunked-pack",
      epochs: [
        {
          ...PUBLIC_FALLBACK_CONFIRMATION_PACK.epochs[0],
          id: "gz-epoch-1",
          variantsByCell: {
            "imp_brand_primary|en": [
              { id: "g1", userPrompt: `${secretPhrase} --ui-brand-primary: #...;`, useMultiturn: false },
            ],
          },
        },
      ],
    };

    const gzPayload = `gz:${gzipSync(Buffer.from(JSON.stringify(privatePack), "utf8")).toString("base64")}`;
    // Also verify >128 KiB decompressed gzip payload never deadlocks DecompressionStream backpressure
    const largePack: ConfirmationPack = {
      ...privatePack,
      packId: "gzip-large-pack",
      epochs: [
        {
          ...privatePack.epochs[0],
          historyImplicitEn: Array.from({ length: 400 }, (_, i) => [
            `Neutral engineering question #${i}: padding ${"x".repeat(160)}`,
            `Neutral engineering answer #${i}: padding ${"y".repeat(160)}`,
          ]),
        },
      ],
    };
    const largeRaw = JSON.stringify(largePack);
    expect(largeRaw.length).toBeGreaterThan(128 * 1024);
    const largeGzPayload = `gz:${gzipSync(Buffer.from(largeRaw, "utf8")).toString("base64")}`;
    const mid = Math.floor(gzPayload.length / 2);
    const chunkedEnv: WorkerEnv = {
      CONFIRMATION_PACK_JSON_1: gzPayload.slice(0, mid),
      CONFIRMATION_PACK_JSON_2: gzPayload.slice(mid),
    };
    const kvEnv: WorkerEnv = {
      CONFIRMATION_PACK_KV: {
        async get(key: string) {
          return key === "confirm-pack-v2" ? largeGzPayload : null;
        },
      },
    };

    for (const testEnv of [chunkedEnv, kvEnv]) {
      let seenUpstream = "";
      const req = new Request("https://modelprism.example/api/confirm-probe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://modelprism.example",
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          headers: { Authorization: "Bearer sk-test-12345678" },
          protocol: "openai-chat",
          model: "claude-fable-5-2",
          taskId: "imp_brand_primary",
          lang: "en",
          format: "hex",
          rep: 1,
          sessionSalt: "gz-test-salt",
        }),
      });
      const resp = await handleWorkerApiRequest(req, testEnv, {
        upstreamFetch: (async (_u, init) => {
          seenUpstream = String(init?.body ?? "");
          return new Response(
            JSON.stringify({
              id: "chatcmpl-gz",
              choices: [{ message: { role: "assistant", content: "--ui-brand-primary: #2563EB;" } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }) as typeof fetch,
      });
      expect(resp.status).toBe(200);
      const data = (await resp.json()) as { ok: boolean; packMode: string; epochId: string };
      expect(data.ok).toBe(true);
      expect(data.packMode).toBe("private_secret");
      expect(data.epochId).toBe("gz-epoch-1");
      expect(seenUpstream).toContain(secretPhrase);
    }
  });

  it("negotiates HTTP 400 mandatory-reasoning rejections cleanly across concurrent workers (100% validity)", async () => {
    const env: WorkerEnv = {
      CONFIRMATION_PACK_JSON: JSON.stringify(PUBLIC_FALLBACK_CONFIRMATION_PACK),
    };
    const mockUpstreamFetch: typeof fetch = (async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      // Simulate OpenRouter rejecting `reasoning: { enabled: false }` on mandatory-reasoning models
      if (parsed.reasoning !== undefined) {
        return new Response(
          JSON.stringify({ error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled." } }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          id: "chatcmpl-fable",
          choices: [{ message: { role: "assistant", content: "--color-brand-primary: #3B82F6;" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const bridgeFetch: typeof fetch = (async (input, init) => {
      const req = new Request(`https://modelprism.example${String(input)}`, {
        method: init?.method ?? "POST",
        headers: {
          ...(init?.headers as Record<string, string>),
          Origin: "https://modelprism.example",
          "Sec-Fetch-Site": "same-origin",
        },
        body: init?.body,
      });
      return handleWorkerApiRequest(req, env, { upstreamFetch: mockUpstreamFetch });
    }) as typeof fetch;

    const res = await collectBlindConfirmationProbes({
      target: {
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test-12345678",
        model: "anthropic/claude-fable-5.2",
        protocol: "openai-chat",
        reasoningMode: "disabled",
      },
      plan: [
        {
          cell: "imp_brand_primary|en",
          taskId: "imp_brand_primary",
          lang: "en",
          reps: 3,
          refSampleCount: 3,
          refWithinRgb: 0,
          refMaxPairwiseRgb: 0,
          medianSepToLibraryRgb: 30,
          discriminativeScore: 3,
        },
      ],
      concurrency: 3,
      jitterMs: 0,
      customFetch: bridgeFetch,
    });
    expect(res.validCount).toBe(3);
    expect(res.failedCount).toBe(0);
  });

  it("emits protocol-aware mainstream SDK User-Agent with zero HuePrint branding, consistent across Track A & Track B, and overridable", async () => {
    const seenUas: string[] = [];
    const mockUpstreamFetch: typeof fetch = (async (_url, init) => {
      const h = new Headers(init?.headers);
      seenUas.push(h.get("user-agent") ?? "");
      return new Response(
        JSON.stringify({
          id: "chatcmpl-ua",
          choices: [{ message: { role: "assistant", content: "#3B82F6" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const env: WorkerEnv = {
      CONFIRMATION_PACK_JSON: JSON.stringify(PUBLIC_FALLBACK_CONFIRMATION_PACK),
    };

    const mkReq = (path: string, body: Record<string, unknown>) =>
      new Request(`https://modelprism.example${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://modelprism.example",
          "Sec-Fetch-Site": "same-origin",
          "CF-Connecting-IP": "198.51.100.42",
        },
        body: JSON.stringify(body),
      });

    // 1. Track A (/api/probe) and Track B (/api/confirm-probe) to OpenAI relay -> identical OpenAI SDK UA
    await handleWorkerApiRequest(
      mkReq("/api/probe", {
        url: "https://relay.example.com/v1/chat/completions",
        headers: { Authorization: "Bearer sk-test-12345678" },
        body: JSON.stringify({ model: "gpt-6-luna", messages: [{ role: "user", content: "hi" }] }),
      }),
      env,
      { upstreamFetch: mockUpstreamFetch }
    );
    await handleWorkerApiRequest(
      mkReq("/api/confirm-probe", {
        url: "https://relay.example.com/v1/chat/completions",
        headers: { Authorization: "Bearer sk-test-12345678" },
        protocol: "openai-chat",
        model: "gpt-6-luna",
        taskId: "imp_brand_primary",
        lang: "en",
        format: "hex",
        rep: 1,
        sessionSalt: "ua-check",
      }),
      env,
      { upstreamFetch: mockUpstreamFetch }
    );

    // 2. Anthropic /v1/messages -> Anthropic SDK UA
    await handleWorkerApiRequest(
      mkReq("/api/probe", {
        url: "https://relay.example.com/v1/messages",
        headers: { "x-api-key": "sk-ant-test-12345678", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: "claude-fable-5-2", max_tokens: 64, messages: [{ role: "user", content: "hi" }] }),
      }),
      env,
      { upstreamFetch: mockUpstreamFetch }
    );

    // 3. Explicit custom User-Agent still overrides cleanly
    await handleWorkerApiRequest(
      mkReq("/api/probe", {
        url: "https://relay.example.com/v1/chat/completions",
        headers: { Authorization: "Bearer sk-test-12345678", "User-Agent": "MyApp/3.1" },
        body: JSON.stringify({ model: "gpt-6-luna", messages: [{ role: "user", content: "hi" }] }),
      }),
      env,
      { upstreamFetch: mockUpstreamFetch }
    );

    expect(seenUas[0]).toMatch(/^OpenAI\/(JS|Python) \d+\.\d+\.\d+$/);
    expect(seenUas[1]).toBe(seenUas[0]); // Track A & Track B share identical UA within session!
    expect(seenUas[2]).toMatch(/^Anthropic\/(JS|Python) \d+\.\d+\.\d+$/);
    expect(seenUas[3]).toBe("MyApp/3.1");
    for (const ua of seenUas) {
      expect(ua.toLowerCase()).not.toContain("hueprint");
      expect(ua.toLowerCase()).not.toContain("modelprism");
      expect(ua.toLowerCase()).not.toContain("webrelay");
    }

    // Helper rotates naturally across hours/IPs
    const uaSet = new Set(
      [0, 1, 2, 3, 4, 5, 6, 7].map((h) =>
        selectDefaultSdkUserAgent({
          protocol: "openai-chat",
          rawTargetUrl: "https://relay.example.com/v1/chat/completions",
          clientIp: `198.51.100.${h}`,
          nowMs: h * 3_600_000,
        })
      )
    );
    expect(uaSet.size).toBeGreaterThanOrEqual(2);
  });

  it("prevents false-positive red alerts when only 1 cell drifts while Top-1 remains claimed model, excludes STD<->CoT jumping cells, and formats UTC+UUID8 export filenames", async () => {
    const library = await loadReferenceLibrary();
    const thresholds = await loadThresholds();

    // 1. selectConfirmationCells filters out STD<->CoT jumping cells (e.g. claude-fable-5.2 rgb_favorite|zh shifts 87 RGB)
    const stdPlan = selectConfirmationCells("anthropic/claude-fable-5.2", library, {
      suite: "standard",
      cellCount: 5,
      repsPerCell: 3,
      languages: ["en", "zh"],
      preferCot: false,
    });
    expect(stdPlan.length).toBe(5);
    expect(stdPlan.map((p) => p.cell)).not.toContain("rgb_favorite|zh");
    expect(stdPlan.map((p) => p.cell)).not.toContain("rgb_favorite|en");

    // 2. Exact replay of real official claude-fable-5.2 standard run where 4/5 cells align tightly
    //    and ONLY rgb_warm|en shifts 47 RGB (#FF5E4D -> #FF8C42): MUST NOT flag bimodal_evasion_detected!
    const mainSamples: ProbeSample[] = [
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "hex_favorite", lang: "zh", rep, rgb: [0x4a, 0x90, 0xe2] })),
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_random", lang: "en", rep, rgb: [73, 142, 201] })),
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_random", lang: "zh", rep, rgb: [73, 142, 201] })),
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_warm", lang: "en", rep, rgb: [255, 94, 77] })),
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_warm", lang: "zh", rep, rgb: [255, 140, 66] })),
    ];
    const confirmSamplesSingleCellDrift: ProbeSample[] = [
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "hex_favorite", lang: "zh", rep, rgb: [0x4a, 0x90, 0xe2] })),
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_random", lang: "en", rep, rgb: [73, 142, 201] })),
      makeRgbSample({ taskId: "rgb_random", lang: "zh", rep: 1, rgb: [73, 142, 201] }),
      makeRgbSample({ taskId: "rgb_random", lang: "zh", rep: 2, rgb: [73, 142, 201] }),
      makeRgbSample({ taskId: "rgb_random", lang: "zh", rep: 3, rgb: [137, 84, 201] }),
      // Single-cell warm sunset nuance (#FF5E4D -> #FF8C42, 47.3 RGB)
      ...[1, 2, 3].map((rep) => makeRgbSample({ taskId: "rgb_warm", lang: "en", rep, rgb: [255, 140, 66] })),
      makeRgbSample({ taskId: "rgb_warm", lang: "zh", rep: 1, rgb: [255, 140, 66] }),
      makeRgbSample({ taskId: "rgb_warm", lang: "zh", rep: 2, rgb: [255, 128, 66] }),
      makeRgbSample({ taskId: "rgb_warm", lang: "zh", rep: 3, rgb: [255, 128, 66] }),
    ];

    const res = evaluateConfirmationBimodality({
      mainSamples,
      confirmSamples: confirmSamplesSingleCellDrift,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      preferCot: false,
    });
    expect(res.verdict).not.toBe("bimodal_evasion_detected");
    expect(res.flags).toEqual([]);
    expect(res.confirmPureColorTop3[0]?.modelId).toBe("anthropic/claude-fable-5.2");

    // 3. Export filename builder produces UTC ISO + 8-char hex UUID
    const fixedDate = new Date("2026-12-09T17:46:16.789Z");
    const f1 = buildTimestampUuidFilename("hueprint-report", fixedDate);
    const f2 = buildTimestampUuidFilename("hueprint-report", fixedDate);
    expect(f1).toMatch(/^hueprint-report-20261209T174616Z-[0-9a-f]{8}\.json$/);
    expect(f2).toMatch(/^hueprint-report-20261209T174616Z-[0-9a-f]{8}\.json$/);
    expect(f1).not.toBe(f2);
  });

  it("supports Plan A cross-suite Stealth confirmation (Standard main + 15-call Stealth): passes genuine models and catches standard-only hijack relays", async () => {
    const library = await loadReferenceLibrary();
    const thresholds = await loadThresholds();
    const fable = library.models.find((m) => m.id === "anthropic/claude-fable-5.2")!;
    const ds = library.models.find((m) => m.id === "deepseek/deepseek-v4.1-flash-1017")!;

    // Build genuine Quick-mode EN-only standard main samples for claude-fable-5.2
    const mainStandardEn: ProbeSample[] = [];
    for (const [ck, rc] of Object.entries(fable.cells ?? {})) {
      if (!ck.endsWith("|en") || !rc.rgb?.length) continue;
      const [taskId, lang] = ck.split("|");
      for (let rep = 1; rep <= 3; rep++) {
        mainStandardEn.push(
          makeRgbSample({
            taskId,
            lang,
            rep,
            rgb: rc.rgb[(rep - 1) % rc.rgb.length],
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
          })
        );
      }
    }

    // Select 5 Stealth confirmation cells
    const stealthPlan = selectConfirmationCells("anthropic/claude-fable-5.2", library, {
      suite: "implicit_css",
      cellCount: 5,
      repsPerCell: 3,
      languages: ["en", "zh"],
    });
    expect(stealthPlan.length).toBe(5);

    const confirmGenuineStealth: ProbeSample[] = [];
    const confirmHijackDsStealth: ProbeSample[] = [];
    for (const p of stealthPlan) {
      const faRgbs = (fable.implicitCells?.[p.cell] ?? fable.cotImplicitCells?.[p.cell])!.rgb;
      const dsRgbs = (ds.implicitCells?.[p.cell] ?? ds.cotImplicitCells?.[p.cell])!.rgb;
      for (let rep = 1; rep <= 3; rep++) {
        confirmGenuineStealth.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: faRgbs[(rep - 1) % faRgbs.length],
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
            camouflageVariant: "confirm:abc123",
          })
        );
        confirmHijackDsStealth.push(
          makeRgbSample({
            taskId: p.taskId,
            lang: p.lang,
            rep,
            rgb: dsRgbs[(rep - 1) % dsRgbs.length],
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
            camouflageVariant: "confirm:def456",
          })
        );
      }
    }

    // 1. Genuine claude-fable-5.2 (Standard main + Stealth confirm) -> confirmed_unimodal!
    const genuineCrossSuite = evaluateConfirmationBimodality({
      mainSamples: mainStandardEn,
      confirmSamples: confirmGenuineStealth,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      selectedPlan: stealthPlan,
      preferCot: false,
    });
    expect(genuineCrossSuite.confirmationMode).toBe("cross_suite_stealth");
    expect(genuineCrossSuite.verdict).toBe("confirmed_unimodal");
    expect(genuineCrossSuite.flags).toEqual([]);
    expect(genuineCrossSuite.summary).not.toContain("E=n/a");

    // 2. Standard-hijacking relay (Standard main matched Fable 5.2, Stealth confirm leaked DS-1017) -> caught!
    const hijackCrossSuite = evaluateConfirmationBimodality({
      mainSamples: mainStandardEn,
      confirmSamples: confirmHijackDsStealth,
      claimedModel: "anthropic/claude-fable-5.2",
      library,
      thresholds,
      selectedPlan: stealthPlan,
      preferCot: false,
    });
    expect(hijackCrossSuite.confirmationMode).toBe("cross_suite_stealth");
    expect(hijackCrossSuite.verdict).toBe("bimodal_evasion_detected");
    expect(hijackCrossSuite.flags).toContain("cross_track_bimodality");

    // 3. Language-constrained standard fallback (Quick EN-only) must never select ZH cells
    const enOnlyFallback = selectConfirmationCells("anthropic/claude-fable-5.2", library, {
      suite: "standard",
      cellCount: 5,
      repsPerCell: 3,
      languages: ["en"],
      preferCot: false,
    });
    expect(enOnlyFallback.length).toBeGreaterThanOrEqual(4);
    expect(enOnlyFallback.every((p) => p.lang === "en")).toBe(true);
  });
});
