import type { Locale } from "../core/types.js";

export const APP_VERSION = "1.2.1";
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
    version: "1.2.1",
    date: "2026-12-05",
    headline: {
      "zh-CN": "Anthropic 自适应思考全链路取证、1-bit 签名验真与多渠道矩阵 CLI",
      "en-US": "Anthropic Adaptive Thinking Forensics, 1-Bit Signature Verification & Matrix CLI",
    },
    items: [
      {
        kind: "fix",
        title: {
          "zh-CN": "Anthropic 自适应思考采集与参数修复",
          "en-US": "Anthropic Adaptive Thinking Telemetry & Payload Fix",
        },
        detail: {
          "zh-CN":
            "补采 `/v1/messages` 的 `thinking_tokens` 与空文本 `thinking` 签名元数据；Claude 4.7+/5.x 自动改发 `adaptive + effort` 参数并在 64-token 截断时自动扩容重试。",
          "en-US":
            "Captures `output_tokens_details.thinking_tokens` and redacted `thinking` block metadata; Claude 4.7+/5.x now send `adaptive + effort` payloads and auto-expand on `max_tokens` truncation.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "1-bit `thinking` 签名完整性校验与跨端交叉验签",
          "en-US": "1-Bit Thinking Signature Check & Cross-Endpoint Verification",
        },
        detail: {
          "zh-CN":
            "Check 模式支持对 Claude 端点做 2 次调用的 1-bit 签名篡改自检；Compare 模式新增 A⇄B 交叉验签，直接从密码学层面识别真官方验签、中转剥离与伪造 UUID 签名。",
          "en-US":
            "Check mode adds an optional 2-call 1-bit signature tamper probe for Claude endpoints; Compare mode adds A⇄B cross-endpoint signature verification to distinguish genuine Anthropic signing from relays and forged UUIDs.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "新增 4 类中转实战异常检测 + 反 `pong` 一键重测",
          "en-US": "4 New Relay Forensic Detectors & One-Click Pong Fallback",
        },
        detail: {
          "zh-CN":
            "新增网关 `msg_ping / pong` 拦截桩识别（支持一键切隐蔽或合并 `system` 进 `user` 重测）、`msg_01` 严格 Base58 校验、UUID 假签名告警与零思考超大签名检测，并将轻度系统提示词注入门槛校准至 240 token。",
          "en-US":
            "Detects `msg_ping / pong` interception stubs (with one-click Stealth or folded-system retry), non-Base58 `msg_01` IDs, forged UUID thinking signatures, and oversized 0-token signatures; tuned mild prompt-injection detection to 240 tokens.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "薄基线防误杀保护 & UI 双基线徽章",
          "en-US": "Thin-Baseline Protection & Dual-Profile UI Badges",
        },
        detail: {
          "zh-CN":
            "当声称模型稳居 Top-1 且离散色块高度吻合但参考基线较薄（n ≤ 3/cell）时柔和为临界提示；模型库新增 `✦` 双基线标识，报告页展示本次命中的 Standard / CoT 路由基线与思考率。",
          "en-US":
            "Softens borderline Top-1 claims backed by thin (`n ≤ 3/cell`) baselines from hard mismatch to suspicious; adds `✦` dual-profile badges in Library and displays the routed Standard / CoT baseline in reports.",
        },
      },
      {
        kind: "new",
        title: {
          "zh-CN": "多渠道矩阵审计 CLI（`npm run audit`）",
          "en-US": "Multi-Channel Matrix Audit CLI (`npm run audit`)",
        },
        detail: {
          "zh-CN":
            "支持同一模型并发审计多个渠道 Key，自动输出两两 HuePrint 距离矩阵、连通聚类、1-bit 验签结果与脱敏 Markdown/JSON 报告。",
          "en-US":
            "Audits multiple channel keys against one model, computing pairwise HuePrint distance matrices, connected clusters, optional 1-bit signature checks, and redacted Markdown/JSON reports.",
        },
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-04",
    headline: {
      "zh-CN": "203 模型双基线（Standard + CoT）自动路由与 Easy Mode 完整 JSON 导出",
      "en-US": "203-Model Dual-Profile (Standard + CoT) Auto-Routing & Full Easy Mode JSON Export",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "123 模型 CoT 双基线 + 19 个自适应思考旗舰补采",
          "en-US": "123 Dual-Profile CoT Baselines + 19 Adaptive Flagship Recollections",
        },
        detail: {
          "zh-CN":
            "内置 203 个参考模型，其中 123 个含 CoT 思考基线（涵盖 `claude-fable-5.2`、`opus-5.5`、`gpt-6.2`、`gemini-4` 等高档位真实思考采样），引擎根据实测思考率自动切换参考基线。",
          "en-US":
            "Expanded library to 203 models with 123 CoT baselines (including true-thinking recollections across 19 adaptive flagships) and automatic CoT-rate profile routing.",
        },
      },
      {
        kind: "improve",
        title: {
          "zh-CN": "Easy Mode 导出完整取证 JSON",
          "en-US": "Full Forensic JSON Export in Easy Mode",
        },
        detail: {
          "zh-CN":
            "导出的站点体检记录现已保留完整原始 `samples[]`、RGB100 点云与 `usageSummary`，可直接用于离线深度复核。",
          "en-US":
            "Site audit JSON exports now include full raw `samples[]`, RGB100 point clouds, and `usageSummary` for offline forensic verification.",
        },
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-03",
    headline: {
      "zh-CN": "ModelPrism 棱镜公开版首发",
      "en-US": "ModelPrism Initial Public Release",
    },
    items: [
      {
        kind: "new",
        title: {
          "zh-CN": "无状态端到端色彩指纹验真工作台",
          "en-US": "Stateless End-to-End Color-Fingerprint Verification Workbench",
        },
        detail: {
          "zh-CN":
            "支持 Easy 极简向导、Expert 专业验真、A/B 双端对比、Stealth 隐蔽 CSS 探针、Edge Relay 与浏览器直连双通道及本地自定义基线录入。",
          "en-US":
            "Ships Easy Wizard, Expert Check, A/B Compare, Stealth implicit CSS probes, dual Edge Relay / Browser Direct transports, and browser-local custom baseline enrollment.",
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
