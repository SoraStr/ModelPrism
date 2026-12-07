import { redactSecrets, redactUrlCredentials, sanitizeRemoteText } from "../src/core/collector.js";
import {
  isForbiddenCustomHeaderName,
  isSensitiveHeaderName,
  isValidCustomHeaderName,
  MAX_CUSTOM_HEADERS,
  MAX_CUSTOM_HEADER_VALUE_LEN,
  REDIRECT_SAFE_HEADERS,
  setHeaderCaseInsensitive,
} from "../src/core/customHeaders.js";
import {
  executeSocketHttpRequest,
  needsSocketHttpTransport,
  type TcpSocketConnectFn,
} from "./socketHttp.js";

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AssetsBinding {
  fetch(request: Request | string): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsBinding;
  PROBE_RATE_LIMITER?: RateLimiterBinding;
  /** Optional comma-separated list of extra trusted origins (e.g. custom preview domains). */
  ALLOWED_ORIGINS?: string;
}

export interface ProbeRelayRequestPayload {
  url: string;
  headers?: Record<string, string>;
  body: string;
}

export interface ModelsRelayRequestPayload {
  url: string;
  headers?: Record<string, string>;
}

export interface ProbeRelayResponsePayload {
  ok: boolean;
  status: number;
  body: string;
}

const MAX_PROBE_REQUEST_BYTES = 64 * 1024; // 64 KiB
const MAX_MODELS_REQUEST_BYTES = 8 * 1024; // 8 KiB
const MAX_UPSTREAM_RESPONSE_BYTES = 512 * 1024; // 512 KiB
const UPSTREAM_TIMEOUT_MS = 45_000;
const MODELS_UPSTREAM_TIMEOUT_MS = 15_000;
const MAX_REDIRECT_HOPS = 3;

const FALLBACK_WINDOW_MS = 60_000;
const FALLBACK_MAX_PROBES_PER_WINDOW = 240;
const FALLBACK_MAX_TRACKED_IPS = 2048;

const BLOCKED_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 111, 135, 139, 143, 389, 445, 465, 587, 636,
  1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432, 5672, 5984, 6379,
  7000, 7001, 8500, 9042, 9200, 9300, 11211, 27017, 27018, 27019,
]);

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "169.254.169.253",
  "100.100.100.200",
  "fd00:ec2::254",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
  "kubernetes",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
  Vary: "Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site",
};

interface RateBucket {
  count: number;
  resetAt: number;
}

export function parseIpv6Groups(rawHost: string): number[] | null {
  const clean = rawHost.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!clean || !clean.includes(":")) return null;

  let work = clean;
  // Convert embedded trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1, ::127.0.0.1) to two 16-bit hex groups
  const lastColon = work.lastIndexOf(":");
  const tail = work.slice(lastColon + 1);
  if (tail.includes(".")) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (!m) return null;
    const oct = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (!oct.every((n) => n >= 0 && n <= 255)) return null;
    const hi = ((oct[0] << 8) | oct[1]).toString(16);
    const lo = ((oct[2] << 8) | oct[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = work.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (left.some((s) => !/^[0-9a-f]{1,4}$/.test(s))) return null;
  if (right.some((s) => !/^[0-9a-f]{1,4}$/.test(s))) return null;

  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;

  const groups: number[] = [];
  for (const s of left) groups.push(parseInt(s, 16));
  if (halves.length === 2) {
    for (let i = 0; i < missing; i++) groups.push(0);
  }
  for (const s of right) groups.push(parseInt(s, 16));
  return groups.length === 8 ? groups : null;
}

export function normalizeRateLimitKey(rawIp: string): string {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!trimmed) return "local-client";
  // Map IPv4-mapped IPv6 (::ffff:a.b.c.d) to canonical IPv4
  const v4 = parseIpv4Octets(trimmed);
  if (v4) {
    return `${v4[0]}.${v4[1]}.${v4[2]}.${v4[3]}`;
  }
  if (!trimmed.includes(":")) {
    return trimmed;
  }
  // Bucket IPv6 addresses by /64 prefix so rotating interface IDs within a single /64 share one quota
  const groups = parseIpv6Groups(trimmed);
  if (!groups) return trimmed;
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

const fallbackBuckets = new Map<string, RateBucket>();

function checkFallbackRateLimit(
  ipKey: string,
  maxPerWindow = FALLBACK_MAX_PROBES_PER_WINDOW,
  now = Date.now()
): boolean {
  if (fallbackBuckets.size > FALLBACK_MAX_TRACKED_IPS) {
    for (const [k, v] of fallbackBuckets) {
      if (v.resetAt <= now) fallbackBuckets.delete(k);
      if (fallbackBuckets.size <= FALLBACK_MAX_TRACKED_IPS / 2) break;
    }
    if (fallbackBuckets.size > FALLBACK_MAX_TRACKED_IPS) {
      const oldestKey = fallbackBuckets.keys().next().value;
      if (oldestKey !== undefined) fallbackBuckets.delete(oldestKey);
    }
  }

  const existing = fallbackBuckets.get(ipKey);
  if (!existing || existing.resetAt <= now) {
    fallbackBuckets.set(ipKey, { count: 1, resetAt: now + FALLBACK_WINDOW_MS });
    return true;
  }
  if (existing.count >= maxPerWindow) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function resetFallbackRateLimiterForTests(): void {
  fallbackBuckets.clear();
}

interface OriginLike {
  isSameOrigin(other: OriginLike): boolean;
}

interface OriginConstructorLike {
  from(value: unknown): OriginLike;
}

/**
 * Spec-compliant exact tuple origin comparison using `Origin.from()` where supported,
 * with `new URL()` fallback that explicitly rejects `"null"` opaque origins.
 */
export function isTrustedSameOrigin(
  candidateOriginHeader: string,
  requestUrl: string,
  extraAllowedOrigins: readonly string[] = []
): boolean {
  const trimmed = candidateOriginHeader.trim();
  if (!trimmed || trimmed === "null") return false;

  const trustedTargets = [requestUrl, ...extraAllowedOrigins.filter(Boolean)];
  const OriginApi = (globalThis as unknown as { Origin?: OriginConstructorLike }).Origin;

  for (const trusted of trustedTargets) {
    try {
      if (OriginApi && typeof OriginApi.from === "function") {
        if (OriginApi.from(trimmed).isSameOrigin(OriginApi.from(trusted))) {
          return true;
        }
        continue;
      }
      const candidateUrl = new URL(trimmed);
      const trustedUrl = new URL(trusted);
      if (candidateUrl.origin !== "null" && candidateUrl.origin === trustedUrl.origin) {
        return true;
      }
    } catch {
      // Try next trusted origin
    }
  }
  return false;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const oct = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [
      number,
      number,
      number,
      number,
    ];
    return oct.every((n) => n >= 0 && n <= 255) ? oct : null;
  }
  const mappedHex = /^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }
  const mappedDec =
    /^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(host);
  if (mappedDec) {
    const oct = [
      Number(mappedDec[1]),
      Number(mappedDec[2]),
      Number(mappedDec[3]),
      Number(mappedDec[4]),
    ] as [number, number, number, number];
    return oct.every((n) => n >= 0 && n <= 255) ? oct : null;
  }
  return null;
}

export interface PublicUrlValidationOptions {
  /** Strictly false in production; only enabled in isolated local loopback unit tests. */
  allowLoopbackForTest?: boolean;
}

/**
 * Validate that an outbound target URL points strictly to a public internet HTTP(S) host,
 * blocking loopback, RFC1918 LAN, CGNAT, link-local/IMDS, IPv6 ULA, internal TLDs, and DB/SSH ports.
 */
export function assertPublicOutboundUrl(
  rawUrl: string,
  options: PublicUrlValidationOptions = {}
): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Target endpoint URL cannot be empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid target endpoint URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported URL scheme "${parsed.protocol}". Only https: and http: are allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("Credentials embedded in URL userinfo are not permitted on public relay");
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535 || BLOCKED_PORTS.has(portNum)) {
      throw new Error(`Target port ${parsed.port} is not permitted`);
    }
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host) {
    throw new Error("Target URL is missing a hostname");
  }

  if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith("fd00:ec2:")) {
    throw new Error(`Blocked cloud-metadata or internal endpoint host "${host}"`);
  }

  // Reject integer/hex/octal single-token IPv4 obfuscations like http://2130706433 or http://0x7f000001
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    throw new Error("Blocked numeric/hex-encoded IP hostname");
  }

  const octets = parseIpv4Octets(host);
  if (octets) {
    const [a, b, c] = octets;
    const isLoopback = a === 127;
    if (isLoopback && options.allowLoopbackForTest) {
      return parsed;
    }
    const isBlockedIpv4 =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224;
    if (isBlockedIpv4) {
      throw new Error(
        "Private, loopback, or reserved IP addresses cannot be reached via public Edge Relay. Switch transport to Browser Direct for local/LAN endpoints."
      );
    }
    return parsed;
  }

  // IPv6 literal checks: parse all 8 16-bit groups and allow ONLY public Global Unicast (2000::/3)
  // minus reserved/documentation/tunneling ranges (Teredo, 6to4, ORCHID, benchmarking, doc).
  // Automatically blocks ::/96 (IPv4-compatible), ::ffff:0:0:0/96 (SIIT), 64:ff9b:: (NAT64),
  // 100::/64 (discard), fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8.
  if (host.includes(":")) {
    const groups = parseIpv6Groups(host);
    if (!groups) {
      throw new Error("Invalid or malformed IPv6 endpoint address");
    }
    const isIpv6Loopback =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0 &&
      groups[6] === 0 &&
      groups[7] === 1;
    if (isIpv6Loopback && options.allowLoopbackForTest) {
      return parsed;
    }

    const isGlobalUnicast = (groups[0] & 0xe000) === 0x2000;
    const isReservedGlobalUnicast =
      (groups[0] === 0x2001 && groups[1] === 0x0000) || // Teredo (2001::/32)
      (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0x0000) || // Benchmarking (2001:2::/48)
      (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) || // ORCHID (2001:10::/28)
      (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0020) || // ORCHIDv2 (2001:20::/28)
      (groups[0] === 0x2001 && groups[1] === 0x0db8) || // Documentation (2001:db8::/32)
      groups[0] === 0x2002; // 6to4 (2002::/16)

    if (!isGlobalUnicast || isReservedGlobalUnicast) {
      throw new Error(
        "Private, loopback, or reserved IPv6 addresses cannot be reached via public Edge Relay. Switch transport to Browser Direct for local endpoints."
      );
    }
    return parsed;
  }

  // Domain name checks
  if (
    (host === "localhost" || host.endsWith(".localhost")) &&
    options.allowLoopbackForTest
  ) {
    return parsed;
  }

  if (
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host.endsWith(".lan") ||
    host.endsWith(".corp") ||
    host.endsWith(".intranet")
  ) {
    throw new Error(
      "Local or internal hostnames cannot be reached via public Edge Relay. Switch transport to Browser Direct for local/intranet endpoints."
    );
  }

  return parsed;
}

/**
 * Enforces that `/api/models` can only target URL paths ending with `/models`
 * (for example `/v1/models` or `/api/v1/models`), preventing open read-only proxying.
 */
export function assertModelsEndpointPath(url: URL): void {
  const normalizedPath = url.pathname.replace(/\/+$/, "").toLowerCase();
  if (normalizedPath !== "/models" && !normalizedPath.endsWith("/models")) {
    throw new Error("Target path for /api/models must end with /models");
  }
}

function jsonResponse(status: number, payload: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...API_SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

async function readBoundedBytesAsText(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  exceedLabel: string
): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  const chunks: string[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new RangeError(`${exceedLabel} exceeds ${maxBytes} bytes limit`);
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

export interface HandleProbeOptions extends PublicUrlValidationOptions {
  upstreamFetch?: typeof fetch;
  /** Optional Cloudflare Workers TCP socket connector (`cloudflare:sockets` `connect`) for raw IP / custom-port HTTP(S) endpoints. */
  socketConnect?: TcpSocketConnectFn;
  rateLimitPerMin?: number;
}

async function readRelayJsonObject(
  request: Request,
  maxBytes: number,
  exceedLabel: string
): Promise<{ ok: true; obj: Record<string, unknown> } | { ok: false; response: Response }> {
  const declaredReqLen = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredReqLen) && declaredReqLen > maxBytes) {
    return {
      ok: false,
      response: jsonResponse(413, { error: `${exceedLabel} exceeds ${maxBytes} bytes limit` }),
    };
  }

  let rawReqText: string;
  try {
    rawReqText = await readBoundedBytesAsText(request.body, maxBytes, exceedLabel);
  } catch (err) {
    if (err instanceof RangeError) {
      return { ok: false, response: jsonResponse(413, { error: err.message }) };
    }
    return { ok: false, response: jsonResponse(400, { error: "Failed to read request body" }) };
  }

  try {
    const parsed = JSON.parse(rawReqText) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonResponse(400, { error: "Request payload must be a JSON object" }),
      };
    }
    return { ok: true, obj: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: jsonResponse(400, { error: "Malformed JSON request payload" }),
    };
  }
}

function collectForwardHeaders(
  rawHeaders: unknown,
  includeJsonContentType: boolean
):
  | { ok: true; headers: Record<string, string>; secrets: string[] }
  | { ok: false; response: Response } {
  const secrets: string[] = [];
  const forwardHeaders: Record<string, string> = {
    ...(includeJsonContentType ? { "Content-Type": "application/json" } : {}),
    Accept: "application/json",
    "User-Agent": "HuePrint-WebRelay/1.0",
  };

  if (rawHeaders && typeof rawHeaders === "object" && !Array.isArray(rawHeaders)) {
    let forwardedCount = 0;
    for (const [rawKey, rawVal] of Object.entries(rawHeaders)) {
      if (typeof rawVal !== "string") continue;
      const cleanName = rawKey.trim();
      const lowerName = cleanName.toLowerCase();
      if (!cleanName || isForbiddenCustomHeaderName(cleanName)) continue;
      if (!isValidCustomHeaderName(cleanName)) {
        return {
          ok: false,
          response: jsonResponse(400, { error: "Invalid forwarded header name" }),
        };
      }
      if (/[\r\n\0]/.test(rawVal) || rawVal.length > MAX_CUSTOM_HEADER_VALUE_LEN) {
        return {
          ok: false,
          response: jsonResponse(400, { error: "Invalid control characters or oversized forwarded header" }),
        };
      }
      forwardedCount += 1;
      if (forwardedCount > MAX_CUSTOM_HEADERS) {
        return {
          ok: false,
          response: jsonResponse(400, {
            error: `Too many forwarded headers (max ${MAX_CUSTOM_HEADERS})`,
          }),
        };
      }
      setHeaderCaseInsensitive(forwardHeaders, cleanName, rawVal);
      const trimmedVal = rawVal.trim();
      if (
        trimmedVal.length >= 6 &&
        (isSensitiveHeaderName(lowerName) || (!REDIRECT_SAFE_HEADERS.has(lowerName) && trimmedVal.length >= 8))
      ) {
        secrets.push(trimmedVal);
        const bearerMatch = /^Bearer\s+(.+)$/i.exec(trimmedVal);
        if (bearerMatch?.[1]) secrets.push(bearerMatch[1].trim());
      }
    }
  }

  return { ok: true, headers: forwardHeaders, secrets };
}

async function executeGuardedRelayFetch(params: {
  rawTargetUrl: string;
  initialMethod: "POST" | "GET";
  initialBody?: string;
  forwardHeaders: Record<string, string>;
  requestSecrets: string[];
  timeoutMs: number;
  options: HandleProbeOptions;
  validateUrl?: (url: URL) => void;
}): Promise<Response> {
  const {
    rawTargetUrl,
    initialMethod,
    initialBody,
    forwardHeaders,
    requestSecrets,
    timeoutMs,
    options,
    validateUrl,
  } = params;

  let initialUrl: URL;
  try {
    initialUrl = assertPublicOutboundUrl(rawTargetUrl, {
      allowLoopbackForTest: options.allowLoopbackForTest,
    });
    validateUrl?.(initialUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Blocked target URL";
    return jsonResponse(400, { error: redactSecrets(msg, requestSecrets) });
  }

  const fetchImpl = options.upstreamFetch ?? fetch;
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);

  try {
    let currentUrl = initialUrl;
    let currentHeaders: Record<string, string> = { ...forwardHeaders };
    const method: "POST" | "GET" = initialMethod;
    const bodyToSend: string | undefined = initialBody;
    let upstreamResp: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const useSocketFirst = Boolean(
        options.socketConnect && needsSocketHttpTransport(currentUrl)
      );
      if (useSocketFirst && options.socketConnect) {
        try {
          upstreamResp = await executeSocketHttpRequest(options.socketConnect, {
            url: currentUrl,
            method,
            headers: currentHeaders,
            body: bodyToSend,
            maxResponseBytes: MAX_UPSTREAM_RESPONSE_BYTES,
            signal: abortController.signal,
          });
        } catch (sockErr) {
          // If the runtime disallows raw sockets on standard ports (80/443), fall back to fetch()
          const isStdPort =
            !currentUrl.port ||
            (currentUrl.protocol === "http:" && currentUrl.port === "80") ||
            (currentUrl.protocol === "https:" && currentUrl.port === "443");
          if (
            isStdPort &&
            !(sockErr instanceof RangeError) &&
            !(sockErr instanceof Error && sockErr.name === "AbortError")
          ) {
            upstreamResp = await fetchImpl(currentUrl.toString(), {
              method,
              headers: currentHeaders,
              body: bodyToSend,
              redirect: "manual",
              signal: abortController.signal,
            });
          } else {
            throw sockErr;
          }
        }
      } else {
        upstreamResp = await fetchImpl(currentUrl.toString(), {
          method,
          headers: currentHeaders,
          body: bodyToSend,
          redirect: "manual",
          signal: abortController.signal,
        });
      }

      const status = upstreamResp.status;
      const isRedirect =
        status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
      if (!isRedirect) {
        break;
      }

      const locationHeader = upstreamResp.headers.get("location");
      await upstreamResp.body?.cancel().catch(() => {});
      if (!locationHeader) {
        break;
      }
      if (hop === MAX_REDIRECT_HOPS) {
        return jsonResponse(502, {
          error: `Upstream endpoint exceeded maximum redirect hops (${MAX_REDIRECT_HOPS})`,
        });
      }

      let nextResolved: string;
      try {
        nextResolved = new URL(locationHeader, currentUrl).toString();
      } catch {
        return jsonResponse(502, { error: "Upstream redirect returned an invalid Location URL" });
      }

      let nextUrl: URL;
      try {
        nextUrl = assertPublicOutboundUrl(nextResolved, {
          allowLoopbackForTest: options.allowLoopbackForTest,
        });
        validateUrl?.(nextUrl);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Blocked redirect target URL";
        return jsonResponse(400, { error: redactSecrets(msg, requestSecrets) });
      }

      if (status === 303 && initialMethod === "POST") {
        return jsonResponse(400, {
          error: "Upstream redirect (HTTP 303) attempting POST-to-GET conversion is not permitted on Edge Relay",
        });
      }

      // Prevent credential / custom auth header leakage across ANY origin change (host, port, or scheme)
      if (nextUrl.origin !== initialUrl.origin) {
        const stripped: Record<string, string> = {};
        for (const [hk, hv] of Object.entries(currentHeaders)) {
          if (REDIRECT_SAFE_HEADERS.has(hk.toLowerCase())) {
            stripped[hk] = hv;
          }
        }
        currentHeaders = stripped;
      }

      currentUrl = nextUrl;
    }

    if (!upstreamResp) {
      return jsonResponse(502, { error: "No response received from upstream endpoint" });
    }

    const declaredUpstreamLen = Number(upstreamResp.headers.get("content-length"));
    if (Number.isFinite(declaredUpstreamLen) && declaredUpstreamLen > MAX_UPSTREAM_RESPONSE_BYTES) {
      await upstreamResp.body?.cancel().catch(() => {});
      return jsonResponse(502, {
        error: `Upstream HTTP response exceeded maximum size (${MAX_UPSTREAM_RESPONSE_BYTES} bytes)`,
      });
    }

    const upstreamText = await readBoundedBytesAsText(
      upstreamResp.body,
      MAX_UPSTREAM_RESPONSE_BYTES,
      "Upstream HTTP response"
    );

    const safeBody = upstreamResp.ok
      ? redactSecrets(upstreamText, requestSecrets)
      : redactSecrets(sanitizeRemoteText(upstreamText.slice(0, 600), true), requestSecrets);

    const out: ProbeRelayResponsePayload = {
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      body: safeBody,
    };
    return jsonResponse(200, out);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return jsonResponse(504, {
        error: `Upstream endpoint timed out after ${Math.round(timeoutMs / 1000)}s (${redactUrlCredentials(initialUrl.origin)})`,
      });
    }
    if (err instanceof RangeError) {
      return jsonResponse(502, { error: redactSecrets(err.message, requestSecrets) });
    }
    const rawMsg = err instanceof Error ? err.message : "Upstream network request failed";
    return jsonResponse(502, {
      error: redactSecrets(sanitizeRemoteText(rawMsg, true), requestSecrets),
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Handle `/api/health`, stateless `/api/probe`, and read-only `/models` discovery `/api/models` requests.
 * Zero persistence, zero request logging, strict Fetch Metadata + Origin isolation,
 * Edge Rate Limiting, and hop-by-hop SSRF validation.
 */
export async function handleWorkerApiRequest(
  request: Request,
  env: WorkerEnv = {},
  options: HandleProbeOptions = {}
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const pathname = reqUrl.pathname;
  const originHeader = request.headers.get("origin")?.trim() ?? "";
  const extraOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const isTrustedExtraOrigin =
    extraOrigins.length > 0 &&
    Boolean(originHeader) &&
    extraOrigins.some((allowed) => isTrustedSameOrigin(originHeader, allowed));

  const attachCorsIfTrustedExtra = (resp: Response): Response => {
    if (!isTrustedExtraOrigin || !originHeader) return resp;
    const headers = new Headers(resp.headers);
    headers.set("Access-Control-Allow-Origin", originHeader);
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    });
  };

  // Handle CORS preflight exclusively for explicitly configured ALLOWED_ORIGINS
  if (request.method === "OPTIONS" && (pathname === "/api/probe" || pathname === "/api/models")) {
    if (!isTrustedExtraOrigin) {
      return jsonResponse(403, { error: "Forbidden cross-origin preflight request" });
    }
    return new Response(null, {
      status: 204,
      headers: {
        ...API_SECURITY_HEADERS,
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Access-Control-Allow-Origin": originHeader,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600",
      },
    });
  }

  // Reject cross-site and untrusted subdomain requests early via Fetch Metadata
  // (permit explicitly allowlisted ALLOWED_ORIGINS preview domains)
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
  if (
    secFetchSite &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none" &&
    !isTrustedExtraOrigin
  ) {
    return jsonResponse(403, { error: "Cross-site API requests are forbidden" });
  }

  if (pathname === "/api/health" && request.method === "GET") {
    return attachCorsIfTrustedExtra(
      jsonResponse(200, {
        ok: true,
        stateless: true,
        edgeRateLimiter: Boolean(env.PROBE_RATE_LIMITER),
        mode: "stateless-edge-relay",
        version: "1.0.0",
      })
    );
  }

  if (pathname !== "/api/probe" && pathname !== "/api/models") {
    return attachCorsIfTrustedExtra(
      jsonResponse(404, { error: `Unknown API route: ${request.method} ${pathname}` })
    );
  }

  if (request.method !== "POST") {
    return attachCorsIfTrustedExtra(
      jsonResponse(405, { error: "Method not allowed; expected POST" }, { Allow: "POST" })
    );
  }

  // Strict Same-Origin verification on POST /api/probe and POST /api/models
  if (!isTrustedSameOrigin(originHeader, request.url, extraOrigins)) {
    return jsonResponse(403, { error: `Forbidden Origin; ${pathname} only accepts same-origin WebUI requests` });
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return jsonResponse(415, { error: "Content-Type must be application/json" });
  }

  // Rate limiting: prefer Cloudflare Workers Paid native binding, fallback to isolate window
  // Bucket IPv6 addresses by /64 prefix to prevent /128 address-rotation bypasses.
  const rawClientIp =
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "local-client";
  const clientIp = normalizeRateLimitKey(rawClientIp);

  if (env.PROBE_RATE_LIMITER && typeof env.PROBE_RATE_LIMITER.limit === "function") {
    const { success } = await env.PROBE_RATE_LIMITER.limit({ key: clientIp });
    if (!success) {
      return jsonResponse(
        429,
        { error: "Rate limit exceeded on public Edge Relay. Please wait a minute or switch to Browser Direct mode." },
        { "Retry-After": "60" }
      );
    }
  } else if (!checkFallbackRateLimit(clientIp, options.rateLimitPerMin)) {
    return jsonResponse(
      429,
      { error: "Rate limit exceeded on public Edge Relay. Please wait a minute or switch to Browser Direct mode." },
      { "Retry-After": "60" }
    );
  }

  if (pathname === "/api/models") {
    const reqParsed = await readRelayJsonObject(
      request,
      MAX_MODELS_REQUEST_BYTES,
      "Models relay request payload"
    );
    if (!reqParsed.ok) return reqParsed.response;
    const payload = reqParsed.obj as Partial<ModelsRelayRequestPayload> & { body?: unknown };

    if ("body" in payload && payload.body !== undefined) {
      return jsonResponse(400, { error: "/api/models is read-only and does not accept a request body" });
    }
    const rawTargetUrl = typeof payload.url === "string" ? payload.url.trim() : "";
    if (!rawTargetUrl) {
      return jsonResponse(400, { error: "Missing required `url` string" });
    }

    const headerRes = collectForwardHeaders(payload.headers, false);
    if (!headerRes.ok) return headerRes.response;

    const modelsResp = await executeGuardedRelayFetch({
      rawTargetUrl,
      initialMethod: "GET",
      forwardHeaders: headerRes.headers,
      requestSecrets: headerRes.secrets,
      timeoutMs: MODELS_UPSTREAM_TIMEOUT_MS,
      options,
      validateUrl: assertModelsEndpointPath,
    });
    return attachCorsIfTrustedExtra(modelsResp);
  }

  const reqParsed = await readRelayJsonObject(
    request,
    MAX_PROBE_REQUEST_BYTES,
    "Probe request payload"
  );
  if (!reqParsed.ok) return attachCorsIfTrustedExtra(reqParsed.response);
  const payload = reqParsed.obj as Partial<ProbeRelayRequestPayload>;

  const rawTargetUrl = typeof payload.url === "string" ? payload.url.trim() : "";
  const rawBody = typeof payload.body === "string" ? payload.body : "";
  if (!rawTargetUrl || !rawBody) {
    return attachCorsIfTrustedExtra(
      jsonResponse(400, { error: "Missing required `url` or `body` string" })
    );
  }
  if (rawBody.length > 32 * 1024) {
    return attachCorsIfTrustedExtra(
      jsonResponse(413, { error: "Forwarded LLM prompt payload exceeds 32 KiB limit" })
    );
  }

  // Ensure forwarded body is a valid JSON object (prevents abusing relay for non-LLM payloads)
  try {
    const parsedForwardBody = JSON.parse(rawBody) as unknown;
    if (!parsedForwardBody || typeof parsedForwardBody !== "object" || Array.isArray(parsedForwardBody)) {
      return attachCorsIfTrustedExtra(
        jsonResponse(400, { error: "Forwarded `body` must be a JSON object" })
      );
    }
  } catch {
    return attachCorsIfTrustedExtra(
      jsonResponse(400, { error: "Forwarded `body` must be valid JSON" })
    );
  }

  const headerRes = collectForwardHeaders(payload.headers, true);
  if (!headerRes.ok) return attachCorsIfTrustedExtra(headerRes.response);

  const probeResp = await executeGuardedRelayFetch({
    rawTargetUrl,
    initialMethod: "POST",
    initialBody: rawBody,
    forwardHeaders: headerRes.headers,
    requestSecrets: headerRes.secrets,
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    options,
  });
  return attachCorsIfTrustedExtra(probeResp);
}
