# ModelPrism (棱镜)

[简体中文](./README-ZH.md) | [ModelPrism Skill (Preview)](https://github.com/SoraStr/ModelPrismSkill) | [CLI / TUI Tool](https://github.com/SoraStr/HuePrintTool) | [Preprint Paper (DOI)](https://doi.org/10.5281/zenodo.24340930)

**ModelPrism** is the public, stateless web application built on **HuePrint** (*影色舞*) — a black-box LLM identity verification and consistency auditing method powered by **RGB100 color-preference geometry**, unbiased regularized U-statistic energy distance, 999-permutation testing, implicit CSS canary probes, and Anthropic 1-bit thinking-signature integrity checks.

Designed for **Cloudflare Workers Paid** (`Static Assets` + zero-log stateless `/api/probe` & `/api/models` edge relay + native Edge Rate Limiting). All statistical scoring, reference matching, and 3D color-cloud visualization run **100% inside the browser**.

---

## Key Capabilities

### 1. Easy Mode, Expert Mode & Offline Demos
- **Easy Mode Wizard**: 4-step guided workflow supporting third-party relays, official/cloud APIs, and A/B endpoint comparisons. Includes one-click `/models` discovery, batch sweeps (up to 6 models), per-concern checklists, clear separation between **connection/API failures** and **model anomalies**, and full JSON site-audit export.
- **Expert Mode & Visual Forensics**: Interactive **3D RGB100 point-cloud canvas**, per-prompt **Color DNA** swatch comparison strips, Top-K candidate ranking, statistical telemetry drawer, and one-click promotion from any Easy Mode card.
- **Zero-Key Offline Demos**: Ships 4 held-out replay scenarios (`Match`, `Swap`, `Same-Family Substitution`, `Drift`) so visitors can explore the full verification workflow without entering an API key.
- **Built-in Reference Library**: **220 baselines across 48 vendors** (`209` with Stealth implicit CSS canary baselines, `132` with dual-profile CoT-low baselines), plus browser-local custom baseline enrollment and management.
- The library groups these baselines into **216 entries**. GPT Base and Pro share one scoring reference for each version and codename. Requests keep the exact model ID you entered. Host-specific baselines remain selectable within an entry.

### 2. Rigorous HuePrint Verification Engine (`src/core/`)
- **Two-Stage Independent Verification**: 30-call Quick screening followed by a fresh, independent **60-call Stage-2 confirmation** (`stage2_confirm`, reducing same-label false positives from `14/100` to `1/100` when the reference baseline has 6+ reps/cell) alongside an optional cheaper 30-call `append` mode. Statistical cutoffs (`B10_stage1`, `B10_stage2`, `B3v3`, `B6v6`) match the effective joint repetition depth `min(queryMedReps, refMedReps)` so sparse 2–3 rep baselines are never judged against tighter 6v6 cutoffs.
- **Strict Sufficiency Gates**:
  - Failed HTTP/network requests count in the validity denominator — thin or failing runs halt cleanly at `insufficient_data` with full 4-count accounting (planned, responded, valid colors, qualified prompt groups) instead of producing false mismatches.
  - Reference-side joint-qualified cell gating halts at `insufficientReference` when a custom or sparse baseline lacks enough repeated overlapping prompts, and baseline enrollment enforces minimum coverage (`>= 4` valid groups, `>= 3` groups with `>= 2` repeats, `>= 8` valid colors).
- **Dual-Mode A/B Endpoint Comparison**:
  - **Same-Gateway Re-check** (`same_gateway`): Unbiased U-energy / regularized energy corroborated by multi-scale `hybrid` distance (`<= 1.30 * tau_hybrid`) for before/after drift or proxy checks.
  - **Cross-Provider Comparison** (`cross_provider`): Multi-scale `hybrid` distance calibrated against HuePrint Study S2 (`18` genuine and `135` impostor pairs locked as regression fixtures in `tests/fixtures/s2-multiprovider.json`; `0.441` is the in-sample zero-FAR cutoff on Study S2 `6v6`, with ~`1.8%–2.7%` false-pass across equivalent windows). Easy Mode defaults cross-provider comparisons to Standard (60 calls/side, 20 prompts), and Expert/CLI Deep mode runs the paper's `20×6` (120 calls/side) schedule. Quick, Standard, mixed and Stealth comparisons are preliminary (`lowBudgetScreening`). Recheck with bilingual Deep (20 groups × 6 per side). Missing groups, fewer than two valid samples in any group, or a median below six on either side keep the comparison preliminary.
- **Observations Separated from Confirmed Causes**: Split response signatures, elevated reply dispersion (`Δ`), input-token variance, hidden system prompts, and reported-model discrepancies are surfaced as objective signals rather than over-claiming mixed underlying models (and never cap a verified `match` down to 55); same-family matches are reported direction-neutrally.
- **CoT-Aware Dual-Profile Scoring**: Automatically detects reasoning/thinking traces and scores both `standard` and qualified `cot_low` baselines (requiring repeated cell coverage), selecting the closer profile with CoT-safe `side_jsd`.
- **Disclosed Limitations**: Fixed public prompts, reference samples, and probe ordering cannot prevent a malicious relay from replaying colors directly from the published reference distribution (see paper Supplement L); same-family swaps exhibit ~`7%–16%` EER (Table S15), and GPT base vs. `-pro` variants share nearly indistinguishable color priors.

### 3. Protocols, Claude Forensics & Plain HTTP Support
- **Supported Protocols**: `auto`, OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, and Cloudflare Workers AI / AI Gateway.
- **Claude Auto-Protocol**: When `protocol` is `auto` and a Claude-family model is targeted, ModelPrism probes **Anthropic Messages (`/v1/messages`) first** and falls back seamlessly to OpenAI Chat Completions if unsupported.
- **Anthropic 1-Bit Thinking-Signature Integrity Check**: Supports a 3-call single-endpoint self-check (verifying the unmodified thinking block returns HTTP 200 as a control turn before confirming a 1-bit flip returns HTTP 400) and 3-call cross-endpoint signature verification against a trusted reference endpoint (needed to rule out self-signed relays), plus automated detection of forged UUID signatures, non-Base58 `msg_01` IDs, oversized zero-think signatures, and probe-interception (`pong`) traps.
- **Custom HTTP Headers**: Multi-line `Key: Value` or JSON paste-to-split headers across Check, Compare (per side), Easy Mode, and custom baseline enrollment.
- **Plain HTTP Endpoints**: Supports public HTTP domains, raw IPs, and custom ports via Cloudflare Workers raw TCP sockets (`cloudflare:sockets` in `worker/socketHttp.ts`), as well as `127.0.0.1` / LAN endpoints (`Ollama`, `vLLM`, `LM Studio`) via Browser Direct mode.

---

## Architecture & Zero-Trust Privacy

1. **100% Client-Side Verification Engine**:
   - The library of 220 reference baselines (`/data/reference-library.json`), prompt battery (`/data/prompts.json`), calibrated thresholds (`/data/thresholds.json`), RGB100 distance metrics, 999-permutation tests, and 3D point-cloud renderer all execute **exclusively in the browser**.
2. **Dual Transport Modes** (switchable in UI):
   - **Edge Relay (No CORS)** *(default)*: Forwards single-probe requests (`POST /api/probe`) and model-list requests (`POST /api/models`) strictly in-memory through the same-origin Cloudflare Worker, bypassing upstream CORS restrictions. Deployed with `observability.enabled = false` — **zero request logs, zero KV/D1/R2 persistence**.
   - **Browser Direct**: Sends `fetch()` directly from the browser so API keys never pass through the Worker edge. Supports CORS-enabled APIs (OpenRouter, Anthropic direct-browser header, CORS gateways) and localhost/LAN servers via W3C Local Network Access (`targetAddressSpace`).
3. **Zero Key Persistence**:
   - API keys exist only in React tab memory and disappear when the tab closes. Custom baselines save **color distributions only** to `localStorage` (`hueprint-public-baselines-v1`).

---

## Edge Relay Security Hardening (`worker/`)

- **SSRF & Redirect Re-Validation (`worker/probeHandler.ts`)**: Blocks loopback, RFC1918 private networks, CGNAT (`100.64.0.0/10`), cloud metadata endpoints (`169.254.169.254`, `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`), IPv6 ULA/link-local/NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), obfuscated numeric IPs, internal TLDs, and non-HTTP database/cache ports. Follows up to 3 redirects manually (`redirect: "manual"`), rejecting POST-to-GET `303` conversions, re-validating every hop, and stripping credentials/custom headers on any origin change.
- **Cross-Origin Abuse Protection**: Enforces Fetch Metadata (`Sec-Fetch-Site` rejects `cross-site` and `same-site`) and strict tuple-origin matching (`Origin` must equal deployment origin; `"null"` opaque origins are rejected), plus explicit `localhost`/`127.0.0.1`/`[::1]` Host validation on the Vite dev middleware (`vite.config.ts`).
- **Native Edge Rate Limiting (`wrangler.jsonc`)**: Uses Cloudflare's `PROBE_RATE_LIMITER` (`240` requests / `60s` per client IP, bucketing IPv6 clients by `/64` prefix) with an in-isolate fallback limiter.
- **Payload Bounds, CSP & Secret Redaction (`worker/index.ts`)**: Caps requests at 64 KiB, upstream responses at 512 KiB, upstream timeouts at 45s, blocks forbidden/hop-by-hop headers (such as `Cookie`, `Host`, `Forwarded`, `CF-*`) while validating custom header syntax/count/length, applies strict CSP and security headers, and scrubs secrets from all error messages.

---

## Project Structure

```text
ModelPrism/
├── public/
│   ├── data/
│   │   ├── prompts.json               # Standard & Stealth implicit CSS probe battery
│   │   ├── reference-library.json     # 220 reference baselines
│   │   ├── thresholds.json            # Calibrated B10 / B3v3 / B6v6 / S2 cutoffs
│   │   └── demo-scenarios.json        # 4 held-out offline replay scenarios
│   ├── _headers
│   └── theme-init.js
├── src/
│   ├── core/                          # Browser/Node verification & forensics engine
│   │   ├── collector.ts               # Multi-protocol collector + Claude auto fallback + 1-bit sig check
│   │   ├── metrics.ts                 # RGB100 energy, U-stat, hybrid, JSD, permutation, anomalies
│   │   ├── verdict.ts                 # Sufficiency gates, ABG-Core attribution, A/B compare
│   │   ├── parser.ts                  # Color & reasoning parser (v3)
│   │   ├── prompts.ts                 # Preset schedules & disjoint Stage-2 planning
│   │   ├── modelBinding.ts            # Smart request-ID <-> baseline binding
│   │   ├── customHeaders.ts           # Header parsing & redaction helpers
│   │   ├── library.ts                 # Reference library & custom baseline conversion
│   │   ├── i18n.ts                    # Bilingual core verdict copy (zh-CN / en-US)
│   │   └── types.ts
│   └── web/                           # React 19 + Spectral Glass WebUI
│       ├── api.ts                     # Browser-local stream runner & custom baseline store
│       ├── easy/                      # Easy Mode discovery, planning & suspicion evaluator
│       ├── components/                # Easy wizard/report, Check, Compare, Library, 3D RGB cube
│       ├── i18n/webI18n.ts            # Bilingual UI strings
│       ├── releaseNotes.ts            # Versioned What's New changelog
│       └── styles/                    # Spectral Glass design tokens (light & dark themes)
├── worker/
│   ├── index.ts                       # Cloudflare Worker entry + security headers / CSP
│   ├── probeHandler.ts                # Hardened /api/probe & /api/models edge relay
│   └── socketHttp.ts                  # Raw HTTP/1.1 client over cloudflare:sockets
├── tests/
│   ├── publicWeb.test.ts              # Relay hardening, engine gates, S2 18+135 regression suite
│   ├── easyMode.test.ts               # Easy Mode plans, checklist, SSR report hero & copy invariants
│   ├── forensics.test.ts              # Anthropic thinking, 1-bit sig check, Claude auto fallback
│   └── fixtures/s2-multiprovider.json # HuePrint Study S2 regression fixture
└── wrangler.jsonc
```

---

## Local Development

Requires **Node.js >= 20**.

```bash
npm install

# Start Vite dev server (includes local /api/probe & /api/models relay middleware)
npm run dev

# Typecheck & run the full Vitest suite (49 tests across 3 suites)
npm run typecheck
npm test

# Production build & local Cloudflare Worker preview
npm run preview:worker
```

---

## Deploy to Cloudflare Workers Paid

### Option A: CLI Deploy

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` builds `./dist` and deploys `worker/index.ts`, static assets, and the `PROBE_RATE_LIMITER` binding configured in [`wrangler.jsonc`](./wrangler.jsonc).

### Option B: Cloudflare Git Integration

1. Push this repository to GitHub / GitLab.
2. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Import a repository**:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
3. Bind a custom domain under **Settings -> Domains & Routes** if desired.

---

## Companion Ecosystem

- **ModelPrism Skill (Preview)** — Standalone, zero-dependency Agent Skill for Claude Code, Codex, Cursor, and Antigravity (full CLI pipeline, offline forensics for exported `hueprint-site-audit-*.json`, and zero-API-key Subagent Self-Audit):
  ```bash
  npx skills add SoraStr/ModelPrismSkill
  ```
  Repository: [SoraStr/ModelPrismSkill](https://github.com/SoraStr/ModelPrismSkill)
- **HuePrintTool (CLI / TUI)** — Local terminal tool for CI/CD pipelines and private intranet gateways:
  ```bash
  npx --allow-git=all github:SoraStr/HuePrintTool
  ```
  Repository: [SoraStr/HuePrintTool](https://github.com/SoraStr/HuePrintTool)

---

## Attribution & License

- **Research Method & Paper**: *Talk Is Cheap, Show Me Your Colors: Low-Budget Consistency Auditing for Aggregated LLM Services* by **Xiguan He** and **Siqi Li** — DOI: [10.5281/zenodo.24340930](https://doi.org/10.5281/zenodo.24340930).
- **Dual License** (see [`LICENSE`](./LICENSE)):
  - Source code, Worker, and test suites (`src/`, `worker/`, `tests/`): **MIT License** — Copyright (c) 2026 **Kirarin**.
  - Pre-built reference fingerprint library (`public/data/`), empirical thresholds, and documentation: **CC BY 4.0**.
