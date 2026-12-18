import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  summarizeReferenceCell,
  verifyEndpoint,
  type CellSummary,
  type ProbeSample,
  type ReferenceLibraryData,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";
import { atCoverage } from "../analysis.js";
import { loadCorpora, scoreLabOut, sha, type Corpus } from "../datasets.js";
import { loadGateways, partition } from "../partition.js";
import { sixDrawReferences } from "../standard60/deployments.js";
import { deploymentPairs } from "../round6/transfer.js";
import { identity, panel } from "../round9/panel.js";
import { development, standard, transfers, type Fold } from "../round10/data.js";
import { asWindow, catalog, evaluate, natural, resample, type Result, type Window } from "../round12/collect.js";
import { csv, measure } from "../round12/report.js";
import { tasks } from "../selection.js";
import {
  crossCellPairExactMoment,
  orthogonalDiagnostics,
  scoreOrthogonal,
  withinCellExactMoment,
} from "./candidate.js";
import { compareFour, type Round16Result } from "./compare.js";

const dir = join(scoreLabOut, "round16");
mkdirSync(dir, { recursive: true });
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const libBytes = readFileSync("public/data/reference-library.json");
const library: ReferenceLibraryData = JSON.parse(libBytes.toString());
const cutBytes = readFileSync("public/data/thresholds.json");
const thresholds: ThresholdsData = JSON.parse(cutBytes.toString());
const hashes: Record<string, string> = {
  library: sha(libBytes),
  thresholds: sha(cutBytes),
  candidate: sha(readFileSync("scripts/score-lab/round16/candidate.ts")),
  standardScore: sha(readFileSync("src/core/standardScore.ts")),
};
const { s6Routes, rawS6 } = loadCorpora(root, hashes);
const { routes: dev19 } = development(root, hashes, s6Routes);

const stdTasks = new Set<string>(tasks);

// =========================================================================
// GATE 1: Exact Permutation Moment Verification & Self-Identity on eligible direct references
// =========================================================================
console.log("=== GATE 1: Mathematical & Self-Identity Invariants ===");
{
  type RGB = readonly [number, number, number];
  const allParts = (pts: RGB[], n: number) => {
    const out: Array<{ x: RGB[]; y: RGB[] }> = [];
    const go = (s: number, ch: number[]) => {
      if (ch.length === n) {
        const set = new Set(ch);
        out.push({ x: pts.filter((_, i) => set.has(i)), y: pts.filter((_, i) => !set.has(i)) });
        return;
      }
      for (let i = s; i < pts.length; i++) go(i + 1, [...ch, i]);
    };
    go(0, []);
    return out;
  };
  const x1: RGB[] = [[0, 0, 0], [10, 20, 30], [50, 10, 90]];
  const y1: RGB[] = [[5, 5, 5], [10, 20, 30], [80, 40, 10], [20, 80, 10]];
  const wExact = withinCellExactMoment(x1, y1)!;
  const p1 = allParts([...x1, ...y1], x1.length);
  const uVals = p1.map((p) => withinCellExactMoment(p.x, p.y)!.u);
  const uMean = uVals.reduce((s, v) => s + v, 0) / uVals.length;
  const uVar = uVals.reduce((s, v) => s + (v - uMean) ** 2, 0) / uVals.length;
  assert(Math.abs(uMean) < 1e-12);
  assert(Math.abs(uVar - wExact.variance) < 1e-12);

  const x2: RGB[] = [[1, 2, 3], [10, 20, 30]];
  const y2: RGB[] = [[5, 5, 5], [50, 50, 50], [90, 10, 10]];
  const cExact = crossCellPairExactMoment(x1.slice(0, 2), y1.slice(0, 3), x2, y2)!;
  const pA = allParts([...x1.slice(0, 2), ...y1.slice(0, 3)], 2);
  const pB = allParts([...x2, ...y2], 2);
  const dVals: number[] = [];
  for (const a of pA) for (const b of pB) dVals.push(crossCellPairExactMoment(a.x, a.y, b.x, b.y)!.dot);
  const dMean = dVals.reduce((s, v) => s + v, 0) / dVals.length;
  const dVar = dVals.reduce((s, v) => s + (v - dMean) ** 2, 0) / dVals.length;
  assert(Math.abs(dMean) < 1e-12);
  assert(Math.abs(dVar - cExact.variance) < 1e-12);
}

let selfTested = 0;
let selfPenalizedV3 = 0;
let selfPenalizedV5 = 0;
for (const m of library.models) {
  if (m.agentEnrollment) continue;
  const cells3: Record<string, CellSummary> = {};
  for (const [k, c] of Object.entries(m.cells)) {
    const [t, l] = k.split("|");
    if (!stdTasks.has(t) || (l !== "en" && l !== "zh") || !c.rgb || c.rgb.length < 3) continue;
    cells3[k] = summarizeReferenceCell({ ...c, rgb: c.rgb.slice(0, 3), nTotal: 3, nValid: 3 });
  }
  if (Object.keys(cells3).length < 16) continue;
  selfTested++;
  const e3 = standardScoreEvidence(cells3, cells3, "standard60-v3");
  const e5 = standardScoreEvidence(cells3, cells3, "standard60-v5");
  if (standardScoreDeduction(100, 0, e3) > 0) selfPenalizedV3++;
  if (standardScoreDeduction(100, 0, e5) > 0) selfPenalizedV5++;
}
console.log(`Self-identity 3v3 across ${selfTested} models: v3 penalized=${selfPenalizedV3}, v5 penalized=${selfPenalizedV5}`);

// =========================================================================
// GATE 2: Multi-Depth Audit (n_Y = 3, 6, 9, 12 on all >=15-rep models)
// =========================================================================
console.log("\n=== GATE 2: Multi-Depth Audit (n_Y = 3, 6, 9, 12) ===");
const models15 = library.models.filter((m) => {
  if (m.agentEnrollment) return false;
  let full = 0;
  for (const t of tasks)
    for (const l of ["en", "zh"]) {
      if ((m.cells[t + "|" + l]?.rgb?.length ?? 0) >= 15) full++;
    }
  return full === 20;
});

function buildSyntheticSamples(m: ReferenceLibraryData["models"][number], startIdx: number, count: number): ProbeSample[] {
  const out: ProbeSample[] = [];
  for (const task_id of tasks) {
    for (const lang of ["en", "zh"] as const) {
      const k = task_id + "|" + lang;
      const slice = m.cells[k].rgb.slice(startIdx, startIdx + count);
      const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
      for (let i = 0; i < slice.length; i++) {
        const rgb = slice[i];
        const raw_text =
          format === "hex"
            ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
            : rgb.join(",");
        const parsed = parseColorResponse(raw_text, format);
        assert.equal(parsed.status, "valid");
        out.push({
          task_id,
          lang,
          rep: i + 1,
          temperature: 1,
          trial_key: `${k}|${i + 1}`,
          format,
          raw_text,
          parsed,
        });
      }
    }
  }
  return out;
}

const depthRows: Record<string, string | number>[] = [];
for (const depth of [3, 6, 9, 12] as const) {
  // Use 5 disjoint 3-sample query blocks per model (reps 0..2, 3..5, 6..8, 9..11, 12..14),
  // taking `depth` reference samples strictly from the remaining 12 indices!
  let sameN = 0, wrongN = 0;
  let sameLegacy = 0, sameV3 = 0, sameV5 = 0, sameV3Target = 0, sameNormZ = 0;
  let same90Leg = 0, same90V3 = 0, same90V5 = 0;
  let wrongV3Target = 0, wrongV3Ded = 0, wrongV5Ded = 0, wrongNormZ = 0;
  let wrong90Leg = 0, wrong90V3 = 0, wrong90V5 = 0;

  for (let block = 0; block < 5; block++) {
    const qStart = block * 3;
    // Build library with disjoint `depth` reps from the other 12 indices
    const refModels = models15.map((m) => {
      const refSamples: ProbeSample[] = [];
      for (const task_id of tasks) {
        for (const lang of ["en", "zh"] as const) {
          const k = task_id + "|" + lang;
          const allRgb = m.cells[k].rgb.slice(0, 15);
          const remaining = [...allRgb.slice(0, qStart), ...allRgb.slice(qStart + 3)].slice(0, depth);
          const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
          for (let i = 0; i < remaining.length; i++) {
            const rgb = remaining[i];
            const raw_text =
              format === "hex"
                ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
                : rgb.join(",");
            refSamples.push({
              task_id,
              lang,
              rep: i + 1,
              temperature: 1,
              trial_key: `${k}|${i + 1}`,
              format,
              raw_text,
              parsed: parseColorResponse(raw_text, format),
            });
          }
        }
      }
      return samplesToReferenceModel(refSamples, { id: m.id, isCustom: false });
    });
    const depthLib: ReferenceLibraryData = {
      version: "depth",
      protocol: "rgb100",
      generatedAt: "",
      modelCount: refModels.length,
      models: refModels,
    };
    const refCellMap = new Map(
      refModels.map((rm) => [
        rm.id,
        Object.fromEntries(Object.entries(rm.cells).map(([k, v]) => [k, summarizeReferenceCell(v)])),
      ]),
    );
    for (const mq of models15) {
      const qSamples = buildSyntheticSamples(mq, qStart, 3);
      const qCells = groupSamplesByCell(qSamples);
      // Same-label via real verifyEndpoint
      const { result: sr } = await compareFour({
        samples: qSamples,
        plannedCalls: 60,
        stage: "stage1",
        thresholds,
        library: depthLib,
        claimedModel: mq.id,
        permutations: 0,
      });
      const e3s = standardScoreEvidence(qCells, refCellMap.get(mq.id)!, "standard60-v3");
      const e5s = standardScoreEvidence(qCells, refCellMap.get(mq.id)!, "standard60-v5");
      sameN++;
      sameLegacy += sr.before;
      sameV3 += sr.after;
      sameV5 += sr.v5;
      sameV3Target += e3s.version === "standard60-v3" ? e3s.target : 100;
      sameNormZ += e5s.version === "standard60-v5" ? e5s.normZ : 0;
      if (sr.before >= 90) same90Leg++;
      if (sr.after >= 90) same90V3++;
      if (sr.v5 >= 90) same90V5++;

      // Wrong-label evidence across all 9 other models (exact depth monotonicity check!)
      for (const mr of models15) {
        if (mr.id === mq.id) continue;
        wrongN++;
        const e3w = standardScoreEvidence(qCells, refCellMap.get(mr.id)!, "standard60-v3");
        const e5w = standardScoreEvidence(qCells, refCellMap.get(mr.id)!, "standard60-v5");
        wrongV3Target += e3w.version === "standard60-v3" ? e3w.target : 100;
        wrongV3Ded += standardScoreDeduction(92, 0, e3w);
        wrongV5Ded += standardScoreDeduction(92, 0, e5w);
        wrongNormZ += e5w.version === "standard60-v5" ? e5w.normZ : 0;
        const { result: wr } = await compareFour({
          samples: qSamples,
          plannedCalls: 60,
          stage: "stage1",
          thresholds,
          library: {
            ...depthLib,
            models: depthLib.models.filter((x) => x.id !== mq.id),
            modelCount: depthLib.modelCount - 1,
          },
          claimedModel: mr.id,
          permutations: 0,
        });
        if (wr.before >= 90) wrong90Leg++;
        if (wr.after >= 90) wrong90V3++;
        if (wr.v5 >= 90) wrong90V5++;
      }
    }
  }
  const row = {
    depth,
    models: models15.length,
    sameN,
    sameMeanLegacy: sameLegacy / sameN,
    sameMeanDropV3: (sameLegacy - sameV3) / sameN,
    sameMeanDropV5: (sameLegacy - sameV5) / sameN,
    sameV3Target: sameV3Target / sameN,
    sameNormZ: sameNormZ / sameN,
    same90Legacy: same90Leg,
    same90V3: same90V3,
    same90V5: same90V5,
    wrongN,
    wrongV3Target: wrongV3Target / wrongN,
    wrongV3DedAt92: wrongV3Ded / wrongN,
    wrongV5DedAt92: wrongV5Ded / wrongN,
    wrongNormZ: wrongNormZ / wrongN,
    wrong90Legacy: wrong90Leg,
    wrong90V3: wrong90V3,
    wrong90V5: wrong90V5,
  };
  depthRows.push(row);
  console.log(
    `n_Y=${String(depth).padStart(2)}: sameDrop v3=-${row.sameMeanDropV3.toFixed(3)} v5=-${row.sameMeanDropV5.toFixed(3)} | ` +
      `sameV3Target=${row.sameV3Target.toFixed(2)} sameNormZ=${row.sameNormZ.toFixed(3)} | ` +
      `wrongV3Ded@92=${row.wrongV3DedAt92.toFixed(3)} wrongV5Ded@92=${row.wrongV5DedAt92.toFixed(3)} wrongNormZ=${row.wrongNormZ.toFixed(3)}`,
  );
}
csv(dir, "depth", depthRows);

// =========================================================================
// GATE 3A: 39-model subset of the full catalogue
// =========================================================================
console.log("\n=== GATE 3A: Subset excluding S6a and DEV19 ===");
const allCatalog = catalog(library);
const exploredIds = new Set<string>([
  ...[...s6Routes.keys()].map(identity),
  ...[...dev19.keys()].map(identity),
]);
const freshCorpus: Corpus = new Map(
  [...allCatalog.entries()].filter(([id]) => !exploredIds.has(identity(id))),
);
console.log(`Subset model count: ${freshCorpus.size} (out of ${allCatalog.size} catalog models)`);

const freshWindows: Window[] = [];
for (const f of resample(freshCorpus, 110, 130)) {
  const batch = await evaluate({ ...f, study: "fresh" }, thresholds, exploredIds, compareFour);
  freshWindows.push(...batch);
}
console.log(`Fresh evaluation complete: ${freshWindows.length} windows (${freshWindows.length / freshCorpus.size} folds)`);

// =========================================================================
// GATE 3B & 3C: Full Round-15 Rebuilt (100 folds, 123 models) & S6a (200 folds)
// =========================================================================
console.log("\n=== GATE 3B & 3C: Full Rebuilt (100 folds) & S6a (200 folds) ===");
const r15Dir = join(scoreLabOut, "round15");
assert(existsSync(join(r15Dir, "s6a_1.json")), "Run npm run score:round15 first to populate Round 15 splits");

function enrichRound15Study(
  study: "s6a" | "rebuilt",
  corpus: Corpus,
  start: number,
  end: number,
) {
  const cached: Window[] = [1, 2, 3, 4].flatMap(
    (i) => JSON.parse(readFileSync(join(r15Dir, `${study}_${i}.json`), "utf8")).rows,
  );
  const byFR = new Map<string, Window>();
  for (const w of cached) byFR.set(w.fold + "|" + w.route, w);

  let checkedProd = 0;
  for (const f of resample(corpus, start, end)) {
    const refMap = new Map(
      f.library.models.map((m) => [
        m.id,
        Object.fromEntries(Object.entries(m.cells).map(([k, v]) => [k, summarizeReferenceCell(v)])),
      ]),
    );
    for (const [route, rows] of f.queries) {
      const w = byFR.get(f.fold + "|" + route)!;
      const qCells = groupSamplesByCell(asWindow(rows));
      const src = identity(route);
      const applyV5 = (res: Result, refId: string) => {
        const r = res as Round16Result;
        if (r.paired == null || r.verdict !== "match") {
          r.v5 = r.before;
          r.withinZ = null;
          r.crossZ = null;
          r.normZ = null;
          return;
        }
        const rCells = refMap.get(refId)!;
        const d = orthogonalDiagnostics(qCells, rCells);
        const ev = standardScoreEvidence(qCells, rCells, "standard60-v5");
        assert.equal(ev.version, "standard60-v5");
        assert.equal(ev.pairedCells, d.paired);
        const capped = ev.ceiling < 100 ? Math.min(r.before, ev.ceiling - r.channel) : r.before;
        const prodScore = capped - standardScoreDeduction(capped, r.channel, ev);
        const expScore = scoreOrthogonal(r.before, r.channel, d);
        assert.equal(prodScore, expScore);
        r.v5 = prodScore;
        r.withinZ = d.withinZ;
        r.crossZ = d.crossZ;
        r.normZ = d.normZ;
        checkedProd++;
      };
      if (w.same) applyV5(w.same, src);
      for (const c of w.candidates) {
        if (c.full) applyV5(c.full, c.claim);
        applyV5(c.open, c.claim);
      }
    }
  }
  console.log(`Enriched & verified ${study}: ${cached.length} windows, ${checkedProd} production-vs-candidate v5 checks`);
  return cached;
}

const s6aWindows = enrichRound15Study("s6a", s6Routes, 170, 270);
const rebuiltWindows = enrichRound15Study("rebuilt", allCatalog, 60, 110);

// =========================================================================
// GATE 4: Real Production Library (`builtin`), `S1` (n=3 & n=6), `S2` (n=3 & n=6), `partial`
// =========================================================================
console.log("\n=== GATE 4: Production Library (builtin) & Transfer Controls (S1/S2 depth 3 & 6, partial) ===");
function* round16Controls(): Generator<Fold> {
  // Original S1 (n=3) and S2 (n=3)
  yield* transfers(root, hashes);
  // Additional S1 at n_Y = 6 (full 6 CF reps as ref vs 2 OR query windows!)
  const gates = loadGateways(root, hashes);
  const s1Ref6Models = [...gates.cf].map(([id, rows]) =>
    samplesToReferenceModel(rows, { id, isCustom: false }),
  );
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
  // Additional S2 at n_Y = 6 (full 6 deployment reps as ref vs each other deployment's 2 windows)
  const s2Pairs60 = [...deploymentPairs(root, hashes)].filter((x) => x.budget === 60);
  for (const { pair, refs } of sixDrawReferences(s2Pairs60)) {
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
}

const controlWindows: Window[] = [];
for (const f of round16Controls()) {
  const batch = await evaluate(f, thresholds, exploredIds, compareFour);
  controlWindows.push(...batch);
  console.log(`control ${f.study} ${f.fold}: ${batch.length} windows`);
}

// =========================================================================
// SUMMARIZE ALL COHORTS & CHECK ALL 4 PRE-REGISTERED GATES!
// =========================================================================
const allGroups: Array<{ study: string; rows: Window[]; covTarget?: number }> = [
  { study: "fresh", rows: freshWindows, covTarget: Math.round(freshCorpus.size * 0.31) },
  { study: "rebuilt", rows: rebuiltWindows, covTarget: 38 },
  { study: "s6a", rows: s6aWindows, covTarget: 22 },
  ...["builtin", "S1", "S1_d6", "S2", "S2_d6", "partial"].map((s) => ({
    study: s,
    rows: controlWindows.filter((w) => w.study === s),
  })),
];

type ScoreFn = (r: Result) => number;
const scoreMethods: Record<string, ScoreFn> = {
  legacy: (r) => r.before,
  v3: (r) => r.after,
  v4: (r) => (r as Round16Result).v4,
  v5: (r) => (r as Round16Result).v5,
};

const summaryRows: Record<string, string | number>[] = [];
const fairnessRows: Record<string, string | number>[] = [];
const pairRows: Record<string, string | number>[] = [];

function extraMetrics(group: Window[], score: ScoreFn, covTarget?: number) {
  const sameMap = new Map(group.filter((w) => w.same?.scored).map((w) => [w.fold + "|" + w.route, w.same!]));
  let sDrop = 0, wDrop = 0, oldWins = 0, newWins = 0, nCand = 0, widened = 0, narrowed = 0;
  for (const w of group) {
    const s = sameMap.get(w.fold + "|" + w.route);
    if (!s) continue;
    for (const c of w.candidates) {
      nCand++;
      const sd = s.before - score(s);
      const wd = c.open.before - score(c.open);
      sDrop += sd;
      wDrop += wd;
      if (wd > sd) widened++;
      else if (wd < sd) narrowed++;
      oldWins += s.before > c.open.before ? 1 : s.before === c.open.before ? 0.5 : 0;
      newWins += score(s) > score(c.open) ? 1 : score(s) === score(c.open) ? 0.5 : 0;
    }
  }
  const routes = [...new Set(group.filter((w) => w.same?.scored).map((w) => w.route))].sort();
  let wipedAll = 0, wiped10 = 0, lostHalf = 0, routesWithLegacy90 = 0;
  for (const rt of routes) {
    const pos = group.filter((w) => w.route === rt && w.same?.scored).map((w) => w.same!);
    const o90 = pos.filter((x) => x.before >= 90).length;
    const n90 = pos.filter((x) => score(x) >= 90).length;
    if (o90 > 0) {
      routesWithLegacy90++;
      if (n90 === 0) wipedAll++;
      if (o90 >= 10 && n90 === 0) wiped10++;
      if (n90 <= 0.5 * o90) lostHalf++;
    }
  }
  let covOpen = -1;
  if (covTarget) {
    const folds = [...new Set(group.map((w) => w.fold))];
    covOpen =
      folds.reduce((sum, fold) => {
        const sub = group.filter((w) => w.fold === fold);
        const { count } = atCoverage(
          sub.map((w) => score(w.same!)),
          covTarget,
        );
        return sum + count(sub.flatMap((w) => w.candidates.map((c) => score(c.open))));
      }, 0) / folds.length;
  }
  return {
    nCand,
    marginDelta: nCand ? (wDrop - sDrop) / nCand : 0,
    oldPairAcc: nCand ? oldWins / nCand : 0,
    newPairAcc: nCand ? newWins / nCand : 0,
    widenedRate: nCand ? widened / nCand : 0,
    narrowedRate: nCand ? narrowed / nCand : 0,
    routesWithLegacy90,
    wipedAll,
    wiped10,
    lostHalf,
    covOpen,
  };
}

for (const { study, rows, covTarget } of allGroups) {
  for (const [method, fn] of Object.entries(scoreMethods)) {
    const m = measure(rows, fn);
    const ex = extraMetrics(rows, fn, covTarget);
    summaryRows.push({
      study,
      method,
      ...m,
      covOpen: covTarget ? ex.covOpen : "",
      marginDelta: ex.marginDelta,
      pairAcc: ex.newPairAcc,
      wipedAll: ex.wipedAll,
      wiped10: ex.wiped10,
      lostHalf: ex.lostHalf,
    });
    if (["fresh", "rebuilt", "s6a"].includes(study)) {
      fairnessRows.push({
        study,
        method,
        same90: m.same90,
        open90: m.open90,
        open85: m.open85,
        covOpen: ex.covOpen,
        marginDelta: ex.marginDelta,
        oldPairAcc: ex.oldPairAcc,
        newPairAcc: ex.newPairAcc,
        widenedRate: ex.widenedRate,
        narrowedRate: ex.narrowedRate,
        routesWithLegacy90: ex.routesWithLegacy90,
        routes90: m.routes90,
        wipedAll: ex.wipedAll,
        wiped10: ex.wiped10,
        lostHalf: ex.lostHalf,
      });
    }
  }
  // Collect high-score confusing pair breakdown for fresh, builtin, rebuilt, s6a
  if (["fresh", "builtin", "rebuilt", "s6a"].includes(study)) {
    const byPair = new Map<string, Round16Result[]>();
    for (const w of rows) {
      for (const c of w.candidates) {
        if (c.open.before < 90) continue;
        const pk = w.route + "|" + c.claim;
        const arr = byPair.get(pk) ?? [];
        arr.push(c.open as Round16Result);
        byPair.set(pk, arr);
      }
    }
    for (const [pk, arr] of [...byPair.entries()].sort()) {
      const [route, claim] = pk.split("|");
      pairRows.push({
        study,
        route,
        claim,
        legacy90: arr.length,
        v3: arr.filter((r) => r.after >= 90).length,
        v4: arr.filter((r) => r.v4 >= 90).length,
        v5: arr.filter((r) => r.v5 >= 90).length,
        oldPeak: Math.max(...arr.map((r) => r.before)),
        v3Peak: Math.max(...arr.map((r) => r.after)),
        v5Peak: Math.max(...arr.map((r) => r.v5)),
      });
    }
  }
}

csv(dir, "summary", summaryRows);
csv(dir, "fairness", fairnessRows);
csv(dir, "pairs", pairRows);

// Evaluate all 4 Pre-Registered Gates explicitly!
const get = (study: string, method: string) =>
  summaryRows.find((r) => r.study === study && r.method === method)!;

const d3 = depthRows.find((r) => r.depth === 3)!;
const d12 = depthRows.find((r) => r.depth === 12)!;
// Apply the original written criteria literally. The current library may
// contain fewer qualifying models than the 214 promised by that protocol.
const gate1 =
  selfTested === 214 && selfPenalizedV5 === 0 &&
  allGroups.every(({ study }) => Number(get(study, "v5").low) <= Number(get(study, "legacy").low));
const gate2 =
  Math.abs(Number(d12.sameMeanDropV5) - Number(d3.sameMeanDropV5)) <= 0.3 &&
  depthRows.slice(1).every((d, i) =>
    Number(d.wrongNormZ) >= Number(depthRows[i].wrongNormZ) &&
    Number(d.wrongV5DedAt92) >= Number(depthRows[i].wrongV5DedAt92));

const g3Checks = (["fresh", "rebuilt", "s6a"] as const).map((st) => {
  const leg = get(st, "legacy");
  const v5 = get(st, "v5");
  const legOpen90 = Number(leg.open90);
  const v5Open90 = Number(v5.open90);
  const legOpen85 = Number(leg.open85);
  const v5Open85 = Number(v5.open85);
  const ret = Number(v5.same90) / Number(leg.same90);
  const rem90 = legOpen90 > 0 ? 1 - v5Open90 / legOpen90 : null;
  const rem85 = legOpen85 > 0 ? 1 - v5Open85 / legOpen85 : null;
  const open90Ok = v5Open90 < legOpen90;
  const open85Ok = v5Open85 < legOpen85;
  const marginOk = Number(v5.marginDelta) > 0;
  const accOk = Number(v5.pairAcc) > Number(leg.pairAcc);
  const wiped10Ok = Number(v5.wiped10) === 0;
  const legCov = Number(leg.covOpen);
  const v5Cov = Number(v5.covOpen);
  const covOk = st === "s6a" || v5Cov < legCov;
  return {
    study: st,
    ret,
    rem90,
    rem85,
    legOpen90,
    v5Open90,
    marginDelta: Number(v5.marginDelta),
    pairAccLegacy: Number(leg.pairAcc),
    pairAccV5: Number(v5.pairAcc),
    wiped10: Number(v5.wiped10),
    covLegacy: legCov,
    covV5: v5Cov,
    pass: ret >= 0.96 && wiped10Ok && marginOk && accOk && open90Ok && open85Ok && covOk,
  };
});
const gate3 = g3Checks.every((c) => c.pass);

const bLeg = get("builtin", "legacy");
const bV5 = get("builtin", "v5");
const transferOk = (["S1", "S1_d6", "S2", "S2_d6"] as const).every((st) => {
  const l = get(st, "legacy"), v = get(st, "v5");
  return (
    Number(v.low) <= Number(l.low) &&
    (Number(l.same90) === 0 || Number(v.same90) / Number(l.same90) >= 0.95)
  );
});
const gate4 =
  Number(bV5.same) === 140 && Number(bV5.altered) === 0 &&
  Number(bV5.same90) === Number(bLeg.same90) &&
  Number(bV5.open90) <= Number(bLeg.open90) &&
  Number(bV5.open85) <= Number(bLeg.open85) &&
  transferOk;

const checksOut = [
  { gate: "gate1_invariants", pass: +gate1, detail: `protocolN=214, selfPenalizedV5=${selfPenalizedV5}/${selfTested} (v3=${selfPenalizedV3})` },
  {
    gate: "gate2_depth",
    pass: +gate2,
    detail: `sameDropDrift=${(Number(d12.sameMeanDropV5) - Number(d3.sameMeanDropV5)).toFixed(3)}, wrongNormZ=${Number(d3.wrongNormZ).toFixed(2)}->${Number(d12.wrongNormZ).toFixed(2)}`,
  },
  ...g3Checks.map((c) => ({
    gate: `gate3_${c.study}`,
    pass: +c.pass,
    detail: `${c.legOpen90 === 0 ? "Strict reduction impossible from zero. " : ""}ret=${(c.ret * 100).toFixed(2)}%, open90=${c.legOpen90}->${c.v5Open90}${c.rem90 == null ? "" : ` (-${(c.rem90 * 100).toFixed(2)}%)`}, rem85=${c.rem85 == null ? "n/a" : (c.rem85 * 100).toFixed(2) + "%"}, margin=+${c.marginDelta.toFixed(3)}, acc=${(c.pairAccLegacy * 100).toFixed(2)}->${(c.pairAccV5 * 100).toFixed(2)}%, wiped10=${c.wiped10}, cov=${c.covLegacy.toFixed(3)}->${c.covV5.toFixed(3)}`,
  })),
  {
    gate: "gate4_controls",
    pass: +gate4,
    detail: `builtinSame90=${bV5.same90}/${bLeg.same90}, builtinSameAltered=${bV5.altered} (v3=${get("builtin", "v3").altered}), builtinOpen90=${bLeg.open90}->${bV5.open90}, builtinOpen85=${bLeg.open85}->${bV5.open85}, transferOk=${transferOk}`,
  },
];
csv(dir, "checks", checksOut);
writeFileSync(
  join(dir, "results.json"),
  JSON.stringify({ hashes, selfTested, selfPenalizedV3, selfPenalizedV5, depthRows, checksOut, allPassed: gate1 && gate2 && gate3 && gate4 }, null, 2) + "\n",
);

console.log("\n=== ROUND 16 HEAD-TO-HEAD SUMMARY ===");
console.table(
  summaryRows.map(({ study, method, same90, open90, open85, low, altered, routes90, wiped10, covOpen, marginDelta, pairAcc }) => ({
    study,
    method,
    same90,
    open90,
    open85,
    low,
    altered,
    routes90,
    wiped10,
    covOpen: typeof covOpen === "number" ? +covOpen.toFixed(3) : "",
    margin: typeof marginDelta === "number" ? +marginDelta.toFixed(3) : "",
    pairAcc: typeof pairAcc === "number" ? +(pairAcc * 100).toFixed(2) : "",
  })),
);
console.log("\n=== ROUND 16 GATE VERDICTS ===");
console.table(checksOut);
console.log("Original round 16 written criteria satisfied", gate1 && gate2 && gate3 && gate4);
