import type { CellSummary } from "../../../src/core/types.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { diagnose as diagnoseV7 } from "../round18/candidate.js";

type Cells = Record<string, CellSummary>;

// Reference calculation by color counts, independent of product pair loops.
function frequencies(cell: CellSummary) {
  const counts = new Map<string, number>();
  for (const rgb of cell.rgb_arr) {
    const key = rgb.join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const n = cell.rgb_arr.length;
  const repeats = [...counts.values()].reduce((s, f) => s + f * (f - 1), 0) / (n * (n - 1));
  return { counts, repeats, n };
}

export function diagnose(q: Cells, ref: Cells) {
  const previous = diagnoseV7(q, ref);
  let left = 0, right = 0, difference = 0;
  for (const k of Object.keys(q).sort()) {
    if (q[k].rgb_arr.length < 2 || (ref[k]?.rgb_arr.length ?? 0) < 2) continue;
    const a = frequencies(q[k]), b = frequencies(ref[k]);
    left += a.repeats / 20;
    right += b.repeats / 20;
    for (const key of new Set([...a.counts.keys(), ...b.counts.keys()])) {
      const x = (a.counts.get(key) ?? 0) / a.n;
      const y = (b.counts.get(key) ?? 0) / b.n;
      difference += (x - y) ** 2 / 40;
    }
  }
  return { ...previous, recurrence: Math.sqrt(left * right), difference };
}

export type Diagnostic = ReturnType<typeof diagnose>;
export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const v5 = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return v5;
  const preChannel = before + channel;
  const spread = Math.min(
    250 * (d.spread - 0.18),
    40 * d.gap - 5,
    100 * (d.recurrence + d.difference - 0.42),
  );
  const loss = Math.max(0, spread, 120 * (d.repeat - 0.34), 150 * d.contrast, preChannel - d.target);
  const room = Math.min(6, Math.max(0, preChannel - 84));
  return Math.min(v5, before - Math.min(room, Math.round(loss + 1e-9)));
}
