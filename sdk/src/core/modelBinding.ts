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

import type { AgentEnrollmentMeta } from "./types.js";

export interface BindableModel {
  id: string;
  aliases?: readonly string[];
  agentEnrollment?: AgentEnrollmentMeta;
}

const INVALID_ENROLLMENT_PLACEHOLDERS = new Set([
  "",
  "unknown",
  "n/a",
  "na",
  "none",
  "null",
  "undefined",
  "self",
  "default",
  "-",
  "tbd",
]);

/** Convert a free-form label (e.g. "Antigravity Desktop", "Google AI Ultra 5x") into a safe ID segment. */
export function slugifyAgentSegment(raw: string): string {
  const ascii = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  if (ascii.length > 0) return ascii;
  // Deterministic hex fallback for non-ASCII labels (e.g. pure CJK) so IDs remain valid ASCII.
  let hash = 2166136261;
  const trimmed = raw.trim();
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `u${(hash >>> 0).toString(16)}`;
}

/**
 * Validate mandatory subagent baseline provenance metadata.
 * Enforces non-empty, non-placeholder `(baseModelId, agentName, subscriptionTier)`
 * and normalizes optional `agentVersion` / `reasoningEffort`.
 */
export function validateAgentEnrollmentMeta(
  input: Partial<AgentEnrollmentMeta> | null | undefined
): AgentEnrollmentMeta {
  if (!input || typeof input !== "object") {
    throw new Error(
      "Subagent baseline enrollment requires model (--model), agent (--agent), and subscription (--subscription)."
    );
  }
  const baseModelId = String(input.baseModelId ?? "").trim();
  const agentName = String(input.agentName ?? "").trim();
  const subscriptionTier = String(input.subscriptionTier ?? "").trim();

  if (!baseModelId || INVALID_ENROLLMENT_PLACEHOLDERS.has(baseModelId.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory model name ("${baseModelId}"). Provide the concrete underlying model ID (e.g. "google/gemini-4-neon").`
    );
  }
  if (baseModelId.includes("..") || /@agent:/i.test(baseModelId)) {
    throw new Error(
      `Invalid base model ID "${baseModelId}". Pass the underlying model ID without "@agent:" or "..".`
    );
  }
  if (!agentName || INVALID_ENROLLMENT_PLACEHOLDERS.has(agentName.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory Agent name ("${agentName}"). Provide the concrete host Agent/IDE name (e.g. "Antigravity Desktop").`
    );
  }
  if (!subscriptionTier || INVALID_ENROLLMENT_PLACEHOLDERS.has(subscriptionTier.toLowerCase())) {
    throw new Error(
      `Invalid or missing mandatory subscription tier ("${subscriptionTier}"). Provide the subscription plan (e.g. "Google AI Pro" or "Google AI Ultra 5x").`
    );
  }

  const agentVersion = String(input.agentVersion ?? "").trim();
  const reasoningEffort = String(input.reasoningEffort ?? "").trim();
  const rawEnrolledAt = String(input.enrolledAt ?? "").trim();
  const enrolledAt =
    rawEnrolledAt && !Number.isNaN(Date.parse(rawEnrolledAt))
      ? new Date(rawEnrolledAt).toISOString()
      : new Date().toISOString();

  return {
    sourceType: "subagent_enrollment",
    baseModelId,
    agentName,
    subscriptionTier,
    ...(agentVersion ? { agentVersion } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    enrolledAt,
  };
}

/**
 * Construct a deterministic, collision-safe baseline ID for a subagent-enrolled cluster:
 * `<baseModelId>@agent:<agentSlug>:<subscriptionSlug>` (plus `:<effortSlug>` when a concrete
 * non-default `reasoningEffort` is supplied, e.g. `high` vs `extra_high`), capped cleanly at 128 chars.
 */
export function buildAgentBaselineId(
  baseModelId: string,
  agentName: string,
  subscriptionTier: string,
  reasoningEffort?: string
): string {
  const valid = validateAgentEnrollmentMeta({
    baseModelId,
    agentName,
    subscriptionTier,
    reasoningEffort,
  });
  const baseSlug = valid.baseModelId
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._/@:-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const agentSlug = slugifyAgentSegment(valid.agentName);
  const subSlug = slugifyAgentSegment(valid.subscriptionTier);
  const effortClean = (valid.reasoningEffort ?? "").trim().toLowerCase();
  const effortSuffix =
    effortClean && effortClean !== "default" ? `:${slugifyAgentSegment(effortClean)}` : "";
  const rawId = `${baseSlug}@agent:${agentSlug}:${subSlug}${effortSuffix}`;
  if (rawId.length <= 128) return rawId;
  let hash = 2166136261;
  for (let i = 0; i < rawId.length; i++) {
    hash ^= rawId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = `-${(hash >>> 0).toString(16).slice(0, 6)}`;
  return `${rawId.slice(0, 128 - suffix.length)}${suffix}`;
}

export function isAgentEnrolledModel(
  item: { id?: string; modelId?: string; agentEnrollment?: AgentEnrollmentMeta } | string | null | undefined
): boolean {
  if (!item) return false;
  if (typeof item === "string") return /@agent:/i.test(item);
  if (item.agentEnrollment) return true;
  const id = item.id ?? item.modelId ?? "";
  return /@agent:/i.test(id);
}

/** Extract the underlying model ID, stripping any `@agent:<agent>:<sub...>` wrapper suffix. */
export function extractBaseModelId(
  item: { id?: string; modelId?: string; agentEnrollment?: AgentEnrollmentMeta } | string | null | undefined
): string {
  if (!item) return "";
  if (typeof item === "string") {
    const idx = item.toLowerCase().indexOf("@agent:");
    return (idx >= 0 ? item.slice(0, idx) : item).trim();
  }
  if (item.agentEnrollment?.baseModelId) {
    return item.agentEnrollment.baseModelId.trim();
  }
  const id = (item.id ?? item.modelId ?? "").trim();
  const idx = id.toLowerCase().indexOf("@agent:");
  return (idx >= 0 ? id.slice(0, idx) : id).trim();
}

/**
 * True when two models/candidates represent the same underlying model where at least one
 * side is a subagent-enrolled wrapper cluster (e.g. `google/gemini-4-neon` and
 * `google/gemini-4-neon@agent:antigravity-desktop:google-ai-pro`).
 */
export function isSameBaseModelPair(
  a: { id?: string; modelId?: string; agentEnrollment?: AgentEnrollmentMeta } | string | null | undefined,
  b: { id?: string; modelId?: string; agentEnrollment?: AgentEnrollmentMeta } | string | null | undefined
): boolean {
  if (!a || !b) return false;
  if (!isAgentEnrolledModel(a) && !isAgentEnrolledModel(b)) return false;
  const baseA = extractBaseModelId(a);
  const baseB = extractBaseModelId(b);
  if (!baseA || !baseB) return false;
  if (baseA.toLowerCase() === baseB.toLowerCase()) return true;
  const slugA = canonicalizeModelSlug(baseA);
  const slugB = canonicalizeModelSlug(baseB);
  return Boolean(slugA && slugB && slugA === slugB);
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

/** A manually selected base can omit the deployment's AWQ suffix. Only
 * accept an exact request echo, never infer a model or rebind a request. */
export function matchesAwqDeployment(
  binding: ModelBinding | undefined,
  referenceId: string | null | undefined,
  reported: string,
  models: readonly BindableModel[] = []
): boolean {
  if (!binding || binding.source !== "manual" || !referenceId ||
      binding.claimedModelId !== referenceId) return false;
  const request = binding.requestModelId.trim().toLowerCase();
  if (reported.trim().toLowerCase() !== request || !request.endsWith("-awq")) return false;
  const base = request.slice(0, -4);
  const canonical = referenceId.toLowerCase();
  if (!base || (base !== canonical && base !== canonical.split("/").pop())) return false;
  // An explicit entry or an ambiguous short name takes precedence over suffix handling.
  const direct = matchReferenceModel(models, request);
  if (direct && direct.model.id !== referenceId) return false;
  return !models.some(m => m.id !== referenceId &&
    [m.id, ...(m.aliases ?? [])].some(name => {
      const id = name.trim().toLowerCase();
      return id === base || id.split("/").pop() === base;
    }));
}

/** Identity used for GPT references only. Never rewrite the outgoing API model. */
export function gptReferenceId(id: string): string | null {
  const token = id.trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^(?:openai\/)?gpt-\d[\w.-]*$/.test(token)) return null;
  return token.replace(/-(?:base|pro)(?=$|-(?:20\d{6}|20\d{2}-\d{2}-\d{2})$)/, "");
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

function matchModelSubset<T extends BindableModel>(
  models: readonly T[],
  q: string,
  originalQuery: string,
  allowAgentBaseMatch: boolean
): { model: T; source: Exclude<ModelBindingSource, "manual" | "none">; matchedAlias?: string } | null {
  const mappedCanonical = KNOWN_API_MODEL_ALIASES[q];
  if (mappedCanonical) {
    const found = models.find((m) => m.id.toLowerCase() === mappedCanonical);
    if (found) return { model: found, source: "alias", matchedAlias: originalQuery };
  }
  for (const m of models) {
    const hit = m.aliases?.find((a) => a.toLowerCase() === q);
    if (hit) return { model: m, source: "alias", matchedAlias: hit };
  }
  const qShort = q.includes("/") ? q.split("/").pop()! : q;
  const qNorm = normalizeModelToken(q);
  for (const m of models) {
    const matchId = allowAgentBaseMatch ? extractBaseModelId(m).toLowerCase() : m.id.toLowerCase();
    const idShort = matchId.includes("/") ? matchId.split("/").pop()! : matchId;
    if (matchId === q || idShort === qShort || normalizeModelToken(matchId) === qNorm) {
      return { model: m, source: "normalized" };
    }
    const hit = m.aliases?.find((a) => normalizeModelToken(a) === qNorm);
    if (hit) return { model: m, source: "normalized", matchedAlias: hit };
  }
  const gpt = gptReferenceId(qNorm);
  if (gpt) {
    const base = gpt.replace(/^openai\//, "");
    const found = models.find((m) => {
      const id = allowAgentBaseMatch ? extractBaseModelId(m) : m.id;
      return gptReferenceId(id)?.replace(/^openai\//, "") === base;
    });
    if (found) return { model: found, source: "normalized", matchedAlias: originalQuery };
  }
  const qVer = normalizeVersionToken(q);
  if (qVer) {
    for (const m of models) {
      const matchId = allowAgentBaseMatch ? extractBaseModelId(m) : m.id;
      if (normalizeVersionToken(matchId) === qVer) {
        return { model: m, source: "normalized", matchedAlias: originalQuery };
      }
      const hit = m.aliases?.find((a) => normalizeVersionToken(a) === qVer);
      if (hit) return { model: m, source: "normalized", matchedAlias: hit };
    }
  }
  return null;
}

/**
 * Match a free-form model name against library IDs and aliases (exact → known API alias → alias → normalized → version-normalized).
 * Exact ID matches include subagent-enrolled `@agent:` IDs; non-exact matching always prefers raw-API
 * baselines first so `@agent:` clusters never hijack default bare-API model binding, falling back to
 * agent-enrolled entries only when no raw-API baseline exists for that model.
 */
export function matchReferenceModel<T extends BindableModel>(
  models: readonly T[],
  query: string
): { model: T; source: Exclude<ModelBindingSource, "manual" | "none">; matchedAlias?: string } | null {
  const originalQuery = query.trim();
  const q = originalQuery.toLowerCase();
  if (!q) return null;

  for (const m of models) {
    if (m.id.toLowerCase() === q) return { model: m, source: "exact" };
  }

  const rawApiModels = models.filter((m) => !isAgentEnrolledModel(m));
  const rawHit = matchModelSubset(rawApiModels, q, originalQuery, false);
  if (rawHit) return rawHit;

  const agentModels = models.filter((m) => isAgentEnrolledModel(m));
  if (agentModels.length > 0) {
    const agentHit = matchModelSubset(agentModels, q, originalQuery, true);
    if (agentHit) return agentHit;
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
  return gptReferenceId(slug) ?? slug;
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

  // Exempt dated DeepSeek V4 / V4.1 snapshots (e.g. -0731, -0813, -1017) ONLY when
  // both sides belong to the exact same DeepSeek series (V4 <-> V4 or V4.1 <-> V4.1),
  // at least one side carries a date suffix, and neither tier nor explicit date suffixes conflict.
  const claimDs = resolveDeepSeekV4SeriesInfo(options?.claimedRefId, claimTrim);
  const repDs = parseDeepSeekV4SeriesInfo(repTrim);
  if (
    claimDs &&
    repDs &&
    claimDs.series === repDs.series &&
    (claimDs.dateSuffix !== null || repDs.dateSuffix !== null) &&
    areDeepSeekDateSuffixesCompatible(claimDs.dateSuffix, repDs.dateSuffix) &&
    (claimDs.tier === null || repDs.tier === null || claimDs.tier === repDs.tier)
  ) {
    return true;
  }

  // Official DeepSeek API & relays commonly return the rolling unversioned alias `deepseek-flash`
  // for DeepSeek V4 / V4.1 Flash endpoints (including dated snapshots like `-1017` / `-0731`).
  // Exempt `deepseek-flash` ONLY when paired with a DeepSeek Flash model (never non-DeepSeek or Pro).
  const isBareDeepSeekFlash = (raw: string | null | undefined): boolean =>
    Boolean(raw && canonicalizeModelSlug(raw) === "deepseek-flash");
  if (
    (claimDs?.tier === "flash" && isBareDeepSeekFlash(repTrim)) ||
    (repDs?.tier === "flash" &&
      (isBareDeepSeekFlash(claimTrim) || isBareDeepSeekFlash(options?.claimedRefId)))
  ) {
    return true;
  }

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
      const claim = gptReferenceId(claimCanonical) ?? claimCanonical.toLowerCase();
      const reported = gptReferenceId(repHit.model.id) ?? repHit.model.id.toLowerCase();
      return reported === claim;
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

interface DeepSeekV4SeriesInfo {
  series: "v4" | "v4.1";
  tier: string | null;
  dateSuffix: string | null;
}

const DEEPSEEK_V4_DATE_SUFFIX_RE =
  /[-_]((?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/;

function areDeepSeekDateSuffixesCompatible(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  if (a === b) return true;
  if (a.length === 4 && b.length === 8 && b.endsWith(a)) return true;
  if (b.length === 4 && a.length === 8 && a.endsWith(b)) return true;
  return false;
}

function parseDeepSeekV4SeriesInfo(
  modelId: string | null | undefined
): DeepSeekV4SeriesInfo | null {
  if (!modelId) return null;
  const raw = modelId.trim().toLowerCase();
  if (!raw || !raw.includes("deepseek")) return null;
  let slug = raw.replace(/^@cf\/[^/]+\//, "");
  if (slug.includes("/")) {
    slug = slug.split("/").pop()!;
  }
  slug = slug.replace(/^(?:gw|or|s3|cf)-/, "");

  let series: "v4" | "v4.1";
  if (/(?:^|[/._ -])v4[._-]1(?=$|[/._ -])/.test(slug)) {
    series = "v4.1";
  } else if (/(?:^|[/._ -])v4(?=$|[/ _-])/.test(slug)) {
    series = "v4";
  } else {
    return null;
  }

  const dateMatch = DEEPSEEK_V4_DATE_SUFFIX_RE.exec(slug);
  const dateSuffix = dateMatch ? dateMatch[1] : null;
  const base = dateMatch ? slug.slice(0, dateMatch.index) : slug;

  const tierMatch = /(?:^|[-_.])(flash|pro|lite|mini|max|coder|distill)(?=$|[-_.])/.exec(base);
  const tier = tierMatch ? tierMatch[1] : null;

  return { series, tier, dateSuffix };
}

function resolveDeepSeekV4SeriesInfo(
  claimedRefId: string | null | undefined,
  claimedModel: string
): DeepSeekV4SeriesInfo | null {
  const hasRefId = Boolean(claimedRefId && claimedRefId.trim());
  const refInfo = parseDeepSeekV4SeriesInfo(claimedRefId);
  const rawInfo = parseDeepSeekV4SeriesInfo(claimedModel);
  if (hasRefId) {
    if (!refInfo) return null;
    if (refInfo.dateSuffix) return refInfo;
    if (
      rawInfo &&
      rawInfo.series === refInfo.series &&
      rawInfo.dateSuffix &&
      (rawInfo.tier === null || refInfo.tier === null || rawInfo.tier === refInfo.tier)
    ) {
      return rawInfo;
    }
    return refInfo;
  }
  return rawInfo;
}

/** True when the model ID belongs to the DeepSeek V4 or V4.1 series (rolling or dated snapshots). */
export function isDeepSeekV4FamilyModel(modelId: string | null | undefined): boolean {
  return parseDeepSeekV4SeriesInfo(modelId) !== null;
}

const DEEPSEEK_V41_FLASH_SLUGS = new Set([
  "deepseek-v4.1-flash",
  "deepseek-v4.1-flash-1017",
  "deepseek-v4.1-flash-1214",
]);

/** True when the bound model is one of the DeepSeek V4.1 Flash post-training variants. */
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
