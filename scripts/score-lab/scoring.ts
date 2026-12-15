import assert from "node:assert/strict";
import type { Pair } from "./features.js";

// Prior mass of two queries per bin. Keep the raw score in empty regions.
const centers = Array.from({ length: 21 }, (_, i) => i * 5);
type Pool = { start: number; mass: number; support: number };
const rate = (p: Pool) => p.support / p.mass;

export function fitCurve(rows: Pair[]): number[] {
  assert(rows.length && rows.every((r) => r.split === "fit"), "Use only development windows");
  const bins = centers.map((c, start) => ({ start, mass: 2, support: 2 * c }));
  const group = (r: Pair) => r.source + "|" + r.start;
  const negatives = new Map<string, number>();
  for (const r of rows) {
    if (r.claim !== r.source) negatives.set(group(r), (negatives.get(group(r)) ?? 0) + 1);
  }
  for (const r of rows) {
    const positive = r.claim === r.source;
    const w = positive ? 1 : 0.5 / negatives.get(group(r))! + (r.hard ? 0.5 : 0);
    const bin = bins[Math.round(r.raw / 5)];
    bin.mass += w;
    if (positive) bin.support += 100 * w;
  }

  // Weighted pool-adjacent-violators algorithm. An improved absolute match
  // may never lower the calibrated support, even in sparsely sampled bins.
  const pools: Pool[] = [];
  for (const bin of bins) {
    pools.push(bin);
    while (pools.length > 1 && rate(pools.at(-2)!) > rate(pools.at(-1)!)) {
      const right = pools.pop()!;
      const left = pools.at(-1)!;
      left.mass += right.mass;
      left.support += right.support;
    }
  }
  return centers.map((_, i) => rate(pools.filter((p) => p.start <= i).at(-1)!));
}

export function interpolate(curve: number[], raw: number): number {
  const i = Math.floor(raw / 5);
  const fraction = raw / 5 - i;
  return curve[i] + fraction * ((curve[i + 1] ?? curve[i]) - curve[i]);
}

export interface Policy {
  curve: number[];
  strength: number;
}

export function score(raw: number, rival: number, policy: Policy) {
  const fitted = interpolate(policy.curve, raw);
  // Limit extrapolation from the development cohort. Only a close, strong
  // competitor can lower support. Its disappearance can never add a bonus.
  const anchored = raw + Math.max(-5, Math.min(5, fitted - raw));
  const ambiguity = Math.min(10, Math.max(0, rival - 70), Math.max(0, rival - raw + 10));
  const guarded = Math.max(0, anchored - policy.strength * ambiguity);
  // Iteration 2. Fade the learned adjustment at the two decision boundaries.
  // Keep a near tie from turning ambiguity into a strong rejection.
  const mid = Math.max(0, Math.min(1, (raw - 60) / 12.5, (90 - raw) / 12.5));
  const exposure = Math.max(0, Math.min(1, (raw - 60) / 20));
  const limited = raw + mid * (anchored - raw) - exposure * policy.strength * ambiguity;
  return {
    raw,
    fitted: Math.round(fitted),
    anchored: Math.round(anchored),
    guarded: Math.round(guarded),
    limited: Math.round(limited),
  };
}

export function calibrate(pairs: Pair[]) {
  const curve = fitCurve(pairs.filter((r) => r.split === "fit"));
  const cal = pairs.filter((r) => r.split === "cal" && (r.source === r.claim || r.hard));
  assert(cal.length > 0);
  // Equal mass on the same-label and preselected nearest-label pairs.
  // No test outcomes or unlabelled user logs enter parameter selection.
  const search = [0, 0.25, 0.5, 0.75, 1].map((strength) => {
    let loss = 0;
    for (const r of cal) {
      const pred = score(r.raw, r.rival, { curve, strength }).guarded;
      loss += (pred / 100 - Number(r.claim === r.source)) ** 2;
    }
    return { strength, loss: loss / cal.length };
  });
  const best = search.reduce((a, b) => (a.loss <= b.loss ? a : b));
  return { curve, strength: best.strength, search };
}
