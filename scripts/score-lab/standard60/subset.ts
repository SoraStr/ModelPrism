import assert from "node:assert/strict";
import { resample, type Window } from "../round12/collect.js";
import { rebuilt, save, subset } from "./data.js";
import { checkedFold } from "./checkpoint.js";

const small: Window[] = [];
const large: Window[] = [];
const full = resample(rebuilt, 110, 130);
for (const f of resample(subset, 110, 130)) {
  const next = full.next();
  assert(!next.done);
  const g = next.value;
  assert(g && g.fold === f.fold);
  const queries = new Map([...g.queries].filter(([k]) => subset.has(k)));
  assert.deepEqual(queries, f.queries);
  const models = g.library.models.filter((m) => subset.has(m.id));
  // Compare the underlying cells. Generation timestamps can differ.
  assert.deepEqual(
    models.map((m) => [m.id, m.cells]),
    f.library.models.map((m) => [m.id, m.cells]),
  );
  for (const [study, library, out] of [
    ["subset39", f.library, small],
    ["subset123", g.library, large],
  ] as const) {
    const rows = await checkedFold({ study, fold: f.fold, queries, library }, new Set());
    assert(rows.every((w) => w.alternatives === library.modelCount - 1));
    out.push(...rows);
  }
  console.log(f.fold, small.length, large.length);
}
assert(full.next().done && small.length === 1560 && large.length === 1560);
save("subset", [...small, ...large]);
