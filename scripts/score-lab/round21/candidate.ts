import type { CellSummary } from "../../../src/core/types.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { diagnose as previous } from "../round20/candidate.js";

type Cells = Record<string, CellSummary>;
type Colors = CellSummary["rgb_arr"];

function similarity(x: Colors, y: Colors) {
  const values = x.flatMap((a) => y.map((b) =>
    Math.exp(-a.reduce((s, c, i) => s + (c - b[i]) ** 2, 0) / 200)));
  return values.reduce((s, k) => s + k, 0) / values.length;
}

export function diagnose(q: Cells, r: Cells) {
  const d = previous(q, r);
  let hexMismatch = 0;
  for (const key of Object.keys(q).sort()) {
    const a = q[key].rgb_arr, b = r[key]?.rgb_arr;
    if (!key.startsWith("hex_") || a.length < 2 || !b || b.length < 2) continue;
    const cross = similarity(a, b);
    const excess = Math.max(0, (similarity(a, a) + similarity(b, b)) / 2 - cross);
    hexMismatch += excess * (1 - cross) / 14;
  }
  return { ...d, hexMismatch };
}
export type Diagnostic = ReturnType<typeof diagnose>;

export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const v5 = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return v5;
  const preChannel = before + channel;
  const spread = Math.min(
    250 * (d.spread - 0.18), 40 * d.gap - 5,
    100 * (d.recurrence + d.difference - 0.42), 100 * d.languageGap,
  );
  const loss = Math.max(
    0, spread, 120 * (d.repeat - 0.4), 150 * d.contrast, preChannel - d.target,
    500 * (d.formatGap * d.formatSpread - 0.05), Math.min(3, 150 * (d.hexMismatch - 0.135)),
  );
  return Math.min(v5, before - Math.max(0, Math.min(6, preChannel - 84, Math.round(loss + 1e-9))));
}
