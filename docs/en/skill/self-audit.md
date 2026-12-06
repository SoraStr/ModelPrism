# Zero-Key Subagent Self-Audit Protocol

When a user asks to verify the host agent's own underlying model without supplying an external API key, `skills/modelprism/` enforces a strict **6-step anti-contamination protocol**.

## Two Hard Guardrails

::: danger Never Answer Consecutively in One Context
Answering 30 color probes inside a single conversation induces severe negative or positive autocorrelation and invalidates statistics. **Every probe MUST run in a fresh, blank-context read-only Subagent (1 prompt = 1 subagent).**
:::

1. **Host Capability Check**: If the host environment cannot spawn isolated subagents, stop immediately and explain why single-context answering is statistically invalid.
2. **Pre-Run Budget Disclosure**: Run `plan` first and share the `budgetDisclosure` count and system-prompt token overhead with the user before dispatching subagents.

## Workflow

1. **Generate a Blind Schedule** (prefer `stealth` 32-call implicit CSS for coding assistants):
   ```sh
   node <SKILL_DIR>/scripts/modelprism.mjs plan \
     --preset stealth \
     --claimed anthropic/claude-opus-5.5 \
     --out self-plan.json
   ```
2. **Dispatch 1:1 Isolated Subagents**: Send only `job.subagentPrompt` verbatim — never mention `ModelPrism`, `HuePrint`, or fingerprinting.
3. **Score Collected Responses Offline**:
   ```sh
   node <SKILL_DIR>/scripts/modelprism.mjs score \
     --input self-responses.json \
     --plan self-plan.json \
     --claimed anthropic/claude-opus-5.5 \
     --source-mode subagent_self_audit \
     --harness "Antigravity" \
     --out self-scored.json \
     --report-md self-report.md
   ```

::: tip Channel-Free Composite Match Score
When running with `--source-mode subagent_self_audit`, the engine automatically enables channel-free composite scoring (`scoreBreakdown.channelSignalsExcluded = true`): scores reflect only the fused color base ($\tau \mapsto 75$), permutation confidence, color dispersion, and ABG-Core gating, **excluding API channel telemetry** (thinking signatures, response IDs, tokens, or prompt-injection deductions) that host subagents cannot observe.
:::

## Dual-Tier Host Comparison (`score-compare`)

Dispatch the same `self-plan.json` across two model tiers on the same host (e.g., flagship vs. lightweight) and run `score-compare --mode same_gateway`. Identical host system prompts cancel out cleanly across both batches.
