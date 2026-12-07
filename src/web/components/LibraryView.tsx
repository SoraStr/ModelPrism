import React, { useMemo, useState } from "react";
import {
  formatAgentEnrollmentBadge,
  formatModelDisplayLabel,
  parseAgentDisplayParts,
} from "../../core/i18n.js";
import type { Locale } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { LibraryModelSummary } from "../types.js";
import { Select } from "./Select.js";
import { ColophonFooter } from "./shared/FormControls.js";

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

  const { vendorPills, prominentSet } = useMemo(() => {
    const counts = new Map<string, number>();
    let customCount = 0;

    for (const m of models) {
      if (m.isCustom) customCount += 1;
      const vk = canonicalVendorKey(m);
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
      { id: "all", label: `${strings.library.allVendors} (${models.length})` },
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
  }, [models, locale, strings.library]);

  const groupedVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = models.filter((m) => {
      if (vendor === "custom") {
        if (!m.isCustom) return false;
      } else if (vendor === "other") {
        if (prominentSet.has(canonicalVendorKey(m))) return false;
      } else if (vendor !== "all") {
        if (canonicalVendorKey(m) !== vendor) return false;
      }

      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        m.vendor.toLowerCase().includes(q) ||
        vendorDisplayLabel(canonicalVendorKey(m), locale).toLowerCase().includes(q) ||
        m.aliases.some((a) => a.toLowerCase().includes(q)) ||
        Boolean(m.agentEnrollment?.agentName.toLowerCase().includes(q)) ||
        Boolean(m.agentEnrollment?.subscriptionTier.toLowerCase().includes(q)) ||
        Boolean(m.agentEnrollment?.reasoningEffort?.toLowerCase().includes(q))
      );
    });

    const sortList = (list: LibraryModelSummary[]) => {
      if (sortBy === "cells") {
        return [...list].sort((a, b) => b.cellCount - a.cellCount || a.id.localeCompare(b.id));
      }
      if (sortBy === "points") {
        return [...list].sort(
          (a, b) => (b.totalPoints ?? 0) - (a.totalPoints ?? 0) || a.id.localeCompare(b.id)
        );
      }
      return [...list].sort((a, b) => a.id.localeCompare(b.id));
    };

    const groups = new Map<string, LibraryModelSummary[]>();
    for (const m of filtered) {
      const vk = canonicalVendorKey(m);
      const arr = groups.get(vk) ?? [];
      arr.push(m);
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
  }, [models, search, vendor, sortBy, prominentSet, locale]);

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

      <ul className="lib-legend">
        <li>
          <span className="sig" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <i key={i} style={{ backgroundColor: "var(--hatch)" }} />
            ))}
          </span>
          {strings.library.legendSwatches}
        </li>
        <li>
          <span className="n">12c  480p</span>
          {strings.library.legendCounts}
        </li>
      </ul>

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
              <span>{grp.vendorTitle}</span>
              <span>{grp.items.length}</span>
            </h3>

            <div className="vg-list">
              {grp.items.map((m) => {
                const displayParts = parseAgentDisplayParts(m.id, m.agentEnrollment);
                const displayLabel = formatModelDisplayLabel(m.id, m.agentEnrollment);
                const [vp, ...rest] = displayParts.baseModelId.split("/");
                const hasPrefix = rest.length > 0;
                const shortName = hasPrefix ? rest.join("/") : vp;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="lm"
                    data-model-id={m.id}
                    onClick={() => onSelectModel(m.id)}
                  >
                    <span className="sig" aria-hidden="true">
                      {Array.from({ length: 6 }).map((_, idx) => {
                        const rawHx = m.signatureSwatches[idx];
                        const hx = rawHx && /^#[0-9A-Fa-f]{6}$/.test(rawHx) ? rawHx : undefined;
                        return (
                          <i
                            key={`${m.id}-sw-${idx}`}
                            style={{ backgroundColor: hx ?? "var(--hatch)" }}
                            data-hex={hx}
                            data-tip={displayLabel}
                          />
                        );
                      })}
                    </span>

                    <span className="id" title={displayLabel}>
                      {hasPrefix && <span className="vp">{vp}/</span>}
                      {shortName}
                    </span>

                    <span className="lm-meta">
                      <span className="n">
                        {m.cellCount}c
                        {m.totalPoints ? `  ${m.totalPoints}p` : ""}
                      </span>
                      {m.hasImplicitCanary && (
                        <span className="lm-tag" title={strings.library.canaryBadge}>
                          {locale === "zh-CN" ? "伪装" : "Stealth"}
                        </span>
                      )}
                      {m.hasCotProfile && (
                        <span className="lm-tag is-accent" title={strings.library.dualThinkingBadge}>
                          {locale === "zh-CN" ? "思考" : "Think"}
                        </span>
                      )}
                      {m.agentEnrollment && (
                        <span
                          className="lm-tag is-agent"
                          title={formatAgentEnrollmentBadge(m.agentEnrollment, locale)}
                        >
                          {displayParts.agentShort ?? "Agent"}
                        </span>
                      )}
                      {m.isCustom && (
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
