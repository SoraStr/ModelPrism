import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyUrlAddressSpace, redactSecrets } from "../src/core/collector.js";
import {
  extraHeadersToRows,
  parsePastedHeaders,
  rowsToExtraHeaders,
} from "../src/core/customHeaders.js";
import { loadReferenceLibrary } from "../src/core/library.js";
import {
  autoBindClaimedModel,
  isDeepSeekV41FlashVariant,
  isReportedModelConsistent,
} from "../src/core/modelBinding.js";
import { parseColorResponse } from "../src/core/parser.js";
import type { ProbeSample } from "../src/core/types.js";
import {
  LOW_NEIGHBOR_COPY_EN,
  LOW_NEIGHBOR_COPY_ZH,
  getLowNeighborNotice,
} from "../src/core/i18n.js";
import {
  clearCustomBaselines,
  deleteBaseline,
  getDemos,
  getLibrary,
  getLibraryDetail,
  reanalyzeVerify,
  runAuditStream,
  runCompareStream,
  runDemoStream,
  runEnrollStream,
  saveBaseline,
  setCustomProbeFetch,
} from "../src/web/api.js";
import type { AuditResultPayload, CompareResultPayload } from "../src/web/types.js";
import workerDefault from "../worker/index.js";
import {
  assertPublicOutboundUrl,
  handleWorkerApiRequest,
  isTrustedSameOrigin,
  resetFallbackRateLimiterForTests,
} from "../worker/probeHandler.js";

const ORIGIN = "https://hueprint.example.com";

function makeRelayPost(
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request(`${ORIGIN}/api/probe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      "CF-Connecting-IP": "203.0.113.42",
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  });
}

describe("Cloudflare Worker Edge Relay & Security Hardening", () => {
  beforeEach(() => {
    resetFallbackRateLimiterForTests();
  });

  afterEach(() => {
    setCustomProbeFetch(undefined);
    clearCustomBaselines();
  });

  it("serves static assets with full CSP and security headers while routing /api/health", async () => {
    const assetRes = await workerDefault.fetch(new Request(`${ORIGIN}/`), {
      ASSETS: {
        fetch: async () =>
          new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    });
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(assetRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(assetRes.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(assetRes.headers.get("Cross-Origin-Opener-Policy")).toBe(
      "same-origin-allow-popups"
    );
    expect(assetRes.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");

    const healthRes = await workerDefault.fetch(
      new Request(`${ORIGIN}/api/health`, {
        headers: { "Sec-Fetch-Site": "same-origin" },
      }),
      {
        ASSETS: { fetch: async () => new Response("unused", { status: 404 }) },
        PROBE_RATE_LIMITER: { limit: async () => ({ success: true }) },
      }
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      stateless: boolean;
      edgeRateLimiter: boolean;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.stateless).toBe(true);
    expect(healthJson.edgeRateLimiter).toBe(true);
  });

  it("blocks cross-site, same-site, null-origin, and foreign-origin abuse on /api/probe", async () => {
    expect(isTrustedSameOrigin("null", ORIGIN)).toBe(false);
    expect(isTrustedSameOrigin("https://evil.example.com", ORIGIN)).toBe(false);
    expect(isTrustedSameOrigin(ORIGIN, ORIGIN)).toBe(true);

    const crossSiteRes = await handleWorkerApiRequest(
      makeRelayPost(
        { url: "https://api.openai.com/v1/chat/completions" },
        { "Sec-Fetch-Site": "cross-site" }
      )
    );
    expect(crossSiteRes.status).toBe(403);
    expect(crossSiteRes.headers.get("Vary")).toContain("Sec-Fetch-Site");

    const sameSiteSubdomainRes = await handleWorkerApiRequest(
      makeRelayPost(
        { url: "https://api.openai.com/v1/chat/completions" },
        { "Sec-Fetch-Site": "same-site" }
      )
    );
    expect(sameSiteSubdomainRes.status).toBe(403);

    const nullOriginRes = await handleWorkerApiRequest(
      makeRelayPost(
        { url: "https://api.openai.com/v1/chat/completions" },
        { Origin: "null" }
      )
    );
    expect(nullOriginRes.status).toBe(403);
  });

  it("blocks SSRF against loopback, private LAN, CGNAT, IMDS, IPv6 ULA, numeric IPs, and DB ports", () => {
    const blockedUrls = [
      "http://127.0.0.1:11434/v1/chat/completions",
      "http://localhost:8000/v1/chat/completions",
      "http://10.0.0.12/v1/chat/completions",
      "http://172.16.5.4/v1/chat/completions",
      "http://192.168.1.20/v1/chat/completions",
      "http://100.64.10.5/v1/chat/completions",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.100.100.200/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://[fd00:ec2::254]/latest/meta-data/",
      "http://[::1]:8080/v1/chat/completions",
      "http://2130706433/v1/chat/completions",
      "http://my-gateway.local/v1/chat/completions",
      "https://api.example.com:5432/v1/chat/completions",
      "file:///etc/passwd",
    ];
    for (const bad of blockedUrls) {
      expect(() => assertPublicOutboundUrl(bad), `Expected ${bad} to be blocked`).toThrow();
    }

    const valid = assertPublicOutboundUrl("https://openrouter.ai/api/v1/chat/completions");
    expect(valid.hostname).toBe("openrouter.ai");
  });

  it("re-validates manual redirects, blocks redirect-to-IMDS, and strips credentials across domains", async () => {
    // 1. Malicious 307 redirect to cloud metadata service -> blocked!
    const ssrfRedirectRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://gateway.example.com/v1/chat/completions",
        method: "POST",
        headers: { Authorization: "Bearer sk-secret-1234567890" },
        body: "{}",
      }),
      {},
      {
        upstreamFetch: async () =>
          new Response("", {
            status: 307,
            headers: { Location: "http://169.254.169.254/latest/meta-data/iam" },
          }),
      }
    );
    expect(ssrfRedirectRes.status).toBe(400);

    // 2. Cross-domain redirect strips Authorization & Cookie headers
    const seenCalls: { url: string; headers: Headers }[] = [];
    const crossRedirectRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://gateway-a.example.com/v1/chat/completions",
        method: "POST",
        headers: {
          Authorization: "Bearer sk-secret-1234567890",
          Cookie: "session=steal-me",
          "Content-Type": "application/json",
        },
        body: '{"model":"gpt-4o"}',
      }),
      {},
      {
        upstreamFetch: async (input, init) => {
          const u = String(input);
          const h = new Headers(init?.headers);
          seenCalls.push({ url: u, headers: h });
          if (seenCalls.length === 1) {
            return new Response("", {
              status: 307,
              headers: { Location: "https://gateway-b.other-domain.org/v1/chat/completions" },
            });
          }
          return new Response(
            JSON.stringify({
              id: "chatcmpl-1",
              model: "gpt-4o",
              choices: [{ message: { content: "#2A6F97" }, finish_reason: "stop" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );

    expect(crossRedirectRes.status).toBe(200);
    expect(seenCalls).toHaveLength(2);
    // Hop 1: Cookie was never forwarded even on initial hop; Authorization was present
    expect(seenCalls[0].headers.get("cookie")).toBeNull();
    expect(seenCalls[0].headers.get("authorization")).toBe("Bearer sk-secret-1234567890");
    // Hop 2 (cross-domain): Authorization stripped automatically!
    expect(seenCalls[1].headers.get("authorization")).toBeNull();
  });

  it("enforces Cloudflare Workers Paid PROBE_RATE_LIMITER binding and fallback limiter", async () => {
    // Native Paid binding rejection -> 429
    const paidBlocked = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://api.openai.com/v1/chat/completions",
        body: "{}",
      }),
      {
        PROBE_RATE_LIMITER: {
          limit: async () => ({ success: false }),
        },
      }
    );
    expect(paidBlocked.status).toBe(429);
    expect(paidBlocked.headers.get("Retry-After")).toBe("60");

    // Isolate fallback limiter (cap = 2/min)
    const mockOk = async () => new Response('{"ok":true}', { status: 200 });
    const r1 = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: "{}" }),
      {},
      { rateLimitPerMin: 2, upstreamFetch: mockOk }
    );
    const r2 = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: "{}" }),
      {},
      { rateLimitPerMin: 2, upstreamFetch: mockOk }
    );
    const r3 = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: "{}" }),
      {},
      { rateLimitPerMin: 2, upstreamFetch: mockOk }
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
  });

  it("enforces request & response byte caps and redacts modern provider secrets", async () => {
    const hugeBody = "x".repeat(70 * 1024);
    const tooLargeReq = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: hugeBody })
    );
    expect(tooLargeReq.status).toBe(413);

    const leaked = redactSecrets(
      "Upstream failed for gsk_ABCDEFGHIJKLMNOP1234 and xai-9876543210ABCDEF at https://gw.example.com/v1?x-goog-api-key=AIzaSyA12345678901234567890#access_token=mysecret999"
    );
    expect(leaked).not.toContain("gsk_ABCDEFGHIJKLMNOP1234");
    expect(leaked).not.toContain("xai-9876543210ABCDEF");
    expect(leaked).not.toContain("AIzaSyA12345678901234567890");
    expect(leaked).not.toContain("mysecret999");
  });

  it("secures read-only POST /api/models relay (GET-only, /models path allowlist, SSRF, redirects, secret scrubbing)", async () => {
    const makeModelsPost = (payload: unknown, extraHeaders: Record<string, string> = {}) =>
      new Request(`${ORIGIN}/api/models`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Dest": "empty",
          "CF-Connecting-IP": "203.0.113.88",
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
      });

    // 1. Valid OpenAI & Anthropic GET relay
    let capturedInit: RequestInit | undefined;
    let capturedUrl = "";
    const okRes = await handleWorkerApiRequest(
      makeModelsPost({
        url: "https://api.openai.com/v1/models",
        headers: { Authorization: "Bearer sk-live-secret-123456" },
      }),
      {},
      {
        upstreamFetch: async (input, init) => {
          capturedUrl = String(input);
          capturedInit = init;
          return new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      }
    );
    expect(okRes.status).toBe(200);
    expect(capturedUrl).toBe("https://api.openai.com/v1/models");
    expect(capturedInit?.method).toBe("GET");
    expect(capturedInit?.body).toBeUndefined();
    const okJson = (await okRes.json()) as { ok: boolean; status: number; body: string };
    expect(okJson.ok).toBe(true);
    expect(okJson.body).toContain("gpt-4o");

    // 2. Rejects non-/models paths and arbitrary body payloads
    for (const badPath of [
      "https://api.openai.com/v1/chat/completions",
      "https://api.openai.com/",
      "https://api.openai.com/v1/files",
    ]) {
      const badRes = await handleWorkerApiRequest(makeModelsPost({ url: badPath }));
      expect(badRes.status).toBe(400);
    }

    const withBodyRes = await handleWorkerApiRequest(
      makeModelsPost({ url: "https://api.openai.com/v1/models", body: '{"evil":true}' })
    );
    expect(withBodyRes.status).toBe(400);

    // 3. Rejects cross-origin and SSRF destinations
    const xOrigin = await handleWorkerApiRequest(
      makeModelsPost({ url: "https://api.openai.com/v1/models" }, { "Sec-Fetch-Site": "cross-site" })
    );
    expect(xOrigin.status).toBe(403);

    for (const ssrfUrl of [
      "http://127.0.0.1:8080/v1/models",
      "http://169.254.169.254/latest/v1/models",
    ]) {
      const ssrfRes = await handleWorkerApiRequest(makeModelsPost({ url: ssrfUrl }));
      expect(ssrfRes.status).toBe(400);
    }

    // 4. Rejects redirect to non-/models path and strips secrets across domains on valid /models redirect
    const redirectBlocked = await handleWorkerApiRequest(
      makeModelsPost({ url: "https://gw-a.example.com/v1/models" }),
      {},
      {
        upstreamFetch: async () =>
          new Response("", {
            status: 302,
            headers: { Location: "https://gw-a.example.com/admin/secret" },
          }),
      }
    );
    expect(redirectBlocked.status).toBe(400);

    const hopHeaders: Headers[] = [];
    const crossValid = await handleWorkerApiRequest(
      makeModelsPost({
        url: "https://gw-a.example.com/v1/models",
        headers: { "x-api-key": "sk-ant-secret-999999", "anthropic-version": "2023-06-01" },
      }),
      {},
      {
        upstreamFetch: async (_input, init) => {
          hopHeaders.push(new Headers(init?.headers));
          if (hopHeaders.length === 1) {
            return new Response("", {
              status: 302,
              headers: { Location: "https://gw-b.other-host.org/api/v1/models" },
            });
          }
          return new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5" }] }), {
            status: 200,
          });
        },
      }
    );
    expect(crossValid.status).toBe(200);
    expect(hopHeaders[0].get("x-api-key")).toBe("sk-ant-secret-999999");
    expect(hopHeaders[1].get("x-api-key")).toBeNull();
    expect(hopHeaders[1].get("anthropic-version")).toBe("2023-06-01");

    // 5. Redacts leaked API keys in upstream errors
    const errScrub = await handleWorkerApiRequest(
      makeModelsPost({
        url: "https://api.openai.com/v1/models",
        headers: { Authorization: "Bearer sk-leakcheck-abcdef123456" },
      }),
      {},
      {
        upstreamFetch: async () =>
          new Response("Invalid key: sk-leakcheck-abcdef123456", { status: 401 }),
      }
    );
    expect(errScrub.status).toBe(200);
    const errJson = (await errScrub.json()) as { ok: boolean; status: number; body: string };
    expect(errJson.ok).toBe(false);
    expect(errJson.body).not.toContain("sk-leakcheck-abcdef123456");
  });
});

describe("Browser-Local Verification Engine & Dual Transport Modes", () => {
  afterEach(() => {
    setCustomProbeFetch(undefined);
    clearCustomBaselines();
  });

  it("loads reference library + demos and runs offline Swap demo end-to-end", async () => {
    const lib = await getLibrary();
    expect(lib.models.length).toBeGreaterThanOrEqual(200);
    expect(lib.customCount).toBe(0);

    const demos = await getDemos();
    expect(demos.scenarios.map((s) => s.id)).toEqual(["match", "swap", "downgrade", "drift"]);

    let finalPayload: AuditResultPayload | null = null;
    await runDemoStream(
      { scenarioId: "swap", stage: 1, instant: true, locale: "zh-CN" },
      {
        onResult: (res) => {
          finalPayload = res;
        },
      }
    );

    expect(finalPayload).not.toBeNull();
    expect(finalPayload!.report.verdict).toBe("mismatch");
    expect(finalPayload!.report.attributionGate?.policy).toBe("abg-core");
    expect(finalPayload!.report.attributionGate?.mode).toBe("quick");
    expect(finalPayload!.report.attributionGate?.modeCutoff).toBe(74);
    expect(finalPayload!.report.attributionGate?.passed).toBe(false);
    expect(finalPayload!.report.attributionGate?.reason).toBe("below_cutoff");
    expect(finalPayload!.report.topCandidates.length).toBe(10);
    expect(finalPayload!.report.headline).toContain(LOW_NEIGHBOR_COPY_ZH);
    expect(finalPayload!.report.summary).toContain("74");
    expect(
      getLowNeighborNotice(finalPayload!.report.topCandidates, "zh-CN", {
        verdict: finalPayload!.report.verdict,
        attributionGate: finalPayload!.report.attributionGate,
      })
    ).toBe(`Top-10 最近邻均低于 74 分：${LOW_NEIGHBOR_COPY_ZH}。`);
    expect(
      getLowNeighborNotice(finalPayload!.report.topCandidates, "en-US", {
        verdict: finalPayload!.report.verdict,
        attributionGate: {
          policy: "abg-core",
          mode: "deep",
          modeCutoff: 84,
          passed: false,
          reason: "excess_dispersion",
          refMedianN: 6,
          top1ScoreU: 88,
          gap12: 6,
          excessDispersion: 0.142,
        },
      })
    ).toBe(`Elevated within-cell dispersion (Δ=0.142 > 0.080): ${LOW_NEIGHBOR_COPY_EN}.`);
    expect(Object.keys(finalPayload!.queryPointsByCell).length).toBeGreaterThan(0);

    // Re-localize to English without re-probing
    const relocalized = await reanalyzeVerify({
      kind: "verify",
      samples: finalPayload!.samples,
      claimedModel: finalPayload!.report.claimedModelInput,
      stageUsed: finalPayload!.report.stageUsed,
      locale: "en-US",
    });
    expect(relocalized.report.locale).toBe("en-US");
    expect(relocalized.report.verdict).toBe("mismatch");
    expect(relocalized.report.headline).toContain(LOW_NEIGHBOR_COPY_EN);
    expect(relocalized.report.summary).toContain("below 74");

    // Offline Downgrade demo uses neutral same-family substitution copy (not "降级"/"downgraded") and passes ABG-Core quick gate
    let downgradePayload: AuditResultPayload | null = null;
    await runDemoStream(
      { scenarioId: "downgrade", stage: 1, instant: true, locale: "en-US" },
      {
        onResult: (res) => {
          downgradePayload = res;
        },
      }
    );
    expect(downgradePayload!.report.sameFamilyDowngrade).toBe(true);
    expect(downgradePayload!.report.attributionConfirmed).toBe(true);
    expect(downgradePayload!.report.attributionGate?.mode).toBe("quick");
    expect(downgradePayload!.report.attributionGate?.passed).toBe(true);
    expect(downgradePayload!.report.attributionGate?.reason).toBe("mode_cutoff");
    expect(downgradePayload!.report.headline).toContain("Likely substituted with same-family");
    expect(downgradePayload!.report.headline).not.toContain("downgraded");

    // Injected system prompt & bimodal upstream telemetry detection in web engine
    const mixedReport = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "openai/gpt-6-luna",
      stageUsed: "stage1",
      locale: "zh-CN",
      samples: finalPayload!.samples.slice(0, 10).map((s, idx) => ({
        ...s,
        protocol: "openai-responses",
        reported_model: "gpt-6-luna",
        response_id:
          idx < 8
            ? `resp_05630edce42f2e22016b0efa5df51887d1ab210d7d2bb93e3${idx}`
            : `resp_bc95b4c752bf49e6288bb30d95ebc53826085e5263dbcb1${idx}`,
        usage: {
          input_tokens: idx < 8 ? 4530 : 79,
          output_tokens: 8,
          reasoning_tokens: 0,
          cached_tokens: idx < 8 ? 4308 : 0,
        },
      })),
    });
    expect(mixedReport.report.anomalies.some((a) => a.code === "injected_system_prompt")).toBe(true);
    expect(mixedReport.report.anomalies.some((a) => a.code === "mixed_upstream_telemetry")).toBe(true);
  });

  it("runs live audit via Edge Relay (/api/probe) and A/B compare via Browser Direct", async () => {
    const gpt4oDetail = await getLibraryDetail("openai/gpt-4o");
    const sampleHexes = gpt4oDetail.signatureSwatches;
    let callIdx = 0;

    // Route `/api/probe` calls into `handleWorkerApiRequest`, and mock upstream OpenAI response
    setCustomProbeFetch(async (input, init) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === "/api/probe" || urlStr.endsWith("/api/probe")) {
        const relayReq = new Request(`${ORIGIN}/api/probe`, {
          method: init?.method ?? "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            "Sec-Fetch-Site": "same-origin",
          },
          body: init?.body as BodyInit,
        });
        return handleWorkerApiRequest(
          relayReq,
          {},
          {
            upstreamFetch: async (_upUrl, upInit) => {
              const parsedBody = JSON.parse(String(upInit?.body ?? "{}")) as {
                messages?: { content?: string }[];
              };
              const promptText =
                (parsedBody.messages ?? []).map((m) => m.content ?? "").join("\n");
              const wantsRgb = /rgb\(/i.test(promptText) || /R,\s*G,\s*B/i.test(promptText);
              const hx = sampleHexes[callIdx++ % sampleHexes.length] || "#3B82F6";
              const r = parseInt(hx.slice(1, 3), 16);
              const g = parseInt(hx.slice(3, 5), 16);
              const b = parseInt(hx.slice(5, 7), 16);
              const reply = wantsRgb ? `rgb(${r}, ${g}, ${b})` : hx;
              return new Response(
                JSON.stringify({
                  id: `chatcmpl-${callIdx}`,
                  model: "gpt-4o",
                  choices: [{ message: { content: reply }, finish_reason: "stop" }],
                  usage: { prompt_tokens: 42, completion_tokens: 5 },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } }
              );
            },
          }
        );
      }

      // Browser Direct path
      const hx = sampleHexes[callIdx++ % sampleHexes.length] || "#3B82F6";
      return new Response(
        JSON.stringify({
          id: `direct-${callIdx}`,
          model: "gpt-4o",
          choices: [{ message: { content: hx }, finish_reason: "stop" }],
          usage: { prompt_tokens: 40, completion_tokens: 4 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    // 1. Live Audit via Edge Relay
    let auditRes: AuditResultPayload | null = null;
    let auditErr: string | null = null;
    await runAuditStream(
      {
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test-relay-key-123456",
        model: "gpt-4o",
        preset: "quick",
        locale: "en-US",
        concurrency: 6,
        transport: "relay",
      },
      {
        onResult: (r) => {
          auditRes = r;
        },
        onError: (m) => {
          auditErr = m;
        },
      }
    );
    expect(auditErr).toBeNull();
    expect(auditRes).not.toBeNull();
    expect(auditRes!.samples.length).toBe(30);

    // 2. Local URL blocked in Edge Relay mode, allowed in Browser Direct mode
    expect(classifyUrlAddressSpace(new URL("http://127.0.0.1:11434/v1"))).toBe("loopback");
    expect(classifyUrlAddressSpace(new URL("http://192.168.1.9:8000/v1"))).toBe("local");
    expect(classifyUrlAddressSpace(new URL("https://openrouter.ai/api/v1"))).toBe("public");

    await expect(
      runAuditStream(
        {
          baseUrl: "http://127.0.0.1:11434/v1",
          model: "qwen3-8b",
          preset: "quick",
          locale: "zh-CN",
          transport: "relay",
        },
        {}
      )
    ).rejects.toThrow(/127\.0\.0\.1|loopback/i);

    let cmpRes: CompareResultPayload | null = null;
    await runCompareStream(
      {
        endpointA: { baseUrl: "http://127.0.0.1:11434/v1", model: "local-a" },
        endpointB: { baseUrl: "http://127.0.0.1:11434/v1", model: "local-b" },
        preset: "quick",
        locale: "en-US",
        concurrency: 6,
        transport: "direct",
      },
      {
        onResult: (r) => {
          cmpRes = r;
        },
      }
    );
    expect(cmpRes).not.toBeNull();
    expect(cmpRes!.samplesA.length).toBe(30);
    expect(cmpRes!.samplesB.length).toBe(30);
  });

  it("enrolls, merges standard + stealth cells, and deletes browser-local custom baselines", async () => {
    setCustomProbeFetch(async () => {
      return new Response(
        JSON.stringify({
          id: "enroll-1",
          model: "my-custom-v1",
          choices: [
            {
              message: {
                content: '{"primary":"#1D4ED8","accent":"#F59E0B"}',
              },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    // Save standard samples via saveBaseline, then enroll stealth samples under the same ID
    const demos = await getDemos();
    expect(demos.scenarios.length).toBe(4);
    const gpt4o = await getLibraryDetail("openai/gpt-4o");
    await saveBaseline({
      model: {
        ...gpt4o,
        id: "custom/my-team-model",
        displayName: "My Team Model",
        implicitCells: undefined,
      },
    });

    let enrolledId = "";
    await runEnrollStream(
      {
        baseUrl: "https://openrouter.ai/api/v1",
        model: "my-team-model",
        id: "custom/my-team-model",
        preset: "stealth",
        locale: "zh-CN",
        transport: "direct",
      },
      {
        onResult: (r) => {
          enrolledId = r.savedModel.id;
        },
      }
    );
    expect(enrolledId).toBe("custom/my-team-model");

    const mergedDetail = await getLibraryDetail("custom/my-team-model");
    expect(Object.keys(mergedDetail.cells).length).toBeGreaterThan(0);
    expect(Object.keys(mergedDetail.implicitCells ?? {}).length).toBeGreaterThan(0);

    const libAfter = await getLibrary();
    expect(libAfter.customCount).toBe(1);

    await deleteBaseline("custom/my-team-model");
    const libCleared = await getLibrary();
    expect(libCleared.customCount).toBe(0);
  });

  it("validates smart reported_model matching, input_token_variance, CoT-safe side_jsd, near-neighbor clues, and joint 36-cell verification", async () => {
    const lib = await loadReferenceLibrary();

    // 1. Smart reported_model consistency check (no false positives on dot/hyphen or date suffixes)
    expect(
      isReportedModelConsistent("anthropic/claude-fable-5.2", "claude-fable-5-2", {
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("anthropic/claude-sonnet-4.5", "claude-sonnet-4-5-20250929", {
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("openai/gpt-4o", "gpt-4o-2024-11-20", {
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("anthropic/claude-fable-5.2", "claude-fable-5-1", {
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("openai/gpt-4o", "gpt-4o-mini", {
        libraryModels: lib.models,
      })
    ).toBe(false);

    // Helper to synthesize clean ProbeSamples from a reference model's cells
    const toHex = (rgb: [number, number, number]) =>
      "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");

    const makeSamplesFromCells = (
      cells: Record<string, { rgb: [number, number, number][] }>,
      opts: {
        reportedModel?: string;
        inputTokensFn?: (cellKey: string, repIdx: number) => number;
        mutateRgb?: (cellKey: string, repIdx: number, rgb: [number, number, number]) => [number, number, number];
        repeatCount?: number;
      } = {}
    ): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const ck of Object.keys(cells).sort()) {
        const [taskId, lang] = ck.split("|");
        if (lang !== "en" && lang !== "zh") continue;
        const pts = cells[ck].rgb;
        const totalReps = opts.repeatCount ?? pts.length;
        for (let r = 0; r < totalReps; r++) {
          const baseRgb = pts[r % pts.length];
          const rgb = opts.mutateRgb ? opts.mutateRgb(ck, r, baseRgb) : baseRgb;
          const hex = toHex(rgb);
          const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
          const rawText = format === "rgb_triplet" ? `${rgb[0]},${rgb[1]},${rgb[2]}` : hex;
          out.push({
            trial_key: `test|${ck}|T1.0|r${r + 1}`,
            task_id: taskId,
            condition: ck.startsWith("imp_") ? "implicit_ui" : "semantic_anchor",
            format,
            lang,
            temperature: 1.0,
            rep: r + 1,
            reported_model: opts.reportedModel ?? "claude-fable-5-2",
            raw_text: rawText,
            explicit_reasoning: "",
            usage: {
              input_tokens: opts.inputTokensFn ? opts.inputTokensFn(ck, r) : lang === "zh" ? 101 : 90,
              output_tokens: 8,
              reasoning_tokens: null,
              cached_tokens: 0,
            },
            parsed: parseColorResponse(rawText, format, ""),
          });
        }
      }
      return out;
    };

    const fable52 = lib.models.find((m) => m.id === "anthropic/claude-fable-5.2")!;
    const fable51 = lib.models.find((m) => m.id === "anthropic/claude-fable-5.1")!;

    // 2. Consistent header emits no reported_model_mismatch & constant input_tokens emits no input_token_variance
    const cleanStd = makeSamplesFromCells(fable52.cells, {
      reportedModel: "claude-fable-5-2",
      repeatCount: 3,
    });
    const cleanRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: cleanStd,
      locale: "zh-CN",
    });
    expect(cleanRes.report.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(false);
    expect(cleanRes.report.anomalies.some((a) => a.code === "input_token_variance")).toBe(false);

    // Mismatched header + fluctuating input_tokens across reps of the same cell trigger both anomalies
    const driftedStd = makeSamplesFromCells(fable51.cells, {
      reportedModel: "claude-fable-5-1",
      repeatCount: 4,
      inputTokensFn: (ck, r) => {
        if (ck === "hex_favorite|en") return r === 3 ? 90 : 83;
        if (ck === "rgb_random|en") return r >= 2 ? 107 : 90;
        return 95;
      },
    });
    const driftedRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: driftedStd,
      locale: "zh-CN",
    });
    expect(driftedRes.report.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(true);
    expect(driftedRes.report.anomalies.some((a) => a.code === "input_token_variance")).toBe(true);

    // 3. CoT-safe side_jsd (non-reasoning query against 100%-thinking claude-fable-5.2 Stealth baseline gets 0 syntax/CoT penalty when syntax aligns, and small-n hint when mismatched)
    const matchingCasingStealth = makeSamplesFromCells(fable52.implicitCells ?? {}, {
      reportedModel: "claude-fable-5-2",
      repeatCount: 4,
    }).map((s) => {
      const ck = `${s.task_id}|${s.lang}`;
      const refSyn = fable52.implicitCells?.[ck]?.syntaxCounts ?? {};
      const preferLower = (refSyn["case:lower|hash:True"] ?? 0) > (refSyn["case:upper|hash:True"] ?? 0);
      const text = preferLower ? s.raw_text.toLowerCase() : s.raw_text;
      return { ...s, raw_text: text, parsed: parseColorResponse(text, s.format, "") };
    });
    const cleanStealthRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: matchingCasingStealth,
      locale: "zh-CN",
    });
    expect(cleanStealthRes.report.claimedModelResolved?.metrics.side_jsd ?? 1).toBeLessThan(0.2);

    const nonReasonStealth = makeSamplesFromCells(fable51.implicitCells ?? {}, {
      reportedModel: "claude-fable-5-2",
      repeatCount: 4,
      // Perturb a few cells so verdict != "match"
      mutateRgb: (ck, _r, rgb) =>
        ck.startsWith("imp_calm_card") || ck.startsWith("imp_ocean_surface")
          ? [12, 48, 88]
          : rgb,
    });
    const stealthRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: nonReasonStealth,
      locale: "zh-CN",
    });
    expect(stealthRes.report.claimedModelResolved?.metrics.side_jsd ?? 1).toBeLessThan(0.35);
    expect(stealthRes.report.verdict).not.toBe("match");
    expect(stealthRes.report.summary).toContain("伪装参考样本较少");

    // 4. Joint 36-cell evaluation (confirms >30 shared cells) + strong near-neighbor clue (below hard gate yet big gap12)
    const fable51JointClean = makeSamplesFromCells(
      { ...fable51.cells, ...(fable51.implicitCells ?? {}) },
      { reportedModel: "claude-fable-5-2", repeatCount: 3 }
    );
    const jointCleanRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: fable51JointClean,
      locale: "zh-CN",
    });
    expect(jointCleanRes.report.topCandidate?.sharedCells ?? 0).toBeGreaterThan(30);
    expect(jointCleanRes.report.topCandidate?.modelId).toBe("anthropic/claude-fable-5.1");
    expect(jointCleanRes.report.verdict).toBe("mismatch");

    const perturbedFable51Joint = makeSamplesFromCells(
      { ...fable51.cells, ...(fable51.implicitCells ?? {}) },
      {
        reportedModel: "claude-fable-5-2",
        repeatCount: 3,
        // Shift 8 cells enough to pull score below the 84 deep gate into 68..82 while keeping gap12 >= 12
        mutateRgb: (ck, _r, rgb) => {
          if (
            ck === "hex_ocean|en" ||
            ck === "hex_ocean|zh" ||
            ck === "rgb_favorite|en" ||
            ck === "rgb_favorite|zh" ||
            ck === "hex_calm|zh" ||
            ck === "imp_ocean_surface|zh" ||
            ck === "imp_calm_card|en" ||
            ck === "imp_forest_badge|zh"
          ) {
            return [Math.min(255, rgb[0] + 28), Math.max(0, rgb[1] - 24), Math.max(0, rgb[2] - 26)];
          }
          return rgb;
        },
      }
    );
    const jointRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "anthropic/claude-fable-5.2",
      samples: perturbedFable51Joint,
      locale: "zh-CN",
    });
    expect(jointRes.report.topCandidate?.sharedCells ?? 0).toBeGreaterThan(30);
    expect(jointRes.report.topCandidate?.modelId).toBe("anthropic/claude-fable-5.1");
    expect(jointRes.report.verdict).toBe("mismatch");
    expect(jointRes.report.attributionConfirmed).toBe(false);
    expect(jointRes.report.headline).toContain("核心色板接近 anthropic/claude-fable-5.1");
  });

  it("supports dual-profile CoT-low baselines, 3 new Dec 2026 models, and automatic CoT routing", async () => {
    const lib = await loadReferenceLibrary();
    expect(lib.modelCount).toBeGreaterThanOrEqual(203);
    expect(lib.models.some((m) => m.id === "qwen/qwen4-35b-a3b")).toBe(true);
    expect(lib.models.some((m) => m.id === "minimax/minimax-m4")).toBe(true);
    expect(lib.models.some((m) => m.id === "z-ai/glm-5.4")).toBe(true);

    const cotEnabledModels = lib.models.filter(
      (m) => m.cotCells && Object.keys(m.cotCells).length >= 20
    );
    expect(cotEnabledModels.length).toBeGreaterThanOrEqual(120);

    // Library summary must strip raw cotCells/cotImplicitCells while exposing metadata
    const summaryRes = await getLibrary();
    const v32Summary = summaryRes.models.find((m) => m.id === "deepseek/deepseek-v3.2");
    expect(v32Summary).toBeDefined();
    expect(v32Summary?.hasCotProfile).toBe(true);
    expect(v32Summary?.cotCellCount).toBeGreaterThanOrEqual(40);
    expect("cotCells" in (v32Summary ?? {})).toBe(false);
    expect("cotImplicitCells" in (v32Summary ?? {})).toBe(false);

    const v32 = lib.models.find((m) => m.id === "deepseek/deepseek-v3.2")!;
    expect(v32.cotCells).toBeDefined();

    const makeSamples = (
      cells: Record<string, { rgb: [number, number, number][] }>,
      withCot: boolean
    ): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const [ck, cell] of Object.entries(cells)) {
        const [taskId, lang] = ck.split("|");
        if (lang !== "en" && lang !== "zh") continue;
        const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
        for (let r = 0; r < Math.min(3, cell.rgb.length); r++) {
          const [rr, gg, bb] = cell.rgb[r];
          const rawText =
            format === "rgb_triplet"
              ? `${rr},${gg},${bb}`
              : `#${[rr, gg, bb].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
          const reasoning = withCot ? "First, let us choose a fitting color." : "";
          out.push({
            trial_key: `cot-test|${withCot ? "on" : "off"}|${ck}|r${r + 1}`,
            task_id: taskId,
            format,
            lang,
            temperature: 1.0,
            rep: r + 1,
            raw_text: rawText,
            explicit_reasoning: reasoning,
            usage: {
              input_tokens: 75,
              output_tokens: withCot ? 180 : 7,
              reasoning_tokens: withCot ? 170 : 0,
              cached_tokens: 0,
            },
            parsed: parseColorResponse(rawText, format, reasoning),
          });
        }
      }
      return out;
    };

    // 1. CoT-OFF query routes to standard baseline
    const offRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "deepseek/deepseek-v3.2",
      samples: makeSamples(v32.cells, false),
      locale: "zh-CN",
    });
    expect(offRes.report.reasoningProfileUsed).toBe("standard");
    expect(offRes.report.claimedModelResolved?.reasoningProfile).toBe("standard");
    expect(offRes.report.verdict).toBe("match");

    // 2. CoT-ON query routes automatically to cot_low baseline
    const onRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "deepseek/deepseek-v3.2",
      samples: makeSamples(v32.cotCells!, true),
      locale: "zh-CN",
    });
    expect(onRes.report.reasoningProfileUsed).toBe("cot_low");
    expect(onRes.report.claimedModelResolved?.reasoningProfile).toBe("cot_low");
    expect(onRes.report.verdict).toBe("match");
    expect(onRes.report.topCandidate?.modelId).toBe("deepseek/deepseek-v3.2");
  });

  it("flags both DeepSeek V4.1 Flash post-training variants on binding without false positives", async () => {
    const lib = await loadReferenceLibrary();
    expect(isDeepSeekV41FlashVariant("deepseek-v4.1-flash")).toBe(true);
    expect(isDeepSeekV41FlashVariant("deepseek/deepseek-v4.1-flash")).toBe(true);
    expect(isDeepSeekV41FlashVariant("deepseek-v4.1-flash-1017")).toBe(true);
    expect(isDeepSeekV41FlashVariant("deepseek/deepseek-v4.1-flash-1017")).toBe(true);
    expect(isDeepSeekV41FlashVariant("deepseek/deepseek-v4-flash")).toBe(false);
    expect(isDeepSeekV41FlashVariant("deepseek/deepseek-v3.2")).toBe(false);
    expect(isDeepSeekV41FlashVariant(null)).toBe(false);

    const autoAlias = autoBindClaimedModel(lib.models, "cf-deepseek-v4.1-flash-cot");
    expect(autoAlias.claimedModelId).toBe("deepseek/deepseek-v4.1-flash-1017");
    expect(isDeepSeekV41FlashVariant(autoAlias.claimedModelId)).toBe(true);
  });

  it("forwards safe custom headers through Edge Relay, blocks forbidden headers, and strips custom headers on cross-domain redirects", async () => {
    // 1. Parser & row sanitization helpers
    const pastedLines = parsePastedHeaders("X-Tenant-Id: acme-1\nUser-Agent: CustomClient/2.0\nCookie: bad=1");
    expect(pastedLines).toEqual([
      { name: "X-Tenant-Id", value: "acme-1" },
      { name: "User-Agent", value: "CustomClient/2.0" },
      { name: "Cookie", value: "bad=1" },
    ]);
    const pastedJson = parsePastedHeaders('{"CF-AIG-Authorization":"Bearer aig-secret-123456","X-Env":"prod"}');
    expect(pastedJson).toEqual([
      { name: "CF-AIG-Authorization", value: "Bearer aig-secret-123456" },
      { name: "X-Env", value: "prod" },
    ]);
    const sanitized = rowsToExtraHeaders([
      { id: "1", name: "X-Tenant-Id", value: "acme-1" },
      { id: "2", name: "Cookie", value: "stolen=1" },
      { id: "3", name: "CF-Connecting-IP", value: "1.2.3.4" },
      { id: "4", name: "CF-AIG-Authorization", value: "Bearer aig-secret-123456" },
      { id: "5", name: "Bad Header", value: "nope" },
    ]);
    expect(sanitized).toEqual({
      "X-Tenant-Id": "acme-1",
      "CF-AIG-Authorization": "Bearer aig-secret-123456",
    });
    expect(extraHeadersToRows(sanitized)).toHaveLength(2);

    // 2. Worker Edge Relay forwards safe custom headers + overrides User-Agent while dropping forbidden ones
    const seen: Headers[] = [];
    const relayRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://gateway-a.example.com/v1/chat/completions",
        headers: {
          Authorization: "Bearer sk-main-12345678",
          "User-Agent": "MyCustomAgent/9.0",
          "X-Tenant-Id": "tenant-alpha",
          "X-Custom-Token": "tok-super-secret-999",
          "CF-AIG-Authorization": "Bearer aig-gateway-key-999",
          Cookie: "sid=should-not-pass",
          Host: "evil.internal",
          "X-Forwarded-For": "127.0.0.1",
          "Sec-Fetch-Site": "cross-site",
          "CF-Connecting-IP": "1.1.1.1",
        },
        body: '{"model":"gpt-4o"}',
      }),
      {},
      {
        upstreamFetch: async (_input, init) => {
          seen.push(new Headers(init?.headers));
          if (seen.length === 1) {
            return new Response("", {
              status: 307,
              headers: { Location: "https://gateway-b.other-domain.org/v1/chat/completions" },
            });
          }
          return new Response('{"ok":true}', {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      }
    );

    expect(relayRes.status).toBe(200);
    expect(seen).toHaveLength(2);
    // Hop 1: safe custom headers forwarded, forbidden headers dropped
    expect(seen[0].get("user-agent")).toBe("MyCustomAgent/9.0");
    expect(seen[0].get("x-tenant-id")).toBe("tenant-alpha");
    expect(seen[0].get("x-custom-token")).toBe("tok-super-secret-999");
    expect(seen[0].get("cf-aig-authorization")).toBe("Bearer aig-gateway-key-999");
    expect(seen[0].get("cookie")).toBeNull();
    expect(seen[0].get("host")).toBeNull();
    expect(seen[0].get("x-forwarded-for")).toBeNull();
    expect(seen[0].get("sec-fetch-site")).toBeNull();
    expect(seen[0].get("cf-connecting-ip")).toBeNull();

    // Hop 2 (cross-domain redirect): custom auth & custom headers stripped
    expect(seen[1].get("authorization")).toBeNull();
    expect(seen[1].get("x-custom-token")).toBeNull();
    expect(seen[1].get("cf-aig-authorization")).toBeNull();
    expect(seen[1].get("x-tenant-id")).toBeNull();
    expect(seen[1].get("user-agent")).toBe("MyCustomAgent/9.0");

    // 3. Worker rejects invalid header name or CRLF injection with 400
    const badNameRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://gateway-a.example.com/v1/chat/completions",
        headers: { "Bad Header Name": "123" },
        body: '{"model":"gpt-4o"}',
      }),
      {}
    );
    expect(badNameRes.status).toBe(400);

    const crlfRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "https://gateway-a.example.com/v1/chat/completions",
        headers: { "X-Custom": "val\r\nX-Injected: 1" },
        body: '{"model":"gpt-4o"}',
      }),
      {}
    );
    expect(crlfRes.status).toBe(400);
  });
});
