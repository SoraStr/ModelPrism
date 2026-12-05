/**
 * Bounded HTTP/1.1 client over Cloudflare Workers `cloudflare:sockets` TCP API.
 *
 * Production Cloudflare Workers `fetch()` rejects raw IPv4/IPv6 hostnames
 * (Error 1003) and strips non-standard HTTP/HTTPS ports (e.g. `:3000`, `:8000`,
 * `:8080`) back to `:80`/`:443`. This module lets the stateless relay reach
 * public `http://` and `https://` LLM endpoints on arbitrary allowed ports and
 * raw public IP addresses while enforcing strict byte bounds and timeouts.
 */

export interface TcpSocketLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type TcpSocketConnectFn = (
  address: { hostname: string; port: number },
  options?: { secureTransport?: "off" | "on" | "starttls"; allowHalfOpen?: boolean }
) => TcpSocketLike;

export interface SocketHttpRequest {
  url: URL;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  maxResponseBytes: number;
  signal?: AbortSignal;
}

const MAX_HEADER_BLOCK_BYTES = 32 * 1024;
const HEADER_DELIM = new Uint8Array([13, 10, 13, 10]); // \r\n\r\n
const CRLF = new Uint8Array([13, 10]);

export function isRawIpHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, "").trim();
  if (!clean) return false;
  if (clean.includes(":")) return true; // IPv6 literal
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean);
}

export function isNonStandardPort(url: URL): boolean {
  if (!url.port) return false;
  const p = Number(url.port);
  if (url.protocol === "http:" && p === 80) return false;
  if (url.protocol === "https:" && p === 443) return false;
  return true;
}

/**
 * Returns true when Cloudflare Workers production `fetch()` cannot reliably
 * reach the target (bare IP address or non-default port).
 */
export function needsSocketHttpTransport(url: URL): boolean {
  return isRawIpHostname(url.hostname) || isNonStandardPort(url);
}

function concatBytes(chunks: readonly Uint8Array[], totalLen: number): Uint8Array {
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, fromIndex = 0): number {
  const limit = haystack.byteLength - needle.byteLength;
  outer: for (let i = Math.max(0, fromIndex); i <= limit; i++) {
    for (let j = 0; j < needle.byteLength; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function parseHeaderBlock(rawHeaderBytes: Uint8Array): {
  status: number;
  statusText: string;
  headers: Headers;
} {
  const text = new TextDecoder("latin1").decode(rawHeaderBytes);
  const lines = text.split("\r\n");
  const statusLine = lines[0] ?? "";
  const match = /^HTTP\/1\.[01]\s+(\d{3})(?:\s+(.*))?$/i.exec(statusLine);
  if (!match) {
    throw new Error("Malformed HTTP/1.1 status line from upstream endpoint");
  }
  const status = Number(match[1]);
  const statusText = (match[2] ?? "").trim();
  const headers = new Headers();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    if (!name) continue;
    try {
      headers.append(name, val);
    } catch {
      // Ignore malformed non-RFC upstream response headers
    }
  }
  return { status, statusText, headers };
}

function isChunkedBodyComplete(raw: Uint8Array): boolean {
  let pos = 0;
  const decoder = new TextDecoder("latin1");

  while (pos < raw.byteLength) {
    const lineEnd = indexOfBytes(raw, CRLF, pos);
    if (lineEnd === -1) return false;
    const sizeLine = decoder.decode(raw.subarray(pos, lineEnd));
    const hexPart = sizeLine.split(";")[0]?.trim() ?? "";
    if (!/^[0-9a-fA-F]+$/.test(hexPart)) return false;
    const chunkSize = parseInt(hexPart, 16);
    pos = lineEnd + 2;

    if (chunkSize === 0) {
      // Terminated by either immediate CRLF (no trailers) or CRLFCRLF (end of trailers)
      if (pos + 2 <= raw.byteLength && raw[pos] === 13 && raw[pos + 1] === 10) {
        return true;
      }
      return indexOfBytes(raw, HEADER_DELIM, pos) !== -1;
    }

    if (pos + chunkSize + 2 > raw.byteLength) {
      return false;
    }
    pos += chunkSize + 2;
  }
  return false;
}

function decodeChunkedBody(raw: Uint8Array, maxBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let pos = 0;
  const decoder = new TextDecoder("latin1");

  while (pos < raw.byteLength) {
    const lineEnd = indexOfBytes(raw, CRLF, pos);
    if (lineEnd === -1) {
      throw new Error("Incomplete chunked HTTP response from upstream endpoint");
    }
    const sizeLine = decoder.decode(raw.subarray(pos, lineEnd));
    const hexPart = sizeLine.split(";")[0]?.trim() ?? "";
    if (!/^[0-9a-fA-F]+$/.test(hexPart)) {
      throw new Error("Malformed chunk size in upstream HTTP response");
    }
    const chunkSize = parseInt(hexPart, 16);
    pos = lineEnd + 2;

    if (chunkSize === 0) {
      return concatBytes(chunks, total);
    }
    total += chunkSize;
    if (total > maxBytes) {
      throw new RangeError(`Upstream HTTP response exceeds ${maxBytes} bytes limit`);
    }
    if (pos + chunkSize > raw.byteLength) {
      throw new Error("Truncated chunked HTTP response from upstream endpoint");
    }
    chunks.push(raw.subarray(pos, pos + chunkSize));
    pos += chunkSize;
    if (raw[pos] === 13 && raw[pos + 1] === 10) {
      pos += 2;
    }
  }
  return concatBytes(chunks, total);
}

async function decompressBounded(
  compressed: Uint8Array,
  encoding: "gzip" | "deflate",
  maxBytes: number
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    return compressed;
  }
  const ds = new DecompressionStream(encoding);
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(new Uint8Array(compressed));
    await writer.close();
  })();

  const reader = ds.readable.getReader();
  const outChunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new RangeError(`Upstream HTTP response exceeds ${maxBytes} bytes limit`);
        }
        outChunks.push(value);
      }
    }
    await writePromise;
    return concatBytes(outChunks, total);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Execute a single HTTP/1.1 request over a raw TCP (or TLS) socket and return
 * a standard Web `Response` compatible with `executeGuardedRelayFetch`.
 */
export async function executeSocketHttpRequest(
  connectFn: TcpSocketConnectFn,
  req: SocketHttpRequest
): Promise<Response> {
  const { url, method, headers, body, maxResponseBytes, signal } = req;
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const isHttps = url.protocol === "https:";
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const requestTarget = `${url.pathname || "/"}${url.search}`;
  if (/[\r\n\0]/.test(requestTarget)) {
    throw new Error("Invalid control characters in target request path");
  }

  const encoder = new TextEncoder();
  const bodyBytes = body !== undefined && method !== "GET" ? encoder.encode(body) : new Uint8Array(0);

  const wireHeaders: Array<[string, string]> = [
    ["Host", url.host],
    ["Connection", "close"],
    ["Accept-Encoding", "identity"],
  ];

  const reservedWireNames = new Set([
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "accept-encoding",
  ]);
  for (const [k, v] of Object.entries(headers)) {
    const cleanName = k.trim();
    if (!cleanName || reservedWireNames.has(cleanName.toLowerCase())) continue;
    if (/[\r\n\0]/.test(cleanName) || /[\r\n\0]/.test(v)) continue;
    wireHeaders.push([cleanName, v]);
  }
  if (method === "POST") {
    wireHeaders.push(["Content-Length", String(bodyBytes.byteLength)]);
  }

  const headLines = [
    `${method} ${requestTarget} HTTP/1.1`,
    ...wireHeaders.map(([k, v]) => `${k}: ${v}`),
    "",
    "",
  ];
  const headBytes = encoder.encode(headLines.join("\r\n"));

  const socket = connectFn(
    { hostname, port },
    { secureTransport: isHttps ? "on" : "off", allowHalfOpen: false }
  );

  let aborted = false;
  const onAbort = () => {
    aborted = true;
    void socket.close().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const writer = socket.writable.getWriter();
    try {
      await writer.write(headBytes);
      if (bodyBytes.byteLength > 0) {
        await writer.write(bodyBytes);
      }
    } finally {
      writer.releaseLock();
    }

    const reader = socket.readable.getReader();
    const rawChunks: Uint8Array[] = [];
    let totalRead = 0;
    const maxWireBytes = MAX_HEADER_BLOCK_BYTES + maxResponseBytes + 64 * 1024;
    let headerEndIdx = -1;
    let parsedHead: { status: number; statusText: string; headers: Headers } | null = null;
    let bodyStartOffset = 0;
    let expectedContentLength: number | null = null;
    let isChunked = false;

    try {
      while (true) {
        if (aborted || signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalRead += value.byteLength;
        if (totalRead > maxWireBytes) {
          throw new RangeError(`Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`);
        }
        rawChunks.push(value);

        // Parse response headers (skipping any 1xx interim responses like 100 Continue)
        while (!parsedHead) {
          const combined = concatBytes(rawChunks, totalRead);
          headerEndIdx = indexOfBytes(combined, HEADER_DELIM, bodyStartOffset);
          if (headerEndIdx === -1) {
            if (totalRead - bodyStartOffset > MAX_HEADER_BLOCK_BYTES) {
              throw new RangeError("Upstream HTTP response headers exceed 32 KiB limit");
            }
            break;
          }
          const candidate = parseHeaderBlock(combined.subarray(bodyStartOffset, headerEndIdx));
          bodyStartOffset = headerEndIdx + HEADER_DELIM.byteLength;
          if (candidate.status >= 100 && candidate.status < 200 && candidate.status !== 101) {
            continue;
          }
          parsedHead = candidate;

          const te = (parsedHead.headers.get("transfer-encoding") ?? "").toLowerCase();
          isChunked = te.includes("chunked");
          if (!isChunked) {
            const clRaw = parsedHead.headers.get("content-length");
            if (clRaw !== null && /^\d+$/.test(clRaw.trim())) {
              expectedContentLength = Number(clRaw.trim());
              if (expectedContentLength > maxResponseBytes) {
                throw new RangeError(
                  `Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`
                );
              }
            }
          }
        }

        if (parsedHead) {
          const isNullBodyStatus =
            parsedHead.status === 204 || parsedHead.status === 205 || parsedHead.status === 304;
          if (
            isNullBodyStatus ||
            (expectedContentLength !== null &&
              totalRead - bodyStartOffset >= expectedContentLength)
          ) {
            await reader.cancel().catch(() => {});
            break;
          }
          if (isChunked) {
            const combined = concatBytes(rawChunks, totalRead);
            if (isChunkedBodyComplete(combined.subarray(bodyStartOffset))) {
              await reader.cancel().catch(() => {});
              break;
            }
          } else if (totalRead - bodyStartOffset > maxResponseBytes) {
            throw new RangeError(`Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`);
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (aborted || signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (!parsedHead) {
      throw new Error("Upstream endpoint closed connection before sending an HTTP response");
    }

    if (parsedHead.status < 200 || parsedHead.status > 599) {
      throw new Error(`Invalid HTTP status code ${parsedHead.status} from upstream endpoint`);
    }

    const isNullBodyStatus =
      parsedHead.status === 204 || parsedHead.status === 205 || parsedHead.status === 304;
    const fullBytes = concatBytes(rawChunks, totalRead);
    let bodySlice = fullBytes.subarray(bodyStartOffset);

    if (isNullBodyStatus) {
      bodySlice = new Uint8Array(0);
    } else if (isChunked) {
      bodySlice = decodeChunkedBody(bodySlice, maxResponseBytes);
    } else if (expectedContentLength !== null) {
      if (bodySlice.byteLength < expectedContentLength) {
        throw new Error("Truncated HTTP response from upstream endpoint");
      }
      bodySlice = bodySlice.subarray(0, expectedContentLength);
    } else if (bodySlice.byteLength > maxResponseBytes) {
      throw new RangeError(`Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`);
    }

    const contentEncoding = (parsedHead.headers.get("content-encoding") ?? "").trim().toLowerCase();
    if (bodySlice.byteLength > 0 && (contentEncoding === "gzip" || contentEncoding === "deflate")) {
      bodySlice = await decompressBounded(bodySlice, contentEncoding, maxResponseBytes);
      parsedHead.headers.delete("content-encoding");
    }
    parsedHead.headers.delete("transfer-encoding");
    if (!isNullBodyStatus) {
      parsedHead.headers.set("content-length", String(bodySlice.byteLength));
    }

    return new Response(isNullBodyStatus ? null : new Uint8Array(bodySlice), {
      status: parsedHead.status,
      statusText: parsedHead.statusText,
      headers: parsedHead.headers,
    });
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await socket.close().catch(() => {});
  }
}
