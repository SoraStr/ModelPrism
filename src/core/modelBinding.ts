/**
 * Model ID ↔ claimed-model binding.
 *
 * HuePrint keeps two separate fields:
 *   - request model ID: the literal `model` parameter sent to the endpoint
 *     (e.g. `gw-gpt-6-astra`, `@cf/openai/gpt-4o`, `gpt-6.2-astra`);
 *   - claimed model: the reference-library baseline the endpoint is audited against.
 *
 * By default the claimed model is auto-bound from the request model ID via library IDs
 * and aliases; an explicit override switches the binding to `manual`.
 * Pure module (no Node APIs) — shared by core, CLI/TUI and WebUI.
 */

export interface BindableModel {
  id: string;
  aliases?: readonly string[];
}

export type ModelBindingSource = "exact" | "alias" | "normalized" | "manual" | "none";

export interface ModelBinding {
  /** Literal model parameter sent to the endpoint. */
  requestModelId: string;
  /** Canonical library ID audited against (null → blind attribution, not in library). */
  claimedModelId: string | null;
  source: ModelBindingSource;
  /** Alias that produced the auto-binding, when source is `alias` / `normalized`. */
  matchedAlias?: string;
}

/** Strip gateway / Workers AI prefixes so `gw-gpt-6-astra` ≈ `gpt-6-astra`. */
export function normalizeModelToken(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^@cf\/[^/]+\//, "")
    .replace(/^(gw|or|s3|cf)-/, "");
}

/** Normalize version separators (`4-5` / `4_5` → `4.5`) after stripping gateway/vendor prefixes. */
function normalizeVersionToken(name: string): string {
  const short = name.trim().toLowerCase().replace(/^@cf\/[^/]+\//, "");
  const tail = short.includes("/") ? short.split("/").pop()! : short;
  const noPrefix = tail.replace(/^(gw|or|s3|cf)-/, "");
  return noPrefix.replace(/(\d)[_-](\d)/g, "$1.$2").replace(/(\d)[_-](\d)/g, "$1.$2");
}

const KNOWN_API_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "deepseek-chat": "deepseek/deepseek-v3.2",
};

/** Match a free-form model name against library IDs and aliases (exact → known API alias → alias → normalized → version-normalized). */
export function matchReferenceModel<T extends BindableModel>(
  models: readonly T[],
  query: string
): { model: T; source: Exclude<ModelBindingSource, "manual" | "none">; matchedAlias?: string } | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  for (const m of models) {
    if (m.id.toLowerCase() === q) return { model: m, source: "exact" };
  }
  const mappedCanonical = KNOWN_API_MODEL_ALIASES[q];
  if (mappedCanonical) {
    const found = models.find((m) => m.id.toLowerCase() === mappedCanonical);
    if (found) return { model: found, source: "alias", matchedAlias: query.trim() };
  }
  for (const m of models) {
    const hit = m.aliases?.find((a) => a.toLowerCase() === q);
    if (hit) return { model: m, source: "alias", matchedAlias: hit };
  }
  const qShort = q.includes("/") ? q.split("/").pop()! : q;
  const qNorm = normalizeModelToken(q);
  for (const m of models) {
    const idShort = m.id.toLowerCase().split("/").pop()!;
    if (idShort === qShort || normalizeModelToken(m.id) === qNorm) return { model: m, source: "normalized" };
    const hit = m.aliases?.find((a) => normalizeModelToken(a) === qNorm);
    if (hit) return { model: m, source: "normalized", matchedAlias: hit };
  }
  const qVer = normalizeVersionToken(q);
  if (qVer) {
    for (const m of models) {
      if (normalizeVersionToken(m.id) === qVer) {
        return { model: m, source: "normalized", matchedAlias: query.trim() };
      }
      const hit = m.aliases?.find((a) => normalizeVersionToken(a) === qVer);
      if (hit) return { model: m, source: "normalized", matchedAlias: hit };
    }
  }
  return null;
}

/**
 * Normalize model identifiers across vendor prefixes, snapshot tags, and digit separators
 * (e.g. `claude-fable-5-2` == `anthropic/claude-fable-5.2`, `claude-sonnet-4-5-20250929` == `claude-sonnet-4.5`).
 */
export function canonicalizeModelSlug(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  let slug = trimmed.replace(/^@cf\/[^/]+\//, "");
  if (slug.includes("/")) {
    slug = slug.split("/").pop()!;
  }
  slug = slug.replace(/^(?:gw|or|s3|cf)-/, "");
  slug = slug.replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2}|latest|preview(?:-\d{2}-\d{4})?)$/i, "");
  slug = slug.replace(/(\d)[_-](\d)/g, "$1.$2").replace(/(\d)[_-](\d)/g, "$1.$2");
  return slug;
}

/**
 * Check whether an API response `reported_model` header agrees with the claimed model
 * without false positives from vendor prefixes, hyphen/dot differences, or snapshot date suffixes.
 */
export function isReportedModelConsistent(
  claimedModel: string,
  reportedModel: string,
  options?: {
    claimedRefId?: string | null;
    claimedAliases?: readonly string[];
    libraryModels?: readonly BindableModel[];
  }
): boolean {
  const claimTrim = claimedModel.trim();
  const repTrim = reportedModel.trim();
  if (!claimTrim || !repTrim) return true;

  const repLower = repTrim.toLowerCase();
  if (options?.claimedAliases?.some((a) => a.toLowerCase() === repLower)) {
    return true;
  }

  if (options?.libraryModels && options.libraryModels.length > 0) {
    const repHit = matchReferenceModel(options.libraryModels, repTrim);
    const claimCanonical =
      options.claimedRefId ??
      matchReferenceModel(options.libraryModels, claimTrim)?.model.id ??
      null;
    if (repHit && claimCanonical) {
      return repHit.model.id.toLowerCase() === claimCanonical.toLowerCase();
    }
  }

  const cSlug = canonicalizeModelSlug(options?.claimedRefId ?? claimTrim);
  const rSlug = canonicalizeModelSlug(repTrim);
  if (!cSlug || !rSlug) return true;
  if (cSlug === rSlug) return true;

  if (rSlug.startsWith(`${cSlug}-`) && /^\d/.test(rSlug.slice(cSlug.length + 1))) {
    return true;
  }
  return false;
}

/** Auto-bind the claimed model from the request model ID. */
export function autoBindClaimedModel(models: readonly BindableModel[], requestModelId: string): ModelBinding {
  const hit = matchReferenceModel(models, requestModelId);
  return hit
    ? { requestModelId, claimedModelId: hit.model.id, source: hit.source, matchedAlias: hit.matchedAlias }
    : { requestModelId, claimedModelId: null, source: "none" };
}

/**
 * Resolve the effective binding: a non-empty `claimedOverride` wins (`manual`, canonicalized when it
 * matches the library); otherwise auto-bind from the request model ID.
 */
export function resolveModelBinding(options: {
  models: readonly BindableModel[];
  requestModelId: string;
  claimedOverride?: string | null;
}): ModelBinding {
  const requestModelId = options.requestModelId.trim();
  const override = options.claimedOverride?.trim();
  if (override) {
    const hit = matchReferenceModel(options.models, override);
    return { requestModelId, claimedModelId: hit ? hit.model.id : override, source: "manual" };
  }
  return autoBindClaimedModel(options.models, requestModelId);
}

const DEEPSEEK_V41_FLASH_SLUGS = new Set([
  "deepseek-v4.1-flash",
  "deepseek-v4.1-flash-1017",
]);

/** True when the bound model is one of the two DeepSeek V4.1 Flash post-training variants. */
export function isDeepSeekV41FlashVariant(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  const trimmed = modelId.trim().toLowerCase();
  if (!trimmed) return false;
  const short = normalizeModelToken(trimmed.includes("/") ? trimmed.split("/").pop()! : trimmed);
  return DEEPSEEK_V41_FLASH_SLUGS.has(short);
}

/** Short bilingual label for the binding state, e.g. `自动匹配（别名 gw-gpt-6-astra）`. */
export function formatBindingLabel(binding: ModelBinding, locale: "zh-CN" | "en-US"): string {
  const zh = locale === "zh-CN";
  switch (binding.source) {
    case "exact":
      return zh ? "已自动匹配参考样本" : "Auto-matched reference";
    case "alias":
    case "normalized":
      return binding.matchedAlias
        ? zh
          ? `已自动匹配（别名 ${binding.matchedAlias}）`
          : `Auto-matched (alias ${binding.matchedAlias})`
        : zh
          ? "已自动匹配参考样本"
          : "Auto-matched reference";
    case "manual":
      return zh ? "已手动指定对照模型" : "Manually selected";
    default:
      return zh ? "未收录（将全库盲测）" : "Unlisted (full-library match)";
  }
}
