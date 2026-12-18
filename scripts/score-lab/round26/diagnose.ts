import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  computeEnergyStats3d, groupSamplesByCell, summarizeReferenceCell,
  type ReferenceLibraryData, type ThresholdsData,
} from "../../../src/core/index.js";
import { scoreLabOut } from "../datasets.js";
import { verifyLegacy } from "../legacy.js";
import { identity } from "../round9/panel.js";
import { asWindow } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { selfProfile, selfTail } from "./calibration.js";
import { primary, studies } from "./studies.js";

// Independently audit the original same-claim lows and the bootstrap coverage.
// Round 22 stored every positive. Its negative shortlist is never read here.
const library: ReferenceLibraryData = JSON.parse(readFileSync("public/data/reference-library.json", "utf8"));
const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
const out = join(scoreLabOut, "round26");
const audit = [];
const observed = new Map<string, { n: number; in90: number; tailUnder5: number; predicted: number[]; actual: number[] }>();
const data = studies(library, {}, 0, 1);
for (const { study, start, end, size } of primary) {
  const cache = JSON.parse(readFileSync(join(scoreLabOut, "round22", study + "_r22_new.json"), "utf8")) as {
    start: number; end: number; rows: { route: string; fold: string; same: { legacy: number } }[];
  };
  assert.equal(cache.start, start);
  assert.equal(cache.end, end);
  const scores = new Map(cache.rows.map((r) => [r.fold + "|" + r.route, r.same.legacy]));
  assert.equal(scores.size, 2 * size * (end - start));
  let low = 0, mismatch = 0, flag = 0, binding = 0, belowBecauseCap = 0, dispersion = 0, eligible = 0;
  for (let i = 0; i < 2 * (end - start); i++) {
    const item = data.next();
    assert(!item.done && item.value.study === study);
    const f = item.value;
    const models = new Map(f.library.models.map((m) => [m.id, m]));
    for (const [route, rows] of f.queries) {
      const key = f.fold + "|" + route;
      const legacy = scores.get(key);
      assert(legacy != null && scores.delete(key));
      const samples = asWindow(rows);
      const model = models.get(identity(route))!;
      const profile = selfProfile(model);
      assert(profile);
      const cells = groupSamplesByCell(samples);
      const keys = Object.keys(cells).sort();
      assert.equal(keys.length, 20);
      const distance = keys.reduce((sum, k) => sum + computeEnergyStats3d(
        summarizeReferenceCell(model.cells[k]).rgb_arr, cells[k].rgb_arr,
      ).uRegClipped!, 0) / keys.length;
      const stratum = study + "|" + profile.depth;
      const group = observed.get(stratum) ?? { n: 0, in90: 0, tailUnder5: 0, predicted: [], actual: [] };
      group.n++;
      group.in90 += Number(distance <= profile.q90);
      group.tailUnder5 += Number(selfTail(profile, distance) < 0.05);
      group.predicted.push(profile.q90);
      group.actual.push(distance);
      observed.set(stratum, group);
      if (legacy >= 60) continue;
      const r = await verifyLegacy({ library: f.library, thresholds, samples, claimedModel: model.id, stage: "stage1", plannedCalls: 60 });
      assert.equal(r.matchScore, legacy);
      assert.equal(r.claimedModelResolved?.metrics.u_reg_clipped, distance);
      const b = r.scoreBreakdown!;
      assert(r.verdict === "mismatch" || r.verdict === "suspicious");
      const cap = b.adjustments.find((a) => a.category === "integrity_cap");
      const preCap = b.baseColorScore - b.channelPenaltyApplied;
      assert.equal(Math.min(preCap, cap?.cap ?? 100), legacy);
      low++;
      mismatch += Number(r.verdict === "mismatch");
      flag += Number(!!cap);
      binding += Number(b.effectiveCap != null);
      belowBecauseCap += Number(preCap >= 60);
      dispersion += Number(preCap >= 60 && cap?.code === "cap_excess_dispersion");
      eligible += Number(r.verdict === "suspicious" && !cap && b.channelPenaltyApplied === 0);
    }
    if ((i + 1) % 50 === 0) console.log(study, i + 1, "folds checked");
  }
  assert.equal(scores.size, 0);
  audit.push({ study, low, mismatch, flag, binding, belowBecauseCap, dispersion, eligible });
}
const calibration = [...observed].map(([key, g]) => {
  const [study, depth] = key.split("|");
  const q90 = (a: number[]) => a.sort((a, b) => a - b)[Math.ceil(a.length * 0.9) - 1];
  return {
    study, depth, n: g.n, in90: g.in90, coveragePct: 100 * g.in90 / g.n,
    tailUnder5: g.tailUnder5, under5Pct: 100 * g.tailUnder5 / g.n,
    meanPredictedQ90: g.predicted.reduce((a, b) => a + b, 0) / g.n, pooledObservedQ90: q90(g.actual),
  };
});
mkdirSync(out, { recursive: true });
csv(out, "low-audit", audit);
csv(out, "self-coverage", calibration);
console.table(audit);
console.table(calibration);
