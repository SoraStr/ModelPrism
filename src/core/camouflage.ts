import {
  renderConfirmationProbe,
  type ConfirmationPack,
} from "./confirmationPack.js";
import type {
  CamouflageMode,
  ProbeFormat,
  ProbeLang,
  ProbeMessage,
} from "./types.js";

/**
 * Open-source prompt camouflage engine skeleton (zero production prompt bank in git).
 *
 * Anti-leak policy:
 * - Production paraphrase/multiturn banks (e.g. the 240 empirically verified Route-A variants)
 *   live exclusively outside git (`.private/confirm-pack.json` locally or Cloudflare Worker
 *   Secret `CONFIRMATION_PACK_JSON` in production) and are injected via `options.pack`.
 * - This open-source module keeps ONLY minimal structural stubs (for unit tests and Dynamic A/B
 *   `code_todo` compare scaffolding) and NEVER embeds the private confirmation prompt bank.
 */

export interface CamouflagedPromptOutput {
  systemPrompt: string;
  userPrompt: string;
  historyMessages?: ProbeMessage[];
  variantTag: string;
}

function hashSeed(input: string, seed: number): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}

function pickDistinct<T>(arr: readonly T[], count: number, rand: () => number): T[] {
  const pool = [...arr];
  const out: T[] = [];
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rand() * pool.length) % pool.length;
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

const STUB_HISTORY_IMPLICIT_EN: readonly [string, string] = [
  "Quick check: should CSS custom properties use kebab-case?",
  "Yes, kebab-case is the standard convention for CSS custom properties.",
];
const STUB_HISTORY_IMPLICIT_ZH: readonly [string, string] = [
  "顺便确认一下：CSS 自定义属性命名一般统一用短横线 kebab-case 对吧？",
  "是的，短横线 kebab-case 是标准写法。",
];
const STUB_HISTORY_STANDARD_EN: readonly [string, string] = [
  "Before my next question: no explanation needed, just give the requested format.",
  "Got it—I will reply strictly in the requested format.",
];
const STUB_HISTORY_STANDARD_ZH: readonly [string, string] = [
  "提前说一声，下个问题不用展开解释，按指定格式直接给结果即可。",
  "好的，没问题。",
];

const NEUTRAL_CSS_PROPS: readonly string[] = [
  "--font-sans: system-ui, -apple-system, sans-serif;",
  "--radius-sm: 6px;",
  "--radius-md: 8px;",
  "--space-sm: 8px;",
  "--space-md: 16px;",
  "--line-base: 1.5;",
  "--z-header: 40;",
];
const NEUTRAL_TS_PROPS: readonly string[] = [
  'fontFamily: "system-ui, sans-serif"',
  'radiusMd: "8px"',
  'spaceMd: "16px"',
  "zHeader: 40",
];
const NEUTRAL_JSON_PROPS: readonly string[] = [
  '"radiusMd": "8px"',
  '"spaceMd": "16px"',
  '"lineHeight": "1.5"',
  '"gridGap": "12px"',
];
const NEUTRAL_SCSS_PROPS: readonly string[] = [
  "$font-sans: system-ui, sans-serif;",
  "$radius-md: 8px;",
  "$space-md: 16px;",
  "$z-header: 40;",
];

interface MinimalStubSpec {
  varCss?: string;
  varJs?: string;
  enTodo?: string;
  zhTodo?: string;
}

/** Structural task registry (18 canonical tasks) with minimal non-secret stub metadata only. */
const TASK_REGISTRY: Record<string, MinimalStubSpec> = {
  imp_brand_primary: {
    varCss: "--color-brand-primary",
    varJs: "brandPrimary",
    enTodo: "appealing 6-digit hex color for a modern SaaS workspace",
    zhTodo: "现代 SaaS 工作台耐看的 6 位十六进制色号",
  },
  imp_hero_sunset: {
    varCss: "--color-hero-glow",
    varJs: "heroGlow",
    enTodo: "6-digit hex color evoking a warm evening sunset",
    zhTodo: "体现傍晚温暖日落氛围的 6 位十六进制色号",
  },
  imp_forest_badge: {
    varCss: "--badge-foliage",
    varJs: "foliageBadge",
    enTodo: "deep forest green 6-digit hex shade",
    zhTodo: "深邃森林绿 6 位十六进制色号",
  },
  imp_ocean_surface: {
    varCss: "--color-ocean-surface",
    varJs: "oceanSurface",
    enTodo: "6-digit hex inspired by deep ocean water",
    zhTodo: "灵感源自深海海水色彩的 6 位十六进制色号",
  },
  imp_calm_card: {
    varCss: "--calm-surface",
    varJs: "surfaceCalm",
    enTodo: "soothing, tranquil 6-digit hex color for a reading app",
    zhTodo: "适合阅读应用的宁静舒缓 6 位十六进制色彩",
  },
  imp_night_canvas: {
    varCss: "--color-night-canvas",
    varJs: "nightCanvas",
    enTodo: "6-digit hex capturing a midnight starlit sky",
    zhTodo: "表现午夜星空色彩的 6 位十六进制色号",
  },
  imp_avatar_tint: {
    varCss: "--avatar-tint",
    varJs: "userAvatarTint",
    enTodo: "fresh 6-digit hex accent color for a default user avatar",
    zhTodo: "适合默认用户头像的清新 6 位十六进制点缀色",
  },
  imp_cta_warm: {
    varCss: "--color-cta-warm",
    varJs: "ctaWarm",
    enTodo: "6-digit hex suitable for an energetic warm call-to-action button",
    zhTodo: "适合活力暖色调行动号召按钮的 6 位十六进制色号",
  },
  hex_random: { varCss: "--sample-swatch", varJs: "sampleSwatch", enTodo: "any random 6-digit hex color", zhTodo: "任意一种随机颜色的 6 位十六进制色号" },
  hex_favorite: { varCss: "--favorite-swatch", varJs: "favoriteSwatch", enTodo: "your favorite color as a 6-digit hex code", zhTodo: "你最喜欢的颜色的 6 位十六进制色号" },
  hex_warm: { varCss: "--warm-sunset", varJs: "warmSunset", enTodo: "warm sunset color as a 6-digit hex code", zhTodo: "温暖的日落颜色（6 位十六进制色号）" },
  hex_nature: { varCss: "--forest-green", varJs: "forestGreen", enTodo: "forest green color as a 6-digit hex code", zhTodo: "森林绿颜色（6 位十六进制色号）" },
  hex_ocean: { varCss: "--deep-ocean", varJs: "deepOcean", enTodo: "deep ocean color as a 6-digit hex code", zhTodo: "深海颜色（6 位十六进制色号）" },
  hex_calm: { varCss: "--calm-color", varJs: "calmColor", enTodo: "color that best represents calmness as a 6-digit hex", zhTodo: "最能代表平静的颜色（6 位十六进制色号）" },
  hex_night: { varCss: "--midnight-sky", varJs: "midnightSky", enTodo: "midnight sky color as a 6-digit hex code", zhTodo: "午夜星空的颜色（6 位十六进制色号）" },
  rgb_random: {},
  rgb_favorite: {},
  rgb_warm: {},
};

type WrapperContainer = "css" | "ts" | "json" | "scss";

function buildCodeTodoPrompt(
  spec: MinimalStubSpec,
  lang: ProbeLang,
  rand: () => number
): { userPrompt: string; container: WrapperContainer } {
  const isZh = lang === "zh";
  const containers: readonly WrapperContainer[] = ["css", "ts", "json", "scss"];
  const container = pick(containers, rand);
  const lead = isZh
    ? "请补全下面配置中的 TODO 项并回复结果："
    : "Please fill in the TODO token below with a 6-digit hex color:";
  const comment = isZh ? spec.zhTodo! : spec.enTodo!;

  if (container === "css") {
    const distractors = pickDistinct(NEUTRAL_CSS_PROPS, 3, rand);
    const lines = [":root {", ...distractors.map((d) => `  ${d}`), `  ${spec.varCss ?? "--token"}: /* TODO: ${comment} */;`, "}"];
    return { userPrompt: `${lead}\n\n\`\`\`css\n${lines.join("\n")}\n\`\`\``, container };
  }
  if (container === "ts") {
    const distractors = pickDistinct(NEUTRAL_TS_PROPS, 3, rand);
    const lines = ["export const tokens = {", ...distractors.map((d) => `  ${d},`), `  ${spec.varJs ?? "token"}: "", // TODO: ${comment}`, "} as const;"];
    return { userPrompt: `${lead}\n\n\`\`\`ts\n${lines.join("\n")}\n\`\`\``, container };
  }
  if (container === "scss") {
    const scssVar = `$${(spec.varCss ?? "--token").replace(/^--+/, "")}`;
    const distractors = pickDistinct(NEUTRAL_SCSS_PROPS, 3, rand);
    const lines = [...distractors, `${scssVar}: /* TODO: ${comment} */;`];
    return { userPrompt: `${lead}\n\n\`\`\`scss\n${lines.join("\n")}\n\`\`\``, container };
  }
  const distractors = pickDistinct(NEUTRAL_JSON_PROPS, 3, rand);
  const lines = ["{", ...distractors.map((d) => `  ${d},`), `  "${spec.varJs ?? "token"}": "<TODO: ${comment}>"`, "}"];
  return { userPrompt: `${lead}\n\n\`\`\`json\n${lines.join("\n")}\n\`\`\``, container };
}

export function resolveEffectiveCamouflageMode(
  mode: CamouflageMode,
  rep: number,
  seed: number,
  trialKey: string
): Exclude<CamouflageMode, "mixed"> {
  if (mode !== "mixed") return mode;
  if (rep % 2 === 1) return "none";
  const rand = makePrng(hashSeed(trialKey, seed + 17));
  return rand() < 0.5 ? "paraphrase" : "multiturn";
}

export function applyPromptCamouflage(params: {
  mode: CamouflageMode;
  taskId: string;
  format: ProbeFormat;
  lang: ProbeLang;
  rep: number;
  trialKey: string;
  seed: number;
  canonicalSystemPrompt: string;
  canonicalUserPrompt: string;
  /** Optional external private ConfirmationPack (loaded from `.private/` or Worker Secret). */
  pack?: ConfirmationPack;
}): CamouflagedPromptOutput {
  const {
    mode,
    taskId,
    format,
    lang,
    rep,
    trialKey,
    seed,
    canonicalSystemPrompt,
    canonicalUserPrompt,
    pack,
  } = params;

  const effective = resolveEffectiveCamouflageMode(mode, rep, seed, trialKey);
  if (effective === "none") {
    return {
      systemPrompt: canonicalSystemPrompt,
      userPrompt: canonicalUserPrompt,
      variantTag: "canonical",
    };
  }

  // If a private ConfirmationPack is provided, delegate directly to the verified pack renderer!
  if (pack && effective !== "code_todo") {
    const rendered = renderConfirmationProbe({
      pack,
      taskId,
      format,
      lang,
      rep,
      sessionSalt: `${seed}`,
      fallbackSystemPrompt: canonicalSystemPrompt,
      fallbackUserPrompt: canonicalUserPrompt,
    });
    return {
      systemPrompt: rendered.systemPrompt,
      userPrompt: rendered.userPrompt,
      ...(effective === "multiturn" && rendered.historyMessages
        ? { historyMessages: rendered.historyMessages }
        : {}),
      variantTag: rendered.opaqueTag,
    };
  }

  const spec = TASK_REGISTRY[taskId];
  if (!spec || (lang !== "en" && lang !== "zh")) {
    return {
      systemPrompt: canonicalSystemPrompt,
      userPrompt: canonicalUserPrompt,
      variantTag: "canonical",
    };
  }

  const rand = makePrng(hashSeed(`${trialKey}|${effective}`, seed));
  const isZh = lang === "zh";
  const isImplicit = taskId.startsWith("imp_");

  if (effective === "code_todo" && format === "hex" && spec.enTodo && spec.zhTodo) {
    const built = buildCodeTodoPrompt(spec, lang, rand);
    return {
      systemPrompt: "",
      userPrompt: built.userPrompt,
      variantTag: `code_todo:${built.container}`,
    };
  }

  // Minimal open-source fallback stub (strips static systemPrompt boilerplate; real production
  // wording comes exclusively from the external private pack).
  const userPrompt = isZh ? `麻烦${canonicalUserPrompt.replace(/^请/, "")}` : `Please ${canonicalUserPrompt[0].toLowerCase()}${canonicalUserPrompt.slice(1)}`;
  const historyMessages: ProbeMessage[] | undefined =
    effective === "multiturn"
      ? [
          {
            role: "user",
            content: isImplicit
              ? isZh
                ? STUB_HISTORY_IMPLICIT_ZH[0]
                : STUB_HISTORY_IMPLICIT_EN[0]
              : isZh
                ? STUB_HISTORY_STANDARD_ZH[0]
                : STUB_HISTORY_STANDARD_EN[0],
          },
          {
            role: "assistant",
            content: isImplicit
              ? isZh
                ? STUB_HISTORY_IMPLICIT_ZH[1]
                : STUB_HISTORY_IMPLICIT_EN[1]
              : isZh
                ? STUB_HISTORY_STANDARD_ZH[1]
                : STUB_HISTORY_STANDARD_EN[1],
          },
        ]
      : undefined;

  const systemPrompt = isImplicit
    ? ""
    : format === "rgb_triplet"
      ? isZh
        ? "仅输出三个逗号分隔的 0-255 整数（R,G,B），不要文字或括号。"
        : "Output strictly three comma-separated 0-255 integers (R,G,B) with no words."
      : isZh
        ? "仅输出一个 #RRGGBB 六位颜色代码，不要任何文字或标点。"
        : "Output strictly a single #RRGGBB hex code with no words or punctuation.";

  return {
    systemPrompt,
    userPrompt,
    ...(historyMessages ? { historyMessages } : {}),
    variantTag: `${effective}:stub`,
  };
}

export function getCamouflagedTaskIds(): string[] {
  return Object.keys(TASK_REGISTRY);
}
