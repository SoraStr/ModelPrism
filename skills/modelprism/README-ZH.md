# ModelPrism Skill（独立自包含 Agent Skill）

[English](./README.md) | [在线 WebUI](https://modelprism.ink) | [中文文档](https://docs.modelprism.ink) | [主仓库](https://github.com/SoraStr/ModelPrism) | [CLI / TUI](https://github.com/SoraStr/HuePrintTool) | [论文预印本 DOI](https://doi.org/10.5281/zenodo.24340930)

脱离主项目独立运行的 **ModelPrism（HuePrint / 影色舞）全链路大模型身份核验与深度取证 Agent Skill**。内置零第三方依赖的单文件 Node.js CLI（`scripts/modelprism.mjs`）与压缩官方指纹库（`data/reference-library.json.gz`，覆盖 **48 个厂商共 223 套基线**），安装即用，运行阶段无需克隆主仓库、无需 `npm install`。

兼容 **Claude Code**、**Codex**、**Cursor**、**Antigravity**、**OpenClaw** 等所有支持 Agent Skills 规范的编程助手。

---

## 安装与环境要求

- **运行时**：仅需 **Node.js ≥ 18**（零第三方运行时依赖）。
- **通过 Skills CLI 一键安装（推荐）**：
  ```bash
  npx skills add SoraStr/ModelPrismSkill
  ```
- **手动安装**：将整个 Skill 目录直接克隆或复制到你的 Agent Skills 目录（例如 `~/.agents/skills/modelprism` 或 `.claude/skills/modelprism`）。

---

## 在编程助手里直接对话使用

装好后无需手敲 CLI 参数，直接用自然语言让你的 Agent 干活即可：

- **摸底检测第三方中转站 / 聚合 API**：
  > “用 ModelPrism 帮我查一下 `https://relay.example.com/v1`，先发现站点有哪些模型并给我报预算，再抽测 `claude-opus-5-5` 和 `gpt-6.3-astra`。”
- **单模型核验（含 Claude 1-bit 思考签名校验）**：
  > “用 `$RELAY_API_KEY` 对 `https://relay.example.com/v1` 的 `claude-opus-5-5` 跑一次 Standard 标准检测，并补做 1-bit 思考签名校验。”
- **双端 A/B 对比**：
  > “帮我用 ModelPrism 跨供应商对比端点 A 和端点 B 的 `mistral-small-3.2`，看看它们是不是同一套底层权重。”
- **零 API Key 子代理自检（测当前宿主自己）**：
  > “用 ModelPrism 拉起独立盲测子代理，自检一下你现在底层跑的到底是什么模型。”
- **离线深度复盘已有审计 JSON**：
  > “对 `./hueprint-site-audit.json` 跑一次 ModelPrism 离线取证，用人话告诉我有没有同底错绑、控制标签泄漏或异常路由线索。”
- **录入自定义或宿主封装基准**：
  > “帮我把私有端点录成 ModelPrism 本地自定义基线（或者为当前 IDE 宿主采集一套子代理封装基准）。”

在发送外部 API 请求或拉起子代理前，Skill 协议（`SKILL.md`）会先向你披露调用次数与开销预算，获同意后再执行。

---

## 核心能力与内置基准库

- **内置压缩参考库（`data/reference-library.json.gz`）**：
  - 覆盖 **48 个厂商共 223 套基线**，按模型归并为 **217 个词条**（其中 **212 套**含 Stealth 隐式 CSS 基线、**132 套**含双档 `cot_low` 思考基线、**7 套**为 Antigravity Desktop / Codex Desktop / ChatGPT Dot 宿主封装基线）。
  - 版本与代号相同的 GPT Base 与 Pro 共用评分基线，请求时仍保留你填写的原始模型 ID。
- **全链路主动检测（`discover` / `check` / `audit` / `compare` / `sig-check`）**：
  - 支持 `quick`（30 题初筛）、`standard`（60 题标准核验）、`deep`、`stealth`（32 题隐式前端 CSS）与完全独立的 60 题二阶段复核（`stage2_confirm`），并内置 `insufficient_data` 充分性门禁。
  - `--protocol auto` 检测 Claude 系模型时自动先用首题试探 **Anthropic Messages（`/v1/messages`）**，目标网关不支持时无感回退至 OpenAI Chat Completions。
  - 支持 3 次调用协议的 Claude 1-bit 思考签名自验与跨端点互验。
  - 双端 A/B 对比区分同网关前后复查（`same_gateway`）与跨供应商对照（`cross_provider`，基于 HuePrint Study S2 校准）。
- **零网络离线深度取证（`forensics`）**：
  - 同时兼容 Skill CLI 产物与 ModelPrism WebUI 导出的 `hueprint-site-audit-*.json`。
  - 自动对同站多模型执行两两相似度矩阵排查（定位疑似同底错绑）、扫描正文漏出的非官方控制标签、检查语法与色彩特征，并单独记录不参与扣分的诊断遥测（响应 ID 格式、计费输入长度提示、Token 计数异常等）。
- **零 API Key「Subagent 独立自检」（`plan` / `score` / `score-compare`）**：
  - 生成严格 1:1 空白上下文盲测调度单（编码助手宿主默认首选 `stealth` 前端 CSS 探针以削弱系统提示词偏置），离线按无渠道口径评分，并支持同宿主跨档位 `score-compare` 对照（抵消宿主机系统提示词偏移）。
- **自定义与子代理封装基线管理（`baseline`）**：
  - 支持裸 API 自定义基线录入（`baseline enroll`）与 280 题双套子代理封装基准采集、入库与合库（`baseline subagent-plan` / `subagent-enroll` / `merge-library` / `list` / `delete`），本地默认存于 `~/.modelprism-skill/baselines.json`。

---

## 已知局限与能力边界

ModelPrism 属于**带外统计一致性审计**，不等同于硬件飞地或密码学证明，解读报告时务必留意以下边界：

- **公开题库与参考库暴露**：本题库、调用顺序与参考分布全部公开；如《影色舞》论文补充材料 L 所述，若恶意中转主动识别测色题并按公开参考分布查表重放，可绕过纯黑盒颜色检测。
- **同家族与推理配置盲区**：同家族近亲替换存在约 `7%–16%` EER（论文表 S15）；黑盒颜色指纹无法稳定区分**同一权重的不同思考预算档位**、**轻度量化（如 bf16 与 fp8/int4）**，也无法验证 GPT Base 与 Pro 的商业计费档位。
- **Claude 1-bit 验签边界**：单端 1-bit 自检只能确认该端点严格执行验签，无法排除自签自验；确认官方同源需配合可信官方端点做跨端互验（`--peer-base-url` / `--with-cross-sig`）。
- **宿主系统提示词偏移**：子代理自检自带宿主 IDE/助手的长系统提示词与默认采样策略，若仅出现未归因偏离不能直接判定换芯；建议优先使用 `stealth`、同宿主 `score-compare` 或同宿主封装基线。
- **纯诊断不扣分项**：计费输入偏长提示（兼容旧字段 `injected_system_prompt`）与 `impossible_token_arithmetic` 均仅作旁路诊断展示，不扣减匹配分。

---

## CLI 快速上手（直接调用）

不通过 Agent 也可以直接运行独立 CLI（`node scripts/modelprism.mjs <command>`）。

> **密钥安全建议**：请避免把明文 API Key 直接写进 shell 命令行（会落入终端历史记录）。优先先在环境里导出变量并配合 `--api-key-env <VAR>`，或使用权限受限文件 `--api-key-file <PATH>`；CLI 所有 stdout JSON 与 `--out` 归档均内置自动脱敏。

```bash
# 1. 查询内置指纹库（48 厂商共 223 套基线，含 212 套 Stealth、132 套 CoT 双档）
node scripts/modelprism.mjs library list --query claude

# 2. 发现站点模型（从环境变量 $RELAY_API_KEY 读取密钥）
node scripts/modelprism.mjs discover \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY

# 3. 单模型 Standard 标准核验（60 题，默认 standard60-v5；异常自动独立 60 题复核 + 1-bit 验签）
node scripts/modelprism.mjs check \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY \
  --model claude-opus-5-5 \
  --preset standard --auto-stage2 --with-sig \
  --out check.json --report-md check-report.md

# 4. 整站批量审计（多模型两两查重 + 深度取证 + 可选 1-bit 验签）
node scripts/modelprism.mjs audit \
  --base-url https://relay.example.com/v1 \
  --api-key-env RELAY_API_KEY \
  --models claude-fable-5-2,claude-opus-5-5,claude-sonnet-5-5 \
  --preset standard --with-sig \
  --out site-audit.json --report-md site-report.md

# 5. 跨供应商双端 A/B 对比（从 $KEY_A / $KEY_B 分别读密钥；正式复核推荐 deep 20×6）
node scripts/modelprism.mjs compare \
  --base-url-a https://provider-a.example/v1 --model-a mistral-small-3.2 --api-key-env-a KEY_A \
  --base-url-b https://provider-b.example/v1 --model-b mistral-small-3.2 --api-key-env-b KEY_B \
  --mode cross_provider --preset deep --report-md compare.md

# 6. Claude 1-bit 思考签名校验（追加 --peer-base-url 可与官方端点跨端互验）
node scripts/modelprism.mjs sig-check \
  --base-url https://relay.example.com/v1 --model claude-opus-5-5 --api-key-env RELAY_API_KEY

# 7. 离线深度复盘已有审计 JSON（兼容 CLI 产物与 WebUI 导出的 hueprint-site-audit-*.json）
node scripts/modelprism.mjs forensics \
  --input ./hueprint-site-audit.json --report-md forensics-report.md

# 8. 零 API Key 子代理自检（生成调度单 -> 1:1 独立盲测 -> 离线评分）
node scripts/modelprism.mjs plan --preset stealth --claimed anthropic/claude-opus-5.5 --out plan.json
node scripts/modelprism.mjs score --input responses.json --plan plan.json \
  --source-mode subagent_self_audit --harness "Claude Code" --report-md self-report.md

# 9. 本地自定义与子代理封装基线管理（默认存储于 ~/.modelprism-skill/baselines.json）
node scripts/modelprism.mjs baseline list
node scripts/modelprism.mjs baseline subagent-plan \
  --model google/gemini-helium --agent "Antigravity Desktop" \
  --subscription "Google AI Ultra 5x" --reasoning-effort low --out enroll-plan.json
```

完整的 Agent 执行规范见 [SKILL.md](./SKILL.md)，全部 **11 个子命令**的参数、退出码（`0` / `1` / `2` / `130`）、环境变量与 JSON 数据契约见 [references/cli-reference.md](./references/cli-reference.md)。

---

## 标准档匹配分说明（`standard60-v5`）

初次 60 题标准核验在有明确标称、使用直连参考且判定相符时，`scoreBreakdown.standardScore.version` 会记录当前评分版本（默认 `standard60-v5`）：

- **至少 16 组可比**：采用精确分层置换统计量检查格内细微颜色分布与跨格系统性偏移，合计最多扣 6 分。
- **12 至 15 组可比**：扣渠道分前最高 84 分。
- **少于 12 组可比**：最高 79 分，或因未达最低有效覆盖触发样本不足（`insufficient_data`）。

**分数解读**：90 分不能换算成 90% 的真品概率，相近型号可能同时得高分；分数与结论由不同规则生成，报告可以同时显示“相符”与 85 分。子代理自检、盲测和独立二阶段复核仍沿用各自规则。

---

## 本地开发与构建

仅运行已打包的 CLI 无需 `npm install`。如果你需要修改本目录 `src/` 并重新构建，请先安装开发依赖：

```bash
npm install         # 安装 TypeScript、esbuild 与 Vitest 开发依赖
npm run typecheck   # TypeScript 严格类型检查
npm run build       # 重新生成零依赖单文件 scripts/modelprism.mjs
npm test            # 运行隔离性、核心算法、深度取证与黑盒 CLI 端到端测试
npm run verify      # 一键执行 typecheck + build + test
```

---

## 论文引用与开源协议

- **方法与预印本**：*Talk Is Cheap, Show Me Your Colors: Low-Budget Consistency Auditing for Aggregated LLM Services*（作者：**Xiguan He**、**Siqi Li**）— 预印本 DOI：[10.5281/zenodo.24340930](https://doi.org/10.5281/zenodo.24340930)。
- **License**：MIT
