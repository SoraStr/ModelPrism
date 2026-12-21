import { parseColorResponse } from "./parser.js";
import { buildProbeJobs, loadPrompts } from "./prompts.js";
import { decodeAnthropicSignatureHeader } from "./signatureProto.js";
import {
  isForbiddenCustomHeaderName,
  isValidCustomHeaderName,
  MAX_CUSTOM_HEADER_VALUE_LEN,
  setHeaderCaseInsensitive,
} from "./customHeaders.js";
import type {
  AnthropicSampleTelemetry,
  ApiProtocol,
  CollectOptions,
  CollectResult,
  CollectorProgress,
  CollectorTarget,
  CrossSignatureCheckResult,
  NormalizedProtocol,
  ProbeMessage,
  ProbeSample,
  ReasoningMode,
  SampleUsage,
  ThinkingSignatureCheckResult,
  ThinkingSignatureKind,
  TransportMode,
} from "./types.js";

export function isClaudeFamilyModel(model: string): boolean {
  return /(?:^|[^a-z])claude(?:[^a-z]|$)/i.test(model.trim());
}

/**
 * Returns true when `protocol` is `"auto"` (or empty), the model belongs to the Claude family,
 * and `baseUrl` does not already pin an explicit endpoint path/provider — meaning auto mode
 * should try Anthropic Messages (`/messages`) first and fall back to OpenAI Chat Completions
 * (`/chat/completions`) if the relay does not support Anthropic Messages.
 */
export function shouldAutoFallbackAnthropicToChat(
  protocol: ApiProtocol | string | undefined,
  baseUrl = "",
  model = ""
): boolean {
  const raw = (protocol ?? "auto").trim().toLowerCase().replace(/_/g, "-");
  if (raw !== "auto" && raw !== "") return false;
  const urlLower = baseUrl.trim().toLowerCase().replace(/\/+$/, "");
  const modelLower = model.trim().toLowerCase();
  if (!urlLower || !isClaudeFamilyModel(modelLower)) return false;
  if (
    urlLower.includes("/ai/run") ||
    modelLower.startsWith("@cf/") ||
    urlLower.includes("/responses") ||
    urlLower.includes("/chat/completions") ||
    urlLower.includes("/ai/v1") ||
    urlLower.includes("api.anthropic.com") ||
    urlLower.endsWith("/messages") ||
    /\/openai$/i.test(urlLower) ||
    urlLower.includes("/compatible-mode")
  ) {
    return false;
  }
  return true;
}

export function normalizeProtocol(
  protocol: ApiProtocol | string | undefined,
  baseUrl = "",
  model = ""
): NormalizedProtocol {
  const raw = (protocol ?? "auto").trim().toLowerCase().replace(/_/g, "-");
  if (raw === "auto" || raw === "") {
    const urlLower = baseUrl.trim().toLowerCase().replace(/\/+$/, "");
    const modelLower = model.trim().toLowerCase();
    if (urlLower.includes("/ai/run") || modelLower.startsWith("@cf/")) {
      return "cloudflare";
    }
    if (urlLower.includes("/responses")) {
      return "openai-responses";
    }
    if (urlLower.includes("/chat/completions")) {
      return "openai-chat";
    }
    if (urlLower.includes("/ai/v1")) {
      return "cloudflare-gateway";
    }
    if (
      urlLower.includes("api.anthropic.com") ||
      urlLower.endsWith("/messages") ||
      (baseUrl.trim() === "" && isClaudeFamilyModel(modelLower))
    ) {
      return "anthropic-messages";
    }
    if (/\/openai$/i.test(urlLower) || urlLower.includes("/compatible-mode")) {
      return "openai-chat";
    }
    if (isClaudeFamilyModel(modelLower)) {
      return "anthropic-messages";
    }
    return "openai-chat";
  }
  if (
    raw === "openai-chat" ||
    raw === "openai" ||
    raw === "cc" ||
    raw === "chat-completions" ||
    raw === "openai-cc" ||
    raw === "chat"
  ) {
    return "openai-chat";
  }
  if (
    raw === "openai-responses" ||
    raw === "responses" ||
    raw === "openai-resp" ||
    raw === "resp"
  ) {
    return "openai-responses";
  }
  if (
    raw === "anthropic" ||
    raw === "anthropic-messages" ||
    raw === "messages" ||
    raw === "claude-code" ||
    raw === "cc-anthropic" ||
    raw === "claude-code-messages"
  ) {
    return "anthropic-messages";
  }
  if (
    raw === "cloudflare" ||
    raw === "cf" ||
    raw === "workers-ai" ||
    raw === "cloudflare-workers-ai" ||
    raw === "cloudflare-rest"
  ) {
    return "cloudflare";
  }
  if (raw === "cloudflare-gateway" || raw === "cf-gateway" || raw === "cf-ai-v1" || raw === "ai-gateway") {
    return "cloudflare-gateway";
  }
  throw new Error(`Unsupported protocol: ${protocol}`);
}

const MAX_UPSTREAM_RESPONSE_BYTES = 2 * 1024 * 1024;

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
]);

const FORBIDDEN_BODY_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const NON_SECRET_PLACEHOLDERS = new Set([
  "ollama",
  "local",
  "lmstudio",
  "lm-studio",
  "vllm",
  "none",
  "null",
  "empty",
  "dummy",
  "test",
  "anonymous",
]);

function parseIpv6GroupsSafe(rawHost: string): number[] | null {
  const clean = rawHost.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!clean || !clean.includes(":")) return null;

  let work = clean;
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

function extractIpv4OctetsFromHost(cleanHost: string): [number, number, number, number] | null {
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(cleanHost);
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ] as [number, number, number, number];
    if (octets.every((o) => o >= 0 && o <= 255)) return octets;
    return null;
  }
  if (!cleanHost.includes(":")) return null;
  const groups = parseIpv6GroupsSafe(cleanHost);
  if (!groups) return null;
  const isIpv4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff;
  const isSiit =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0xffff &&
    groups[5] === 0;
  const isIpv4Compat =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    (groups[6] !== 0 || groups[7] > 1);
  if (isIpv4Mapped || isSiit || isIpv4Compat) {
    return [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff,
    ];
  }
  return null;
}

export interface SafeUrlOptions {
  /** Whether 127.0.0.0/8, ::1, and localhost are permitted. Defaults to true for local LLM servers (Ollama/vLLM). */
  allowLoopback?: boolean;
  /** Whether RFC1918 / ULA private LAN addresses are permitted. Defaults to true. */
  allowPrivateNetwork?: boolean;
}

/**
 * Validate that an endpoint URL uses http: or https: and does not target cloud instance
 * metadata services, unspecified addresses (0.0.0.0 / ::), or disallowed loopback/LAN ranges.
 */
export function assertSafeEndpointUrl(rawUrl: string, options: SafeUrlOptions = {}): URL {
  const allowLoopback = options.allowLoopback ?? true;
  const allowPrivate = options.allowPrivateNetwork ?? true;
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Endpoint URL cannot be empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid endpoint URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported endpoint URL scheme "${parsed.protocol}". Only http: and https: are allowed.`
    );
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host) {
    throw new Error("Endpoint URL is missing a hostname");
  }

  if (BLOCKED_METADATA_HOSTS.has(host)) {
    throw new Error(`Blocked unsafe or cloud-metadata endpoint host "${host}"`);
  }

  // EC2 IPv6 metadata prefix and NAT64 prefixes (RFC 6052 64:ff9b::/96, RFC 8215 64:ff9b:1::/48)
  if (host.startsWith("fd00:ec2:") || /^(?:0*64:0*ff9b:(?:0*1:|0*:|:))/i.test(host)) {
    throw new Error(`Blocked unsafe IPv6 endpoint host "${host}"`);
  }

  const octets = extractIpv4OctetsFromHost(host);
  if (octets) {
    const [a, b, c, d] = octets;
    // 169.254.0.0/16 (link-local / cloud IMDS) and 100.100.100.200 (Alibaba IMDS)
    if ((a === 169 && b === 254) || (a === 100 && b === 100 && c === 100 && d === 200)) {
      throw new Error(`Blocked unsafe or link-local endpoint address "${host}"`);
    }
    if (!allowLoopback && (a === 127 || a === 0)) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (
      !allowPrivate &&
      (a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127))
    ) {
      throw new Error("Private network endpoint URLs are not permitted in this mode");
    }
  } else if (host.includes(":")) {
    const groups = parseIpv6GroupsSafe(host);
    if (!groups) {
      throw new Error(`Blocked invalid IPv6 endpoint host "${host}"`);
    }
    const isIpv6Unspecified = groups.every((g) => g === 0);
    const isIpv6Loopback =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0 &&
      groups[6] === 0 &&
      groups[7] === 1;
    const isIpv6LinkLocal = (groups[0] & 0xffc0) === 0xfe80;
    const isIpv6SiteLocal = (groups[0] & 0xffc0) === 0xfec0;
    const isIpv6UniqueLocal = (groups[0] & 0xfe00) === 0xfc00;
    const isIpv6Nat64 = groups[0] === 0x0064 && groups[1] === 0xff9b;
    const isIpv6Multicast = (groups[0] & 0xff00) === 0xff00;
    const isIpv6GlobalUnicast = (groups[0] & 0xe000) === 0x2000;
    const isIpv6SpecialGlobal =
      (groups[0] === 0x2001 && groups[1] === 0x0000) ||
      (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0x0000) ||
      (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) ||
      (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0020) ||
      (groups[0] === 0x2001 && groups[1] === 0x0db8) ||
      groups[0] === 0x2002;

    if (isIpv6LinkLocal || isIpv6Nat64 || isIpv6Multicast) {
      throw new Error(`Blocked unsafe IPv6 endpoint address "${host}"`);
    }
    if (!allowLoopback && (isIpv6Loopback || isIpv6Unspecified)) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (!allowPrivate && (isIpv6UniqueLocal || isIpv6SiteLocal || (!isIpv6Loopback && !isIpv6Unspecified && (!isIpv6GlobalUnicast || isIpv6SpecialGlobal)))) {
      throw new Error("Private or reserved IPv6 endpoint URLs are not permitted in this mode");
    }
  } else {
    const isLocalhostName = host === "localhost" || host.endsWith(".localhost");
    if (!allowLoopback && isLocalhostName) {
      throw new Error("Loopback endpoint URLs are not permitted when server is exposed on the network");
    }
    if (!allowPrivate && (host.endsWith(".local") || host.endsWith(".internal"))) {
      throw new Error("Private network endpoint URLs are not permitted in this mode");
    }
  }

  return parsed;
}

function sanitizeCloudflareAccountId(accountId: string): string {
  const trimmed = accountId.trim();
  if (!trimmed) {
    throw new Error("Cloudflare protocol requires accountId");
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
    throw new Error("Invalid Cloudflare accountId format");
  }
  return trimmed;
}

function sanitizeCloudflareModelPath(model: string): string {
  const trimmed = model.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    throw new Error("Cloudflare protocol requires a non-empty model identifier");
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f?#\\]/.test(trimmed)) {
    throw new Error("Invalid characters in Cloudflare model identifier");
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || !/^[A-Za-z0-9._:@+-]+$/.test(seg)) {
      throw new Error("Invalid segment in Cloudflare model identifier");
    }
  }
  return segments.join("/");
}

function appendEndpointPath(
  baseUrl: string,
  terminalPath: string,
  hasVersionOrCompatPrefix: (pathname: string) => boolean
): string {
  const parsed = assertSafeEndpointUrl(baseUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.endsWith(terminalPath)) {
    parsed.pathname = cleanPath;
    return parsed.toString();
  }
  parsed.pathname = hasVersionOrCompatPrefix(cleanPath)
    ? `${cleanPath}${terminalPath}`
    : `${cleanPath}/v1${terminalPath}`;
  return parsed.toString();
}

export function buildEndpointUrl(
  baseUrl: string,
  protocol: NormalizedProtocol,
  model = "",
  accountId = ""
): string {
  const base = (baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  if (protocol === "cloudflare") {
    if (baseUrl.trim()) {
      const parsed = assertSafeEndpointUrl(base);
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      if (cleanPath.includes("/ai/run/")) {
        parsed.pathname = cleanPath;
        return parsed.toString();
      }
      const safeModel = sanitizeCloudflareModelPath(model);
      if (cleanPath.endsWith("/ai/run")) {
        parsed.pathname = `${cleanPath}/${safeModel}`;
        return parsed.toString();
      }
      if (cleanPath.includes("/accounts/")) {
        parsed.pathname = `${cleanPath}/ai/run/${safeModel}`;
        return parsed.toString();
      }
    }
    const safeAcct = sanitizeCloudflareAccountId(accountId);
    const safeModel = sanitizeCloudflareModelPath(model);
    return `https://api.cloudflare.com/client/v4/accounts/${safeAcct}/ai/run/${safeModel}`;
  }
  if (protocol === "cloudflare-gateway") {
    if (baseUrl.trim()) {
      const parsed = assertSafeEndpointUrl(base);
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      if (
        cleanPath.endsWith("/messages") ||
        cleanPath.endsWith("/chat/completions") ||
        cleanPath.endsWith("/responses")
      ) {
        parsed.pathname = cleanPath;
        return parsed.toString();
      }
      if (cleanPath.includes("/ai/v1")) {
        parsed.pathname = `${cleanPath}/messages`;
        return parsed.toString();
      }
      if (cleanPath.includes("/accounts/")) {
        parsed.pathname = `${cleanPath}/ai/v1/messages`;
        return parsed.toString();
      }
    }
    const safeAcct = sanitizeCloudflareAccountId(accountId);
    return `https://api.cloudflare.com/client/v4/accounts/${safeAcct}/ai/v1/messages`;
  }
  const hasOpenAiPrefix = (p: string) =>
    /\/v\d+(?:alpha|beta)?$/i.test(p) ||
    /\/openai$/i.test(p) ||
    /\/compatible-mode$/i.test(p) ||
    /\/deployments\/[^/]+$/i.test(p);

  if (protocol === "openai-chat") {
    return appendEndpointPath(base, "/chat/completions", hasOpenAiPrefix);
  }
  if (protocol === "openai-responses") {
    return appendEndpointPath(base, "/responses", hasOpenAiPrefix);
  }
  return appendEndpointPath(base, "/messages", (p) => /\/v\d+(?:alpha|beta)?$/i.test(p));
}

const UUID_SIGNATURE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function classifyThinkingSignature(sig: string | null | undefined): ThinkingSignatureKind {
  if (!sig) return "none";
  const clean = sig.trim();
  if (!clean) return "none";
  if (
    clean.startsWith("CAQS") ||
    clean.startsWith("CAIS") ||
    clean.startsWith("EqoBC") ||
    clean.startsWith("ErUBC")
  ) {
    return "anthropic_proto";
  }
  if (UUID_SIGNATURE_RE.test(clean)) {
    return "fake_uuid";
  }
  if (decodeAnthropicSignatureHeader(clean) !== null) {
    return "anthropic_proto";
  }
  if (/^[A-Za-z0-9+/=_-]{64,}$/.test(clean)) {
    return "b64_other";
  }
  return "other";
}

export function isAnthropicAdaptiveOnlyModel(model: string): boolean {
  const bare = model.trim().toLowerCase().replace(/^anthropic\//, "");
  return /^claude-(?:opus-4[.-][789]|fable-5|opus-5|sonnet-5|haiku-5|mythos)/.test(bare);
}

/**
 * Models on Anthropic Messages that natively support `thinking: { type: "adaptive" }`
 * (Claude 4.6 Opus/Sonnet as well as adaptive-only 4.7+/5.x/Mythos lines).
 */
export function supportsAnthropicAdaptiveThinking(model: string): boolean {
  if (isAnthropicAdaptiveOnlyModel(model)) return true;
  const bare = model.trim().toLowerCase().replace(/^anthropic\//, "");
  return /^claude-(?:opus|sonnet)-4[.-]6\b/.test(bare);
}

export function isReasoningEnabledMode(
  mode: ReasoningMode | undefined
): mode is "low" | "medium" | "high" | "xhigh" | "max" {
  return (
    mode === "low" ||
    mode === "medium" ||
    mode === "high" ||
    mode === "xhigh" ||
    mode === "max"
  );
}

/**
 * Flip 1 bit inside a base64 thinking signature ciphertext (keeping valid base64 & protobuf framing)
 * or flip 1 hex digit inside a UUID/opaque signature string.
 */
export function flipOneBitInSignature(sig: string): string {
  const clean = sig.trim();
  if (!clean) return clean;
  if (UUID_SIGNATURE_RE.test(clean)) {
    const pos = clean.length - 1;
    const replacement = clean[pos].toLowerCase() === "a" ? "b" : "a";
    return clean.slice(0, pos) + replacement;
  }
  try {
    let bytes: Uint8Array;
    if (typeof Buffer !== "undefined") {
      bytes = new Uint8Array(Buffer.from(clean, "base64"));
    } else {
      const bin = atob(clean);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    if (bytes.length >= 24) {
      const idx = Math.max(20, bytes.length - 20);
      bytes[idx] ^= 0x01;
      if (typeof Buffer !== "undefined") {
        return Buffer.from(bytes).toString("base64");
      }
      let out = "";
      for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return btoa(out);
    }
  } catch {
    // Fall back to single character mutation below
  }
  const idx = Math.max(0, clean.length - 6);
  const replacement = clean[idx] === "A" ? "B" : "A";
  return clean.slice(0, idx) + replacement + clean.slice(idx + 1);
}

interface ExtractedCompletion {
  raw_text: string;
  explicit_reasoning: string;
  finish_reason: string | null;
  reported_model: string;
  provider: string;
  response_id: string | null;
  usage: SampleUsage;
  anthropic_telemetry?: AnthropicSampleTelemetry;
}

export function extractCompletion(
  data: unknown,
  fallbackModel: string,
  fallbackProvider: string
): ExtractedCompletion {
  const root = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const resObj =
    root.result && typeof root.result === "object"
      ? (root.result as Record<string, unknown>)
      : root;

  let rawText = "";
  let explicitReasoning = "";
  let finishReason =
    (resObj.stop_reason as string | undefined) ??
    (resObj.finish_reason as string | undefined) ??
    null;

  let hasThinkingBlock = false;
  let thinkingSig: string | null = null;
  let isAnthropicContentShape = false;

  const choices = Array.isArray(resObj.choices) ? resObj.choices : [];
  if (choices.length > 0) {
    const first = (choices[0] ?? {}) as Record<string, unknown>;
    const msg = (first.message ?? {}) as Record<string, unknown>;
    if (typeof msg.content === "string") {
      rawText = msg.content;
    } else if (Array.isArray(msg.content)) {
      const textParts: string[] = [];
      for (const blk of msg.content) {
        if (typeof blk === "string") {
          textParts.push(blk);
        } else if (blk && typeof blk === "object") {
          const b = blk as Record<string, unknown>;
          if ((b.type === "text" || b.type === "output_text" || !b.type) && typeof b.text === "string") {
            textParts.push(b.text);
          }
        }
      }
      rawText = textParts.join("");
    } else {
      rawText = "";
    }
    explicitReasoning =
      (typeof msg.reasoning_content === "string" ? msg.reasoning_content : "") ||
      (typeof msg.reasoning === "string" ? msg.reasoning : "");
    if (Array.isArray(msg.reasoning_details)) {
      const modelHint = typeof resObj.model === "string" && resObj.model ? resObj.model : fallbackModel;
      for (const rd of msg.reasoning_details) {
        if (!rd || typeof rd !== "object") continue;
        const r = rd as Record<string, unknown>;
        if (!explicitReasoning && typeof r.text === "string" && r.text.length > 0) {
          explicitReasoning = r.text;
        }
        if (typeof r.signature === "string" && r.signature.length > 0 && !thinkingSig) {
          const sigKind = classifyThinkingSignature(r.signature);
          const isAnthropicRd =
            r.format === "anthropic-claude-v1" ||
            sigKind === "anthropic_proto" ||
            isClaudeFamilyModel(modelHint);
          if (isAnthropicRd) {
            thinkingSig = r.signature;
            hasThinkingBlock = true;
          }
        }
      }
    }
    finishReason = (first.finish_reason as string | undefined) ?? finishReason;
    if (!rawText && explicitReasoning && explicitReasoning.trim().length <= 24) {
      rawText = explicitReasoning;
      explicitReasoning = "";
    }
  } else if (Array.isArray(resObj.output) || typeof resObj.output_text === "string") {
    const textParts: string[] = [];
    const thinkParts: string[] = [];
    if (Array.isArray(resObj.output)) {
      for (const item of resObj.output) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        if (entry.type === "message" && Array.isArray(entry.content)) {
          for (const blk of entry.content) {
            if (!blk || typeof blk !== "object") continue;
            const b = blk as Record<string, unknown>;
            if ((b.type === "output_text" || b.type === "text") && typeof b.text === "string") {
              textParts.push(b.text);
            }
          }
        } else if (entry.type === "reasoning") {
          if (Array.isArray(entry.summary)) {
            for (const s of entry.summary) {
              if (s && typeof s === "object" && typeof (s as Record<string, unknown>).text === "string") {
                thinkParts.push((s as Record<string, unknown>).text as string);
              }
            }
          }
          if (Array.isArray(entry.content)) {
            for (const c of entry.content) {
              if (c && typeof c === "object" && typeof (c as Record<string, unknown>).text === "string") {
                thinkParts.push((c as Record<string, unknown>).text as string);
              }
            }
          }
        } else if ((entry.type === "output_text" || entry.type === "text") && typeof entry.text === "string") {
          textParts.push(entry.text);
        }
      }
    }
    rawText = textParts.join("") || (typeof resObj.output_text === "string" ? resObj.output_text : "");
    explicitReasoning = thinkParts.join("\n");
    const incompleteDetails =
      resObj.incomplete_details && typeof resObj.incomplete_details === "object"
        ? (resObj.incomplete_details as Record<string, unknown>)
        : null;
    finishReason =
      (typeof incompleteDetails?.reason === "string" ? incompleteDetails.reason : undefined) ??
      (typeof resObj.status === "string" ? resObj.status : undefined) ??
      finishReason;
  } else if (Array.isArray(resObj.content)) {
    isAnthropicContentShape = true;
    const textParts: string[] = [];
    const thinkParts: string[] = [];
    for (const blk of resObj.content) {
      if (!blk || typeof blk !== "object") continue;
      const b = blk as Record<string, unknown>;
      if (b.type === "text" && typeof b.text === "string") {
        textParts.push(b.text);
      } else if (b.type === "thinking" || b.type === "redacted_thinking") {
        hasThinkingBlock = true;
        if (typeof b.thinking === "string" && b.thinking.length > 0) {
          thinkParts.push(b.thinking);
        }
        if (typeof b.signature === "string" && b.signature.length > 0 && !thinkingSig) {
          thinkingSig = b.signature;
        }
      }
    }
    rawText = textParts.join("");
    explicitReasoning = thinkParts.join("\n");
  } else if (typeof resObj.response === "string") {
    rawText = resObj.response;
  }

  const usage = (resObj.usage && typeof resObj.usage === "object" ? resObj.usage : {}) as Record<
    string,
    unknown
  >;
  const promptDetails = (
    usage.prompt_tokens_details && typeof usage.prompt_tokens_details === "object"
      ? usage.prompt_tokens_details
      : {}
  ) as Record<string, unknown>;
  const compDetails = (
    usage.completion_tokens_details && typeof usage.completion_tokens_details === "object"
      ? usage.completion_tokens_details
      : {}
  ) as Record<string, unknown>;
  const inputDetails = (
    usage.input_tokens_details && typeof usage.input_tokens_details === "object"
      ? usage.input_tokens_details
      : {}
  ) as Record<string, unknown>;
  const outputDetails = (
    usage.output_tokens_details && typeof usage.output_tokens_details === "object"
      ? usage.output_tokens_details
      : {}
  ) as Record<string, unknown>;

  let usageNorm: SampleUsage;
  if ("prompt_tokens" in usage) {
    usageNorm = {
      input_tokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : null,
      output_tokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : null,
      reasoning_tokens:
        typeof compDetails.reasoning_tokens === "number"
          ? compDetails.reasoning_tokens
          : typeof compDetails.thinking_tokens === "number"
            ? compDetails.thinking_tokens
            : 0,
      cached_tokens:
        typeof promptDetails.cached_tokens === "number" ? promptDetails.cached_tokens : 0,
      neurons: typeof usage.neurons === "number" ? usage.neurons : null,
    };
  } else {
    const anthropicThinkingTok =
      typeof outputDetails.thinking_tokens === "number"
        ? outputDetails.thinking_tokens
        : typeof outputDetails.reasoning_tokens === "number"
          ? outputDetails.reasoning_tokens
          : typeof usage.thinking_tokens === "number"
            ? usage.thinking_tokens
            : null;
    usageNorm = {
      input_tokens: typeof usage.input_tokens === "number" ? usage.input_tokens : null,
      output_tokens: typeof usage.output_tokens === "number" ? usage.output_tokens : null,
      reasoning_tokens: anthropicThinkingTok,
      cached_tokens:
        typeof inputDetails.cached_tokens === "number"
          ? inputDetails.cached_tokens
          : typeof usage.cache_read_input_tokens === "number"
            ? usage.cache_read_input_tokens
            : 0,
      neurons: typeof usage.neurons === "number" ? usage.neurons : null,
    };
  }

  const hasAnthropicMeta =
    isAnthropicContentShape ||
    hasThinkingBlock ||
    typeof usage.service_tier === "string" ||
    typeof usage.inference_geo === "string" ||
    typeof usage.speed === "string" ||
    typeof usage.cache_creation_input_tokens === "number" ||
    typeof outputDetails.thinking_tokens === "number";

  const thinkingSigProto = thinkingSig
    ? decodeAnthropicSignatureHeader(thinkingSig, { fromPrefixOnly: false })
    : null;

  const anthropicTelemetry: AnthropicSampleTelemetry | undefined = hasAnthropicMeta
    ? {
        has_thinking_block: hasThinkingBlock,
        thinking_signature_kind: classifyThinkingSignature(thinkingSig),
        thinking_signature_len: thinkingSig ? thinkingSig.length : 0,
        thinking_signature_prefix: thinkingSig
          ? sanitizeRemoteText(thinkingSig.slice(0, 16), true)
          : null,
        ...(thinkingSigProto ? { thinking_signature_proto: thinkingSigProto } : {}),
        cache_creation_tokens:
          typeof usage.cache_creation_input_tokens === "number"
            ? usage.cache_creation_input_tokens
            : null,
        service_tier:
          typeof usage.service_tier === "string" ? sanitizeRemoteText(usage.service_tier, true) : null,
        inference_geo:
          typeof usage.inference_geo === "string"
            ? sanitizeRemoteText(usage.inference_geo, true)
            : null,
        speed: typeof usage.speed === "string" ? sanitizeRemoteText(usage.speed, true) : null,
      }
    : undefined;

  return {
    raw_text: sanitizeRemoteText(rawText, false),
    explicit_reasoning: sanitizeRemoteText(explicitReasoning, false),
    finish_reason: typeof finishReason === "string" ? sanitizeRemoteText(finishReason, true) : null,
    reported_model:
      typeof resObj.model === "string" && resObj.model
        ? sanitizeRemoteText(resObj.model, true)
        : fallbackModel,
    provider:
      typeof resObj.provider === "string" && resObj.provider
        ? sanitizeRemoteText(resObj.provider, true)
        : fallbackProvider,
    response_id: typeof resObj.id === "string" ? sanitizeRemoteText(resObj.id, true) : null,
    usage: usageNorm,
    ...(anthropicTelemetry ? { anthropic_telemetry: anthropicTelemetry } : {}),
  };
}

const SENSITIVE_URL_QUERY_RE =
  /^(?:api[-_]?key|x[-_]?api[-_]?key|x[-_]?goog[-_]?api[-_]?key|anthropic[-_]?api[-_]?key|subscription[-_]?key|ocp[-_]?apim[-_]?subscription[-_]?key|key|app[-_]?key|secret[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret|token|api[-_]?token|auth[-_]?token|bearer[-_]?token|access[-_]?token|refresh[-_]?token|cf[-_]?token|cf[-_]?api[-_]?token|auth|authorization|bearer|secret|sig|signature|password|pwd)$/i;

/**
 * Strip terminal escape sequences (CSI, OSC, DCS/APC/PM) and dangerous C0/C1 control
 * characters from untrusted remote strings before persisting or displaying them.
 */
export function sanitizeRemoteText(input: string, singleLine = false): string {
  // eslint-disable-next-line no-control-regex
  const stripped = input
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "")
    .replace(/\x9d[\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "")
    .replace(/(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[\s\S]*?(?:\x07|\x1b\\|\x9c)/g, "")
    .replace(/(?:\x1b\[|\x9b)[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[ -/]*[0-~]/g, "")
    .replace(/\x1b/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, " ")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");
  return singleLine ? stripped.replace(/[\n\t]+/g, " ").trim() : stripped;
}

/**
 * Redact Basic-Auth userinfo, sensitive query-string/fragment tokens (e.g. `?key=...`),
 * and 32-hex Cloudflare account IDs from an endpoint URL before displaying or exporting.
 */
export function redactUrlCredentials(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    let mutated = false;
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      mutated = true;
    }
    const redactedPathname = parsed.pathname.replace(
      /(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$)/g,
      "$1REDACTED"
    );
    if (redactedPathname !== parsed.pathname) {
      parsed.pathname = redactedPathname;
      mutated = true;
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_URL_QUERY_RE.test(key)) {
        parsed.searchParams.set(key, "REDACTED");
        mutated = true;
      }
    }
    if (parsed.hash && parsed.hash.length > 1) {
      const hashParams = new URLSearchParams(parsed.hash.slice(1));
      let hashMutated = false;
      for (const key of Array.from(hashParams.keys())) {
        if (SENSITIVE_URL_QUERY_RE.test(key)) {
          hashParams.set(key, "REDACTED");
          hashMutated = true;
        }
      }
      if (hashMutated) {
        parsed.hash = `#${hashParams.toString()}`;
        mutated = true;
      }
    }
    if (!mutated) return trimmed;
    return parsed.toString();
  } catch {
    return trimmed
      .replace(/\/\/[^/@\s]+@/g, "//")
      .replace(/(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$|[?#\s])/g, "$1REDACTED")
      .replace(
        /([?&#](?:api[-_]?key|x[-_]?api[-_]?key|x[-_]?goog[-_]?api[-_]?key|anthropic[-_]?api[-_]?key|subscription[-_]?key|ocp[-_]?apim[-_]?subscription[-_]?key|key|app[-_]?key|secret[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret|token|api[-_]?token|auth[-_]?token|bearer[-_]?token|access[-_]?token|refresh[-_]?token|cf[-_]?token|cf[-_]?api[-_]?token|auth|authorization|bearer|secret|sig|signature|password|pwd)=)[^&#\s]*/gi,
        "$1REDACTED"
      );
  }
}

/**
 * Scrub API keys, Bearer/Basic credentials, Cloudflare account IDs, and URL secrets
 * from upstream error bodies, exception messages, and persisted model outputs.
 */
export function redactSecrets(
  input: string,
  extraSecrets: readonly (string | null | undefined)[] = []
): string {
  if (!input) return "";
  let out = input;

  const candidates = new Set<string>();
  for (const raw of extraSecrets) {
    if (!raw || typeof raw !== "string") continue;
    const s = raw.trim();
    if (!s || NON_SECRET_PLACEHOLDERS.has(s.toLowerCase())) continue;
    if (
      s.length >= 8 ||
      /^(?:sk-|rk-|ak-|pk-|ant-|cfut_|gsk_|xai-|nvapi-|hf_|r8_|or-)/i.test(s)
    ) {
      candidates.add(s);
      const enc = encodeURIComponent(s);
      if (enc !== s && enc.length >= 8) candidates.add(enc);
    }
  }

  if (candidates.size > 0) {
    const sorted = Array.from(candidates).sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      if (out.includes(secret)) {
        out = out.split(secret).join("[REDACTED]");
      }
    }
  }

  out = out
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[REDACTED]")
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, "$1[REDACTED]")
    .replace(
      /(["']?(?:x-api-key|x-goog-api-key|anthropic-api-key|ocp-apim-subscription-key|subscription-key|api[-_]?key|api[-_]?token|auth[-_]?token|access[-_]?token|refresh[-_]?token|secret[-_]?key|client[-_]?secret|proxy[-_]?authorization|authorization|cf[-_]?api[-_]?token|password)["']?\s*[:=]\s*["']?)([^"'\s,&;}]{6,})/gi,
      "$1[REDACTED]"
    )
    .replace(
      /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-or-v1-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|rk-[A-Za-z0-9_-]{12,}|cfut_[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|xai-[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,}|r8_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
      "[REDACTED]"
    )
    .replace(/https?:\/\/[^\s"'<>)\]]+/gi, (match) => redactUrlCredentials(match))
    .replace(/(\/accounts\/)[0-9a-fA-F]{32}(?=\/|$|[?#\s"'])/g, "$1REDACTED");

  return out;
}

class HttpStatusError extends Error {
  status: number;
  constructor(status: number, body: string, secrets: readonly (string | null | undefined)[] = []) {
    const clean = redactSecrets(sanitizeRemoteText(body.slice(0, 400), true), secrets);
    super(`HTTP ${status}: ${clean}`);
    this.status = status;
  }
}

async function readBoundedResponseText(resp: Response, maxBytes: number): Promise<string> {
  const declaredLen = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await resp.body?.cancel().catch(() => {});
    throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
  }
  if (!resp.body) {
    const txt = await resp.text();
    if (txt.length > maxBytes) {
      throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
    }
    return txt;
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parts: string[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Upstream HTTP response exceeded maximum size (${maxBytes} bytes)`);
        }
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    reader.releaseLock();
  }
}

function collectTargetSecrets(target: CollectorTarget): string[] {
  const list: string[] = [];
  if (target.apiKey) list.push(target.apiKey);
  if (target.accountId) list.push(target.accountId);
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const hv of Object.values(target.extraHeaders)) {
      if (typeof hv === "string" && hv.trim().length >= 8) {
        list.push(hv.trim());
      }
    }
  }
  if (target.baseUrl) {
    try {
      const u = new URL(target.baseUrl.trim());
      if (u.username && u.username.length >= 8) list.push(decodeURIComponent(u.username));
      if (u.password) list.push(decodeURIComponent(u.password));
      for (const [k, v] of u.searchParams.entries()) {
        if (SENSITIVE_URL_QUERY_RE.test(k) && v) list.push(v);
      }
    } catch {
      // ignore invalid URL here; buildEndpointUrl validates it
    }
  }
  return list;
}

/**
 * Classify whether a URL targets loopback (`127.0.0.1`, `[::1]`, `localhost`) or a private
 * local network (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`, `.local`) for Local Network Access.
 */
export function classifyUrlAddressSpace(parsed: URL): "loopback" | "local" | "public" {
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  const octets = extractIpv4OctetsFromHost(host);
  if (octets) {
    const [a, b] = octets;
    if (a === 127 || a === 0) return "loopback";
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return "local";
    }
    return "public";
  }
  if (host === "::1" || host === "::" || /^(?:0+:){7}0*[01]$/.test(host) || host === "localhost" || host.endsWith(".localhost")) {
    return "loopback";
  }
  if (
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    !host.includes(".")
  ) {
    return "local";
  }
  return "public";
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof HttpStatusError) {
    return err.status === 429 || err.status >= 500;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return false;
  }
  if (
    err instanceof Error &&
    /Unsupported endpoint URL|Invalid endpoint URL|Blocked .*endpoint|Invalid Cloudflare|Invalid control characters/i.test(
      err.message
    )
  ) {
    return false;
  }
  return true;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function callModelEndpoint(
  target: CollectorTarget,
  protocol: NormalizedProtocol,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  maxTokensDefault: number,
  timeoutMs: number,
  outerSignal?: AbortSignal,
  overrides?: {
    minimalReasoning?: boolean;
    omitReasoning?: boolean;
    omitTemperature?: boolean;
    maxTokensOverride?: number | null;
    useMaxCompletionTokens?: boolean;
    useAdaptiveThinking?: boolean;
    effortOverride?: "xhigh" | "high" | null;
    omitOutputConfig?: boolean;
  },
  transportOptions?: {
    transport: TransportMode;
    relayEndpoint: string;
    customFetch?: typeof fetch;
  },
  historyMessages?: ProbeMessage[]
): Promise<ExtractedCompletion & { latency_ms: number; temperature_sent: number | null }> {
  const targetSecrets = collectTargetSecrets(target);
  const url = buildEndpointUrl(
    target.baseUrl,
    protocol,
    target.model,
    target.accountId ?? ""
  );
  const cleanApiKey = target.apiKey ? target.apiKey.trim() : "";
  if (cleanApiKey && /[\r\n\0]/.test(cleanApiKey)) {
    throw new Error("Invalid control characters in API key");
  }

  const maxTokens = overrides?.maxTokensOverride ?? target.maxTokens ?? maxTokensDefault;
  const reasoningMode = target.reasoningMode ?? "disabled";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  let payload: Record<string, unknown>;

  const cleanSystemPrompt = systemPrompt.trim();
  const foldSystem = Boolean(target.foldSystemIntoUser);
  const foldedUserPrompt =
    foldSystem && cleanSystemPrompt ? `${cleanSystemPrompt}\n\n${userPrompt}` : userPrompt;
  const conversationTurns: ProbeMessage[] = [
    ...(historyMessages && historyMessages.length > 0 ? historyMessages : []),
    { role: "user", content: foldedUserPrompt },
  ];

  if (protocol === "cloudflare-gateway") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      model: target.model,
      messages: conversationTurns,
      max_tokens: maxTokens,
    };
    if (!foldSystem && cleanSystemPrompt) payload.system = cleanSystemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
  } else if (protocol === "openai-chat" || protocol === "cloudflare") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      messages:
        foldSystem || !cleanSystemPrompt
          ? conversationTurns
          : [
              { role: "system", content: cleanSystemPrompt },
              ...(historyMessages && historyMessages.length > 0 ? historyMessages : []),
              { role: "user", content: userPrompt },
            ],
    };
    if (protocol === "openai-chat" && overrides?.useMaxCompletionTokens) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (protocol === "openai-chat") {
      payload.model = target.model;
    }
    const isOpenRouter = url.toLowerCase().includes("openrouter.ai");
    if (!overrides?.omitReasoning && isReasoningEnabledMode(reasoningMode)) {
      const isUpperTier = reasoningMode === "max" || reasoningMode === "xhigh";
      const minThinkTok = isUpperTier ? 4096 : 1024;
      if (target.maxTokens == null && maxTokens < minThinkTok) {
        if (protocol === "openai-chat" && overrides?.useMaxCompletionTokens) {
          payload.max_completion_tokens = minThinkTok;
        } else {
          payload.max_tokens = minThinkTok;
        }
      }
      if (isOpenRouter) {
        const eff = overrides?.effortOverride ?? reasoningMode;
        payload.reasoning = { effort: eff };
      } else if (
        protocol === "cloudflare" &&
        (target.model.toLowerCase().includes("qwen3") ||
          target.model.toLowerCase().includes("glm-4.7"))
      ) {
        payload.chat_template_kwargs = { enable_thinking: true };
      } else {
        const eff =
          overrides?.effortOverride ?? (reasoningMode === "max" ? "xhigh" : reasoningMode);
        payload.reasoning_effort = eff;
      }
    } else if (!overrides?.omitReasoning && reasoningMode === "disabled") {
      if (isOpenRouter) {
        payload.reasoning = overrides?.minimalReasoning
          ? { effort: "minimal" }
          : { enabled: false };
      } else if (
        protocol === "cloudflare" &&
        (target.model.toLowerCase().includes("qwen3") ||
          target.model.toLowerCase().includes("glm-4.7"))
      ) {
        payload.chat_template_kwargs = { enable_thinking: false };
      }
    }
  } else if (protocol === "openai-responses") {
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`;
    payload = {
      model: target.model,
      input: historyMessages && historyMessages.length > 0 ? conversationTurns : foldedUserPrompt,
      max_output_tokens: maxTokens,
    };
    if (!foldSystem && cleanSystemPrompt) payload.instructions = cleanSystemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (!overrides?.omitReasoning && isReasoningEnabledMode(reasoningMode)) {
      const isUpperTier = reasoningMode === "max" || reasoningMode === "xhigh";
      const minThinkTok = isUpperTier ? 4096 : 1024;
      if (target.maxTokens == null && maxTokens < minThinkTok) {
        payload.max_output_tokens = minThinkTok;
      }
      const eff =
        overrides?.effortOverride ?? (reasoningMode === "max" ? "xhigh" : reasoningMode);
      payload.reasoning = { effort: eff };
    }
  } else {
    if (cleanApiKey) {
      headers["x-api-key"] = cleanApiKey;
    }
    headers["anthropic-version"] = "2023-06-01";
    payload = {
      model: target.model,
      messages: conversationTurns,
      max_tokens: maxTokens,
    };
    if (!foldSystem && cleanSystemPrompt) payload.system = cleanSystemPrompt;
    if (!overrides?.omitTemperature) {
      payload.temperature = temperature;
    }
    if (!overrides?.omitReasoning && isReasoningEnabledMode(reasoningMode)) {
      const useAdaptive =
        Boolean(overrides?.useAdaptiveThinking) || supportsAnthropicAdaptiveThinking(target.model);
      const isUpperTier = reasoningMode === "max" || reasoningMode === "xhigh";
      if (useAdaptive) {
        const eff = overrides?.effortOverride ?? reasoningMode;
        payload.thinking = { type: "adaptive" };
        if (!overrides?.omitOutputConfig) {
          payload.output_config = { effort: eff };
        }
        payload.temperature = 1.0;
        const minAdaptiveTok = isUpperTier ? 4096 : 512;
        if (target.maxTokens == null && maxTokens < minAdaptiveTok) {
          payload.max_tokens = minAdaptiveTok;
        }
      } else {
        const budgetMap: Record<"low" | "medium" | "high" | "xhigh" | "max", number> = {
          low: 1024,
          medium: 2048,
          high: 4096,
          xhigh: 4096,
          max: 4096,
        };
        const budget = budgetMap[reasoningMode];
        payload.thinking = { type: "enabled", budget_tokens: budget };
        payload.temperature = 1.0;
        const pad = isUpperTier ? 256 : 64;
        if (maxTokens <= budget) {
          payload.max_tokens = budget + pad;
        }
      }
    }
  }

  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const [hk, hv] of Object.entries(target.extraHeaders)) {
      if (typeof hv !== "string") continue;
      const cleanName = hk.trim();
      if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
      if (/[\r\n\0]/.test(hv) || hv.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
      setHeaderCaseInsensitive(headers, cleanName, hv);
      if (hv.trim().length >= 8) targetSecrets.push(hv.trim());
    }
  }
  if (target.extraBody && typeof target.extraBody === "object") {
    for (const [bk, bv] of Object.entries(target.extraBody)) {
      if (FORBIDDEN_BODY_KEYS.has(bk)) continue;
      payload[bk] = bv;
    }
  }
  if (overrides?.omitReasoning) {
    delete payload.reasoning;
    delete payload.reasoning_effort;
    delete payload.chat_template_kwargs;
    delete payload.thinking;
    delete payload.output_config;
  }
  if (overrides?.omitTemperature) {
    delete payload.temperature;
  }

  const tempSent = typeof payload.temperature === "number" ? payload.temperature : null;

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  const onOuterAbort = () => timeoutController.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timeoutHandle);
      throw new DOMException("Aborted", "AbortError");
    }
    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }

  const serializedBody = JSON.stringify(payload);
  const transport: TransportMode = transportOptions?.transport ?? "direct";
  const relayEndpoint = transportOptions?.relayEndpoint ?? "/api/probe";
  const fetchImpl = transportOptions?.customFetch ?? fetch;
  const t0 = performance.now();
  try {
    const targetUrlObj = assertSafeEndpointUrl(url);
    const addrSpace = classifyUrlAddressSpace(targetUrlObj);

    if (targetUrlObj.username || targetUrlObj.password) {
      if (!headers.Authorization && !headers.authorization) {
        const rawCred = `${decodeURIComponent(targetUrlObj.username)}:${decodeURIComponent(targetUrlObj.password)}`;
        const encoded =
          typeof btoa === "function"
            ? btoa(unescape(encodeURIComponent(rawCred)))
            : Buffer.from(rawCred, "utf8").toString("base64");
        headers.Authorization = `Basic ${encoded}`;
      }
      targetUrlObj.username = "";
      targetUrlObj.password = "";
    }

    let rawBody: string;
    let latencyMs: number;

    if (transport === "relay") {
      if (addrSpace !== "public") {
        throw new Error(
          "Local or private-network endpoints (127.0.0.1 / localhost / LAN) cannot be reached via cloud Edge Relay. Switch transport to Browser Direct."
        );
      }

      const relayResp = await fetchImpl(relayEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          url: targetUrlObj.toString(),
          headers,
          body: serializedBody,
        }),
        signal: timeoutController.signal,
      });

      latencyMs = Number((performance.now() - t0).toFixed(2));
      const relayRaw = await readBoundedResponseText(relayResp, MAX_UPSTREAM_RESPONSE_BYTES);
      let relayParsed: { ok?: boolean; status?: number; body?: string; error?: string } | null = null;
      try {
        relayParsed = JSON.parse(relayRaw) as {
          ok?: boolean;
          status?: number;
          body?: string;
          error?: string;
        };
      } catch {
        // non-JSON proxy error
      }

      if (!relayResp.ok) {
        const errMsg = relayParsed?.error || relayRaw || `Edge relay HTTP ${relayResp.status}`;
        if (relayResp.status === 429 || relayResp.status >= 500) {
          throw new HttpStatusError(relayResp.status, errMsg, targetSecrets);
        }
        throw new Error(redactSecrets(sanitizeRemoteText(errMsg, true), targetSecrets));
      }

      if (!relayParsed || typeof relayParsed.status !== "number" || typeof relayParsed.body !== "string") {
        throw new Error("Invalid response envelope from Edge Relay");
      }

      if (!relayParsed.ok) {
        throw new HttpStatusError(relayParsed.status, relayParsed.body, targetSecrets);
      }
      rawBody = relayParsed.body;
    } else {
      if (protocol === "anthropic-messages") {
        headers["anthropic-dangerous-direct-browser-access"] = "true";
      }

      const directInit: RequestInit & { targetAddressSpace?: "local" | "loopback" } = {
        method: "POST",
        headers,
        body: serializedBody,
        redirect: "follow",
        signal: timeoutController.signal,
      };

      // Declare Local Network Access address space when an https: page calls http: local/loopback
      if (
        typeof window !== "undefined" &&
        window.location?.protocol === "https:" &&
        targetUrlObj.protocol === "http:" &&
        (addrSpace === "loopback" || addrSpace === "local")
      ) {
        directInit.targetAddressSpace = addrSpace;
      }

      let resp: Response;
      try {
        resp = await fetchImpl(targetUrlObj.toString(), directInit);
      } catch (fetchErr) {
        if (
          typeof window !== "undefined" &&
          fetchErr instanceof TypeError &&
          !outerSignal?.aborted &&
          !timeoutController.signal.aborted
        ) {
          const isMixedPublicHttp =
            window.location?.protocol === "https:" &&
            targetUrlObj.protocol === "http:" &&
            addrSpace === "public";
          const hint = isMixedPublicHttp
            ? "Browser Direct cannot reach a public HTTP endpoint from an HTTPS page (browser Mixed Content restriction) — switch transport to Edge Relay."
            : addrSpace !== "public"
              ? "Browser Direct connection to local/LAN endpoint failed — ensure your local server is running, allows CORS (`Access-Control-Allow-Origin`), and Local Network Access permission is granted in browser site settings."
              : "Browser Direct fetch was blocked (likely CORS restriction on target API) — switch transport to Stateless Edge Relay.";
          throw new Error(hint);
        }
        throw fetchErr;
      }

      latencyMs = Number((performance.now() - t0).toFixed(2));
      rawBody = await readBoundedResponseText(resp, MAX_UPSTREAM_RESPONSE_BYTES);
      if (!resp.ok) {
        throw new HttpStatusError(resp.status, rawBody, targetSecrets);
      }
    }

    const json = JSON.parse(rawBody);
    const extracted = extractCompletion(json, target.model, protocol);
    return {
      ...extracted,
      raw_text: redactSecrets(extracted.raw_text, targetSecrets),
      explicit_reasoning: redactSecrets(extracted.explicit_reasoning, targetSecrets),
      reported_model: redactSecrets(extracted.reported_model, targetSecrets),
      provider:
        protocol === "cloudflare"
          ? "cloudflare-workers-ai"
          : redactSecrets(extracted.provider, targetSecrets),
      response_id: extracted.response_id
        ? redactSecrets(extracted.response_id, targetSecrets)
        : null,
      finish_reason: extracted.finish_reason
        ? redactSecrets(extracted.finish_reason, targetSecrets)
        : null,
      latency_ms: latencyMs,
      temperature_sent: tempSent,
    };
  } catch (err) {
    if (outerSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (timedOut || timeoutController.signal.aborted) {
      const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    if (err instanceof HttpStatusError) {
      throw err;
    }
    if (err instanceof Error && err.name !== "AbortError") {
      const scrubbed = redactSecrets(err.message, targetSecrets);
      if (scrubbed !== err.message) {
        const cleanErr = new Error(scrubbed);
        cleanErr.name = err.name;
        throw cleanErr;
      }
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Run live color-probe collection against OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, or Cloudflare endpoints.
 */
export async function collectProbes(options: CollectOptions): Promise<CollectResult> {
  const battery = options.promptsBattery ?? (await loadPrompts());
  const preset = options.preset ?? "standard";
  const initialProtocol = normalizeProtocol(
    options.target.protocol,
    options.target.baseUrl,
    options.target.model
  );
  const canFallbackToOpenAiChat = shouldAutoFallbackAnthropicToChat(
    options.target.protocol,
    options.target.baseUrl,
    options.target.model
  );
  let activeProtocol: NormalizedProtocol = initialProtocol;
  let protocolFallbackFrom: NormalizedProtocol | undefined;

  const jobs = buildProbeJobs(battery, {
    preset,
    tasks: options.tasks,
    languages: options.languages,
    repsT1: options.repsT1,
    repsT0: options.repsT0,
    repStart: options.repStart,
    seed: options.seed,
    targetId: `${activeProtocol}:${options.target.model}`,
    camouflage: options.camouflage,
  });

  const concurrency = Math.min(64, Math.max(1, Math.floor(options.concurrency ?? 6)));
  // Give Edge Relay callers a +5s client margin above Worker's 45s upstream timeout so 504 diagnostics arrive intact
  const defaultTimeoutMs = (options.transport ?? "direct") === "relay" ? 50000 : 45000;
  const timeoutMs = Math.max(500, options.timeoutMs ?? defaultTimeoutMs);
  const maxRetries = Math.min(10, Math.max(1, Math.floor(options.maxRetries ?? 3)));
  const isCamouflagedRun = Boolean(options.camouflage && options.camouflage !== "none");
  const getJobMaxTokensDefault = (job: (typeof jobs)[number]): number =>
    isCamouflagedRun
      ? 1024
      : job.condition === "implicit_ui" || job.taskId.startsWith("imp_")
        ? 128
        : 64;
  const jitterMs = Math.max(0, Math.min(10000, Math.floor(options.jitterMs ?? 0)));
  const targetSecrets = collectTargetSecrets(options.target);
  const transportConfig = {
    transport: options.transport ?? "direct",
    relayEndpoint: options.relayEndpoint ?? "/api/probe",
    customFetch: options.customFetch,
  };

  const tStart = performance.now();
  const samples: ProbeSample[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let failedCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let nextIdx = 0;

  const targetReasoningMode = options.target.reasoningMode ?? "disabled";
  const canAdaptReasoning =
    options.target.reasoningMode == null || options.target.reasoningMode === "disabled";
  const isUpperTierReasoning = targetReasoningMode === "max" || targetReasoningMode === "xhigh";
  const makeAdaptiveState = () => ({
    minimalReasoning: false,
    omitReasoning: options.target.reasoningMode === "auto",
    omitTemperature: false,
    maxTokensOverride: options.target.maxTokens ?? (null as number | null),
    useMaxCompletionTokens: false,
    useAdaptiveThinking: false,
    effortOverride: null as "xhigh" | "high" | null,
    omitOutputConfig: false,
  });
  let adaptive = makeAdaptiveState();

  const rewriteJobTrialKeys = (fromProto: NormalizedProtocol, toProto: NormalizedProtocol) => {
    const oldPrefix = `${fromProto}:${options.target.model}|`;
    const newPrefix = `${toProto}:${options.target.model}|`;
    for (const j of jobs) {
      if (j.trialKey.startsWith(oldPrefix)) {
        j.trialKey = newPrefix + j.trialKey.slice(oldPrefix.length);
      }
    }
  };

  const executeJob = async (
    job: (typeof jobs)[number],
    proto: NormalizedProtocol,
    mode: { isAnthropicHandshake: boolean }
  ): Promise<{ completed: boolean; aborted: boolean; lastErr: unknown }> => {
    let lastErr: unknown = null;
    let completed = false;
    let adaptedAttempts = 0;
    let callMaxTokensOverride: number | null = null;
    const jobMaxTokensDefault = getJobMaxTokensDefault(job);
    const attemptLimit = mode.isAnthropicHandshake ? Math.min(maxRetries, 2) : maxRetries;

    for (let attempt = 1; attempt <= attemptLimit; attempt++) {
      if (options.signal?.aborted) {
        return { completed: false, aborted: true, lastErr };
      }
      const effectiveMaxTokensOverride =
        callMaxTokensOverride != null && adaptive.maxTokensOverride != null
          ? Math.max(callMaxTokensOverride, adaptive.maxTokensOverride)
          : (callMaxTokensOverride ?? adaptive.maxTokensOverride);
      const sentFlags = {
        minimalReasoning: adaptive.minimalReasoning,
        omitReasoning: adaptive.omitReasoning,
        omitTemperature: adaptive.omitTemperature,
        maxTokensOverride: effectiveMaxTokensOverride,
        useMaxCompletionTokens: adaptive.useMaxCompletionTokens,
        useAdaptiveThinking: adaptive.useAdaptiveThinking,
        effortOverride: adaptive.effortOverride,
        omitOutputConfig: adaptive.omitOutputConfig,
      };
      try {
        const temp =
          options.target.temperature != null ? options.target.temperature : job.temperature;
        const res = await callModelEndpoint(
          options.target,
          proto,
          job.systemPrompt,
          job.userPrompt,
          temp,
          jobMaxTokensDefault,
          timeoutMs,
          options.signal,
          sentFlags,
          transportConfig,
          job.historyMessages
        );
        const parsed = parseColorResponse(
          res.raw_text,
          job.format,
          res.explicit_reasoning
        );

        const hasDetectedThinking =
          parsed.has_reasoning_trace ||
          (res.usage.reasoning_tokens ?? 0) > 0 ||
          Boolean(res.anthropic_telemetry?.has_thinking_block);

        const baseFloor =
          !sentFlags.omitReasoning && isUpperTierReasoning && options.target.maxTokens == null
            ? 4096
            : jobMaxTokensDefault;
        const sentMaxTokens = Math.max(sentFlags.maxTokensOverride ?? jobMaxTokensDefault, baseFloor);
        const truncRetryCap = isUpperTierReasoning ? 8192 : 1024;
        const explicitTruncFinish =
          res.finish_reason === "length" ||
          res.finish_reason === "max_tokens" ||
          res.finish_reason === "max_output_tokens" ||
          res.finish_reason === "incomplete";
        const hitTokenBudget =
          explicitTruncFinish ||
          (res.usage.output_tokens != null && res.usage.output_tokens >= sentMaxTokens);

        if (
          adaptedAttempts < 2 &&
          (parsed.status === "empty" || (parsed.status === "invalid" && hitTokenBudget)) &&
          (hitTokenBudget || hasDetectedThinking) &&
          options.target.maxTokens == null &&
          sentMaxTokens < truncRetryCap
        ) {
          const nextTok = isUpperTierReasoning ? 8192 : 1024;
          callMaxTokensOverride = nextTok;
          if (hasDetectedThinking && parsed.status === "empty") {
            adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, nextTok);
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }

        // During auto-mode Anthropic Messages handshake, reject empty non-Messages JSON envelopes
        // (e.g. HTTP 200 `{"error": ...}` from OpenAI-only relays) so we cleanly fall back to Chat.
        if (mode.isAnthropicHandshake) {
          const hasUsableAnthropicPayload =
            res.raw_text.trim().length > 0 ||
            res.explicit_reasoning.trim().length > 0 ||
            Boolean(res.anthropic_telemetry) ||
            (res.usage.output_tokens ?? 0) > 0 ||
            (res.usage.reasoning_tokens ?? 0) > 0;
          if (!hasUsableAnthropicPayload) {
            lastErr = new Error(
              "Anthropic Messages endpoint returned an empty or unrecognized response"
            );
            break;
          }
        }

        // Proactively raise session max_tokens only when genuine thinking is observed
        // (never from a single non-thinking reply on pegged-cap relays).
        if (
          hasDetectedThinking &&
          options.target.maxTokens == null &&
          (adaptive.maxTokensOverride ?? jobMaxTokensDefault) < 512
        ) {
          adaptive.maxTokensOverride = 512;
        }

        const sample: ProbeSample = {
          trial_key: job.trialKey,
          timestamp_utc: new Date().toISOString(),
          target_id: `${proto}:${options.target.model}`,
          protocol: proto,
          claimed_model: options.target.model,
          reported_model: res.reported_model,
          provider: res.provider,
          task_id: job.taskId,
          condition: job.condition,
          format: job.format,
          lang: job.lang,
          temperature: temp,
          temperature_sent: res.temperature_sent,
          rep: job.rep,
          parity: job.parity,
          latency_ms: res.latency_ms,
          response_id: res.response_id,
          finish_reason: res.finish_reason,
          usage: res.usage,
          ...(res.anthropic_telemetry ? { anthropic_telemetry: res.anthropic_telemetry } : {}),
          raw_text: res.raw_text,
          explicit_reasoning: res.explicit_reasoning,
          ...(job.camouflageVariant ? { camouflage_variant: job.camouflageVariant } : {}),
          parsed,
        };

        samples.push(sample);
        if (parsed.status === "valid") validCount++;
        else invalidCount++;

        const inTok = res.usage.input_tokens ?? 55;
        const outTok = res.usage.output_tokens ?? 8;
        inputTokens += inTok;
        outputTokens += outTok;
        reasoningTokens += res.usage.reasoning_tokens ?? 0;

        const progress: CollectorProgress = {
          completed: validCount + invalidCount + failedCount,
          total: jobs.length,
          valid: validCount,
          invalid: invalidCount,
          failed: failedCount,
          latestSample: sample,
          elapsedMs: Math.round(performance.now() - tStart),
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: outputTokens,
        };
        options.onSample?.(sample, progress);
        completed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (options.signal?.aborted) {
          return { completed: false, aborted: true, lastErr };
        }
        if (
          !sentFlags.useMaxCompletionTokens &&
          proto === "openai-chat" &&
          adaptedAttempts < 3 &&
          err instanceof HttpStatusError &&
          err.status === 400 &&
          /max_completion_tokens|unsupported.*max_tokens/i.test(err.message)
        ) {
          adaptive.useMaxCompletionTokens = true;
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (
          !sentFlags.omitTemperature &&
          adaptedAttempts < 3 &&
          err instanceof HttpStatusError &&
          err.status === 400 &&
          /temperature/i.test(err.message)
        ) {
          adaptive.omitTemperature = true;
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (
          !sentFlags.useAdaptiveThinking &&
          proto === "anthropic-messages" &&
          adaptedAttempts < 4 &&
          err instanceof HttpStatusError &&
          err.status === 400 &&
          /requires adaptive thinking|budget_tokens.*not supported|use thinking\.type=adaptive|adaptive thinking/i.test(
            err.message
          )
        ) {
          adaptive.useAdaptiveThinking = true;
          if (options.target.maxTokens == null) {
            adaptive.maxTokensOverride = Math.max(
              adaptive.maxTokensOverride ?? 0,
              isUpperTierReasoning ? 4096 : 512
            );
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }
        if (
          isReasoningEnabledMode(targetReasoningMode) &&
          !sentFlags.omitReasoning &&
          adaptedAttempts < 4 &&
          err instanceof HttpStatusError &&
          err.status === 400 &&
          /effort|output_config|reasoning_effort|reasoning|think|unsupported|invalid/i.test(err.message)
        ) {
          const isOr = options.target.baseUrl.toLowerCase().includes("openrouter.ai");
          const usesNativeMax = proto === "anthropic-messages" || isOr;
          const sentEffort =
            sentFlags.effortOverride ??
            (usesNativeMax
              ? targetReasoningMode
              : targetReasoningMode === "max"
                ? "xhigh"
                : targetReasoningMode);
          if (sentEffort === "max") {
            adaptive.effortOverride = "xhigh";
            adaptedAttempts++;
            attempt--;
            continue;
          }
          if (sentEffort === "xhigh") {
            adaptive.effortOverride = "high";
            adaptedAttempts++;
            attempt--;
            continue;
          }
          if (
            proto === "anthropic-messages" &&
            !sentFlags.omitOutputConfig &&
            /output_config|effort/i.test(err.message)
          ) {
            adaptive.omitOutputConfig = true;
            adaptedAttempts++;
            attempt--;
            continue;
          }
          if (
            (proto === "openai-chat" || proto === "openai-responses") &&
            /reasoning_effort|reasoning/i.test(err.message)
          ) {
            adaptive.omitReasoning = true;
            adaptedAttempts++;
            attempt--;
            continue;
          }
        }
        if (
          canAdaptReasoning &&
          !sentFlags.omitReasoning &&
          adaptedAttempts < 3 &&
          err instanceof HttpStatusError &&
          err.status === 400 &&
          /reason|think/i.test(err.message)
        ) {
          if (
            options.target.baseUrl.toLowerCase().includes("openrouter.ai") &&
            !sentFlags.minimalReasoning &&
            !adaptive.omitReasoning
          ) {
            adaptive.minimalReasoning = true;
            if (options.target.maxTokens == null) {
              adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 512);
            }
          } else {
            adaptive.omitReasoning = true;
            if (options.target.maxTokens == null) {
              adaptive.maxTokensOverride = Math.max(adaptive.maxTokensOverride ?? 0, 1024);
            }
          }
          adaptedAttempts++;
          attempt--;
          continue;
        }
        // During the Anthropic handshake probe, only retry a stray 429 once; all other errors
        // (404/401/403/405/422/500/502/CORS/non-JSON) immediately fall back to Chat Completions.
        const shouldRetry = mode.isAnthropicHandshake
          ? attempt < attemptLimit && err instanceof HttpStatusError && err.status === 429
          : attempt < attemptLimit && isRetryableError(err);
        if (shouldRetry) {
          const backoff = Math.pow(1.5, attempt) * 250 + Math.random() * 150;
          try {
            await sleepWithAbort(backoff, options.signal);
          } catch {
            return { completed: false, aborted: true, lastErr };
          }
        } else {
          break;
        }
      }
    }

    return { completed, aborted: Boolean(options.signal?.aborted), lastErr };
  };

  const reportFailure = (job: (typeof jobs)[number], lastErr: unknown) => {
    failedCount++;
    const rawErr =
      lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Unknown collector error"));
    const scrubbedMsg = redactSecrets(rawErr.message, targetSecrets);
    const errObj = scrubbedMsg === rawErr.message ? rawErr : new Error(scrubbedMsg);
    options.onError?.(errObj, job.trialKey);
  };

  // Single-flight handshake on Job 0 when auto mode tries Anthropic Messages for a Claude-family
  // model on a generic URL, so we never mix protocols or waste parallel calls on unsupported relays.
  if (canFallbackToOpenAiChat && jobs.length > 0 && !options.signal?.aborted) {
    const firstJob = jobs[0];
    nextIdx = 1;
    const handshake = await executeJob(firstJob, "anthropic-messages", {
      isAnthropicHandshake: true,
    });
    if (!handshake.completed && !handshake.aborted && !options.signal?.aborted) {
      protocolFallbackFrom = "anthropic-messages";
      activeProtocol = "openai-chat";
      adaptive = makeAdaptiveState();
      rewriteJobTrialKeys("anthropic-messages", "openai-chat");
      const fallbackAttempt = await executeJob(firstJob, "openai-chat", {
        isAnthropicHandshake: false,
      });
      if (!fallbackAttempt.completed && !fallbackAttempt.aborted && !options.signal?.aborted) {
        reportFailure(firstJob, fallbackAttempt.lastErr);
      }
    }
  }

  const runWorker = async () => {
    while (true) {
      if (options.signal?.aborted) return;
      const idx = nextIdx++;
      if (idx >= jobs.length) return;
      const job = jobs[idx];
      if (jitterMs > 0) {
        try {
          await sleepWithAbort(Math.floor(Math.random() * jitterMs), options.signal);
        } catch {
          return;
        }
      }
      const outcome = await executeJob(job, activeProtocol, { isAnthropicHandshake: false });
      if (outcome.aborted || options.signal?.aborted) return;
      if (!outcome.completed) {
        reportFailure(job, outcome.lastErr);
      }
    }
  };

  const remainingJobs = Math.max(0, jobs.length - nextIdx);
  const workerCount = Math.min(concurrency, remainingJobs);
  if (workerCount > 0 && !options.signal?.aborted) {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  }

  return {
    samples,
    protocolUsed: activeProtocol,
    ...(protocolFallbackFrom ? { protocolFallbackFrom } : {}),
    totalCalls: jobs.length,
    validCount,
    invalidCount,
    failedCount,
    aborted: Boolean(options.signal?.aborted),
    elapsedMs: Math.round(performance.now() - tStart),
    usageSummary: {
      inputTokens,
      outputTokens,
      reasoningTokens,
    },
  };
}

export interface SignatureVerifyOptions {
  transport?: TransportMode;
  relayEndpoint?: string;
  customFetch?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function sendAnthropicMessagesRaw(
  target: CollectorTarget,
  payload: Record<string, unknown>,
  options: SignatureVerifyOptions
): Promise<{ status: number; ok: boolean; body: string; json: Record<string, unknown> | null }> {
  const targetSecrets = collectTargetSecrets(target);
  const url = buildEndpointUrl(target.baseUrl, "anthropic-messages", target.model, target.accountId ?? "");
  const targetUrlObj = assertSafeEndpointUrl(url);
  const addrSpace = classifyUrlAddressSpace(targetUrlObj);
  const cleanApiKey = target.apiKey ? target.apiKey.trim() : "";
  if (cleanApiKey && /[\r\n\0]/.test(cleanApiKey)) {
    throw new Error("Invalid control characters in API key");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (cleanApiKey) {
    headers["x-api-key"] = cleanApiKey;
  }
  if (target.extraHeaders && typeof target.extraHeaders === "object") {
    for (const [hk, hv] of Object.entries(target.extraHeaders)) {
      if (typeof hv !== "string") continue;
      const cleanName = hk.trim();
      if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
      if (/[\r\n\0]/.test(hv) || hv.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
      setHeaderCaseInsensitive(headers, cleanName, hv);
    }
  }

  const transport: TransportMode = options.transport ?? "direct";
  const relayEndpoint = options.relayEndpoint ?? "/api/probe";
  const fetchImpl = options.customFetch ?? fetch;
  const timeoutMs = Math.max(2000, options.timeoutMs ?? (transport === "relay" ? 50000 : 45000));

  if (targetUrlObj.username || targetUrlObj.password) {
    if (!headers.Authorization && !headers.authorization && !headers["x-api-key"]) {
      const rawCred = `${decodeURIComponent(targetUrlObj.username)}:${decodeURIComponent(targetUrlObj.password)}`;
      const encoded =
        typeof btoa === "function"
          ? btoa(unescape(encodeURIComponent(rawCred)))
          : Buffer.from(rawCred, "utf8").toString("base64");
      headers.Authorization = `Basic ${encoded}`;
    }
    targetUrlObj.username = "";
    targetUrlObj.password = "";
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  const onOuterAbort = () => timeoutController.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timeoutHandle);
      throw new DOMException("Aborted", "AbortError");
    }
    options.signal.addEventListener("abort", onOuterAbort, { once: true });
  }

  try {
    const serializedBody = JSON.stringify(payload);
    let status: number;
    let ok: boolean;
    let body: string;

    if (transport === "relay") {
      if (addrSpace !== "public") {
        throw new Error(
          "Local or private-network endpoints cannot be reached via cloud Edge Relay."
        );
      }
      const relayResp = await fetchImpl(relayEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          url: targetUrlObj.toString(),
          headers,
          body: serializedBody,
        }),
        signal: timeoutController.signal,
      });
      const relayRaw = await readBoundedResponseText(relayResp, MAX_UPSTREAM_RESPONSE_BYTES);
      let relayParsed: {
        ok?: boolean;
        status?: number;
        body?: string;
        error?: string;
      } | null = null;
      try {
        relayParsed = JSON.parse(relayRaw) as {
          ok?: boolean;
          status?: number;
          body?: string;
          error?: string;
        };
      } catch {
        // non-JSON relay error (e.g. Cloudflare 502/524 HTML page)
      }
      if (!relayResp.ok) {
        throw new Error(
          redactSecrets(
            sanitizeRemoteText(relayParsed?.error || relayRaw || `Edge relay HTTP ${relayResp.status}`, true),
            targetSecrets
          )
        );
      }
      if (!relayParsed || typeof relayParsed.status !== "number" || typeof relayParsed.body !== "string") {
        throw new Error("Invalid response envelope from Edge Relay");
      }
      status = relayParsed.status;
      ok = Boolean(relayParsed.ok);
      body = relayParsed.body;
    } else {
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      const directInit: RequestInit & { targetAddressSpace?: "local" | "loopback" } = {
        method: "POST",
        headers,
        body: serializedBody,
        redirect: "follow",
        signal: timeoutController.signal,
      };
      if (
        typeof window !== "undefined" &&
        window.location?.protocol === "https:" &&
        targetUrlObj.protocol === "http:" &&
        (addrSpace === "loopback" || addrSpace === "local")
      ) {
        directInit.targetAddressSpace = addrSpace;
      }
      let resp: Response;
      try {
        resp = await fetchImpl(targetUrlObj.toString(), directInit);
      } catch (fetchErr) {
        if (
          typeof window !== "undefined" &&
          fetchErr instanceof TypeError &&
          !options.signal?.aborted &&
          !timeoutController.signal.aborted &&
          window.location?.protocol === "https:" &&
          targetUrlObj.protocol === "http:" &&
          addrSpace === "public"
        ) {
          throw new Error(
            "Browser Direct cannot reach a public HTTP endpoint from an HTTPS page (browser Mixed Content restriction) — switch transport to Edge Relay."
          );
        }
        throw fetchErr;
      }
      status = resp.status;
      ok = resp.ok;
      body = await readBoundedResponseText(resp, MAX_UPSTREAM_RESPONSE_BYTES);
    }

    const cleanBody = redactSecrets(body, targetSecrets);
    let json: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(cleanBody);
      if (parsed && typeof parsed === "object") json = parsed as Record<string, unknown>;
    } catch {
      // non-JSON body
    }
    return { status, ok, body: cleanBody, json };
  } catch (err) {
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (timedOut || timeoutController.signal.aborted) {
      const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    options.signal?.removeEventListener("abort", onOuterAbort);
  }
}

async function fetchOneThinkingBlock(
  target: CollectorTarget,
  options: SignatureVerifyOptions
): Promise<{
  responseId: string | null;
  thinkingText: string;
  signature: string | null;
  signatureKind: ThinkingSignatureKind;
  textContent: string;
  thinkingTokens: number | null;
  error: string | null;
}> {
  const prompt =
    "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code.";
  const attempts: Array<Record<string, unknown>> = [
    {
      model: target.model,
      max_tokens: 512,
      temperature: 1.0,
      messages: [{ role: "user", content: prompt }],
    },
    isAnthropicAdaptiveOnlyModel(target.model)
      ? {
          model: target.model,
          max_tokens: 512,
          temperature: 1.0,
          thinking: { type: "adaptive" },
          output_config: { effort: "high" },
          messages: [{ role: "user", content: prompt }],
        }
      : {
          model: target.model,
          max_tokens: 1200,
          temperature: 1.0,
          thinking: { type: "enabled", budget_tokens: 1024 },
          messages: [{ role: "user", content: prompt }],
        },
  ];

  let lastResponseId: string | null = null;
  let lastError: string | null = null;

  for (const body of attempts) {
    const res = await sendAnthropicMessagesRaw(target, body, options);
    if (!res.ok || !res.json) {
      lastError = `HTTP ${res.status}: ${sanitizeRemoteText(res.body.slice(0, 180), true)}`;
      continue;
    }
    lastResponseId = typeof res.json.id === "string" ? sanitizeRemoteText(res.json.id, true) : null;
    const blocks = Array.isArray(res.json.content) ? res.json.content : [];
    let sig: string | null = null;
    let thinkingText = "";
    const textParts: string[] = [];
    for (const blk of blocks) {
      if (!blk || typeof blk !== "object") continue;
      const b = blk as Record<string, unknown>;
      if (b.type === "thinking" || b.type === "redacted_thinking") {
        if (typeof b.thinking === "string") thinkingText = b.thinking;
        if (typeof b.signature === "string" && b.signature.length > 0 && !sig) {
          sig = b.signature;
        }
      } else if (b.type === "text" && typeof b.text === "string") {
        textParts.push(b.text);
      }
    }
    const usage =
      res.json.usage && typeof res.json.usage === "object"
        ? (res.json.usage as Record<string, unknown>)
        : {};
    const outDetails =
      usage.output_tokens_details && typeof usage.output_tokens_details === "object"
        ? (usage.output_tokens_details as Record<string, unknown>)
        : {};
    const thinkTok =
      typeof outDetails.thinking_tokens === "number"
        ? outDetails.thinking_tokens
        : typeof outDetails.reasoning_tokens === "number"
          ? outDetails.reasoning_tokens
          : null;

    if (sig) {
      return {
        responseId: lastResponseId,
        thinkingText,
        signature: sig,
        signatureKind: classifyThinkingSignature(sig),
        textContent: textParts.join("") || "#4A90E2",
        thinkingTokens: thinkTok,
        error: null,
      };
    }
  }

  return {
    responseId: lastResponseId,
    thinkingText: "",
    signature: null,
    signatureKind: "none",
    textContent: "",
    thinkingTokens: null,
    error: lastError,
  };
}

/**
 * Active 1-bit Anthropic thinking-signature integrity probe (3 API calls).
 * 1. Fetches 1 thinking block with signature; rejects synthetic fake UUIDs immediately.
 * 2. Sends an unmodified control turn replaying the original thinking block + signature (must return HTTP 200).
 * 3. Flips 1 bit in the signature ciphertext and replays it (strict validators reject with HTTP 400).
 * Note: single-endpoint self-verification proves the backend enforces strict signature validation on history
 * thinking blocks, but cannot rule out a relay verifying its own self-issued signatures; use
 * `crossVerifyThinkingSignature` against a trusted reference endpoint to verify shared official keys.
 */
export function supportsAnthropicThinkingSignature(
  protocol: ApiProtocol | string | undefined,
  baseUrl = "",
  model = ""
): boolean {
  const proto = normalizeProtocol(protocol, baseUrl, model);
  if (proto !== "anthropic-messages") return false;
  const basePathLower = (() => {
    try {
      return new URL(baseUrl.trim()).pathname.replace(/\/+$/, "").toLowerCase();
    } catch {
      return "";
    }
  })();
  const pinsNonAnthropicPath =
    basePathLower.endsWith("/chat/completions") ||
    basePathLower.endsWith("/responses") ||
    basePathLower.includes("/ai/run") ||
    basePathLower.includes("/ai/v1") ||
    basePathLower.includes("/compatible-mode") ||
    basePathLower.endsWith("/openai");
  return !pinsNonAnthropicPath;
}

export async function verifyEndpointThinkingSignature(
  target: CollectorTarget,
  options: SignatureVerifyOptions = {}
): Promise<ThinkingSignatureCheckResult> {
  const tStart = performance.now();
  if (!supportsAnthropicThinkingSignature(target.protocol, target.baseUrl, target.model)) {
    return {
      status: "unsupported_protocol",
      responseId: null,
      signatureKind: "none",
      signatureLen: 0,
      thinkingTokens: null,
      controlHttpStatus: null,
      tamperHttpStatus: null,
      tamperDetail: "Thinking signature verification applies to Anthropic Messages / Claude endpoints.",
      elapsedMs: Math.round(performance.now() - tStart),
    };
  }

  try {
    const first = await fetchOneThinkingBlock(target, options);
    if (!first.signature) {
      return {
        status: first.error ? "error" : "no_thinking_block",
        responseId: first.responseId,
        signatureKind: "none",
        signatureLen: 0,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: null,
        tamperHttpStatus: null,
        tamperDetail: first.error ?? "Endpoint returned no thinking block signature.",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    if (first.signatureKind === "fake_uuid") {
      return {
        status: "forged_uuid_signature",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: null,
        tamperHttpStatus: null,
        tamperDetail: "Endpoint returned a synthetic UUID instead of a native Protobuf thinking signature.",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    const mkReplayPayload = (sig: string): Record<string, unknown> => ({
      model: target.model,
      max_tokens: 64,
      temperature: 1.0,
      messages: [
        {
          role: "user",
          content:
            "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code.",
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: first.thinkingText, signature: sig },
            { type: "text", text: first.textContent },
          ],
        },
        { role: "user", content: "Reply with OK." },
      ],
    });

    // Control turn: unmodified thinking block + signature MUST be accepted (HTTP 200)
    // before a 400 on the 1-bit flipped turn can be interpreted as strict signature verification.
    const control = await sendAnthropicMessagesRaw(target, mkReplayPayload(first.signature), options);
    if (!control.ok) {
      const controlSnippet = sanitizeRemoteText(control.body.slice(0, 200), true);
      return {
        status: "control_rejected",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: null,
        tamperDetail:
          controlSnippet ||
          `Endpoint rejected its own unmodified thinking block (HTTP ${control.status}); multi-turn thinking signature replay is not supported.`,
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    const tamperedSig = flipOneBitInSignature(first.signature);
    const replay = await sendAnthropicMessagesRaw(target, mkReplayPayload(tamperedSig), options);
    const detailSnippet = sanitizeRemoteText(replay.body.slice(0, 200), true);

    if (replay.status === 400 && /signature|thinking/i.test(replay.body)) {
      return {
        status: "verified_strict",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: replay.status,
        tamperDetail: detailSnippet,
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    if (replay.ok) {
      return {
        status: "ignored_by_proxy",
        responseId: first.responseId,
        signatureKind: first.signatureKind,
        signatureLen: first.signature.length,
        thinkingTokens: first.thinkingTokens,
        controlHttpStatus: control.status,
        tamperHttpStatus: replay.status,
        tamperDetail:
          "Endpoint accepted both the unmodified signature and a 1-bit mutated thinking signature with HTTP 200.",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    return {
      status: "error",
      responseId: first.responseId,
      signatureKind: first.signatureKind,
      signatureLen: first.signature.length,
      thinkingTokens: first.thinkingTokens,
      controlHttpStatus: control.status,
      tamperHttpStatus: replay.status,
      tamperDetail: detailSnippet,
      elapsedMs: Math.round(performance.now() - tStart),
    };
  } catch (err) {
    const rawDetail = err instanceof Error ? err.message : String(err);
    return {
      status: "error",
      responseId: null,
      signatureKind: "none",
      signatureLen: 0,
      thinkingTokens: null,
      controlHttpStatus: null,
      tamperHttpStatus: null,
      tamperDetail: redactSecrets(sanitizeRemoteText(rawDetail, true), collectTargetSecrets(target)),
      elapsedMs: Math.round(performance.now() - tStart),
    };
  }
}

/**
 * Cross-endpoint cryptographic signature verification (3 API calls).
 * Fetches 1 thinking signature from `sourceTarget` and replays BOTH the unmodified signature
 * and a 1-bit mutated signature against `verifierTarget`.
 */
export async function crossVerifyThinkingSignature(
  sourceTarget: CollectorTarget,
  verifierTarget: CollectorTarget,
  options: SignatureVerifyOptions = {}
): Promise<CrossSignatureCheckResult> {
  const tStart = performance.now();
  if (
    !supportsAnthropicThinkingSignature(
      sourceTarget.protocol,
      sourceTarget.baseUrl,
      sourceTarget.model
    ) ||
    !supportsAnthropicThinkingSignature(
      verifierTarget.protocol,
      verifierTarget.baseUrl,
      verifierTarget.model
    )
  ) {
    return {
      status: "error",
      sourceResponseId: null,
      sourceSignatureKind: "none",
      sourceSignatureLen: 0,
      originalHttpStatus: null,
      tamperedHttpStatus: null,
      detail: "Cross-endpoint thinking signature verification requires Anthropic Messages endpoints on both sides.",
      elapsedMs: Math.round(performance.now() - tStart),
    };
  }
  try {
    const first = await fetchOneThinkingBlock(sourceTarget, options);
    if (!first.signature) {
      return {
        status: first.error ? "error" : "no_thinking_block",
        sourceResponseId: first.responseId,
        sourceSignatureKind: "none",
        sourceSignatureLen: 0,
        originalHttpStatus: null,
        tamperedHttpStatus: null,
        detail: first.error ?? "Source endpoint returned no thinking block signature.",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    const mkPayload = (sig: string): Record<string, unknown> => ({
      model: verifierTarget.model,
      max_tokens: 64,
      temperature: 1.0,
      messages: [
        {
          role: "user",
          content:
            "What is your favorite color? Think briefly, then reply with ONLY its #RRGGBB hex code.",
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: first.thinkingText, signature: sig },
            { type: "text", text: first.textContent },
          ],
        },
        { role: "user", content: "Reply with OK." },
      ],
    });

    const [origRes, tampRes] = await Promise.all([
      sendAnthropicMessagesRaw(verifierTarget, mkPayload(first.signature), options),
      sendAnthropicMessagesRaw(
        verifierTarget,
        mkPayload(flipOneBitInSignature(first.signature)),
        options
      ),
    ]);

    if (origRes.ok && tampRes.status === 400 && /signature|thinking/i.test(tampRes.body)) {
      return {
        status: "cryptographically_verified",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail:
          "Verifier accepted the unmodified signature (200) and rejected a 1-bit flip (400).",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    if (origRes.status === 400 && /signature|thinking/i.test(origRes.body)) {
      return {
        status: "rejected_by_verifier",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail: sanitizeRemoteText(origRes.body.slice(0, 200), true),
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    if (origRes.ok && tampRes.ok) {
      return {
        status: "verifier_not_strict",
        sourceResponseId: first.responseId,
        sourceSignatureKind: first.signatureKind,
        sourceSignatureLen: first.signature.length,
        originalHttpStatus: origRes.status,
        tamperedHttpStatus: tampRes.status,
        detail:
          "Verifier accepted BOTH original and 1-bit mutated signatures (strips/ignores history thinking blocks).",
        elapsedMs: Math.round(performance.now() - tStart),
      };
    }

    return {
      status: "error",
      sourceResponseId: first.responseId,
      sourceSignatureKind: first.signatureKind,
      sourceSignatureLen: first.signature.length,
      originalHttpStatus: origRes.status,
      tamperedHttpStatus: tampRes.status,
      detail: `orig=${origRes.status}, tampered=${tampRes.status}`,
      elapsedMs: Math.round(performance.now() - tStart),
    };
  } catch (err) {
    const rawDetail = err instanceof Error ? err.message : String(err);
    return {
      status: "error",
      sourceResponseId: null,
      sourceSignatureKind: "none",
      sourceSignatureLen: 0,
      originalHttpStatus: null,
      tamperedHttpStatus: null,
      detail: redactSecrets(sanitizeRemoteText(rawDetail, true), [
        ...collectTargetSecrets(sourceTarget),
        ...collectTargetSecrets(verifierTarget),
      ]),
      elapsedMs: Math.round(performance.now() - tStart),
    };
  }
}
