import assert from "node:assert/strict";
import { key, cell, type Corpus } from "../datasets.js";

type Window = { fold: string; refs: Corpus; queries: Corpus };

// S2 uses start-reference-query, for example 1-0-2 and 4-0-2.
// Group by the two deployments, never by the start and reference alone.
export function* sixDrawReferences(windows: Window[]) {
  const directions = new Map<string, Window[]>();
  for (const w of windows) {
    const [start, reference, query] = w.fold.split("-");
    assert((start === "1" || start === "4") && reference && query && reference !== query);
    const k = reference + "-" + query;
    directions.set(k, [...(directions.get(k) ?? []), w]);
  }
  for (const [k, pair] of directions) {
    pair.sort((a, b) => a.fold.localeCompare(b.fold));
    assert.deepEqual(
      pair.map((w) => w.fold),
      ["1-" + k, "4-" + k],
    );
    const refs: Corpus = new Map();
    for (const [id, first] of pair[0].refs) {
      const rows = [...first, ...pair[1].refs.get(id)!];
      assert.equal(rows.length, 120);
      assert.equal(new Set(rows.map(cell)).size, 20);
      assert.equal(new Set(rows.map(key)).size, 120, "S2 repeats must be disjoint");
      assert(rows.every((s) => s.rep >= 1 && s.rep <= 6 && Number.isInteger(s.rep)));
      refs.set(id, rows);
    }
    assert.equal(refs.size, pair[1].refs.size);
    yield { refs, pair };
  }
}
