import assert from "node:assert/strict";
import {
  groupSamplesByCell,
  summarizeReferenceCell,
  type ProbeSample,
  type ReferenceModel,
} from "../../../src/core/index.js";
import { kernel, prepare, type Panel } from "../round7/features.js";
import { tasks } from "../selection.js";
import type { Current } from "./collect.js";

const keys = tasks.flatMap((t) => [t + "|en", t + "|zh"]).sort();
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const query = (samples: ProbeSample[]) => prepare(groupSamplesByCell(samples));

export function reference(m: ReferenceModel, cot = false) {
  const map = (cot && m.cotCells) || m.cells;
  return prepare(
    Object.fromEntries(keys.filter((k) => map[k]).map((k) => [k, summarizeReferenceCell(map[k])])),
  );
}

// All three scales contribute equally. Average models first so high-volume
// providers cannot dominate the background for a particular question.
export function background(refs: Panel[]) {
  const bg = new Map<string, { refs: Panel[]; self: number }>();
  for (const k of keys) {
    const live = refs.filter((r) => r.has(k));
    assert(live.length >= 2);
    let sum = 0;
    for (const a of live) for (const b of live) sum += avg(kernel(a.get(k)!.rgb, b.get(k)!.rgb));
    bg.set(k, { refs: live, self: sum / live.length ** 2 });
  }
  return bg;
}

export type Background = ReturnType<typeof background>;
export function describe(p: Panel, bg: Background) {
  const out = new Map<string, { rgb: [number, number, number][]; self: number; common: number }>();
  for (const [k, item] of p) {
    const { refs } = bg.get(k)!;
    const common = avg(refs.map((r) => avg(kernel(item.rgb, r.get(k)!.rgb))));
    out.set(k, { rgb: item.rgb, self: avg(item.self), common });
  }
  return out;
}
export type Vector = ReturnType<typeof describe>;

export function compare(a: Vector, b: Vector, bg: Background) {
  let aligned = 0,
    specific = 0,
    shared = 0;
  for (const k of keys) {
    const x = a.get(k),
      y = b.get(k);
    if (!x || !y) continue;
    const cross = avg(kernel(x.rgb, y.rgb));
    aligned += cross / Math.sqrt(x.self * y.self);
    specific += cross - x.common - y.common + bg.get(k)!.self;
    shared++;
  }
  return {
    aligned: shared ? aligned / shared : 0,
    specific: shared ? specific / shared : 0,
    shared,
  };
}
export type Evidence = ReturnType<typeof compare>;

export function quartile(values: number[]) {
  assert(values.length && values.every(Number.isFinite));
  return [...values].sort((a, b) => a - b)[Math.round((values.length - 1) / 4)];
}

export const checks = ["current", "bounded", "plusTwo", "plusOne", "downOnly"] as const;
export const methods = [...checks, "alignment", "soft", "strict"] as const;
export type Method = (typeof methods)[number];

// Apply the correction to color evidence, then restore all pre-existing channel
// and confidence adjustments. Never reinterpret a mismatch as a match.
export function adjust(current: Current, e: Evidence, cutoff: number, method: Method = "bounded") {
  if (method === "current" || !current.eligible || current.base <= 80 || e.shared < 16)
    return current.score;
  const slope = method === "soft" ? 70 : method === "strict" ? 80 : 75;
  const target = 100 - slope * (1 - e.aligned);
  const distinctive = method === "alignment" || e.specific >= cutoff;
  const lift = method === "downOnly" ? 0 : method === "plusOne" ? 1 : method === "plusTwo" ? 2 : 3;
  const upper = current.base + (distinctive ? lift : -1);
  const base = Math.round(Math.max(80, current.base - 6, Math.min(upper, target)));
  return Math.min(100, Math.max(0, base + current.offset));
}
