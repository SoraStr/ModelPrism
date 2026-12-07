import { handleWorkerApiRequest, type WorkerEnv } from "./probeHandler.js";
import type { TcpSocketConnectFn } from "./socketHttp.js";

let cachedSocketConnect: TcpSocketConnectFn | null | undefined;

async function resolveCloudflareSocketConnect(): Promise<TcpSocketConnectFn | undefined> {
  if (cachedSocketConnect !== undefined) {
    return cachedSocketConnect ?? undefined;
  }
  try {
    const mod = await import("cloudflare:sockets");
    cachedSocketConnect =
      typeof mod?.connect === "function" ? (mod.connect as TcpSocketConnectFn) : null;
  } catch {
    cachedSocketConnect = null;
  }
  return cachedSocketConnect ?? undefined;
}

const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self' 'report-sample'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https: http:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
};

function withSecurityHeaders(resp: Response, pathname: string): Response {
  const headers = new Headers(resp.headers);
  for (const [k, v] of Object.entries(STATIC_SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const ct = (headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("text/html") || pathname === "/" || pathname.endsWith(".html")) {
    headers.set("Content-Security-Policy", HTML_CSP);
    headers.set("Cache-Control", "no-cache");
  } else if (!headers.has("Cache-Control")) {
    if (pathname.startsWith("/assets/")) {
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if (pathname.startsWith("/data/") && pathname.endsWith(".json")) {
      headers.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    }
  }
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const socketConnect = await resolveCloudflareSocketConnect();
      return handleWorkerApiRequest(
        request,
        env,
        socketConnect ? { socketConnect } : {}
      );
    }

    if (!env.ASSETS) {
      return new Response("Static assets binding is not configured", {
        status: 500,
        headers: STATIC_SECURITY_HEADERS,
      });
    }

    const assetResp = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetResp, url.pathname);
  },
};
