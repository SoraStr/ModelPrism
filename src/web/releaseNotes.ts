import type { Locale } from "../core/types.js";

export const APP_VERSION = "1.4.0";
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
          "zh-CN": "ModelPrism Skill 即将上线",
          "en-US": "ModelPrism Skill is coming soon",
        },
        detail: {
          "zh-CN":
            "我们正在准备不依赖本站的独立 Skill 版：支持全链路检测、站点审计、离线取证，以及让智能体用子代理自检底层模型。敬请期待！",
          "en-US":
            "A standalone Skill edition is on the way: full-pipeline checks, site audits, offline forensics, and subagent self-audit so an agent can fingerprint its own model. Stay tuned!",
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
