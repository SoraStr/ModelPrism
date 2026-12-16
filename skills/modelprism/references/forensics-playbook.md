# ModelPrism 深度取证实战手册（Forensics Playbook）

> 当 `check` / `audit` / `forensics` / `score` 出现异常、未归因或矛盾信号时，按本手册交叉排查原始数据，**不要只复读 headline**。

---

## 1. 六大高危取证模式与排查思路

### 模式 A：正文漏出非官方 XML / 控制标签（硬证据）
- **典型特征**：原始 `raw_text` 中出现 `<thinking_mode>enabled</thinking_mode>#1D4ED8`、`<max_thinking_length>...</max_thinking_length>`、`<antThinking>`、`<tool_call>` 或模板残留 `<|im_start|>`/`[INST]`（常规推理块 `<think>...</think>` 由解析器正常提取，不视为控制标签泄漏）。
- **机制**：Anthropic 官方原生 API 永远通过 JSON 结构化参数控制思考，不在正常正文吐出 `<thinking_mode>`。该标签是 **AWS Kiro / CodeWhisperer 逆向桥接网关**（常见项目如 `kiro2api`、`kiro-gateway`、`kiro.rs`）向请求提示词注入控制标签的典型特征。
- **下一步验证**：若端点标称 Claude 且提供 `/v1/messages`，立即跑 `sig-check`（1-bit 思考签名校验）——Kiro 逆向代理无法生成 Anthropic 私钥签名的有效 `thinking.signature`。

### 模式 B：同站不同标称型号在两两互比矩阵中撞底（强信号）
- **典型特征**：`audit` 或 `forensics` 的 `pairwiseMatrix` 中，两个标称完全不同的型号（例如 `claude-opus-5-5` 与 `claude-sonnet-5-5`）实测距离跌破同模型门槛（如 `u_reg_clipped <= 0.059`, `hybrid <= 0.315`, 置换检验 $p \ge 0.05$），而真品库中这两款模型的正常距离极大（如真品 Opus 5.5 vs Sonnet 5.5 的 $u \approx 0.17\text{–}0.18$）。
- **边界与铁律**：同站两两查重属于**强信号而非单独定罪硬证据**（有限预算下同厂商不同型号约 12%、跨厂商约 3% 误报率）。同版本、同代号的 GPT Base 与 Pro 共用词条，不触发跨型号查重告警。务必结合参考库真品对距、响应头、Token 统计与 Claude 跨端签名互验综合定性。
- **自主深挖动作**：读取落盘 JSON，逐格对比两者在 `hex_random`、`rgb_random`、`rgb_warm` 上的罕见色值重合度、思考触发率、中位输出长度与延迟；若同为 Claude，进一步用 `sig-check --peer-model` 做跨端签名互验。

### 模式 C：Token 计费算术诊断与分词器矛盾（辅助线索 / 强信号）
- **典型特征**：
  1. 排除将 `reasoning_tokens` 与 `output_tokens` 独立计数的供应商（如 OpenRouter 部分模型常见 `output_tokens <= reasoning_tokens`）后，仍出现 `output_tokens > reasoning_tokens` 且差值仅余 1 个（Hex）或 ≤2 个（RGB）可见 token（本项仅作诊断观测，不参与综合分扣分）；
  2. 同一模型多次输出完全相同的 `#228B22` 或 `255,140,50`，`out - rea` 却在不同数值间大幅跳变；
  3. 标称 Claude 5.x 但所有 `#RRGGBB` 可见 token 全压在 4–5（官方真品 Claude 5.5 的 `#FF6B35`/`#87CEEB`/`#4A90D9` 恒为 **8 tokens**，超过半数在 8–9 tokens）；
  4. 同站某模型在全部 20 个中英文格点上与其它模型存在完全恒定的 `input_tokens` 差值（如恒定 `-2`），或中英文 `input_tokens` 差值（`zh - en`）与真品分词器完全矛盾（如官方 Claude 5.5 `rgb_favorite` 中英差 +16，而中转站中英差 0）。
- **机制**：常见于上游本身不返回原生 token 数的逆向代理（由网关本地粗估/错误拆分 `usage`），或底层根本是另一套分词器的非标模型。

### 模式 D：`msg_01...` 响应编号排雷（防被表象骗过）
- **非合规 Base58（硬证据）**：官方 Anthropic `msg_01` 编号严格为 28 字符，后 22 位为标准 Base58（不含 `0`/`O`/`I`/`l`），出现非法字符即坐实本地伪造。
- **合规 UUIDv7（中性，绝不能当真品证明）**：官方 Anthropic `msg_01` 的确是 `msg_01` + Base58(128-bit RFC-9562 UUIDv7)，但 **UUIDv7 不含任何密码学签名**，只有 48 位毫秒时间戳 + 随机位，任何代理 5 行代码都能实时伪造出时间戳精确吻合的 `msg_01` 编号。

### 模式 E：高超散度导致的无偏 U 距离假归因陷阱（防误判）
- **陷阱原理**：无偏 U 统计量 $\widehat{\mathcal E}_U^2 = 2d_{UV} - \frac{n}{n-1}d_{UU} - \frac{m}{m-1}d_{VV}$ 会减去查询端自身的组内散度 $d_{UU}$。
- 当待测端点自身极其发散（`excessDispersion > +0.08`，如混流或高温度）时，$d_{UU}$ 很大，可能把到某个完全无关模型（如 Qwen）的 $u_{\mathrm{reg,clip}}$ 拉到看似很低的 `0.02–0.04`，但其 `hex_jsd` 仍高达 `> 0.55` 且 `hybrid > 0.35`。
- **铁律**：当 `highDispersionUShrinkageRisk: true` 时，**严禁**把该低 U 候选宣称为替身真身！应诚实汇报“分布异常发散且库内无可靠归因”。

### 模式 F：Claude 1-bit 思考签名验证（`sig-check`）五类结果解读
| 状态 | 含义与定性 |
| :--- | :--- |
| `verified_strict` | 返回 Anthropic 原生 Protobuf 签名，未篡改对照组返回 HTTP 200 且翻转 1 bit 回传被严格拒收（HTTP 400）——证明后端严格校验历史思考签名（单端自检无法排除中转自签自验，确认官方同源需用可信官方端做跨端互验） |
| `control_rejected` | 连自身未篡改的原样思考块回传也拒收——网关不支持多轮思考签名回传，不可视为验签通过 |
| `ignored_by_proxy` | 原样与翻转 1 bit 回传均返回 HTTP 200——**强异常**：代理层剥离了历史思考块或并非原生 Anthropic 校验链路 |
| `forged_uuid_signature` | 返回 UUID 格式假签名——**铁证伪造** |
| `no_thinking_block` | 未返回原生思考签名块——可能未开思考、非原生 `/v1/messages` 或代理剥离了思考字段 |

---

## 2. 品牌色与同家族旧版线索怎么解读？

- **偏好色命中品牌主色**（如 `hex_favorite|zh` 多次出现 `#D97757` / `#CC785C` Anthropic 赤陶橙）：这是有价值的线索，但它同时兼容两种解释——(1) 底层确实是某款 Claude 变体；(2) 代理或宿主机注入了明确写着 `"You are Claude"` 的系统提示词。汇报时必须把两种可能都写清楚。
- **同家族跨代特征**（如标称 Claude 5.5 却在 `hex_random` 吐出 `#7A3F9D` / `#7B3FA0`、在 `rgb_random` 吐出 `147,x,y`）：在参考库中，真品 Claude 5.5 随机色普遍偏蓝青（`#3A7FC4` / `#3FA7C9` / `#3A7BD5`），而 `#7A3F9D` / `#7B3FA0` + `147,x,y` 是 **Claude 4.6（尤其 `claude-sonnet-4.6`）** 的标志性先验。若整体距离仍未过归因门限，只能写为“随机色先验高度接近旧版 Claude 4.x，但不排除受提示词偏移或其它模型”，不可直接定罪为 4.6。

---

## 3. Subagent 独立自检（Self-Audit）专属排雷清单

1. **绝不允许单上下文连答**：若在一次对话里问 30 道颜色题，模型会刻意避开自己上一题选过的色号（负自相关）或锁定同一色调（正自相关），彻底失效。必须 1 题 = 1 个全新空白上下文 Subagent。
2. **禁止以“无法调温度”为由拒采**：调度单（`plan` / `baseline subagent-plan`）刻意不含 `temperature` 参数。宿主机子代理不可调温并不伤 HuePrint 采样（同宿主录入与自检均运行在宿主原生默认采样下），直接按调度单派发即可，严禁以子代理不支持设置温度为由拒采或中止。
3. **宿主系统提示词偏移**：Coding Agent 宿主的数千 Token 系统提示词可能导致显式色块偏离干净 API 基线。排查顺序：
   - 优先用 `stealth`（32 题隐式前端 CSS）避开人设冲突；
   - 若标称模型轻度偏离且全库未归因，**优先提示宿主环境偏移**，而非宣称宿主机换芯；
   - 若宿主机支持选不同档位（如 `pro` vs `flash`、`opus` vs `sonnet`），跑 `score-compare` 在完全相同的宿主系统提示词下做双档对比，偏移完全抵消，结论最硬！

---

## 4. 下一步验证升级路由表

| 当前观测状态 | 推荐下一步最小成本动作 |
| :--- | :--- |
| 30 题 `quick` 初筛 `suspicious` 或 `mismatch` | `check --auto-stage2 --stage2-mode independent`（独立 60 题复核） |
| 标称 Claude 出现色偏、漏标签或 Token 异常 | `sig-check --base-url <url> --model <id>`（3 次调用签名校验，需排除自签可加 `--peer-base-url` 互验） |
| 出现 `pong`/短词拦截或怀疑网关针对显式测色题定向路由 | `check --preset stealth`（32 题隐式前端 CSS 反侦察） |
| 同站两个标称不同型号在 `audit` 中撞底 | `sig-check --peer-model <modelB>`（双端官方签名互验）或 `compare --mode same_gateway` |
| 同一开源模型在两家云厂商对比报漂移/不同 | `compare --mode cross_provider`（S2 跨供应商混合距离校准） |
| Subagent 自检显式题轻度未归因漂移 | 补测 `plan --preset stealth` + `score`，或用双档位 `score-compare` |
