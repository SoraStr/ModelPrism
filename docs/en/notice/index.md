# Before You Start

Before running probes against any LLM endpoint, third-party relay, or local server, please review the capability boundaries, sampling requirements, privacy guarantees, and transport constraints below so you do not misread results or waste quota.

## 1. Know the Capability Boundaries First

::: warning Black-Box Color Fingerprinting Is Not Omniscient
Color-preference geometry measures implicit palette priors learned during pre-training and post-training. It has well-defined strengths and blind spots.
:::

| Target Behavior | Reliably Detectable via Color Geometry? | Notes & Recommended Action |
| :--- | :--- | :--- |
| **Cross-family model swap** (e.g., claiming Claude while routing to another model family) | **Yes** | Distinct training pipelines yield clearly separated RGB100 distributions; confirm with independent Stage 2 |
| **Same-family variant / generation substitution** | **Partial (~7%–16% EER, Table S15)** | Intra-family gaps are tighter than cross-family gaps (e.g., GPT base vs. `-pro` variants share nearly identical color priors on holdout); use Standard (60 calls) or Stage-2 confirmation alongside telemetry |
| **Mild quantization on the same weights** (`bf16`/`fp8` vs `int4`/`fp4`) | **No** | Empirical results show color priors stay virtually unchanged across mild quantization; this also keeps fingerprints resilient across compliant inference engines |
| **Reduced `reasoning_effort` on the same weights** | **No** | Color geometry tests underlying model identity, not lower reasoning-budget degradation |
| **Multi-provider load balancing vs. mixed-model adulteration** | **Signal only, not proof** | Split response IDs or mild dispersion shifts can reflect normal load balancing of the same weights |
| **Explicit prompt filtering (`pong` traps) or long system prompts** | **Switch strategy** | Switch to **Stealth implicit CSS probes** (`214/225` built-in models covered) when gateways intercept explicit color prompts or inject long system prompts |
| **Replay from the published reference distribution** | **Not defended (public battery limit)** | Prompts, per-cell reference samples, and probe ordering are public and fixed; paper Supplement L notes that a relay replaying from the published reference distribution passes 100% of black-box color checks |

When auditing **Claude endpoints**, pair color fingerprinting with **Anthropic 1-bit thinking-signature integrity checks** (3 calls: confirm the unmodified signature control turn returns HTTP 200 before confirming a 1-bit flip returns HTTP 400; cross-verify against a trusted official endpoint to rule out self-signed relays).

## 2. Sampling Budget, Stage-2 Confirmation & False-Positive Guards

1. **Never treat a 30-call Quick flag as final proof**:
   - Quick mode (30 calls, ~220 visible output tokens) is an initial screen. Whenever it crosses threshold, run the **independent 60-call Stage-2 confirmation (`stage2_confirm`)**.
   - Stage 2 resamples the same prompts with fresh, non-overlapping repetition indices and scores only the new batch, lowering same-label false positives from `14/100` down to `1/100` when the reference baseline has 6+ reps/cell.
2. **Use Standard (60 calls) for unlisted / blind-test models**:
   - Easy Mode defaults to **Standard (60 calls, 20 prompts × 3)** for models outside the 225-model library, reducing false attribution candidates from `14/142` (Quick) down to `3/142` on the S6a benchmark.
3. **Pick the right mode for A/B comparisons**:
   - Use `cross_provider` (Study S2 calibrated `hybrid` distance) and Deep sampling when comparing the same model across distinct cloud hosts. Quick, Standard, mixed and Stealth comparisons are preliminary (`lowBudgetScreening`). Recheck with bilingual Deep (20 groups × 6 per side). Missing groups, fewer than two valid samples in any group, or a median below six on either side keep the comparison preliminary.
4. **Respect `insufficient_data` and `highDispersionUShrinkageRisk`**:
   - Heavy request failures or insufficient valid colors halt cleanly at `insufficient_data` instead of guessing;
   - High self-dispersion (`excessDispersion > +0.08`) can shrink unbiased U-distances toward unrelated models — never declare an impostor identity when `highDispersionUShrinkageRisk` is present.

## 3. API Key Privacy & Choosing the Right Transport

- **Ephemeral API keys**: Keys remain strictly in React tab memory and disappear on reload or tab close. They are never written to `localStorage`, cookies, or exported `hueprint-site-audit-*.json` files.
- **What stays in `localStorage`**: Only UI preferences and user-enrolled custom baseline **color distributions** (`hueprint-public-baselines-v1`).

| Transport Mode | Best For | Security & Limits |
| :--- | :--- | :--- |
| **Edge Relay (default)** | Public HTTPS endpoints without CORS, plus public plain HTTP domains/IPs/ports | Forwards `POST /api/probe` and `POST /api/models` strictly in-memory on Cloudflare Worker (`observability.enabled = false`, zero KV/D1/R2); subject to **240 req / 60s** per IP, **64 KiB** request cap, and strict SSRF blocking |
| **Browser Direct** | Localhost `127.0.0.1` / LAN servers (`Ollama`, `vLLM`, `LM Studio`) and CORS-enabled APIs (e.g., OpenRouter) | Browser sends `fetch()` directly so keys never touch the Worker edge and bypass Edge Relay rate/SSRF limits |

::: tip Local & LAN Endpoints Require Browser Direct
Edge Relay blocks loopback, RFC1918 private networks, CGNAT, and cloud metadata addresses. Always switch to **Browser Direct** when auditing local or intranet inference servers.
:::

## 4. Cost Expectations & Subagent Self-Audit Guardrails

- **Watch hidden token overhead**: Plain color outputs average ~7 visible tokens, but forced CoT reasoning, long default gateway system prompts, multi-model sweeps, and Stage-2 follow-ups increase total token usage. Start with a single model or small batch when testing an unfamiliar endpoint.
- **Zero-key Subagent self-audits (Agent Skill)**: Never answer 30 probes consecutively inside one conversation (autocorrelation destroys statistical validity). Always dispatch **1 fresh, blank-context read-only Subagent per prompt**, preferring `stealth` on coding assistants.
