# CLI 参数与配套生态

## 1. ModelPrism Skill CLI 子命令一览

入口脚本：`node <SKILL_DIR>/scripts/modelprism.mjs <command> [options]`

| 子命令 | 用途 | 常用参数 |
| :--- | :--- | :--- |
| `discover` | 探测 `/models` 并筛选推荐样本 | `--base-url <url>` `[--max-pick 4]` `[--header "K: V"]` |
| `check` | 单模型检测（Claude 自动优先 Anthropic Messages） | `--base-url <url>` `--model <id>` `[--preset quick\|standard\|deep\|stealth]` `[--auto-stage2]` `[--with-sig]` |
| `audit` | 批量站点巡检（采样 + 两两查重 + 取证 + 验签） | `--base-url <url>` `[--models m1,m2 \| --auto-pick 4]` `[--auto-stage2]` `[--include-stealth]` `[--with-sig]` |
| `compare` | 双端 A/B 实时对比 | `--base-url-a ...` `--model-a ...` `--model-b ...` `[--mode same_gateway\|cross_provider]` `[--with-cross-sig]` |
| `sig-check` | Claude 1-bit 思考签名自验或互验 | `--base-url <url>` `--model <id>` `[--peer-base-url ...]` `[--peer-model ...]` |
| `forensics` | 零网络离线深度取证 | `--input <file.json>` `[--out forensics.json]` `[--report-md report.md]` |
| `plan` | 离线生成 1:1 Subagent 自检调度单 | `[--preset stealth\|quick\|standard]` `[--claimed <refId>]` `--out plan.json` |
| `score` | 对 Subagent 答卷或外部样本离线评分 | `--input responses.json` `--plan plan.json` `[--source-mode subagent_self_audit]` |
| `score-compare` | 同宿主双档位 Subagent 答卷离线 A/B 对比 | `--input-a a.json` `--input-b b.json` `--plan-a plan.json` `--mode same_gateway` |
| `library` | 查询内置 223 套基线与本地基线库 | `library list [--query claude]` / `library show --id <id>` |
| `baseline` | 本地自定义基线持久化管理 | `baseline enroll` / `baseline list` / `baseline delete` |

## 2. 配套生态仓库

- **ModelPrism Skill（Preview）**：零外部依赖 Agent Skill（支持 Claude Code、Codex、Cursor、Antigravity）：
  ```sh
  npx skills add SoraStr/ModelPrismSkill
  ```
  仓库地址：<https://github.com/SoraStr/ModelPrismSkill>
- **HuePrintTool（CLI / TUI）**：面向终端交互、内网环境与 CI/CD 流水线的本地命令行工具：
  ```sh
  npx --allow-git=all github:SoraStr/HuePrintTool
  ```
  仓库地址：<https://github.com/SoraStr/HuePrintTool>

## 3. 论文与开源许可

- **论文与方法学**：*Talk Is Cheap, Show Me Your Colors: Low-Budget Consistency Auditing for Aggregated LLM Services*（作者：**Xiguan He**、**Siqi Li**），预印本 DOI：<https://doi.org/10.5281/zenodo.24340930>
- **双协议开源许可**：
  - 源码、Worker 与测试套件（`src/`、`worker/`、`tests/`）：**MIT License** — Copyright (c) 2026 **Kirarin**
  - 预构建参考指纹库（`public/data/`）、实证阈值与文档：**CC BY 4.0**
