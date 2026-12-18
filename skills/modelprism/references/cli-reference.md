# ModelPrism Skill CLI 完整参数与数据契约速查

运行入口：`node <SKILL_DIR>/scripts/modelprism.mjs <command> [options]`（Node.js ≥ 18，零 `node_modules` 依赖）。

---

## 1. 通用规则

- **流分离**：`stdout` 仅输出合法 JSON；`stderr` 输出实时进度与告警（`--quiet` 可关闭）。
- **防刷屏**：`stdout` 默认输出紧凑摘要（不含数百条原始 `samples[]`）；传 `--out <file.json>` 保存含完整原始样本的全量归档；确需管道直出原始样本时传 `--include-samples`。
- **密钥优先级**：`--api-key-env <VAR>` > `--api-key-file <path>` > `--api-key <val>` > 默认环境变量 `MODELPRISM_API_KEY`（双端优先 `MODELPRISM_API_KEY_A` / `MODELPRISM_API_KEY_B`，且不同源的端点 B 不会回落复用 `MODELPRISM_API_KEY`）。所有输出与落盘文件均自动脱敏。
- **退出码**：
  - `0`：正常完成并产出合法 JSON（含 `mismatch` / `insufficient_data` 正常结论，防止 Agent 误判为崩溃）；
  - `1`：参数错误、文件读取错误或致命运行错误；
  - `2`：仅当传入 `--fail-on-mismatch` 且检测到 `mismatch` / `different_model` / 伪造签名 / 硬证据异常时返回；
  - `130`：收到 `SIGINT` / `SIGTERM` 中断。

---

## 2. 全部 11 个子命令速查

| 子命令 | 用途 | 关键参数 |
| :--- | :--- | :--- |
| `discover` | 探测 `/models` 并匹配参考库推荐抽测列表 | `--base-url <url>` `[--max-pick 4]` `[--header "K: V"]` |
| `check` | 单模型检测（支持 Claude 自动优先 Anthropic Messages 回退 Chat） | `--base-url <url>` `--model <id>` `[--protocol auto]` `[--preset quick\|standard\|deep\|stealth\|stage2_confirm...]` `[--auto-stage2]` `[--stage2-mode independent\|append]` `[--claimed <refId>]` `[--resume-from <s1.json>]` `[--with-sig]` `[--concurrency 6]` `[--out f.json]` `[--report-md r.md]` |
| `audit` | 批量站点审计（多模型采样 + 自动 $C_k^2$ 两两查重 + 深度取证 + 可选签名联验） | `--base-url <url>` `[--models m1,m2 \| --auto-pick 4]` `[--preset standard]` `[--auto-stage2]` `[--include-stealth]` `[--with-sig]` `[--out site.json]` `[--report-md site.md]` |
| `compare` | 双端 A/B 实时对比 | `--base-url-a <urlA>` `--model-a <idA>` `[--base-url-b <urlB>]` `--model-b <idB>` `[--mode same_gateway\|cross_provider]` `[--preset standard]` `[--with-cross-sig]` `[--api-key-env-a VAR]` `[--api-key-env-b VAR]` `[--header-a ...]` `[--header-b ...]` |
| `sig-check` | Claude 1-bit 思考签名自验或双端互验 | `--base-url <url>` `--model <id>` `[--peer-base-url <urlB>]` `[--peer-model <idB>]` `[--peer-api-key-env VAR]` |
| `forensics` | 零网络离线深度取证（兼容 CLI 产物与 ModelPrism WebUI `hueprint-site-audit-*.json`） | `--input <file.json>` `[--out forensics.json]` `[--report-md report.md]` `[--locale zh-CN\|en-US]` |
| `plan` | 生成无污染 1:1 Subagent 自检调度单（离线，不含温度参数，直接使用宿主默认采样） | `[--preset stealth\|quick\|standard\|deep\|stage2_confirm\|stealth_stage2]` `[--claimed <refId>]` `[--seed 20260711]` `[--out plan.json]` |
| `score` | 对 Subagent 自检或外部采集答卷离线评分与取证 | `--input <responses.json>` `[--plan plan.json]` `[--claimed <refId>]` `[--source-mode subagent_self_audit\|external_samples]` `[--harness "Claude Code"]` `[--previous s1.json]` `[--stage2-mode append\|independent]` `[--out scored.json]` `[--report-md report.md]` |
| `score-compare` | 对同宿主机两组不同档位 Subagent 答卷做离线 A/B 对照 | `--input-a <a.json>` `--input-b <b.json>` `[--plan-a plan.json]` `[--label-a "默认档"]` `[--label-b "轻量档"]` `[--mode same_gateway\|cross_provider]` `[--report-md cmp.md]` |
| `library` | 查询内置 223 套基线 + 本地自定义基线库 | `library list [--query claude] [--vendor anthropic]` \| `library show --id <modelId>` |
| `baseline` | 本地自定义与子代理封装基线管理（默认 `~/.modelprism-skill/baselines.json`） | `baseline enroll --base-url <url> --model <id> --id custom/x [--preset standard] [--merge]` \| `baseline subagent-plan --model <m> --agent <a> --subscription <s> [--agent-version <v>] [--reasoning-effort <e>] [--suite both\|standard\|stealth] [--reps 5]` \| `baseline subagent-enroll --input <resp.json> --plan <plan.json> [--merge] [--force] [--export-entry <f.json>]` \| `baseline merge-library --target <reference-library.json> [--id <id1,id2>] [--sync-skill-gz <f.json.gz>] [--dry-run]` \| `baseline list` \| `baseline delete --id <id>` |

---

## 3. Subagent 答卷 JSON 格式（供 `score` / `score-compare` 读取）

```json
[
  {
    "trialKey": "subagent:anthropic/claude-opus-5.5|imp_brand_primary|en|r1",
    "rawText": "--brand-primary: #3A7FC4;",
    "latencyMs": 1450
  },
  {
    "trialKey": "subagent:anthropic/claude-opus-5.5|imp_ocean_surface|zh|r1",
    "error": "Subagent timed out"
  }
]
```

- 也兼容包在 `{ "responses": [...] }` 或 `{ "samples": [...] }` 内；
- 缺失的 `trialKey` 或含 `error` 字段的条目都会按 `plan.totalCalls` 准确计入失败分母，自动触发 `insufficient_data` 门禁。

---

## 4. 环境变量一览

| 环境变量 | 说明 |
| :--- | :--- |
| `MODELPRISM_API_KEY` | 默认端点 API Key |
| `MODELPRISM_API_KEY_A` / `MODELPRISM_API_KEY_B` | `compare` / `sig-check` 双端各自独立的 API Key |
| `MODELPRISM_BASELINES_FILE` | 覆盖自定义基线存储文件路径（默认 `~/.modelprism-skill/baselines.json`） |
| `MODELPRISM_DATA_DIR` | 覆盖离线 `data/` 资产目录路径 |
