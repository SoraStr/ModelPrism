/**
 * Shared validation, sanitization, and UI parsing helpers for user-supplied
 * custom HTTP request headers across core collector, browser UI, and Worker relay.
 */

export const MAX_CUSTOM_HEADERS = 24;
export const MAX_CUSTOM_HEADER_NAME_LEN = 128;
export const MAX_CUSTOM_HEADER_VALUE_LEN = 4096;

export const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export const FORBIDDEN_CUSTOM_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "expect",
  "cookie",
  "cookie2",
  "set-cookie",
  "origin",
  "referer",
  "forwarded",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "true-client-ip",
  "x-client-ip",
  "proxy-authorization",
  "proxy-authenticate",
  "proxy-connection",
  "__proto__",
  "constructor",
  "prototype",
]);

/** Headers safe to preserve across cross-domain redirects (never credentials or custom auth). */
export const REDIRECT_SAFE_HEADERS = new Set([
  "content-type",
  "accept",
  "user-agent",
  "anthropic-version",
  "http-referer",
  "x-title",
]);

export function isForbiddenCustomHeaderName(rawName: string): boolean {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return true;
  if (FORBIDDEN_CUSTOM_HEADERS.has(lower)) return true;
  if (lower.startsWith("sec-") || lower.startsWith("proxy-")) return true;
  // Block Cloudflare internal headers except Cloudflare AI Gateway auth header
  if (lower.startsWith("cf-") && lower !== "cf-aig-authorization") return true;
  return false;
}

export function isValidCustomHeaderName(rawName: string): boolean {
  const clean = rawName.trim();
  return (
    clean.length > 0 &&
    clean.length <= MAX_CUSTOM_HEADER_NAME_LEN &&
    HEADER_NAME_RE.test(clean)
  );
}

export function isSensitiveHeaderName(rawName: string): boolean {
  const lower = rawName.trim().toLowerCase();
  return (
    lower === "authorization" ||
    lower === "x-api-key" ||
    lower === "api-key" ||
    lower === "ocp-apim-subscription-key" ||
    lower === "x-goog-api-key" ||
    lower === "cf-aig-authorization" ||
    /(?:auth|token|secret|key|credential|password|bearer)/i.test(lower)
  );
}

/** Case-insensitively set a header on a plain object so overrides never duplicate keys. */
export function setHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
  value: string
): void {
  const lower = name.toLowerCase();
  for (const existingKey of Object.keys(headers)) {
    if (existingKey.toLowerCase() === lower && existingKey !== name) {
      delete headers[existingKey];
    }
  }
  headers[name] = value;
}

/** Sanitize a raw header map into safe custom headers (returns undefined when empty). */
export function sanitizeExtraHeaders(
  raw?: Record<string, string> | null
): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [hk, hv] of Object.entries(raw)) {
    if (count >= MAX_CUSTOM_HEADERS) break;
    if (typeof hv !== "string") continue;
    const cleanName = hk.trim();
    const cleanVal = hv.trim();
    if (!cleanName || !cleanVal) continue;
    if (!isValidCustomHeaderName(cleanName) || isForbiddenCustomHeaderName(cleanName)) continue;
    if (/[\r\n\0]/.test(cleanVal) || cleanVal.length > MAX_CUSTOM_HEADER_VALUE_LEN) continue;
    setHeaderCaseInsensitive(out, cleanName, cleanVal);
    count += 1;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Extract potential secret strings from custom headers for log/error redaction. */
export function collectHeaderSecrets(headers?: Record<string, string> | null): string[] {
  if (!headers || typeof headers !== "object") return [];
  const out: string[] = [];
  for (const [hk, hv] of Object.entries(headers)) {
    if (typeof hv !== "string") continue;
    const trimmed = hv.trim();
    if (trimmed.length < 6) continue;
    if (isSensitiveHeaderName(hk) || trimmed.length >= 8) {
      out.push(trimmed);
      const bearerMatch = /^Bearer\s+(.+)$/i.exec(trimmed);
      if (bearerMatch?.[1] && bearerMatch[1].trim().length >= 6) {
        out.push(bearerMatch[1].trim());
      }
    }
  }
  return out;
}

export interface CustomHeaderRow {
  id: string;
  name: string;
  value: string;
}

/** Convert UI rows to a sanitized `extraHeaders` map (returns undefined when empty). */
export function rowsToExtraHeaders(
  rows: readonly CustomHeaderRow[]
): Record<string, string> | undefined {
  const raw: Record<string, string> = {};
  for (const row of rows) {
    const name = row.name.trim();
    const value = row.value.trim();
    if (!name || !value) continue;
    raw[name] = value;
  }
  return sanitizeExtraHeaders(raw);
}

/** Convert an `extraHeaders` map back into UI rows (e.g. for Easy -> Expert drill-down). */
export function extraHeadersToRows(
  headers?: Record<string, string> | null
): CustomHeaderRow[] {
  if (!headers || typeof headers !== "object") return [];
  return Object.entries(headers)
    .filter(([k, v]) => typeof k === "string" && typeof v === "string" && k.trim() !== "")
    .map(([name, value], idx) => ({
      id: `hdr-${idx}-${name}`,
      name: name.trim(),
      value,
    }));
}

/**
 * Parse pasted raw headers (either JSON object `{"X-A":"1"}` or multi-line `X-A: 1\nX-B: 2`)
 * into name/value pairs. Returns null if the text does not look like header pair(s).
 */
export function parsePastedHeaders(raw: string): Array<{ name: string; value: string }> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const pairs: Array<{ name: string; value: string }> = [];
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
            const name = k.trim();
            if (name) pairs.push({ name, value: String(v).trim() });
          }
        }
        if (pairs.length > 0) return pairs;
      }
    } catch {
      // fall through to line parser
    }
  }

  if (!trimmed.includes(":")) return null;
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const pairs: Array<{ name: string; value: string }> = [];
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name && isValidCustomHeaderName(name)) {
      pairs.push({ name, value });
    }
  }
  return pairs.length > 0 ? pairs : null;
}
