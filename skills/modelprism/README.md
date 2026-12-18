# ModelPrism Skill 版（独立自包含 Agent Skill）

完全脱离主项目运行的 **ModelPrism（HuePrint / 影色舞）全链路大模型真伪检测与深度取证 Skill**。内置 223 套商用与开源模型参考基线与零依赖单文件 Node.js CLI（`scripts/modelprism.mjs`），解压/安装即用，无需 `npm install`。

兼容 Claude Code、Codex、Cursor、Antigravity、OpenClaw 等所有支持 Agent Skills 规范的编程助手。

---

## 核心能力

- **全链路主动检测**：`/models` 模型发现、单模型检测（`quick`/`standard`/`deep`/`stealth`）、独立 60 题 Stage-2 复核、采样不足 `insufficient_data` 完整门禁、同网关/跨供应商 S2 双端对比。
- **Claude 自动协议优选与密码学终审**：`--protocol auto` 检测 Claude 系模型时自动先用首题试探 Anthropic Messages（`/v1/messages`），不通再无感回退 OpenAI Chat Completions；支持 1-bit 思考签名自验与双端官方签名互验。
- **批量站点审计 & 自动化深度取证**：一次测全站多个模型，自动运行 $C_k^2$ 两两查重矩阵（专抓“挂不同型号名却同底错绑”）、非官方控制标签泄漏扫描（如 Kiro 逆向代理 `<thinking_mode>enabled</thinking_mode>`）、Token 算术与分词器比对、Base58/UUIDv7 响应编号排雷、格式语法与品牌色分析，并可直接离线复盘 ModelPrism WebUI 导出的 `hueprint-site-audit-*.json`。
- **零 API Key「Subagent 独立自检」**：通过拉起严格 1:1 空白上下文的宿主机子代理，在无需提供 API Key 的前提下直接检测当前宿主机正在使用的模型，并支持同宿主跨档位对比（抵消系统提示词偏移）。
- **论文原理赋能 + 通俗人话汇报**：内置《影色舞》论文原理精讲、实战取证手册与指标白话翻译，产出结构化 JSON 与面向普通用户的通俗 Markdown 报告。

---

## 标准档匹配分

初次标准核验采用 60 次请求。若有明确标称、使用直连参考且判定相符，`scoreBreakdown.standardScore.version` 会记录评分版本。当前默认值是 `standard60-v5`。至少 16 组可比时，系统用精确分层置换统计量检查格内细微颜色分布与跨格系统性偏移，合计最多扣 6 分。12 至 15 组可比时，扣渠道分前最高 84 分。少于 12 组时最高 79 分，也可能因样本不足而无法评分。

90 分不能换算成 90% 的真品概率。相近型号可能同时得高分。分数和结论由不同规则生成，报告可以同时显示“相符”和 85 分。自检、盲测和独立复核仍沿用各自的规则。

## 环境要求与安装

- **运行时**：仅需 **Node.js ≥ 18**（零第三方运行时依赖，无需 `npm install`）。
- **作为 Agent Skill 安装**：运行 `npx skills add SoraStr/ModelPrismSkill`，或将整个 `skills/modelprism/` 目录放入你的 Agent Skills 目录（如 `~/.agents/skills/modelprism` 或 `.claude/skills/modelprism`）。

---

## CLI 快速上手

```bash
# 1. 查询内置指纹库（223 套基线，含 212 套 Stealth 隐式基线、132 套 CoT 双档基线）
node scripts/modelprism.mjs library list --query claude

# 2. 发现站点模型
MODELPRISM_API_KEY="sk-..." node scripts/modelprism.mjs discover \
  --base-url https://relay.example.com/v1

# 3. 单模型检测（Claude 自动优先 Anthropic Messages，不通回退 Chat；异常自动独立 60 题复核）
MODELPRISM_API_KEY="sk-..." node scripts/modelprism.mjs check \
  --base-url https://relay.example.com/v1 \
  --model claude-opus-5-5 \
  --preset quick --auto-stage2 --with-sig \
  --out check.json --report-md check-report.md

# 4. 整站批量审计（自动两两查重 + 深度取证 + 可选 1-bit 签名）
MODELPRISM_API_KEY="sk-..." node scripts/modelprism.mjs audit \
  --base-url https://relay.example.com/v1 \
  --models claude-fable-5-2,claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5 \
  --preset standard --with-sig \
  --out site-audit.json --report-md site-report.md

# 5. 离线深度复盘已有审计 JSON（支持 WebUI 导出的 hueprint-site-audit-*.json）
node scripts/modelprism.mjs forensics \
  --input ./hueprint-site-audit.json \
  --report-md forensics-report.md

# 6. 双端 A/B 对比（跨供应商请加 --mode cross_provider）
MODELPRISM_API_KEY_A="sk-a" MODELPRISM_API_KEY_B="sk-b" \
node scripts/modelprism.mjs compare \
  --base-url-a https://provider-a.example/v1 --model-a mistral-small-3.2 \
  --base-url-b https://provider-b.example/v1 --model-b mistral-small-3.2 \
  --mode cross_provider --report-md compare.md

# 7. Subagent 独立自检（离线生成双盲探针单 & 离线评分）
node scripts/modelprism.mjs plan --preset stealth --claimed anthropic/claude-opus-5.5 --out plan.json
# （由宿主机 Agent 1:1 派发独立子代理作答并汇总为 responses.json 后）
node scripts/modelprism.mjs score --input responses.json --plan plan.json \
  --source-mode subagent_self_audit --harness "Claude Code" --report-md self-report.md
```

---

## 本地开发与构建

修改 `src/` 后，在 `skills/modelprism/` 目录下运行：

```bash
npm run typecheck   # TypeScript 严格检查
npm run build       # 重新生成零依赖 scripts/modelprism.mjs
npm test            # 运行隔离性、核心算法、深度取证与黑盒 CLI 端到端测试
```

---

## License

MIT
