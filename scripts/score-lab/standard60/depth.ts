import assert from "node:assert/strict";
import {
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  summarizeReferenceCell,
  type CellSummary,
  type ProbeSample,
  type ReferenceLibraryData,
} from "../../../src/core/index.js";
import { standardScoreEvidence, standardScoreDeduction } from "../../../src/core/standardScore.js";
import { tasks } from "../selection.js";
import { csv } from "../round12/report.js";
import * as v6 from "../round17/candidate.js";
import * as v7 from "../round18/candidate.js";
import * as v8 from "../round19/candidate.js";
import * as v9 from "../round20/candidate.js";
import * as v10 from "../round21/candidate.js";
import { compareScores } from "./compare.js";
import { dir, library, round, thresholds } from "./data.js";

const keys = tasks.flatMap((t) => [t + "|en", t + "|zh"]);
const direct = library.models.filter((m) => !m.agentEnrollment);
type Model = (typeof direct)[number];
type Cells = Record<string, CellSummary>;
const policies = [
  "standard60-v3",
  "standard60-v5",
  "standard60-v6",
  "standard60-v7",
  "standard60-v8",
  "standard60-v9",
  "standard60-v10",
] as const;
const checks = policies
  .filter((v) => Number(v.split("-v")[1]) <= round - 11)
  .map((version) => ({ version, tested: 0, penalized: 0, reordered: 0 }));
for (const m of direct) {
  const q: Cells = {};
  for (const k of keys) {
    const c = m.cells[k];
    if (!c || c.rgb.length < 3) continue;
    q[k] = summarizeReferenceCell({ ...c, rgb: c.rgb.slice(0, 3), nTotal: 3, nValid: 3 });
  }
  if (Object.keys(q).length < 16) continue;
  const reordered = Object.fromEntries(
    Object.entries(q)
      .reverse()
      .map(([k, c]) => [k, { ...c, rgb_arr: [...c.rgb_arr].reverse() }]),
  );
  for (const t of checks) {
    t.tested++;
    const drop = (r: Cells) => standardScoreDeduction(100, 0, standardScoreEvidence(q, r, t.version));
    t.penalized += Number(drop(q) > 0);
    t.reordered += Number(drop(reordered) > 0);
  }
}
assert(checks.every((s) => s.tested === 194));
csv(dir, "identity", checks);

function samples(m: Model, indices: number[]): ProbeSample[] {
  return tasks.flatMap((task_id) =>
    (["en", "zh"] as const).flatMap((lang) =>
      indices.map((n, i) => {
        const k = task_id + "|" + lang;
        const rgb = m.cells[k].rgb[n];
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const raw_text =
          format === "hex"
            ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
            : rgb.join(",");
        const parsed = parseColorResponse(raw_text, format);
        assert.equal(parsed.status, "valid");
        return {
          task_id,
          lang,
          rep: i + 1,
          temperature: 1,
          trial_key: k + "|" + (i + 1),
          format,
          raw_text,
          parsed,
        };
      }),
    ),
  );
}
const models = direct.filter((m) => keys.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 15));
assert.equal(models.length, 10);
const output = [];
for (const depth of [2, 3, 6, 9, 12]) {
  const rows = [];
  const stress: number[] = [];
  for (let i = 0; i < 15; i += 3) {
    const query = [i, i + 1, i + 2];
    const ref = Array.from({ length: 15 }, (_, k) => k)
      .filter((k) => !query.includes(k))
      .slice(0, depth);
    assert(!ref.some((k) => query.includes(k)) && ref.length === depth);
    const lib: ReferenceLibraryData = {
      version: "depth",
      generatedAt: "",
      protocol: "rgb100",
      modelCount: models.length,
      models: models.map((m) => samplesToReferenceModel(samples(m, ref), { id: m.id, isCustom: false })),
    };
    for (const m of models) {
      const q = samples(m, query);
      const { result } = await compareScores({
        samples: q,
        claimedModel: m.id,
        library: lib,
        thresholds,
        stage: "stage1",
        plannedCalls: 60,
      });
      rows.push(result);
      const cells = groupSamplesByCell(q);
      // Compare the response to a fixed score of 92. This isolates the penalty.
      for (const other of lib.models) {
        if (other.id === m.id) continue;
        const r = Object.fromEntries(keys.map((k) => [k, summarizeReferenceCell(other.cells[k])]));
        const policy = checks.at(-1)!.version;
        const loss = standardScoreDeduction(92, 0, standardScoreEvidence(cells, r, policy));
        const independent =
          round === 21
            ? v10.scoreCandidate(92, 0, v10.diagnose(cells, r))
            : round === 20
              ? v9.scoreCandidate(92, 0, v9.diagnose(cells, r))
              : round === 19
                ? v8.scoreCandidate(92, 0, v8.diagnose(cells, r))
                : round === 18
                  ? v7.scoreCandidate(92, 0, v7.diagnose(cells, r))
                  : v6.scoreCandidate(92, 0, v6.diagnose(cells, r));
        assert.equal(loss, 92 - independent);
        stress.push(loss);
      }
    }
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const count = (xs: number[]) => xs.filter((v) => v >= 90).length;
  output.push({
    depth,
    same: rows.length,
    mean: avg(rows.map((s) => s.before)),
    legacy90: count(rows.map((s) => s.before)),
    v3_90: count(rows.map((s) => s.after)),
    v5_90: count(rows.map((s) => s.v5)),
    v6_90: count(rows.map((s) => s.v6)),
    ...(round >= 18 ? { v7_90: count(rows.map((s) => s.v7)) } : {}),
    ...(round >= 19 ? { v8_90: count(rows.map((s) => s.v8)) } : {}),
    ...(round >= 20 ? { v9_90: count(rows.map((s) => s.v9)) } : {}),
    ...(round === 21 ? { v10_90: count(rows.map((s) => s.v10)) } : {}),
    drop3: avg(rows.map((s) => s.before - s.after)),
    drop5: avg(rows.map((s) => s.before - s.v5)),
    drop6: avg(rows.map((s) => s.before - s.v6)),
    ...(round >= 18 ? { drop7: avg(rows.map((s) => s.before - s.v7)) } : {}),
    ...(round >= 19 ? { drop8: avg(rows.map((s) => s.before - s.v8)) } : {}),
    ...(round >= 20 ? { drop9: avg(rows.map((s) => s.before - s.v9)) } : {}),
    ...(round === 21 ? { drop10: avg(rows.map((s) => s.before - s.v10)) } : {}),
    fixed92Pairs: stress.length,
    fixed92Drop: avg(stress),
  });
}
csv(dir, "depth", output);
console.table(checks);
console.table(output);
