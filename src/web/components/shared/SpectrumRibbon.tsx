import React, { useMemo } from "react";
import type { ReferenceCell } from "../../../core/types.js";
import type { PointCloudMap } from "../../types.js";
import {
  countHexFrequencies,
  hexToRgb255,
  rgb100ToHex,
  rgb255ToHex,
  safeCssHex,
} from "../../utils/color.js";

/**
 * Chromatic spectrum order matching the continuous optical prism ribbon:
 * electric/royal blue (favorite) -> divergent teal/violet (random) ->
 * sunset coral/orange (warm) -> sky ice-blue (calm) ->
 * deep ocean/midnight navy (ocean, night) -> forest emerald green (nature).
 */
export const CANONICAL_RIBBON_TASKS = [
  "hex_favorite",
  "rgb_favorite",
  "hex_random",
  "rgb_random",
  "hex_warm",
  "rgb_warm",
  "hex_calm",
  "hex_ocean",
  "hex_night",
  "hex_nature",
] as const;

const RIBBON_LANG_PRIORITY = ["en", "zh", "ru", "ar"] as const;

function transparentOf(hex: string): string {
  const [r, g, b] = hexToRgb255(hex);
  return `rgba(${r}, ${g}, ${b}, 0)`;
}

/**
 * Build a silky continuous optical linear-gradient ribbon across `N` slots.
 * Adjacent valid colors feather smoothly across their boundary (continuous prism refraction feel);
 * valid slots bordering an empty/pending slot terminate cleanly using matching-RGB alpha-0
 * so no muddy dark halo ever appears against the neutral gel backdrop.
 */
export function buildContinuousRibbonGradient(
  hexes: readonly (string | null | undefined)[]
): string | undefined {
  const n = hexes.length;
  if (n === 0 || !hexes.some(Boolean)) return undefined;

  const feather = n <= 8 ? 0.34 : n <= 36 ? 0.38 : n <= 75 ? 0.44 : 0.48;
  const stops: string[] = [];
  const pct = (pos: number) => `${Math.max(0, Math.min(100, (pos / n) * 100)).toFixed(3)}%`;

  for (let i = 0; i < n; i++) {
    const cur = hexes[i] ? safeCssHex(hexes[i]!) : null;
    const prev = i > 0 && hexes[i - 1] ? safeCssHex(hexes[i - 1]!) : null;
    const next = i + 1 < n && hexes[i + 1] ? safeCssHex(hexes[i + 1]!) : null;

    if (cur) {
      if (!prev) {
        if (i > 0) {
          stops.push(`${transparentOf(cur)} ${pct(i)}`);
        }
        stops.push(`${cur} ${pct(i + (i > 0 ? 0.08 : 0))}`);
      } else {
        stops.push(`${cur} ${pct(i + feather)}`);
      }

      if (!next) {
        stops.push(`${cur} ${pct(i + 1 - (i + 1 < n ? 0.08 : 0))}`);
        if (i + 1 < n) {
          stops.push(`${transparentOf(cur)} ${pct(i + 1)}`);
        }
      } else {
        stops.push(`${cur} ${pct(i + 1 - feather)}`);
      }
    } else {
      if (i === 0) {
        stops.push(`transparent 0%`);
      }
      if (i + 1 === n) {
        stops.push(`transparent 100%`);
      }
    }
  }

  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function sampleRepresentativeHexes(hexes: readonly string[], count: number): string[] {
  if (hexes.length === 0) return [];
  const freq = countHexFrequencies(hexes);
  const total = hexes.length;
  const out: string[] = [];
  for (let slot = 0; slot < count; slot++) {
    const targetRank = ((slot + 0.5) / count) * total;
    let acc = 0;
    let chosen = freq[0][0];
    for (const [hx, cnt] of freq) {
      acc += cnt;
      if (acc >= targetRank) {
        chosen = hx;
        break;
      }
    }
    out.push(chosen);
  }
  return out;
}

function sampleRepresentativeHexesFromRgb255(
  rgbList: readonly [number, number, number][],
  count: number
): string[] {
  if (rgbList.length === 0) return [];
  return sampleRepresentativeHexes(
    rgbList.map((rgb) => safeCssHex(rgb255ToHex(rgb))),
    count
  );
}

/**
 * Extract an ordered canonical spectrum sequence from an RGB100 PointCloudMap
 * (e.g. live queryPointsByCell, referencePointsByCell, or topCandidatePointsByCell).
 */
export function extractPointCloudSpectrumHexes(
  pointsByCell: PointCloudMap | undefined,
  perTaskSlots = 2
): string[] {
  if (!pointsByCell) return [];
  const out: string[] = [];
  for (const task of CANONICAL_RIBBON_TASKS) {
    let picked: readonly [number, number, number][] | undefined;
    for (const lang of RIBBON_LANG_PRIORITY) {
      const candidate = pointsByCell[`${task}|${lang}`];
      if (candidate && candidate.length > 0) {
        picked = candidate;
        break;
      }
    }
    if (picked) {
      out.push(
        ...sampleRepresentativeHexes(
          picked.map((rgb100) => safeCssHex(rgb100ToHex(rgb100))),
          perTaskSlots
        )
      );
    }
  }
  if (out.length >= 4) return out;
  const sortedKeys = Object.keys(pointsByCell).sort();
  const fallback: string[] = [];
  for (const ck of sortedKeys.slice(0, 10)) {
    const pts = pointsByCell[ck];
    if (pts && pts.length > 0) {
      fallback.push(
        ...sampleRepresentativeHexes(
          pts.map((rgb100) => safeCssHex(rgb100ToHex(rgb100))),
          2
        )
      );
    }
  }
  return fallback;
}

/**
 * Extract an ordered ~20-band canonical spectrum sequence from a ReferenceModel's cells
 * so every model in LibraryView, MatchRanking, and EasyReportView shares the exact same
 * left-to-right chromatic axis for effortless vertical visual comparison.
 */
export function extractModelSpectrumHexes(
  cells: Record<string, ReferenceCell> | undefined,
  implicitCells?: Record<string, ReferenceCell>,
  cotCells?: Record<string, ReferenceCell>,
  perTaskSlots = 2
): string[] {
  const primary =
    cells && Object.keys(cells).length > 0
      ? cells
      : cotCells && Object.keys(cotCells).length > 0
        ? cotCells
        : implicitCells ?? {};

  const out: string[] = [];
  for (const task of CANONICAL_RIBBON_TASKS) {
    let picked: ReferenceCell | undefined;
    for (const lang of RIBBON_LANG_PRIORITY) {
      const candidate = primary[`${task}|${lang}`];
      if (candidate && candidate.rgb.length > 0) {
        picked = candidate;
        break;
      }
    }
    if (picked) {
      out.push(...sampleRepresentativeHexesFromRgb255(picked.rgb, perTaskSlots));
    }
  }

  if (out.length >= 4) return out;

  // Fallback for implicit-only or custom baselines without canonical standard tasks
  const sortedKeys = Object.keys(primary).sort();
  const fallback: string[] = [];
  for (const ck of sortedKeys.slice(0, 10)) {
    const c = primary[ck];
    if (c && c.rgb.length > 0) {
      fallback.push(...sampleRepresentativeHexesFromRgb255(c.rgb, 2));
    }
  }
  return fallback;
}

export interface SpectrumRibbonProps {
  hexes: readonly string[];
  size?: "xs" | "sm" | "md" | "lg";
  tipPrefix?: string;
  className?: string;
  interactive?: boolean;
}

/**
 * Continuous silky optical prism ribbon (strict chroma-0 `--data` safe).
 * Renders a smooth linear-gradient capsule with invisible hit-zones so hovering
 * anywhere along the ribbon opens the global `#HEX` / `RGB100` Hover Loupe.
 */
export const SpectrumRibbon: React.FC<SpectrumRibbonProps> = ({
  hexes,
  size = "sm",
  tipPrefix,
  className,
  interactive = true,
}) => {
  const cleanHexes = useMemo(
    () =>
      hexes
        .filter((h): h is string => typeof h === "string" && /^#[0-9A-Fa-f]{6}$/.test(h.trim()))
        .map((h) => safeCssHex(h)),
    [hexes]
  );

  const gradient = useMemo(() => buildContinuousRibbonGradient(cleanHexes), [cleanHexes]);

  return (
    <span
      className={`prism-ribbon is-${size}${cleanHexes.length === 0 ? " is-empty" : ""}${
        className ? ` ${className}` : ""
      }`}
      aria-hidden={interactive ? undefined : true}
    >
      {gradient && (
        <span
          className="prism-ribbon-grad"
          style={{ backgroundImage: gradient }}
          aria-hidden="true"
        />
      )}
      {interactive && cleanHexes.length > 0 && (
        <span className="prism-ribbon-hits">
          {cleanHexes.map((hx, idx) => (
            <span
              key={`${idx}-${hx}`}
              className="prism-ribbon-hit"
              data-hex={hx}
              data-tip={tipPrefix ?? undefined}
            />
          ))}
        </span>
      )}
    </span>
  );
};
