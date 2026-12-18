import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { samplesToReferenceModel, type ReferenceLibraryData } from "../../../src/core/index.js";
import { key, reparse } from "../datasets.js";
import { archives } from "../archive.js";
import { loadGateways, partition } from "../partition.js";
import { deploymentPairs } from "../round6/transfer.js";
import { panel } from "../round9/panel.js";
import { standard, transfers, type Fold } from "../round10/data.js";
import { natural, type Window } from "../round12/collect.js";
import { checkedFold } from "./checkpoint.js";
import { compareScores } from "./compare.js";
import { sixDrawReferences } from "./deployments.js";
import {
  backgroundRows,
  dir,
  hashes,
  library,
  rawS6,
  root,
  round,
  routes,
  s6Routes,
  save,
  thresholds,
} from "./data.js";

// Keep the collection hashes for transfer studies separate from the main folds.
const inputs = { ...hashes };
function* controls(): Generator<Fold> {
  // Original S1 (n=3) and S2 (n=3)
  yield* transfers(root, inputs);
  // Compare both OR windows to the six recorded CF draws per cell.
  const gates = loadGateways(root, inputs);
  const s1Ref6Models = [...gates.cf].map(([id, rows]) => {
    assert.equal(rows.length, 120);
    assert.equal(new Set(rows.map(key)).size, 120);
    assert(rows.every((s) => Number.isInteger(s.rep) && s.rep >= 1 && s.rep <= 6));
    return samplesToReferenceModel(rows, { id, isCustom: false });
  });
  const s1Ref6Lib: ReferenceLibraryData = {
    models: s1Ref6Models,
    modelCount: s1Ref6Models.length,
    version: "s1-depth6",
    protocol: "rgb100",
    generatedAt: "",
  };
  for (const reps of natural) {
    yield {
      study: "S1_d6",
      fold: reps.join(""),
      library: s1Ref6Lib,
      queries: new Map([...gates.or].map(([id, rows]) => [id, partition(rows, reps, 60).ref])),
    };
  }
  // Compare the same two query blocks at each reference depth.
  const s2Pairs60 = [...deploymentPairs(root, inputs)].filter((x) => x.budget === 60);
  for (const { refs, pair } of sixDrawReferences(s2Pairs60)) {
    const mergedRefModels = [...refs].map(([id, rows]) =>
      samplesToReferenceModel(rows, { id, isCustom: false }),
    );
    const lib6: ReferenceLibraryData = {
      models: mergedRefModels,
      modelCount: mergedRefModels.length,
      version: "s2-depth6",
      protocol: "rgb100",
      generatedAt: "",
    };
    for (const blk of pair) {
      yield { study: "S2_d6", fold: blk.fold, library: lib6, queries: blk.queries };
    }
  }
  // Partial & real production builtin
  const attempted = new Map([...rawS6].filter(([, v]) => v.length === 120));
  for (const reps of natural) {
    const fold = reps.join("");
    const p = panel(attempted, reps, standard);
    yield {
      study: "partial",
      fold,
      queries: new Map([...p.queries].filter(([id]) => !s6Routes.has(id))),
      library: p.library,
    };
    yield { study: "builtin", fold, library, queries: panel(s6Routes, reps, standard).queries };
  }
  // Keep the same three held-out query blocks from reps 7–15 at each reference depth.
  // These answers were used for the round 10 background. This is a robustness check.
  for (const depth of [3, 6]) {
    const models = [...backgroundRows.keys()].map((id) =>
      samplesToReferenceModel(
        routes.get(id)!.filter((r) => r.rep <= depth),
        { id, isCustom: false },
      ),
    );
    for (let start = 7; start <= 13; start += 3) {
      const queries = new Map(
        [...backgroundRows].map(([id, arr]) => [
          id,
          arr.filter((r) => r.rep >= start && r.rep < start + 3),
        ]),
      );
      yield {
        study: "depth" + depth,
        fold: String(start),
        queries,
        library: {
          models,
          modelCount: models.length,
          version: "depth",
          protocol: "rgb100",
          generatedAt: "",
        },
      };
    }
  }
}

const rows: Window[] = [];
for (const f of controls()) {
  const batch = await checkedFold(f, new Set(f.queries.keys()), inputs);
  rows.push(...batch);
  console.log(f.study, f.fold, batch.length);
}
save("controls", rows, { inputs });

if (process.env.SCORE_LAB_REPORTS) {
  const { cases, inventory } = archives(process.env.SCORE_LAB_REPORTS);
  const scores = [];
  for (const { id, payload } of cases) {
    const r = payload.report!;
    const all = payload.samples!.map(reparse);
    const samples60 = all.filter((s) => (s.lang === "en" || s.lang === "zh") && s.rep <= 3);
    const variants = [all];
    if (all.length > 60 && samples60.length === 60 && new Set(samples60.map(key)).size === 60)
      variants.push(samples60);
    for (const samples of variants) {
      const slice = all !== samples;
      const stage = slice || r.stageUsed !== "stage2" ? "stage1" : "stage2";
      const plannedCalls = slice ? 60 : (r.queryStats.plannedCalls ?? samples.length);
      const { result } = await compareScores({
        claimedModel: r.claimedModelInput ?? "",
        modelBinding: r.modelBinding,
        samples,
        library,
        thresholds,
        plannedCalls,
        failedCalls: slice ? 0 : r.queryStats.failedCalls,
        stage,
        stage2Mode: slice ? undefined : r.stage2Mode,
      });
      scores.push({ id, plannedCalls, slice, bound: !!r.modelBinding?.claimedModelId, ...result });
    }
  }
  const out = {
    files: inventory.files,
    records: cases.length,
    scores: scores.length,
    bound: scores.filter((s) => s.bound).length,
    eligible: scores.filter((s) => s.paired != null).length,
    v3: scores.filter((s) => s.after !== s.before).length,
    v5: scores.filter((s) => s.v5 !== s.before).length,
    v6: scores.filter((s) => s.v6 !== s.before).length,
    ...(round >= 18 ? { v7: scores.filter((s) => s.v7 !== s.before).length } : {}),
    ...(round >= 19 ? { v8: scores.filter((s) => s.v8 !== s.before).length } : {}),
    ...(round >= 20 ? { v9: scores.filter((s) => s.v9 !== s.before).length } : {}),
    ...(round === 21 ? { v10: scores.filter((s) => s.v10 !== s.before).length } : {}),
    changedFromV5: scores.filter(
      (s) =>
        (round === 21
          ? s.v10
          : round === 20
            ? s.v9
            : round === 19
              ? s.v8
              : round === 18
                ? s.v7
                : s.v6) !== s.v5,
    ).length,
  };
  assert(
    scores.every(
      (s) =>
        s.after <= s.before &&
        s.v6 <= s.v5 &&
        s.v7 <= s.v5 &&
        s.v8 <= s.v5 &&
        s.v9 <= s.v5 &&
        s.v10 <= s.v5 &&
        s.v5 <= s.before,
    ),
  );
  console.log("Local compatibility check", out);
  writeFileSync(
    join(dir, "archive.json"),
    JSON.stringify({ out, digest: inventory.digest, scores }) + "\n",
    { mode: 0o600 },
  );
}
