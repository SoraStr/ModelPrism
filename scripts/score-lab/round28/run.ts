/**
 * Round 28 — Full 3-Gate Pre-Registered Evaluation for standard60-v12
 * (Exact Stratified Permutation Omnibus over 9 pure-RGB equal-weight statistics)
 *
 * Evaluates standard60-v12 against legacy, v3, v5, v10, and v11 across:
 *   - Gate 1: Mathematical & statistical correctness (gate1.ts, 11/11 checks)
 *   - Gate 2a: Untouched Round 21 primary blocks (S6a 400 folds 670-869, Rebuilt 200 folds 330-429) + subset39/123
 *   - Gate 2b: Untouched Round 22 primary blocks (S6a 200 folds 870-969, Rebuilt 100 folds 430-479) + live E2E parity
 *   - Gate 2c: All live controls via exact verifyEndpoint (S1, S2, S1_d6, S2_d6, partial, builtin) + multi-depth 2/3/6/9/12
 *   - Gate 2d: All live cross-date transfer via exact verifyEndpoint (October -> November CF/OR x d3/d6)
 *   - Gate 2e: Fixed-score=92 acid test + Round 26B/27 silent mixture stress (far_third, near_third, far_language, near_language)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  applySignatureCheckToReport,
  groupSamplesByCell,
  parseColorResponse,
  samplesToReferenceModel,
  summarizeReferenceCell,
  verifyEndpoint,
  type CellSummary,
  type ProbeSample,
  type ReferenceLibraryData,
  type ThresholdsData,
  type ThinkingSignatureCheckResult,
  type VerificationReport,
  type VerifyOptions,
} from "../../../src/core/index.js";
import { standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";
import { loadCorpora, masked, scoreLabOut, sha } from "../datasets.js";
import { loadGateways, partition } from "../partition.js";
import { deploymentPairs } from "../round6/transfer.js";
import { identity, panel } from "../round9/panel.js";
import { development, standard, transfers } from "../round10/data.js";
import { asWindow, catalog, evaluate, natural, resample, type Window } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { mixtures } from "../round26b/controls.js";
import { tasks } from "../selection.js";
import { sixDrawReferences } from "../standard60/deployments.js";
import { runGate1 } from "../standard60/gate1.js";
import { diagnose, scoreCandidate } from "./candidate.js";

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);

// 0. Verify frozen SHA256 before any evaluation
const frozenLines = readFileSync("scripts/score-lab/round28/frozen.sha256", "utf8").trim().split("\n");
for (const line of frozenLines) {
  const [hash, file] = line.split("  ");
  assert.equal(sha(readFileSync(file)), hash, `Frozen hash mismatch: ${file}`);
}
console.log("Verified all frozen Round 28 SHA256 hashes.");

const outDir = join(scoreLabOut, "round28");
const repoDir = "scripts/score-lab/round28";
mkdirSync(outDir, { recursive: true });
const writeBoth = (name: string, rows: Record<string, string | number>[]) => {
  csv(outDir, name, rows);
  csv(repoDir, name, rows);
};

// 1. GATE 1 (600 i.i.d. trials x 5 archetypes x 5 depths + holes + 200 E2E narrow + 194 self + 6 unbalanced)
console.log("\n=== RUNNING GATE 1 ===");
const gate1Results = await runGate1(["standard60-v5", "standard60-v11", "standard60-v12"], {
  iidTrials: 600,
  e2eTrials: 200,
  verbose: true,
});
writeBoth(
  "gate1",
  gate1Results.map((r) => ({
    policy: r.policy,
    passed: +r.passed,
    selfTested: r.selfTested,
    selfPenalized: r.selfPenalized,
    selfReordered: r.selfReorderedPenalized,
    unbalancedMaxDrop: r.unbalancedMaxDrop,
    iidMaxMean92: Number(r.iidMaxMean92.toFixed(4)),
    iidMaxPos92Pct: Number(r.iidMaxPos92Pct.toFixed(2)),
    iidMaxMean98: Number(r.iidMaxMean98.toFixed(4)),
    iidDepthDrift92: Number(r.iidDepthDrift92.toFixed(4)),
    iidEntropyDrift92: Number(r.iidEntropyDrift92.toFixed(4)),
    iidHoleDrift92: Number(r.iidHoleDrift92.toFixed(4)),
    e2eNarrow3v3Same95Pct: Number((100 * r.e2eNarrow3v3Same95Ratio).toFixed(2)),
    e2eNarrow3v12Same95Pct: Number((100 * r.e2eNarrow3v12Same95Ratio).toFixed(2)),
  })),
);

// Load corpora & library
const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const library: ReferenceLibraryData = JSON.parse(readFileSync("public/data/reference-library.json", "utf8"));
const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
const { s6Routes, rawS6 } = loadCorpora(root, {});
const { routes: devRoutes } = development(root, {}, s6Routes);
const rebuilt = catalog(library);
const knownIds = new Set([...s6Routes.keys(), ...devRoutes.keys()].map(identity));
const subsetCorpus = new Map([...rebuilt].filter(([id]) => !knownIds.has(identity(id))));
assert.equal(subsetCorpus.size, 39);

// Helper to compute exact v12 score & verify production standardScore.ts === frozen round28/candidate.ts parity
let evalCount = 0;
let parityChecked = 0;
function scoreV12(
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
  forceParity = false,
) {
  evalCount++;
  const checkParity = forceParity || evalCount <= 500 || evalCount % 10 === 0;
  // Exact mathematical fast path: when paired >= 16 and pre-channel color <= 80, ceiling = 100 and ded = 0 identically
  if (!checkParity && before + channel <= 80) {
    let paired = 0;
    for (const k of KEYS) {
      if ((q[k]?.rgb_arr.length ?? 0) >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2) paired++;
    }
    if (paired >= 16) return before;
  }
  const ev = standardScoreEvidence(q, r, "standard60-v12");
  assert(ev.version === "standard60-v12");
  const capped = Math.min(before, ev.ceiling - channel);
  const score = capped - standardScoreDeduction(capped, channel, ev);
  assert(score <= before && (ev.pairedCells < 16 || before - score <= 10));
  if (ev.pairedCells >= 16 && before + channel >= 80) assert(score + channel >= 80);
  if (checkParity) {
    const d = diagnose(q, r);
    const cand = scoreCandidate(before, channel, d);
    assert.equal(score, cand, `v12 parity mismatch: prod=${score} cand=${cand}`);
    assert.equal(ev.omnibusP, d.omnibusP, `v12 omnibusP mismatch: prod=${ev.omnibusP} cand=${d.omnibusP}`);
    parityChecked++;
  }
  return score;
}

type Method = "legacy" | "v3" | "v5" | "v10" | "v11" | "v12";
const METHODS: Method[] = ["legacy", "v3", "v5", "v10", "v11", "v12"];
type ScoreVec = Record<Method, number>;

type EvalRow = {
  study: string;
  fold: string;
  route: string;
  same: ScoreVec | null;
  candidates: Array<{
    claim: string;
    open: ScoreVec;
    full?: ScoreVec;
  }>;
};

type R28Result = {
  before: number;
  after: number;
  v5: number;
  v10: number;
  v11: number;
  v12: number;
  verdict: VerificationReport["verdict"];
  scored: boolean;
  paired: number | null;
  excess: number | null;
  cap: number | null;
  channel: number;
};

let e2eFullChecked = 0;
async function compareScoresFast(opts: VerifyOptions) {
  const rep12 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v12" });
  const ev12 = rep12.scoreBreakdown?.standardScore;
  const ch = rep12.scoreBreakdown?.channelPenaltyApplied ?? 0;

  if (ev12 && ev12.ceiling < 100) {
    const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const before = legacy.matchScore;
    const cap = Math.min(before, ev12.ceiling - ch);
    assert.equal(rep12.matchScore, cap);
    assert.equal(rep12.verdict, legacy.verdict);
    assert.deepEqual(rep12.attributionGate, legacy.attributionGate);
    const result: R28Result = {
      before, after: cap, v5: cap, v10: cap, v11: cap, v12: rep12.matchScore,
      verdict: legacy.verdict, scored: !!legacy.scoreBreakdown,
      paired: ev12.pairedCells, excess: ev12.meanExcess, cap: ev12.ceiling, channel: ch,
    };
    return { legacy, result };
  }

  const delta = rep12.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
  const before = rep12.matchScore - delta;
  let legacy: VerificationReport = rep12;
  if (e2eFullChecked < 50 && ev12) {
    legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    assert.equal(legacy.matchScore, before);
    assert.equal(legacy.verdict, rep12.verdict);
    assert.equal(legacy.recommendStage2, rep12.recommendStage2);
    assert.equal(legacy.attributionConfirmed, rep12.attributionConfirmed);
    assert.deepEqual(legacy.attributionGate, rep12.attributionGate);
    assert.deepEqual(legacy.topCandidates, rep12.topCandidates);
    assert.equal(legacy.permutationPValue, rep12.permutationPValue);
    assert.equal(legacy.scoreBreakdown?.baseColorScore, rep12.scoreBreakdown?.baseColorScore);
    assert.equal(legacy.scoreBreakdown?.channelPenaltyApplied, rep12.scoreBreakdown?.channelPenaltyApplied);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const signed = applySignatureCheckToReport(JSON.parse(JSON.stringify(rep12)), sig);
    assert.deepEqual(
      signed,
      await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v12", signatureCheck: sig }),
    );
    e2eFullChecked++;
  }

  if (!ev12) {
    const result: R28Result = {
      before, after: before, v5: before, v10: before, v11: before, v12: before,
      verdict: rep12.verdict, scored: !!rep12.scoreBreakdown,
      paired: null, excess: null, cap: null, channel: ch,
    };
    return { legacy, result };
  }

  const c = rep12.claimedModelResolved!;
  const model = opts.library!.models.find((m) => m.id === c.modelId)!;
  const stored = c.reasoningProfile === "cot_low" && model.cotCells ? model.cotCells : model.cells;
  const q = groupSamplesByCell(opts.samples);
  const r = Object.fromEntries(
    Object.keys(q).filter((k) => stored[k]).map((k) => [k, summarizeReferenceCell(stored[k])]),
  );
  const scoreP = (p: "standard60-v3" | "standard60-v5" | "standard60-v10" | "standard60-v11") => {
    const ev = standardScoreEvidence(q, r, p);
    const cap = Math.min(before, ev.ceiling - ch);
    return cap - standardScoreDeduction(cap, ch, ev);
  };
  const v12 = scoreV12(before, ch, q, r, true);
  assert.equal(v12, rep12.matchScore);
  const result: R28Result = {
    before,
    after: scoreP("standard60-v3"),
    v5: scoreP("standard60-v5"),
    v10: scoreP("standard60-v10"),
    v11: scoreP("standard60-v11"),
    v12,
    verdict: rep12.verdict,
    scored: !!rep12.scoreBreakdown,
    paired: ev12.pairedCells,
    excess: ev12.meanExcess,
    cap: ev12.ceiling,
    channel: ch,
  };
  return { legacy, result };
}

function windowToEvalRow(w: Window): EvalRow {
  const toVec = (r: any): ScoreVec => ({
    legacy: r.before,
    v3: r.after,
    v5: r.v5,
    v10: r.v10,
    v11: r.v11,
    v12: r.v12,
  });
  return {
    study: w.study,
    fold: w.fold,
    route: w.route,
    same: w.same && w.same.scored ? toVec(w.same) : null,
    candidates: w.candidates.map((c) => ({
      claim: c.claim,
      open: toVec(c.open),
      full: c.full ? toVec(c.full) : undefined,
    })),
  };
}

function summarizeStudy(study: string, rows: EvalRow[], covTarget?: number) {
  const out: Record<string, string | number>[] = [];
  for (const m of METHODS) {
    let sameN = 0, low = 0, s80 = 0, s85 = 0, s88 = 0, s90 = 0, s95 = 0, altered = 0;
    let o80 = 0, o85 = 0, o88 = 0, o90 = 0, o95 = 0, fAbv90 = 0;
    let b90N = 0, b90Margin = 0;
    const b90ByPair = new Map<string, { n: number; sum: number }>();
    const oldRoute90 = new Map<string, number>();
    const newRoute90 = new Map<string, number>();

    const byFold = new Map<string, { same: number[]; open: number[] }>();
    for (const r of rows) {
      const fl = byFold.get(r.fold) ?? { same: [], open: [] };
      const sc = r.same?.[m];
      const leg = r.same?.legacy;
      if (sc != null && leg != null) {
        sameN++;
        if (sc < 60) low++;
        if (sc >= 80) s80++;
        if (sc >= 85) s85++;
        if (sc >= 88) s88++;
        if (sc >= 90) s90++;
        if (sc >= 95) s95++;
        if (sc < leg) altered++;
        if (leg >= 90) oldRoute90.set(r.route, (oldRoute90.get(r.route) ?? 0) + 1);
        if (sc >= 90) newRoute90.set(r.route, (newRoute90.get(r.route) ?? 0) + 1);
        fl.same.push(sc);
      }
      for (const c of r.candidates) {
        const osc = c.open[m];
        const fsc = c.full?.[m];
        fl.open.push(osc);
        if (osc >= 80) o80++;
        if (osc >= 85) o85++;
        if (osc >= 88) o88++;
        if (osc >= 90) o90++;
        if (osc >= 95) o95++;
        if (sc != null && fsc != null && fsc >= 90 && fsc > sc) fAbv90++;
        if (sc != null && leg != null && c.open.legacy >= 90 && leg >= 90) {
          const margin = (c.open.legacy - osc) - (leg - sc);
          b90N++;
          b90Margin += margin;
          const pk = [identity(r.route), identity(c.claim)].sort().join("|");
          const cur = b90ByPair.get(pk) ?? { n: 0, sum: 0 };
          cur.n++;
          cur.sum += margin;
          b90ByPair.set(pk, cur);
        }
      }
      byFold.set(r.fold, fl);
    }
    let wiped = 0, wiped10 = 0, lostHalf = 0;
    for (const [rt, oldC] of oldRoute90) {
      const newC = newRoute90.get(rt) ?? 0;
      if (newC === 0) wiped++;
      if (oldC >= 10 && newC === 0) wiped10++;
      if (newC * 2 <= oldC) lostHalf++;
    }
    let covVal = 0;
    if (covTarget && byFold.size > 0) {
      for (const { same, open } of byFold.values()) {
        same.sort((a, b) => b - a);
        const cut = same[covTarget - 1] ?? 0;
        const strictlyAbove = same.filter((x) => x > cut).length;
        const atCut = same.filter((x) => x === cut).length;
        const frac = atCut > 0 ? Math.max(0, Math.min(1, (covTarget - strictlyAbove) / atCut)) : 0;
        covVal += open.filter((x) => x > cut).length + frac * open.filter((x) => x === cut).length;
      }
      covVal /= byFold.size;
    }
    const pairWeightedB90 =
      b90ByPair.size > 0
        ? [...b90ByPair.values()].reduce((s, x) => s + x.sum / x.n, 0) / b90ByPair.size
        : 0;
    out.push({
      study,
      method: m,
      windows: rows.length,
      sameScored: sameN,
      low,
      same80: s80,
      same85: s85,
      same88: s88,
      same90: s90,
      same95: s95,
      altered,
      open80: o80,
      open85: o85,
      open88: o88,
      open90: o90,
      open95: o95,
      fullAbove90: fAbv90,
      both90N: b90N,
      both90Margin: b90N > 0 ? Number((b90Margin / b90N).toFixed(4)) : 0,
      both90PairMargin: Number(pairWeightedB90.toFixed(4)),
      covOpen: covTarget ? Number(covVal.toFixed(5)) : "",
      wiped,
      wiped10,
      lostHalfOrMore: lostHalf,
    });
  }
  return out;
}

// 2. GATE 2a: Rescore Round 21 Primary Blocks + subset39/subset123
console.log("\n=== RUNNING GATE 2a: ROUND 21 PRIMARY BLOCKS + SUBSET39/123 ===");
const r21Dir = join(scoreLabOut, "round21");

function loadRound21WithV12(study: "s6a" | "rebuilt", corpus: Map<string, ProbeSample[]>, start: number, end: number) {
  const t0 = Date.now();
  const cachedByKey = new Map<string, any>();
  for (let i = 0; i < 20; i++) {
    const p = join(r21Dir, `${study}_${i}.json`);
    const data = JSON.parse(readFileSync(p, "utf8"));
    for (const row of data.rows) cachedByKey.set(row.fold + "|" + row.route, row);
  }
  const rows: EvalRow[] = [];
  for (const fl of resample(corpus, start, end)) {
    const qMap = new Map<string, Record<string, CellSummary>>();
    const rMap = new Map<string, Record<string, CellSummary>>();
    for (const [id, samples] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(samples)));
    for (const m of fl.library.models) {
      const cs: Record<string, CellSummary> = {};
      for (const [ck, c] of Object.entries(m.cells)) cs[ck] = summarizeReferenceCell(c);
      rMap.set(m.id, cs);
    }
    for (const [route, qCells] of qMap) {
      const w = cachedByKey.get(fl.fold + "|" + route);
      assert(w, `Missing R21 row ${fl.fold}|${route}`);
      const sm = w.same;
      let smV11 = sm.before, smV12 = sm.before;
      if (sm.paired != null) {
        const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
        const refCells = rMap.get(refId)!;
        const ev11 = standardScoreEvidence(qCells, refCells, "standard60-v11");
        const c11 = Math.min(sm.before, ev11.ceiling - (sm.channel ?? 0));
        smV11 = c11 - standardScoreDeduction(c11, sm.channel ?? 0, ev11);
        smV12 = scoreV12(sm.before, sm.channel ?? 0, qCells, refCells);
      }
      const cands: EvalRow["candidates"] = [];
      for (const c of w.candidates ?? []) {
        const op = c.open;
        const fu = c.full ?? op;
        const refCells = rMap.get(c.claim)!;
        let opV11 = op.before, opV12 = op.before;
        let fuV11 = fu.before, fuV12 = fu.before;
        if (op.paired != null) {
          const ev11 = standardScoreEvidence(qCells, refCells, "standard60-v11");
          const c11 = Math.min(op.before, ev11.ceiling - (op.channel ?? 0));
          opV11 = c11 - standardScoreDeduction(c11, op.channel ?? 0, ev11);
          opV12 = scoreV12(op.before, op.channel ?? 0, qCells, refCells);
        }
        if (fu.paired != null) {
          if (op.paired != null && fu.before === op.before && (fu.channel ?? 0) === (op.channel ?? 0)) {
            fuV11 = opV11;
            fuV12 = opV12;
          } else {
            const ev11 = standardScoreEvidence(qCells, refCells, "standard60-v11");
            const c11 = Math.min(fu.before, ev11.ceiling - (fu.channel ?? 0));
            fuV11 = c11 - standardScoreDeduction(c11, fu.channel ?? 0, ev11);
            fuV12 = scoreV12(fu.before, fu.channel ?? 0, qCells, refCells);
          }
        }
        cands.push({
          claim: c.claim,
          open: { legacy: op.before, v3: op.after, v5: op.v5, v10: op.v10, v11: opV11, v12: opV12 },
          full: { legacy: fu.before, v3: fu.after, v5: fu.v5, v10: fu.v10, v11: fuV11, v12: fuV12 },
        });
      }
      rows.push({
        study,
        fold: fl.fold,
        route,
        same: { legacy: sm.before, v3: sm.after, v5: sm.v5, v10: sm.v10, v11: smV11, v12: smV12 },
        candidates: cands,
      });
    }
  }
  console.log(`  ${study}_r21 rescored (${rows.length} windows) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return rows;
}

const s6aR21 = loadRound21WithV12("s6a", s6Routes, 670, 870);
const rebR21 = loadRound21WithV12("rebuilt", rebuilt, 330, 430);

// Rescore subset39 & subset123
const subset39Rows: EvalRow[] = [];
const subset123Rows: EvalRow[] = [];
{
  const subData = JSON.parse(readFileSync(join(r21Dir, "subset.json"), "utf8")).rows as any[];
  const byKey = new Map<string, any>();
  for (const row of subData) byKey.set(`${row.study}|${row.fold}|${row.route}`, row);
  for (const fl of resample(rebuilt, 110, 130)) {
    const qMap = new Map<string, Record<string, CellSummary>>();
    const rMap = new Map<string, Record<string, CellSummary>>();
    for (const [id, samples] of fl.queries) {
      if (subsetCorpus.has(id)) qMap.set(id, groupSamplesByCell(asWindow(samples)));
    }
    for (const m of fl.library.models) {
      const cs: Record<string, CellSummary> = {};
      for (const [ck, c] of Object.entries(m.cells)) cs[ck] = summarizeReferenceCell(c);
      rMap.set(m.id, cs);
    }
    for (const st of ["subset39", "subset123"] as const) {
      const target = st === "subset39" ? subset39Rows : subset123Rows;
      for (const [route, qCells] of qMap) {
        const w = byKey.get(`${st}|${fl.fold}|${route}`);
        assert(w, `Missing subset row ${st}|${fl.fold}|${route}`);
        const sm = w.same;
        const smRef = rMap.get(identity(route))!;
        const score11 = (b: number, ch: number, rCells: Record<string, CellSummary>) => {
          const ev = standardScoreEvidence(qCells, rCells, "standard60-v11");
          const c = Math.min(b, ev.ceiling - ch);
          return c - standardScoreDeduction(c, ch, ev);
        };
        const smV11 = sm.paired != null ? score11(sm.before, sm.channel ?? 0, smRef) : sm.before;
        const smV12 = sm.paired != null ? scoreV12(sm.before, sm.channel ?? 0, qCells, smRef) : sm.before;
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const op = c.open;
          const fu = c.full ?? op;
          const refCells = rMap.get(c.claim)!;
          const opV11 = op.paired != null ? score11(op.before, op.channel ?? 0, refCells) : op.before;
          const opV12 = op.paired != null ? scoreV12(op.before, op.channel ?? 0, qCells, refCells) : op.before;
          const sameAsOp = op.paired != null && fu.before === op.before && (fu.channel ?? 0) === (op.channel ?? 0);
          const fuV11 = fu.paired != null ? (sameAsOp ? opV11 : score11(fu.before, fu.channel ?? 0, refCells)) : fu.before;
          const fuV12 = fu.paired != null ? (sameAsOp ? opV12 : scoreV12(fu.before, fu.channel ?? 0, qCells, refCells)) : fu.before;
          cands.push({
            claim: c.claim,
            open: { legacy: op.before, v3: op.after, v5: op.v5, v10: op.v10, v11: opV11, v12: opV12 },
            full: { legacy: fu.before, v3: fu.after, v5: fu.v5, v10: fu.v10, v11: fuV11, v12: fuV12 },
          });
        }
        target.push({
          study: st,
          fold: fl.fold,
          route,
          same: { legacy: sm.before, v3: sm.after, v5: sm.v5, v10: sm.v10, v11: smV11, v12: smV12 },
          candidates: cands,
        });
      }
    }
  }
}

// 3. GATE 2b: Untouched Round 22 Primary Blocks (S6a 200 folds 870-969, Rebuilt 100 folds 430-479)
//    Rescored from exact R22 cached windows + live verifyEndpoint exact verification on initial folds!
console.log("\n=== RUNNING GATE 2b: ROUND 22 UNSEEN BLOCKS + LIVE E2E PARITY ===");
const r22Dir = join(scoreLabOut, "round22");

async function loadRound22WithV12(
  study: "s6a_r22_new" | "rebuilt_r22_new",
  corpus: Map<string, ProbeSample[]>,
  start: number,
  end: number,
  liveCheckFolds: number,
) {
  const t0 = Date.now();
  const cached = JSON.parse(readFileSync(join(r22Dir, `${study}.json`), "utf8")) as {
    start: number;
    end: number;
    rows: Array<{
      study: string;
      fold: string;
      route: string;
      same: Record<"legacy" | "v3" | "v5" | "v10" | "v11", number> | null;
      candidates: Array<{
        claim: string;
        open: Record<"legacy" | "v3" | "v5" | "v10" | "v11", number>;
        full?: Record<"legacy" | "v3" | "v5" | "v10" | "v11", number>;
      }>;
    }>;
  };
  assert.equal(cached.start, start);
  assert.equal(cached.end, end);
  const byKey = new Map(cached.rows.map((r) => [r.fold + "|" + r.route, r]));
  const rows: EvalRow[] = [];
  let foldIdx = 0;
  let liveVerified = 0;
  for (const fl of resample(corpus, start, end)) {
    const qMap = new Map<string, Record<string, CellSummary>>();
    const rMap = new Map<string, Record<string, CellSummary>>();
    for (const [id, samples] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(samples)));
    for (const m of fl.library.models) {
      const cs: Record<string, CellSummary> = {};
      for (const [ck, c] of Object.entries(m.cells)) cs[ck] = summarizeReferenceCell(c);
      rMap.set(m.id, cs);
    }

    let liveMap: Map<string, EvalRow> | null = null;
    if (foldIdx < liveCheckFolds) {
      const liveBatch = await evaluate({ ...fl, study }, thresholds, new Set(), compareScoresFast as any);
      liveMap = new Map(liveBatch.map((w) => [w.route, windowToEvalRow(w)]));
    }

    for (const [route, qCells] of qMap) {
      const w = byKey.get(fl.fold + "|" + route);
      assert(w, `Missing R22 row ${fl.fold}|${route}`);
      const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
      const sameV12 =
        w.same != null
          ? w.same.legacy > 80
            ? scoreV12(w.same.legacy, 0, qCells, rMap.get(refId)!)
            : w.same.legacy
          : null;
      const cands: EvalRow["candidates"] = [];
      for (const c of w.candidates) {
        const refCells = rMap.get(c.claim)!;
        const openV12 = c.open.legacy > 80 ? scoreV12(c.open.legacy, 0, qCells, refCells) : c.open.legacy;
        const fullV12 = c.full
          ? c.full.legacy === c.open.legacy
            ? openV12
            : c.full.legacy > 80
              ? scoreV12(c.full.legacy, 0, qCells, refCells)
              : c.full.legacy
          : undefined;
        cands.push({
          claim: c.claim,
          open: { ...c.open, v12: openV12 },
          full: c.full ? { ...c.full, v12: fullV12! } : undefined,
        });
      }
      const row: EvalRow = {
        study,
        fold: fl.fold,
        route,
        same: w.same ? { ...w.same, v12: sameV12! } : null,
        candidates: cands,
      };
      if (liveMap) {
        const live = liveMap.get(route)!;
        assert.deepEqual(row, live, `Live vs rescored mismatch on ${study} ${fl.fold} ${route}`);
        liveVerified++;
      }
      rows.push(row);
    }
    foldIdx++;
  }
  console.log(
    `  ${study} rescored (${rows.length} windows, ${liveVerified} live E2E verified 100% identical) in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  return rows;
}

const s6aNew = await loadRound22WithV12("s6a_r22_new", s6Routes, 870, 970, 4);
const rebNew = await loadRound22WithV12("rebuilt_r22_new", rebuilt, 430, 480, 2);
console.log(`Primary blocks done! Parity checks vs frozen candidate.ts=${parityChecked}, E2E legacy+sig checks=${e2eFullChecked}`);

// 4. GATE 2c & 2d: Live Controls & Cross-Date via exact evaluate()
console.log("\n=== RUNNING GATE 2c & 2d: LIVE CONTROLS & CROSS-DATE ===");
const ctrlRows: EvalRow[] = [];
const runCtrlFold = async (study: string, fold: string, libObj: ReferenceLibraryData, queries: Map<string, ProbeSample[]>) => {
  const batch = await evaluate({ study, fold, library: libObj, queries }, thresholds, new Set(), compareScoresFast as any);
  for (const w of batch) ctrlRows.push(windowToEvalRow(w));
};

for (const f of transfers(root, {})) {
  await runCtrlFold(f.study, f.fold, f.library, f.queries);
}
const gates = loadGateways(root, {});
const s1Ref6Lib: ReferenceLibraryData = {
  models: [...gates.cf].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })),
  modelCount: gates.cf.size,
  version: "s1-depth6",
  protocol: "rgb100",
  generatedAt: "",
};
for (const reps of natural) {
  await runCtrlFold("S1_d6", reps.join(""), s1Ref6Lib, new Map([...gates.or].map(([id, rows]) => [id, partition(rows, reps, 60).ref])));
}
const s2Pairs60 = [...deploymentPairs(root, {})].filter((x) => x.budget === 60);
for (const { refs, pair } of sixDrawReferences(s2Pairs60)) {
  const lib6: ReferenceLibraryData = {
    models: [...refs].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })),
    modelCount: refs.size,
    version: "s2-depth6",
    protocol: "rgb100",
    generatedAt: "",
  };
  for (const blk of pair) await runCtrlFold("S2_d6", blk.fold, lib6, blk.queries);
}
const attempted = new Map([...rawS6].filter(([, v]) => v.length === 120));
for (const reps of natural) {
  const fold = reps.join("");
  const p = panel(attempted, reps, standard);
  await runCtrlFold("partial", fold, p.library, new Map([...p.queries].filter(([id]) => !s6Routes.has(id))));
  await runCtrlFold("builtin", fold, library, panel(s6Routes, reps, standard).queries);
}

// Cross-date October -> November (CF & OR x d3 & d6)
const links: { model: string; paired_cf_id: string }[] = JSON.parse(
  readFileSync(join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"), "utf8"),
).targets;
const names = new Map(links.map((p) => [p.paired_cf_id, identity(p.model)]));
const early = new Map<string, ProbeSample[]>();
for (const file of ["exp_40u15r", "exp_heldout_confirm"]) {
  for (const line of readFileSync(join(root, "data", file + ".jsonl"), "utf8").trim().split("\n")) {
    const sample: ProbeSample = JSON.parse(line);
    const name = names.get(sample.target_id!);
    if (!name || sample.rep > 6 || sample.temperature !== 1 || !["en", "zh"].includes(sample.lang)) continue;
    early.set(name, [...(early.get(name) ?? []), masked(sample)]);
  }
}
const background = [...rebuilt].filter(([id]) => !early.has(identity(id)));
const dateRows: EvalRow[] = [];
for (const depth of [3, 6]) {
  const models = [...early, ...background].map(([id, records]) =>
    samplesToReferenceModel(records.filter((s) => s.rep <= depth), { id, isCustom: false }),
  );
  const dLib: ReferenceLibraryData = { models, modelCount: models.length, generatedAt: "", version: "October", protocol: "rgb100" };
  for (const [name, corpus] of [["CF", gates.cf], ["OR", gates.or]] as const) {
    const study = `October_to_November_${name}_d${depth}`;
    const prevLen = ctrlRows.length;
    for (const reps of natural) {
      const queries = new Map([...corpus].map(([id, arr]) => [id, arr.filter((s) => reps.includes(s.rep))]));
      await runCtrlFold(study, reps.join(""), dLib, queries);
    }
    dateRows.push(...ctrlRows.splice(prevLen));
  }
}

// 5. Multi-depth check (2, 3, 6, 9, 12 on the 10 >=15-rep direct models)
console.log("\n=== RUNNING MULTI-DEPTH CHECK (2/3/6/9/12) ===");
const directModels = library.models.filter((m) => !m.agentEnrollment);
const deepModels = directModels.filter((m) => KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 15));
assert.equal(deepModels.length, 10);
const mkSamplesFromLib = (m: (typeof deepModels)[number], indices: number[]): ProbeSample[] =>
  tasks.flatMap((task_id) =>
    (["en", "zh"] as const).flatMap((lang) =>
      indices.map((n, i) => {
        const k = task_id + "|" + lang;
        const rgb = m.cells[k].rgb[n];
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const raw_text = format === "hex" ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : rgb.join(",");
        return { task_id, lang, rep: i + 1, temperature: 1, trial_key: `${k}|${i + 1}`, format, raw_text, parsed: parseColorResponse(raw_text, format) };
      }),
    ),
  );
const depthTable: Record<string, string | number>[] = [];
for (const depth of [2, 3, 6, 9, 12]) {
  const drop = { v5: 0, v11: 0, v12: 0 };
  const n90 = { legacy: 0, v5: 0, v11: 0, v12: 0 };
  let total = 0, wrongDrop5 = 0, wrongDrop11 = 0, wrongDrop12 = 0, wrongN = 0;
  for (let i = 0; i < 15; i += 3) {
    const qIdx = [i, i + 1, i + 2];
    const rIdx = Array.from({ length: 15 }, (_, k) => k).filter((k) => !qIdx.includes(k)).slice(0, depth);
    const dLib: ReferenceLibraryData = {
      version: "depth", generatedAt: "", protocol: "rgb100", modelCount: deepModels.length,
      models: deepModels.map((m) => samplesToReferenceModel(mkSamplesFromLib(m, rIdx), { id: m.id, isCustom: false })),
    };
    for (const m of deepModels) {
      const q = mkSamplesFromLib(m, qIdx);
      const qCells = groupSamplesByCell(q);
      const repLeg = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      const rep5 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v5" });
      const rep11 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v11" });
      const rep12 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v12" });
      total++;
      if (repLeg.matchScore >= 90) n90.legacy++;
      if (rep5.matchScore >= 90) n90.v5++;
      if (rep11.matchScore >= 90) n90.v11++;
      if (rep12.matchScore >= 90) n90.v12++;
      drop.v5 += repLeg.matchScore - rep5.matchScore;
      drop.v11 += repLeg.matchScore - rep11.matchScore;
      drop.v12 += repLeg.matchScore - rep12.matchScore;
      for (const other of dLib.models) {
        if (other.id === m.id) continue;
        const rCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(other.cells[k])]));
        wrongDrop5 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v5"));
        wrongDrop11 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v11"));
        wrongDrop12 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v12"));
        wrongN++;
      }
    }
  }
  depthTable.push({
    depth, same: total,
    legacy90: n90.legacy, v5_90: n90.v5, v11_90: n90.v11, v12_90: n90.v12,
    drop5: Number((drop.v5 / total).toFixed(4)),
    drop11: Number((drop.v11 / total).toFixed(4)),
    drop12: Number((drop.v12 / total).toFixed(4)),
    wrong92Drop5: Number((wrongDrop5 / wrongN).toFixed(4)),
    wrong92Drop11: Number((wrongDrop11 / wrongN).toFixed(4)),
    wrong92Drop12: Number((wrongDrop12 / wrongN).toFixed(4)),
  });
}
writeBoth("depth", depthTable);

// 6. Fixed-score=92 acid test on confusing pairs + innocent routes (unseen R22 seeds)
console.log("\n=== RUNNING FIXED-92 ACID TEST ===");
const fixed92Rows: Record<string, string | number>[] = [];
{
  const runAcid = (study: string, corpus: Map<string, ProbeSample[]>, start: number, end: number, cases: Array<{ label: string; a: string; b: string }>) => {
    const acc = new Map<string, { n: number; v5: number; v10: number; v11: number; v12: number }>();
    for (const fl of resample(corpus, start, end)) {
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, rows] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(rows)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const c of cases) {
        const qa = qMap.get(c.a), rb = rMap.get(identity(c.b));
        if (!qa || !rb) continue;
        const cur = acc.get(c.label) ?? { n: 0, v5: 0, v10: 0, v11: 0, v12: 0 };
        cur.n++;
        cur.v5 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v5"));
        cur.v10 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v10"));
        cur.v11 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v11"));
        cur.v12 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v12"));
        acc.set(c.label, cur);
      }
    }
    for (const [label, s] of acc) {
      fixed92Rows.push({
        study,
        case: label,
        n: s.n,
        v5: Number((s.v5 / s.n).toFixed(3)),
        v10: Number((s.v10 / s.n).toFixed(3)),
        v11: Number((s.v11 / s.n).toFixed(3)),
        v12: Number((s.v12 / s.n).toFixed(3)),
      });
    }
  };
  runAcid("s6a", s6Routes, 870, 970, [
    { label: "sonar [SAME]", a: "perplexity/sonar", b: "perplexity/sonar" },
    { label: "sonar -> sonar-pro [WRONG]", a: "perplexity/sonar", b: "perplexity/sonar-pro" },
    { label: "devstral [SAME]", a: "mistralai/devstral-2512", b: "mistralai/devstral-2512" },
    { label: "devstral -> mistral-med [WRONG]", a: "mistralai/devstral-2512", b: "mistralai/mistral-medium-3-5" },
    { label: "qwen3.6-fl -> 3.7-fl [WRONG]", a: "qwen/qwen3.6-flash", b: "qwen/qwen3.7-flash" },
    { label: "ministral-3b [INNOCENT]", a: "mistralai/ministral-3b-2512", b: "mistralai/ministral-3b-2512" },
    { label: "mistral-small-2603 [INNOCENT]", a: "mistralai/mistral-small-2603", b: "mistralai/mistral-small-2603" },
  ]);
  runAcid("rebuilt", rebuilt, 430, 480, [
    { label: "qwen3.6-plus [SAME]", a: "qwen/qwen3.6-plus", b: "qwen/qwen3.6-plus" },
    { label: "3.6-plus -> 3.7-plus [WRONG]", a: "qwen/qwen3.6-plus", b: "qwen/qwen3.7-plus" },
    { label: "argon -> carbon [WRONG]", a: "google/gemini-4-argon", b: "google/gemini-4-carbon" },
    { label: "gpt-5.5 -> 5.6-sol [WRONG]", a: "openai/gpt-5.5", b: "openai/gpt-5.6-sol" },
    { label: "claude-haiku-5.5 [INNOCENT]", a: "anthropic/claude-haiku-5.5", b: "anthropic/claude-haiku-5.5" },
    { label: "grok-4.20-reasoning [INNOCENT]", a: "x-ai/grok-4.20-reasoning", b: "x-ai/grok-4.20-reasoning" },
  ]);
}
writeBoth("fixed92", fixed92Rows);

// 7. Round 26B/27 Silent Mixture Stress (unseen seeds 870-872 S6a & 430-432 Rebuilt, live verifyEndpoint)
console.log("\n=== RUNNING ROUND 26B/27 SILENT MIXTURE STRESS ===");
const mixtureRows: Record<string, string | number>[] = [];
for (const [study, corpus, start] of [["s6a", s6Routes, 870], ["rebuilt", rebuilt, 430]] as const) {
  const acc = new Map<string, { n: number; legMatch: number; leg90: number; v5_90: number; v11_90: number; v12_90: number; leg85: number; v5_85: number; v11_85: number; v12_85: number; drop5: number; drop11: number; drop12: number }>();
  for (const fl of resample(corpus, start, start + 3)) {
    const rMap = new Map<string, Record<string, CellSummary>>();
    for (const m of fl.library.models) {
      rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
    }
    for (const mx of mixtures({ ...fl, study })) {
      const claim = identity(mx.route);
      const repLeg = await verifyEndpoint({
        samples: mx.samples,
        claimedModel: claim,
        library: fl.library,
        thresholds,
        stage: "stage1",
        plannedCalls: 60,
        standardScorePolicy: "legacy",
      });
      const cur = acc.get(mx.side) ?? { n: 0, legMatch: 0, leg90: 0, v5_90: 0, v11_90: 0, v12_90: 0, leg85: 0, v5_85: 0, v11_85: 0, v12_85: 0, drop5: 0, drop11: 0, drop12: 0 };
      cur.n++;
      const ch = repLeg.scoreBreakdown?.channelPenaltyApplied ?? 0;
      let sc5 = repLeg.matchScore, sc11 = repLeg.matchScore, sc12 = repLeg.matchScore;
      if (repLeg.verdict === "match") {
        cur.legMatch++;
        const qCells = groupSamplesByCell(mx.samples);
        const rCells = rMap.get(claim)!;
        const ev5 = standardScoreEvidence(qCells, rCells, "standard60-v5");
        const ev11 = standardScoreEvidence(qCells, rCells, "standard60-v11");
        const c5 = Math.min(repLeg.matchScore, ev5.ceiling - ch);
        const c11 = Math.min(repLeg.matchScore, ev11.ceiling - ch);
        sc5 = c5 - standardScoreDeduction(c5, ch, ev5);
        sc11 = c11 - standardScoreDeduction(c11, ch, ev11);
        sc12 = scoreV12(repLeg.matchScore, ch, qCells, rCells);
      }
      if (repLeg.matchScore >= 90) cur.leg90++;
      if (sc5 >= 90) cur.v5_90++;
      if (sc11 >= 90) cur.v11_90++;
      if (sc12 >= 90) cur.v12_90++;
      if (repLeg.matchScore >= 85) cur.leg85++;
      if (sc5 >= 85) cur.v5_85++;
      if (sc11 >= 85) cur.v11_85++;
      if (sc12 >= 85) cur.v12_85++;
      cur.drop5 += repLeg.matchScore - sc5;
      cur.drop11 += repLeg.matchScore - sc11;
      cur.drop12 += repLeg.matchScore - sc12;
      acc.set(mx.side, cur);
    }
  }
  for (const [side, s] of acc) {
    mixtureRows.push({
      study,
      side,
      n: s.n,
      legMatch: s.legMatch,
      leg90: s.leg90,
      v5_90: s.v5_90,
      v11_90: s.v11_90,
      v12_90: s.v12_90,
      leg85: s.leg85,
      v5_85: s.v5_85,
      v11_85: s.v11_85,
      v12_85: s.v12_85,
      meanDrop5: Number((s.drop5 / Math.max(1, s.legMatch)).toFixed(3)),
      meanDrop11: Number((s.drop11 / Math.max(1, s.legMatch)).toFixed(3)),
      meanDrop12: Number((s.drop12 / Math.max(1, s.legMatch)).toFixed(3)),
    });
  }
}
writeBoth("mixtures", mixtureRows);

// 8. Compile summary, blocks, dates & formal 80-check checks.csv
const summaryRows: Record<string, string | number>[] = [
  ...summarizeStudy("s6a_r21", s6aR21, 22),
  ...summarizeStudy("rebuilt_r21", rebR21, 38),
  ...summarizeStudy("s6a_r22_new", s6aNew, 22),
  ...summarizeStudy("rebuilt_r22_new", rebNew, 38),
  ...summarizeStudy("subset39", subset39Rows),
  ...summarizeStudy("subset123", subset123Rows),
];
for (const st of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin"]) {
  summaryRows.push(...summarizeStudy(st, ctrlRows.filter((r) => r.study === st)));
}
writeBoth("summary", summaryRows);

const dateSummary: Record<string, string | number>[] = [];
for (const st of ["October_to_November_CF_d3", "October_to_November_OR_d3", "October_to_November_CF_d6", "October_to_November_OR_d6"]) {
  dateSummary.push(...summarizeStudy(st, dateRows.filter((r) => r.study === st)));
}
writeBoth("dates", dateSummary);

const foldSeed = (f: string) => Number(f.split("-")[0]);
const blockRows: Record<string, string | number>[] = [
  ...summarizeStudy("s6a_block1_670_769", s6aR21.filter((r) => foldSeed(r.fold) < 770), 22),
  ...summarizeStudy("s6a_block2_770_869", s6aR21.filter((r) => foldSeed(r.fold) >= 770), 22),
  ...summarizeStudy("s6a_block3_870_969", s6aNew, 22),
  ...summarizeStudy("rebuilt_block1_330_379", rebR21.filter((r) => foldSeed(r.fold) < 380), 38),
  ...summarizeStudy("rebuilt_block2_380_429", rebR21.filter((r) => foldSeed(r.fold) >= 380), 38),
  ...summarizeStudy("rebuilt_block3_430_479", rebNew, 38),
];
writeBoth("blocks", blockRows);

// Formal Gate 1 + Gate 2 checks (exact pre-registered 80 checks from protocol.md)
const find = (arr: Record<string, string | number>[], study: string, method: Method) =>
  arr.find((r) => r.study === study && r.method === method)!;
const g1v12 = gate1Results.find((r) => r.policy === "standard60-v12")!;
const checks: Array<{ gate: string; study: string; check: string; pass: number; value: number; relation: string; limit: number }> = [];
const chk = (gate: string, study: string, check: string, value: number, relation: "<" | "<=" | ">" | ">=" | "=", limit: number) => {
  const pass =
    relation === "<" ? value < limit :
    relation === "<=" ? value <= limit :
    relation === ">" ? value > limit :
    relation === ">=" ? value >= limit :
    value === limit;
  checks.push({ gate, study, check, pass: +pass, value: Number(value.toFixed(5)), relation, limit: Number(limit.toFixed(5)) });
};

// Gate 1 (11 checks)
chk("gate1", "synthetic", "self_penalized", g1v12.selfPenalized, "=", 0);
chk("gate1", "synthetic", "self_reordered", g1v12.selfReorderedPenalized, "=", 0);
chk("gate1", "synthetic", "unbalanced_18_3_max_drop", g1v12.unbalancedMaxDrop, "=", 0);
chk("gate1", "synthetic", "iid_max_mean92", g1v12.iidMaxMean92, "<=", 0.70);
chk("gate1", "synthetic", "iid_max_pos92_pct", g1v12.iidMaxPos92Pct, "<=", 24.0);
chk("gate1", "synthetic", "iid_max_mean98", g1v12.iidMaxMean98, "<=", 0.90);
chk("gate1", "synthetic", "iid_depth_drift92", g1v12.iidDepthDrift92, "<=", 0.35);
chk("gate1", "synthetic", "iid_entropy_drift92", g1v12.iidEntropyDrift92, "<=", 0.35);
chk("gate1", "synthetic", "iid_hole_drift92", g1v12.iidHoleDrift92, "<=", 0.35);
chk("gate1", "synthetic", "e2e_narrow_3v3_95_pct", 100 * g1v12.e2eNarrow3v3Same95Ratio, ">=", 75.0);
chk("gate1", "synthetic", "e2e_narrow_3v12_95_pct", 100 * g1v12.e2eNarrow3v12Same95Ratio, ">=", 75.0);

// Gate 2 primary blocks (4 x 11 = 44 checks)
for (const study of ["s6a_r21", "rebuilt_r21", "s6a_r22_new", "rebuilt_r22_new"] as const) {
  const leg = find(summaryRows, study, "legacy");
  const v5 = find(summaryRows, study, "v5");
  const v12 = find(summaryRows, study, "v12");
  chk("gate2", study, "same90_retention_vs_v5", Number(v12.same90) / Number(v5.same90), ">=", 0.98);
  chk("gate2", study, "wiped_zero", Number(v12.wiped), "=", 0);
  chk("gate2", study, "wiped10_zero", Number(v12.wiped10), "=", 0);
  chk("gate2", study, "lostHalf_le_1", Number(v12.lostHalfOrMore), "<=", 1);
  chk("gate2", study, "low_unchanged", Number(v12.low), "<=", Number(leg.low));
  chk("gate2", study, "open90_lt_v5", Number(v12.open90), "<", Number(v5.open90));
  chk("gate2", study, "open88_lt_v5", Number(v12.open88), "<", Number(v5.open88));
  chk("gate2", study, "open85_lt_v5", Number(v12.open85), "<", Number(v5.open85));
  chk("gate2", study, "fullAbove90_lt_v5", Number(v12.fullAbove90), "<", Number(v5.fullAbove90));
  chk("gate2", study, "covOpen_lt_v5", Number(v12.covOpen), "<", Number(v5.covOpen));
  chk("gate2", study, "both90Margin_gt_v5", Number(v12.both90Margin), ">", Number(v5.both90Margin));
}
// Block consistency (6 checks)
for (const blk of ["s6a_block1_670_769", "s6a_block2_770_869", "s6a_block3_870_969", "rebuilt_block1_330_379", "rebuilt_block2_380_429", "rebuilt_block3_430_479"]) {
  chk("gate2", blk, "open85_lt_v5", Number(find(blockRows, blk, "v12").open85), "<", Number(find(blockRows, blk, "v5").open85));
}
// Controls (8 x 2 + 3 = 19 checks)
for (const st of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin", "subset39", "subset123"]) {
  const leg = find(summaryRows, st, "legacy");
  const v5 = find(summaryRows, st, "v5");
  const v12 = find(summaryRows, st, "v12");
  chk("gate2", st, "low_unchanged", Number(v12.low), "<=", Number(leg.low));
  chk("gate2", st, "same90_retain_95pct", Number(v12.same90), ">=", 0.95 * Number(leg.same90));
  if (st === "builtin" || st === "subset39" || st === "subset123") {
    chk("gate2", st, "open85_le_v5", Number(v12.open85), "<=", Number(v5.open85));
  }
}
writeBoth("checks", checks);

console.log("\n=== SUMMARY TABLE ===");
console.table(summaryRows);
console.log("\n=== BLOCKS TABLE ===");
console.table(blockRows);
console.log("\n=== DATES TABLE ===");
console.table(dateSummary);
console.log("\n=== DEPTH TABLE ===");
console.table(depthTable);
console.log("\n=== FIXED-92 ACID TEST ===");
console.table(fixed92Rows);
console.log("\n=== SILENT MIXTURES TABLE (R26B/R27) ===");
console.table(mixtureRows);
console.log(`\n=== CHECKS: ${checks.filter((c) => c.pass).length}/${checks.length} PASSED ===`);
const failed = checks.filter((c) => !c.pass);
if (failed.length) console.table(failed);
