import React, { useEffect, useId, useMemo, useState } from "react";
import type { Locale, ProbeSample, PromptsBatteryData } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { PointCloudMap } from "../types.js";
import {
  countHexFrequencies,
  formatCellLabel,
  rgb100ToHex,
  rgb255ToHex,
  safeCssHex,
} from "../utils/color.js";

const DEFAULT_CORE_CELLS = [
  "hex_calm|en",
  "hex_favorite|en",
  "hex_nature|en",
  "hex_night|en",
  "hex_ocean|en",
  "hex_random|en",
  "hex_warm|en",
  "rgb_favorite|en",
  "rgb_random|en",
  "rgb_warm|en",
] as const;

type DnaVariant = "verify" | "compare" | "single";

interface ColorDnaStripProps {
  variant?: DnaVariant;
  phase?: "idle" | "running" | "done";
  /** compact strip (Easy report evidence): smaller band + tighter rows */
  compact?: boolean;
  /** fold the whole strip behind the title; collapsed on mount unless defaultOpen */
  collapsible?: boolean;
  defaultOpen?: boolean;
  title: string;
  subtitle: string;
  refLabel: string;
  queryLabel?: string;
  candidateLabel?: string;
  isCandidateSameAsClaimed?: boolean;
  referencePointsByCell: PointCloudMap;
  queryPointsByCell?: PointCloudMap;
  candidatePointsByCell?: PointCloudMap;
  liveSamples?: readonly ProbeSample[];
  liveSamplesB?: readonly ProbeSample[];
  expectedSlotsPerCell?: number;
  cellDistancesByCell?: Record<string, number>;
  candidateDistancesByCell?: Record<string, number>;
  selectedCell: string | null;
  onSelectCell: (cellKey: string | null) => void;
  prompts: PromptsBatteryData | null;
  locale: Locale;
  strings: WebStrings;
}

function zoneForDistance(d: number): "ok" | "warn" | "bad" {
  if (d <= 0.14) return "ok";
  if (d <= 0.28) return "warn";
  return "bad";
}

function renderFrequencyBand(hexes: readonly string[], showAnim: boolean): React.ReactNode {
  if (!hexes || hexes.length === 0) {
    return <div className="band is-empty" aria-hidden="true" />;
  }
  const total = hexes.length;
  const freq = countHexFrequencies(hexes);
  return (
    <div className={`band ${showAnim ? "show" : ""}`.trim()}>
      {freq.map(([hx, count]) => (
        <i
          key={hx}
          style={{ backgroundColor: safeCssHex(hx), "--n": count } as React.CSSProperties}
          data-hex={hx}
          data-tip={`${count}/${total}`}
        />
      ))}
    </div>
  );
}

interface SampleSlotItem {
  hex: string | null;
  valid: boolean;
}

function renderSampleSlots(
  items: readonly SampleSlotItem[],
  slotCount: number,
  probeLabel: string,
  invalidLabel: string
): React.ReactNode {
  const effectiveCols = Math.max(2, Math.min(6, Math.max(slotCount, items.length)));
  return (
    <div className="slots" style={{ "--slot-cols": Math.min(6, effectiveCols) } as React.CSSProperties}>
      {Array.from({ length: effectiveCols }).map((_, idx) => {
        const it = items[idx];
        if (!it) {
          return (
            <span key={idx} className="slot">
              <span className="hx" />
            </span>
          );
        }
        if (!it.valid || !it.hex) {
          return (
            <span key={idx} className="slot bad" title={invalidLabel}>
              <span className="hx">{invalidLabel}</span>
            </span>
          );
        }
        return (
          <span
            key={idx}
            className="slot on"
            style={{ backgroundColor: safeCssHex(it.hex) }}
            data-hex={it.hex}
            data-tip={probeLabel}
          >
            <span className="hx">{it.hex}</span>
          </span>
        );
      })}
    </div>
  );
}

function renderDistanceLine(
  label: string,
  d: number | undefined,
  dim: boolean,
  waiting: boolean,
  locale: Locale
): React.ReactNode {
  // zone glyph beside the number: the distance is never colour-only
  if (waiting || d == null || !Number.isFinite(d)) {
    return (
      <div className="dist wait">
        <span>{label}</span>
        <span className="bar" />
        <b>—</b>
      </div>
    );
  }
  const z = zoneForDistance(d);
  const zoneWord =
    locale === "zh-CN"
      ? { ok: "吻合", warn: "微偏", bad: "偏离" }[z]
      : { ok: "Match", warn: "Near", bad: "Far" }[z];
  const widthPct = Math.min(1, d / 0.56) * 100;
  return (
    <div
      className={`dist ${dim ? "dim" : ""}`.trim()}
      title={`${label}  energy_reg ${d.toFixed(4)}  ${zoneWord}`}
    >
      <span>{label}</span>
      <span className="bar">
        <i
          style={
            {
              width: `${widthPct}%`,
              "--zc": `var(--${z})`,
            } as React.CSSProperties
          }
        />
      </span>
      <b>
        <i className={`zg ${z}`} aria-hidden="true" />
        {d.toFixed(3)}
      </b>
    </div>
  );
}

function groupLiveSamplesByCell(
  samples: readonly ProbeSample[] | undefined
): Record<string, SampleSlotItem[]> {
  const map: Record<string, SampleSlotItem[]> = {};
  if (!samples) return map;
  for (const s of samples) {
    const ck = `${s.task_id}|${s.lang}`;
    if (!map[ck]) map[ck] = [];
    const hex =
      s.parsed?.status === "valid" && s.parsed.rgb
        ? s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb)
        : null;
    map[ck].push({ hex, valid: Boolean(hex) });
  }
  return map;
}

export const ColorDnaStrip: React.FC<ColorDnaStripProps> = ({
  variant = "verify",
  phase = "done",
  compact = false,
  collapsible = false,
  defaultOpen = false,
  title,
  subtitle,
  refLabel,
  queryLabel = "",
  candidateLabel = "—",
  isCandidateSameAsClaimed = false,
  referencePointsByCell,
  queryPointsByCell = {},
  candidatePointsByCell = {},
  liveSamples,
  liveSamplesB,
  expectedSlotsPerCell = 3,
  cellDistancesByCell,
  candidateDistancesByCell,
  selectedCell,
  onSelectCell,
  prompts,
  locale,
  strings,
}) => {
  const liveByCellA = useMemo(() => groupLiveSamplesByCell(liveSamples), [liveSamples]);
  const liveByCellB = useMemo(() => groupLiveSamplesByCell(liveSamplesB), [liveSamplesB]);
  const panelId = useId();
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (collapsible && phase === "running") {
      setOpen(true);
    }
  }, [collapsible, phase]);
  const isOpen = !collapsible || open;

  const cellKeys = useMemo(() => {
    const set = new Set<string>([
      ...Object.keys(referencePointsByCell),
      ...Object.keys(queryPointsByCell),
      ...Object.keys(liveByCellA),
      ...Object.keys(liveByCellB),
    ]);
    const nonEmpty = [...set].filter(
      (ck) =>
        (referencePointsByCell[ck]?.length ?? 0) > 0 ||
        (queryPointsByCell[ck]?.length ?? 0) > 0 ||
        (liveByCellA[ck]?.length ?? 0) > 0 ||
        (liveByCellB[ck]?.length ?? 0) > 0
    );

    if (nonEmpty.length === 0) {
      return variant === "single" ? [] : [...DEFAULT_CORE_CELLS];
    }

    // If in idle preview with a 40-cell library model, show the 10 English core cells cleanly
    if (phase === "idle" && variant === "verify" && nonEmpty.length > 16) {
      const enCore = nonEmpty.filter((ck) => ck.endsWith("|en")).sort();
      if (enCore.length > 0) return enCore;
    }

    return nonEmpty.sort((a, b) => {
      const aMeasured = (queryPointsByCell[a]?.length ?? 0) > 0 || (liveByCellA[a]?.length ?? 0) > 0;
      const bMeasured = (queryPointsByCell[b]?.length ?? 0) > 0 || (liveByCellA[b]?.length ?? 0) > 0;
      if (aMeasured !== bMeasured) return aMeasured ? -1 : 1;
      return a.localeCompare(b);
    });
  }, [referencePointsByCell, queryPointsByCell, liveByCellA, liveByCellB, phase, variant]);

  if (cellKeys.length === 0) return null;

  const isDone = phase === "done";
  const isIdle = phase === "idle";

  return (
    <section className={`sec dna${compact ? " is-compact" : ""}`.trim()}>
      <div className="sec-h">
        <div>
          <h2>
            {collapsible ? (
              <button
                type="button"
                className="dna-toggle"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpen((v) => !v)}
              >
                {title}
              </button>
            ) : (
              title
            )}
          </h2>
          {subtitle && <p hidden={!isOpen}>{subtitle}</p>}
        </div>

        {variant !== "single" && (
          <div className="dna-tools">
            {selectedCell && (
              <button
                type="button"
                className="btn dna-reset"
                onClick={() => onSelectCell(null)}
              >
                {strings.results.cubeAllProbes}
              </button>
            )}
            <div className="legend" aria-label={locale === "zh-CN" ? "单探针能量距离分区" : "Per-probe energy distance zones"} hidden={!isOpen}>
              <span>
                <i className="zg ok" aria-hidden="true" />
                {strings.results.closenessMatch} ≤ 0.14
              </span>
              <span>
                <i className="zg warn" aria-hidden="true" />
                {strings.results.closenessNear} ≤ 0.28
              </span>
              <span>
                <i className="zg bad" aria-hidden="true" />
                {strings.results.closenessFar} &gt; 0.28
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Column header */}
      {variant === "verify" ? (
        <div className="dna-row head" aria-hidden="true" hidden={!isOpen}>
          <div className="probe">{strings.results.dnaProbeCol}</div>
          <div>
            {strings.results.dnaRefCol}
            <code>{refLabel || "—"}</code>
          </div>
          <div>
            {strings.results.dnaQueryCol}
            <code className="plain">
              {isIdle
                ? "—"
                : locale === "zh-CN"
                  ? `每题 ${expectedSlotsPerCell} 次`
                  : `${expectedSlotsPerCell} × / prompt`}
            </code>
          </div>
          <div>
            {strings.easy.sigClosest}
            <code>
              {isDone ? candidateLabel : "—"}
              {isDone && isCandidateSameAsClaimed && (
                <span className="plain">
                  {locale === "zh-CN" ? "（= 对照）" : " (= ref)"}
                </span>
              )}
            </code>
          </div>
          <div className="dcol">
            {strings.results.dnaClosenessCol}
            <code className="plain">{locale === "zh-CN" ? "对照 / 最接近" : "vs Ref / vs Top-1"}</code>
          </div>
        </div>
      ) : variant === "compare" ? (
        <div className="dna-row head is-compare" aria-hidden="true" hidden={!isOpen}>
          <div className="probe">{strings.results.dnaProbeCol}</div>
          <div>
            {locale === "zh-CN" ? "端点 A" : "Endpoint A"}
            <code>{refLabel || "—"}</code>
          </div>
          <div>
            {locale === "zh-CN" ? "端点 B" : "Endpoint B"}
            <code>{queryLabel || "—"}</code>
          </div>
          <div className="dcol">
            {locale === "zh-CN" ? "能量距离" : "Energy Distance"}
            <code className="plain">A ↔ B</code>
          </div>
        </div>
      ) : (
        <div className="dna-row head is-single" aria-hidden="true" hidden={!isOpen}>
          <div className="probe">{strings.results.dnaProbeCol}</div>
          <div>
            {locale === "zh-CN" ? "参考色彩频次条带" : "Reference Frequency Band"}
            <code>{refLabel}</code>
          </div>
          <div style={{ textAlign: "right" }}>
            {locale === "zh-CN" ? "样本数" : "Samples"}
          </div>
        </div>
      )}

      {/* Body rows: the panel that folds away. Rows stay mounted so a selected
          probe keeps its 3D filter while the section is collapsed. */}
      <div id={panelId} hidden={!isOpen}>
        {cellKeys.map((ck) => {
          const { cleanName, formatTag, lang, rawLang } = formatCellLabel(ck, prompts, locale);
          const taskId = ck.split("|")[0];
          const refHexes = (referencePointsByCell[ck] ?? []).map(rgb100ToHex);
          const queryHexes = (queryPointsByCell[ck] ?? []).map(rgb100ToHex);
          const candRawPts = candidatePointsByCell[ck] ?? [];
          const candHexes =
            candRawPts.length > 0
              ? candRawPts.map(rgb100ToHex)
              : isCandidateSameAsClaimed
                ? refHexes
                : [];

          const slotsA: SampleSlotItem[] =
            liveByCellA[ck] ??
            queryHexes.map((hx) => ({ hex: hx, valid: true }));

          const slotsSideA: SampleSlotItem[] =
            liveByCellA[ck] ??
            refHexes.map((hx) => ({ hex: hx, valid: true }));
          const slotsSideB: SampleSlotItem[] =
            liveByCellB[ck] ??
            queryHexes.map((hx) => ({ hex: hx, valid: true }));

          const dClaimed = cellDistancesByCell?.[ck];
          const dCand =
            candidateDistancesByCell?.[ck] ??
            (isCandidateSameAsClaimed ? dClaimed : undefined);

          const isSelected = selectedCell === ck;

          const probeMeta = (
            <div className="probe">
              <div className="n">
                <span>{cleanName}</span>
                <code>
                  {formatTag}
                  {rawLang !== "en" ? ` ${lang}` : ""}
                </code>
              </div>
              <div className="k">{rawLang !== "en" ? ck : taskId}</div>
            </div>
          );

          if (variant === "single") {
            return (
              <button
                key={ck}
                type="button"
                className={`dna-row body is-single ${isSelected ? "sel" : ""}`.trim()}
                aria-pressed={isSelected}
                onClick={() => onSelectCell(isSelected ? null : ck)}
              >
                {probeMeta}
                {renderFrequencyBand(refHexes, false)}
                <div className="dna-n">{refHexes.length}</div>
              </button>
            );
          }

          if (variant === "compare") {
            return (
              <button
                key={ck}
                type="button"
                className={`dna-row body is-compare ${isSelected ? "sel" : ""}`.trim()}
                aria-pressed={isSelected}
                onClick={() => onSelectCell(isSelected ? null : ck)}
              >
                {probeMeta}
                {slotsSideA.length <= 6 && !isIdle
                  ? renderSampleSlots(
                      slotsSideA,
                      expectedSlotsPerCell,
                      `A ${cleanName}`,
                      strings.probing.acqInvalid
                    )
                  : renderFrequencyBand(refHexes, !isIdle)}
                {slotsSideB.length <= 6 && !isIdle
                  ? renderSampleSlots(
                      slotsSideB,
                      expectedSlotsPerCell,
                      `B ${cleanName}`,
                      strings.probing.acqInvalid
                    )
                  : renderFrequencyBand(queryHexes, !isIdle)}
                <div className="dcol">
                  {renderDistanceLine("A↔B", dClaimed, false, !isDone, locale)}
                </div>
              </button>
            );
          }

          return (
            <button
              key={ck}
              type="button"
              className={`dna-row body ${isSelected ? "sel" : ""}`.trim()}
              aria-pressed={isSelected}
              onClick={() => onSelectCell(isSelected ? null : ck)}
            >
              {probeMeta}
              {refHexes.length > 0 ? renderFrequencyBand(refHexes, true) : renderFrequencyBand([], false)}
              {slotsA.length <= 6
                ? renderSampleSlots(
                    slotsA,
                    expectedSlotsPerCell,
                    cleanName,
                    strings.probing.acqInvalid
                  )
                : renderFrequencyBand(
                    slotsA.map((s) => s.hex).filter((h): h is string => Boolean(h)),
                    true
                  )}
              {isDone ? renderFrequencyBand(candHexes, true) : renderFrequencyBand([], false)}
              <div className="dcol">
                {renderDistanceLine(
                  locale === "zh-CN" ? "声称" : "Ref",
                  dClaimed,
                  false,
                  !isDone,
                  locale
                )}
                {renderDistanceLine(
                  locale === "zh-CN" ? "候选" : "Top",
                  dCand,
                  true,
                  !isDone,
                  locale
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
