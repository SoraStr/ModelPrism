import {
  assertSafeEndpointUrl,
  autoBindClaimedModel,
  collectHeaderSecrets,
  redactSecrets,
  sanitizeExtraHeaders,
  setHeaderCaseInsensitive,
  type ReferenceModel,
} from "../core/index.js";

export type DiscoveredModelTier = "library_stealth" | "library_standard" | "blind";

export interface DiscoveredModelEntry {
  id: string;
  tier: DiscoveredModelTier;
  claimedModelId: string | null;
  vendor: string | null;
  displayName: string | null;
  hasImplicitCanary: boolean;
  matchSource: string;
}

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

export function buildModelsCandidateUrls(rawBaseUrl: string): string[] {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new Error("Endpoint Base URL cannot be empty");
  }
  const parsed = new URL(trimmed);
  let pathname = parsed.pathname.replace(/\/+$/, "");

  for (const suffix of ["/chat/completions", "/responses", "/messages", "/models"]) {
    if (pathname.toLowerCase().endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length);
      break;
    }
  }

  const lowerPath = pathname.toLowerCase();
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

  const strippedVersionPath = pathname.replace(/\/v\d+(?:beta\d*)?$/i, "");
  const candidates = hasVersionOrRouterSuffix
    ? [buildUrl(`${pathname}/models`), buildUrl(`${strippedVersionPath}/models`)]
    : [buildUrl(`${pathname}/v1/models`), buildUrl(`${pathname}/models`)];

  return Array.from(new Set(candidates));
}

export function isLikelyNonChatModel(modelId: string): boolean {
  const id = modelId.trim();
  if (!id) return true;
  return NON_CHAT_PATTERNS.some((re) => re.test(id));
}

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
        ? (parsed as { data: unknown[] }).data
        : Array.isArray((parsed as { models?: unknown }).models)
          ? (parsed as { models: unknown[] }).models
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

export function classifyDiscoveredModels(
  ids: readonly string[],
  libraryModels: readonly ReferenceModel[]
): DiscoveredModelEntry[] {
  const byId = new Map<string, ReferenceModel>();
  for (const m of libraryModels) {
    byId.set(m.id.toLowerCase(), m);
  }

  const entries: DiscoveredModelEntry[] = [];
  for (const rawId of ids) {
    const id = rawId.trim();
    if (!id) continue;
    const binding = autoBindClaimedModel(libraryModels, id);
    const libHit = binding.claimedModelId
      ? byId.get(binding.claimedModelId.toLowerCase()) ?? null
      : null;
    const hasImplicitCanary = Boolean(
      libHit?.implicitCells && Object.keys(libHit.implicitCells).length > 0
    );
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

export function pickRecommendedModels(
  entries: readonly DiscoveredModelEntry[],
  maxCount = 4
): string[] {
  const picked: string[] = [];
  const usedVendors = new Set<string>();
  const libraryEntries = entries.filter((e) => e.tier !== "blind");

  for (const entry of libraryEntries) {
    if (picked.length >= maxCount) break;
    const vendorKey = (entry.vendor ?? "").toLowerCase();
    if (vendorKey && usedVendors.has(vendorKey)) continue;
    picked.push(entry.id);
    if (vendorKey) usedVendors.add(vendorKey);
  }

  if (picked.length < maxCount) {
    for (const entry of libraryEntries) {
      if (picked.length >= maxCount) break;
      if (!picked.includes(entry.id)) {
        picked.push(entry.id);
      }
    }
  }

  if (picked.length === 0) {
    for (const entry of entries) {
      if (picked.length >= maxCount) break;
      picked.push(entry.id);
    }
  }

  return picked;
}

export interface DiscoverModelsOptions {
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  libraryModels: readonly ReferenceModel[];
  timeoutMs?: number;
  signal?: AbortSignal;
  customFetch?: typeof fetch;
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
    assertSafeEndpointUrl(cand, { allowLoopback: true, allowPrivateNetwork: true });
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
  const extraHeaders = sanitizeExtraHeaders(options.extraHeaders);
  if (extraHeaders) {
    for (const [hk, hv] of Object.entries(extraHeaders)) {
      setHeaderCaseInsensitive(forwardHeaders, hk, hv);
    }
  }

  const fetchImpl = options.customFetch ?? fetch;
  const timeoutMs = Math.max(2000, options.timeoutMs ?? 15000);
  let lastError = "Failed to query /models endpoint";

  for (let i = 0; i < candidates.length; i++) {
    const targetUrl = candidates[i];
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const onOuterAbort = () => timeoutController.abort();
    options.signal?.addEventListener("abort", onOuterAbort, { once: true });

    try {
      const resp = await fetchImpl(targetUrl, {
        method: "GET",
        headers: forwardHeaders,
        signal: timeoutController.signal,
      });
      const bodyText = await resp.text();
      if (!resp.ok) {
        lastError = `HTTP ${resp.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`;
        if ((resp.status === 404 || resp.status === 405 || resp.status === 501) && i < candidates.length - 1) {
          continue;
        }
        break;
      }

      const ids = parseModelsListResponse(bodyText);
      const entries = classifyDiscoveredModels(ids, options.libraryModels);
      return { entries, resolvedUrl: targetUrl };
    } catch (err) {
      if (options.signal?.aborted) throw err;
      lastError = err instanceof Error ? err.message : String(err);
      if (i === candidates.length - 1) break;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onOuterAbort);
    }
  }

  throw new Error(redactSecrets(lastError, [apiKey, ...collectHeaderSecrets(extraHeaders)]));
}
