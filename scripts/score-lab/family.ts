import assert from "node:assert/strict";
import {
  computeAggregateDistance,
  groupSamplesByCell,
  type ThresholdsData,
} from "../../src/core/index.js";
import type { Corpus } from "./datasets.js";
import { atCoverage } from "./analysis.js";
import { score, type Policy } from "./scoring.js";
import {
  ALL,
  FIXED,
  followups,
  names,
  queryScores,
  selectQuestions,
  strongestSibling,
} from "./selection.js";

export interface Observation {
  source: string;
  claim: string;
  sameFamily: boolean;
  full: number;
  open: number;
  duel: number;
  pilotDuel: number;
  nearest: boolean;
  extended?: boolean;
  extendedOpen?: boolean;
}

export function assess(rows: Observation[], target: number) {
  const same = rows.filter((r) => r.source === r.claim);
  const positives = same.map((r) => r.full);
  const { cut, fraction, count } = atCoverage(positives, target);
  const negatives = rows.filter((r) => r.source !== r.claim);
  const family = negatives.filter((r) => r.sameFamily);
  const high = (a: number[], k: number) => a.filter((n) => n >= k).length;
  const hard = family.filter((r) => r.nearest);
  const full = negatives.map((r) => r.full),
    open = negatives.map((r) => r.open);
  const close = family.map((r) => r.full),
    outside = family.map((r) => r.open);
  return {
    extraSame: same.filter((r) => r.extended).length,
    extraWrong: negatives.filter((r) => r.extended).length,
    extraOpen: negatives.filter((r) => r.extendedOpen).length,
    same: positives.length,
    family: family.length,
    wrong: negatives.length,
    low: positives.length - high(positives, 60),
    same80: high(positives, 80),
    same90: high(positives, 90),
    wrong80: high(full, 80),
    wrong90: high(full, 90),
    open80: high(open, 80),
    open90: high(open, 90),
    family80: high(close, 80),
    family90: high(close, 90),
    openFamily80: high(outside, 80),
    openFamily90: high(outside, 90),
    target,
    cut,
    fraction,
    matchedWrong: count(full),
    matchedOpen: count(open),
    matchedFamily: count(close),
    matchedOpenFamily: count(outside),
    nearest: hard.length,
    nearestAccuracy: hard.reduce((sum, r) => sum + r.duel, 0) / hard.length,
    pilotAccuracy: family.reduce((sum, r) => sum + r.pilotDuel, 0) / family.length,
    openNearest90: high(
      hard.map((r) => r.open),
      90,
    ),
    pairAccuracy: family.reduce((sum, r) => sum + r.duel, 0) / family.length,
  };
}

export type Metrics = ReturnType<typeof assess>;
export function average(rows: Metrics[]): Metrics {
  assert(rows.length);
  const result = { ...rows[0] };
  for (const k of Object.keys(result) as (keyof Metrics)[]) {
    result[k] = rows.reduce((s, r) => s + r[k], 0) / rows.length;
  }
  return result;
}

export const variants = [
  "quick",
  "fixed",
  "targeted",
  "transfer",
  "standard",
  "fixedPlus",
  "targetedPlus",
] as const;
export type Variant = (typeof variants)[number];

export function shouldExtend(rival: number, score45: number) {
  return rival < 0 && score45 >= 80;
}

export function replayFold(
  ref: Corpus,
  q: Corpus,
  groups: Map<string, string>,
  policy: Policy,
  thresholds: ThresholdsData,
  target: number,
) {
  const ids = [...ref.keys()].sort();
  assert.deepEqual([...q.keys()].sort(), ids);
  const families = ids.map((id) => {
    const f = groups.get(id);
    assert(f, id);
    return f;
  });
  const refs = ids.map((id) => groupSamplesByCell(ref.get(id)!));
  const plans = refs.map((a, i) =>
    refs.map((b, j) => (i !== j && families[i] === families[j] ? selectQuestions(a, b) : null)),
  );
  const nearest = refs.map((a, i) => {
    const distance = refs.map((b, j) =>
      i === j || families[i] !== families[j]
        ? Infinity
        : computeAggregateDistance(a, b, { includeReasoningSideChannel: false })!.metrics.hybrid,
    );
    const best = Math.min(...distance);
    return Number.isFinite(best) ? distance.indexOf(best) : -1;
  });
  const fixed = { targeted: FIXED, transfer: FIXED };
  const traces = [];
  const uniform = followups.map(() => [] as Observation[]);
  const cases: Record<Variant, Observation[]> = {
    quick: [],
    fixed: [],
    targeted: [],
    transfer: [],
    standard: [],
    fixedPlus: [],
    targetedPlus: [],
  };
  for (const [i, source] of ids.entries()) {
    const scores = queryScores(refs, q.get(source)!, thresholds);
    const pilot = scores(0);
    const choose = (j: number, k: number) => (k < 0 ? fixed : plans[j][k]!);
    // For each mask, the top three suffice after excluding claim and source.
    const ranking = new Map<number, number[]>();
    function outcome(j: number, mask: number, open = false) {
      const raw = scores(mask);
      let leaders = ranking.get(mask);
      if (!leaders) {
        leaders = raw
          .map((_, k) => k)
          .sort((x, y) => raw[y] - raw[x])
          .slice(0, 3);
        ranking.set(mask, leaders);
      }
      const rival = leaders.find((k) => k !== j && (!open || k !== i));
      return score(raw[j], rival == null ? 0 : raw[rival], policy).limited;
    }
    for (const [j, claim] of ids.entries()) {
      const sameFamily = families[i] === families[j];
      const rival = strongestSibling(families, pilot, j);
      const absent = strongestSibling(families, pilot, j, i);
      const fullPlan = choose(j, rival),
        openPlan = choose(j, absent);
      // Diagnostic only: the known-pair task never feeds into identity scoring.
      const duelPlan = plans[j][i] ?? fixed;
      const comparePair = (mask: number) => {
        const raw = scores(mask);
        return raw[i] === raw[j] ? 0.5 : Number(raw[i] > raw[j]);
      };
      const observe = (fullMask: number, openMask = fullMask, duelMask = fullMask): Observation => {
        const full = outcome(j, fullMask);
        return {
          source,
          claim,
          sameFamily,
          full,
          open: i === j ? full : outcome(j, openMask, true),
          nearest: nearest[i] === j,
          duel: comparePair(duelMask),
          pilotDuel: comparePair(fullMask),
        };
      };
      cases.quick.push(observe(0));
      cases.fixed.push(observe(FIXED));
      cases.standard.push(observe(ALL));
      for (const v of ["targeted", "transfer"] as const) {
        cases[v].push(observe(fullPlan[v], openPlan[v], duelPlan[v]));
      }
      // Post-hoc safety check. The trigger only sees the 45-probe result.
      for (const method of ["fixed", "targeted"] as const) {
        const first = cases[method].at(-1)!;
        const final = cases.standard.at(-1)!;
        const extended = shouldExtend(rival, first.full);
        const extendedOpen = i !== j && shouldExtend(absent, first.open);
        const follow = extended ? final : first;
        cases[method === "fixed" ? "fixedPlus" : "targetedPlus"].push({
          ...follow,
          extended,
          extendedOpen,
          open: i === j ? follow.full : extendedOpen ? final.open : first.open,
        });
      }
      if (sameFamily) {
        traces.push({
          source,
          claim,
          rival: ids[rival] ?? null,
          absent: i === j ? null : (ids[absent] ?? null),
          selected: names(fullPlan.targeted),
          openSelected: i === j ? null : names(openPlan.targeted),
          transfer: names(fullPlan.transfer),
          openTransfer: i === j ? null : names(openPlan.transfer),
        });
      }
      for (const [k, mask] of followups.entries()) uniform[k].push(observe(mask));
    }
  }
  const controls = uniform.map((rows) => assess(rows, target));
  const metrics = variants.map((method) => ({ method, ...assess(cases[method], target) }));
  const familyCases = cases.quick.flatMap(({ source, claim, sameFamily }, k) => {
    if (!sameFamily) return [];
    const details = variants.map((method) => cases[method][k]);
    const all = uniform.map((r) => r[k]);
    return [
      {
        source,
        claim,
        nearest: details[0].nearest,
        pilotDuel: details.map((r) => r.pilotDuel),
        full: details.map((r) => r.full),
        open: details.map((r) => r.open),
        duel: details.map((r) => r.duel),
        uniformDuel: all.reduce((s, r) => s + r.duel, 0) / all.length,
        uniform90: all.filter((r) => r.open >= 90).length / all.length,
      },
    ];
  });
  return {
    metrics: [...metrics, { method: "uniform", ...average(controls) }],
    controls,
    traces,
    familyCases,
  };
}
