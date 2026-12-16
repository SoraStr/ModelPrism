import assert from "node:assert/strict";
import { groupSamplesByCell, type CellSummary } from "../../../src/core/index.js";
import { tasks } from "../selection.js";

export const widths = [3, 15, 45];
const octants = ["black", "blue", "green", "cyan", "red", "magenta", "yellow", "white"];
const scales = tasks.flatMap((task) => widths.map((width) => task + "@" + width));
export const featureNames = [
  ...scales,
  ...octants.map((x) => "rgb/" + x),
  ...tasks.map((x) => "syntax/" + x),
];
export const offsets = { regions: scales.length, syntax: scales.length + octants.length };
type RGB = [number, number, number];
type Sample = Pick<CellSummary, "rgb_arr" | "syntax_counts">;

export function octantMass(colors: RGB[]) {
  const mass = Array<number>(8).fill(0);
  for (const x of colors) {
    for (let i = 0; i < 8; i++) {
      let p = 1;
      for (let d = 0; d < 3; d++) {
        const a = x[d] / 100;
        p *= i & (4 >> d) ? a : 1 - a;
      }
      mass[i] += p / colors.length;
    }
  }
  return mass;
}

export function kernel(a: RGB[], b: RGB[]) {
  const sums = widths.map(() => 0);
  for (const x of a)
    for (const y of b) {
      const d2 = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      for (let k = 0; k < widths.length; k++) sums[k] += Math.exp(-d2 / (2 * widths[k] ** 2));
    }
  return sums.map((x) => x / (a.length * b.length));
}

export function prepare(cells: Record<string, Sample>) {
  const out = new Map<
    string,
    { index: number; rgb: RGB[]; self: number[]; region: number[]; syntax: Map<string, number> }
  >();
  for (const [key, c] of Object.entries(cells).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const [task, lang] = key.split("|");
    const index = tasks.findIndex((t) => t === task);
    const rgb = c.rgb_arr;
    if (index < 0 || !["en", "zh"].includes(lang) || !rgb.length) continue;
    const n = Object.values(c.syntax_counts).reduce((s, x) => s + x, 0);
    const syntax = new Map(Object.entries(c.syntax_counts).map(([k, v]) => [k, Math.sqrt(v / n)]));
    out.set(key, { index, rgb, self: kernel(rgb, rgb), region: octantMass(rgb), syntax });
  }
  return out;
}
export type Panel = ReturnType<typeof prepare>;
export function features(a: Panel, b: Panel) {
  const v = Array<number>(featureNames.length).fill(0);
  let shared = 0;
  for (const [key, x] of a) {
    const y = b.get(key);
    if (!y) continue;
    shared++;
    const offset = x.index * widths.length;
    const cross = kernel(x.rgb, y.rgb);
    for (let k = 0; k < widths.length; k++) {
      v[offset + k] += Math.max(0, (x.self[k] + y.self[k]) / 2 - cross[k]);
    }
    for (let k = 0; k < 8; k++) v[offsets.regions + k] += (x.region[k] - y.region[k]) ** 2 / 8;
    if (x.syntax.size && y.syntax.size) {
      let overlap = 0;
      for (const [k, val] of x.syntax) overlap += val * (y.syntax.get(k) ?? 0);
      v[offsets.syntax + x.index] += Math.max(0, 1 - overlap);
    }
  }
  assert(shared >= 0.6 * Math.max(a.size, b.size) && shared >= 6, "Insufficient comparable cells");
  return v.map((x) => (x * tasks.length) / shared);
}

export const samplesToPanel = (s: Parameters<typeof groupSamplesByCell>[0]) =>
  prepare(groupSamplesByCell(s));
