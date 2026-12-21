import { EMBEDDED_PROMPTS_DATA } from "./embedded/prompts.js";
import {
  EMBEDDED_LIBRARY_META,
  EMBEDDED_REFERENCE_LIBRARY_GZIP_BASE64,
  type EmbeddedLibraryMeta,
} from "./embedded/referenceLibrary.js";
import { EMBEDDED_THRESHOLDS_DATA } from "./embedded/thresholds.js";
import type {
  PromptsBatteryData,
  ReferenceLibraryData,
  ThresholdsData,
} from "./core/types.js";

export { EMBEDDED_LIBRARY_META, type EmbeddedLibraryMeta };

export const DEFAULT_REMOTE_LIBRARY_URL =
  "https://modelprism.ink/data/reference-library.json";

let embeddedLibraryPromise: Promise<ReferenceLibraryData> | null = null;

function decodeBase64ToBytes(b64: string): Uint8Array {
  const g = globalThis as {
    Buffer?: { from(input: string, encoding: string): Uint8Array };
    atob?: (data: string) => string;
  };
  if (typeof g.Buffer !== "undefined" && typeof g.Buffer.from === "function") {
    const buf = g.Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof g.atob === "function") {
    const bin = g.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  throw new Error(
    "ModelPrism SDK: Neither Buffer nor atob is available to decode embedded reference data."
  );
}

async function gunzipBytesToUtf8(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream !== "function") {
    throw new Error(
      "ModelPrism SDK: Web Standard DecompressionStream('gzip') is required (Node.js 18+, modern browsers, Cloudflare Workers, Deno, or Bun)."
    );
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const payload = new Uint8Array(bytes.byteLength);
  payload.set(bytes);
  // Start writing without awaiting first so large payloads drain concurrently without backpressure deadlock
  const writeDone = writer.write(payload).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await writeDone;
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(out);
}

/**
 * Lazily decompresses and caches the embedded v2.0.0 reference library (226 baselines).
 * Works offline with zero disk/network I/O in Node.js 18+, browsers, Workers, Deno, and Bun.
 */
export async function loadEmbeddedLibrary(): Promise<ReferenceLibraryData> {
  if (!embeddedLibraryPromise) {
    embeddedLibraryPromise = (async () => {
      const gzBytes = decodeBase64ToBytes(EMBEDDED_REFERENCE_LIBRARY_GZIP_BASE64);
      const jsonText = await gunzipBytesToUtf8(gzBytes);
      return JSON.parse(jsonText) as ReferenceLibraryData;
    })().catch((err) => {
      embeddedLibraryPromise = null;
      throw err;
    });
  }
  return embeddedLibraryPromise;
}

/**
 * Returns the embedded prompt battery (Standard 20 bilingual cells + Stealth 16 implicit CSS cells).
 */
export function loadEmbeddedPrompts(): PromptsBatteryData {
  return EMBEDDED_PROMPTS_DATA;
}

/**
 * Returns the embedded calibrated statistical thresholds (B3v3, B6v6, B10, S2 cross-provider).
 */
export function loadEmbeddedThresholds(): ThresholdsData {
  return EMBEDDED_THRESHOLDS_DATA;
}

export interface FetchReferenceLibraryOptions {
  /** Custom fetch implementation (defaults to global `fetch`). */
  fetch?: typeof fetch;
  /** Optional extra HTTP headers. */
  headers?: Record<string, string>;
  /** Optional abort signal. */
  signal?: AbortSignal;
}

/**
 * Fetch an updated `reference-library.json` (or `.json.gz`) from a remote URL
 * so applications can optionally refresh baselines without upgrading the SDK.
 */
export async function fetchReferenceLibrary(
  url = DEFAULT_REMOTE_LIBRARY_URL,
  options: FetchReferenceLibraryOptions = {}
): Promise<ReferenceLibraryData> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("ModelPrism SDK: global fetch is unavailable; pass options.fetch explicitly.");
  }
  const res = await fetchImpl(url, {
    headers: {
      Accept: "application/json, application/gzip;q=0.9",
      ...(options.headers ?? {}),
    },
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch reference library from ${url} (HTTP ${res.status})`);
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  const isGzippedFile =
    url.toLowerCase().endsWith(".gz") ||
    contentType.includes("application/gzip") ||
    contentType.includes("application/x-gzip");

  let parsed: unknown;
  if (isGzippedFile) {
    const ab = await res.arrayBuffer();
    const bytes = new Uint8Array(ab);
    // If the server transparently decompressed Content-Encoding: gzip, bytes start with '{' (0x7b)
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      parsed = JSON.parse(await gunzipBytesToUtf8(bytes));
    } else {
      parsed = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    }
  } else {
    parsed = await res.json();
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { models?: unknown }).models) ||
    (parsed as { models: unknown[] }).models.length === 0
  ) {
    throw new Error(`Invalid reference library payload returned by ${url}`);
  }
  return parsed as ReferenceLibraryData;
}
