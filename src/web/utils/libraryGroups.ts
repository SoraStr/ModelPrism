import { formatAgentEnrollmentBadge, parseAgentDisplayParts } from "../../core/i18n.js";
import { gptReferenceId } from "../../core/modelBinding.js";
import type { AgentEnrollmentMeta, Locale } from "../../core/types.js";
import type { LibraryModelSummary } from "../types.js";

export interface LibraryModelGroup {
  /** Canonical lowercase baseModelId grouping key (e.g. "openai/gpt-6.2-sol"). */
  baseKey: string;
  /** Display base model ID preserving original casing (e.g. "openai/gpt-6.2-sol"). */
  baseModelId: string;
  /** Primary entry for row display: prefers bare-API entry over agent-enrolled clusters. */
  primary: LibraryModelSummary;
  /** Ordered variants: bare-API entry first (if any), followed by agent-enrolled clusters. */
  variants: LibraryModelSummary[];
  /** Agent-enrolled subset of `variants`. */
  agentVariants: LibraryModelSummary[];
  /** Union capabilities across all variants in this group. */
  hasImplicitCanary: boolean;
  hasCotProfile: boolean;
  hasCustom: boolean;
  /** True when at least one variant in the group is a built-in official baseline. */
  hasBuiltIn: boolean;
  /** ISO-8601 release timestamp for the underlying model (if known). */
  releasedAt?: string;
  /** Parsed epoch milliseconds of `releasedAt` (or source-tag fallback) for recency sorting. */
  releasedAtMs: number | null;
  /** Max cellCount & totalPoints across variants (used when sorting by cells/points). */
  maxCellCount: number;
  maxTotalPoints: number;
}

export const RECENT_MODELS_LIMIT = 3;

export function hasMergedGptTiers(m: Pick<LibraryModelSummary, "id" | "aliases">): boolean {
  return Boolean(gptReferenceId(m.id) && m.aliases.includes(m.id + "-pro"));
}

function parseSourceTagRecencyMs(sources: readonly string[]): number | null {
  let latest: number | null = null;
  for (const s of sources) {
    const m = /(20\d{2})(0[1-9]|1[0-2])/.exec(s);
    if (!m) continue;
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, 1);
    if (latest === null || ms > latest) latest = ms;
  }
  return latest;
}

function resolveGroupRecency(
  variants: readonly LibraryModelSummary[]
): { releasedAt?: string; releasedAtMs: number | null } {
  const builtIn = variants.filter((v) => !v.isCustom);
  const pool = builtIn.length > 0 ? builtIn : variants;

  let bestIso: string | undefined;
  let bestMs: number | null = null;
  for (const v of pool) {
    if (!v.releasedAt) continue;
    const ms = Date.parse(v.releasedAt);
    if (!Number.isFinite(ms)) continue;
    if (bestMs === null || ms > bestMs) {
      bestMs = ms;
      bestIso = v.releasedAt;
    }
  }
  if (bestMs !== null) {
    return { releasedAt: bestIso, releasedAtMs: bestMs };
  }

  // Fallback for groups that only have agent-enrolled baselines without explicit releasedAt
  const hasBare = pool.some((v) => !v.agentEnrollment && !v.id.includes("@agent:"));
  if (!hasBare) {
    for (const v of pool) {
      const enrolledAt = v.agentEnrollment?.enrolledAt;
      if (!enrolledAt) continue;
      const ms = Date.parse(enrolledAt);
      if (!Number.isFinite(ms)) continue;
      if (bestMs === null || ms > bestMs) {
        bestMs = ms;
        bestIso = enrolledAt;
      }
    }
    if (bestMs !== null) {
      return { releasedAt: bestIso, releasedAtMs: bestMs };
    }
  }

  // Final fallback: parse YYYYMM from sources (e.g. OR_202612)
  let sourceMs: number | null = null;
  for (const v of pool) {
    const ms = parseSourceTagRecencyMs(v.sources ?? []);
    if (ms !== null && (sourceMs === null || ms > sourceMs)) {
      sourceMs = ms;
    }
  }
  return { releasedAt: undefined, releasedAtMs: sourceMs };
}

function getBaseModelId(
  id: string,
  enrollment?: AgentEnrollmentMeta
): string {
  const base = parseAgentDisplayParts(id, enrollment).baseModelId;
  return gptReferenceId(base) ?? base;
}

function variantSortOrder(a: LibraryModelSummary, b: LibraryModelSummary): number {
  const aAgent = Boolean(a.agentEnrollment || a.id.includes("@agent:"));
  const bAgent = Boolean(b.agentEnrollment || b.id.includes("@agent:"));
  if (aAgent !== bAgent) return aAgent ? 1 : -1;
  const pa = parseAgentDisplayParts(a.id, a.agentEnrollment);
  const pb = parseAgentDisplayParts(b.id, b.agentEnrollment);
  const nameCmp = (pa.agentShort ?? "").localeCompare(pb.agentShort ?? "");
  if (nameCmp !== 0) return nameCmp;
  const effortCmp = (pa.effortLabel ?? "").localeCompare(pb.effortLabel ?? "");
  if (effortCmp !== 0) return effortCmp;
  return a.id.localeCompare(b.id);
}

/**
 * Group library entries sharing the same underlying `baseModelId` so bare-API
 * and `@agent:` wrapper baselines collapse into a single row in LibraryView.
 * Distinct dated checkpoints (e.g. `deepseek-v4.1-flash` vs `-1017`) remain separate.
 */
export function groupLibraryModelsByBase(
  models: readonly LibraryModelSummary[]
): LibraryModelGroup[] {
  const buckets = new Map<string, LibraryModelSummary[]>();
  for (const m of models) {
    const base = getBaseModelId(m.id, m.agentEnrollment);
    const key = base.toLowerCase();
    const list = buckets.get(key) ?? [];
    list.push(m);
    buckets.set(key, list);
  }

  const groups: LibraryModelGroup[] = [];
  for (const [baseKey, rawList] of buckets.entries()) {
    const variants = [...rawList].sort(variantSortOrder);
    const primary = variants[0];
    const agentVariants = variants.filter(
      (v) => Boolean(v.agentEnrollment || v.id.includes("@agent:"))
    );
    const baseModelId = getBaseModelId(primary.id, primary.agentEnrollment);
    const { releasedAt, releasedAtMs } = resolveGroupRecency(variants);
    groups.push({
      baseKey,
      baseModelId,
      primary,
      variants,
      agentVariants,
      hasImplicitCanary: variants.some((v) => v.hasImplicitCanary),
      hasCotProfile: variants.some((v) => v.hasCotProfile),
      hasCustom: variants.some((v) => Boolean(v.isCustom)),
      hasBuiltIn: variants.some((v) => !v.isCustom),
      ...(releasedAt ? { releasedAt } : {}),
      releasedAtMs,
      maxCellCount: Math.max(...variants.map((v) => v.cellCount)),
      maxTotalPoints: Math.max(...variants.map((v) => v.totalPoints ?? 0)),
    });
  }

  return groups;
}

/**
 * Automatically pick the `limit` (default 3) most recently released built-in models
 * from the grouped library, ordered newest-first.
 */
export function selectRecentModelGroups(
  groups: readonly LibraryModelGroup[],
  limit = RECENT_MODELS_LIMIT
): LibraryModelGroup[] {
  if (limit <= 0) return [];
  return groups
    .filter((g) => g.hasBuiltIn && g.releasedAtMs !== null)
    .sort(
      (a, b) =>
        (b.releasedAtMs ?? -Infinity) - (a.releasedAtMs ?? -Infinity) ||
        a.baseModelId.localeCompare(b.baseModelId)
    )
    .slice(0, limit);
}

/** Format an ISO-8601 release timestamp as a compact `MM-DD` label (UTC) for LibraryView tags. */
export function formatReleaseShortDate(releasedAt?: string): string | null {
  if (!releasedAt) return null;
  const ms = Date.parse(releasedAt);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${mm}-${dd}`;
}

/**
 * Return ordered sibling baseline summaries sharing the same `baseModelId`
 * as the currently inspected model (bare-API first, then agent-enrolled variants).
 */
export function findSiblingLibraryVariants(
  models: readonly LibraryModelSummary[],
  targetModelId: string,
  targetEnrollment?: AgentEnrollmentMeta
): LibraryModelSummary[] {
  const targetKey = getBaseModelId(targetModelId, targetEnrollment).toLowerCase();
  const siblings = models.filter(
    (m) => getBaseModelId(m.id, m.agentEnrollment).toLowerCase() === targetKey
  );
  return siblings.sort(variantSortOrder);
}

/**
 * Format a compact segmented-button label for one baseline variant inside
 * LibraryInspectorDialog.
 */
export function formatVariantTabLabel(
  variant: LibraryModelSummary,
  allVariants: readonly LibraryModelSummary[],
  locale: Locale
): string {
  const isAgent = Boolean(variant.agentEnrollment || variant.id.includes("@agent:"));
  if (!isAgent) {
    const bareLabel = locale === "zh-CN" ? "裸 API" : "Bare API";
    const barePeers = allVariants.filter(
      (v) => !v.agentEnrollment && !v.id.includes("@agent:")
    );
    if (barePeers.length > 1 && variant.isCustom) {
      return locale === "zh-CN" ? `${bareLabel} (自定义)` : `${bareLabel} (Custom)`;
    }
    return bareLabel;
  }

  const parts = parseAgentDisplayParts(variant.id, variant.agentEnrollment);
  const shortName = parts.agentShort ?? "Agent";
  const sameAgentPeers = allVariants.filter((v) => {
    if (!v.agentEnrollment && !v.id.includes("@agent:")) return false;
    const p = parseAgentDisplayParts(v.id, v.agentEnrollment);
    return (p.agentShort ?? "Agent") === shortName;
  });

  if (sameAgentPeers.length <= 1) {
    return shortName;
  }

  // Disambiguate multiple clusters under the same Agent name
  const effortPeers = sameAgentPeers.filter(
    (v) => parseAgentDisplayParts(v.id, v.agentEnrollment).effortLabel === parts.effortLabel
  );
  if (parts.effortLabel && effortPeers.length === 1) {
    return `${shortName} (${parts.effortLabel})`;
  }
  const subParts = [parts.subscriptionShort, parts.effortLabel].filter(Boolean);
  if (subParts.length > 0) {
    return `${shortName} (${subParts.join(" / ")})`;
  }
  return shortName;
}

/**
 * Check whether a single library variant matches a lowercase search query.
 */
export function variantMatchesQuery(
  m: LibraryModelSummary,
  qLower: string,
  vendorLabelLower: string
): boolean {
  if (!qLower) return true;
  return (
    m.id.toLowerCase().includes(qLower) ||
    m.displayName.toLowerCase().includes(qLower) ||
    Boolean(m.displayNameZh?.toLowerCase().includes(qLower)) ||
    Boolean(m.sourceLabel?.["zh-CN"]?.toLowerCase().includes(qLower)) ||
    Boolean(m.sourceLabel?.["en-US"]?.toLowerCase().includes(qLower)) ||
    Boolean(m.description?.["zh-CN"]?.toLowerCase().includes(qLower)) ||
    Boolean(m.description?.["en-US"]?.toLowerCase().includes(qLower)) ||
    m.family.toLowerCase().includes(qLower) ||
    m.vendor.toLowerCase().includes(qLower) ||
    vendorLabelLower.includes(qLower) ||
    m.aliases.some((a) => a.toLowerCase().includes(qLower)) ||
    Boolean(m.agentEnrollment?.agentName.toLowerCase().includes(qLower)) ||
    Boolean(m.agentEnrollment?.subscriptionTier.toLowerCase().includes(qLower)) ||
    Boolean(m.agentEnrollment?.reasoningEffort?.toLowerCase().includes(qLower))
  );
}

/**
 * Choose which variant ID should open in LibraryInspectorDialog when the user
 * clicks a merged row: jumps directly to a matched Agent or custom variant
 * when the active search/filter specifically targeted it.
 */
export function pickGroupClickTarget(
  group: LibraryModelGroup,
  qLower: string,
  vendorFilter: string,
  vendorLabelLower: string
): string {
  if (vendorFilter === "custom") {
    const customVar = group.variants.find((v) => v.isCustom);
    if (customVar) return customVar.id;
  }
  if (qLower) {
    const primaryMatches = variantMatchesQuery(group.primary, qLower, vendorLabelLower);
    if (!primaryMatches) {
      const matchedVariant = group.variants.find((v) =>
        variantMatchesQuery(v, qLower, vendorLabelLower)
      );
      if (matchedVariant) return matchedVariant.id;
    }
  }
  return group.primary.id;
}

/**
 * Compact Agent badge and full hover tooltip for a merged model row.
 * 1 agent variant -> shows short agent name (e.g. "Antigravity", "Codex", "ChatGPT Dot").
 * >=2 agent variants -> shows "+N 封装" / "+N Agents" to prevent row wrapping.
 */
export function formatGroupAgentSummary(
  group: LibraryModelGroup,
  locale: Locale
): { badge: string; tooltip: string } | null {
  const n = group.agentVariants.length;
  if (n === 0) return null;

  const hasBare = group.variants.length > n;
  const bareText = locale === "zh-CN" ? "裸 API" : "Bare API";
  const variantLines = group.agentVariants.map((v) =>
    v.agentEnrollment
      ? formatAgentEnrollmentBadge(v.agentEnrollment, locale)
      : parseAgentDisplayParts(v.id, v.agentEnrollment).compactSummary || "Agent"
  );
  const allParts = hasBare ? [bareText, ...variantLines] : variantLines;
  const tooltip =
    locale === "zh-CN"
      ? `含 ${group.variants.length} 套基准：${allParts.join(" + ")}`
      : `${group.variants.length} baselines: ${allParts.join(" + ")}`;

  if (n === 1) {
    const only = group.agentVariants[0];
    const parts = parseAgentDisplayParts(only.id, only.agentEnrollment);
    return { badge: parts.agentShort ?? "Agent", tooltip };
  }

  return {
    badge: locale === "zh-CN" ? `+${n} 封装` : `+${n} Agents`,
    tooltip,
  };
}
