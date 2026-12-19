import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyUrlAddressSpace, redactSecrets } from "../src/core/collector.js";
import { compareEndpoints, verifyEndpoint } from "../src/core/verdict.js";
import {
  extraHeadersToRows,
  parsePastedHeaders,
  rowsToExtraHeaders,
} from "../src/core/customHeaders.js";
import { loadReferenceLibrary, samplesToReferenceModel } from "../src/core/library.js";
import {
  autoBindClaimedModel,
  isDeepSeekV41FlashVariant,
  isDeepSeekV4FamilyModel,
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
  summarizeAuditRounds,
  runBlindConfirmationAudit,
} from "../src/web/api.js";
import type { AuditResultPayload, CompareResultPayload } from "../src/web/types.js";
import { discoverEndpointModels } from "../src/web/easy/modelDiscovery.js";
import workerDefault from "../worker/index.js";
import {
  assertPublicOutboundUrl,
  handleWorkerApiRequest,
  isTrustedSameOrigin,
  resetFallbackRateLimiterForTests,
} from "../worker/probeHandler.js";
import {
  executeSocketHttpRequest,
  needsSocketHttpTransport,
  type TcpSocketConnectFn,
} from "../worker/socketHttp.js";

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
        body: '{"model":"gpt-4o"}',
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
        body: '{"model":"gpt-4o"}',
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
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: '{"model":"gpt-4o"}' }),
      {},
      { rateLimitPerMin: 2, upstreamFetch: mockOk }
    );
    const r2 = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: '{"model":"gpt-4o"}' }),
      {},
      { rateLimitPerMin: 2, upstreamFetch: mockOk }
    );
    const r3 = await handleWorkerApiRequest(
      makeRelayPost({ url: "https://api.openai.com/v1/chat/completions", body: '{"model":"gpt-4o"}' }),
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
    expect(downgradePayload!.report.sameFamilySubstitution).toBe(true);
    expect(downgradePayload!.report.sameFamilyDowngrade).toBe(true);
    expect(downgradePayload!.report.recommendStage2).toBe(true);
    expect(downgradePayload!.report.attributionConfirmed).toBe(true);
    expect(downgradePayload!.report.attributionGate?.mode).toBe("quick");
    expect(downgradePayload!.report.attributionGate?.passed).toBe(true);
    expect(downgradePayload!.report.attributionGate?.reason).toBe("mode_cutoff");
    expect(downgradePayload!.report.headline).toContain("Likely substituted with same-family");
    expect(downgradePayload!.report.headline).toContain(downgradePayload!.report.claimedModelResolved!.modelId);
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
        if (ck === "hex_favorite|en") return r === 3 ? 115 : 83;
        if (ck === "rgb_random|en") return r >= 2 ? 130 : 90;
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
    // Sparse stealth hint still fires for models whose implicitCells median N <= 3 (e.g. google/gemini-4-neon)
    const sparseStealthRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "google/gemini-4-neon",
      samples: nonReasonStealth,
      locale: "zh-CN",
    });
    expect(sparseStealthRes.report.verdict).not.toBe("match");
    expect(sparseStealthRes.report.summary).toContain("伪装参考样本较少");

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
    expect(lib.modelCount).toBe(224);
    expect(lib.models).toHaveLength(lib.modelCount);
    expect(lib.models.some((m) => m.id === "qwen/qwen4-35b-a3b")).toBe(true);
    expect(lib.models.some((m) => m.id === "minimax/minimax-m4")).toBe(true);
    expect(lib.models.some((m) => m.id === "z-ai/glm-5.4")).toBe(true);

    // Direct-API Gemini Helium (dual-profile minimal + low reasoning)
    const heliumApi = lib.models.find((m) => m.id === "google/gemini-helium");
    expect(heliumApi).toMatchObject({
      displayName: "Gemini Helium",
      vendor: "google",
      family: "google-gemma-gemini",
      sublineage: "gemini-helium",
      cellCount: 40,
    });
    expect(Object.keys(heliumApi?.implicitCells ?? {})).toHaveLength(16);
    expect(Object.keys(heliumApi?.cotCells ?? {})).toHaveLength(40);
    expect(Object.keys(heliumApi?.cotImplicitCells ?? {})).toHaveLength(16);

    // Antigravity Desktop Gemini Helium (low) agent baseline
    const agHeliumLow = lib.models.find(
      (m) => m.id === "google/gemini-helium@agent:antigravity-desktop:google-ai-ultra-5x:low"
    );
    expect(agHeliumLow).toMatchObject({
      displayName: "Gemini Helium [Antigravity Desktop v2.41.3 / Google AI Ultra 5x]",
      vendor: "google",
      family: "google-gemma-gemini",
      sublineage: "gemini-helium",
      cellCount: 40,
      agentEnrollment: {
        sourceType: "subagent_enrollment",
        baseModelId: "google/gemini-helium",
        agentName: "Antigravity Desktop",
        subscriptionTier: "Google AI Ultra 5x",
        agentVersion: "2.41.3",
        reasoningEffort: "low",
      },
    });
    expect(agHeliumLow?.isCustom).toBeUndefined();
    expect(Object.keys(agHeliumLow?.implicitCells ?? {})).toHaveLength(16);

    // ChatGPT Dot GPT-6.2/6.3 Astra agent baselines are normalized and enrolled
    const dot62Astra = lib.models.find(
      (m) => m.id === "openai/gpt-6.2-astra@agent:chatgpt-dot:chatgpt-plus:high"
    );
    const dot63Astra = lib.models.find(
      (m) => m.id === "openai/gpt-6.3-astra@agent:chatgpt-dot:chatgpt-plus:high"
    );
    expect(dot62Astra).toMatchObject({
      displayName: "GPT-6.2-astra [ChatGPT Dot / ChatGPT Plus]",
      vendor: "openai",
      family: "openai-gpt",
      sublineage: "gpt-6.2",
      releasedAt: "2026-11-17T18:00:23.000Z",
      cellCount: 40,
    });
    expect(dot62Astra?.isCustom).toBeUndefined();
    expect(dot63Astra).toMatchObject({
      displayName: "GPT-6.3-astra [ChatGPT Dot / ChatGPT Plus]",
      vendor: "openai",
      family: "openai-gpt",
      sublineage: "gpt-6.3",
      releasedAt: "2026-12-11T13:42:30.000Z",
      cellCount: 40,
    });
    expect(dot63Astra?.isCustom).toBeUndefined();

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

    // DeepSeek V4 / V4.1 dated snapshots (e.g. -0731, -0813, -1017) are exempt from reported_model_mismatch
    // ONLY within the exact same DeepSeek series (V4 <-> V4 or V4.1 <-> V4.1) and compatible tier/date
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4-flash")).toBe(true);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4-flash-0731")).toBe(true);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4-pro-0813")).toBe(true);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4.1-flash")).toBe(true);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4.1-flash-1017")).toBe(true);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v3.2")).toBe(false);
    expect(isDeepSeekV4FamilyModel("deepseek/deepseek-v4.2-flash")).toBe(false);
    expect(isDeepSeekV4FamilyModel("anthropic/claude-fable-5.2")).toBe(false);

    // Same-series + dated suffix -> exempt (true)
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v4.1-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash", "deepseek-v4.1-flash-1017", {
        claimedRefId: "deepseek/deepseek-v4.1-flash",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash-0731", "deepseek-v4-flash", {
        claimedRefId: "deepseek/deepseek-v4-flash-0731",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-pro-0813", "deepseek-v4-pro", {
        claimedRefId: "deepseek/deepseek-v4-pro-0813",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v4.1-flash-20261017", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(true);
    // Rolling unversioned `deepseek-flash` alias is exempt for DeepSeek Flash models (not Pro / other vendors)
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash", "deepseek/deepseek-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash-0731", "deepseek-flash", {
        claimedRefId: "deepseek/deepseek-v4-flash-0731",
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek-flash", "deepseek/deepseek-v4.1-flash-1017", {
        libraryModels: lib.models,
      })
    ).toBe(true);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-pro", "deepseek-flash", {
        claimedRefId: "deepseek/deepseek-v4-pro",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("anthropic/claude-fable-5.2", "deepseek-flash", {
        claimedRefId: "anthropic/claude-fable-5.2",
        libraryModels: lib.models,
      })
    ).toBe(false);

    // Cross-vendor, cross-series, cross-tier, conflicting dates, and undated-to-undated -> NOT exempt (false)
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "gpt-4o-mini", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v4-flash", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4.1-flash-1017", "deepseek-v3.2", {
        claimedRefId: "deepseek/deepseek-v4.1-flash-1017",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash-0731", "deepseek-v4-pro", {
        claimedRefId: "deepseek/deepseek-v4-flash-0731",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash-0731", "deepseek-v4-flash-0813", {
        claimedRefId: "deepseek/deepseek-v4-flash-0731",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash", "deepseek-v4-pro", {
        claimedRefId: "deepseek/deepseek-v4-flash",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("deepseek/deepseek-v4-flash", "deepseek-v4", {
        claimedRefId: "deepseek/deepseek-v4-flash",
        libraryModels: lib.models,
      })
    ).toBe(false);
    expect(
      isReportedModelConsistent("anthropic/claude-fable-5.2", "deepseek-v4.1-flash", {
        claimedRefId: "anthropic/claude-fable-5.2",
        libraryModels: lib.models,
      })
    ).toBe(false);

    const ds1017 = lib.models.find((m) => m.id === "deepseek/deepseek-v4.1-flash-1017")!;
    const dsSamples: ProbeSample[] = [];
    for (const [ck, cell] of Object.entries(ds1017.cells)) {
      const [taskId, lang] = ck.split("|");
      if (lang !== "en") continue;
      const fmt = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
      for (let r = 0; r < Math.min(3, cell.rgb.length); r++) {
        const [cr, cg, cb] = cell.rgb[r];
        const rawText =
          fmt === "rgb_triplet"
            ? `${cr},${cg},${cb}`
            : `#${[cr, cg, cb].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
        dsSamples.push({
          trial_key: `ds|${ck}|r${r + 1}`,
          claimed_model: "deepseek/deepseek-v4.1-flash-1017",
          reported_model: "deepseek-v4.1-flash",
          task_id: taskId,
          condition: taskId.includes("random") ? "random" : taskId.includes("favorite") ? "favorite" : "semantic_anchor",
          format: fmt,
          lang,
          temperature: 1.0,
          rep: r + 1,
          raw_text: rawText,
          explicit_reasoning: "",
          usage: { input_tokens: 90, output_tokens: 8, reasoning_tokens: 0, cached_tokens: 0 },
          parsed: parseColorResponse(rawText, fmt, ""),
        });
      }
    }
    const dsRes = await reanalyzeVerify({
      kind: "verify",
      claimedModel: "deepseek/deepseek-v4.1-flash-1017",
      samples: dsSamples,
      locale: "zh-CN",
    });
    expect(dsRes.report.anomalies.some((a) => a.code === "reported_model_mismatch")).toBe(false);
    expect(
      dsRes.report.scoreBreakdown?.adjustments.some(
        (adj) => adj.code === "channel_reported_model_mismatch"
      )
    ).toBe(false);
    expect(dsRes.report.scoreBreakdown?.channelPenaltyApplied ?? 0).toBe(0);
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

  it("supports public HTTP endpoints (domains, raw IPs, custom ports) via socket HTTP/1.1 and local HTTP discovery", async () => {
    // 1. URL validation & socket-transport routing heuristics
    expect(assertPublicOutboundUrl("http://relay.example.com/v1/chat/completions").protocol).toBe("http:");
    expect(assertPublicOutboundUrl("http://45.67.89.10:3000/v1/chat/completions").port).toBe("3000");
    expect(
      assertPublicOutboundUrl("http://[2606:2800:220:1:248:1893:25c8:1946]:8080/v1/models").port
    ).toBe("8080");
    expect(() => assertPublicOutboundUrl("http://192.168.1.5:8000/v1/chat/completions")).toThrow();
    expect(() => assertPublicOutboundUrl("http://45.67.89.10:6379/v1/chat/completions")).toThrow();

    expect(needsSocketHttpTransport(new URL("http://relay.example.com/v1/chat/completions"))).toBe(false);
    expect(needsSocketHttpTransport(new URL("http://relay.example.com:80/v1/chat/completions"))).toBe(false);
    expect(needsSocketHttpTransport(new URL("https://relay.example.com:443/v1/chat/completions"))).toBe(false);
    expect(needsSocketHttpTransport(new URL("http://relay.example.com:8000/v1/chat/completions"))).toBe(true);
    expect(needsSocketHttpTransport(new URL("https://relay.example.com:8443/v1/chat/completions"))).toBe(true);
    expect(needsSocketHttpTransport(new URL("http://45.67.89.10/v1/chat/completions"))).toBe(true);
    expect(needsSocketHttpTransport(new URL("http://45.67.89.10:3000/v1/chat/completions"))).toBe(true);

    // Helper to mock a Cloudflare `cloudflare:sockets` TCP socket
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const makeMockSocketConnect = (
      responseFragments: string[],
      keepOpenAfterLastChunk = false
    ): {
      connectFn: TcpSocketConnectFn;
      calls: Array<{ hostname: string; port: number; secureTransport?: string }>;
      written: string[];
      closed: { count: number };
    } => {
      const calls: Array<{ hostname: string; port: number; secureTransport?: string }> = [];
      const written: string[] = [];
      const closed = { count: 0 };

      const connectFn: TcpSocketConnectFn = (addr, opts) => {
        calls.push({ hostname: addr.hostname, port: addr.port, secureTransport: opts?.secureTransport });
        let reqBuf = "";
        const writable = new WritableStream<Uint8Array>({
          write(chunk) {
            reqBuf += dec.decode(chunk, { stream: true });
          },
          close() {
            written.push(reqBuf);
          },
        });
        const readable = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const frag of responseFragments) {
              controller.enqueue(enc.encode(frag));
            }
            if (!keepOpenAfterLastChunk) {
              controller.close();
            }
          },
        });
        return {
          readable,
          writable,
          close: async () => {
            if (reqBuf && written.length < calls.length) written.push(reqBuf);
            closed.count += 1;
          },
        };
      };

      return { connectFn, calls, written, closed };
    };

    // 2. Raw IP + custom HTTP port routes through socketConnect, handles 100 Continue + Content-Length
    const rawIpPayload = '{"id":"cmpl-http-1","choices":[{"message":{"content":"#1D4ED8"}}]}';
    const rawIpMock = makeMockSocketConnect([
      "HTTP/1.1 100 Continue\r\n\r\n",
      `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${enc.encode(rawIpPayload).byteLength}\r\n\r\n`,
      rawIpPayload,
    ]);
    let fetchCalledForRawIp = false;
    const rawIpRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "http://45.67.89.10:3000/v1/chat/completions",
        headers: {
          Authorization: "Bearer sk-raw-ip-secret-9999",
          "X-Tenant": "t-http",
        },
        body: '{"model":"gpt-4o"}',
      }),
      {},
      {
        socketConnect: rawIpMock.connectFn,
        upstreamFetch: async () => {
          fetchCalledForRawIp = true;
          return new Response("should not be called", { status: 500 });
        },
      }
    );
    expect(rawIpRes.status).toBe(200);
    expect(fetchCalledForRawIp).toBe(false);
    expect(rawIpMock.calls).toEqual([
      { hostname: "45.67.89.10", port: 3000, secureTransport: "off" },
    ]);
    expect(rawIpMock.written[0]).toContain("POST /v1/chat/completions HTTP/1.1\r\n");
    expect(rawIpMock.written[0]).toContain("Host: 45.67.89.10:3000\r\n");
    expect(rawIpMock.written[0]).toContain("X-Tenant: t-http\r\n");
    expect(rawIpMock.closed.count).toBeGreaterThanOrEqual(1);
    const rawIpJson = (await rawIpRes.json()) as { ok: boolean; status: number; body: string };
    expect(rawIpJson.ok).toBe(true);
    expect(rawIpJson.body).toBe(rawIpPayload);

    // 3. Custom-port HTTP /api/models with chunked encoding & keep-alive socket completes cleanly without stall
    const chunkPart1 = '{"data":[{"id":"gpt-4o"},';
    const chunkPart2 = '{"id":"claude-sonnet-5"}]}';
    const chunkedMock = makeMockSocketConnect(
      [
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n",
        `${chunkPart1.length.toString(16)}\r\n${chunkPart1}\r\n`,
        `${chunkPart2.length.toString(16)}\r\n${chunkPart2}\r\n0\r\n\r\n`,
      ],
      true
    );
    const modelsReq = new Request(`${ORIGIN}/api/models`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({
        url: "http://relay.example.com:8000/v1/models",
        headers: { Authorization: "Bearer sk-models-http-1234" },
      }),
    });
    const modelsRes = await handleWorkerApiRequest(modelsReq, {}, { socketConnect: chunkedMock.connectFn });
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { ok: boolean; status: number; body: string };
    expect(modelsJson.ok).toBe(true);
    expect(modelsJson.body).toBe(`${chunkPart1}${chunkPart2}`);
    expect(chunkedMock.calls[0]).toEqual({
      hostname: "relay.example.com",
      port: 8000,
      secureTransport: "off",
    });

    // 4. Standard port 80 public HTTP uses upstreamFetch rather than socketConnect
    let stdHttpUsedFetch = false;
    const stdMock = makeMockSocketConnect([]);
    const stdRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "http://relay.example.com/v1/chat/completions",
        body: '{"model":"gpt-4o"}',
      }),
      {},
      {
        socketConnect: stdMock.connectFn,
        upstreamFetch: async (upUrl) => {
          stdHttpUsedFetch = true;
          expect(String(upUrl)).toBe("http://relay.example.com/v1/chat/completions");
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    expect(stdRes.status).toBe(200);
    expect(stdHttpUsedFetch).toBe(true);
    expect(stdMock.calls).toHaveLength(0);

    // 5. Direct executeSocketHttpRequest handles HTTPS custom port (TLS on) and 204 No Content safely
    const tls204Mock = makeMockSocketConnect(["HTTP/1.1 204 No Content\r\n\r\n"]);
    const resp204 = await executeSocketHttpRequest(tls204Mock.connectFn, {
      url: new URL("https://45.67.89.10:8443/v1/ping"),
      method: "GET",
      headers: {},
      maxResponseBytes: 4096,
    });
    expect(resp204.status).toBe(204);
    expect(tls204Mock.calls[0]?.secureTransport).toBe("on");

    // 6. Browser /models discovery sends targetAddressSpace for local HTTP on HTTPS pages,
    //    and reports clear Mixed Content guidance for public HTTP in Direct mode on HTTPS pages.
    const libSummary = (await getLibrary()).models;
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { protocol: "https:" },
    };
    try {
      const seenDirectInits: Array<Record<string, unknown>> = [];
      setCustomProbeFetch(async (_input, init) => {
        seenDirectInits.push((init ?? {}) as Record<string, unknown>);
        return new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      const localDiscovery = await discoverEndpointModels({
        baseUrl: "http://127.0.0.1:11434/v1",
        transport: "direct",
        libraryModels: libSummary,
      });
      expect(localDiscovery.entries.some((e) => e.id === "gpt-4o")).toBe(true);
      expect(seenDirectInits[0]?.targetAddressSpace).toBe("loopback");

      setCustomProbeFetch(async () => {
        throw new TypeError("Failed to fetch");
      });
      await expect(
        discoverEndpointModels({
          baseUrl: "http://public-relay.example.com:8000/v1",
          transport: "direct",
          libraryModels: libSummary,
        })
      ).rejects.toThrow(/Mixed Content|Edge Relay/i);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it("halts at insufficient_data when 28/30 calls fail, supports independent 60-call Stage-2 confirmation, and calibrates S2 cross-provider comparisons", async () => {
    // 1. Simulate 30 planned quick calls where 28 fail (HTTP 500) and only 2 return valid colors
    let callCount = 0;
    setCustomProbeFetch(async () => {
      callCount += 1;
      if (callCount <= 2) {
        return new Response(
          JSON.stringify({
            id: `chatcmpl-ok-${callCount}`,
            model: "gpt-4o",
            choices: [{ message: { content: callCount === 1 ? "#1D4ED8" : "#F59E0B" }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Upstream error", { status: 400 });
    });

    let sparseRes: AuditResultPayload | null = null;
    await runAuditStream(
      {
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "gpt-4o",
        preset: "quick",
        locale: "zh-CN",
        concurrency: 6,
        transport: "direct",
      },
      {
        onResult: (r) => {
          sparseRes = r;
        },
      }
    );
    expect(sparseRes).not.toBeNull();
    expect(sparseRes!.report.verdict).toBe("unknown");
    expect(sparseRes!.report.insufficientData).toBe(true);
    expect(sparseRes!.report.recommendStage2).toBe(false);
    expect(sparseRes!.report.queryStats.plannedCalls).toBe(30);
    expect(sparseRes!.report.queryStats.failedCalls).toBe(28);
    expect(sparseRes!.report.queryStats.completedResponses).toBe(2);
    expect(sparseRes!.report.queryStats.validResponses).toBe(2);
    expect(sparseRes!.report.queryStats.qualifiedCells).toBe(0);
    expect(sparseRes!.report.queryStats.validityRate).toBeCloseTo(2 / 30, 5);
    expect(sparseRes!.report.summary).toContain("计划 30 次中仅 2 次取得有效颜色");
    expect(sparseRes!.report.summary).toContain("无法核验");

    // 2. Independent 60-call Stage-2 confirmation vs. cheaper 30-call append
    const gpt4oDetail = await getLibraryDetail("openai/gpt-4o");
    const swatches = gpt4oDetail.signatureSwatches;
    let s2CallIdx = 0;
    setCustomProbeFetch(async (_input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: { content?: string }[];
      };
      const promptText = (parsedBody.messages ?? []).map((m) => m.content ?? "").join("\n");
      const wantsRgb = /rgb\(/i.test(promptText) || /R,\s*G,\s*B/i.test(promptText);
      const hx = swatches[s2CallIdx++ % swatches.length] || "#3B82F6";
      const r = parseInt(hx.slice(1, 3), 16);
      const g = parseInt(hx.slice(3, 5), 16);
      const b = parseInt(hx.slice(5, 7), 16);
      return new Response(
        JSON.stringify({
          id: `s2-${s2CallIdx}`,
          model: "gpt-4o",
          choices: [{ message: { content: wantsRgb ? `rgb(${r}, ${g}, ${b})` : hx }, finish_reason: "stop" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    let stage1Res: AuditResultPayload | null = null;
    await runAuditStream(
      {
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "gpt-4o",
        preset: "quick",
        locale: "en-US",
        concurrency: 6,
        transport: "direct",
      },
      { onResult: (r) => { stage1Res = r; } }
    );
    expect(stage1Res!.samples).toHaveLength(30);

    // 2a. Independent confirmation: runs 60 fresh calls (reps 4..9), scores ONLY the 60 fresh calls
    let indepRes: AuditResultPayload | null = null;
    await runAuditStream(
      {
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "gpt-4o",
        preset: "stage2_confirm",
        stage2Mode: "independent",
        previousSamples: stage1Res!.samples,
        previousRounds: stage1Res!.rounds,
        locale: "en-US",
        concurrency: 6,
        transport: "direct",
      },
      { onResult: (r) => { indepRes = r; } }
    );
    expect(indepRes).not.toBeNull();
    expect(indepRes!.samples).toHaveLength(60);
    expect(indepRes!.samples.every((s) => s.rep >= 4 && s.rep <= 9)).toBe(true);
    expect(indepRes!.stage1Samples).toHaveLength(30);
    expect(summarizeAuditRounds(indepRes!.rounds!)).toMatchObject({
      planned: 90, responses: 90, requests: 90,
    });
    expect(indepRes!.report.stageUsed).toBe("stage2");
    expect(indepRes!.report.stage2Mode).toBe("independent");
    expect(indepRes!.report.thresholdUsed.protocol).toBe("B10_stage2");
    expect(indepRes!.report.queryStats.plannedCalls).toBe(60);

    // 2b. Cheap append mode: runs 30 extra calls and merges into 60 total samples
    let appendRes: AuditResultPayload | null = null;
    await runAuditStream(
      {
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "gpt-4o",
        preset: "stage2",
        stage2Mode: "append",
        previousSamples: stage1Res!.samples,
        previousRounds: stage1Res!.rounds,
        previousPlannedCalls: 30,
        locale: "en-US",
        concurrency: 6,
        transport: "direct",
      },
      { onResult: (r) => { appendRes = r; } }
    );
    expect(appendRes).not.toBeNull();
    expect(appendRes!.samples).toHaveLength(60);
    expect(appendRes!.stage1Samples).toBeUndefined();
    expect(summarizeAuditRounds(appendRes!.rounds!)).toMatchObject({
      planned: 60, responses: 60, requests: 60,
    });

    let requests = 0;
    const progress: number[][] = [];
    setCustomProbeFetch(async () => {
      requests++;
      if (requests === 1) return new Response("temporary", { status: 503 });
      return Response.json({ ok: true, status: 200, body: JSON.stringify({
        model: "gpt-4o",
        choices: [{ message: { content: "#4872AB" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 60, completion_tokens: 10 },
      }) });
    });
    const checked = await runBlindConfirmationAudit({
      baseUrl: "https://example.invalid/v1",
      model: "gpt-4o",
      claimedModel: "openai/gpt-4o",
      mainSamples: indepRes!.samples,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(progress[0]).toEqual([0, 12]);
    expect(progress.at(-1)).toEqual([12, 12]);
    expect(checked.report.mainTrialKeys).toEqual(indepRes!.samples.map((s) => s.trial_key));
    expect(checked.report.summary).not.toContain("15 条");
    expect(checked.usage).toMatchObject({
      phase: "confirmation", requests: 13, planned: 12, valid: 12, responses: 12,
      inputTokens: 720, outputTokens: 120,
    });
    expect(summarizeAuditRounds([...indepRes!.rounds!, checked.usage])).toMatchObject({
      planned: 102, responses: 102, requests: 103,
    });
    setCustomProbeFetch(undefined);
    expect(appendRes!.report.stageUsed).toBe("stage2");
    expect(appendRes!.report.stage2Mode).toBe("append");

    // 3. S2 18-pair cross-provider regression suite (fixed from HuePrint paper Study S2)
    const fixturePath = fileURLToPath(
      new URL("./fixtures/s2-multiprovider.json", import.meta.url)
    );
    const s2Data = JSON.parse(readFileSync(fixturePath, "utf8")) as {
      targets: Record<
        string,
        {
          claimedModel: string;
          provider: string;
          rows: Array<[string, "hex" | "rgb_triplet" | "single_word", string, number, string]>;
        }
      >;
    };
    const samplesByTarget = new Map<string, ProbeSample[]>();
    for (const [tid, entry] of Object.entries(s2Data.targets)) {
      samplesByTarget.set(
        tid,
        entry.rows.map(([task_id, format, lang, rep, raw_text]) => ({
          trial_key: `${tid}|${task_id}|${lang}|T1.0|r${rep}`,
          target_id: tid,
          claimed_model: entry.claimedModel,
          provider: entry.provider,
          task_id,
          format,
          lang,
          temperature: 1.0,
          rep,
          raw_text,
          explicit_reasoning: "",
          parsed: parseColorResponse(raw_text, format, ""),
        }))
      );
    }

    const targetIds = Array.from(samplesByTarget.keys()).sort();
    let genuineSame = 0;
    let genuineDrifted = 0;
    let genuineDiff = 0;
    let impostorSame = 0;
    let impostorDiff = 0;
    let mistralDeepInfraVsMistralVerdict = "";

    for (let i = 0; i < targetIds.length; i++) {
      for (let j = i + 1; j < targetIds.length; j++) {
        const tidA = targetIds[i];
        const tidB = targetIds[j];
        const sA = samplesByTarget.get(tidA)!;
        const sB = samplesByTarget.get(tidB)!;
        const sameCheckpoint = s2Data.targets[tidA].claimedModel === s2Data.targets[tidB].claimedModel;
        const rep = await compareEndpoints({
          samplesA: sA,
          samplesB: sB,
          compareMode: "cross_provider",
          permutations: 0,
        });
        expect(rep.compareMode).toBe("cross_provider");
        expect(rep.lowBudgetScreening).toBeUndefined();
        expect(rep.thresholdMetric).toBe("hybrid");
        if (sameCheckpoint) {
          if (rep.verdict === "same_model") genuineSame++;
          else if (rep.verdict === "drifted") genuineDrifted++;
          else if (rep.verdict === "different_model") genuineDiff++;
          if (
            tidA === "mp-mistral-s32@deepinfra" &&
            tidB === "mp-mistral-s32@mistral"
          ) {
            mistralDeepInfraVsMistralVerdict = rep.verdict;
          }
        } else {
          if (rep.verdict === "same_model") impostorSame++;
          else if (rep.verdict === "different_model") impostorDiff++;
        }
      }
    }

    // All 18 genuine cross-provider pairs: 0 false "different_model" accusations (down from 3), >= 12 clean matches
    expect(genuineSame + genuineDrifted + genuineDiff).toBe(18);
    expect(genuineDiff).toBe(0);
    expect(genuineSame).toBeGreaterThanOrEqual(12);
    expect(mistralDeepInfraVsMistralVerdict).not.toBe("different_model");
    // All 135 cross-provider impostor pairs: 0 false "same_model" accepts (0% FAR) and high separation
    expect(impostorSame).toBe(0);
    expect(impostorDiff).toBeGreaterThanOrEqual(115);

    // Both Quick and Standard are cross-provider screens, even for 20 shared cells.
    let quickLowBudgetCount = 0;
    let standardImpostorSame = 0;
    for (let i = 0; i < targetIds.length; i++) {
      for (let j = i + 1; j < targetIds.length; j++) {
        const tidA = targetIds[i];
        const tidB = targetIds[j];
        const sameCheckpoint = s2Data.targets[tidA].claimedModel === s2Data.targets[tidB].claimedModel;
        const sAQuick = samplesByTarget.get(tidA)!.filter((s) => s.lang === "en" && s.rep <= 3);
        const sBQuick = samplesByTarget.get(tidB)!.filter((s) => s.lang === "en" && s.rep <= 3);
        const qRep = await compareEndpoints({
          samplesA: sAQuick,
          samplesB: sBQuick,
          compareMode: "cross_provider",
          permutations: 0,
        });
        if (qRep.lowBudgetScreening) quickLowBudgetCount++;

        {
          const sAStd = samplesByTarget.get(tidA)!.filter((s) => s.rep <= 3);
          const sBStd = samplesByTarget.get(tidB)!.filter((s) => s.rep <= 3);
          const stdRep = await compareEndpoints({
            samplesA: sAStd,
            samplesB: sBStd,
            compareMode: "cross_provider",
            permutations: 0,
          });
          expect(stdRep.lowBudgetScreening).toBe(true);
          expect(stdRep.summary).toContain("Deep");
          if (!sameCheckpoint && stdRep.verdict === "same_model") standardImpostorSame++;
        }
      }
    }
    expect(quickLowBudgetCount).toBe(153);
    expect(standardImpostorSame).toBe(0);
  });

  it("aligns standard independent Stage-2 thresholds with actual depth, gates sparse references & enrollment, and matches Stage-2 copy", async () => {
    const gpt4o = await getLibraryDetail("openai/gpt-4o");
    const lib = await loadReferenceLibrary();
    const toHex = (rgb: [number, number, number]) =>
      "#" + rgb.map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");

    // Helper building disjoint samples from gpt-4o cells
    const buildSamples = (langs: string[], repStart: number, repCount: number, mutateAll = false): ProbeSample[] => {
      const out: ProbeSample[] = [];
      for (const ck of Object.keys(gpt4o.cells).sort()) {
        const [taskId, lang] = ck.split("|");
        if (!langs.includes(lang)) continue;
        const pts = gpt4o.cells[ck].rgb;
        const format = taskId.startsWith("rgb_") ? "rgb_triplet" : "hex";
        for (let i = 0; i < repCount; i++) {
          const r = repStart + i;
          const rgb: [number, number, number] = mutateAll ? [250, 10, 200] : pts[(r - 1) % pts.length];
          const rawText = format === "rgb_triplet" ? `${rgb[0]},${rgb[1]},${rgb[2]}` : toHex(rgb);
          out.push({
            trial_key: `test|${ck}|T1.0|r${r}`,
            task_id: taskId,
            condition: "semantic_anchor",
            format,
            lang,
            temperature: 1.0,
            rep: r,
            raw_text: rawText,
            explicit_reasoning: "",
            parsed: parseColorResponse(rawText, format, ""),
          });
        }
      }
      return out;
    };

    // 1. Standard independent Stage-2 (20 cells x 3 reps) uses B3v3 (not B6v6), while 20x6 uses B6v6
    const std20x3 = buildSamples(["en", "zh"], 4, 3);
    expect(std20x3).toHaveLength(60);
    const repIndepStd = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: std20x3,
      plannedCalls: 60,
      stage: "stage2",
      stage2Mode: "independent",
      locale: "zh-CN",
    });
    expect(repIndepStd.stageUsed).toBe("stage2");
    expect(repIndepStd.thresholdUsed.protocol).toBe("B3v3");

    const std20x6 = buildSamples(["en", "zh"], 1, 6);
    const repAppendStd = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: std20x6,
      plannedCalls: 120,
      stage: "stage2",
      stage2Mode: "append",
      locale: "zh-CN",
    });
    expect(repAppendStd.stageUsed).toBe("stage2");
    expect(repAppendStd.thresholdUsed.protocol).toBe("B6v6");

    // 2. Quick 30-call Stage-1 mismatch aligns detail copy with Expert Mode (+60 independent re-check, never +30)
    const quickMismatchSamples = buildSamples(["en"], 1, 3, true);
    const repQuickMismatch = await verifyEndpoint({
      claimedModel: "openai/gpt-4o",
      samples: quickMismatchSamples,
      plannedCalls: 30,
      stage: "stage1",
      locale: "zh-CN",
    });
    expect(repQuickMismatch.verdict).toBe("mismatch");
    expect(repQuickMismatch.recommendStage2).toBe(true);
    expect(repQuickMismatch.recommendedStage2).toEqual({
      preset: "stage2_confirm",
      mode: "independent",
      calls: 60,
    });
    expect(repQuickMismatch.summary).toContain("独立复核（+60 题）");
    expect(repQuickMismatch.summary).not.toContain("+30 题");

    // 3. Sparse 2-cell x 1-rep custom baseline fails enrollment AND cannot trigger mismatch when verified
    const sparseTwoSamples = buildSamples(["en"], 1, 1).slice(0, 2);
    await expect(
      saveBaseline({ samples: sparseTwoSamples, meta: { id: "custom/too-sparse" } })
    ).rejects.toThrow(/Enrollment failed/i);

    const sparseRef = samplesToReferenceModel(sparseTwoSamples, {
      id: "custom/sparse-gpt4o",
      displayName: "Sparse GPT-4o",
      isCustom: true,
    });
    const customLib = { ...lib, models: [...lib.models, sparseRef] };
    const query30 = buildSamples(["en"], 2, 3);
    const repSparseRef = await verifyEndpoint({
      claimedModel: "custom/sparse-gpt4o",
      samples: query30,
      plannedCalls: 30,
      library: customLib,
      locale: "zh-CN",
    });
    expect(repSparseRef.verdict).toBe("unknown");
    expect(repSparseRef.insufficientData).toBe(true);
    expect(repSparseRef.insufficientReference).toBe(true);
    expect(repSparseRef.headline).toContain("参考样本不足");
    expect(repSparseRef.summary).toContain("请补录基线");

    // 4. Offline swap demo Stage-1 advertises archived +30 append replay (not live +60) and Stage-2 replays with 0 network calls
    let networkCalls = 0;
    setCustomProbeFetch(async () => {
      networkCalls++;
      return new Response("Unauthorized", { status: 401 });
    });
    let demoStage1: AuditResultPayload | null = null;
    await runDemoStream(
      { scenarioId: "swap", stage: 1, instant: true, locale: "zh-CN" },
      { onResult: (r) => { demoStage1 = r; } }
    );
    expect(demoStage1).not.toBeNull();
    expect(demoStage1!.report.recommendedStage2).toEqual({
      preset: "stage2",
      mode: "append",
      calls: 30,
    });
    expect(demoStage1!.report.summary).toContain("+30 题");

    let demoStage2: AuditResultPayload | null = null;
    await runDemoStream(
      {
        scenarioId: "swap",
        stage: 2,
        instant: true,
        locale: "zh-CN",
        previousSamples: demoStage1!.samples,
      },
      { onResult: (r) => { demoStage2 = r; } }
    );
    expect(demoStage2).not.toBeNull();
    expect(demoStage2!.samples).toHaveLength(60);
    expect(demoStage2!.report.stageUsed).toBe("stage2");
    expect(demoStage2!.report.stage2Mode).toBe("append");
    expect(networkCalls).toBe(0);

    // 5. Display-only rare signature color corroboration: fires on aligned downgrade demo (#935CB8, 1/221)
    //    without touching anomalies or score, and stays absent on unattributed mismatches
    let downgradeStage2: AuditResultPayload | null = null;
    await runDemoStream(
      { scenarioId: "downgrade", stage: 2, instant: true, locale: "zh-CN" },
      { onResult: (r) => { downgradeStage2 = r; } }
    );
    expect(downgradeStage2).not.toBeNull();
    expect(downgradeStage2!.report.rareColorEvidence?.modelId).toBe("anthropic/claude-haiku-4.5");
    expect(downgradeStage2!.report.rareColorEvidence?.hits[0]).toMatchObject({
      hex: "#935CB8",
      libraryModelCount: 1,
      queryCount: 2,
      refCount: 6,
    });
    expect(repQuickMismatch.rareColorEvidence).toBeUndefined();
  });

  it("hardens Edge Relay against NAT64 SSRF, HTTP 303 POST-to-GET conversion, cross-subdomain credential leaks, and IPv6 /128 rate-limit evasion", async () => {
    const { assertPublicOutboundUrl, handleWorkerApiRequest, normalizeRateLimitKey, resetFallbackRateLimiterForTests } =
      await import("../worker/probeHandler.js");

    // 1. NAT64 RFC 6052 (64:ff9b::/96) & RFC 8215 (64:ff9b:1::/48) blocked
    expect(() => assertPublicOutboundUrl("https://[64:ff9b::169.254.169.254]/v1/chat/completions")).toThrow();
    expect(() => assertPublicOutboundUrl("https://[64:ff9b:1::10.0.0.1]/v1/chat/completions")).toThrow();

    // 2. HTTP 303 POST-to-GET redirect rejected on /api/probe
    const r303 = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({
          url: "https://relay-a.example.com/v1/chat/completions",
          headers: { Authorization: "Bearer sk-secret-token" },
          body: '{"model":"gpt-4o"}',
        }),
      }),
      {},
      {
        upstreamFetch: async () =>
          new Response(null, {
            status: 303,
            headers: { Location: "https://other.example.org/secret-get-target" },
          }),
      }
    );
    expect(r303.status).toBe(400);

    // 3. Cross-subdomain redirect (even sharing last-2-labels .example.co.uk) strips Authorization
    const hopHeaders: Array<Record<string, string>> = [];
    const rSub = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({
          url: "https://tenant-a.shared-cloud.co.uk/v1/chat/completions",
          headers: { Authorization: "Bearer sk-secret-subdomain", "X-Custom-Auth": "top-secret-123" },
          body: '{"model":"gpt-4o"}',
        }),
      }),
      {},
      {
        upstreamFetch: async (url, init) => {
          hopHeaders.push((init?.headers ?? {}) as Record<string, string>);
          if (String(url).includes("tenant-a")) {
            return new Response(null, {
              status: 307,
              headers: { Location: "https://tenant-b.shared-cloud.co.uk/v1/chat/completions" },
            });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      }
    );
    expect(rSub.status).toBe(200);
    expect(hopHeaders).toHaveLength(2);
    expect(hopHeaders[0].Authorization).toBe("Bearer sk-secret-subdomain");
    expect(hopHeaders[1].Authorization).toBeUndefined();
    expect(hopHeaders[1]["X-Custom-Auth"]).toBeUndefined();

    // 4. IPv6 /64 rate-limit bucketing groups rotating interface IDs in the same /64
    expect(normalizeRateLimitKey("2001:db8:abcd:0012::1")).toBe("2001:db8:abcd:12::/64");
    expect(normalizeRateLimitKey("2001:db8:abcd:12:ffff:eeee:dddd:cccc")).toBe("2001:db8:abcd:12::/64");
    resetFallbackRateLimiterForTests();
    const mkReq = (ip: string) =>
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          headers: {},
          body: '{"model":"gpt-4o"}',
        }),
      });
    const okFetch: typeof fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    const rl1 = await handleWorkerApiRequest(mkReq("2606:4700:10:20::1"), {}, { upstreamFetch: okFetch, rateLimitPerMin: 2 });
    const rl2 = await handleWorkerApiRequest(mkReq("2606:4700:10:20::2"), {}, { upstreamFetch: okFetch, rateLimitPerMin: 2 });
    const rl3 = await handleWorkerApiRequest(mkReq("2606:4700:10:20::3"), {}, { upstreamFetch: okFetch, rateLimitPerMin: 2 });
    expect(rl1.status).toBe(200);
    expect(rl2.status).toBe(200);
    expect(rl3.status).toBe(429);
  });

  it("enforces IPv6 global-unicast allowlist, ALLOWED_ORIGINS CORS, safe gzip-bomb abort, metrics/store invariants, and hybrid DistanceReadoutTable", async () => {
    const { gzipSync } = await import("node:zlib");
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { detectQueryAnomalies, groupSamplesByCell } = await import("../src/core/metrics.js");
    const { DistanceReadoutTable } = await import("../src/web/components/SwatchBook.js");
    const { getWebStrings } = await import("../src/web/i18n/webI18n.js");
    const { saveBrowserCustomBaseline, validateBaselineModelOrThrow } = await import(
      "../src/web/browserStore.js"
    );

    // 1. IPv6 SSRF bypass vectors blocked; global unicast allowed
    const blockedIpv6Urls = [
      "https://[::127.0.0.1]/v1/chat/completions",
      "https://[::169.254.169.254]/latest/meta-data/",
      "https://[::ffff:0:127.0.0.1]/v1/chat/completions",
      "https://[::ffff:0:169.254.169.254]/v1/chat/completions",
      "https://[100::1]/v1/chat/completions",
      "https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/v1/chat/completions", // Teredo
      "https://[2002:7f00:1::1]/v1/chat/completions", // 6to4
      "https://[fec0::1]/v1/chat/completions", // deprecated site-local
      "https://[2001:db8::1]/v1/chat/completions", // documentation
    ];
    for (const u of blockedIpv6Urls) {
      expect(() => assertPublicOutboundUrl(u), `expected SSRF block for ${u}`).toThrow();
    }
    expect(assertPublicOutboundUrl("https://[2606:4700:4700::1111]/v1/chat/completions").hostname).toBe(
      "[2606:4700:4700::1111]"
    );

    // 2. ALLOWED_ORIGINS CORS + OPTIONS preflight works while unconfigured cross-origin stays 403
    const partnerOrigin = "https://partner.example.org";
    const envWithAllowed = { ALLOWED_ORIGINS: partnerOrigin };
    const optRes = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "OPTIONS",
        headers: { Origin: partnerOrigin, "Sec-Fetch-Site": "cross-site" },
      }),
      envWithAllowed
    );
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBe(partnerOrigin);
    expect(optRes.headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");

    const postPartner = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: partnerOrigin,
          "Sec-Fetch-Site": "cross-site",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Dest": "empty",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          headers: {},
          body: '{"model":"gpt-4o"}',
        }),
      }),
      envWithAllowed,
      { upstreamFetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }) }
    );
    expect(postPartner.status).toBe(200);
    expect(postPartner.headers.get("Access-Control-Allow-Origin")).toBe(partnerOrigin);

    const postEvil = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.net",
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          headers: {},
          body: '{"model":"gpt-4o"}',
        }),
      }),
      envWithAllowed
    );
    expect(postEvil.status).toBe(403);

    // 3. socketHttp.ts: gzip decompression bomb rejects cleanly with RangeError and ZERO unhandledRejection
    const makeMockSocketConnect = (rawResponse: Uint8Array): TcpSocketConnectFn => () => ({
      readable: new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(rawResponse);
          ctrl.close();
        },
      }),
      writable: new WritableStream<Uint8Array>({ write() {} }),
      closed: Promise.resolve(),
      close: async () => {},
    });

    const bigPlain = Buffer.alloc(128 * 1024, "A");
    const gzBomb = gzipSync(bigPlain);
    const gzHeader = Buffer.from(
      `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${gzBomb.byteLength}\r\nConnection: close\r\n\r\n`,
      "utf8"
    );
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(
        executeSocketHttpRequest(makeMockSocketConnect(Buffer.concat([gzHeader, gzBomb])), {
          url: new URL("http://93.184.216.34/v1/chat/completions"),
          method: "POST",
          headers: {},
          body: "{}",
          maxResponseBytes: 4096,
        })
      ).rejects.toThrow(/exceeds 4096 bytes/i);
      await new Promise((r) => setTimeout(r, 30));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    // 4. socketHttp.ts: conflicting Content-Length rejected; chunked with trailers decoded cleanly
    const conflictRaw = Buffer.from(
      "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Length: 10\r\n\r\nhello",
      "utf8"
    );
    await expect(
      executeSocketHttpRequest(makeMockSocketConnect(conflictRaw), {
        url: new URL("http://93.184.216.34/v1/models"),
        method: "GET",
        headers: {},
        maxResponseBytes: 4096,
      })
    ).rejects.toThrow(/Conflicting Content-Length/i);

    const chunkedTrailerRaw = Buffer.from(
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5;ext=1\r\nhello\r\n6\r\n world\r\n0\r\nX-Trailer: ok\r\n\r\n",
      "utf8"
    );
    const chunkedRes = await executeSocketHttpRequest(makeMockSocketConnect(chunkedTrailerRaw), {
      url: new URL("http://93.184.216.34/v1/models"),
      method: "GET",
      headers: {},
      maxResponseBytes: 4096,
    });
    expect(await chunkedRes.text()).toBe("hello world");

    // 5. detectQueryAnomalies: 1 valid + 2 fast error samples must NOT trigger response_caching_suspect
    const partialErrSamples: ProbeSample[] = [
      {
        trial_key: "t1",
        task_id: "hex_warm",
        format: "hex",
        lang: "en",
        temperature: 1.0,
        rep: 1,
        raw_text: "#FF6B35",
        latency_ms: 900,
        parsed: parseColorResponse("#FF6B35", "hex"),
      },
      {
        trial_key: "t2",
        task_id: "hex_warm",
        format: "hex",
        lang: "en",
        temperature: 1.0,
        rep: 2,
        raw_text: "Error",
        latency_ms: 15,
        parsed: parseColorResponse("Error", "hex"),
      },
      {
        trial_key: "t3",
        task_id: "hex_warm",
        format: "hex",
        lang: "en",
        temperature: 1.0,
        rep: 3,
        raw_text: "Error",
        latency_ms: 12,
        parsed: parseColorResponse("Error", "hex"),
      },
    ];
    const anoms = detectQueryAnomalies(partialErrSamples, { locale: "en-US" });
    expect(anoms.some((a) => a.code === "response_caching_suspect")).toBe(false);

    // 6. browserStore: preserves cotCells/cotImplicitCells, deduplicates swatches, and surfaces QuotaExceededError
    const validated = validateBaselineModelOrThrow({
      id: "custom/cot-keep",
      cells: {
        "hex_random|en": {
          rgb: [
            [16, 32, 48],
            [16, 32, 48],
            [64, 80, 96],
          ],
          syntaxCounts: {},
          nTotal: 3,
          nValid: 3,
        },
      },
      cotCells: {
        "hex_random|en": {
          rgb: [[100, 120, 140]],
          syntaxCounts: {},
          nTotal: 1,
          nValid: 1,
        },
      },
      cotImplicitCells: {
        "imp_brand_primary|en": {
          rgb: [[20, 40, 60]],
          syntaxCounts: {},
          nTotal: 1,
          nValid: 1,
        },
      },
    });
    expect(validated.cotCells?.["hex_random|en"]?.rgb).toHaveLength(1);
    expect(validated.cotImplicitCells?.["imp_brand_primary|en"]?.rgb).toHaveLength(1);
    expect(validated.signatureSwatches).toEqual(["#102030", "#405060"]);

    const origWindow = (globalThis as Record<string, unknown>).window;
    try {
      (globalThis as Record<string, unknown>).window = {
        localStorage: {
          getItem: () => null,
          setItem: () => {
            throw new Error("QuotaExceededError");
          },
          removeItem: () => {},
        },
      };
      expect(() => saveBrowserCustomBaseline(validated)).toThrow(/quota exceeded/i);
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
    }

    // 7. DistanceReadoutTable: cross-provider primaryMetric="hybrid" evaluates hybrid against tauMid & driftMax
    const htmlHybrid = renderToStaticMarkup(
      React.createElement(DistanceReadoutTable, {
        metrics: {
          robust_manifold: 0.2,
          hybrid: 0.25,
          hybrid_reg: 0.24,
          soft_voxel_jsd: 0.1,
          energy_reg: 0.09,
          voxel_jsd: 0.12,
          hex_jsd: 0.2,
          energy_norm: 0.1,
          energy_raw: 8,
          w2_norm: 0.1,
          w2_raw: 7,
          w2_centroid: 5,
          w2_cov: 2,
          side_jsd: 0.05,
          u_e2: 0.08,
          u_reg_signed: 0.08,
          u_reg_clipped: 0.08,
        },
        tauMid: 0.315,
        driftMax: 0.415,
        primaryMetric: "hybrid",
        permutationPValue: 0.4,
        locale: "en-US",
        strings: getWebStrings("en-US"),
      })
    );
    expect(htmlHybrid).toContain("hybrid  tau 0.3150");
    expect(htmlHybrid).toContain("0.2500");
    expect(htmlHybrid).toContain('class="badge ok"');
  });

  it("hardens Worker CORS on errors, validates LLM probe payloads, avoids raw-IP fetch fallback, and preserves agentEnrollment in browserStore & discovery", async () => {
    const {
      clearBrowserCustomBaselines,
      loadBrowserCustomBaselines,
      saveBrowserCustomBaseline,
      validateBaselineModelOrThrow,
    } = await import("../src/web/browserStore.js");
    const { classifyDiscoveredModels } = await import("../src/web/easy/modelDiscovery.js");

    // 1. /api/health reports the current version
    const healthRes = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/health`, { headers: { "Sec-Fetch-Site": "same-origin" } })
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { version: string };
    expect(healthJson.version).toBe("1.8.1");

    // 2. /api/probe rejects non-LLM JSON bodies with 400 and preserves ALLOWED_ORIGINS CORS headers
    const partnerOrigin = "https://preview.modelprism.example";
    const envAllowed = {
      ALLOWED_ORIGINS: partnerOrigin,
      PROBE_RATE_LIMITER: { limit: async () => ({ success: false }) },
    };
    const nonLlmRes = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: partnerOrigin,
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          body: '{"action":"delete_user"}',
        }),
      }),
      { ALLOWED_ORIGINS: partnerOrigin }
    );
    expect(nonLlmRes.status).toBe(400);
    expect(nonLlmRes.headers.get("Access-Control-Allow-Origin")).toBe(partnerOrigin);

    // 3. 429 rate-limit and /api/models 400 errors both include ALLOWED_ORIGINS CORS headers
    const rl429 = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/probe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: partnerOrigin,
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/chat/completions",
          body: '{"model":"gpt-4o"}',
        }),
      }),
      envAllowed
    );
    expect(rl429.status).toBe(429);
    expect(rl429.headers.get("Access-Control-Allow-Origin")).toBe(partnerOrigin);

    const models400 = await handleWorkerApiRequest(
      new Request(`${ORIGIN}/api/models`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: partnerOrigin,
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({
          url: "https://api.openai.com/v1/models",
          body: "forbidden-body",
        }),
      }),
      { ALLOWED_ORIGINS: partnerOrigin }
    );
    expect(models400.status).toBe(400);
    expect(models400.headers.get("Access-Control-Allow-Origin")).toBe(partnerOrigin);

    // 4. Raw-IP socket failure on standard port 80 does NOT fall back to fetch() (prevents Error 1003 masking)
    let fallbackFetchCalled = false;
    const rawIpFailRes = await handleWorkerApiRequest(
      makeRelayPost({
        url: "http://45.67.89.10/v1/chat/completions",
        body: '{"model":"gpt-4o"}',
      }),
      {},
      {
        socketConnect: () => {
          throw new Error("TCP ECONNREFUSED 45.67.89.10:80");
        },
        upstreamFetch: async () => {
          fallbackFetchCalled = true;
          return new Response("Cloudflare Error 1003", { status: 403 });
        },
      }
    );
    expect(rawIpFailRes.status).toBe(502);
    expect(fallbackFetchCalled).toBe(false);
    const rawIpErrJson = (await rawIpFailRes.json()) as { error: string };
    expect(rawIpErrJson.error).toContain("ECONNREFUSED");

    // 5. browserStore preserves agentEnrollment on validate + save/load round-trip and partial update merge
    clearBrowserCustomBaselines();
    const agentBaseline = validateBaselineModelOrThrow({
      id: "openai/gpt-6.2-sol@agent:test-ide:pro",
      displayName: "GPT-6.2 Sol @ Test IDE (Pro)",
      cells: {
        "hex_random|en": {
          rgb: [[12, 34, 56], [78, 90, 123]],
          syntaxCounts: {},
          nTotal: 2,
          nValid: 2,
        },
      },
      agentEnrollment: {
        sourceType: "subagent_enrollment",
        baseModelId: "openai/gpt-6.2-sol",
        agentName: "Test IDE",
        subscriptionTier: "Pro",
        reasoningEffort: "medium",
      },
    });
    expect(agentBaseline.agentEnrollment?.baseModelId).toBe("openai/gpt-6.2-sol");
    expect(agentBaseline.agentEnrollment?.agentName).toBe("Test IDE");
    saveBrowserCustomBaseline(agentBaseline);
    const reloaded = loadBrowserCustomBaselines();
    expect(reloaded[0]?.agentEnrollment?.subscriptionTier).toBe("Pro");
    clearBrowserCustomBaselines();

    // 6. classifyDiscoveredModels passes agentEnrollment so raw-API baseline wins over @agent: entry
    const discovered = classifyDiscoveredModels(["gpt-6.2-sol"], [
      {
        id: "openai/gpt-6.2-sol@agent:chatgpt-dot:chatgpt-plus:cot_adaptive",
        displayName: "GPT-6.2 Sol @ ChatGPT Dot",
        aliases: ["gpt-6.2-sol"],
        vendor: "openai",
        family: "gpt-6",
        sublineage: "gpt-6.2",
        isSingleton: false,
        sources: ["subagent_enrollment"],
        signatureSwatches: ["#112233"],
        cellCount: 20,
        hasImplicitCanary: true,
        agentEnrollment: {
          sourceType: "subagent_enrollment",
          baseModelId: "openai/gpt-6.2-sol",
          agentName: "ChatGPT Dot",
          subscriptionTier: "ChatGPT Plus",
          enrolledAt: "2026-10-01T00:00:00.000Z",
        },
      },
      {
        id: "openai/gpt-6.2-sol",
        displayName: "GPT-6.2 Sol",
        aliases: [],
        vendor: "openai",
        family: "gpt-6",
        sublineage: "gpt-6.2",
        isSingleton: false,
        sources: ["openrouter"],
        signatureSwatches: ["#445566"],
        cellCount: 20,
        hasImplicitCanary: true,
      },
    ]);
    expect(discovered[0]?.claimedModelId).toBe("openai/gpt-6.2-sol");
  });
});
