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
const MAX_CHUNK_LINE_BYTES = 4096;
const MAX_TRAILER_BYTES = 16 * 1024;
const HEADER_DELIM = new Uint8Array([13, 10, 13, 10]); // \r\n\r\n
const CRLF = new Uint8Array([13, 10]);
const VALID_WIRE_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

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

/**
 * Linear-time O(N) streaming HTTP/1.1 chunked transfer-coding decoder with strict
 * decoded-byte, line-length, and trailer-size limits.
 */
class IncrementalChunkedDecoder {
  private state: "size" | "data" | "data_crlf" | "trailers" | "done" = "size";
  private pending = new Uint8Array(0);
  private remainingChunkBytes = 0;
  private trailerBytes = 0;
  private decodedChunks: Uint8Array[] = [];
  private decodedTotal = 0;
  private readonly decoder = new TextDecoder("latin1");

  constructor(private readonly maxBytes: number) {}

  get isDone(): boolean {
    return this.state === "done";
  }

  push(input: Uint8Array): void {
    if (this.state === "done" || input.byteLength === 0) return;

    let buf: Uint8Array;
    if (this.pending.byteLength > 0) {
      buf = new Uint8Array(this.pending.byteLength + input.byteLength);
      buf.set(this.pending, 0);
      buf.set(input, this.pending.byteLength);
      this.pending = new Uint8Array(0);
    } else {
      buf = input;
    }

    let pos = 0;
    while (pos < buf.byteLength) {
      if (this.state === "size") {
        const lineEnd = indexOfBytes(buf, CRLF, pos);
        if (lineEnd === -1) {
          const rem = buf.subarray(pos);
          if (rem.byteLength > MAX_CHUNK_LINE_BYTES) {
            throw new RangeError("Chunk size line in upstream HTTP response is oversized");
          }
          this.pending = new Uint8Array(rem);
          return;
        }
        const sizeLine = this.decoder.decode(buf.subarray(pos, lineEnd));
        pos = lineEnd + 2;
        const hexPart = sizeLine.split(";")[0]?.trim() ?? "";
        if (!/^[0-9a-fA-F]{1,16}$/.test(hexPart)) {
          throw new Error("Malformed chunk size in upstream HTTP response");
        }
        const chunkSize = parseInt(hexPart, 16);
        if (!Number.isSafeInteger(chunkSize) || chunkSize < 0) {
          throw new Error("Malformed chunk size in upstream HTTP response");
        }
        if (chunkSize === 0) {
          this.state = "trailers";
          continue;
        }
        if (this.decodedTotal + chunkSize > this.maxBytes) {
          throw new RangeError(`Upstream HTTP response exceeds ${this.maxBytes} bytes limit`);
        }
        this.remainingChunkBytes = chunkSize;
        this.state = "data";
      } else if (this.state === "data") {
        const available = buf.byteLength - pos;
        const take = Math.min(available, this.remainingChunkBytes);
        if (take > 0) {
          // Copy slice so retaining decoded chunks does not pin larger socket buffers
          this.decodedChunks.push(new Uint8Array(buf.subarray(pos, pos + take)));
          this.decodedTotal += take;
          pos += take;
          this.remainingChunkBytes -= take;
        }
        if (this.remainingChunkBytes === 0) {
          this.state = "data_crlf";
        }
      } else if (this.state === "data_crlf") {
        if (buf.byteLength - pos < 2) {
          this.pending = new Uint8Array(buf.subarray(pos));
          return;
        }
        if (buf[pos] !== 13 || buf[pos + 1] !== 10) {
          throw new Error("Malformed chunk framing in upstream HTTP response");
        }
        pos += 2;
        this.state = "size";
      } else if (this.state === "trailers") {
        const lineEnd = indexOfBytes(buf, CRLF, pos);
        if (lineEnd === -1) {
          const rem = buf.subarray(pos);
          if (this.trailerBytes + rem.byteLength > MAX_TRAILER_BYTES) {
            throw new RangeError("Upstream HTTP chunked trailers exceed size limit");
          }
          this.pending = new Uint8Array(rem);
          return;
        }
        const lineLen = lineEnd - pos;
        pos = lineEnd + 2;
        if (lineLen === 0) {
          this.state = "done";
          return;
        }
        this.trailerBytes += lineLen + 2;
        if (this.trailerBytes > MAX_TRAILER_BYTES) {
          throw new RangeError("Upstream HTTP chunked trailers exceed size limit");
        }
      }
    }
  }

  finish(): Uint8Array {
    if (this.state !== "done") {
      throw new Error("Incomplete chunked HTTP response from upstream endpoint");
    }
    return concatBytes(this.decodedChunks, this.decodedTotal);
  }
}

function parseContentLengthHeader(rawValue: string | null): number | null {
  if (rawValue === null) return null;
  const parts = rawValue
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  let parsedVal: number | null = null;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new Error("Malformed Content-Length header from upstream endpoint");
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num) || num < 0) {
      throw new Error("Invalid Content-Length header from upstream endpoint");
    }
    if (parsedVal !== null && parsedVal !== num) {
      throw new Error("Conflicting Content-Length headers from upstream endpoint");
    }
    parsedVal = num;
  }
  return parsedVal;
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
  let writeErr: unknown = null;
  const writePromise = (async () => {
    await writer.write(new Uint8Array(compressed));
    await writer.close();
  })().catch((err) => {
    writeErr = err;
  });

  const reader = ds.readable.getReader();
  const outChunks: Uint8Array[] = [];
  let total = 0;
  let limitExceeded = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          limitExceeded = true;
          await reader.cancel().catch(() => {});
          await writer.abort().catch(() => {});
          await writePromise;
          throw new RangeError(`Upstream HTTP response exceeds ${maxBytes} bytes limit`);
        }
        outChunks.push(value);
      }
    }
    await writePromise;
    if (writeErr && !limitExceeded) {
      throw writeErr;
    }
    return concatBytes(outChunks, total);
  } finally {
    reader.releaseLock();
    writer.releaseLock();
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
    if (
      !cleanName ||
      reservedWireNames.has(cleanName.toLowerCase()) ||
      !VALID_WIRE_HEADER_NAME_RE.test(cleanName)
    ) {
      continue;
    }
    if (/[\r\n\0]/.test(v)) continue;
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
    let headerBuf = new Uint8Array(0);
    let headerScanPos = 0;
    const bodyChunks: Uint8Array[] = [];
    let bodyBytesRead = 0;
    let totalRead = 0;
    const maxWireBytes = MAX_HEADER_BLOCK_BYTES + maxResponseBytes + 64 * 1024;
    let parsedHead: { status: number; statusText: string; headers: Headers } | null = null;
    let expectedContentLength: number | null = null;
    let chunkedDecoder: IncrementalChunkedDecoder | null = null;
    let isNullBodyStatus = false;

    const ingestBodySegment = (segment: Uint8Array): boolean => {
      if (isNullBodyStatus) return true;
      if (chunkedDecoder) {
        chunkedDecoder.push(segment);
        return chunkedDecoder.isDone;
      }
      if (segment.byteLength > 0) {
        let toStore = segment;
        if (expectedContentLength !== null) {
          const remaining = expectedContentLength - bodyBytesRead;
          if (remaining <= 0) return true;
          if (toStore.byteLength > remaining) {
            toStore = toStore.subarray(0, remaining);
          }
        }
        bodyBytesRead += toStore.byteLength;
        if (bodyBytesRead > maxResponseBytes) {
          throw new RangeError(`Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`);
        }
        bodyChunks.push(toStore);
      }
      return expectedContentLength !== null && bodyBytesRead >= expectedContentLength;
    };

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

        if (!parsedHead) {
          const prevLen = headerBuf.byteLength;
          const nextBuf = new Uint8Array(prevLen + value.byteLength);
          nextBuf.set(headerBuf, 0);
          nextBuf.set(value, prevLen);
          headerBuf = nextBuf;

          let offset = 0;
          let searchFrom = Math.max(0, headerScanPos - 3);
          while (!parsedHead) {
            const headerEndIdx = indexOfBytes(headerBuf, HEADER_DELIM, searchFrom);
            if (headerEndIdx === -1) {
              if (headerBuf.byteLength - offset > MAX_HEADER_BLOCK_BYTES) {
                throw new RangeError("Upstream HTTP response headers exceed 32 KiB limit");
              }
              if (offset > 0) {
                headerBuf = new Uint8Array(headerBuf.subarray(offset));
              }
              headerScanPos = headerBuf.byteLength;
              break;
            }
            if (headerEndIdx - offset > MAX_HEADER_BLOCK_BYTES) {
              throw new RangeError("Upstream HTTP response headers exceed 32 KiB limit");
            }
            const candidate = parseHeaderBlock(headerBuf.subarray(offset, headerEndIdx));
            offset = headerEndIdx + HEADER_DELIM.byteLength;
            searchFrom = offset;
            if (candidate.status >= 100 && candidate.status < 200 && candidate.status !== 101) {
              continue;
            }
            parsedHead = candidate;
            isNullBodyStatus =
              parsedHead.status === 204 || parsedHead.status === 205 || parsedHead.status === 304;
            const te = (parsedHead.headers.get("transfer-encoding") ?? "").toLowerCase();
            if (te.includes("chunked")) {
              chunkedDecoder = new IncrementalChunkedDecoder(maxResponseBytes);
            } else {
              expectedContentLength = parseContentLengthHeader(
                parsedHead.headers.get("content-length")
              );
              if (expectedContentLength !== null && expectedContentLength > maxResponseBytes) {
                throw new RangeError(
                  `Upstream HTTP response exceeds ${maxResponseBytes} bytes limit`
                );
              }
            }
            const trailingBody = headerBuf.subarray(offset);
            headerBuf = new Uint8Array(0);
            if (ingestBodySegment(trailingBody)) {
              await reader.cancel().catch(() => {});
              break;
            }
          }
          if (parsedHead && (isNullBodyStatus || chunkedDecoder?.isDone || (expectedContentLength !== null && bodyBytesRead >= expectedContentLength))) {
            break;
          }
        } else {
          if (ingestBodySegment(value)) {
            await reader.cancel().catch(() => {});
            break;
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

    let bodySlice: Uint8Array;
    if (isNullBodyStatus) {
      bodySlice = new Uint8Array(0);
    } else if (chunkedDecoder) {
      bodySlice = chunkedDecoder.finish();
    } else {
      const fullBody = concatBytes(bodyChunks, bodyBytesRead);
      if (expectedContentLength !== null) {
        if (fullBody.byteLength < expectedContentLength) {
          throw new Error("Truncated HTTP response from upstream endpoint");
        }
        bodySlice = fullBody.subarray(0, expectedContentLength);
      } else {
        bodySlice = fullBody;
      }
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
