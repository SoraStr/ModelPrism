# ModelPrism Skill Overview

`skills/modelprism/` is a standalone, zero-dependency Agent Skill compatible with Claude Code, Codex, Cursor, and Antigravity. It runs on **Node.js >= 18** with zero external `node_modules` dependencies and bundles the full compressed library of 224 reference baselines (`data/reference-library.json.gz`).

## Installation

```sh
npx skills add SoraStr/ModelPrismSkill
```

## Key Advantages

1. **No Browser Network Limits**: Uses native Node.js `fetch`, bypassing CORS and HTTPS Mixed Content limits for public HTTP, custom ports, `localhost`, and LAN services.
2. **Full-Pipeline Automation**: Chains `/models` discovery, multi-model batch audits, automatic 60-call Stage-2 confirmation, pairwise $C_k^2$ collision matrices, and Claude 1-bit signature checks.
3. **Zero-API-Key Subagent Self-Audit**: Fingerprints the host agent's own underlying model via isolated 1-prompt-per-subagent dispatch.

## Command Quick Reference

| Command | Purpose |
| :--- | :--- |
| `discover` | Query `/models` and rank recommended audit targets |
| `check` | Single-model verification with Claude Anthropic-first auto protocol |
| `audit` | Batch site audit + pairwise similarity matrix + forensics + optional sig-check |
| `compare` | Live A/B endpoint comparison (`same_gateway` or `cross_provider`) |
| `sig-check` | Claude 1-bit thinking-signature self-check or cross-endpoint verification |
| `forensics` | Zero-network offline audit JSON analysis (CLI or WebUI exports) |
| `plan` / `score` / `score-compare` | Zero-key Subagent self-audit scheduling and offline scoring |
| `library` / `baseline` | Inspect 224 built-in baselines and manage `~/.modelprism-skill/baselines.json` |
