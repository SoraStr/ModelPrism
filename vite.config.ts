import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { handleWorkerApiRequest } from "./worker/probeHandler.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isAllowedLocalDevHost(rawHost: string | undefined): boolean {
  if (!rawHost) return false;
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed || /[\s/\\@]/.test(trimmed)) return false;
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    if (close < 0) return false;
    const ipv6 = trimmed.slice(1, close);
    const rest = trimmed.slice(close + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return false;
    return ipv6 === "::1";
  }
  const hostname = trimmed.replace(/:\d{1,5}$/, "");
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/**
 * Mounts the exact Cloudflare Worker `/api/*` stateless relay handler inside
 * `vite dev` / `vite preview` so both Edge Relay and Browser Direct modes work locally.
 */
function hueprintDevEdgeRelayPlugin(): Plugin {
  const middleware = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ) => {
    const rawUrl = req.url ?? "/";
    if (rawUrl !== "/api" && !rawUrl.startsWith("/api/") && !rawUrl.startsWith("/api?")) {
      next();
      return;
    }

    if (!isAllowedLocalDevHost(req.headers.host)) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          error: "Forbidden Host header on local dev relay; only localhost/127.0.0.1/[::1] are permitted.",
        })
      );
      return;
    }

    try {
      const host = req.headers.host!;
      const fullUrl = `http://${host}${rawUrl}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") {
          headers.set(k, v);
        } else if (Array.isArray(v)) {
          headers.set(k, v.join(", "));
        }
      }
      if (!headers.has("cf-connecting-ip") && req.socket?.remoteAddress) {
        headers.set("x-real-ip", req.socket.remoteAddress);
      }

      const method = (req.method || "GET").toUpperCase();
      const MAX_DEV_RELAY_BYTES = 64 * 1024 + 1024;
      let bodyBuffer: Buffer | undefined;
      if (method !== "GET" && method !== "HEAD") {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.byteLength;
          if (totalBytes > MAX_DEV_RELAY_BYTES) {
            res.statusCode = 413;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(
              JSON.stringify({
                error: "Probe request payload exceeds 64 KiB limit",
              })
            );
            req.destroy();
            return;
          }
          chunks.push(buf);
        }
        bodyBuffer = Buffer.concat(chunks);
      }

      const webReq = new Request(fullUrl, {
        method,
        headers,
        body: bodyBuffer && bodyBuffer.byteLength > 0 ? new Uint8Array(bodyBuffer) : undefined,
      });

      const webRes = await handleWorkerApiRequest(webReq, {});
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : "Local dev relay error",
        })
      );
    }
  };

  return {
    name: "hueprint-dev-edge-relay",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, "src/web"),
  publicDir: path.resolve(__dirname, "public"),
  plugins: [react(), hueprintDevEdgeRelayPlugin()],
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
