import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyUrlAddressSpace, redactSecrets } from "../src/core/collector.js";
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
});
