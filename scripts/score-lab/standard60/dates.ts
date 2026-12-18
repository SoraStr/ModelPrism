// Supplement only. The underlying observations have been used in older studies.
// Split by date and target ID. Never pool an October reference with November queries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { samplesToReferenceModel, type ProbeSample } from "../../../src/core/index.js";
import { key, masked, sha, type Corpus } from "../datasets.js";
import { loadGateways } from "../partition.js";
import { identity } from "../round9/panel.js";
import { natural, type Window } from "../round12/collect.js";
import { csv, measure } from "../round12/report.js";
import { checkedFold } from "./checkpoint.js";
import type { Scores } from "./compare.js";
import { dir, hashes, rebuilt, root, save } from "./data.js";

const inputs = { ...hashes };
const gateways = loadGateways(root, inputs);
const links: { model: string; paired_cf_id: string }[] = JSON.parse(
  readFileSync(
    join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"),
    "utf8",
  ),
).targets;
const names = new Map(links.map((p) => [p.paired_cf_id, identity(p.model)]));
assert.equal(names.size, 14);
const early: Corpus = new Map();
for (const file of ["exp_40u15r", "exp_heldout_confirm"]) {
  const bytes = readFileSync(join(root, "data", file + ".jsonl"));
  assert.equal(sha(bytes), hashes[file]);
  for (const line of bytes.toString().trim().split("\n")) {
    const sample: ProbeSample = JSON.parse(line);
    const name = names.get(sample.target_id!);
    if (!name || sample.rep > 6 || sample.temperature !== 1 || !["en", "zh"].includes(sample.lang))
      continue;
    assert(sample.timestamp_utc?.startsWith("2026-10-"));
    const entries = early.get(name) ?? [];
    entries.push(masked(sample));
    early.set(name, entries);
  }
}
assert.equal(early.size, 14);
const complete = (samples: ProbeSample[]) => {
  assert.equal(samples.length, 120);
  assert.equal(new Set(samples.map(key)).size, 120);
  assert(samples.every((r) => r.rep >= 1 && r.rep <= 6));
};
for (const rows of early.values()) complete(rows);
for (const gateway of [gateways.cf, gateways.or]) {
  for (const [id, values] of gateway) {
    complete(values);
    assert(early.has(identity(id)));
    assert(values.every((r) => r.timestamp_utc?.startsWith("2026-11-")));
  }
}
// Disjoint identities from the synthetic catalogue add real near-neighbor
// choices. No claim that their timestamps or response syntax are recoverable.
const background = [...rebuilt].filter(([id]) => !early.has(identity(id)));
const rows: Window[] = [];
const effects: Record<string, string | number>[] = [];
const report: Record<string, string | number>[] = [];
for (const depth of [3, 6]) {
  const models = [...early, ...background].map(([id, records]) =>
    samplesToReferenceModel(
      records.filter((s) => s.rep <= depth),
      { id, isCustom: false },
    ),
  );
  assert.equal(new Set(models.map((m) => identity(m.id))).size, models.length);
  const library = {
    models,
    modelCount: models.length,
    generatedAt: "",
    version: "October",
    protocol: "rgb100",
  };
  for (const [name, corpus] of [
    ["CF", gateways.cf],
    ["OR", gateways.or],
  ] as const) {
    const study = "October_to_November_" + name + "_d" + depth;
    const block: Window[] = [];
    for (const reps of natural) {
      const queries = new Map(
        [...corpus].map(([id, arr]) => [id, arr.filter((s) => reps.includes(s.rep))]),
      );
      const batch = await checkedFold(
        { study, fold: reps.join(""), queries, library },
        new Set(queries.keys()),
        inputs,
      );
      assert.equal(batch.length, 14);
      block.push(...batch);
      console.log(study, reps.join(""), batch.length);
    }
    rows.push(...block);
    for (const w of block) {
      const s = w.same as Scores;
      effects.push({
        study,
        fold: w.fold,
        route: w.route,
        scored: +s.scored,
        verdict: s.verdict,
        legacy: s.before,
        v3: s.after,
        v5: s.v5,
        v7: s.v7,
        v8: s.v8,
        v9: s.v9,
        v10: s.v10,
      });
    }
    for (const method of ["before", "after", "v5", "v7", "v8", "v9", "v10"] as const) {
      const stats = measure(block, (r) => (r as Scores)[method]);
      report.push({
        study,
        referenceCount: models.length,
        method: method === "before" ? "legacy" : method === "after" ? "v3" : method,
        ...stats,
      });
    }
  }
}
save("dates", rows, { inputs });
csv(dir, "dates", report);
csv(dir, "dates-routes", effects);
