import React, { useMemo } from "react";
import type { Locale, ProbeSample, PromptsBatteryData } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import type { PointCloudMap } from "../types.js";
import {
  countHexFrequencies,
  euclidean3,
  formatCellLabel,
  rgb100ToHex,
  rgb255ToHex,
  safeCssHex,
} from "../utils/color.js";
import type { FactEntry } from "./ProofSheet.js";
import {
  buildContinuousRibbonGradient,
  CANONICAL_RIBBON_TASKS,
} from "./shared/SpectrumRibbon.js";

const CANONICAL_TASK_ORDER = CANONICAL_RIBBON_TASKS;

const LANG_ORDER = ["en", "zh", "ru", "ar"] as const;

export interface LiveSpectrometerProps {
  variant: "verify" | "compare";
  running: boolean;
  locale: Locale;
  strings: WebStrings;
  prompts: PromptsBatteryData | null;
  totalExpected: number;
  expectedSlotsPerCell: number;
  inFlight: number;
  /** Verify mode: live samples */
  samples?: readonly ProbeSample[];
  /** Verify mode: preloaded claimed-model RGB100 reference points by cellKey */
  referencePointsByCell?: PointCloudMap;
  /** Verify mode: display name of reference baseline (if in library) */
  refLabel?: string;
  /** Compare mode: Side A and Side B live samples */
  samplesA?: readonly ProbeSample[];
  samplesB?: readonly ProbeSample[];
  labelA?: string;
  labelB?: string;
  /** Bottom live facts (4-col) */
  facts?: readonly FactEntry[];
}

interface ValidPoint {
  hex: string;
  rgb100: [number, number, number];
  sampleIdx: number;
  taskId: string;
}

type CellSlot =
  | { kind: "valid"; hex: string; rgb100: [number, number, number]; sampleIdx: number; taskId: string }
  | { kind: "invalid"; sampleIdx: number }
  | { kind: "empty" };

interface LatestArrival {
  cellKey: string;
  hex: string;
  rgb100: [number, number, number];
  side?: "A" | "B";
}

interface FlatBandSlot {
  key: string;
  cellKey: string;
  cleanName: string;
  topHex: string | null;
  topInvalid: boolean;
  topFly: boolean;
  botHex: string | null;
  botInvalid: boolean;
  botFly: boolean;
  tone: "ok" | "warn" | "bad" | "none";
  stemPct: number;
}

function parseSamplePoint(s: ProbeSample, idx: number): ValidPoint | null {
  if (s.parsed?.status !== "valid" || !s.parsed.rgb) return null;
  const [r, g, b] = s.parsed.rgb;
  const hex = safeCssHex(s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb));
  return {
    hex,
    rgb100: [r / 2.55, g / 2.55, b / 2.55],
    sampleIdx: idx,
    taskId: s.task_id,
  };
}

function nearestRefDistance(
  pt: readonly [number, number, number],
  refPoints: readonly [number, number, number][]
): number | null {
  if (!refPoints || refPoints.length === 0) return null;
  let best = Infinity;
  for (let i = 0; i < refPoints.length; i++) {
    const d = euclidean3(pt, refPoints[i]);
    if (d < best) best = d;
  }
  return Number.isFinite(best) ? best : null;
}

function distTone(d: number | null): "ok" | "warn" | "bad" | "none" {
  if (d == null) return "none";
  if (d <= 20) return "ok";
  if (d <= 42) return "warn";
  return "bad";
}

function distStemPct(d: number | null): number {
  if (d == null) return 0;
  if (d <= 20) return Math.max(18, Math.round((d / 20) * 30));
  if (d <= 42) return Math.round(38 + ((d - 20) / 22) * 30);
  return Math.min(100, Math.round(74 + ((d - 42) / 36) * 26));
}

function sortCellKeys(keys: readonly string[]): string[] {
  return [...keys].sort((a, b) => {
    const [ta, la = "en"] = a.split("|");
    const [tb, lb = "en"] = b.split("|");
    const liA = LANG_ORDER.indexOf(la as (typeof LANG_ORDER)[number]);
    const liB = LANG_ORDER.indexOf(lb as (typeof LANG_ORDER)[number]);
    const lRankA = liA === -1 ? 99 : liA;
    const lRankB = liB === -1 ? 99 : liB;
    if (lRankA !== lRankB) return lRankA - lRankB;

    const tiA = CANONICAL_TASK_ORDER.indexOf(ta as (typeof CANONICAL_TASK_ORDER)[number]);
    const tiB = CANONICAL_TASK_ORDER.indexOf(tb as (typeof CANONICAL_TASK_ORDER)[number]);
    const tRankA = tiA === -1 ? 99 : tiA;
    const tRankB = tiB === -1 ? 99 : tiB;
    if (tRankA !== tRankB) return tRankA - tRankB;

    return a.localeCompare(b);
  });
}

function sampleRepresentativeRefHexes(
  pts: readonly [number, number, number][] | undefined,
  count: number
): string[] {
  if (!pts || pts.length === 0) return [];
  const hexes = pts.map((p) => safeCssHex(rgb100ToHex(p)));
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

function shortModelTag(raw: string | undefined): string {
  if (!raw) return "";
  return raw.includes("/") ? raw.split("/").pop()! : raw;
}

export const LiveSpectrometer: React.FC<LiveSpectrometerProps> = ({
  variant,
  running,
  locale,
  strings,
  prompts,
  totalExpected,
  expectedSlotsPerCell,
  inFlight,
  samples = [],
  referencePointsByCell = {},
  refLabel,
  samplesA = [],
  samplesB = [],
  labelA = "A",
  labelB = "B",
  facts = [],
}) => {
  const isZh = locale === "zh-CN";
  const slotsPerCell = Math.max(2, Math.min(6, expectedSlotsPerCell || 3));

  const perSideExpected =
    variant === "compare" ? Math.max(1, Math.round(totalExpected / 2)) : Math.max(1, totalExpected);
  const receivedCount =
    variant === "compare" ? samplesA.length + samplesB.length : samples.length;
  const progressPct =
    totalExpected > 0 ? Math.min(100, Math.round((receivedCount / totalExpected) * 100)) : 0;

  const grouped = useMemo(() => {
    const mapMain = new Map<string, CellSlot[]>();
    const mapAlt = new Map<string, CellSlot[]>();
    let latestValid: LatestArrival | null = null as LatestArrival | null;

    const pushSample = (
      target: Map<string, CellSlot[]>,
      s: ProbeSample,
      idx: number,
      side?: "A" | "B"
    ) => {
      const ck = `${s.task_id}|${s.lang || "en"}`;
      const arr = target.get(ck) ?? [];
      const pt = parseSamplePoint(s, idx);
      if (pt) {
        arr.push({
          kind: "valid",
          hex: pt.hex,
          rgb100: pt.rgb100,
          sampleIdx: idx,
          taskId: s.task_id,
        });
        latestValid = { cellKey: ck, hex: pt.hex, rgb100: pt.rgb100, side };
      } else {
        arr.push({ kind: "invalid", sampleIdx: idx });
      }
      target.set(ck, arr);
    };

    if (variant === "compare") {
      samplesA.forEach((s, i) => pushSample(mapMain, s, i, "A"));
      samplesB.forEach((s, i) => pushSample(mapAlt, s, i, "B"));
    } else {
      samples.forEach((s, i) => pushSample(mapMain, s, i));
    }

    return { mapMain, mapAlt, latestValid };
  }, [variant, samples, samplesA, samplesB]);

  const orderedCells = useMemo(() => {
    const observed = new Set<string>([
      ...grouped.mapMain.keys(),
      ...grouped.mapAlt.keys(),
    ]);
    const targetCellCount = Math.max(
      observed.size,
      Math.min(40, Math.max(4, Math.round(perSideExpected / slotsPerCell)))
    );

    const isStealthRun =
      [...observed].some((k) => k.startsWith("imp_")) ||
      (slotsPerCell === 2 && perSideExpected <= 34);
    const isMixedRun =
      ([...observed].some((k) => k.startsWith("imp_")) &&
        [...observed].some((k) => !k.startsWith("imp_"))) ||
      (slotsPerCell === 2 && perSideExpected >= 64 && perSideExpected <= 76);

    const refKeys = Object.keys(referencePointsByCell);
    const fallbackPool: string[] = [];

    if (isMixedRun) {
      const stdKeys = sortCellKeys(refKeys.filter((k) => !k.startsWith("imp_")));
      const impKeys = sortCellKeys(refKeys.filter((k) => k.startsWith("imp_")));
      fallbackPool.push(...stdKeys.slice(0, 20), ...impKeys.slice(0, 16));
    } else if (isStealthRun) {
      const impKeys = sortCellKeys(refKeys.filter((k) => k.startsWith("imp_")));
      fallbackPool.push(...impKeys);
    } else {
      const stdRef = sortCellKeys(refKeys.filter((k) => !k.startsWith("imp_")));
      if (stdRef.length > 0) {
        fallbackPool.push(...stdRef);
      } else {
        for (const lang of LANG_ORDER) {
          for (const task of CANONICAL_TASK_ORDER) {
            fallbackPool.push(`${task}|${lang}`);
          }
        }
      }
    }

    const picked = new Set<string>(observed);
    for (const ck of fallbackPool) {
      if (picked.size >= targetCellCount) break;
      picked.add(ck);
    }

    return sortCellKeys([...picked]);
  }, [grouped.mapMain, grouped.mapAlt, referencePointsByCell, perSideExpected, slotsPerCell]);

  const hasReferenceSpectrum =
    variant === "compare" ||
    orderedCells.some((ck) => (referencePointsByCell[ck]?.length ?? 0) > 0);

  const ribbonData = useMemo(() => {
    let okSlits = 0;
    let warnSlits = 0;
    let badSlits = 0;
    let flyBudget = running ? Math.max(0, inFlight) : 0;

    const flatSlots: FlatBandSlot[] = [];

    for (const ck of orderedCells) {
      const label = formatCellLabel(ck, prompts, locale);
      const refPts = referencePointsByCell[ck] ?? [];
      const mainSlots = grouped.mapMain.get(ck) ?? [];
      const altSlots = grouped.mapAlt.get(ck) ?? [];
      const rowSlotsCount = Math.max(slotsPerCell, mainSlots.length, altSlots.length);

      const refRepHexes =
        variant === "verify" ? sampleRepresentativeRefHexes(refPts, rowSlotsCount) : [];

      for (let si = 0; si < rowSlotsCount; si++) {
        if (variant === "compare") {
          const sa = mainSlots[si] ?? { kind: "empty" as const };
          const sb = altSlots[si] ?? { kind: "empty" as const };
          let d: number | null = null;
          if (sa.kind === "valid" && sb.kind === "valid") {
            d = euclidean3(sa.rgb100, sb.rgb100);
          }
          const tone = distTone(d);
          if (tone === "ok") okSlits += 1;
          else if (tone === "warn") warnSlits += 1;
          else if (tone === "bad") badSlits += 1;

          const flyA = sa.kind === "empty" && flyBudget > 0;
          if (flyA) flyBudget -= 1;
          const flyB = sb.kind === "empty" && flyBudget > 0;
          if (flyB) flyBudget -= 1;

          flatSlots.push({
            key: `${ck}-${si}`,
            cellKey: ck,
            cleanName: label.cleanName,
            topHex: sa.kind === "valid" ? sa.hex : null,
            topInvalid: sa.kind === "invalid",
            topFly: flyA,
            botHex: sb.kind === "valid" ? sb.hex : null,
            botInvalid: sb.kind === "invalid",
            botFly: flyB,
            tone,
            stemPct: distStemPct(d),
          });
          continue;
        }

        const slot = mainSlots[si] ?? { kind: "empty" as const };
        const topHex = refRepHexes[si] ?? null;
        let d: number | null = null;
        if (slot.kind === "valid" && refPts.length > 0) {
          d = nearestRefDistance(slot.rgb100, refPts);
        }
        const tone = distTone(d);
        if (tone === "ok") okSlits += 1;
        else if (tone === "warn") warnSlits += 1;
        else if (tone === "bad") badSlits += 1;

        const isFly = slot.kind === "empty" && flyBudget > 0;
        if (isFly) flyBudget -= 1;

        flatSlots.push({
          key: `${ck}-${si}`,
          cellKey: ck,
          cleanName: label.cleanName,
          topHex,
          topInvalid: false,
          topFly: false,
          botHex: slot.kind === "valid" ? slot.hex : null,
          botInvalid: slot.kind === "invalid",
          botFly: isFly,
          tone,
          stemPct: distStemPct(d),
        });
      }
    }

    const topGradient = buildContinuousRibbonGradient(flatSlots.map((s) => s.topHex));
    const botGradient = buildContinuousRibbonGradient(flatSlots.map((s) => s.botHex));

    return {
      flatSlots,
      topGradient,
      botGradient,
      okSlits,
      warnSlits,
      badSlits,
      scoredSlits: okSlits + warnSlits + badSlits,
    };
  }, [
    orderedCells,
    prompts,
    locale,
    referencePointsByCell,
    grouped.mapMain,
    grouped.mapAlt,
    slotsPerCell,
    variant,
    running,
    inFlight,
  ]);

  const latestBanner = useMemo(() => {
    const lv = grouped.latestValid;
    if (!lv) return null;
    const lbl = formatCellLabel(lv.cellKey, prompts, locale);
    let tone: "ok" | "warn" | "bad" | "none" = "none";
    if (variant === "verify") {
      const refPts = referencePointsByCell[lv.cellKey] ?? [];
      tone = distTone(nearestRefDistance(lv.rgb100, refPts));
    }
    return {
      hex: lv.hex,
      name: lbl.cleanName,
      side: lv.side,
      tone,
    };
  }, [grouped.latestValid, prompts, locale, variant, referencePointsByCell]);

  const toneWord = (tone: "ok" | "warn" | "bad" | "none") => {
    if (tone === "ok") return isZh ? "贴合" : "Match";
    if (tone === "warn") return isZh ? "微偏" : "Near";
    if (tone === "bad") return isZh ? "偏离" : "Drift";
    return isZh ? "已收" : "OK";
  };

  const refSubLabel = variant === "compare" ? shortModelTag(labelA) : shortModelTag(refLabel);
  const liveSubLabel =
    variant === "compare"
      ? shortModelTag(labelB)
      : isZh
        ? `${receivedCount} / ${totalExpected} 题`
        : `${receivedCount} / ${totalExpected}`;

  return (
    <div className="lens">
      <div className="spec-stage">
        {/* Hairline precision top progress bar */}
        <div
          className="spec-top-prog"
          role="progressbar"
          aria-valuenow={receivedCount}
          aria-valuemin={0}
          aria-valuemax={totalExpected}
          aria-label={isZh ? "采样进度" : "Sampling progress"}
        >
          <div className="spec-top-prog-fill" style={{ width: `${progressPct}%` }} />
        </div>

        {/* Header: Breathing optical prism beacon + latest color arrival + live alignment counters */}
        <div className="spec-head">
          <div className="spec-head-l">
            <span
              className={`spec-prism-orb${running ? " is-live" : ""}`}
              style={
                latestBanner
                  ? ({ "--beam": safeCssHex(latestBanner.hex) } as React.CSSProperties)
                  : undefined
              }
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
                <path
                  d="M12 3.5L20.5 19H3.5L12 3.5Z"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 4.5L14.9 18.6"
                  stroke="var(--beam, var(--accent))"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  opacity="0.95"
                />
              </svg>
            </span>

            <div className="spec-head-copy">
              <b>
                {variant === "compare"
                  ? isZh
                    ? "双端实时光谱"
                    : "Dual-Endpoint Spectrum"
                  : isZh
                    ? "棱镜实时光谱"
                    : "Prism Live Spectrum"}
              </b>
              {latestBanner ? (
                <span className="spec-live-cap">
                  <i
                    className="spec-live-chip"
                    style={{ backgroundColor: safeCssHex(latestBanner.hex) }}
                    aria-hidden="true"
                  />
                  <span>
                    {latestBanner.side ? `${latestBanner.side} ` : ""}
                    {latestBanner.name}
                  </span>
                  <code className="mono">{latestBanner.hex}</code>
                  {latestBanner.tone !== "none" && (
                    <em className={`spec-tone is-${latestBanner.tone}`}>
                      {toneWord(latestBanner.tone)}
                    </em>
                  )}
                </span>
              ) : (
                <span className="spec-live-cap is-wait">
                  {isZh ? "等待首条颜色谱带显影…" : "Waiting for first spectral band…"}
                </span>
              )}
            </div>
          </div>

          <div className="spec-head-r">
            {ribbonData.scoredSlits > 0 && (
              <div className="spec-tally" aria-label={isZh ? "实时色距统计" : "Live alignment count"}>
                <span className="is-ok">
                  <i />
                  {ribbonData.okSlits}
                </span>
                {ribbonData.warnSlits > 0 && (
                  <span className="is-warn">
                    <i />
                    {ribbonData.warnSlits}
                  </span>
                )}
                {ribbonData.badSlits > 0 && (
                  <span className="is-bad">
                    <i />
                    {ribbonData.badSlits}
                  </span>
                )}
              </div>
            )}
            <span className="spec-pct mono">{progressPct}%</span>
          </div>
        </div>

        {/* Centerpiece: Dual Continuous Silky Prism Spectrum Ribbons (strict chroma-0 --data) */}
        <div
          className={`spec-ribbon-bay${!hasReferenceSpectrum ? " is-blind" : ""}`}
          aria-label={isZh ? "双轨连续光谱对照带" : "Dual continuous optical spectrum ribbons"}
        >
          {/* Upper Track: Seamless Reference / Side A Ribbon */}
          {hasReferenceSpectrum && (
            <div className="spec-ribbon-row">
              <div className="spec-ribbon-lbl" title={variant === "compare" ? labelA : refLabel}>
                <b>{variant === "compare" ? (isZh ? "接口 A" : "Side A") : isZh ? "标称对照" : "Reference"}</b>
                {refSubLabel && <small className="mono">{refSubLabel}</small>}
              </div>

              <div className="spec-ribbon-shell is-ref">
                <div className="spec-ribbon-underlay" aria-hidden="true">
                  {ribbonData.flatSlots.map((slot) => (
                    <span
                      key={slot.key}
                      className={
                        slot.topInvalid
                          ? "spec-under-slot is-bad"
                          : slot.topFly
                            ? "spec-under-slot is-fly"
                            : "spec-under-slot"
                      }
                    />
                  ))}
                </div>
                {ribbonData.topGradient && (
                  <div
                    className="spec-ribbon-grad"
                    style={{ backgroundImage: ribbonData.topGradient }}
                    aria-hidden="true"
                  />
                )}
                <div className="spec-ribbon-hits">
                  {ribbonData.flatSlots.map((slot) => (
                    <span
                      key={slot.key}
                      className={`spec-hit${slot.topHex ? " is-active" : ""}`}
                      data-hex={slot.topHex ?? undefined}
                      data-tip={
                        slot.topHex
                          ? `${variant === "compare" ? "A" : isZh ? "对照" : "Ref"} ${slot.cleanName}`
                          : undefined
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Middle Seam: Real-Time Deviation Oscilloscope */}
          {hasReferenceSpectrum && (
            <div className="spec-ribbon-row is-wave" aria-hidden="true">
              <div className="spec-ribbon-lbl is-wave">
                <span>{isZh ? "偏差波纹" : "Deviation"}</span>
              </div>
              <div className="spec-ribbon-wave">
                {ribbonData.flatSlots.map((slot) => (
                  <span key={slot.key} className="spec-stem-slot">
                    {slot.tone !== "none" ? (
                      <i
                        className={`spec-stem is-${slot.tone}`}
                        style={{ height: `${slot.stemPct}%` }}
                      />
                    ) : (
                      <i className="spec-stem-idle" />
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Lower Track: Seamless Live Developing / Side B Ribbon */}
          <div className="spec-ribbon-row">
            <div className="spec-ribbon-lbl" title={variant === "compare" ? labelB : undefined}>
              <b className="is-live">
                {variant === "compare" ? (isZh ? "接口 B" : "Side B") : isZh ? "实测显影" : "Live Run"}
              </b>
              {liveSubLabel && <small className="mono">{liveSubLabel}</small>}
            </div>

            <div className="spec-ribbon-shell is-live">
              <div className="spec-ribbon-underlay" aria-hidden="true">
                {ribbonData.flatSlots.map((slot) => (
                  <span
                    key={slot.key}
                    className={
                      slot.botInvalid
                        ? "spec-under-slot is-bad"
                        : slot.botFly
                          ? "spec-under-slot is-fly"
                          : "spec-under-slot"
                    }
                  />
                ))}
              </div>
              {ribbonData.botGradient && (
                <div
                  className="spec-ribbon-grad"
                  style={{ backgroundImage: ribbonData.botGradient }}
                  aria-hidden="true"
                />
              )}
              <div className="spec-ribbon-hits">
                {ribbonData.flatSlots.map((slot) => (
                  <span
                    key={slot.key}
                    className={`spec-hit${slot.botHex ? " is-active" : ""}`}
                    data-hex={slot.botHex ?? undefined}
                    data-tip={
                      slot.botHex
                        ? `${variant === "compare" ? "B" : isZh ? "实测" : "Live"} ${slot.cleanName}`
                        : undefined
                    }
                    title={slot.botInvalid ? strings.probing.acqInvalid : undefined}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Quiet Single-Line Status & Legend */}
        <div className="spec-foot-bar">
          <span>
            {hasReferenceSpectrum
              ? isZh
                ? "上条为标称参考光谱，下条实时显影；中缝波纹越平表示越一致，悬停光谱可看具体色值"
                : "Top ribbon shows reference spectrum, bottom develops live; flatter peaks mean closer alignment"
              : isZh
                ? "全库盲测显影中，悬停光谱任意位置可查看实时色值"
                : "Developing blind spectrum; hover anywhere along the ribbon to inspect hex values"}
          </span>
          <div className="spec-legend" aria-hidden="true">
            {hasReferenceSpectrum && (
              <>
                <span>
                  <i className="dot ok" />
                  {isZh ? "贴合" : "Match"}
                </span>
                <span>
                  <i className="dot warn" />
                  {isZh ? "微偏" : "Near"}
                </span>
                <span>
                  <i className="dot bad" />
                  {isZh ? "偏离" : "Drift"}
                </span>
              </>
            )}
            <span>
              <i className="dot fly" />
              {isZh ? "请求中" : "In flight"}
            </span>
          </div>
        </div>

        {/* Live Telemetry Facts */}
        {facts.length > 0 && (
          <dl className="facts spec-facts">
            {facts.slice(0, 4).map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd className={f.plain ? "is-plain" : undefined} title={f.value}>
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
};
