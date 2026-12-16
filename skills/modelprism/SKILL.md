---
name: modelprism
description: >
  Standalone zero-dependency ModelPrism (HuePrint) Skill for full-pipeline LLM model authenticity
  auditing, A/B endpoint comparison, Claude 1-bit thinking-signature verification, offline audit JSON
  deep forensics, custom baseline enrollment, and zero-API-key Subagent Self-Audit (spawning fresh
  isolated subagents to fingerprint the host agent's own underlying model).
  Trigger whenever the user asks to test whether an LLM API/relay/proxy model is real or swapped,
  audit a third-party relay site, compare two endpoints, check Claude thinking signatures, analyze an
  exported HuePrint/ModelPrism audit JSON, or test "what model are you really running?" / "测真假" /
  "验中转站" / "检测套壳或降级" / "用子代理自检你自己".
---

# ModelPrism Skill 版（独立全链路 LLM 真伪检测与深度取证）

本 Skill 完全自包含于当前目录，**零外部 npm 依赖、无需主仓库、无需 `npm install`**，在任意 Node.js ≥ 18 环境直接运行 `node <SKILL_DIR>/scripts/modelprism.mjs <command>` 即可执行全链路检测与离线取证（内置 220 套商用与开源模型参考基线 `data/reference-library.json.gz`）。

> 约定：下文中的 `$MP` 表示 `node <本 Skill 目录>/scripts/modelprism.mjs`。执行前请用本 `SKILL.md` 所在的绝对目录替换 `<本 Skill 目录>`。

---

## 一、HuePrint（《影色舞》）核心原理速览

执行前务必理解底层统计直觉，避免机械复读脚本输出或误判边界案例（完整数学推导与 S1–S6 实证基准见按需文档 `references/paper-principles.md`）：

1. **为什么测颜色能验模型身份？** 大模型在预训练与后训练中会形成高度稳定的色彩调色板先验。通过 10 类短色彩题（含随机色、偏好色与日落/深海/森林等语义锚点）或前端 CSS 设计变量题（Stealth 隐式探针），在极低预算（30 题约 220 输出 Token）下即可提取连续三维 **RGB100 坐标**（$100 \times \text{RGB}/255 \in [0,100]^3$）。
2. **为什么不靠字面精确重合（支撑逃逸）？** 同一真品模型两次回答 `#3A7FC4` 与 `#3A7BD5` 字面完全不同，精确匹配 JSD（`hex_jsd`）会误判成 1.0 满分差异；HuePrint 用带平滑项 $\delta_0=15$ 的**正则化 RGB 能量距离**度量连续空间接近度，能吸收微小随机抖动和良性网关漂移。
3. **三个核心距离各管什么？**
   - **`u_reg_clipped`（截断无偏 U 能量比值）**：扣除了小样本高熵模型的自身离散度偏置，是**同网关 1:1 核验**的首选指标；
   - **`energy_reg`（正则化 V 能量）**：方差更低，适合稀疏采样与 1:$N$ 模型库归因；
   - **`hybrid`（多尺度混合距离）**：融合粗体素、精确色号、连续能量与语法格式，是 **Study S2 跨供应商/异构推理栈对比**（如同权重在不同云厂商 bf16/fp8/int4 主机间核验）的首选指标。
4. **ABG 归因门限与防假归因**：偏离标称模型 ≠ 一定知道替身是谁。只有最近邻综合分越过严格门限（如 84 分）且拉开第二名差距，才能确认替身；**特别警惕高超散度（`excessDispersion > +0.08`）会人为拉低无偏 U 距离，切忌据此硬归因**。
5. **两阶段独立复核（控制误报）**：30 题初筛越界后，另取**完全独立的 60 题新样本**复核（`--stage2-mode independent`），可将同标签真品误报率从 14/100 压至 1/100；切忌把初筛异常直接当作最终停用依据。
6. **综合匹配度（Composite Match Score）**：报告中的 `matchScore` 已升级为面向普通用户的综合匹配度（并附带 `scoreBreakdown` 与原始 `rawColorMatchScore`）：底层融合 `u_reg_clipped`（70%）与 `hybrid`（30%）按标度无关曲线映射（$\tau \mapsto 75$、$1.35\tau \mapsto 59$），结合置换检验与 1-bit 验签正向佐证；对截胡 `pong` 设硬红线封顶（15 分），对未通过 1:1 核验时的超散度 / 混流 / 缓存重放 / 盲测未过 ABG 门限设封顶（55–58 分；1:1 判定为 `match` 时仅作观测线索而不压分）；对非原生签名、返回型号冲突、异常隐藏输出开销、非标 ID、正文漏出非官方控制标签与输出 Token 恒定锁死等「非纯官转」特征采用**合计最多 `-15` 分的渠道扣分池**（避免把逆向真底座误杀成掉包；`impossible_token_arithmetic` 仅作诊断观测而不参与扣分）。**注：`subagent_self_audit` 子代理自检模式不计任何渠道遥测加扣分**（`channelSignalsExcluded: true`），仅基于色彩分布、置换检验、超散度与 ABG 门限评分。
   - 兼容旧 JSON 的 `injected_system_prompt` 仅表示计费输入偏长。它不扣分，不触发测试切换。单凭长度无法确认中转方修改了提示词。快速档结果应标为初筛，相近版本可能获得高分。
7. **方法的真实盲区（必须坦诚告知用户）**：
   - 版本和代号相同的 GPT Base 与 Pro 共用一个评分词条，保留用户填写的请求模型 ID。分数不能验证商业档位。
   - 黑盒颜色指纹无法 100% 区分**同一权重的不同思考预算档位**、**轻度量化（如 bf16 vs fp8/int4）**，且同家族近亲替换存在约 **7–16% EER**（论文表 S15），也容易受到**网关/宿主机注入的长系统提示词**拉偏；
   - 本工具题库、参考分布与调用顺序全部公开固定（论文补充材料 L 指出，从公开参考分布按题查表重放可绕过黑盒颜色检测），不能替代密钥签名等协议层核验；
   - 遇到疑似 Claude 渠道，建议结合 **Anthropic `/v1/messages` 的 3 次调用 1-bit 思考签名校验**（先验证原样签名对照组返回 HTTP 200，再验证翻转 1 bit 返回 HTTP 400）；单端自检证明后端严格验签但无法排除自签自验，确认官方同源需用可信官方端点做**跨端互验**。

---

## 二、场景路由决策树

按用户诉求选择对应路径（完整 CLI 参数速查见 `references/cli-reference.md`）：

1. **给了一个中转站 Base URL + Key，想整站摸底验真假**
   - 先跑 `$MP discover --base-url <url>` 看站点有哪些模型、哪些在库里；
   - 告知用户计划抽测的模型清单与预计调用数，获确认后跑 `$MP audit --base-url <url> --models m1,m2,... --auto-stage2 --with-sig --out site-audit.json --report-md site-report.md`（自动完成检测 + 同站两两查重 + Claude 1-bit 签名自验/互验 + 深度取证）。
2. **只检测单个模型接口**
   - 跑 `$MP check --base-url <url> --model <id> --preset quick --auto-stage2 --out check.json --report-md check.md`；
   - 注：`--protocol auto` 对 Claude 系模型会**自动首题单并发试探 Anthropic Messages（`/v1/messages`），不通再无感回退 OpenAI Chat（`/v1/chat/completions`）**；
   - 若为 Claude 模型可追加 `--with-sig` 或单独跑 `$MP sig-check`；若怀疑网关拦截显式测色题，追加 `--preset stealth`。
3. **对比两个接口 A 与 B 是否为同一底层模型**
   - 先问清或判断属于**同网关前后复查**（`--mode same_gateway`）还是**同一模型跨供应商对照**（`--mode cross_provider`，启用 S2 混合距离校准）；
   - 跑 `$MP compare --base-url-a ... --model-a ... --base-url-b ... --model-b ... --mode <mode> [--with-cross-sig] --out cmp.json --report-md cmp.md`。
4. **用户发来已有审计 JSON 文件（本工具产物或 ModelPrism WebUI 导出的 `hueprint-site-audit-*.json`）**
   - 零网络直接跑 `$MP forensics --input <file.json> --report-md report.md`，再用下方「三步数据侦探工作法」深挖。
5. **用户没给 API Key，想测“正在和我对话的你自己 / 当前宿主机模型到底是不是真的”**
   - 走下方 **第三节：Subagent 独立自检协议**。
6. **把私有/新发布可信模型录成本地参考基线**
   - 裸 API 录入：`$MP baseline enroll --base-url <url> --model <id> --id custom/<name> --preset standard`（可加 `--merge` 补录 `--preset stealth`）；
   - **子代理封装基准录入（零 API Key，强制标注模型/Agent/订阅）**：见下方 **3.5 节：Subagent 基准录入协议**。

---

## 三、Subagent 独立自检协议（零 API Key 测自己）

当用户要求“测测你现在自己是不是真的某某模型”且不提供外部 API Key 时，严格按以下 6 步执行：

1. **宿主能力检查（硬红线）**
   - 检查当前宿主是否具备**独立空白上下文的 Subagent 调用工具**（如 `invoke_subagent` / `Agent` / `Task` / `spawn_agent`）。
   - 若当前宿主**没有**独立 Subagent 工具：**严禁**自己在当前对话里假装独立连答 30 次颜色题！直接用大白话告诉用户“当前会话上下文互相污染且我知道自己在被测，硬答结果没有统计学意义”，引导改用 API Key 跑 `check` 或换支持子代理的宿主。
2. **生成双盲调度单**
   - 编码助手宿主（Claude Code / Cursor / Codex / Antigravity）**默认首选 `stealth`（32 题隐式前端 CSS）**——内置库覆盖 220 套基线中的 209 套，且前端 CSS 题天然契合编码助手系统提示词，能大幅减少“你最喜欢什么颜色”被宿主身份提示词（如 `You are Claude`）带偏的干扰；
   - 若标称模型不在隐式库或用户想全库通测，改用 `quick`（30 题）：
     ```bash
     $MP plan --preset stealth --claimed <标称模型ID> --out self-plan.json
     ```
3. **开跑前预算确认（硬红线）**
   - 把 `plan` 输出的 `budgetDisclosure.zhCN` 用通俗人话告诉用户（明确说明将拉起多少个独立子代理、每次启动会携带宿主系统提示词 Token 并消耗当前宿主额度），**等用户同意后再派发**。
4. **严格 1:1 独立盲测派发**
   - 读取 `self-plan.json` 中的 `jobs[]`，**每道题单独拉起 1 个全新空白上下文的轻量/只读 Subagent**（严禁在一个 Subagent 里连问多题！可按 `recommendedConcurrency` 分批 5–6 并发提速）；
   - 给 Subagent 的任务提示词**只能发送 `job.subagentPrompt` 原文**，严禁泄露 `ModelPrism`、`HuePrint`、`自检`、`指纹`、`测真假` 等字样；
   - **不要尝试设置或修改采样温度（`temperature`）**：调度单刻意不含任何温度字段，宿主子代理直接使用默认采样即可（不可调温不伤害 HuePrint 采样，且子代理基准与自检均走宿主原生默认采样），**严禁以“子代理无法设置温度”为由拒绝或中断派发**；
   - 模型参数保持继承当前默认模型（`inherit`）；若做**同宿主跨档位对照**（如测默认档 vs 轻量档、`opus` vs `sonnet`），则按同份 `plan` 分别向两个档位各派发一批 Subagent。
5. **汇总答卷并离线评分**
   - 把全部回复（含失败题的 `error`）写成 `self-responses.json`：`[{ "trialKey": "...", "rawText": "...", "latencyMs": 1200 }]`；
   - 单模型自检跑：
     ```bash
     $MP score --input self-responses.json --plan self-plan.json --claimed <标称模型ID> \
       --source-mode subagent_self_audit --harness "<宿主名称>" \
       --out self-scored.json --report-md self-report.md
     ```
   - 同宿主双档位对照跑（同宿主系统提示词偏移相互抵消，区分度极高）：
     ```bash
     $MP score-compare --input-a tier-a.json --input-b tier-b.json --plan-a self-plan.json \
       --label-a "默认档" --label-b "轻量档" --mode same_gateway --report-md self-compare.md
     ```
6. **诚实汇报宿主偏移边界与无渠道评分口径**
   - `score --source-mode subagent_self_audit` 会自动启用**无渠道版综合匹配度**（`scoreBreakdown.channelSignalsExcluded = true`）：仅使用色彩融合基底分、置换检验置信度、色彩超散度与 ABG 归因门限，**绝不叠加思考签名、Token、response_id 或提示词注入等渠道项**（宿主机子代理无法读取底层接口遥测）。
   - **必须明确披露方法学前提**：参考库与冻结阈值均在干净裸 API 下校准，而子代理答卷受宿主机长系统提示词、工具声明与内置思考/采样策略影响（HuePrint 论文要求录入与审计使用同一包装）。因此若高分吻合真品或高置信命中另一完全不同家族/档位模型，信号极强（后者仍需裸 API 复核）；**若呈偏离且全库未归因，绝不可据此定罪换芯**，优先提示宿主包装偏移。在子代理自检场景下，如需进一步复核，优先**录入同 Agent 封装基准（3.5 节）**、跨套件互补复核（`stealth` 32 题 + `quick` 30 题）或跑同宿主 **`score-compare`**（同宿主包装偏移相互抵消）。

### 3.5 Subagent 子代理基准录入协议（全模式可用）

当需要为某款 IDE/Agent 宿主机环境（如 `Antigravity Desktop`、`Claude Code`、`Cursor`）或客户端独占模型建立同封装基准簇时，按以下 4 步执行：

1. **强制三元组确认（缺一不可，禁止猜测）**
   - 录入前必须明确三项**强制标注**：`--model`（底层模型名，如 `google/gemini-4-neon`）、`--agent`（宿主 Agent 名，如 `Antigravity Desktop`）、`--subscription`（订阅类型，如 `Google AI Pro` / `Google AI Ultra 5x`）；
   - 推荐同时填写两项可选字段：`--agent-version`（如 `2.38.0`）与 `--reasoning-effort`（如 `default` / `low` / `high`）；系统会自动记录 `enrolledAt` 采集日期，并将三元组写入**每一条样本**与基准元数据中。
2. **生成默认全量调度单并向用户报预算**
   - `baseline subagent-plan` **默认全跑双套题库**（`--suite both`：标准 4 语种 40 题 + 隐式 Stealth 2 语种 16 题，每题默认 5 次 = 280 次，保证录入后的样本簇在 `quick` / `standard` / `deep` / `stealth` / `subagent_self_audit` **所有模式都能命中**）；也支持用 `--reps` + `--rep-start` 配合 `--merge` 分批续采：
     ```bash
     $MP baseline subagent-plan \
       --model google/gemini-4-neon \
       --agent "Antigravity Desktop" \
       --subscription "Google AI Pro" \
       --agent-version "2.38.0" \
       --out enroll-plan.json
     ```
   - 务必先向用户展示 `budgetDisclosure.zhCN` 获同意后再派发独立 1:1 子代理。
3. **严格 1:1 盲测采集并入库（含防毒基准体检）**
   - 与自检一样严格遵守 1 题 1 独立空白上下文子代理，**直接使用宿主原生默认采样（不要尝试传入 `temperature`，严禁以无法调温为由拒采）**；汇总回复到 `enroll-responses.json` 后执行入库：
     ```bash
     $MP baseline subagent-enroll \
       --input enroll-responses.json --plan enroll-plan.json \
       --out enroll-archive.json --export-entry neon-agent-entry.json
     ```
   - 入库前自动执行零熵污染检测与（若有裸 API 基线时的）跨家族防误标体检；默认写入本地 `~/.modelprism-skill/baselines.json`。
4. **一键合并进公共官库（可选）与最近邻命中提示规则**
   - 若要将本地录好的样本簇合入仓库 `public/data/reference-library.json`（并同步刷新 Skill 压缩库）：
     ```bash
     $MP baseline merge-library \
       --target <repo>/public/data/reference-library.json \
       --sync-skill-gz <repo>/skills/modelprism/data/reference-library.json.gz
     ```
   - **全局检索与提示约定**：该样本簇在所有模式中都会参与最近邻检索，但**不会劫持**裸 API 模式的默认模型绑定；只要任意模式的 Top-1 最近邻命中了某条子代理样本簇，CLI / Markdown 报告 / WebUI 都会以中性信息提示其 `模型 / Agent / 版本 / 订阅 / 采集日期` 及最近邻纯裸 API 对照（订阅信息仅作来源提示，不因此告警）。

---

## 四、三步「数据侦探工作法」（禁止只当脚本复读机）

**严禁拿到 CLI 的 `headline` 后原样抄一遍就交差！** 每当出现 `mismatch`、`suspicious`、未归因、或任何取证信号时，必须按以下三步自主深挖（常见模式与反误判指南见 `references/forensics-playbook.md`）：

1. **逐条审查自动化旁路证据**：仔细检查 `forensics.findings`、`pairwiseMatrix`、`tokenStats`、`responseIdStats`、`syntaxStats`——重点盯防：
   - 正文漏出的非官方控制标签（如 `<thinking_mode>enabled</thinking_mode>`、`[INST]` 等逆向桥接/模板标签；开源模型正常的 `<think>` 思考块不会误报）；
   - 同站标称不同型号却在两两矩阵里高度重叠（`suspectedSharedBackend: true`，属于强信号而非单独硬证据，需结合响应头/签名与参考库近亲距离交叉判断）；
   - 未截断多色值调用一律上报恒定高位 `output_tokens`（如全锁死 64，`constant_pegged_output_tokens`），以及排除独立计费口径后的偏低可见 Token 差值线索；
   - 同站多模型跨 20 格点恒定输入 Token 差或异常中英文压缩比；
   - `msg_01` UUIDv7 排雷（合规 UUIDv7 ≠ 官方直连）；
   - 高超散度（`highDispersionUShrinkageRisk: true`）陷阱。
2. **自主切片原始样本验证自己的猜想**：
   - 主动读取 `--out` 落盘的原始样本 JSON，自己做针对性核查：例如把 `reasoning_tokens == 0` 和 `> 0` 拆开看、检查关键格点（`hex_random`/`rgb_random`/`hex_favorite`/`rgb_warm`）的实际色值分布、用 `$MP library show` 对照同家族旧版本（例如 Claude 5.5 站点是否吐出 Claude 4.6 标志性的 `#7A3F9D` / `#7B3FA0` 与 `147,x,y`）；
   - **警惕特征色命中率的多重比较陷阱**：拿 `signatureSwatches` 做集合包含比对前，务必先看 `library show` 返回的 `swatchExclusivity`（如 `#228B22`、`#191970` 被上百个模型共有，全命中毫无区分力；仅库内极少数模型共有的稀有色 `rareColorEvidence` / `modelCount <= 5` 才有辅助线索价值）。
3. **主动查外部资料交叉求证**：
   - 一旦在原始响应、报错信息或协议特征里发现不明标签（如 `<thinking_mode>`）、陌生反代错误码、最新模型别名或特定平台（如 Kiro / Bedrock / OpenRouter / NewAPI）路由行为，**主动使用搜索工具或查资料核实其真实来源与机制**；
   - 向用户汇报时，必须**严格区分「样本内直接观测到的确定事实」与「结合外部资料做出的合理推断/待证假设」**，绝不把猜测写成实锤。

---

## 五、分阶段通俗人话汇报规范

用户大多数不是统计学研究者。汇报必须遵守以下四条表达铁律：

1. **开测前报预算**：联网探测或派发 Subagent 前，用 1–2 句话说清接下来跑什么、发多少次请求、大概耗时/消耗，确认后再动手（离线 `forensics` 和只读 `library` 无需确认，直接跑）。
2. **阶段切换讲人话**：每完成一个阶段（如发现模型 → 初筛异常 → 自动进入 60 题独立复核 → 补跑 1-bit 签名），用 1–2 句白话告诉用户“刚发现了什么现象、为什么要跑下一步”，而不是干丢进度数字。
3. **结论先说大白话、事实与推测分栏**：
   - 开头第一句先给明确建议（基本可信 / 存在掺水或同底错绑风险 / 建议停用 / 样本不足无法判断）；
   - 正文清晰分栏：**确定事实（硬证据）** vs **合理推测与保留边界**；
   - 收尾给出 1 步最省成本的终审复核动作。
4. **每个统计指标必须配人话翻译**（禁止裸甩缩写和裸小数）：
   - `u_reg_clipped = 0.141`（阈值 `0.059`）→ “颜色分布差距 0.141，超出真品容忍上限（0.059）两倍多，几乎不可能是正常波动”；
   - `p = 0.165`（两模型互比）→ “统计检验看不出显著差别（p=0.165 > 0.05），两个端口极像同一个底层模型”；
   - `excessDispersion = +0.119` → “回答比正常单模型散乱得多，像后台混接了多路或随机度偏高”；
   - `insufficientData = true` → “有效样本太少，**无法判断真假**（不能据此判假）”。

---

## 六、密钥与隐私安全红线

- **优先用命名环境变量或密钥文件传 Key**：CLI 优先级为显式参数（`--api-key-env` > `--api-key-file` > `--api-key`）高于默认环境变量（`MODELPRISM_API_KEY`）；调用时优先使用 `--api-key-env <VAR>`、`--api-key-file <path>` 或 `MODELPRISM_API_KEY=...`，尽量不要把明文 API Key 拼进命令行参数 `--api-key`；
- **严禁复述密钥**：绝不在给用户的回复、Markdown 报告或日志总结中回显用户的 API Key 或敏感请求头（CLI 输出与落盘文件已内置自动脱敏）。

---

## 七、按需参考文档

需要深入时再按需读取，不必每次全读：
- `references/paper-principles.md`：HuePrint（《影色舞》）论文原理、公式直觉、S1–S6 实证数据与能力边界。
- `references/forensics-playbook.md`：实战取证模式库（逆向代理标签、同底查重、Token 算术、UUIDv7 排雷、防假归因、1-bit 签名、Subagent 反污染）。
- `references/cli-reference.md`：全部 11 个 CLI 子命令参数、退出码与输出结构速查。
