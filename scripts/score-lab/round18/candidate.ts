// Frozen offline implementation. The deployed implementation computes the
// same quantities in a single pass per pair of cells.
import type { CellSummary } from "../../../src/core/types.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { diagnose as diagnoseV6 } from "../round17/candidate.js";

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];
type Loss = (p: RGB, r: RGB) => number;
function avg(a: RGB[], b: RGB[], loss: Loss, within = false) {
  const values = a.flatMap((x, i) => b.flatMap((y, j) => within && i === j ? [] : [loss(x, y)]));
  return values.reduce((x, y) => x + y, 0) / values.length;
}

export function diagnose(q: Cells, ref: Cells) {
  const base = diagnoseV6(q, ref);
  const wide: Loss = (a, b) => 1 - Math.exp(-a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / 4050);
  const smooth: Loss = (a, b) =>
    a.reduce((s, x, i) => s + 1 - Math.exp(-((x - b[i]) ** 2) / 1800), 0) / 3;
  const absolute: Loss = (a, b) => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / 300;
  const different: Loss = (a, b) => +a.some((v, i) => b[i] !== v);
  let mismatch = 0, gap = 0, peak = 0, component = 0, background = 0, count = 0;
  for (const key of Object.keys(q).sort()) {
    const a = q[key].rgb_arr, b = ref[key]?.rgb_arr;
    if (!b || a.length < 2 || b.length < 2) continue;
    const distance = (loss: Loss) => Math.max(0,
      avg(a, b, loss) - (avg(a, a, loss) + avg(b, b, loss)) / 2);
    mismatch += distance(different) / 20;
    if (!key.includes("_random|")) continue;
    count++;
    gap += Math.abs(avg(a, a, wide, true) - avg(b, b, wide, true)) / 4;
    peak = Math.max(peak, avg(a, b, smooth) - (avg(a, a, smooth, true) + avg(b, b, smooth, true)) / 3);
    component = Math.max(component, distance(smooth));
    background += distance(absolute) / 4;
  }
  const target = Math.max(90, Math.min(100, 104 - 48 * mismatch - 18 * peak));
  const contrast = count === 4 ? Math.max(0, component - 2.25 * (0.05 + background)) : 0;
  return { ...base, target, gap, contrast };
}

export type Diagnostic = ReturnType<typeof diagnose>;
export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const previous = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return previous;
  const visible = before + channel;
  const deduction = Math.max(
    0, Math.min(250 * (d.spread - 0.185), 20 * d.gap - 1.5),
    120 * (d.repeat - 0.34), 150 * d.contrast, visible - d.target,
  );
  return Math.min(previous, before - Math.max(0, Math.min(6, visible - 84, Math.round(deduction + 1e-9))));
}
