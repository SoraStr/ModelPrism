# ModelPrism Skill 概览

`skills/modelprism/` 是随仓库发布的 **独立、零第三方依赖 Agent Skill**，支持在 Claude Code、Codex、Cursor、Antigravity 等遵循 Agent Skills 规范的宿主机中运行，无需克隆主仓库或安装额外 `node_modules`（仅要求 Node.js ≥ 18）。

## 安装与调用方式

```sh
npx skills add SoraStr/ModelPrismSkill
```

安装完成后，CLI 入口位于 `<SKILL_DIR>/scripts/modelprism.mjs`，内置了含 224 套基线的压缩指纹库 `data/reference-library.json.gz`、`prompts.json` 与 `thresholds.json`。

## 为什么选择 CLI / Skill 工作流？

1. **突破浏览器网络限制**：使用 Node.js 原生 `fetch`，不受浏览器 CORS 策略与 HTTPS Mixed Content 约束，可直接检测公网 HTTP、自定义端口、`localhost` 与局域网推理服务。
2. **全自动批量与交叉取证**：在一次指令中串联模型发现 → 批量多模型采样 → 自动独立 60 题 Stage-2 复核 → 同站两两 $C_k^2$ 查重 → Claude 1-bit 签名互验 → 原始样本切片与人话报告生成。
3. **支持无 API Key 的 Subagent 自检**：当用户没有外部 API Key、只想验证“当前正在对话的宿主机本身是不是真品模型”时，通过隔离上下文子代理完成自检。

## 场景路由速查

| 使用场景 | 推荐子命令 |
| :--- | :--- |
| 探测站点 `/models` 并筛选推荐样本 | `discover --base-url <url>` |
| 整站多模型全链路巡检（含两两查重与签名） | `audit --base-url <url> --auto-stage2 --with-sig` |
| 单模型检测与自动独立复核 | `check --base-url <url> --model <id> --auto-stage2` |
| 双端 A/B 实时对比 | `compare --base-url-a ... --base-url-b ... --mode same_gateway\|cross_provider` |
| Claude 1-bit 思考签名自验或互验 | `sig-check --base-url <url> --model <id>` |
| 零网络离线复盘 WebUI 导出或 CLI JSON | `forensics --input hueprint-site-audit.json` |
| 零 API Key Subagent 自检调度与离线评分 | `plan` → 独立 Subagent 采样 → `score` / `score-compare` |

## 密钥安全与流分离规范

- **输出流分离**：`stdout` 严格只输出合法 JSON，`stderr` 输出进度提示与告警；默认输出紧凑摘要，传入 `--out <file.json>` 保存含完整 `samples[]` 的全量档案。
- **密钥优先级**：`--api-key-env <VAR>` > `--api-key-file <path>` > `--api-key <val>` > 环境变量 `MODELPRISM_API_KEY`（双端优先 `MODELPRISM_API_KEY_A` / `MODELPRISM_API_KEY_B`，且不同源的端点 B 不会复用 `MODELPRISM_API_KEY`）。所有落盘与日志均自动脱敏。
- **退出码契约**：正常完成分析（含检出 `mismatch` / `insufficient_data`）默认返回 `0`，避免 Agent 将取证结果误判为命令崩溃；仅在传入 `--fail-on-mismatch` 且命中确凿异常时返回 `2`。
