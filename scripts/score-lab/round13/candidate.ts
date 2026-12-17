import type { CellSummary } from "../../../src/core/index.js";

type RGB = CellSummary["rgb_arr"];
type Cells = Record<string, CellSummary>;
function pairs(x: RGB, y: RGB, within = false) {
  let narrow = 0,
    wide = 0,
    exact = 0;
  for (const a of x)
    for (const b of y) {
      const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      narrow += Math.exp(-d / 18);
      wide += Math.exp(-d / 4050);
      exact += +(d === 0);
    }
  const n = x.length * y.length;
  return {
    narrow: narrow / n,
    wide: wide / n,
    exact: within ? (exact - x.length) / (n - x.length) : exact / n,
  };
}

export function diagnostics(query: Cells, reference: Cells) {
  let paired = 0,
    hex = 0,
    wide = 0,
    fine = 0,
    gaps = 0,
    exact = 0;
  for (const k of Object.keys(query).sort()) {
    const x = query[k].rgb_arr,
      y = reference[k]?.rgb_arr;
    if (!y || x.length < 2 || y.length < 2) continue;
    const a = pairs(x, x, true),
      b = pairs(y, y, true),
      c = pairs(x, y);
    fine += Math.max(0, (a.narrow + b.narrow) / 2 - c.narrow);
    gaps += 1 - c.narrow;
    exact += (a.exact + b.exact) / 2 - c.exact;
    if (k.startsWith("hex_")) {
      hex++;
      wide += Math.max(0, 0.8 - c.wide);
    }
    paired++;
  }
  return {
    paired,
    hex,
    tail: wide / Math.max(hex, 1),
    fine: fine / Math.max(paired, 1),
    gap: gaps / Math.max(paired, 1),
    exact: exact / Math.max(paired, 1),
  };
}
export type Diagnostic = ReturnType<typeof diagnostics>;
export function candidate(d: Diagnostic) {
  const broad = 110 - 60 * (d.tail + 0.8 * d.fine + 0.2 * d.gap);
  const exact = 100 - 200 * d.exact;
  const coverage = d.paired < 12 ? 79 : d.paired < 16 ? 84 : 100;
  return Math.min(coverage, Math.max(80, Math.round(Math.min(broad, exact))));
}
