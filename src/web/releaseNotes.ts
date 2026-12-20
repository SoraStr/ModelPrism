import type { Locale } from "../core/types.js";

export const APP_VERSION = "2.0.0";
export const SEEN_VERSION_STORAGE_KEY = "modelprism-seen-version";

export type ReleaseChangeKind = "new" | "fix" | "improve";

export interface ReleaseChangeItem {
  kind: ReleaseChangeKind;
  title: Record<Locale, string>;
  detail: Record<Locale, string>;
}

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  headline: Record<Locale, string>;
  items: readonly ReleaseChangeItem[];
}

/**
 * Ordered newest-first. When bumping `APP_VERSION`, prepend a new entry here —
 * returning browsers whose saved `SEEN_VERSION_STORAGE_KEY` differs from `APP_VERSION`
 * will automatically see the What's New dialog once.
 */
export const RELEASE_NOTES: readonly ReleaseNoteEntry[] = [
  {
    version: "2.0.0",
    date: "2026-12-20",
    headline: {
      "zh-CN":
        "棱镜 v2.0 正式版：Daylight v2 界面与文档站全面重构、standard60-v16 默认评分、1:1 与 Top-5 统一度量，以及 226 套指纹库（首次归档 Claude 未知权重模型 I）。",
      "en-US":
        "ModelPrism v2.0: Daylight v2 UI & docs redesign, standard60-v16 default scoring, unified 1:1 and Top-5 calibration, and a 226-baseline library featuring Claude Unknown I.",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "Daylight v2 视觉与交互全面重构（WebUI 与文档站统一）",
          "en-US": "Daylight v2 visual & layout redesign across WebUI and Docs",
        },
        detail: {
          "zh-CN":
            "全新亮/暗双主题视觉体系，首屏三模式合一（单端检测内置批量扫描、双端对比、指纹库）；移除易致误解的快速档入口，标准/深度/伪装/混合实验四档并列呈现；采样落盘升级为双行连续光谱试纸与中缝偏差波纹，文档站与指纹库同步换装全宽光谱色带。",
          "en-US":
            "Refreshed light/dark Daylight visual system unified across WebUI and VitePress docs, with a unified top-level launcher combining single and batch checks alongside Compare and Library. Replaced the legacy Quick tab with four aligned presets (Standard, Deep, Stealth, Mixed beta), introduced a dual-track continuous spectrometer strip with deviation stems, and upgraded library headers with full-width spectrum ribbons.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "默认 60 题评分升级为 standard60-v16",
          "en-US": "Default 60-probe scoring upgraded to standard60-v16",
        },
        detail: {
          "zh-CN":
            "历经 33 轮离线校准实验与独立 Gate 3 泛化验真，正式切换 standard60-v16 为默认 60 题评分策略，在保住真品高分覆盖率的同时更有效压制近亲替换与伪装通道的高分混入。",
          "en-US":
            "Promoted standard60-v16 as the default 60-probe scoring policy after 33 offline score-lab rounds and independent Gate 3 generalization checks, preserving high-score coverage for genuine models while tightening suppression of near-sibling substitutions and spoofed endpoints.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "1:1 核验与 Top-5 榜单统一度量并清晰化结果解读",
          "en-US": "Unified 1:1 & Top-5 scoring scale with clearer result guidance",
        },
        detail: {
          "zh-CN":
            "移除旧版 1:N 复合距离 0.72 缩放并重标定 ABG-Core 归因门限（S6a 未见模型误归因压低至 Quick 8/142、Standard 2/142 零跨系误报），根治已判一致却提示低于门限与重复告警问题；补充真品 88–99 正常采样波动说明，Top-5 改为相对 #1 分差与逐格贴合数展示。",
          "en-US":
            "Removed the legacy 0.72 scaling split between 1:1 and 1:N rankings and recalibrated ABG-Core cutoffs (S6a unseen false passes down to 8/142 Quick and 2/142 Standard with zero cross-family leaks), eliminating contradictory below-gate banners on verified matches. Added a plain-language note explaining why genuine models typically score 88–99, and switched Top-5 rows to relative gaps and aligned cell counts.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "指纹库扩充至 226 套基线，首次归档「Claude 未知权重模型 I」",
          "en-US": "226-baseline library & first archived undisclosed weight: Claude Unknown I",
        },
        detail: {
          "zh-CN":
            "新增 OpenRouter Gemini Helium 双档、Antigravity Gemini Helium (low) 与 ChatGPT Dot GPT-6.2/6.3 Astra 基准，合并 GPT Base/Pro 池并回填 4 款旗舰标准档；首次归档在多条 Claude OAuth 号池中跨 Fable 5.1/5.2、Opus 5.5、Sonnet 5.5、Haiku 5.5 观测到的统一静默路由指纹「Claude 未知权重模型 I」（anthropic/claude-unknown-1，来源标注未知来源），检出时报告页自动展示「关于该权重的说明」悬停胶囊。",
          "en-US":
            "Expanded the library to 226 baselines across 48 vendors (215 Stealth, 134 CoT-low), adding OpenRouter Gemini Helium, Antigravity Gemini Helium (low), ChatGPT Dot GPT-6.2/6.3 Astra, pooled GPT Base/Pro tiers, and flagship Standard backfills. Enrolled Claude Unknown I (anthropic/claude-unknown-1, labeled Unknown source) for the tightly converged silent-routing weight observed across Claude OAuth pools for Fable 5.1/5.2, Opus 5.5, Sonnet 5.5, and Haiku 5.5, with an inline hover info pill whenever detected.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "独立 Agent Skill（ModelPrismSkill）全量同步",
          "en-US": "Standalone Agent Skill (ModelPrismSkill) fully synced",
        },
        detail: {
          "zh-CN":
            "Skill 同步合入 standard60-v16、统一 1:1/Top-5 校准、226 套压缩指纹库以及归档权重的 Markdown 说明输出，并重写中英文文档，保持零运行时依赖开箱即用。",
          "en-US":
            "Synced standard60-v16, unified 1:1/Top-5 calibration, the 226-baseline gzipped library, and Markdown weight notes into the standalone zero-dependency ModelPrismSkill CLI alongside rewritten bilingual docs.",
        },
      },
    ],
  },
  {
    version: "1.8.1",
    date: "2026-12-14",
    headline: {
      "zh-CN": "盲复核可按需开启，报告可追溯每轮用量，跨供应商对比明确标注初筛结果。",
      "en-US": "Opt in to blind checks, review usage by round, and see which cross-provider results need further testing.",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "专业模式新增可选盲复核",
          "en-US": "Optional blind checks in Expert Mode",
        },
        detail: {
          "zh-CN":
            "使用中转请求时，可手动追加最多 15 题，检查换一种提问方式后回答是否一致。自动盲复核默认关闭。关闭“拿不准时自动加测”也会一并关闭自动盲复核。",
          "en-US":
            "With Edge Relay, run up to 15 extra probes to check whether responses stay consistent when prompts change. Automatic blind checks are off by default. Turning off automatic rechecks also disables automatic blind checks.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "盲复核使用最终判定的样本",
          "en-US": "Blind checks use the final sample batch",
        },
        detail: {
          "zh-CN":
            "快速初筛后，若完成了独立复核，盲复核会使用新采集的 60 条样本。独立复核失败或取消时，自动盲复核也会停止。报告按实际响应数和有效回答数显示进度与结果。",
          "en-US":
            "After a Quick screen and an independent recheck, the blind check uses the 60 fresh samples. If the recheck fails or is cancelled, the automatic blind check stops too. Reports show how many responses arrived and how many were valid.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "可逐轮核对请求数和 Token 用量",
          "en-US": "Request counts and token estimates by round",
        },
        detail: {
          "zh-CN":
            "专业模式单端报告显示累计请求数，包含客户端重试。导出的 JSON 列出各轮用量、合计和盲复核使用的主测样本编号。Token 估算只覆盖已返回的样本。",
          "en-US":
            "Single-endpoint reports in Expert Mode count client retries in the request total. JSON exports include usage by round, totals, and the main sample IDs used for the blind check. Token estimates cover returned samples only.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "跨供应商对比区分初筛与深度复核",
          "en-US": "Clearer guidance for cross-provider comparisons",
        },
        detail: {
          "zh-CN":
            "快速、标准、混合实验和伪装档的跨供应商结果均标为初筛。无论两端表现接近还是差异明显，建议用深度档复核（中英 20 组，每侧每组 6 题）。有效样本不足时仍会提示待复核。",
          "en-US":
            "Cross-provider results from Quick, Standard, Mixed beta and Stealth are preliminary. Recheck both close matches and large differences with Deep (20 English and Chinese groups, 6 probes per group on each side). Limited coverage still triggers a warning.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "新增 72 题混合实验档",
          "en-US": "New 72-probe Mixed beta preset",
        },
        detail: {
          "zh-CN":
            "一次检测包含 32 道隐式题和 40 道显式题。这套组合尚未独立校准。专业模式单端检测默认选择标准档（60 题），库外盲测也建议使用标准档。",
          "en-US":
            "Mixed beta combines 32 implicit and 40 explicit probes in one run. This combination awaits separate calibration. Standard (60 probes) is the default for single-endpoint checks in Expert Mode and the recommended choice for unlisted models.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "参考库更新至 226 套基准",
          "en-US": "Reference library updated to 226 baselines",
        },
        detail: {
          "zh-CN":
            "模型库首页新增“新上线模型”入口。DeepSeek V4.1 Flash 现可分别选择原版、1017 和 1214 快照，请按接口实际版本选择对照。Web 与 Skill 已同步更新。",
          "en-US":
            "Find recent releases under New Models in the Library. For DeepSeek V4.1 Flash, choose the original, 1017 or 1214 snapshot to match your endpoint. The web app and Skill share the updated library.",
        },
      },
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-08",
    headline: {
      "zh-CN": "异构库 1:N 排序升级（D4a 无偏 U 根均值）与榜单逐格贴合数、模型库同模型合并与变体切换、新增 GPT-6.3 Astra 与 ChatGPT Dot 基准（225 套基准）及 DeepSeek V4 日期后缀豁免",
      "en-US": "D4a concave U-stat 1:N ranking with per-cell concordance, merged Library model rows with variant switcher, GPT-6.3 Astra & ChatGPT Dot baselines (225 baselines), and DeepSeek V4 dated-suffix exemption",
    },
    items: [
      {
        kind: "improve",
        title: {
          "zh-CN": "异构深度库 1:N 排序升级（D4a）与榜单逐格贴合数展示",
          "en-US": "D4a concave U-stat 1:N ranking and per-cell concordance display",
        },
        detail: {
          "zh-CN":
            "全库 1:N 归因排序由有偏 V 能量均值升级为融合正则化 V 能量、无偏 u_reg_clipped 的 p=0.5 根均值与多尺度 hybrid 的复合指标（单次采样无 u 时自动回退），有效消除 225 模型库因参考深度不一（n=3 至 n=10）带来的小样本偏差，并抑制单格离群拉低真身或让全盘平庸对手借算术均值伪接近的现象。在 S6a 71 模型 142 窗口生产回测中，Quick 未见误报由 18/142（12.7%）降至 14/142（9.86%），Standard 保持 3/142（2.11%）零跨系误报红线，留出认身率从 64.8% 提升至 71.8%，Stealth ROC-AUC 提升 +0.10。WebUI 候选榜每行与 Skill Markdown 报告同步新增逐格贴合数（如 12/16 格贴合），一眼即可分辨多数格精准命中与全盘平庸凑分。",
          "en-US":
            "Upgraded 1:N gallery attribution ranking from biased V-energy arithmetic mean to D4a — blending regularized V-energy, the concave p=0.5 power mean of unbiased u_reg_clipped, and multi-scale hybrid divergence (with automatic fallback when single-rep queries lack U-statistics). This removes heterogeneous reference-depth V-bias (n=3 vs n=7 to 10) and prevents single-cell thin-baseline outliers from compressing genuine leads against mediocre-everywhere rivals. On S6a 71-model 142-window production replays, Quick unseen false passes drop from 18/142 (12.7%) to 14/142 (9.86%), Standard holds at 3/142 (2.11%) with zero cross-family false passes, held-out Top-1 identification rises from 64.8% to 71.8%, and Stealth ROC-AUC jumps by +0.10. WebUI ranking rows and Skill Markdown reports now also surface per-cell concordance (e.g. 12/16 cells) alongside each match score.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "官方参考库更新至 225 模型：新增 GPT-6.3 Astra 双档基准与 ChatGPT Dot 封装基准，移除流动别名 gpt-chat-latest",
          "en-US": "225-model reference library: added GPT-6.3 Astra dual-profile & ChatGPT Dot baselines, removed rolling alias gpt-chat-latest",
        },
        detail: {
          "zh-CN":
            "合入 OpenAI 最新 openai/gpt-6.3-astra 完整 540 样本双档基准（Standard 40 格 + Stealth 16 格，覆盖 minimal/low 双档）以及 ChatGPT Dot（ChatGPT Plus / cot_adaptive）环境下的 openai/gpt-6.2-sol 完整 280 样本子代理封装基准，同时移除流动指针别名 openai/gpt-chat-latest，官方指纹库更新至 225 个静态模型基准并同步更新 Skill 压缩参考库。",
          "en-US":
            "Enrolled the full 540-sample dual-profile baseline (40 Standard + 16 Stealth cells across minimal/low reasoning) for OpenAI openai/gpt-6.3-astra and the 280-sample subagent wrapper baseline for openai/gpt-6.2-sol under ChatGPT Dot (ChatGPT Plus / cot_adaptive), while removing the rolling alias openai/gpt-chat-latest — updating the official library to 225 pinned models and syncing the gzipped Skill bundle.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "DeepSeek V4 / V4.1 日期后缀模型名一致豁免",
          "en-US": "DeepSeek V4 / V4.1 rolling-vs-dated model name exemption",
        },
        detail: {
          "zh-CN":
            "标称请求 DeepSeek V4 或 V4.1 系列（含日期快照名如 deepseek/deepseek-v4.1-flash-1017）且接口回传同系滚动别名（如 deepseek-v4.1-flash）时，不再误报“接口返回的模型名不一致”或扣除 -10 渠道纯度分；非 DeepSeek 标称模型回传 DeepSeek 名称仍照常告警扣分。",
          "en-US":
            "Claimed DeepSeek V4 / V4.1 endpoints (including dated snapshots such as deepseek/deepseek-v4.1-flash-1017) returning rolling family aliases (e.g. deepseek-v4.1-flash) no longer trigger the reported_model_mismatch warning or -10 channel purity penalty, while non-DeepSeek claims returning DeepSeek identifiers remain flagged.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "WebUI 模型库同模型合并显示、弹窗来源切换与全站标签精简",
          "en-US": "Merged Library model rows with inspector variant switcher and streamlined badges",
        },
        detail: {
          "zh-CN":
            "模型库列表现按底层模型 ID 自动合并裸 API 基准与同一模型的多个 Agent 封装基准（保留独立日期检查点），单 Agent 显示短名、多 Agent 自动收口为 +N 封装；搜索特定 Agent 或档位命中合并行时，点开详情弹窗自动跳转至命中的变体，并支持在弹窗顶部通过「基准来源」分段条无缝切换裸 API 与各封装基准，实时联动对比特征色、3D 点云与逐题色带。同步精简候选榜、简易报告与双端对比中的 Agent 封装胶囊，全站及参考库名称统一移除中点符号；Skill 子代理派发计划与题号移除无实际意义的温度字段并补充防拒答约束，同时向后兼容旧版 5 段题号归档。",
          "en-US":
            "The Reference Library now collapses bare-API and Agent-enrolled wrapper baselines sharing the same base model ID into a single row (keeping distinct dated checkpoints separate), showing a short agent badge for one wrapper or a compact +N Agents count for multiple wrappers. Searching by Agent name or effort jumps straight to the matched variant on click, and the Reference Details dialog provides a Baseline segmented switcher to compare bare-API vs. Agent swatches, 3D RGB point clouds, and per-prompt color strips live without flicker. Also streamlined Agent badges across Ranking, Easy Report, and Compare views, removed all middle-dot separators, and removed meaningless temperature/T1.0 fields from Skill subagent dispatch plans while preserving backwards compatibility with legacy 5-part archived trial keys.",
        },
      },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-07",
    headline: {
      "zh-CN": "子代理封装基准录入机制上线与全栈工程加固：新增 Antigravity 与 Codex Desktop 首批三套 Agent 基准（224 模型库）、IPv6 白名单防 SSRF、线性 Socket HTTP 及 Skill 凭据隔离",
      "en-US": "Subagent baseline enrollment & full-stack hardening: first three Antigravity & Codex Desktop Agent baselines (224-model library), IPv6 allowlist SSRF defense, linear Socket HTTP, and Skill credential isolation",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "子代理封装基准录入机制、跨封装自检保护与 224 模型参考库",
          "en-US": "Subagent baseline enrollment, cross-wrapper self-audit guard, and 224-model library",
        },
        detail: {
          "zh-CN":
            "ModelPrism Skill CLI 新增 baseline subagent-plan / subagent-enroll / merge-library 全流程，支持以严格 1:1 盲测隔离方式为特定 Agent 封装环境录入 40 格标准 + 16 格隐式基准，并在样本与簇级别强制标注（模型名、Agent 名、订阅类型）三元组及可选版本号与思考档位。所有检测模式均可匹配子代理封装簇，前端列表与弹窗统一以干净模型名加结构化 Agent 标签呈现，命中为最近邻时在 WebUI、CLI 与 Markdown 报告中展示中性封装来源提示与最近纯裸 API 参考；默认裸 API 模型绑定永不被 @agent: 簇劫持，ABG-Core 的 gap12 自动跳过同底层模型孪生簇，且 subagent_self_audit 在无同封装基准时通过多尺度一致性保护避免跨封装误判换芯。官方参考库首批合入 Antigravity Desktop v2.38.0 下的 Gemini 4 Hydrogen（high / Google AI Pro）、Gemini 4 Neon（extra_high / Google AI Ultra 5x）以及 Codex Desktop v26.1123.101703 下的 GPT-6.1 Terra（xhigh / ChatGPT Plus）三套完整 280 样本基准（221 → 224 模型）并同步至 Skill 压缩库。",
          "en-US":
            "Added baseline subagent-plan, subagent-enroll, and merge-library workflows in the ModelPrism Skill CLI to enroll isolated 1:1 blind 40-cell Standard + 16-cell Stealth baselines for Agent-wrapped environments, enforcing mandatory (model, agent, subscription) provenance plus optional agentVersion and reasoningEffort metadata on every sample and cluster. All audit modes can match Agent-enrolled clusters while presenting clean base model names with structured Agent tags in the UI, keeping default bare-API model binding unhijacked, deduplicating same-base-model twins in ABG-Core gap12, emitting a neutral nearestAgentBaselineNotice (with closest bare-API reference) across WebUI, CLI, and Markdown reports, and protecting un-enrolled subagent_self_audit runs from cross-wrapper false mismatches. Shipped the first three full 280-sample Agent baselines — Antigravity Desktop v2.38.0 Gemini 4 Hydrogen (high / Google AI Pro) and Gemini 4 Neon (extra_high / Google AI Ultra 5x), plus Codex Desktop v26.1123.101703 GPT-6.1 Terra (xhigh / ChatGPT Plus) — expanding the official library from 221 to 224 models and syncing the Skill gzipped bundle.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "归因门限、稀疏参考阈值与核心采集可靠性校准",
          "en-US": "Attribution gate, sparse-reference cutoffs, and collector reliability calibration",
        },
        detail: {
          "zh-CN":
            "ABG-Core 的次名间距（gap12）现跳过同代 GPT base 与 -pro 孪生变体，并校准低重复隐式场景的无偏 U 统计量小样本救援策略；归因门限的 tauU 改为按查询与参考双侧联合深度选取。为中位重复数 2 至 4 次的参考基线（45/221 模型）保留 B3v3 阈值，恢复 40% 最小重合题组门槛以防止 7 至 8 格稀疏基线抢占 40 格深度审计。修复单有效加多报错样本误报响应缓存、双端对比未按共同格点计算重复深度、稀有色索引漏计隐式思考基线及自定义基线覆盖内置别名丢失的问题；采集器新增数组分块内容提取、Edge Relay 默认 +5s 超时余量、非 JSON 502/524 安全容错与签名异常脱敏。",
          "en-US":
            "ABG-Core runner-up separation (gap12) now skips GPT base/-pro twin pairs alongside calibrated sparse Stealth U-stat rescue, and attribution tauU selection aligns with joint query/reference depth. Protected 2 to 4 rep baselines (45/221 models) from over-tight B10_stage1 cutoffs and restored the 40% minimum shared-cell overlap guard against 7 to 8 cell sparse references in Deep audits. Fixed false response-caching alerts on partial-error cells, shared-cell depth calculation in Compare, cotImplicitCells indexing, and alias/family retention on custom baseline overrides; added array content-part parsing, +5s Relay timeout headroom, non-JSON 502/524 resilience, and scrubbed signature error details.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "边缘中转 128 位 IPv6 白名单防 SSRF 与线性时间 Socket HTTP 解析",
          "en-US": "128-bit IPv6 global-unicast SSRF allowlist and linear-time Socket HTTP",
        },
        detail: {
          "zh-CN":
            "Edge Relay 与客户端 URL 安全校验升级为完整 128 位 IPv6 解析与 2000::/3 公网单播白名单（排除 Teredo、6to4、基准、文档等保留段），彻底拦截 ::127.0.0.1、::169.254.169.254、::ffff:0:127.0.0.1、100::/64 与 fec0::/10 等绕过向量；修复自定义 ALLOWED_ORIGINS 跨源场景的 OPTIONS 预检与 CORS/CORP 响应头协同。修复 socketHttp 解压炸弹超限触发未处理 Promise 拒绝的隐患，以线性时间增量 chunked 解码器替换 O(N^2) 重扫，拦截冲突的重复 Content-Length 并补齐静态资源缓存头。",
          "en-US":
            "Upgraded Edge Relay and client URL guards to full 128-bit IPv6 parsing with a strict 2000::/3 Global Unicast allowlist (excluding Teredo, 6to4, benchmarking, and documentation ranges), blocking bypasses such as ::127.0.0.1, ::169.254.169.254, ::ffff:0:127.0.0.1, 100::/64, and fec0::/10; fixed ALLOWED_ORIGINS CORS preflight (OPTIONS) and Cross-Origin-Resource-Policy headers. Eliminated unhandledRejection on gzip-bomb aborts in socketHttp, replaced O(N^2) chunked rescanning with a linear incremental decoder supporting trailers, rejected conflicting Content-Length headers, and restored static asset Cache-Control headers.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "Web 前端状态竞态治理、跨供应商距离读数对齐与存储加固",
          "en-US": "WebUI race-condition guards, cross-provider distance readout alignment, and storage hardening",
        },
        detail: {
          "zh-CN":
            "距离读数表现按实际主指标展示与判定阈值，跨供应商双端对比准确以 hybrid 与 driftMax 标红标绿而不再错用 u_reg_clipped。为专业检测、双端对比、简易向导、模型发现、自定义录入及 1-bit 签名校验补齐请求序号与中止守卫，修复新运行残留旧签名卡片、中止后 Stage-2 丢失样本、离线演示切语言串用表单模型、深度面板导出 JSON 遗漏签名结果及界面暴露 URL 凭据等问题。修复简易模式顶部色带不刷新、混合样本不足时误报全部一致、Compare 第二轮失败错误被吞、Stage-2 批量账本进度错位与联合 36 格点云缺失；browserStore 现保留 CoT 与隐式 CoT 基线并明确上报存储配额超限错误，3D RGB 立方体离屏自动暂停渲染。",
          "en-US":
            "DistanceReadoutTable now evaluates and highlights the active primary metric, showing hybrid against tauMid and driftMax for cross-provider Compare instead of hardcoding u_reg_clipped. Added sequence and abort guards across Check, Compare, Easy Mode, model discovery, baseline enrollment, and 1-bit signature checks, fixing stale signature carry-over, aborted Stage-2 sample loss, offline demo locale-switch drift, Deep panel JSON export parity, and URL credential masking. Fixed Easy Mode Press Color Bar freeze, contradictory All Verified headers when models have insufficient samples, hidden Round-2 compare errors, Stage-2 ledger math, and joint 36-cell point clouds; browserStore now preserves CoT/Stealth-CoT cells, surfaces QuotaExceededError explicitly, and RgbCubeCanvas pauses offscreen RAF loops.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "ModelPrism Skill CLI 跨端凭据隔离、深度取证修复与采集脚本加固",
          "en-US": "ModelPrism Skill CLI credential isolation, forensics fixes, and data script hardening",
        },
        detail: {
          "zh-CN":
            "修复 compare 与 sig-check 在跨源双端场景下向端点 B 隐式透传 MODELPRISM_API_KEY 或共享自定义头的安全漏洞，并对顶层异常与非法 --header 报错全面脱敏。修复同厂商候选过滤误按 ID 前缀匹配导致 69 个模型（如阿里 qwen 与 Mistral）失效的问题，修正隐式 CSS 大写色号误计、同模型别名查重自碰撞、离线 forensics 丢失归档 1-bit 签名、audit 追加隐式样本后归档报告不一致及损坏 baselines.json 被静默覆盖等缺陷。同步加固基线回填、合并（默认追加与原子落盘）、并发采集防二次降级与跨平台 S6a 检查脚本，重建零依赖 modelprism.mjs 并对齐双语文档。",
          "en-US":
            "Prevented cross-origin compare and sig-check commands from leaking MODELPRISM_API_KEY or shared custom headers to Endpoint B, and scrubbed secrets from top-level CLI errors and malformed header syntax errors. Fixed topSameVendor filtering to match by model.vendor (restoring 69/221 models such as Alibaba/qwen and Mistral), Stealth uppercase hex counting, alias self-collision in pairwise matrices, offline forensics archived signature recovery, audit --include-stealth report consistency, and refusal to overwrite corrupted baselines.json. Hardened baseline backfill, merge (default append and atomic writes), concurrent collector fallback guards, and cross-platform S6a checks, rebuilt standalone modelprism.mjs, and aligned bilingual docs.",
        },
      },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-07",
    headline: {
      "zh-CN": "全链路校准与误伤修复：双档思考并发评估、稀疏参考阈值对齐、对照组合规验签与边缘中转安全加固",
      "en-US": "End-to-end calibration & false-positive fixes: dual-profile CoT scoring, sparse-reference cutoffs, control-turn 1-bit signature checks, and Edge Relay hardening",
    },
    items: [
      {
        kind: "fix",
        title: {
          "zh-CN": "修复关键绑定、CLI 密钥优先级与请求超时静默中止缺陷",
          "en-US": "Fixed model binding, Skill CLI key precedence, and timeout abort handling",
        },
        detail: {
          "zh-CN":
            "修正 deepseek-chat 被 deepseek/deepseek-v3 别名抢绑的问题并恢复绑定至 deepseek/deepseek-v3.2，同时补齐 claude-haiku-4-5、claude-opus-4-5 与 claude-sonnet-4-5 等连字符版本别名解析。修复 Skill CLI 中环境默认密钥覆盖显式命令行参数的问题，严格执行显式参数优先于默认环境变量。修复单次请求超时被误判为用户主动中止导致并发协程静默退出的问题，超时现正确计入失败并按策略重试。",
          "en-US":
            "Fixed deepseek-chat being hijacked by deepseek/deepseek-v3 aliases so it binds cleanly to deepseek/deepseek-v3.2, and added hyphenated version normalization for claude-haiku-4-5, claude-opus-4-5, and claude-sonnet-4-5. Fixed Skill CLI API key resolution so explicit key flags always take precedence over ambient MODELPRISM_API_KEY env vars. Distinguished per-request timeouts from user cancellations so timed-out probes retry and count in failedCalls instead of silently exiting workers.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "校准综合评分封顶、双档思考回退、稀疏参考阈值与双端对比",
          "en-US": "Calibrated match score caps, dual-profile CoT scoring, sparse-reference cutoffs, and A/B compare",
        },
        detail: {
          "zh-CN":
            "取消 1:1 核验已判定一致（match）时由超散度、混合上游遥测或缓存线索触发的 55 分硬封顶，保留其为客观观测项（内置验证一致演示恢复至约 88 分）。检测到推理痕时同时评估标准基线与达标重复深度的思考基线并取较近档位，避免单样本隐式思考基线退化并修复部分推理场景（含内置模型偷换演示）的归因。1:1 阈值表改为按查询与参考双侧联合重复深度选取，消除每格 2 至 3 条参考模型的误报。同网关对比以多尺度 hybrid 协同门禁替代易误报的精确色号 0.35 门槛，消除阈值边界分数跳变，并为跨供应商深度模式提供 20x6 采样方案；同时恢复简易模式提示词注入计划的自动二阶段复核并收紧定向反探测判定。",
          "en-US":
            "Stopped excess dispersion, mixed upstream telemetry, and cache clues from hard-capping verified 1:1 matches at 55 while keeping them visible as observations (restoring the built-in Verified Match demo to ~88/100). Reasoning runs now evaluate both standard and repeat-qualified cot_low profiles and select the closer fit, preventing 1-rep Stealth CoT regressions and restoring top-1 attribution on partial-reasoning runs. 1:1 threshold selection now uses effective joint depth min(queryMedReps, refMedReps) to protect sparse 2 to 3 rep baselines. Same-gateway A/B compare replaces the noisy 0.35 exact-hex gate with a calibrated multi-scale hybrid cap, eliminates the boundary score jump at d=tau, and enables the 20x6 Deep schedule for cross-provider runs; Easy Mode prompt-injection plans retain auto Stage-2 and require Stealth mismatch before flagging anti-probe routing.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "严格化采集重试、取证降误报、参考库去混与三步对照组验签",
          "en-US": "Per-call truncation retry, forensics calibration, de-mixed baselines, and 3-call control-turn signature checks",
        },
        detail: {
          "zh-CN":
            "单次截断重试改为仅放大当前调用上限而不改写整轮会话状态，RGB 三元组保持与参考库一致的严格解析；支持最多 40% 单样本格点时仍保留无偏 U 统计量均值。将 Token 算术异常移出扣分池并兼容独立计费供应商，收紧系统提示词、输入 Token 波动与自适应思考模型隐藏开销的误报门槛；新增正文控制标签与恒定锁死输出 Token 检测并扩展至双端全量对比扫描。清洗 3 款双峰参考模型（deepseek-v4.1-flash、deepseek-v4.1-flash-1017、qwen4-35b-a3b）至单源基线，参考库版本升至 1.6.0 并写入核验报告。单端 1-bit 思考签名校验新增未篡改原样签名对照组（须先返回 200 再验证翻转 1 bit 返回 400），并同步加固边缘中转的 NAT64 拦截、严格同源重定向脱敏、303 拒转、IPv6 /64 限流与本地开发 Host 校验。",
          "en-US":
            "Truncation retries now raise max_tokens per call without mutating session-wide overrides, and RGB triplet parsing stays strict to match the reference library while aggregate scoring retains unbiased u_reg_clipped whenever at least 60% of shared cells have repeated samples (tolerating up to 40% single-rep cells). Removed impossible_token_arithmetic from the composite penalty pool with guards for separate-reasoning providers, calibrated prompt-injection, input-token variance, and adaptive-thinking overhead thresholds, and added leaked control-tag and constant pegged output_tokens checks across both endpoints in Compare. Restored clean single-source baselines for 3 bimodal models (deepseek-v4.1-flash, deepseek-v4.1-flash-1017, qwen4-35b-a3b), bumped the reference library to 1.6.0 with libraryVersion recorded on every report, added a mandatory unmodified control turn (HTTP 200) to single-endpoint 1-bit signature checks, and hardened Edge Relay SSRF (NAT64), exact-origin redirect stripping, HTTP 303 rejection, IPv6 /64 rate limiting, and Vite dev Host validation.",
        },
      },
    ],
  },
  {
    version: "1.5.2",
    date: "2026-12-06",
    headline: {
      "zh-CN": "全新综合匹配度与加减分明细、指纹库扩至 221 模型 48 厂商，以及 Skill 子代理无渠道评分升级",
      "en-US": "New Composite Match Score with breakdown, 221-model 48-vendor library, and channel-free Skill self-audit scoring",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "全新综合匹配度与透明加减分明细（同步覆盖简易模式、专业模式与 Skill 子代理自检）",
          "en-US": "Composite Match Score with transparent breakdown across Easy Mode, Expert Mode, and Skill self-audit",
        },
        detail: {
          "zh-CN":
            "主评分升级为面向普通用户更直觉的综合匹配度，并保留原始色彩分与透明拆解标签：基底融合无偏能量距离与混合距离并按标度无关曲线映射（阈值锚定 75 分、可疑上限 59 分），叠加置换检验与 1-bit 思考签名正向佐证；对截胡 pong、定向反探测、混合路由、高超散度与盲测未过归因门限实施硬红线封顶；对非原生签名、系统提示词注入与非标准 ID 等非纯官转特征设立最多扣 15 分的渠道扣分池，避免误杀真底座逆向渠道。Skill 子代理自检同步升级为无渠道版综合匹配度，自动排除无法读取的签名与 Token 等渠道遥测项。",
          "en-US":
            "Upgraded the primary score to an intuitive Composite Match Score with inline breakdown chips while preserving raw color scores: fuses unbiased energy and hybrid distance on a scale-invariant curve (threshold at 75, suspicious boundary at 59) with permutation and live 1-bit signature corroboration; enforces hard integrity caps for pong interception, anti-probe routing divergence, mixed upstream telemetry, excess dispersion, and unattributed blind runs; and caps non-native channel deductions (forged signatures, prompt injection, non-canonical IDs) at -15 total so genuine reverse-engineered bases are distinguished from model swaps. Skill subagent self-audit automatically runs channel-free composite scoring without unavailable API telemetry.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "内置参考库扩至 221 模型、48 家厂商：新增 16 款开源及国产新模型",
          "en-US": "Reference library grown to 221 models across 48 vendors: 16 newly enrolled models",
        },
        detail: {
          "zh-CN":
            "内置参考库现覆盖 48 家厂商共 221 个模型（其中 210 个含隐式 CSS 基线、135 个含双档思考基线）。本次新增 16 款模型：DeepSeek R1、DeepSeek V3、DeepSeek V3.1 Terminus、Qwen3 32B/14B/8B、Qwen3 Coder 30B A3B、Qwen2.5 72B/32B/14B/7B Instruct、GLM-4.5 Air，以及国产新锐 LongCat-2.0（美团）、Xing4.1-Preview（中国电信/星辰）、Seed-OSS-36B Instruct（字节跳动）与 Ling-flash-2.0（InclusionAI），并已同步至 ModelPrism Skill 离线库及双语文档。",
          "en-US":
            "The built-in reference library now spans 221 models across 48 vendors (210 with Stealth implicit CSS baselines and 135 with dual-profile CoT baselines). Newly enrolled 16 models: DeepSeek R1, DeepSeek V3, DeepSeek V3.1 Terminus, Qwen3 32B/14B/8B, Qwen3 Coder 30B A3B, Qwen2.5 72B/32B/14B/7B Instruct, GLM-4.5 Air, plus Meituan LongCat-2.0, China Telecom TeleAI Xing4.1-Preview, ByteDance Seed-OSS-36B Instruct, and InclusionAI Ling-flash-2.0, synced across the offline ModelPrism Skill library and bilingual docs.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "七款主力模型首次补齐或翻倍扩容思考与标准基线",
          "en-US": "CoT backfill and baseline expansion across 7 existing models",
        },
        detail: {
          "zh-CN":
            "为 GLM-5.3 与 GLM-5.3 Flash 首次补齐标准与隐式 CoT 基线；将 Qwen3.6 27B、Qwen3.6 35B A3B 与混元 HY4-Preview 的低样本思考基线扩充至完整覆盖；将 Kimi K2.7 Code 的 CoT 基线翻倍至 456 条样本，并将 DeepSeek V4 Flash 0731 的标准与隐式基线翻倍至 456 条样本。S6a 未见模型回归检查保持标准档误归因 3/142 不变。",
          "en-US":
            "Added brand-new standard and stealth CoT baselines for GLM-5.3 and GLM-5.3 Flash; expanded sparse CoT baselines for Qwen3.6 27B, Qwen3.6 35B A3B, and Hunyuan HY4-Preview to full coverage; doubled CoT samples for Kimi K2.7 Code (to 456 calls) and doubled standard plus stealth samples for DeepSeek V4 Flash 0731 (to 456 calls). Study S6a unseen-model regression stays steady at 3/142 in Standard mode.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "参考库新增美团与中国电信/星辰厂商标签并支持中文厂商名检索",
          "en-US": "Meituan and China Telecom/TeleAI vendor labels with localized vendor search",
        },
        detail: {
          "zh-CN":
            "参考库浏览页新增美团（Meituan 美团）与中国电信/星辰（China Telecom / TeleAI）专属厂商分组与显示名，并扩展检索逻辑以匹配本地化厂商展示名称，现在可直接输入中国电信、星辰或美团快速筛选对应模型与别名。",
          "en-US":
            "Added dedicated vendor labels for Meituan and China Telecom / TeleAI in the Reference Library view and extended library search to match localized vendor display labels, allowing instant filtering by vendor name in either Chinese or English.",
        },
      },
    ],
  },
  {
    version: "1.5.1",
    date: "2026-12-06",
    headline: {
      "zh-CN": "指纹库扩充至 205 个模型，六款国产主力模型大幅补采，主站直达 docs.modelprism.ink",
      "en-US": "Library expanded to 205 models, deeper baselines for 6 flagship models, and direct links to docs.modelprism.ink",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "内置参考库扩至 205 模型：新增 Kimi K2.6 与 Qwen3.6-Plus",
          "en-US": "Reference library grown to 205 models: Kimi K2.6 and Qwen3.6-Plus",
        },
        detail: {
          "zh-CN":
            "内置参考库现覆盖 46 家厂商共 205 个模型（其中 194 个含隐式 CSS 基线、125 个含双档思考基线），新增 moonshotai/kimi-k2.6 与 qwen/qwen3.6-plus（含完整标准、隐式与思考双档样本），并已同步至 ModelPrism Skill 离线库及双语文档。",
          "en-US":
            "The built-in library now covers 205 models across 46 vendors (194 with Stealth implicit CSS baselines and 125 with dual-profile CoT baselines), adding moonshotai/kimi-k2.6 and qwen/qwen3.6-plus (with full standard, stealth, and CoT coverage), synced across the offline ModelPrism Skill library and docs.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "六款国产主力模型大幅补采，GLM-5.4 首次补齐思考基线",
          "en-US": "Expanded sampling for 6 flagship models and new CoT baseline for GLM-5.4",
        },
        detail: {
          "zh-CN":
            "为 DeepSeek V4.1 Flash、DeepSeek V4.1 Flash 1017、Kimi K3.1 Pro、Qwen4 35B A3B、Qwen4 Max 与 GLM-5.4 扩充了标准、隐式与思考档样本（单模型新增 400 至 552 条有效样本），其中 z-ai/glm-5.4 首次补齐标准与隐式 CoT 基线。",
          "en-US":
            "Expanded standard, stealth, and CoT samples by 400 to 552 valid calls per model across DeepSeek V4.1 Flash, DeepSeek V4.1 Flash 1017, Kimi K3.1 Pro, Qwen4 35B A3B, Qwen4 Max, and GLM-5.4, including brand-new standard and stealth CoT baselines for z-ai/glm-5.4.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "主站顶部栏与关于弹窗直达 docs.modelprism.ink 文档站",
          "en-US": "Direct links to docs.modelprism.ink in Header and About",
        },
        detail: {
          "zh-CN":
            "桌面端顶部导航新增文档站快捷按钮，设置弹窗的关于页同步加入文档站链接，自动按界面语言跳转至中文站或英文站；同时配套独立的 Cloudflare Workers 静态文档部署配置。",
          "en-US":
            "Added a locale-aware documentation icon button to the desktop header and a docs link in Settings About pointing to docs.modelprism.ink, paired with a standalone Cloudflare Workers static deployment config for the VitePress site.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "新增通用 OpenAI 兼容采集器并升级增量合并工具",
          "en-US": "Generic OpenAI-compatible baseline collector and append-merge script",
        },
        detail: {
          "zh-CN":
            "新增支持百炼、硅基流动、火山方舟与本地 vLLM 等 OpenAI 兼容接口的断点续采脚本，合并工具升级支持追加或替换模式、自定义来源标记、单格样本上限以及一键同步 Skill 压缩参考库。",
          "en-US":
            "Added a resumable OpenAI-Chat-compatible baseline collector for providers like Bailian, SiliconFlow, Volcano Ark, or vLLM, and upgraded the merge script with append/replace modes, custom source tags, per-cell caps, and one-flag Skill gz syncing.",
        },
      },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-06",
    headline: {
      "zh-CN": "Claude CoT 基线翻倍扩容、稀有特征色辅助提示、盲测标准档默认化，以及全新双语文档站",
      "en-US": "Doubled Claude CoT baselines, rare signature color hints, Standard-budget blind tests, and bilingual docs",
    },
    items: [
      {
        kind: "improve",
        title: {
          "zh-CN": "Claude 主流模型 CoT 指纹基线翻倍补采与高思考重采",
          "en-US": "Doubled mainstream Claude CoT baselines and max-effort recollection",
        },
        detail: {
          "zh-CN":
            "为 Claude Opus 5.5、Opus 5、Opus 4.6、Sonnet 5.5、Sonnet 5、Sonnet 4.6、Haiku 5.5、Haiku 4.5 与 Fable 5.2 完成 CoT 基线翻倍补采（主流档扩至 456 条），并为 Fable 5、Fable 5.1 与 Opus 4.8 按高思考档全量重采真 CoT 基线，同步更新至 ModelPrism Skill 离线库。",
          "en-US":
            "Doubled CoT reference samples across Claude Opus 5.5, Opus 5, Opus 4.6, Sonnet 5.5, Sonnet 5, Sonnet 4.6, Haiku 5.5, Haiku 4.5, and Fable 5.2 (up to 456 calls per mainstream model), and recollected true high-effort CoT baselines for Fable 5, Fable 5.1, and Opus 4.8. Synced to the offline ModelPrism Skill library.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "命中库内稀有特征色辅助提示",
          "en-US": "Rare signature color corroboration hint",
        },
        detail: {
          "zh-CN":
            "当整体色彩分布已匹配或通过归因门槛时，若响应命中参考库中仅 1 至 3 个模型高频出现的稀有色号，报告左下角将以中性提示卡展示对应色块与频次。该提示不参与打分或改变结论，并附带提示词注入甄别提醒。",
          "en-US":
            "When the overall color distribution already matches or passes the attribution gate, hits on rare hex codes held by only 1 to 3 reference models now appear as a neutral bottom-left info card with inline swatches. It has zero impact on scoring or verdicts and includes a prompt-injection caveat.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "未知型号盲测默认升级为标准档，并纳入 S6a 发布检查",
          "en-US": "Standard budget default for blind tests and S6a release check",
        },
        detail: {
          "zh-CN":
            "不在参考库或盲测场景默认采用标准档（60 次调用）。在论文 S6a 71 个未见模型的 142 个双窗口留一回放中，标准档将错误候选误过归因门槛的窗口数从快速档的 12/142 降至 2/142，该检查现已纳入发布回归脚本。",
          "en-US":
            "Unlisted and blind-test runs now default to the Standard preset (60 calls). Across 142 leave-one-out windows on the 71 unseen models from paper Study S6a, Standard cuts false attribution gate passes from 12/142 in Quick down to 2/142, now automated as a release check.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "免 Key 演示切入专业模式后全程保持离线回放",
          "en-US": "Offline zero-key demo preserved in Expert Mode",
        },
        detail: {
          "zh-CN":
            "从简易模式免 Key 演示转到专业模式查看详情时保留演示标识，复核按钮改为回放归档追加样本（+30 题），不再误触发在线探测接口或写入本地自定义基线，消除首次体验时的 401 鉴权报错。",
          "en-US":
            "Switching from the Easy Mode zero-key demo to Expert Mode now keeps the demo state, relabels re-check to replay archived append samples (+30), and blocks live probe calls or custom baseline writes so first-time users never hit 401 auth errors.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "全新中英双语文档站、重写 README 与首页 Skill Preview 入口",
          "en-US": "Bilingual VitePress docs, rewritten README, and Skill Preview pill",
        },
        detail: {
          "zh-CN":
            "新增基于 VitePress 的中英双语文档库（含快速开始、使用前注意、作者问答、HuePrint 原理、竞品成本准确度帕累托图与 Skill 取证手册），全量重写中英文 README，并在首页顶部提供白底光谱镶边的 ModelPrism Skill Preview 直达入口。",
          "en-US":
            "Added a bilingual VitePress documentation site covering quickstart, usage caveats, author Q&A, HuePrint principles, a competitor cost-accuracy Pareto chart, and the Skill forensics playbook, alongside rewritten EN/ZH READMEs and a spectral-rimmed Skill Preview pill on the homepage.",
        },
      },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-05",
    headline: {
      "zh-CN": "核验结论更稳健：采样不足会明确停手，复核更独立，跨供应商对比更准，并支持 HTTP 接口",
      "en-US": "More reliable verdicts: halt on thin samples, independent re-checks, calibrated cross-provider compare, and HTTP endpoints",
    },
    items: [
      {
        kind: "fix",
        title: {
          "zh-CN": "采样不足时明确停在无法核验",
          "en-US": "Halt at unable-to-verify when samples are thin",
        },
        detail: {
          "zh-CN":
            "失败请求现在计入有效率分母：例如计划 30 次却只有 2 次取得有效颜色，会直接显示「30 次中仅 2 次取得有效颜色，无法核验」，不再误判与声明模型不符。双端对比同样按两端共同达标的题目数判断，该状态会一路传到简易模式与导出报告。",
          "en-US":
            "Failed requests now count in the validity denominator. A run with 30 planned calls but only 2 valid colors now reads unable to verify instead of a false mismatch. Compare mode applies the same rule to shared qualified prompts, and the status carries through Easy Mode and exports.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "快速模式第二阶段改为独立复核",
          "en-US": "Independent second stage for quick checks",
        },
        detail: {
          "zh-CN":
            "初筛越界后另取 60 次全新样本，只用新样本复核，与论文流程一致；仍保留更便宜的追加采样选项。统计阈值按实际题数和每题重复数选取，首屏、详情与专业模式按钮显示的复核题数保持一致。",
          "en-US":
            "After a flagged screening, a fresh 60-call batch is scored on its own, matching the paper protocol, while the cheaper append option remains. Thresholds follow actual prompt count and repeat depth, and every screen shows the same re-check size.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "双端对比新增同网关复查与跨供应商对照",
          "en-US": "Same-gateway re-check vs. cross-provider compare",
        },
        detail: {
          "zh-CN":
            "跨供应商对照使用论文 S2 校准的混合距离，并已把 18 对同声明模型、135 对异声明模型固定为回归样例。简易模式选择该对照时默认升级为标准档（每侧 60 次）；若仍以不超过 12 题低预算运行，结论会标注为初筛，不再直接给出确认结论。",
          "en-US":
            "Cross-provider compare uses the S2-calibrated hybrid distance, locked against 18 same-checkpoint and 135 different-checkpoint pairs. Easy Mode now defaults it to the Standard budget (60 calls per side), and runs of 12 prompts or fewer are labeled preliminary screening.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "把观测到的异常与已确认的原因分开",
          "en-US": "Observations kept apart from confirmed causes",
        },
        detail: {
          "zh-CN":
            "响应标识分裂或回答分散度偏高现在只提示可能存在多供应商路由，不再直接判定混用不同模型；同家族替换会列出声明型号与最近候选，不再默认判为降级。参考样本过少时提示补录基线，自定义基线录入也提高了最低样本门槛。",
          "en-US":
            "Split response signatures or high dispersion now point to possible multi-provider routing rather than proven model mixing, and same-family substitutions list the declared and nearest models without assuming a downgrade. Sparse references ask for more enrollment, and the enrollment minimum is higher.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "连接失败不再显示为模型异常",
          "en-US": "Connection failures no longer look like model anomalies",
        },
        detail: {
          "zh-CN":
            "报告首屏把接口请求失败与模型不符分开显示：没有任何模型响应时，会提示检查 API Key、接口地址、模型名称或配额后重试，而不是建议停用模型。",
          "en-US":
            "The report headline now separates request failures from model mismatches. When no model replied, it asks you to check the API key, base URL, model ID, or quota instead of suggesting you pause the model.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "Claude 自动协议优先使用 Anthropic Messages",
          "en-US": "Claude auto protocol tries Anthropic Messages first",
        },
        detail: {
          "zh-CN":
            "自动识别协议遇到 Claude 系模型时，先尝试 Anthropic Messages，不可用再回退到 OpenAI Chat 兼容；同时新增 HTTP 接口支持，可检测域名、IP 与自定义端口，本地网络可经浏览器直连。",
          "en-US":
            "For Claude models the auto protocol first tries Anthropic Messages and falls back to OpenAI Chat compatible. Plain HTTP endpoints (domains, raw IPs, custom ports) are now supported, with browser direct mode for local networks.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "ModelPrism Skill Preview 已上线",
          "en-US": "ModelPrism Skill Preview is live",
        },
        detail: {
          "zh-CN":
            "不依赖本站的独立 Skill 版（SoraStr/ModelPrismSkill）已开放预览试用：支持全链路检测、站点审计、离线取证，以及让智能体用子代理自检底层模型。",
          "en-US":
            "The standalone Skill edition (SoraStr/ModelPrismSkill) is now live in preview: full-pipeline checks, site audits, offline forensics, and subagent self-audit so an agent can fingerprint its own model.",
        },
      },
    ],
  },

  {
    version: "1.3.0",
    date: "2026-12-05",
    headline: {
      "zh-CN": "界面层级全面升级、文案更易懂，优化检测动线与展示细节",
      "en-US": "Clearer copy, unified 4-level visual hierarchy, and cleaner workflows",
    },
    items: [
      {
        kind: "improve",
        title: {
          "zh-CN": "全站文案精简与术语统一",
          "en-US": "Clearer copy and unified terminology",
        },
        detail: {
          "zh-CN":
            "精简说明文字并统一常用词表，去掉多余数字与重复提示；保留专业模式下的完整技术指标，让新手和进阶用户都能快速读懂结果。",
          "en-US":
            "Streamlined copy and unified terminology across all modes while keeping full technical metrics in Expert Mode.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "四级视觉层级与统一交互语言",
          "en-US": "4-level visual hierarchy and unified UI language",
        },
        detail: {
          "zh-CN":
            "重构画布、侧栏、内容卡片与结论卡的视觉层级，统一折射蓝选中态、按钮高度与只读徽章样式；统一检测页与对比页左侧栏宽度，未开始检测前隐藏空白逐题颜色对照，所有色块承载面保持零色偏并通过无障碍对比度校验。",
          "en-US":
            "Introduced a 4-level surface hierarchy, unified interactive accent and control sizing, matched Check and Compare sidebar widths, and hid empty probe strips before a run starts.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "操作动线与页面布局归位",
          "en-US": "Streamlined layout and cleaner controls",
        },
        detail: {
          "zh-CN":
            "将连接方式与接口协议收纳进高级选项，Claude 官方签名验证与交叉验签收进结论卡操作区；简易模式新增接口协议折叠项，检测中仅展示实时进度；模型库整合顶部工具栏，以清晰微标签替代生僻符号。",
          "en-US":
            "Moved transport and protocol settings into Advanced options, integrated Claude signature checks into the verdict card, added protocol selection in Easy Mode, and unified the Model Library toolbar with readable tags.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "支持自定义请求头",
          "en-US": "Custom HTTP request headers",
        },
        detail: {
          "zh-CN":
            "检测页、对比页双端、简易模式与录入样本弹窗均支持添加自定义请求头，可直接粘贴多行键值或 JSON 自动拆分；中转请求已支持安全透传并自动拦截危险头与跨站泄露。",
          "en-US":
            "Added custom request headers across Check, Compare (per endpoint), Easy Mode, and custom baseline enrollment with paste-to-split support and safe Worker relay forwarding.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "DeepSeek V4.1 Flash 版本提醒与关于页完善",
          "en-US": "DeepSeek V4.1 Flash version notice and updated About dialog",
        },
        detail: {
          "zh-CN":
            "绑定 DeepSeek V4.1 Flash 或其 1017 版本时提示两个后训练版本指纹不同；设置中的关于页新增项目仓库与论文 DOI 直达链接，以及可展开的赞赏码入口。",
          "en-US":
            "Added a version-check reminder when binding DeepSeek V4.1 Flash variants, plus direct repository and paper DOI links and a collapsible sponsor QR card in Settings.",
        },
      },
      {
        kind: "fix",
        title: {
          "zh-CN": "修复 Top-5 列表换行溢出与盲测重复提示",
          "en-US": "Fixed Top-5 ranking overflow and duplicate blind-test hints",
        },
        detail: {
          "zh-CN":
            "修复最接近模型 Top-5 在窄宽度下标签换行溢出覆盖下一行的问题，并去除与下方厂商重复的斜杠前缀；选择全库盲测时自动隐藏下方重复的未收录提示行。",
          "en-US":
            "Fixed badge wrap overflow in the Top-5 ranking list, removed redundant vendor prefixes above vendor labels, and hid duplicate unlisted hints during blind tests.",
        },
      },
    ],
  },
  {
    version: "1.2.1",
    date: "2026-12-05",
    headline: {
      "zh-CN": "支持 Claude 思考模式检测、官方签名验证与防拦截重测",
      "en-US": "Claude thinking-mode support, official signature checks, and interception bypass",
    },
    items: [
      {
        kind: "fix",
        title: {
          "zh-CN": "修复新版 Claude 思考模式采集与截断问题",
          "en-US": "Fixed Claude thinking-mode collection and truncation",
        },
        detail: {
          "zh-CN":
            "自动识别新版 Claude 思考模式并记录隐藏思考消耗；遇到回答被截断时会自动放宽长度并重试，减少误判。",
          "en-US":
            "Automatically handles newer Claude thinking modes, records thinking token usage, and retries with a higher limit when a reply is cut short.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "新增 Claude 官方签名验证与双端互验",
          "en-US": "Claude official signature check and cross-endpoint verification",
        },
        detail: {
          "zh-CN":
            "在专业模式的检测与对比页均可一键验证 Claude 官方思考签名，直观分辨官方验签、中转跳过验签与疑似伪造签名。",
          "en-US":
            "Verify Claude thinking signatures with one click in Check and Compare modes to tell official signing apart from relays and forged signatures.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "识别接口拦截并支持一键换方式重测",
          "en-US": "Detect intercepted probes with one-click retry",
        },
        detail: {
          "zh-CN":
            "自动识破只返回固定敷衍内容的拦截接口，支持一键切换伪装模式或换种问法重测；同步新增响应编号异常、隐藏思考消耗与轻度系统提示词提示。",
          "en-US":
            "Detects endpoints that intercept probes with canned replies and lets you retry with Stealth mode or an alternate prompt format, alongside checks for abnormal response IDs and hidden system prompts.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "样本较少模型防误判与思考模式标识",
          "en-US": "Fewer false alarms on sparse references & thinking badges",
        },
        detail: {
          "zh-CN":
            "当模型稳居第一但参考样本偏少时改为温和提示而非直接判错；模型库新增含思考样本标识，报告页直接展示本次命中的比对模式。",
          "en-US":
            "Softens borderline calls when the top match has a sparse reference, adds thinking-mode badges in the Model Library, and shows which reference mode matched in reports.",
        },
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-04",
    headline: {
      "zh-CN": "模型库扩充至 203 个模型，自动区分思考与普通模式",
      "en-US": "203 models in the library with automatic thinking-mode matching",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "支持 123 个模型的思考模式参考样本",
          "en-US": "Thinking-mode references for 123 models",
        },
        detail: {
          "zh-CN":
            "内置 203 个参考模型，其中 123 个同时收录普通与思考两套参考样本，检测时会自动按实测情况切换匹配。",
          "en-US":
            "Expanded the library to 203 models, with 123 supporting both standard and thinking-mode references that switch automatically during checks.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "导出更完整的检测记录",
          "en-US": "Complete JSON exports in Easy Mode",
        },
        detail: {
          "zh-CN":
            "简易模式导出的检测报告现已保留全部原始样本与用量统计，方便留档与复核。",
          "en-US":
            "Easy Mode JSON exports now include all raw probe responses, color coordinates, and token usage for offline review.",
        },
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-03",
    headline: {
      "zh-CN": "棱镜 ModelPrism 公开版上线",
      "en-US": "ModelPrism Initial Public Release",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "开箱即用的模型检测工作台",
          "en-US": "All-in-one model verification workbench",
        },
        detail: {
          "zh-CN":
            "提供简易向导、专业检测、双接口对比、伪装测试与本地自定义样本，所有比对计算均在浏览器本地完成。",
          "en-US":
            "Includes Easy Wizard, Expert Check, A/B Compare, Stealth tests, Relay and Direct modes, and local custom references.",
        },
      },
    ],
  },
];

export function shouldShowReleaseNotes(
  seenVersion: string | null | undefined,
  currentVersion: string = APP_VERSION
): boolean {
  const cleanSeen = (seenVersion ?? "").trim();
  const cleanCurrent = currentVersion.trim();
  if (!cleanCurrent) return false;
  return cleanSeen !== cleanCurrent;
}

export function readSeenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markVersionSeen(version: string = APP_VERSION): void {
  try {
    localStorage.setItem(SEEN_VERSION_STORAGE_KEY, version);
  } catch {
    // Ignore storage failures in restricted browser modes
  }
}
