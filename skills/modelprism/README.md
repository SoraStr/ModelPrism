# ModelPrism Skill

[简体中文](./README-ZH.md) | [WebUI](https://modelprism.ink) | [Docs](https://docs.modelprism.ink/en/) | [Main Repo](https://github.com/SoraStr/ModelPrism) | [CLI / TUI](https://github.com/SoraStr/HuePrintTool) | [Preprint Paper (DOI)](https://doi.org/10.5281/zenodo.24340930)

Standalone, zero-dependency Agent Skill edition of **ModelPrism (HuePrint / 影色舞)** for black-box LLM identity verification, A/B endpoint comparison, Claude 1-bit thinking-signature checks, offline audit forensics, custom baseline enrollment, and zero-API-key Subagent Self-Audit.

Ships a prebuilt single-file Node.js CLI (`scripts/modelprism.mjs`) and a compressed built-in reference library (`data/reference-library.json.gz`, **226 baselines across 48 vendors**) — no main repository checkout and no runtime `npm install` required.

Compatible with **Claude Code**, **Codex**, **Cursor**, **Antigravity**, **OpenClaw**, and any coding assistant supporting the Agent Skills specification.

---

## Install & Requirements

- **Runtime**: **Node.js >= 18** (zero third-party runtime dependencies).
- **Install via Skills CLI (Recommended)**:
  ```bash
  npx skills add SoraStr/ModelPrismSkill
  ```
- **Manual install**: Copy or clone this skill directory directly into your agent's skills folder (for example `~/.agents/skills/modelprism` or `.claude/skills/modelprism`).

---

## Using with Your Coding Agent

Once installed, you do not need to memorize CLI flags — ask your coding agent in plain language:

- **Audit a third-party relay or aggregator**:
  > "Use ModelPrism to check `https://relay.example.com/v1` — discover which models are available, confirm the probe budget with me first, then audit `claude-opus-5-5` and `gpt-6.3-astra`."
- **Verify a single endpoint (with Claude thinking-signature check)**:
  > "Run a Standard ModelPrism check on `claude-opus-5-5` at `https://relay.example.com/v1` using the API key in `$RELAY_API_KEY`, including a 1-bit thinking signature check."
- **Compare two endpoints**:
  > "Compare endpoint A and endpoint B for `mistral-small-3.2` in `cross_provider` mode and tell me if they look like the same underlying weights."
- **Zero-API-key Subagent Self-Audit**:
  > "Use ModelPrism to self-audit what model you are actually running right now by spawning isolated blind subagents."
- **Offline forensic review of an existing audit JSON**:
  > "Run ModelPrism forensics on `./hueprint-site-audit.json` and explain any suspicious routing, shared-backend overlap, or telemetry anomalies in plain language."
- **Enroll a custom or host-wrapped Agent baseline**:
  > "Enroll a local ModelPrism baseline for my custom endpoint (or enroll a wrapped subagent baseline for this IDE host)."

Before sending paid API probes or spawning subagents, the skill protocol (`SKILL.md`) discloses the planned call budget and waits for your confirmation.

---

## Capabilities & Built-in Library

- **Built-in Reference Library (`data/reference-library.json.gz`)**:
  - **226 baselines across 48 vendors**, grouped into **218 model entries** (`215` with Stealth implicit CSS baselines, `134` with dual-profile `cot_low` reasoning baselines, and `8` host-wrapped Agent baselines across Antigravity Desktop, Codex Desktop, and ChatGPT Dot).
  - GPT Base and Pro tiers of the same version and codename share one scoring reference while keeping the exact request model ID you enter.
- **Active Endpoint Auditing (`discover`, `check`, `audit`, `compare`, `sig-check`)**:
  - Supports `quick` (30-call screen), `standard` (60-call check), `deep`, `stealth` (32-call implicit CSS), and fresh independent 60-call Stage-2 confirmation (`stage2_confirm`), with strict `insufficient_data` sufficiency gates.
  - `--protocol auto` probes **Anthropic Messages (`/v1/messages`)** first for Claude-family models and falls back seamlessly to OpenAI Chat Completions if unsupported.
  - Supports 3-call Claude 1-bit thinking-signature self-check and cross-endpoint verification against a trusted reference endpoint.
  - A/B comparison distinguishes same-gateway before/after checks (`same_gateway`) from cross-provider checks (`cross_provider`, calibrated on HuePrint Study S2).
- **Offline Deep Forensics (`forensics`)**:
  - Works on both Skill CLI outputs and ModelPrism WebUI exports (`hueprint-site-audit-*.json`) with zero network calls.
  - Runs pairwise similarity checks across models on the same relay to flag suspected shared backends, scans for leaked non-official control tags, analyzes syntax/color patterns, and records non-deducting telemetry diagnostics (such as response ID patterns, billed input length notices, and token-count anomalies).
- **Zero-API-Key Subagent Self-Audit (`plan`, `score`, `score-compare`)**:
  - Generates blind 1:1 probe schedules for fresh isolated subagents (preferring `stealth` CSS prompts on coding assistants to reduce host system-prompt bias), scores responses offline without channel-telemetry deductions, and supports same-host tier-vs-tier comparison (`score-compare`) to cancel out host prompt shift.
- **Custom & Agent Baseline Management (`baseline`)**:
  - Enroll bare-API custom models (`baseline enroll`) or 280-probe host-wrapped Agent baselines (`baseline subagent-plan`, `subagent-enroll`, `merge-library`, `list`, `delete`) stored in `~/.modelprism-skill/baselines.json`.

---

## Known Limitations & Scope

ModelPrism is an **out-of-band statistical consistency audit**, not cryptographic hardware attestation:

- **Public probe & reference exposure**: The prompt battery, call schedules, and reference distributions are public. As noted in HuePrint Supplement L, an adversarial relay that actively looks up prompts and replays colors from the public reference library can defeat black-box color checks.
- **Same-family & configuration boundaries**: Close same-family swaps exhibit ~`7%–16%` EER (paper Table S15). Black-box color preferences cannot reliably distinguish same-weight reasoning-budget tiers, mild quantization (e.g., bf16 vs fp8/int4), or GPT Base vs Pro billing tiers.
- **Claude 1-bit signature boundary**: A single-endpoint 1-bit check confirms strict signature validation on that endpoint, but cannot rule out a relay that self-signs and self-verifies. Proving official provenance requires cross-endpoint verification (`--peer-base-url` / `--with-cross-sig`) against a trusted official endpoint.
- **Host system-prompt shift**: Subagent self-audits carry the host IDE/assistant's system prompt and default sampling; an unattributed deviation alone does not prove model substitution. Prefer `stealth` probes, same-host `score-compare`, or an enrolled Agent baseline for that host.
- **Diagnostic-only telemetry**: Long billed input notices (legacy `injected_system_prompt`) and `impossible_token_arithmetic` are informational diagnostics only — they do not deduct points from the match score.

---

## CLI Quick Reference

You can also invoke the standalone CLI directly without an agent (`node scripts/modelprism.mjs <command>`).

> **API Key Safety**: Avoid putting plaintext secrets directly in shell commands where they enter shell history. Prefer pre-exporting an environment variable (`--api-key-env <VAR>`) or reading from a restricted file (`--api-key-file <PATH>`). All CLI stdout JSON and `--out` archives automatically redact secrets.

```bash
# 1. Inspect the built-in library (226 baselines across 48 vendors)
node scripts/modelprism.mjs library list --query claude

# 2. Discover models on an endpoint (reads key from $RELAY_API_KEY)
node scripts/modelprism.mjs discover \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY

# 3. Single-model Standard check (60 calls, default standard60-v16; auto Stage-2 + Claude 1-bit sig)
node scripts/modelprism.mjs check \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY \
  --model claude-opus-5-5 \
  --preset standard --auto-stage2 --with-sig \
  --out check.json --report-md check-report.md

# 4. Multi-model relay audit (pairwise shared-backend check + forensics + optional 1-bit sig)
node scripts/modelprism.mjs audit \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY \
  --models claude-fable-5-2,claude-opus-5-5,claude-sonnet-5-5 \
  --preset standard --with-sig \
  --out site-audit.json --report-md site-report.md

# 5. Cross-provider A/B comparison (keys read from $KEY_A and $KEY_B; use deep 20x6 for confirmation)
node scripts/modelprism.mjs compare \
  --base-url-a https://provider-a.example/v1 --model-a mistral-small-3.2 --api-key-env-a KEY_A \
  --base-url-b https://provider-b.example/v1 --model-b mistral-small-3.2 --api-key-env-b KEY_B \
  --mode cross_provider --preset deep --report-md compare.md

# 6. Claude 1-bit thinking-signature check (add --peer-base-url for cross-endpoint verification)
node scripts/modelprism.mjs sig-check \
  --base-url https://relay.example.com/v1 --model claude-opus-5-5 --api-key-env RELAY_API_KEY

# 7. Offline deep forensics on CLI or WebUI exported JSON
node scripts/modelprism.mjs forensics \
  --input ./hueprint-site-audit.json --report-md forensics-report.md

# 8. Zero-API-key Subagent Self-Audit (plan -> 1:1 isolated subagents -> offline score)
node scripts/modelprism.mjs plan --preset stealth --claimed anthropic/claude-opus-5.5 --out plan.json
node scripts/modelprism.mjs score --input responses.json --plan plan.json \
  --source-mode subagent_self_audit --harness "Claude Code" --report-md self-report.md

# 9. Manage local custom & Agent-wrapped baselines (~/.modelprism-skill/baselines.json)
node scripts/modelprism.mjs baseline list
node scripts/modelprism.mjs baseline subagent-plan \
  --model google/gemini-helium --agent "Antigravity Desktop" \
  --subscription "Google AI Ultra 5x" --reasoning-effort low --out enroll-plan.json
```

See [SKILL.md](./SKILL.md) for the full agent protocol and [references/cli-reference.md](./references/cli-reference.md) for all **11 subcommands**, exit codes (`0` / `1` / `2` / `130`), environment variables, and JSON schemas.

---

## Standard-Mode Match Score (`standard60-v16`)

For an initial 60-call Standard check against a claimed direct-API reference that passes as consistent, `scoreBreakdown.standardScore.version` records the active calibration policy (current default: `standard60-v16`):

- **>= 16 comparable cells**: Applies exact-moment sparse-hinge stratified permutation calibration (exact weighted histogram enumeration when total distinct allocations `<= 3999`, or exact Besag–Clifford sequential stratified Monte Carlo up to `B_max = 19,999` with `h = 2500` otherwise; combined cap of `-6` points).
- **12–15 comparable cells**: Soft-capped at `84` before channel deductions.
- **< 12 comparable cells**: Soft-capped at `79`, or halted as `insufficient_data` if minimum coverage is not met.

**Reading the number**: A score of `90` is not a 90% authenticity probability, and closely related models can both score high. Verdict and score are computed by separate rules, so a report can be consistent at `85`. Subagent self-audits, blind checks, and Stage-2 confirmations keep their own scoring rules.

---

## Local Development & Build

Running the packaged CLI requires no `npm install`. Only install dev dependencies when modifying `src/` inside this skill directory:

```bash
npm install         # Install TypeScript, esbuild, and Vitest dev dependencies
npm run typecheck   # Strict TypeScript check
npm run build       # Rebuild zero-dependency scripts/modelprism.mjs
npm test            # Run isolation, core regression, forensics, and black-box CLI E2E tests
npm run verify      # Run typecheck + build + test in one step
```

---

## Research Citation & License

- **Method & Preprint**: *Talk Is Cheap, Show Me Your Colors: Low-Budget Consistency Auditing for Aggregated LLM Services* (**Xiguan He**, **Siqi Li**) — DOI: [10.5281/zenodo.24340930](https://doi.org/10.5281/zenodo.24340930).
- **License**: MIT
