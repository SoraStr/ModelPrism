// Frozen reference implementation. No access to the candidate list or identities.
import type { CellSummary } from "../../../src/core/types.js";
import { orthogonalDiagnostics, scoreOrthogonal } from "../round16/candidate.js";

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];
type Colors = CellSummary["rgb_arr"];
type Loss = (x: RGB, y: RGB) => number;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const exact: Loss = (x, y) => Number(x.some((v, i) => v !== y[i]));
const wide: Loss = (x, y) =>
  1 - Math.exp(-x.reduce((s, v, i) => s + (v - y[i]) ** 2, 0) / 4050);
const component: Loss = (x, y) => mean(x.map((v, i) => 1 - Math.exp(-((v - y[i]) ** 2) / 1800)));

function losses(a: Colors, b: Colors, f: Loss) {
  const pairs = (p: Colors, q: Colors, omit = false) =>
    mean(p.flatMap((x, i) => q.flatMap((y, j) => omit && i === j ? [] : [f(x, y)])));
  const x = pairs(a, a, true);
  const y = pairs(b, b, true);
  return { x, y, z: pairs(a, b), px: pairs(a, a), py: pairs(b, b) };
}

export function diagnose(q: Cells, r: Cells) {
  const v5 = orthogonalDiagnostics(q, r);
  const cells = Object.keys(q).sort().filter((k) =>
    q[k].rgb_arr.length >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2);
  const rows = cells.map((k) => {
    const a = q[k].rgb_arr, b = r[k].rgb_arr;
    const w = losses(a, b, wide), e = losses(a, b, exact);
    const c = losses(a, b, component);
    return {
      x: 1 - e.px, y: 1 - e.py, cross: 1 - e.z,
      hex: k.startsWith("hex_") ? 2 * Math.sqrt(w.x * w.y) / 3 : 0,
      random: k.includes("_random|") ? Math.max(0, w.z - 2 * Math.min(w.x, w.y) / 3) : 0,
      peak: k.includes("_random|") ? Math.max(0, c.z - (c.x + c.y) / 3) : 0,
      gap: Math.max(0, e.z - Math.min(e.x, e.y)),
      dispersion: Math.abs(e.x - e.y),
      favorite: k.includes("_favorite|") ? Math.max(0, e.z - (e.x + e.y) / 2) : 0,
      mismatch: Math.max(0, e.z - (e.px + e.py) / 2),
    };
  });
  const sum = (key: keyof typeof rows[number]) => rows.reduce((s, a) => s + a[key], 0);
  const cosine = cells.length ? sum("cross") / Math.sqrt(sum("x") * sum("y")) : 1;
  const distinct = Math.min(1, Math.max(0, 3.5 * (1 - cosine)));
  const spread = distinct * (sum("hex") / 14 + 0.35 * sum("random") / 4);
  const repeat = (sum("gap") + sum("dispersion") / 4) / 20 + sum("favorite") / 8;
  const target = 104 - 45 * sum("mismatch") / 20 - 20 * Math.max(0, ...rows.map((a) => a.peak));
  return { ...v5, spread, repeat, target: Math.max(90, Math.min(100, target)) };
}

export type Diagnostic = ReturnType<typeof diagnose>;

export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const previous = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return previous;
  const visible = before + channel;
  const loss = Math.round(1e-9 + Math.max(
    0, 250 * (d.spread - 0.183), 120 * (d.repeat - 1 / 3), visible - d.target,
  ));
  return Math.min(previous, before - Math.max(0, Math.min(6, visible - 84, loss)));
}
