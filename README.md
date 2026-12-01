# HuePrint Web — Public Stateless WebUI Edition

[简体中文](./README-ZH.md) · [CLI / TUI Tool Repository](https://github.com/SoraStr/HuePrintTool)

**HuePrint Web** (`影色舞`) is the public, zero-persistence web edition of **HuePrint** — a black-box LLM identity verification and consistency audit tool powered by **RGB100 color-preference geometry**, regularized U-statistic energy distance, stratified 999-permutation tests, and implicit CSS/JSON canary probes.

Built for **Cloudflare Workers Paid** (`Static Assets` + stateless `/api/probe` edge relay + native Edge Rate Limiting).

---

## Architecture & Zero-Trust Privacy

1. **100% Client-Side Verification Engine**:
   - The 200-model reference fingerprint library (`/data/reference-library.json`), held-out replay scenarios (`/data/demo-scenarios.json`), prompt schedules, RGB100 distance metrics (`u_reg_clipped` / `energy_hybrid`), 999-permutation testing, and interactive 3D RGB100 point-cloud rendering all execute **inside the user's browser**.
2. **Dual Transport Modes** (toggleable in the UI):
   - **Edge Relay (No CORS)** *(default)*: Sends individual single-probe payloads through the same-origin Cloudflare Worker (`POST /api/probe`), bypassing upstream CORS restrictions on OpenAI, DeepSeek, or custom proxy gateways. Forwarded strictly in-memory with `observability.enabled = false` — **zero request logs, zero KV/D1/R2 storage**.
   - **Browser Direct**: Calls the target LLM endpoint directly from the browser (`fetch()`), so the API key never touches our Worker edge. Supports CORS-enabled APIs (OpenRouter, Anthropic with `anthropic-dangerous-direct-browser-access`, CORS gateways) as well as `127.0.0.1` / LAN endpoints (`Ollama`, `vLLM`, `LM Studio`) via W3C Local Network Access (`targetAddressSpace`).
3. **Browser-Only Custom Baselines**:
   - Enrolling or saving a custom baseline writes **color fingerprint distributions only** to the current browser's `localStorage` (`hueprint-public-baselines-v1`). API keys live exclusively in React tab memory and are cleared as soon as the tab closes.

---

## Edge Relay Hardening (`worker/probeHandler.ts`)

- **SSRF & Redirect Re-Validation**: Rejects loopback, RFC1918 private networks, CGNAT (`100.64.0.0/10`), cloud metadata endpoints (`169.254.169.254`, `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`), IPv6 ULA/link-local/NAT64, numeric IP obfuscation, internal TLDs, and non-HTTP database/cache ports. Follows up to 3 redirects manually (`redirect: "manual"`), re-validating each hop and stripping credentials across domain or scheme boundaries.
- **Cross-Origin Abuse Protection**: Enforces Fetch Metadata (`Sec-Fetch-Site` rejecting `cross-site` and `same-site` requests) plus spec-compliant tuple-origin verification (`Origin` header must match the deployment origin; `"null"` opaque origins are rejected) so third-party websites cannot piggyback on the relay.
- **Cloudflare Workers Paid Edge Rate Limiting**: Uses the native `PROBE_RATE_LIMITER` binding (`240` probe calls / `60s` per client IP — enough for a full 120-call Deep verification or 2×60 Standard A/B comparison per minute) with a bounded in-isolate fallback.
- **Strict Payload Bounds & Secret Redaction**: Enforces a 64 KiB request cap, 512 KiB upstream response cap, 45s upstream timeout, strict header allowlist (never forwarding browser `Cookie` headers), and full secret redaction across any error message.

---

## Local Development

Requires **Node.js >= 20**.

```bash
npm install

# Start Vite dev server with built-in local /api/probe relay middleware
npm run dev

# Typecheck + unit & security test suite
npm run typecheck
npm test

# Build static bundle + preview inside local Wrangler Worker runtime
npm run preview:worker
```

---

## Deploy to Cloudflare Workers Paid

### Option A: One-Command CLI Deploy

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` builds the static frontend into `./dist` and deploys `worker/index.ts` + `./dist` assets + the `PROBE_RATE_LIMITER` edge rate-limit binding defined in [`wrangler.jsonc`](./wrangler.jsonc).

### Option B: Cloudflare Workers Builds (Git Integration)

1. Push this repository to GitHub / GitLab.
2. In the **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
3. Optionally bind a custom domain under **Settings → Domains & Routes**.

---

## Companion CLI / TUI Tool

Need to audit private intranet gateways without CORS, run CI/CD checks, or use the interactive terminal TUI? Run the local CLI directly:

```bash
npx --allow-git=all github:SoraStr/HuePrintTool
```

---

## Attribution & License

- **Research Method & Paper**: *HuePrint: Black-Box LLM Identity Verification via Color-Preference Geometry* by **Xiguan He** and **Siqi Li**.
- **Software Implementation**: Copyright (c) 2026 **Kirarin**, released under the [MIT License](./LICENSE).
