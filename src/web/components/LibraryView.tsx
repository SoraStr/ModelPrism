import React, { useMemo, useState } from "react";
import type { Locale } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { LibraryModelSummary } from "../types.js";
import {
  formatGroupAgentSummary,
  formatReleaseShortDate,
  groupLibraryModelsByBase,
  hasMergedGptTiers,
  pickGroupClickTarget,
  RECENT_MODELS_LIMIT,
  selectRecentModelGroups,
  variantMatchesQuery,
  type LibraryModelGroup,
} from "../utils/libraryGroups.js";
import { Select } from "./Select.js";
import { VendorIcon } from "./shared/BrandIcons.js";
import { ColophonFooter } from "./shared/FormControls.js";
import { SpectrumRibbon } from "./shared/SpectrumRibbon.js";

interface LibraryViewProps {
  models: readonly LibraryModelSummary[];
  locale: Locale;
  strings: WebStrings;
  onSelectModel: (id: string) => void;
  onVerifyModel?: (id: string) => void;
  onOpenEnroll: () => void;
}

type SortKey = "name" | "cells" | "points";

const PRIORITY_VENDORS = [
  "openai",
  "anthropic",
  "google",
  "meta",
  "deepseek",
  "qwen",
  "xai",
  "minimax",
  "zhipu",
  "moonshot",
  "mistral",
  "nvidia",
  "tencent",
  "xiaomi",
  "bytedance",
] as const;

function canonicalVendorKey(m: LibraryModelSummary): string {
  const v = m.vendor.toLowerCase();
  if (
    v === "alibaba" ||
    v === "qwen" ||
    m.family.toLowerCase().includes("qwen") ||
    m.id.toLowerCase().includes("qwen")
  ) {
    return "qwen";
  }
  return v;
}

function vendorDisplayLabel(key: string, locale: Locale): string {
  switch (key) {
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    case "google":
      return "Google";
    case "meta":
      return "Meta";
    case "deepseek":
      return "DeepSeek";
    case "qwen":
      return "Qwen";
    case "xai":
      return "xAI";
    case "minimax":
      return "MiniMax";
    case "zhipu":
      return locale === "zh-CN" ? "GLM / 智谱" : "GLM / Zhipu";
    case "moonshot":
      return locale === "zh-CN" ? "Kimi / 月之暗面" : "Kimi / Moonshot";
    case "mistral":
      return "Mistral";
    case "nvidia":
      return "NVIDIA";
    case "tencent":
      return locale === "zh-CN" ? "Tencent 混元" : "Tencent";
    case "xiaomi":
      return "Xiaomi";
    case "bytedance":
      return "ByteDance";
    case "thinkingmachines":
      return "Thinking Machines";
    case "upstage":
      return "Upstage";
    case "inclusionai":
      return "InclusionAI";
    case "meituan":
      return locale === "zh-CN" ? "Meituan 美团" : "Meituan";
    case "chinatelecom":
      return locale === "zh-CN" ? "中国电信 / 星辰" : "China Telecom / TeleAI";
    case "nex-agi":
      return "Nex-AGI";
    default:
      return key
        .split("-")
        .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
        .join(" ");
  }
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  models,
  locale,
  strings,
  onSelectModel,
  onOpenEnroll,
}) => {
  const [search, setSearch] = useState("");
  const [vendor, setVendor] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortKey>("name");

  const allGroups = useMemo(() => groupLibraryModelsByBase(models), [models]);
  const recentGroups = useMemo(
    () => selectRecentModelGroups(allGroups, RECENT_MODELS_LIMIT),
    [allGroups]
  );

  const { vendorPills, prominentSet } = useMemo(() => {
    const counts = new Map<string, number>();
    let customCount = 0;

    for (const g of allGroups) {
      if (g.hasCustom) customCount += 1;
      const vk = canonicalVendorKey(g.primary);
      counts.set(vk, (counts.get(vk) ?? 0) + 1);
    }

    const prominent: string[] = [];
    const seen = new Set<string>();

    for (const vk of PRIORITY_VENDORS) {
      if ((counts.get(vk) ?? 0) > 0) {
        prominent.push(vk);
        seen.add(vk);
      }
    }

    const extraVendors = Array.from(counts.entries())
      .filter(([vk, cnt]) => !seen.has(vk) && cnt >= 4)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([vk]) => vk);

    for (const vk of extraVendors) {
      prominent.push(vk);
      seen.add(vk);
    }

    let otherCount = 0;
    for (const [vk, cnt] of counts.entries()) {
      if (!seen.has(vk)) otherCount += cnt;
    }

    const pills: { id: string; label: string }[] = [
      { id: "all", label: `${strings.library.allVendors} (${allGroups.length})` },
      ...prominent.map((vk) => ({
        id: vk,
        label: `${vendorDisplayLabel(vk, locale)} (${counts.get(vk) ?? 0})`,
      })),
    ];

    if (otherCount > 0) {
      pills.push({
        id: "other",
        label: `${strings.library.otherVendors} (${otherCount})`,
      });
    }

    pills.push({
      id: "custom",
      label:
        customCount > 0
          ? `${strings.library.myBaselines} (${customCount})`
          : strings.library.myBaselines,
    });

    return { vendorPills: pills, prominentSet: seen };
  }, [allGroups, locale, strings.library]);

  const groupedVendors = useMemo(() => {
    const q = search.trim().toLowerCase();

    const sortList = (list: LibraryModelGroup[]) => {
      if (sortBy === "cells") {
        return [...list].sort(
          (a, b) => b.maxCellCount - a.maxCellCount || a.baseModelId.localeCompare(b.baseModelId)
        );
      }
      if (sortBy === "points") {
        return [...list].sort(
          (a, b) => b.maxTotalPoints - a.maxTotalPoints || a.baseModelId.localeCompare(b.baseModelId)
        );
      }
      return [...list].sort((a, b) => a.baseModelId.localeCompare(b.baseModelId));
    };

    const filtered = allGroups.filter((g) => {
      const vk = canonicalVendorKey(g.primary);
      if (vendor === "custom") {
        if (!g.hasCustom) return false;
      } else if (vendor === "other") {
        if (prominentSet.has(vk)) return false;
      } else if (vendor !== "all") {
        if (vk !== vendor) return false;
      }

      if (!q) return true;
      const vendorLabelLower = vendorDisplayLabel(vk, locale).toLowerCase();
      return g.variants.some((v) => variantMatchesQuery(v, q, vendorLabelLower));
    });

    const groups = new Map<string, LibraryModelGroup[]>();
    for (const g of filtered) {
      const vk = canonicalVendorKey(g.primary);
      const arr = groups.get(vk) ?? [];
      arr.push(g);
      groups.set(vk, arr);
    }

    return [...groups.entries()]
      .sort((a, b) => {
        const ia = PRIORITY_VENDORS.indexOf(a[0] as (typeof PRIORITY_VENDORS)[number]);
        const ib = PRIORITY_VENDORS.indexOf(b[0] as (typeof PRIORITY_VENDORS)[number]);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return b[1].length - a[1].length || a[0].localeCompare(b[0]);
      })
      .map(([vk, list]) => ({
        vendorKey: vk,
        vendorTitle: vendorDisplayLabel(vk, locale),
        items: sortList(list),
      }));
  }, [allGroups, search, vendor, sortBy, prominentSet, locale]);

  return (
    <div className="canvas-wide">
      <div className="lib-toolbar">
        <div className="lib-top">
          <div>
            <h1>{strings.library.heroTitle}</h1>
            <p>{strings.library.heroDesc}</p>
          </div>

          <div className="lib-controls">
            <input
              type="search"
              className="in"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={strings.library.searchPlaceholder}
              aria-label={strings.library.searchPlaceholder}
            />

            <Select
              value={sortBy}
              ariaLabel={strings.library.sortLabel}
              onChange={(v) => setSortBy(v as SortKey)}
              options={[
                { value: "name", label: strings.library.sortLabel + ": " + strings.library.sortName },
                { value: "cells", label: strings.library.sortLabel + ": " + strings.library.sortCells },
                { value: "points", label: strings.library.sortLabel + ": " + strings.library.sortPoints },
              ]}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />

            <button
              type="button"
              className="btn primary"
              onClick={onOpenEnroll}
            >
              {strings.library.enrollBtn}
            </button>
          </div>
        </div>

        <div
          className="lib-pills"
          role="group"
          aria-label={locale === "zh-CN" ? "厂商筛选" : "Vendor filter"}
        >
          {vendorPills.map((p) => (
            <button
              key={p.id}
              type="button"
              className="pill-filter"
              aria-pressed={vendor === p.id}
              onClick={() => setVendor(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="lib-subbar">
        <ul className="lib-legend">
          <li>
            <span className="lib-legend-ribbon" aria-hidden="true" />
            {strings.library.legendSwatches}
          </li>
          <li>
            <span className="n">12c  480p</span>
            {strings.library.legendCounts}
          </li>
        </ul>

        {recentGroups.length > 0 && (
          <div
            className="lib-recent"
            role="group"
            aria-label={strings.library.newModels}
          >
            <span className="lib-recent-label">
              <span className="lib-recent-dot" aria-hidden="true" />
              {strings.library.newModels}
            </span>
            <div className="lib-recent-pills">
              {recentGroups.map((g) => {
                const m = g.primary;
                const shortName = m.displayNameZh
                  ? locale === "zh-CN"
                    ? m.displayNameZh
                    : m.displayName
                  : g.baseModelId.includes("/")
                    ? g.baseModelId.split("/").slice(1).join("/")
                    : g.baseModelId;
                const primaryHx =
                  m.signatureSwatches[0] && /^#[0-9A-Fa-f]{6}$/.test(m.signatureSwatches[0])
                    ? m.signatureSwatches[0]
                    : undefined;
                const shortDate = formatReleaseShortDate(g.releasedAt);
                return (
                  <button
                    key={`recent-${g.baseKey}`}
                    type="button"
                    className="lib-recent-pill"
                    data-model-id={m.id}
                    title={
                      shortDate
                        ? `${g.baseModelId} (${g.releasedAt?.slice(0, 10)})`
                        : g.baseModelId
                    }
                    onClick={() => onSelectModel(m.id)}
                  >
                    <span
                      className="lib-recent-swatch"
                      aria-hidden="true"
                      style={{ backgroundColor: primaryHx ?? "var(--hatch)" }}
                    />
                    <span className="lib-recent-id">{shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {groupedVendors.length === 0 ? (
        <div className="idle-note lib-empty">
          <p>{strings.library.emptyState}</p>
          {(search.trim() !== "" || vendor !== "all") && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSearch("");
                setVendor("all");
              }}
            >
              {strings.library.resetFilters}
            </button>
          )}
        </div>
      ) : (
        groupedVendors.map((grp) => (
          <section key={grp.vendorKey} className="vg">
            <h3 className="vg-h">
              <span className="vg-title-l">
                <VendorIcon vendor={grp.vendorKey} size={17} />
                <span>{grp.vendorTitle}</span>
              </span>
              <span>{grp.items.length}</span>
            </h3>

            <div className="vg-list">
              {grp.items.map((g) => {
                const m = g.primary;
                const qLower = search.trim().toLowerCase();
                const vendorLabelLower = grp.vendorTitle.toLowerCase();
                const clickTargetId = pickGroupClickTarget(g, qLower, vendor, vendorLabelLower);
                const agentSummary = formatGroupAgentSummary(g, locale);
                const [vp, ...rest] = g.baseModelId.split("/");
                const hasPrefix = rest.length > 0;
                const shortName = m.displayNameZh
                  ? locale === "zh-CN"
                    ? m.displayNameZh
                    : m.displayName
                  : hasPrefix
                    ? rest.join("/")
                    : vp;
                const sourceBadge = m.sourceLabel?.[locale] ?? m.sourceLabel?.["en-US"] ?? null;
                const titleText = agentSummary
                  ? `${g.baseModelId} (${agentSummary.tooltip})`
                  : g.baseModelId;
                const ribbonHexes =
                  m.spectrumRibbon && m.spectrumRibbon.length > 0
                    ? m.spectrumRibbon
                    : m.signatureSwatches;
                return (
                  <button
                    key={g.baseKey}
                    type="button"
                    className="lm"
                    data-model-id={clickTargetId}
                    onClick={() => onSelectModel(clickTargetId)}
                  >
                    <span className="lm-id-col">
                      <span className="id" title={titleText}>
                        {shortName}
                      </span>
                      {hasPrefix && <code className="lm-subid">{g.baseModelId}</code>}
                    </span>

                    <span className="lm-ribbon-col">
                      <SpectrumRibbon
                        hexes={ribbonHexes}
                        size="md"
                        tipPrefix={g.baseModelId}
                      />
                    </span>

                    <span className="lm-meta">
                      <span className="n">
                        {m.cellCount}c
                        {m.totalPoints ? `  ${m.totalPoints}p` : ""}
                      </span>
                      {hasMergedGptTiers(m) && <span className="lm-tag">Base / Pro</span>}
                      {sourceBadge && <span className="lm-tag">{sourceBadge}</span>}
                      {g.hasImplicitCanary && (
                        <span className="lm-tag" title={strings.library.canaryBadge}>
                          {locale === "zh-CN" ? "伪装" : "Stealth"}
                        </span>
                      )}
                      {g.hasCotProfile && (
                        <span className="lm-tag is-accent" title={strings.library.dualThinkingBadge}>
                          {locale === "zh-CN" ? "思考" : "Think"}
                        </span>
                      )}
                      {agentSummary && (
                        <span
                          className="lm-tag is-agent"
                          title={agentSummary.tooltip}
                        >
                          {agentSummary.badge}
                        </span>
                      )}
                      {g.hasCustom && (
                        <span className="lm-tag" title={strings.library.customBadge}>
                          {strings.library.customBadge}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}

      <ColophonFooter strings={strings} />
    </div>
  );
};
