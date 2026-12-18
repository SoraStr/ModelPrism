// Replay development folds from source, without reading any earlier score cache.
import assert from "node:assert/strict";
import { identity } from "../round9/panel.js";
import { resample, type Window } from "../round12/collect.js";
import { checkedFold } from "./checkpoint.js";
import { rebuilt, s6Routes, save } from "./data.js";

const group = process.env.SCORE_LAB_GROUP;
const schedules = [
  ["old14_s6a", s6Routes, 70, 170],
  ["old14_rebuilt", rebuilt, 40, 60],
  ["old15_s6a", s6Routes, 170, 270],
  ["old15_rebuilt", rebuilt, 60, 110],
] as const;
const parts = schedules.flatMap(([study, corpus, start, end]) =>
  Array.from({ length: 5 }, (_, i) => ({
    id: study + "_" + i,
    study,
    corpus,
    start: start + (i * (end - start)) / 5,
    end: start + ((i + 1) * (end - start)) / 5,
  })),
);
assert(!group || parts.some((p) => p.id === group));
for (const { id, study, corpus, start, end } of parts) {
  if (group && id !== group) continue;
  const ids = new Set([...corpus.keys()].map(identity));
  const rows: Window[] = [];
  for (const f of resample(corpus, start, end)) {
    const batch = await checkedFold({ ...f, study }, ids);
    assert.equal(batch.length, corpus.size);
    assert(batch.every((w) => w.same?.scored && w.alternatives === ids.size - 1));
    rows.push(...batch);
    console.log(id, f.fold, rows.length);
  }
  save(id, rows);
}
