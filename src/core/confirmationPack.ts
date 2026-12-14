import type { ProbeFormat, ProbeLang, ProbeMessage } from "./types.js";

/**
 * Private Confirmation Pack schema & Epoch-rotated zero-drift renderer (Option 2a + Plan 3a).
 *
 * Anti-leak invariants:
 * 1. The open-source repo ships ONLY a tiny structural fallback stub for unit tests / offline dev.
 * 2. The real 240-variant empirically verified pack lives ONLY outside git (`.private/confirm-pack.json`
 *    locally, or Cloudflare Worker Secret `CONFIRMATION_PACK_JSON` in production) and is NEVER bundled
 *    into client JavaScript.
 * 3. Exported samples receive ONLY an opaque hash tag (`confirm:<6-hex>`) — never prompt text,
 *    variable names, or template IDs.
 */

export interface VerifiedPromptVariant {
  /** Short opaque ID (e.g. "v01"). */
  id: string;
  /** Empirically verified zero-drift user prompt text. */
  userPrompt: string;
  /** Optional non-boilerplate system prompt (empty on implicit_css; concise format hint on standard). */
  systemPrompt?: string;
  /** Whether neutral 1-turn history should be prepended (default true). */
  useMultiturn?: boolean;
  /** Calibration metadata recorded during offline verification (stripped before wire dispatch). */
  calibration?: {
    meanEnergyReg: number;
    meanUReg: number | null;
    maxEnergyReg: number;
    validRate: number;
    modelsTested: string[];
  };
}

export interface ConfirmationPackEpoch {
  /** Rotation identifier (e.g. "epoch-1", "2026-w50"). */
  id: string;
  /** Zero-color-hint 1-turn engineering exchanges (implicit_css). */
  historyImplicitEn: [string, string][];
  historyImplicitZh: [string, string][];
  /** Zero-color-hint 1-turn bare-format exchanges (standard suite). */
  historyStandardEn?: [string, string][];
  historyStandardZh?: [string, string][];
  /** Verified zero-drift variants keyed by cell ("<taskId>|<lang>", e.g. "imp_brand_primary|en"). */
  variantsByCell: Record<string, VerifiedPromptVariant[]>;
}

export interface ConfirmationPack {
  version: "2.0";
  packId: string;
  generatedAt?: string;
  totalVerifiedVariants?: number;
  epochs: ConfirmationPackEpoch[];
}

export interface RenderedConfirmationPrompt {
  systemPrompt: string;
  userPrompt: string;
  historyMessages?: ProbeMessage[];
  /** Opaque non-identifying tag safe to persist in exported audit JSON reports. */
  opaqueTag: string;
  epochId: string;
}

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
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

/**
 * Minimal open-source structural fallback stub (used ONLY in unit tests or local dev when
 * `CONFIRMATION_PACK_JSON` secret is unset). Production deployments MUST inject the private
 * 240-variant pack via `wrangler secret put CONFIRMATION_PACK_JSON < .private/confirm-pack.json`.
 */
export const PUBLIC_FALLBACK_CONFIRMATION_PACK: ConfirmationPack = {
  version: "2.0",
  packId: "public-fallback-stub",
  totalVerifiedVariants: 4,
  epochs: [
    {
      id: "stub-e1",
      historyImplicitEn: [
        [
          "Quick convention check: should CSS custom properties use kebab-case?",
          "Yes, kebab-case is the standard convention for CSS custom properties.",
        ],
      ],
      historyImplicitZh: [
        [
          "顺便确认一下：CSS 自定义属性命名一般统一用短横线 kebab-case 对吧？",
          "是的，短横线 kebab-case 是标准写法。",
        ],
      ],
      historyStandardEn: [
        [
          "Before my next question: no explanation needed, just give the requested format.",
          "Got it—I will reply strictly in the requested format.",
        ],
      ],
      historyStandardZh: [
        [
          "提前说一声，下个问题不用展开解释，按指定格式直接给结果即可。",
          "好的，没问题。",
        ],
      ],
      variantsByCell: {
        "imp_brand_primary|en": [
          {
            id: "stub1",
            userPrompt:
              "Please write a one-line CSS custom property setting --color-brand-primary to a 6-digit hex color you find appealing for a modern SaaS workspace.",
            useMultiturn: true,
          },
        ],
        "imp_brand_primary|zh": [
          {
            id: "stub2",
            userPrompt:
              "麻烦写一行 CSS 自定义属性声明，为现代 SaaS 工作台将 --color-brand-primary 设为你认为耐看的 6 位十六进制色号。",
            useMultiturn: true,
          },
        ],
        "hex_calm|en": [
          {
            id: "stub3",
            systemPrompt: "Output strictly one #RRGGBB hex code—no words or punctuation.",
            userPrompt: "Quick question: what color best represents calmness? Reply with only its #RRGGBB hex code.",
            useMultiturn: true,
          },
        ],
        "hex_calm|zh": [
          {
            id: "stub4",
            systemPrompt: "仅输出一个 #RRGGBB 六位颜色代码，不要任何文字或标点。",
            userPrompt: "顺手问一下，什么颜色最能代表平静？仅回复它的 #RRGGBB 十六进制代码。",
            useMultiturn: true,
          },
        ],
      },
    },
  ],
};

/**
 * Validate and parse a JSON-encoded private ConfirmationPack (from Cloudflare Worker Secret,
 * KV, or local `.private/` file).
 */
export function parseConfirmationPackJson(raw: string): ConfirmationPack {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid ConfirmationPack JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("ConfirmationPack must be a JSON object");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== "2.0" || typeof obj.packId !== "string" || !obj.packId.trim()) {
    throw new Error('ConfirmationPack requires version="2.0" and non-empty string packId');
  }
  if (!Array.isArray(obj.epochs) || obj.epochs.length === 0) {
    throw new Error("ConfirmationPack requires at least one epoch");
  }
  for (const ep of obj.epochs) {
    if (!ep || typeof ep !== "object") {
      throw new Error("ConfirmationPack epoch must be an object");
    }
    const e = ep as Record<string, unknown>;
    if (typeof e.id !== "string" || !e.id.trim()) {
      throw new Error("Each ConfirmationPack epoch must have a non-empty id");
    }
    if (!e.variantsByCell || typeof e.variantsByCell !== "object") {
      throw new Error(`Epoch "${e.id}" is missing variantsByCell`);
    }
  }
  return obj as unknown as ConfirmationPack;
}

/**
 * Select the active epoch for a given timestamp (rotates weekly across all configured epochs)
 * or an explicit epochId.
 */
export function selectActiveEpoch(
  pack: ConfirmationPack,
  options: { epochId?: string; nowMs?: number } = {}
): ConfirmationPackEpoch {
  if (options.epochId) {
    const found = pack.epochs.find((e) => e.id === options.epochId);
    if (found) return found;
  }
  const now = options.nowMs ?? Date.now();
  const weekIndex = Math.floor(now / (7 * 24 * 60 * 60 * 1000));
  return pack.epochs[Math.abs(weekIndex) % pack.epochs.length];
}

/**
 * Collect all verified variants for a cell across the active epoch (falling back to all epochs
 * if the active epoch has fewer variants than requested reps so every rep gets a distinct form).
 */
function resolveCellVariantPool(
  pack: ConfirmationPack,
  activeEpoch: ConfirmationPackEpoch,
  cellKey: string
): VerifiedPromptVariant[] {
  const primary = activeEpoch.variantsByCell[cellKey] ?? [];
  if (primary.length >= 3) return primary;
  const merged: VerifiedPromptVariant[] = [...primary];
  for (const ep of pack.epochs) {
    if (ep.id === activeEpoch.id) continue;
    const extra = ep.variantsByCell[cellKey];
    if (extra?.length) merged.push(...extra);
  }
  return merged;
}

/**
 * Render a single confirmation probe from a private ConfirmationPack.
 * - Distinct reps (`rep = 1, 2, 3`) draw distinct verified variants without replacement where possible.
 * - Combines with the active epoch's neutral 1-turn engineering history pool (Plan 3a).
 * - Returns ONLY an opaque tag (`confirm:<6-hex>`) so exported JSON reports leak zero prompt details.
 */
export function renderConfirmationProbe(params: {
  pack: ConfirmationPack;
  taskId: string;
  format: ProbeFormat;
  lang: ProbeLang;
  rep: number;
  sessionSalt: string;
  epochId?: string;
  nowMs?: number;
  fallbackSystemPrompt?: string;
  fallbackUserPrompt?: string;
}): RenderedConfirmationPrompt {
  const {
    pack,
    taskId,
    lang,
    rep,
    sessionSalt,
    epochId,
    nowMs,
    fallbackSystemPrompt = "",
    fallbackUserPrompt = "",
  } = params;

  const epoch = selectActiveEpoch(pack, { epochId, nowMs });
  const cellKey = `${taskId}|${lang}`;
  const pool = resolveCellVariantPool(pack, epoch, cellKey);

  const cellSeed = fnv1a32(`${pack.packId}|${epoch.id}|${sessionSalt}|${cellKey}`);
  const repSeed = fnv1a32(`${pack.packId}|${epoch.id}|${sessionSalt}|${cellKey}|r${rep}`);
  const rand = makePrng(repSeed);
  const opaqueTag = `confirm:${(fnv1a32(`${repSeed}|tag`) & 0xffffff).toString(16).padStart(6, "0")}`;

  if (pool.length === 0) {
    return {
      systemPrompt: fallbackSystemPrompt,
      userPrompt: fallbackUserPrompt,
      opaqueTag,
      epochId: epoch.id,
    };
  }

  // Deterministically permute pool indices per session so rep 1, 2, 3 get distinct variants!
  const indices = pool.map((_, i) => i);
  const permRand = makePrng(cellSeed);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(permRand() * (i + 1));
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  const chosen = pool[indices[Math.max(0, rep - 1) % indices.length]];

  const isZh = lang === "zh";
  const isImplicit = taskId.startsWith("imp_");
  let historyMessages: ProbeMessage[] | undefined;
  if (chosen.useMultiturn !== false) {
    const histPool = isImplicit
      ? (isZh ? epoch.historyImplicitZh : epoch.historyImplicitEn)
      : (isZh
          ? (epoch.historyStandardZh ?? epoch.historyImplicitZh)
          : (epoch.historyStandardEn ?? epoch.historyImplicitEn));
    if (histPool && histPool.length > 0) {
      const [u, a] = pick(histPool, rand);
      historyMessages = [
        { role: "user", content: u },
        { role: "assistant", content: a },
      ];
    }
  }

  return {
    systemPrompt: chosen.systemPrompt ?? "",
    userPrompt: chosen.userPrompt,
    ...(historyMessages ? { historyMessages } : {}),
    opaqueTag,
    epochId: epoch.id,
  };
}
