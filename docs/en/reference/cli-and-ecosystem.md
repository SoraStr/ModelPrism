# CLI & Companion Ecosystem

## 1. ModelPrism Skill CLI Commands

Entrypoint: `node <SKILL_DIR>/scripts/modelprism.mjs <command> [options]`

| Command | Summary | Common Flags |
| :--- | :--- | :--- |
| `discover` | Probe `/models` and rank recommended models | `--base-url <url>` `[--max-pick 4]` `[--header "K: V"]` |
| `check` | Single-model verification (Claude Anthropic-first) | `--base-url <url>` `--model <id>` `[--preset quick\|standard\|deep\|stealth]` `[--auto-stage2]` `[--with-sig]` |
| `audit` | Batch site audit + pairwise collisions + forensics | `--base-url <url>` `[--models m1,m2 \| --auto-pick 4]` `[--auto-stage2]` `[--include-stealth]` `[--with-sig]` |
| `compare` | Live A/B endpoint comparison | `--base-url-a ...` `--model-a ...` `--model-b ...` `[--mode same_gateway\|cross_provider]` `[--with-cross-sig]` |
| `sig-check` | Claude 1-bit thinking-signature check | `--base-url <url>` `--model <id>` `[--peer-base-url ...]` `[--peer-model ...]` |
| `forensics` | Offline JSON analysis (CLI or WebUI exports) | `--input <file.json>` `[--out forensics.json]` `[--report-md report.md]` |
| `plan` | Generate 1:1 Subagent self-audit plan | `[--preset stealth\|quick\|standard]` `[--claimed <refId>]` `--out plan.json` |
| `score` | Score Subagent or external responses offline | `--input responses.json` `--plan plan.json` `[--source-mode subagent_self_audit]` |
| `score-compare` | Compare two host tiers offline | `--input-a a.json` `--input-b b.json` `--plan-a plan.json` `--mode same_gateway` |
| `library` | Query 220 reference baselines and the custom store | `library list [--query claude]` / `library show --id <id>` |
| `baseline` | Manage custom local baselines | `baseline enroll` / `baseline list` / `baseline delete` |

## 2. Companion Tools

- **ModelPrism Skill (Preview)**: Standalone zero-dependency Agent Skill (`npx skills add SoraStr/ModelPrismSkill`, <https://github.com/SoraStr/ModelPrismSkill>).
- **HuePrintTool (CLI / TUI)**: Local terminal tool for CI/CD and private intranet gateways (`npx --allow-git=all github:SoraStr/HuePrintTool`, <https://github.com/SoraStr/HuePrintTool>).

## 3. Paper & Dual License

- **Paper**: *Talk Is Cheap, Show Me Your Colors: Low-Budget Consistency Auditing for Aggregated LLM Services* by **Xiguan He** and **Siqi Li** — DOI: <https://doi.org/10.5281/zenodo.24340930>.
- **License**:
  - Source code, Worker, and tests (`src/`, `worker/`, `tests/`): **MIT License** — Copyright (c) 2026 **Kirarin**.
  - Pre-built reference fingerprint library (`public/data/`), empirical thresholds, and documentation: **CC BY 4.0**.
