# 深度取证实战手册

ModelPrism 鼓励在拿到初步统计结果后遵循 **「三步数据侦探工作法」**——审查旁路遥测、切片原始样本、交叉求证外部特征，绝不机械复读单条 headline。

## 六大高危取证模式

### 模式 A：正文泄漏非官方控制标签

- **特征**：原始文本中出现 `<thinking_mode>enabled</thinking_mode>`、`<max_thinking_length>`、`<antThinking>` 或模板残余 `<|im_start|>`、`[INST]`（常规推理块 `<think>...</think>` 由解析器正常提取，不视为控制标签泄漏）。
- **机制**：Anthropic 官方原生 API 仅通过 JSON 结构化字段配置思考模式，不会在正文吐出 `<thinking_mode>`。该特征常见于逆向桥接网关（如 `kiro2api`、`kiro-gateway`）向提示词注入控制标签的行为。
- **验证动作**：若标称 Claude 且开放 `/v1/messages`，立即执行 `sig-check` 做 3 次调用 1-bit 签名校验（确认原样对照组 200 且翻转 1 bit 返回 400；需排除自签自验时加 `--peer-base-url` 对照可信官方端）。

### 模式 B：同站不同标称型号撞底（强信号）

- **特征**：多模型巡检的 `pairwiseMatrix` 中，两个挂不同型号名称的端点（例如标称旗舰版与轻量版）实测距离跌破同模型阈值（如 `u_reg_clipped <= 0.059`、`hybrid <= 0.315`、置换检验 `p >= 0.05`），而真品库中二者相距甚远。
- **逻辑结论**：属于强同底信号而非单独硬证据（同厂商/同家族不同档位在有限预算下存在一定误报率，例如 GPT base 与 `-pro` 变体色彩分布高度接近）；应结合响应头、Token 统计与 Claude 跨端签名互验综合定性。

### 模式 C：Token 计费算术诊断与分词器矛盾（辅助线索 / 强信号）

- **典型异常**：
  1. 排除将 `reasoning_tokens` 与 `output_tokens` 独立上报的供应商后，仍出现 `output_tokens > reasoning_tokens` 且 `output_tokens - reasoning_tokens` 仅余 1 个（Hex）或 ≤2 个（RGB）可见 token 的极端情况（仅作诊断观测，不参与综合分扣分）；
  2. 同一模型反复输出相同颜色字面量，可见 Token 差值却大幅跳变；
  3. 同一网关下多模型在全部 20 个中英文格点上出现完全恒定的 `input_tokens` 差值，或中英文输入 Token 差与真品分词器特性矛盾。
- **机制**：常见于上游不返回真实用量、由代理本地粗估或错误拆分 `usage` 字段，或底层实际为另一套分词器。

### 模式 D：`msg_01...` 响应编号排雷

- **非法 Base58（硬证据）**：官方 Anthropic `msg_01` 编号总长 28 字符，后 22 位为标准 Base58（不含 `0` / `O` / `I` / `l`）。出现非法字符可直接判定本地伪造。
- **合规 UUIDv7（中性，不可作真品证明）**：Anthropic 官方格式为 `msg_01` + Base58(RFC-9562 UUIDv7)，但 **UUIDv7 不包含密码学签名**，任何代理均可在数行代码内实时生成时间戳匹配的合规编号。

### 模式 E：高超散度导致无偏 U 距离假归因陷阱

- **陷阱机制**：无偏 U 统计量会扣除待测端自身组内散度 `d_UU`。当待测端极其发散（`excessDispersion > +0.08`，如混流或极高温度）时，过大的 `d_UU` 会压低计算出的 `u_reg_clipped`，看似贴近某个无关模型，但其 `hex_jsd` 仍高于 `0.55` 且 `hybrid > 0.35`。
- **处置原则**：出现 `highDispersionUShrinkageRisk: true` 时，严禁据此硬性宣称替身身份，应如实报告“分布异常发散且库内无可靠归因”。

### 模式 F：Claude 1-bit 思考签名验证结果解读

| 状态 | 含义与定性 |
| :--- | :--- |
| `verified_strict` | 返回 Anthropic 原生签名，原样对照组返回 `HTTP 200` 且翻转 1 bit 回传被严格拒收（`HTTP 400`）——说明后端严格执行思考签名校验（排除自签自验需与可信官方端做跨端互验） |
| `control_rejected` | 端点连自身原样思考块回传也拒收（非 `HTTP 200`）——网关不支持多轮历史思考签名回传，无法完成 1-bit 校验 |
| `ignored_by_proxy` | 原样与翻转 1 bit 回传均返回 `HTTP 200`——代理剥离历史思考块或并非原生签名校验链路 |
| `forged_uuid_signature` | 返回 UUID 格式伪造签名——确凿伪造证据 |
| `no_thinking_block` | 未返回原生思考签名块——可能未开启思考、非原生 `/v1/messages` 或被代理剥离 |

## 离线复盘导出 JSON

WebUI 简易模式与专业模式导出的 `hueprint-site-audit-*.json` 可直接送入 Skill 离线取证：

```sh
node <SKILL_DIR>/scripts/modelprism.mjs forensics \
  --input hueprint-site-audit-2026-12-05.json \
  --out forensics.json \
  --report-md forensics-report.md
```
