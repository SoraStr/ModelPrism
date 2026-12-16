import {
  assertSafeEndpointUrl,
  autoBindClaimedModel,
  classifyUrlAddressSpace,
  collectHeaderSecrets,
  redactSecrets,
  sanitizeExtraHeaders,
  setHeaderCaseInsensitive,
} from "../../core/index.js";
import type { ReferenceModel, TransportMode } from "../../core/types.js";
import { getActiveProbeFetch } from "../api.js";
import type { LibraryModelSummary } from "../types.js";
import type { DiscoveredModelEntry, DiscoveredModelTier } from "./types.js";

const NON_CHAT_PATTERNS: readonly RegExp[] = [
  /embedding/i,
  /^text-embedding/i,
  /\bbge-/i,
  /\bwhisper\b/i,
  /\btts(?:-|$)/i,
  /\bdall-e/i,
  /\bmoderation/i,
  /\brerank/i,
  /\bflux\b/i,
  /\bcogview/i,
  /\bsora(?:-|$)/i,
  /\bgpt-image/i,
  /\btranscribe\b/i,
  /\brealtime\b/i,
  /\baudio-preview\b/i,
];

/**
 * Normalizes arbitrary LLM Base URLs into candidate `/models` endpoints (primary + fallback).
 */
export function buildModelsCandidateUrls(rawBaseUrl: string): string[] {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new Error("Endpoint Base URL cannot be empty");
  }
  const parsed = new URL(trimmed);
  let path = parsed.pathname.replace(/\/+$/, "");

  for (const suffix of ["/chat/completions", "/responses", "/messages", "/models"]) {
    if (path.toLowerCase().endsWith(suffix)) {
      path = path.slice(0, -suffix.length);
      break;
    }
  }

  const lowerPath = path.toLowerCase();
  const hasVersionOrRouterSuffix =
    /\/v\d+(?:beta\d*)?$/i.test(lowerPath) ||
    lowerPath.endsWith("/openai") ||
    lowerPath.endsWith("/ai/v1");

  const buildUrl = (targetPath: string): string => {
    const copy = new URL(parsed.toString());
    copy.username = "";
    copy.password = "";
    copy.pathname = targetPath;
    copy.search = parsed.search;
    copy.hash = "";
    return copy.toString();
  };

  const strippedVersionPath = path.replace(/\/v\d+(?:beta\d*)?$/i, "");
  const candidates = hasVersionOrRouterSuffix
    ? [buildUrl(`${path}/models`), buildUrl(`${strippedVersionPath}/models`)]
    : [buildUrl(`${path}/v1/models`), buildUrl(`${path}/models`)];

  return Array.from(new Set(candidates));
}

/**
 * Returns true when a model ID belongs to audio, image, embedding, or moderation utilities.
 */
export function isLikelyNonChatModel(modelId: string): boolean {
  const id = modelId.trim();
  if (!id) return true;
  return NON_CHAT_PATTERNS.some((re) => re.test(id));
}

/**
 * Extracts chat/completion model IDs from OpenAI `{ data }`, `{ models }`, or bare array payloads.
 */
export function parseModelsListResponse(rawBody: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new Error("Upstream /models response was not valid JSON");
  }

  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Array.isArray((parsed as { data?: unknown }).data)
        ? ((parsed as { data: unknown[] }).data)
        : Array.isArray((parsed as { models?: unknown }).models)
          ? ((parsed as { models: unknown[] }).models)
          : []
      : [];

  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of items) {
    let rawId = "";
    if (typeof item === "string") {
      rawId = item;
    } else if (item && typeof item === "object") {
      const obj = item as { id?: unknown; name?: unknown };
      if (typeof obj.id === "string") rawId = obj.id;
      else if (typeof obj.name === "string") rawId = obj.name;
    }
    const clean = rawId.trim().replace(/^models\//i, "");
    if (!clean || isLikelyNonChatModel(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

const TIER_ORDER: Record<DiscoveredModelTier, number> = {
  library_stealth: 0,
  library_standard: 1,
  blind: 2,
};

/**
 * Matches discovered endpoint model IDs against the HuePrint reference library
 * and ranks library + Stealth-capable models first.
 */
export function classifyDiscoveredModels(
  ids: readonly string[],
  libraryModels: readonly LibraryModelSummary[]
): DiscoveredModelEntry[] {
  const refDescriptors = libraryModels.map(
    (m) =>
      ({
        id: m.id,
        displayName: m.displayName,
        aliases: m.aliases,
        vendor: m.vendor,
        family: m.family,
        sublineage: m.sublineage,
        isSingleton: m.isSingleton,
        sources: m.sources,
        signatureSwatches: m.signatureSwatches,
        cellCount: m.cellCount,
        cells: {},
        ...(m.agentEnrollment ? { agentEnrollment: m.agentEnrollment } : {}),
      }) as unknown as ReferenceModel
  );
  const byId = new Map<string, LibraryModelSummary>();
  for (const m of libraryModels) {
    byId.set(m.id.toLowerCase(), m);
  }

  const entries: DiscoveredModelEntry[] = [];
  for (const rawId of ids) {
    const id = rawId.trim();
    if (!id) continue;
    const binding = autoBindClaimedModel(refDescriptors, id);
    const libHit = binding.claimedModelId
      ? byId.get(binding.claimedModelId.toLowerCase()) ?? null
      : null;
    const hasImplicitCanary = Boolean(libHit?.hasImplicitCanary);
    const tier: DiscoveredModelTier = libHit
      ? hasImplicitCanary
        ? "library_stealth"
        : "library_standard"
      : "blind";

    entries.push({
      id,
      tier,
      claimedModelId: libHit?.id ?? null,
      vendor: libHit?.vendor ?? null,
      displayName: libHit?.displayName ?? null,
      hasImplicitCanary,
      matchSource:
        binding.claimedModelId && binding.source !== "none" ? binding.source : "blind",
    });
  }

  entries.sort(
    (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.id.localeCompare(b.id)
  );
  return entries;
}

/**
 * Picks up to `maxCount` flagship models preferring distinct vendors and Stealth support.
 */
export function pickRecommendedModels(
  entries: readonly DiscoveredModelEntry[],
  maxCount = 3
): string[] {
  const picked: string[] = [];
  const usedVendors = new Set<string>();
  const usedReferences = new Set<string>();
  const libraryEntries = entries.filter((e) => e.tier !== "blind");

  for (const entry of libraryEntries) {
    if (picked.length >= maxCount) break;
    const vendorKey = (entry.vendor ?? "").toLowerCase();
    if (vendorKey && usedVendors.has(vendorKey)) continue;
    if (usedReferences.has(entry.claimedModelId ?? entry.id)) continue;
    picked.push(entry.id);
    usedReferences.add(entry.claimedModelId ?? entry.id);
    if (vendorKey) usedVendors.add(vendorKey);
  }

  if (picked.length < maxCount) {
    for (const entry of libraryEntries) {
      if (picked.length >= maxCount) break;
      const ref = entry.claimedModelId ?? entry.id;
      if (!usedReferences.has(ref)) {
        usedReferences.add(ref);
        picked.push(entry.id);
      }
    }
  }

  return picked;
}

export interface DiscoverModelsOptions {
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  transport: TransportMode;
  libraryModels: readonly LibraryModelSummary[];
  signal?: AbortSignal;
}

const MAX_MODELS_RESPONSE_BYTES = 4 * 1024 * 1024;
const MODELS_FETCH_TIMEOUT_MS = 15_000;

async function readTextBounded(resp: Response, maxBytes: number): Promise<string> {
  if (!resp.body) {
    const text = await resp.text();
    if (text.length > maxBytes) {
      throw new Error(`Upstream /models response exceeded ${maxBytes} bytes`);
    }
    return text;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Upstream /models response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function discoverEndpointModels(
  options: DiscoverModelsOptions
): Promise<{
  entries: DiscoveredModelEntry[];
  resolvedUrl: string;
}> {
  const apiKey = (options.apiKey ?? "").trim();
  const candidates = buildModelsCandidateUrls(options.baseUrl);
  for (const cand of candidates) {
    assertSafeEndpointUrl(cand, {
      allowLoopback: options.transport === "direct",
      allowPrivateNetwork: options.transport === "direct",
    });
  }

  const parsedFirst = new URL(candidates[0]);
  const isAnthropic =
    parsedFirst.hostname.toLowerCase().includes("anthropic.com") ||
    apiKey.startsWith("sk-ant-");

  const forwardHeaders: Record<string, string> = {
    Accept: "application/json",
  };
  if (apiKey) {
    if (isAnthropic) {
      forwardHeaders["x-api-key"] = apiKey;
      forwardHeaders["anthropic-version"] = "2023-06-01";
    } else {
      forwardHeaders.Authorization = `Bearer ${apiKey}`;
    }
  }
  if (isAnthropic && options.transport === "direct") {
    forwardHeaders["anthropic-dangerous-direct-browser-access"] = "true";
  }
  const extraHeaders = sanitizeExtraHeaders(options.extraHeaders);
  if (extraHeaders) {
    for (const [hk, hv] of Object.entries(extraHeaders)) {
      setHeaderCaseInsensitive(forwardHeaders, hk, hv);
    }
  }

  const fetchImpl = getActiveProbeFetch();
  let lastError = "Failed to query /models endpoint";

  for (let i = 0; i < candidates.length; i++) {
    const targetUrl = candidates[i];
    const attemptController = new AbortController();
    const onParentAbort = () => attemptController.abort();
    if (options.signal?.aborted) {
      attemptController.abort();
    } else {
      options.signal?.addEventListener("abort", onParentAbort, { once: true });
    }
    const timer = setTimeout(() => attemptController.abort(), MODELS_FETCH_TIMEOUT_MS);

    try {
      let ok = false;
      let status = 0;
      let bodyText = "";

      if (options.transport === "relay") {
        const relayResp = await fetchImpl("/api/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: targetUrl, headers: forwardHeaders }),
          signal: attemptController.signal,
        });
        const relayData = (await relayResp.json().catch(() => null)) as
          | { ok?: boolean; status?: number; body?: string; error?: string }
          | null;

        if (!relayResp.ok) {
          lastError = relayData?.error || `Edge Relay returned HTTP ${relayResp.status}`;
          continue;
        }
        ok = Boolean(relayData?.ok);
        status = relayData?.status ?? relayResp.status;
        bodyText = relayData?.body ?? "";
      } else {
        const parsedTarget = new URL(targetUrl);
        const addrSpace = classifyUrlAddressSpace(parsedTarget);
        const directInit: RequestInit & { targetAddressSpace?: "local" | "loopback" } = {
          method: "GET",
          headers: forwardHeaders,
          signal: attemptController.signal,
        };
        if (
          typeof window !== "undefined" &&
          window.location?.protocol === "https:" &&
          parsedTarget.protocol === "http:" &&
          (addrSpace === "loopback" || addrSpace === "local")
        ) {
          directInit.targetAddressSpace = addrSpace;
        }
        try {
          const directResp = await fetchImpl(targetUrl, directInit);
          ok = directResp.ok;
          status = directResp.status;
          bodyText = await readTextBounded(directResp, MAX_MODELS_RESPONSE_BYTES);
        } catch (fetchErr) {
          if (
            typeof window !== "undefined" &&
            fetchErr instanceof TypeError &&
            !options.signal?.aborted &&
            window.location?.protocol === "https:" &&
            parsedTarget.protocol === "http:" &&
            addrSpace === "public"
          ) {
            throw new Error(
              "Browser Direct cannot reach a public HTTP endpoint from an HTTPS page (browser Mixed Content restriction) — switch transport to Edge Relay."
            );
          }
          throw fetchErr;
        }
      }

      if (!ok) {
        lastError = `HTTP ${status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`;
        if ((status === 404 || status === 405 || status === 501) && i < candidates.length - 1) {
          continue;
        }
        break;
      }

      const ids = parseModelsListResponse(bodyText);
      const entries = classifyDiscoveredModels(ids, options.libraryModels);
      return { entries, resolvedUrl: targetUrl };
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (attemptController.signal.aborted) {
        lastError = `Request to /models timed out after ${Math.round(MODELS_FETCH_TIMEOUT_MS / 1000)}s`;
      } else {
        lastError = err instanceof Error ? err.message : String(err);
      }
      if (i === candidates.length - 1) break;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  throw new Error(redactSecrets(lastError, [apiKey, ...collectHeaderSecrets(extraHeaders)]));
}
