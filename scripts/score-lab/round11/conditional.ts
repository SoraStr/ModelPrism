import assert from "node:assert/strict";
import type { Current } from "../round10/collect.js";
import { adjust, type Evidence, type Vector } from "../round10/metric.js";

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

// The self-kernel includes the diagonal K(x,x)=1. Estimate agreement
// between two different draws, then put back the finite-sample terms for
// an independent three-answer query and a reference of the observed depth.
export function repeatability(ref: Vector) {
  const values: number[] = [];
  for (const { rgb, self } of ref.values()) {
    const n = rgb.length;
    if (n < 2) continue;
    const cross = Math.max(0, Math.min(1, (n * self - 1) / (n - 1)));
    const expectedSelf = (k: number) => cross + (1 - cross) / k;
    values.push(cross / Math.sqrt(expectedSelf(n) * expectedSelf(3)));
  }
  return values.length >= 16 ? mean(values) : null;
}

export interface Observation {
  study: string;
  route: string;
  claim: string;
  expected: number | null;
  evidence: Evidence;
  full: Current;
  open?: Current;
}
export interface Calibration {
  center: number;
  slope: number;
  cutoff: number;
}

// Learn one trend from model means, not a per-ID lookup. The development
// models have overlapping splits. Each identity receives one vote.
export function fit(dev: Observation[], cutoff: number): Calibration {
  const groups = new Map<string, { x: number; y: number }[]>();
  for (const e of dev) {
    assert.equal(e.study, "dev");
    if (e.open || e.expected == null || e.evidence.shared < 16) continue;
    assert.equal(e.route, e.claim);
    const a = groups.get(e.route) ?? [];
    a.push({ x: e.expected, y: e.evidence.aligned });
    groups.set(e.route, a);
  }
  assert(groups.size >= 2);
  const rows = [...groups.values()].map((g) => ({
    x: mean(g.map((v) => v.x)),
    y: mean(g.map((v) => v.y)),
  }));
  const center = mean(rows.map((r) => r.x)),
    y = mean(rows.map((r) => r.y));
  const variance = mean(rows.map((r) => (r.x - center) ** 2));
  const cov = mean(rows.map((r) => (r.x - center) * (r.y - y)));
  return { center, slope: variance > 1e-12 ? Math.min(1, Math.max(0, cov / variance)) : 0, cutoff };
}

export const methods = ["current", "bounded", "partial", "conditional", "guarded"] as const;
export type Method = (typeof methods)[number];

export function score(
  c: Current,
  evidence: Evidence,
  expected: number | null,
  model: Calibration,
  method: Method,
) {
  if (method === "current") return c.score;
  const original = adjust(c, evidence, model.cutoff);
  if (
    method === "bounded" ||
    expected == null ||
    !c.eligible ||
    evidence.shared < 16 ||
    c.base <= 80
  )
    return original;
  const shift = Math.max(-4, Math.min(4, 75 * model.slope * (model.center - expected)));
  const aligned = evidence.aligned + ((method === "partial" ? 0.5 : 1) * shift) / 75;
  const next = adjust(c, { ...evidence, aligned }, model.cutoff);
  // Restore an overly harsh reduction only up to the original score.
  // A noisy reference alone must never create a new high score.
  return method === "guarded" ? Math.min(next, Math.max(c.score, original)) : next;
}
