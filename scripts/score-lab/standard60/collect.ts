import assert from "node:assert/strict";
import { identity } from "../round9/panel.js";
import { resample, type Window } from "../round12/collect.js";
import { checkedFold } from "./checkpoint.js";
import { rebuilt, s6Routes, save, schedule } from "./data.js";

const group = process.env.SCORE_LAB_GROUP;
assert(!group || schedule.some((s) => s.id === group));
for (const { id, study, start, end } of schedule) {
  if (group && id !== group) continue;
  const corpus = study === "s6a" ? s6Routes : rebuilt;
  const identities = new Set([...corpus.keys()].map(identity));
  const rows: Window[] = [];
  for (const f of resample(corpus, start, end)) {
    assert.equal(f.library.modelCount, identities.size);
    const batch = await checkedFold({ ...f, study }, identities);
    assert.equal(batch.length, corpus.size);
    assert(batch.every((w) => w.same?.scored && w.alternatives === identities.size - 1));
    rows.push(...batch);
    console.log(id, f.fold, rows.length);
  }
  save(id, rows);
}
