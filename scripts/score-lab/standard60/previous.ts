// Only development comparisons reuse scores, never the current round's primary or control studies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { groupSamplesByCell, summarizeReferenceCell } from "../../../src/core/index.js";
import { standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";
import { sha } from "../datasets.js";
import { identity } from "../round9/panel.js";
import { asWindow, resample, type Window, type Result } from "../round12/collect.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { scoreCandidate as scoreV7 } from "../round18/candidate.js";
import { scoreCandidate as scoreV8 } from "../round19/candidate.js";
import { scoreCandidate as scoreV9 } from "../round20/candidate.js";
import { diagnose, scoreCandidate } from "../round21/candidate.js";
import type { Scores } from "./compare.js";
import { dir, hashes, rebuilt, round, s6Routes, save } from "./data.js";

assert([18, 19, 20, 21].includes(round));
// Exact fingerprints of the original offline collectors, before adding v10.
// The historical trials are rescored and compared individually below.
const priorBuilds = [
  [
    "c3cfc234a355db82ea33b9d638d2cf971a2cee1d55460fb579289c30a0aaf2be",
    "ffe6cb6f02bef169bfec7faec7aa596621d3bf618c45a1459dde6e33f810dca6",
  ],
  [
    "ccd8ea394bf7d458bb3890fcf3bc68948a8472aa62f518564a2a25f7c8519f41",
    "44b4209ad2199ce28280de9add1eb9ba10ce78ddee4a66ae24b970e04a6a512f",
  ],
  [
    "72a4be0298001521a26bba640622e3d8a096031943a0fd7b8a3076631677e072",
    "ff50094b635efa0de00b04a3d49b6eda540520e7bcad81b699b6f8ff11538fcf",
  ],
  [
    "644ce67fadec22e01732139310ba8a40539a2868710508c3a088b86a63a653fa",
    "653e32e0d028c24e173b858426f86a41ed929fdff2e37771259df5376654ce7a",
  ],
  [
    "387b40e38385715c77799e4306d599c5a4d2464f1bc43bc3d8f9d804cd2cd1c6",
    "a2841993c6015d24349e88a73615b89b41e309cf9d232618cf77a58416ec7e7d",
  ],
];
const batches = [
  ["old14_s6a", "old14_s6a", 70, 170],
  ["old14_rebuilt", "old14_rebuilt", 40, 60],
  ["old15_s6a", "old15_s6a", 170, 270],
  ["old15_rebuilt", "old15_rebuilt", 60, 110],
  ["old17_s6a", "s6a", 270, 370],
  ["old17_rebuilt", "rebuilt", 130, 180],
  ["old18_s6a", "s6a", 370, 470],
  ["old18_rebuilt", "rebuilt", 180, 230],
  ["old19_s6a", "s6a", 470, 570],
  ["old19_rebuilt", "rebuilt", 230, 280],
  ["old20_s6a", "s6a", 570, 670],
  ["old20_rebuilt", "rebuilt", 280, 330],
] as const;
const group = process.env.SCORE_LAB_GROUP;
assert(!group || batches.some(([id]) => id === group));
for (const [study, source, start, end] of batches) {
  if (group && study !== group) continue;
  const fromRound = Number(study.slice(3, 5));
  if (fromRound >= round) continue;
  const archive = "round" + Math.max(17, fromRound);
  const previous = join(dir, "..", archive);
  const expected = {
    ...hashes,
    frozen: sha(readFileSync("scripts/score-lab/" + archive + "/frozen.sha256", "utf8").trim()),
  };
  const corpus = study.endsWith("s6a") ? s6Routes : rebuilt;
  const count = source.startsWith("old") ? 5 : 10;
  const inputHashes: Record<string, string> = {};
  const inputs = Array.from({ length: count }, (_, i) => source + "_" + i);
  const rows: Window[] = inputs.flatMap((id) => {
    const bytes = readFileSync(join(previous, id + ".json"));
    inputHashes[id] = sha(bytes);
    const batch = JSON.parse(bytes.toString());
    const { core, collector } = batch.hashes;
    const historical = priorBuilds.some(([a, b]) => core === a && collector === b);
    assert.deepEqual(
      batch.hashes,
      historical ? { ...expected, core, collector } : expected,
      "Regenerate " + archive + " before replaying " + id,
    );
    return batch.rows;
  });
  const lookup = new Map(rows.map((w) => [w.fold + "|" + w.route, w]));
  assert.equal(lookup.size, rows.length);
  let scored = 0;
  for (const f of resample(corpus, start, end)) {
    const references = new Map(
      f.library.models.map((m) => [
        m.id,
        Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])),
      ]),
    );
    for (const [route, samples] of f.queries) {
      const id = f.fold + "|" + route;
      const w = lookup.get(id)!;
      assert(w && w.study === source);
      lookup.delete(id);
      w.study = study;
      const q = groupSamplesByCell(asWindow(samples));
      function rescore(r: Result, claim: string) {
        const s = r as Scores;
        const prior = s.v7;
        const prior8 = s.v8;
        const prior9 = s.v9;
        const prior10 = s.v10;
        if (s.paired == null) {
          s.v7 = s.before;
          s.v8 = s.before;
          s.v9 = s.before;
          s.v10 = s.before;
          assert.equal(s.v6, s.before);
        } else {
          const ref = references.get(claim)!;
          const e = standardScoreEvidence(q, ref, "standard60-v10");
          assert(e.version === "standard60-v10" && e.pairedCells === 20 && s.paired === 20);
          const d = diagnose(q, ref);
          const score = (
            version:
              | "standard60-v3"
              | "standard60-v6"
              | "standard60-v7"
              | "standard60-v8"
              | "standard60-v9"
              | "standard60-v10",
          ) =>
            s.before -
            standardScoreDeduction(
              s.before,
              s.channel,
              version === "standard60-v10" ? e : standardScoreEvidence(q, ref, version),
            );
          assert.equal(s.after, score("standard60-v3"));
          assert.equal(s.v5, scoreOrthogonal(s.before, s.channel, d));
          assert.equal(s.v6, score("standard60-v6"));
          s.v7 = score("standard60-v7");
          assert.equal(s.v7, scoreV7(s.before, s.channel, d));
          s.v8 = score("standard60-v8");
          assert.equal(s.v8, scoreV8(s.before, s.channel, d));
          s.v9 = score("standard60-v9");
          assert.equal(s.v9, scoreV9(s.before, s.channel, d));
          s.v10 = score("standard60-v10");
          assert.equal(s.v10, scoreCandidate(s.before, s.channel, d));
          s.hexMismatch = e.hexMismatch;
          const {
            spread,
            repeat,
            target,
            recurrence,
            difference,
            gap,
            contrast,
            languageGap,
            formatGap,
            formatSpread,
          } = e;
          Object.assign(s, {
            spread,
            repeat,
            target,
            recurrence,
            difference,
            gap,
            contrast,
            languageGap,
            formatGap,
            formatSpread,
          });
          scored++;
        }
        if (prior != null) assert.equal(prior, s.v7);
        if (prior8 != null) assert.equal(prior8, s.v8);
        if (prior9 != null) assert.equal(prior9, s.v9);
        if (prior10 != null) assert.equal(prior10, s.v10);
      }
      rescore(w.same!, identity(route));
      for (const c of w.candidates) {
        rescore(c.open, c.claim);
        rescore(c.full!, c.claim);
      }
    }
  }
  assert.equal(lookup.size, 0);
  console.log(study, rows.length, "windows,", scored, "policy checks");
  save(study, rows, { inputHashes });
}
