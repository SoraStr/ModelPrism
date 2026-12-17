import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  samplesToReferenceModel,
  type ReferenceLibraryData,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { loadCorpora, sha, scoreLabOut, key, reparse } from "../datasets.js";
import { archives } from "../archive.js";
import { panel } from "../round9/panel.js";
import { development, standard, transfers, type Fold } from "../round10/data.js";
import { evaluate, natural, type Window } from "../round12/collect.js";
import { compareThree } from "./compare.js";

const dir = join(scoreLabOut, "round15");
mkdirSync(dir, { recursive: true });
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const bytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(bytes.toString());
const cuts = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cuts.toString());
const hashes: Record<string, string> = {
  library: sha(bytes),
  thresholds: sha(cuts),
  candidate: sha(readFileSync("scripts/score-lab/round15/candidate.ts")),
};
const { s6Routes, rawS6 } = loadCorpora(root, hashes);
const { routes, backgroundRows } = development(root, hashes, s6Routes);

function* controls(): Generator<Fold> {
  yield* transfers(root, hashes);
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
  const batch = await evaluate(f, thresholds, new Set(f.queries.keys()), compareThree);
  rows.push(...batch);
  console.log(f.study, f.fold, batch.length);
}
writeFileSync(join(dir, "controls.json"), JSON.stringify({ hashes, rows }) + "\n");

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
      const { result } = await compareThree({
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
    v4: scores.filter((s) => s.v4 !== s.before).length,
  };
  assert(scores.every((s) => s.after <= s.before && s.v4 <= s.before));
  console.log("Local compatibility check", out);
  writeFileSync(
    join(dir, "archive.json"),
    JSON.stringify({ out, digest: inventory.digest, scores }) + "\n",
    { mode: 0o600 },
  );
}
