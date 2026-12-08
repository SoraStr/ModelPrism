import { formatAgentEnrollmentBadge, parseAgentDisplayParts } from "../../core/i18n.js";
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
  /** Max cellCount & totalPoints across variants (used when sorting by cells/points). */
  maxCellCount: number;
  maxTotalPoints: number;
}

function getBaseModelId(
  id: string,
  enrollment?: AgentEnrollmentMeta
): string {
  return parseAgentDisplayParts(id, enrollment).baseModelId;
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
    groups.push({
      baseKey,
      baseModelId,
      primary,
      variants,
      agentVariants,
      hasImplicitCanary: variants.some((v) => v.hasImplicitCanary),
      hasCotProfile: variants.some((v) => v.hasCotProfile),
      hasCustom: variants.some((v) => Boolean(v.isCustom)),
      maxCellCount: Math.max(...variants.map((v) => v.cellCount)),
      maxTotalPoints: Math.max(...variants.map((v) => v.totalPoints ?? 0)),
    });
  }

  return groups;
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
