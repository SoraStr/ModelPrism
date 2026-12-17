import type { CellSummary } from "../../../src/core/index.js";
import type { Diagnostic } from "../round13/candidate.js";
import { boundedSupport } from "../round14/candidate.js";

type Cells = Record<string, CellSummary>;
type Colors = CellSummary["rgb_arr"];

// The experiment uses a direct all-pairs computation, distinct from the
// production histogram. Every task-language cell has unit mass on each side.
function overlap(a: Colors, b: Colors): number {
  let total = 0;
  for (const x of a)
    for (const y of b) if (x[0] === y[0] && x[1] === y[1] && x[2] === y[2]) total++;
  return total / (a.length * b.length);
}

export function crossCellContrast(query: Cells, reference: Cells, d: Diagnostic): Diagnostic {
  if (d.paired < 16) return d;
  const groups = Object.keys(query)
    .sort()
    .flatMap((k) => {
      const x = query[k].rgb_arr,
        y = reference[k]?.rgb_arr;
      return y && x.length >= 2 && y.length >= 2 ? [{ x, y }] : [];
    });
  let cross = 0;
  for (let i = 0; i < groups.length; i++) {
    const { x, y } = groups[i];
    for (let j = 0; j < i; j++) {
      const { x: a, y: b } = groups[j];
      cross += overlap(x, a) + overlap(y, b) - overlap(x, b) - overlap(y, a);
    }
  }
  return { ...d, exact: d.exact + (0.75 * cross) / groups.length };
}

export function scoreWithRecurrence(before: number, channel: number, corrected: Diagnostic) {
  return boundedSupport(before, channel, corrected);
}
