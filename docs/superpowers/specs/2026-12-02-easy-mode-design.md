# 影色舞 HuePrintWeb 公开版「简易模式」设计说明书

- 日期：2026-12-02
- 适用仓库：`HuePrintWeb`（Cloudflare Workers + Static Assets 公开无状态 Web 版）
- 设计范围：架构设计、四步引导流程、策略映射、`/api/models` 安全受限中转、多模型巡检报告、全局文案与排版规范对齐

---

## 1. 背景与设计目标

### 1.1 来自真实中转站排查的痛点
基于此前对真实商业中转站（如 Sub2API / Codex OAuth 号池）的取证与实测，普通用户在公开 Web 版中面临四类核心障碍：
1. **前置系统提示词干扰导致误判**：部分中转号池会前置注入数千 Token 的固定指令（`injected_system_prompt`），造成常规颜色探针偏移甚至报「不符 / 疑似替换」，切用隐蔽探针（Stealth）才能还原真实模型底座。用户手动分两次探测并自行对比结论，门槛过高。
2. **多号池混流需要证据联动**：网关粘性切池或随机掺水时（例如响应 ID 前缀/长度分裂、输入 Token 跳变），单纯查看 Top-1 最近邻得分容易被误导，必须结合 `mixed_upstream_telemetry` 遥测告警与 `ABG-Core` 的 `excess_dispersion` / `below_cutoff` 共同研判。
3. **单站点不同模型真假不一**：用户在测试一个新中转站时，通常关心「它提供的这几个主力模型各自靠不靠谱」，而不是盲填一个模型 ID。
4. **现有三栏专业界面概念较重**：左侧「端点 / 模型基线 / 采样模式 / 留出集」与顶部「01 验真 / 02 对比 / 03 指纹库」对科研/进阶用户非常趁手，但对刚拿到中转 Key 的普通用户认知负担较大。

### 1.2 设计目标与核心约束
- **目标**：在公开 Web 版新增以用户直观问题为主线的四步「简易模式」：`你想检测什么？ → 你认为它有哪些地方可疑？ → 它提供了哪些模型？ → 开始检测`，默认作为首屏入口，并支持随时无缝切入完整「专业暗房」进行深度分析。
- **隐私与无状态铁律**：延续公开版既定约束——API Key 仅驻留浏览器当前标签页内存，不写入 `localStorage`、Cookie、服务端日志或导出的体检 JSON 报告；「边缘中转」仅做无状态内存转发。
- **能力边界诚实提示**：在「偷换或降级」疑点卡片及对应核验结论中明确说明：**色彩指纹仅检测底层模型权重是否被替换，无法检测同一模型调低「思考预算 / `reasoning_effort`」导致的降智。**
- **中性客观的接入提示**：逆向/订阅号池的前置系统提示词与多渠道路由作为中转站常见接入特征在结果页中性呈现，不在步骤中单拎「逆向号池」作为诱导性指控。

### 1.3 全局视觉与文案硬约束（覆盖全站所有模式）
1. **全站禁用 `U+00B7` 中圆点分隔符**：
   - 不论是简易模式、专业验真、对比、指纹库还是设置弹窗，全部界面文案与标签严禁使用 `U+00B7`（中圆点）作分隔；改用括号、中文顿号/逗号、斜杠 `/` 或独立 Badge 样式。
   - 同步清理现存遗留处：
     - `src/web/i18n/webI18n.ts`：`blindOption` 改为 `"未收录（盲测）"` / `"Unlisted (Blind Attribution)"`（其余版本同步清除）。
     - `src/core/modelBinding.ts`：`formatBindingLabel` 中的中圆点连接符改为 `"自动绑定（ID 一致）"`、`"自动绑定（别名 ${binding.matchedAlias}）"`、`"自动绑定（名称匹配）"`、`"未匹配基线（盲测归因）"`（英文对应改为 `"Auto-bound (exact ID)"` 等）。
     - `src/core/i18n.ts`：`ZH_CN.verdictHeadlines` 中 `suspiciousLowNeighbors` / `mismatchLowNeighbors` / `unknownModelLowNeighbors` 的分隔符改为中文逗号 `，`。
     - 注：实施阶段同步更新 `HuePrint` 对应核心文件（`src/core/i18n.ts`、`src/core/modelBinding.ts`），保持两仓 Core 对齐。
2. **「关于」信息复用 CLI / TUI 原生文案**（对应主仓 `src/cli/endpoints.ts` 的 `getAboutInfo` 与 `src/cli/visuals.ts` 的 `renderAboutPage`）：
   - `SettingsDialog`（`src/web/components/Dialogs.tsx`）与 `webI18n.ts` 中「关于」区块调整为逐行呈现 TUI 口径：
     - 中文（`zh-CN`）：
       - 标题：`关于影色舞 HuePrint`
       - `工具及论文作者: Kirarin (kirarin@kirarin.dev)`
       - `影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930`
       - `本工具采用 MIT 协议。`
       - `当前版本: v1.0.0`
     - 英文（`en-US`）：
       - 标题：`About HuePrint`
       - `Tool & Paper Author: Kirarin (kirarin@kirarin.dev)`
       - `HuePrint Preprint DOI: 10.5281/zenodo.24340930`
       - `Licensed under the MIT License.`
       - `Version: v1.0.0`
   - 公开 Web 版上方保留原有的「公开版隐私与本地数据」说明（说明 API Key 仅存内存），不错误照搬 TUI 的「保存在本地用户目录」。

---

## 2. 顶层架构与双模式共存

### 2.1 模式切换与导航收口
- **全局状态**：在 `App.tsx` 中维护 `uiMode: "easy" | "expert"`，持久化到 `localStorage` 键 `"hueprint-ui-mode"`，首次访问默认值设为 `"easy"`。
- **顶部切换器**：在 `Header.tsx` 的导航区域与右侧工具栏之间，添加紧凑两态分段按钮「简易模式 / 专业模式」（英文 `Easy / Expert`）。
- **视图显隐策略**：
  - 当 `uiMode === "easy"` 时：隐藏顶部 `01 验真 / 02 对比 / 03 指纹库` 三栏标签栏，主区渲染居中的单栏 `EasyWizardView`，保留顶部 Ansel Adams 暗房色条、品牌标识、中英文切换、样张纸/暗房主题切换及设置图标。
  - 当 `uiMode === "expert"` 时：完整恢复 `01 验真 / 02 对比 / 03 指纹库` 专业暗房界面。
  - 四个主视图（`EasyWizardView`、`CheckView`、`CompareView`、`LibraryView`）均通过 `hidden` 属性保持挂载：从简易模式切入专业暗房后再切回简易模式时，站点体检总单与多模型巡检结果保持原样，不丢失已测样本。

### 2.2 专业暗房单向结果注入（零重复探测下钻）
为避免改动现有 `CheckView` / `CompareView` 的核心状态流，仅在两组件 Props 中新增可选注入载荷：
- `CheckViewProps` 新增：
  ```ts
  injectedAudit?: {
    token: number;
    payload: AuditResultPayload;
    endpointContext: {
      baseUrl: string;
      apiKey: string;
      requestModelId: string;
      claimedModelId: string;
      protocol: ApiProtocol;
      preset: ProbePreset;
      transport: TransportMode;
    };
  } | null;
  ```
- `CompareViewProps` 新增：
  ```ts
  injectedCompare?: {
    token: number;
    payload: CompareResultPayload;
    endpointA: EasyCompareEndpointInput;
    endpointB: EasyCompareEndpointInput;
    preset: ProbePreset;
    transport: TransportMode;
  } | null;
  ```
- 当用户在简易模式结果卡片点击「在专业暗房中深度查看」时，`App.tsx` 生成递增 `token` 注入对应 Payload、切至 `uiMode = "expert"` 并切换至 `"check"` 或 `"compare"` 标签页；目标视图通过 `useEffect` 监听 `token` 变化，直接回填表单上下文与结果状态，即刻解锁 3D RGB 立方体、距离分布尺、原始样本日志表以及「保存为自定义基线」能力，全程零多余网络请求。

---

## 3. 四步向导交互与确定性策略引擎

纯逻辑模块置于 `src/web/easy/types.ts` 与 `src/web/easy/planBuilder.ts`（零 React 依赖，可独立单元测试）。

### 3.1 Step 1：你想检测什么？（单选 3 张场景卡 + 底部演示入口）
| 场景 ID | 中文标题 | 说明与预设行为 |
|---|---|---|
| `third_party_relay` | **第三方中转站 / 聚合 API** | 适用于商业中转站、OneAPI / NewAPI / Sub2API、订阅拼车与各类聚合接口。默认 `protocol = "auto"`、`transport = "relay"`。 |
| `official_cloud` | **官方或云厂商 API** | 适用于 OpenAI、Anthropic、OpenRouter、DeepSeek、Cloudflare 等直连或官方聚合端点。Step 3 提供常见官方 Base URL 一键填入胶囊。 |
| `compare_two` | **对比两个接口** | 适用于官方 vs 中转、同一中转站不同渠道分组，或模型版本更新前后比对。路由至 A/B 对比分支。 |

页面底部附带一行轻量辅助入口：**「没有 Key？直接回放离线演示案例（看个乐呵）」**（英文 `"No API key? Replay offline demo cases (just for fun)"`）。点击后原地展开 4 个内置留出集案例胶囊（真实模型验证 / 跨厂商偷换 / 同家族替换 / 跨网关稳定性），点击任意胶囊立即运行 `runDemoStream` 并进入简易结果页，不污染主向导配置。

### 3.2 Step 2：你认为它有哪些地方可疑？（多选疑点卡）

#### A. 单端点分支（`third_party_relay` / `official_cloud`）
前 5 项支持多选，第 6 项与前 5 项互斥：
1. **`cheap_swap` — 价格异常便宜或体感变傻，怀疑偷换或降级为廉价模型**
   - 卡片内直接展示明确提示：**「注：色彩指纹仅检测底层模型权重是否被替换，无法检测同一模型调低思考预算（`reasoning_effort`）导致的降智。」**
2. **`mixed_routing` — 时好时坏或回答忽高忽低，怀疑多号池混流、掺水或粘性切池**
3. **`prompt_injection` — 怀疑前置隐藏系统提示词干扰，或做题类探针被特殊路由（反侦察）**
4. **`cache_replay` — 响应快得反常或答案高度重复，怀疑缓存重放**
5. **`billing_overhead` — 界面字数极少但输出 Token 账单偏高，怀疑暗藏思考链或异常计费**
6. **`unsure` — 说不清哪里怪，先全面摸个底**（互斥项）

默认交互：`third_party_relay` 不强行锁定任何疑点，允许用户按自己感受到的异常自由勾选；若进入 Step 2 未选任何项，默认建议勾选 `cheap_swap`（或提示至少选 1 项方可进入 Step 3）。

#### B. 对比分支（`compare_two`）
3 项可多选：
1. **`different_weights` — 怀疑两端底层权重不是同一个模型**
2. **`silent_drift` — 怀疑一侧近期悄悄更新、漂移或切换了上游网关**
3. **`stealth_evasion` — 怀疑一侧存在前置提示词干扰或反侦察策略**

### 3.3 确定性策略生成（`buildEasyAuditPlan` / `buildEasyComparePlan`）

#### 单模型策略矩阵（输入：已选疑点集合 + 目标模型基线能力 + 可选深度开关）
设：
- `needsStandardSignal = has(mixed_routing) || has(unsure) || regularSuspicionCount >= 2`
- `needsPromptCrossCheck = has(prompt_injection)`

| 组合情形 | 支持隐蔽基线且已在指纹库 | 缺隐蔽基线（但在指纹库） | 未收录（盲测） |
|---|---|---|---|
| 仅单一常规疑点（`cheap_swap` / `cache_replay` / `billing_overhead`） | `quick`（30）+ 自动 Stage-2 | `quick`（30）+ 自动 Stage-2 | `quick`（30）+ 自动 Stage-2 |
| 触发 `needsStandardSignal` 且无 `prompt_injection` | `standard`（60）+ 自动 Stage-2 | `standard`（60）+ 自动 Stage-2 | `standard`（60）+ 自动 Stage-2 |
| 仅 `prompt_injection` | **双轮：`quick`（30）+ `stealth`（32）**（默认禁用常规无谓 Stage-2，直出双轮对照） | **降级单轮：`standard`（60）+ 自动 Stage-2**（记录 `stealthSkippedReason: "missing_baseline"`，配合 `injected_system_prompt` 遥测） | `standard`（60）+ 自动 Stage-2（记录 `stealthSkippedReason: "unlisted_model"`） |
| `prompt_injection` + 其他常规疑点 | **双轮：`primary`（30 或 60）+ `stealth`（32）** | **降级单轮：`standard`（60）+ 自动 Stage-2**（记录跳过隐蔽原因） | `standard`（60）+ 自动 Stage-2（记录跳过隐蔽原因） |

附加规则：
- **单模型深度可选开关**：仅当 Step 3 当前恰好勾选 **1 个模型** 时，预算区旁显示复选框「深度四语核验（将常规轮提升至 Deep 120 次）」；勾选多模型时强制保持常规不超过 60 次以防止撞站级限流。
- **临界自动 Stage-2**：仅在**单轮常规模式**开启 `autoStage2 = true`（若当前模型本身已是 `deep` 则无需再升级）；已安排双轮对照时，优先保证每模型调用可控，若用户需要可下钻专业模式单独触发 Stage-2。

#### 对比分支策略矩阵
| 勾选情形 | 执行轮次（A/B 两端各计） |
|---|---|
| 仅 `stealth_evasion` | `stealth`（每侧 32 次，共 64 次） |
| 含 `silent_drift` 且无 `stealth_evasion` | `standard`（每侧 60 次，共 120 次） |
| 仅 `different_weights`（或默认） | `quick`（每侧 30 次，共 60 次） |
| `stealth_evasion` + （`different_weights` 或 `silent_drift`） | **双轮对比**：先 `quick`（每侧 30 次），再 `stealth`（每侧 32 次），合计 124 次，支持核对「常规偏移 vs 隐蔽一致」 |

---

## 4. 受限 `/api/models` Relay 与第 3 步选型交互

### 4.1 Cloudflare Worker 端点：`POST /api/models`
在 `worker/probeHandler.ts` 的路由器中新增 **`POST /api/models`**，复用并严格收紧现有 `/api/probe` 的安全护栏：
1. **入参契约**：
   ```ts
   interface ModelsRelayRequestPayload {
     url: string;
     headers?: Record<string, string>;
   }
   ```
   - 必须为 `POST` + `application/json`，请求体上限收紧为 **8 KiB**，严禁携带 `body` 转发字段（防止利用该通道发送任意请求负载）。
2. **路径白名单硬约束**：
   - 将规范化后的目标 URL 路径去除末尾斜杠 `normalizedPath = parsed.pathname.replace(/\/+$/, "").toLowerCase()`。
   - **必须满足 `normalizedPath === "/models" || normalizedPath.endsWith("/models")`**（兼容 `/v1/models`、`/api/v1/models`、`/openai/v1/models` 等标准形态）。任何其他路径直接返回 `HTTP 400`。
   - 重定向（最多 3 跳）后的每一跳目标 URL **同样校验公网安全性与路径规范（必须仍以 `/models` 结尾）**；跨域或 `https -> http` 降级立即剥离鉴权请求头。
3. **只读转发与护栏复用**：
   - 复用同源验证（`isTrustedSameOrigin` + `Sec-Fetch-Site: same-origin`）、`PROBE_RATE_LIMITER` / 回退限流、SSRF IPv4/IPv6 与危险端口拦截、`ALLOWED_FORWARD_HEADERS` 白名单（仅放行鉴权、Anthropic 版本及常见元数据头）、最大响应 `512 KiB`、15 秒超时以及基于 `redactSecrets` 的响应错误脱敏。
   - 向上游发送严格无 Body 的 **`GET`** 请求，返回 `{ ok, status, body }` JSON（透传上游 HTTP 状态由前端判断，非 2xx 同样对错误文本进行脱敏和 HTML 清理）。

### 4.2 前端模型自动发现：`src/web/easy/modelDiscovery.ts`
- **URL 归一化队列（`buildModelsCandidateUrls`）**：
  - 用户输入 Base URL 如 `https://api.example.com`、`https://api.example.com/v1`、`https://api.example.com/v1/chat/completions` 或 `https://api.example.com/v1/messages` 时，自动剥除 `/chat/completions`、`/responses`、`/messages` 等后缀，依次生成候选列表（主候选 `/v1/models` 或在已含版本号如 `/v1`、`/v2` 时直接拼 `/models`；若首请求返回 404，自动尝试另一候选，最多 2 次请求）。
  - 始终经过 `assertSafeEndpointUrl` 校验；支持全局 `transport` 切换（「边缘中转 `/api/models`」或「浏览器直连 `fetch GET`」）。
- **自动鉴权识别**：
  - 若目标 Host 含 `anthropic.com` 或 Key 以 `sk-ant-` 开头，发送 `x-api-key` + `anthropic-version: 2023-06-01`；其余端点发送 `Authorization: Bearer <key>`。
- **解析、清洗与三级分级**：
  - 兼容 OpenAI/OneAPI `{ data: [{ id }] }` 及 Google/自定义 `{ models: [{ id, name }] }`，去重并剔除明显非文本对话生成模型（前缀或子串匹配 `embedding`、`text-embedding`、`whisper`、`tts`、`dall-e`、`moderation`、`rerank`、`bge-`、`flux`、`cogview`）。
  - 对每个模型调用 `autoBindClaimedModel(libraryModels, id)` 并生成发现条目 `DiscoveredModelEntry`：
    - `tier: "library_stealth"`：**已收录，支持隐蔽**（`binding.claimedModelId !== null` 且命中库模型 `hasImplicitCanary === true`）
    - `tier: "library_standard"`：**已收录，仅常规**（`binding.claimedModelId !== null` 且无隐蔽基线）
    - `tier: "blind"`：**未收录，仅盲测**（`binding.claimedModelId === null`）
  - 列表排序：按 `tier`（1 → 2 → 3）再按模型名排序。

### 4.3 Step 3「它提供了哪些模型？」交互设计
- **单端点输入与选型**：
  - `official_cloud` 场景顶部提供 OpenAI / Anthropic / OpenRouter / DeepSeek 官方快捷填充按钮。
  - 输入 `Base URL` 与 `API Key`（带显隐眼睛图标），主按钮「拉取模型列表」。
  - 拉取成功后显示模型多选清单：
    - 搜索框 + **「只看指纹库已收录」开关（默认开启）**，屏蔽上百个噪音模型 ID。
    - 快捷操作：**「帮我挑 3 个主力模型」**（优先挑选不同厂商的 `library_stealth` / `library_standard` 热门旗舰各至多 1 个，上限 3 个）。
  - **拉取失败 / 未开启 `/v1/models` 时的降级体验**：
    - 不阻塞下一步；显示温和提示（「该端点未开放 `/v1/models` 列表或鉴权未通过，可直接手动填写或点选下方常见模型」），提供批量粘贴输入框（支持英文逗号或换行一次添加多个 ID）+ 常见中转主力模型快捷胶囊。
  - **规模约束与透明预算**：
    - 单次最多勾选 **6 个模型**（达到 4 个及以上时提醒将串行执行且耗时较长）。
    - 「开始检测」按钮上方动态显示预算卡，例如：`已选 2 个模型，共需 124 次调用（gpt-6-luna：快速 30 + 隐蔽 32；claude-opus-5.5：快速 30 + 隐蔽 32）`。
- **对比分支输入（`compare_two`）**：
  - 左右并排展示「接口 A（参照方）」与「接口 B（待比对方）」两张紧凑卡片；各自支持 URL / Key 填写与一键拉取下拉选模型，填好 A 的模型 ID 且 B 为空时自动填充同名 ID。

---

## 5. 执行队列、交叉研判与站点体检总单

### 5.1 第 4 步巡检执行引擎（`EasyWizardView.tsx`）
- **单端点多模型**：
  - 对勾选列表逐个模型串行执行（每个模型内部复用现有 `runAuditStream` 与 `concurrency` 配置，避免站点同时面对数十倍并发导致限流或误触发风控）。
  - 双轮模型（常规 + 隐蔽）按「先常规 → 再隐蔽」顺序执行。
  - 页面顶部展示总进度卡（`第 2 / 3 个模型：openai/gpt-6-luna 隐蔽探针 14 / 32`）以及随时可点的「停止当前检测」按钮。
  - **渐进出卡与异常隔离**：每跑完 1 个模型立刻在下方「站点体检总单」里追加出其结果卡；单个模型 HTTP 报错（例如该模型在该站禁用/欠费）只将该模型状态设为 `failed`，不打断后续队列，并支持完成后单独点「重试此模型」。
  - **手动中止保护**：中途点击停止，立即终止当前流并取消剩余排队模型，**已跑完的模型完整保留在体检单中并参与疑点总结**。
- **对比分支**：复用 `runCompareStream`（双轮对比时按 `quick` → `stealth` 串行两轮并发采集）。

### 5.2 双轮交叉综合研判（`synthesizeModelOutcome`）
针对每个模型的单轮或双轮 `AuditResultPayload`，生成面向普通用户的直观状态枚举 `EasyModelStatus`：

| `status` | 判定条件 | 给用户的通俗结论 |
|---|---|---|
| `verified_match` | 常规为 `match` 且（无隐蔽轮或隐蔽也为 `match`） | **验证一致**：核心色彩分布与官方/标准基线吻合，未见模型替换。 |
| `base_match_with_prompt_offset` | 常规为 `suspicious` 或 `mismatch`，且检出 `injected_system_prompt`，但隐蔽轮为 `match` | **底座一致（受前置提示词干扰）**：隐蔽探针确认底层模型与声称一致；常规探针偏移源于网关前置注入固定系统提示词（属于订阅/逆向号池常见的常规接入特征）。 |
| `suspected_anti_probe` | 常规为 `match`，但隐蔽轮为 `mismatch` 或 `suspicious` | **疑似反侦察**：对显式测试题表现为声称模型，但在隐蔽编码场景下行为偏离。 |
| `mismatch_confirmed` | 主判定不符（双轮均不符或单轮不符）且 `attributionConfirmed === true` | **疑似替换为指定模型**：使用中性替换文案展示最接近模型；命中 GPT Base/Pro 变体或 `GPT-6.1 Sol / GPT-6 Astra` 量化同源时透传对应说明。 |
| `mismatch_unattributed` | 不符/可疑，且 `attributionGate.passed === false` | **行为异常但无法归因到已知模型**：依据 `ABG-Core` 的 `reason` 给出直白解释——`excess_dispersion` 提示「样本内分散度过高（Δ > 0.08），高度疑似多号池混流或随机切换」；`below_cutoff` 提示「与指纹库所有模型均保持明显距离，可能为混流路由、强指令改写或未收录新模型」。 |
| `blind_completed` | 盲测模式（无对应声称基线）完成常规或双轮 | **盲测采样完成**：提供 Top-3 最接近已知模型参考（若被 `ABG-Core` 门控拦截则同样解释无法锁定单一模型）。 |
| `failed` | 探测因网络、鉴权或通道异常终止 | **探测失败**：展示脱敏错误原因与「重试」按钮。 |

### 5.3 疑点核验清单与中性接入特征提示（`evaluateSuspicionChecklist`）
结果页（`EasyReportView.tsx`）紧接站点摘要卡之后呈现两大板块：

#### 1. 「你的疑点核验清单」（逐条对应用户在 Step 2 的勾选）
每条包含状态徽章（`未发现异常` / `存在迹象` / `实锤检出` / `提示说明`）与具体证据文本：
- **`cheap_swap`**：聚合所有模型是否存在确认替换、`suspicious` 或无法归因的不符；若底模均一致或待核对，**固定追加诚实说明**：「色彩指纹仅检测底层模型权重是否被替换，无法检测同一模型调低思考预算（`reasoning_effort`）导致的降智。」
- **`mixed_routing`**：聚合 `anomalies` 中的 `mixed_upstream_telemetry`（列出响应 ID 前缀/长度分裂或输入 Token 分层详情）以及 `ABG-Core` 的 `attributionGate.reason === "excess_dispersion"` / `"below_cutoff"`。
- **`prompt_injection`**：聚合 `injected_system_prompt` 遥测（披露前置 Token 中位数与缓存情况）以及双轮交叉研判结果（如 `base_match_with_prompt_offset` / `suspected_anti_probe`）。
- **`cache_replay`**：聚合 `response_caching_suspect`、`low_entropy_replay_suspect`、`t0_non_determinism`。
- **`billing_overhead`**：聚合 `hidden_token_overhead`、`unrequested_reasoning_traces` 与实测响应 Token 统计。
- **`unsure`**：按优先级汇总本批巡检中实际检出的最高风险项。

#### 2. 「接入特征与客观提示」（不论 Step 2 是否勾选均客观显示）
只要本轮检测到以下客观技术特征之一，即以信息型横幅平稳告知（不将其污名化为欺诈）：
- `injected_system_prompt`：客观说明接口存在约 N tokens 的前置固定系统提示词（逆向/订阅号池接入的常见特征），并指出这会导致常规色彩偏置及为什么建议结合隐蔽模式复核。
- `reported_model_mismatch`：指出响应体 `model` 字段与请求名不一致，提示用户结合指纹距离而非仅凭字符串判断。
- `cross_gateway_surface_drift`：指出仅输出格式（如大小写、`#` 前缀或空格）与官方接口有差异，底层色彩核心一致。

### 5.4 逐模型结果卡与动作
每张模型卡包含：
- 模型名 + 结论标签 + `MatchScore`（以及双轮时并列显示「常规分 / 隐蔽分」）；
- 一句话解释原因；
- 动作按钮：
  1. **展开查看简要色带与 Top-5 最近邻**（复用 `ColorDnaStrip` 与 `MatchRanking`，默认折叠以控制首屏复杂度）；
  2. **在专业暗房中深度查看**（若模型含双轮结果，提供「查看常规轮 / 查看隐蔽轮」两个简洁入口，点击即下钻至 `CheckView` 或 `CompareView`）。
- 顶部总栏保留「导出完整体检单 JSON」（自动过滤一切 Key 字段，包含场景、勾选疑点、核验清单及各模型精简摘要与采样快照）和「重新配置检测」。

---

## 6. 改动文件清单与验证计划

### 6.1 预计新增与修改文件（全部位于 `HuePrintWeb`）
- **Worker 层**：
  - `worker/probeHandler.ts`：新增 `POST /api/models` 路由与 `handleModelsRelayRequest`（严格限制 `/models` 路径、仅 `GET`、复用全部 SSRF 与脱敏护栏）。
- **核心文案微调（消除 `U+00B7` 中圆点）**：
  - `src/core/i18n.ts`：清理 `ZH_CN.verdictHeadlines` 中 3 处 `U+00B7`。
  - `src/core/modelBinding.ts`：清理 `formatBindingLabel` 中 `U+00B7`。
  - *同步备忘*：实现验收后需将这两处改动同步回主仓 `/Users/hexiguan/Gemini/HuePrint` 保持 `core` 一致。
- **简易模式纯逻辑层**：
  - `src/web/easy/types.ts`（新）
  - `src/web/easy/planBuilder.ts`（新）
  - `src/web/easy/modelDiscovery.ts`（新）
- **UI 组件与状态适配**：
  - `src/web/App.tsx`：管理 `uiMode`、挂载 `EasyWizardView`、桥接单向下钻注入。
  - `src/web/components/Header.tsx`：添加「简易模式 / 专业模式」切换器，简易模式下隐藏三栏导航。
  - `src/web/components/EasyWizardView.tsx`（新）
  - `src/web/components/EasyStepCards.tsx`（新）
  - `src/web/components/EasyReportView.tsx`（新）
  - `src/web/components/CheckView.tsx`：支持 `injectedAudit` 消费。
  - `src/web/components/CompareView.tsx`：支持 `injectedCompare` 消费。
  - `src/web/components/Dialogs.tsx` & `src/web/i18n/webI18n.ts`：全局消除 `U+00B7`、同步「关于」区使用 TUI 文案、补充简易模式双语字典。
  - `src/web/styles/app.css`：新增向导步骤条、场景卡/疑点卡网格、模型分级清单、核验清单及移动端自适应样式（完整兼容暗房/样张纸主题）。
- **测试文件**：
  - `tests/publicWeb.test.ts`：扩充 `POST /api/models` 安全性（非 `/models` 路径拦截、内网/IMDS SSRF 拦截、跨域跳转脱敏、Anthropic/OpenAI 鉴权透传）及更新无中圆点断言。
  - `tests/easyMode.test.ts`（新）：覆盖 `buildEasyAuditPlan`、`buildEasyComparePlan`、`synthesizeModelOutcome`、`evaluateSuspicionChecklist`、`discoverEndpointModels` URL 归一化与非对话模型过滤等全部纯逻辑。

### 6.2 验收检查清单
1. `rg -n "\x{00B7}" src/` 检查 `HuePrintWeb/src/` 下 UI 文案零中圆点残留（`·` 符号零命中，注：`RgbCubeCanvas.tsx` 注释行除外或一并移除）。
2. `SettingsDialog` 中英文「关于」区逐字核对与主仓 `getAboutInfo` 一致，且保留无状态隐私提示。
3. 运行 `npm run typecheck && npm run build && npm test` 全部通过，无类型错误、构建警告或失败用例。
