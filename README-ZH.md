# ModelPrism（棱镜）

[English](./README.md) | [ModelPrism Skill (Preview)](https://github.com/SoraStr/ModelPrismSkill) | [CLI / TUI 本地工具](https://github.com/SoraStr/HuePrintTool) | [论文预印本 DOI](https://doi.org/10.5281/zenodo.24340930)

**ModelPrism（棱镜）** 是基于 **影色舞（HuePrint）** 方法构建的公开、无状态在线大模型身份核验与一致性审计平台。通过 **RGB100 色彩偏好几何**、正则化无偏 U 统计量能量距离、999 次分层置换检验、隐蔽 CSS 金丝雀探针与 Anthropic 1-bit 思考签名密码学校验，帮助快速识别接口偷换、同家族替换、隐性系统提示词注入与跨供应商漂移。

专为 **Cloudflare Workers Paid** 设计（`Static Assets` 静态托管 + 零日志无状态 `/api/probe` 与 `/api/models` 边缘中转 + 原生边缘限流）。所有统计评分、指纹库比对与 3D 色彩点云渲染**100% 在用户浏览器本地执行**。

---

## 核心特性

### 1. 简易模式、专业模式与免 Key 演示
- **简易模式向导**：4 步向导覆盖「第三方中转 / 聚合 API」「官方或云厂商 API」「双端对比」三大场景；支持一键 `/models` 发现、最多 6 个模型批量扫描、按用户关切逐项输出核查清单、将**接口连接失败与模型异常清晰分离**，并支持一键导出完整站点审计 JSON。
- **专业模式与可视化取证**：提供可交互 **3D RGB100 色彩点云画布**、逐题 **Color DNA** 色带对照、Top-K 候选匹配榜单与技术指标抽屉；简易模式任意模型卡片均可一键转入专业模式深度复核。
- **4 组内置离线回放演示**：无需填写任何 API Key，即可完整体验「验证一致」「模型偷换」「同家族替换」「行为漂移」四种典型场景。
- **内置 203 模型参考指纹库**：覆盖 **46 个厂商共 203 个模型**（其中 **192 个**含 Stealth 隐蔽 CSS 基线、**123 个**含双档 CoT-low 思考基线），并支持在浏览器本地录入与管理自定义模型基线。

### 2. 严谨的 HuePrint 统计与取证引擎（`src/core/`）
- **两阶段独立复核**：快速模式 30 题初筛越界后，第二阶段另取 **60 题全新样本独立复核**（`stage2_confirm`，与论文误报控制流程一致），同时保留更经济的 30 题追加采样选项（`append`）；统计阈值表（`B10_stage1` / `B10_stage2` / `B3v3` / `B6v6`）严格按实际参与评分的题数与每题重复数匹配。
- **双端与参考侧充分性门禁**：
  - 失败请求计入有效率分母：采样不足或大面积报错时明确停在「无法核验（`insufficient_data`）」，并完整展示计划调用数、成功响应数、有效颜色数与达标题目数，避免误判不符。
  - 参考侧同样校验双方共同达标题目数：稀疏自定义基线不会触发错误“不符”，而是明确提示补录基线；基线录入与保存同步收紧至至少 4 组有效题目、3 组达到 ≥2 次重复、总计 ≥8 条有效颜色。
- **双端 A/B 对比区分场景**：
  - **同一接入点前后复查（`same_gateway`）**：使用 U 能量 / 正则化能量与精确色号 JSD 捕捉网关漂移或替换。
  - **同一模型跨供应商对照（`cross_provider`）**：使用论文 Study S2 校准的混合距离（已将 S2 的 18 对同声明模型与 135 对异声明模型固定为回归测试 `tests/fixtures/s2-multiprovider.json`）。简易模式选择跨供应商对照时默认升级至标准档（每侧 60 次、20 题，S2 异模型 0% 误放）；若以 ≤12 题低预算运行，报告与清单会自动标注为低预算初筛（`lowBudgetScreening`）。
- **“观测现象”与“已确认原因”解耦**：响应标识分裂、回答分散度偏高（`Δ`）、同题输入 Token 波动、前置隐藏系统提示词等均作为客观信号呈现，不再把多供应商负载均衡直接断定为混用不同模型；同家族替换客观列出声明型号与最近候选，不默认暗示降级方向。
- **思考模式双档路由**：自动识别显式推理文本与思考 Token，无缝切换至 `cot_low` 参考基线并启用对 CoT 友好的 `side_jsd` 计算。

### 3. 多协议支持、Claude 密码学验签与明文 HTTP
- **协议覆盖**：支持 `auto` 自动识别、OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 与 Cloudflare Workers AI / AI Gateway。
- **Claude 自动协议优选**：`auto` 模式检测 Claude 系模型时，优先试探 **Anthropic Messages（`/v1/messages`）**，目标网关不支持时自动无感回退至 OpenAI Chat 兼容协议。
- **Anthropic 1-bit 思考签名校验**：支持单端签名自验与双端交叉验签（翻转签名 1 bit 验证是否严格拒收），同时自动检测伪造 UUID 签名、非 Base58 的 `msg_01` 响应 ID、零思考超大签名与 `pong` 探针拦截陷阱。
- **自定义 HTTP 请求头**：检测页、双端对比、简易模式与自定义基线录入均支持多行 `Key: Value` 或 JSON 粘贴自动拆分；边缘中转安全透传并自动阻断危险头与跨站泄露。
- **明文 HTTP 接口支持**：通过 Cloudflare Workers 原生 TCP Socket（`cloudflare:sockets` / `worker/socketHttp.ts`）支持公网 HTTP 域名、IP 与自定义端口；本机与局域网服务（`Ollama`、`vLLM`、`LM Studio`）可通过浏览器直连访问。

---

## 架构设计与零信任隐私承诺

1. **100% 浏览器本地统计算法**：
   - 203 模型参考指纹库（`/data/reference-library.json`）、探针题库（`/data/prompts.json`）、校准阈值表（`/data/thresholds.json`）、RGB100 距离矩阵、999 次置换检验与 3D 色彩点云渲染**全部在用户浏览器本地运行**。
2. **双请求通道自由切换**（界面一键切换）：
   - **边缘中转（免跨域，默认）**：单条探针（`POST /api/probe`）与模型列表查询（`POST /api/models`）经同源 Cloudflare Worker 做纯内存转发，解决未配置浏览器 CORS 的接口问题。已关闭 Workers 观测日志（`observability.enabled = false`），**零日志、零 KV/D1/R2 存储、不落盘**。
   - **浏览器直连**：由浏览器直接 `fetch` 目标端点，API Key 全程不经过本站边缘节点。支持已开启 CORS 的平台（OpenRouter、Anthropic 直连头等）以及本机 / 局域网服务（兼容 W3C Local Network Access `targetAddressSpace`）。
3. **API Key 永不落盘**：
   - 密钥仅驻留当前标签页 React 内存，关闭页面即销毁；自定义模型基线仅将**色彩分布数据**保存于当前浏览器的 `localStorage`（`hueprint-public-baselines-v1`）。

---

## 边缘中转安全加固（`worker/`）

- **SSRF 与重定向逐跳复核（`worker/probeHandler.ts`）**：拦截回环地址、RFC1918 私网、CGNAT（`100.64.0.0/10`）、云厂商元数据地址（`169.254.169.254`、`100.100.100.200`、`fd00:ec2::254`、`metadata.google.internal`）、IPv6 私网 / 链路本地 / NAT64、进制混淆 IP、内网后缀及数据库/缓存端口；手动跟随重定向（最多 3 跳），逐跳校验并在跨域名或协议变化时剥离鉴权头与自定义敏感头。
- **跨站盗刷防护**：校验 Fetch Metadata（`Sec-Fetch-Site` 拒绝 `cross-site` 与 `same-site`）以及标准同源 `Origin`（拒绝 `"null"` 不透明源与外部站点）。
- **原生边缘限流（`wrangler.jsonc`）**：绑定 Cloudflare `PROBE_RATE_LIMITER`（单 IP 每 60 秒上限 `240` 次探针转发），并带单实例内存限流兜底。
- **载荷限制、CSP 与全链路脱敏（`worker/index.ts`）**：单次请求体 ≤ 64 KiB、上游响应 ≤ 512 KiB、超时 45 秒；白名单过滤转发头（绝不转发浏览器 `Cookie`）；响应头注入严格 CSP 与安全策略，异常信息全面执行密钥脱敏。

---

## 目录结构

```text
ModelPrism/
├── public/
│   ├── data/
│   │   ├── prompts.json               # 标准探针与 Stealth 隐蔽 CSS 题库
│   │   ├── reference-library.json     # 203 模型双档参考指纹库
│   │   ├── thresholds.json            # B10 / B3v3 / B6v6 / S2 校准阈值表
│   │   └── demo-scenarios.json        # 4 组免 Key 离线回放演示数据
│   ├── _headers
│   └── theme-init.js
├── src/
│   ├── core/                          # 浏览器 / Node 通用核验与取证核心引擎
│   │   ├── collector.ts               # 多协议采集、Claude 自动回退与 1-bit 验签
│   │   ├── metrics.ts                 # RGB100 能量、U 统计量、混合距离、置换检验与异常检测
│   │   ├── verdict.ts                 # 充分性门禁、ABG-Core 归因与双端对比判定
│   │   ├── parser.ts                  # 颜色与推理链路解析器（v3）
│   │   ├── prompts.ts                 # 预设采样计划与独立二阶段调度
│   │   ├── modelBinding.ts            # 请求模型 ID 与参考基线智能绑定
│   │   ├── customHeaders.ts           # 自定义请求头解析与脱敏工具
│   │   ├── library.ts                 # 参考库加载与自定义基线构建
│   │   ├── i18n.ts                    # 核心结论中英双语文案
│   │   └── types.ts
│   └── web/                           # React 19 + Spectral Glass 前端界面
│       ├── api.ts                     # 浏览器本地流式检测与自定义基线存储
│       ├── easy/                      # 简易模式模型发现、预算规划与核查清单评估
│       ├── components/                # 简易向导/报告、专业检测、双端对比、模型库与 3D 立方体
│       ├── i18n/webI18n.ts            # 界面中英双语文案
│       ├── releaseNotes.ts            # 版本更新日志（What's New）
│       └── styles/                    # Spectral Glass 浅/深双主题设计令牌
├── worker/
│   ├── index.ts                       # Cloudflare Worker 入口与 CSP / 安全响应头
│   ├── probeHandler.ts                # 安全加固的 /api/probe 与 /api/models 中转层
│   └── socketHttp.ts                  # 基于 cloudflare:sockets 的明文 HTTP/1.1 客户端
├── tests/
│   ├── publicWeb.test.ts              # 中转安全、充分性门禁、独立复核与 S2 18+135 回归测试
│   ├── easyMode.test.ts               # 简易模式计划、清单、报告首屏 SSR 与文案不变量测试
│   ├── forensics.test.ts              # Anthropic 思考模式、1-bit 验签与 Claude 自动回退测试
│   └── fixtures/s2-multiprovider.json # HuePrint Study S2 留出集回归样例
└── wrangler.jsonc
```

---

## 本地开发与调试

需要 **Node.js >= 20**。

```bash
npm install

# 启动 Vite 开发服务器（已内置本地 /api/probe 与 /api/models 中转中间件）
npm run dev

# 类型检查与完整自动化测试（3 个测试集共 35 个用例）
npm run typecheck
npm test

# 构建生产静态产物并在本地 Wrangler Worker 运行时中预览
npm run preview:worker
```

---

## 部署到 Cloudflare Workers Paid

### 方式一：命令行一键部署（推荐）

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` 会自动打包 `./dist` 静态资源，并按 [`wrangler.jsonc`](./wrangler.jsonc) 一键部署 `worker/index.ts` 与 `PROBE_RATE_LIMITER` 原生边缘限流绑定。

### 方式二：Cloudflare Git 自动构建部署

1. 将本仓库推送至你的 GitHub / GitLab。
2. 打开 **Cloudflare 控制台 -> Workers & Pages -> 创建 -> 导入仓库**：
   - **构建命令（Build command）**：`npm run build`
   - **部署命令（Deploy command）**：`npx wrangler deploy`
3. 部署完成后可在 **设置 -> 域和路由** 中绑定自定义域名。

---

## 配套生态

- **ModelPrism Skill（Preview）**：不依赖本站的独立零依赖 Agent Skill，兼容 Claude Code、Codex、Cursor、Antigravity，支持全链路 CLI、离线审计 JSON 深度取证以及零 API Key 的 Subagent 独立自检：
  ```bash
  npx skills add SoraStr/ModelPrismSkill
  ```
  仓库地址：[SoraStr/ModelPrismSkill](https://github.com/SoraStr/ModelPrismSkill)
- **HuePrintTool（CLI / TUI）**：面向终端交互、内网环境与 CI/CD 流水线的本地命令行版：
  ```bash
  npx --allow-git=all github:SoraStr/HuePrintTool
  ```
  仓库地址：[SoraStr/HuePrintTool](https://github.com/SoraStr/HuePrintTool)

---

## 署名与开源许可

- **论文与方法学**：*HuePrint: Black-Box LLM Identity Verification via Color-Preference Geometry*（作者：**Xiguan He**、**Siqi Li**）— 预印本 DOI：[10.5281/zenodo.24340930](https://doi.org/10.5281/zenodo.24340930)。
- **双协议开源许可**（详见 [`LICENSE`](./LICENSE)）：
  - 源码、Worker 与测试套件（`src/`、`worker/`、`tests/`）：**MIT License** — Copyright (c) 2026 **Kirarin**。
  - 预构建参考指纹库（`public/data/`）、实证阈值基线与文档：**CC BY 4.0**。
