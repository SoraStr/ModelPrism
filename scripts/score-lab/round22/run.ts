/**
 * Round 22 (Route A+) — Full 3-Gate Pre-Registered Evaluation for standard60-v11
 *
 * Evaluates standard60-v11 against legacy, v3, v5, and v10 across:
 *   - Gate 1: Mathematical & statistical correctness (gate1.ts)
 *   - Gate 2a: Untouched Round 21 primary blocks (S6a 400 folds 670-869, Rebuilt 200 folds 330-429)
 *   - Gate 2b: Brand-new Round 22 unseen folds via exact evaluate() (S6a 200 folds 870-969, Rebuilt 100 folds 430-479)
 *   - Gate 2c: All controls via exact evaluate() (S1, S2, S1_d6, S2_d6 via deployments.ts, partial, builtin, subset39/123, depth 2/3/6/9/12)
 *   - Gate 2d: Untouched cross-date transfer via exact evaluate() (October -> November CF/OR x d3/d6)
 *   - Gate 2e: Fixed-score=92 acid test + leave-one-out ablation
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { tasks } from "../selection.js";
import { sixDrawReferences } from "../standard60/deployments.js";
import { runGate1 } from "../standard60/gate1.js";
import { diagnose, scoreCandidate } from "./candidate.js";

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);

// 0. Verify frozen SHA256 before any evaluation
const frozenLines = readFileSync("scripts/score-lab/round22/frozen.sha256", "utf8").trim().split("\n");
for (const line of frozenLines) {
  const [hash, file] = line.split("  ");
  assert.equal(sha(readFileSync(file)), hash, `Frozen hash mismatch: ${file}`);
}
console.log("Verified all frozen Round 22 SHA256 hashes.");

const outDir = join(scoreLabOut, "round22");
const repoDir = "scripts/score-lab/round22";
mkdirSync(outDir, { recursive: true });
const writeBoth = (name: string, rows: Record<string, string | number>[]) => {
  csv(outDir, name, rows);
  csv(repoDir, name, rows);
};

// 1. GATE 1 (600 i.i.d. trials x 5 archetypes x 5 depths + holes + 200 E2E narrow + 194 self + 6 unbalanced)
console.log("\n=== RUNNING GATE 1 ===");
const gate1Results = await runGate1(["standard60-v5", "standard60-v10", "standard60-v11"], {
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

// Helper to compute exact v11 score & verify candidate.ts === production standardScore.ts parity
let parityChecked = 0;
function scoreV11Checked(before: number, channel: number, q: Record<string, CellSummary>, r: Record<string, CellSummary>) {
  const ev = standardScoreEvidence(q, r, "standard60-v11");
  assert(ev.version === "standard60-v11");
  const capped = Math.min(before, ev.ceiling - channel);
  const score = capped - standardScoreDeduction(capped, channel, ev);
  const d = diagnose(q, r);
  const cand = scoreCandidate(before, channel, d);
  assert.equal(score, cand, `v11 parity mismatch: prod=${score} cand=${cand}`);
  assert(score <= before && (ev.pairedCells < 16 || before - score <= 6));
  parityChecked++;
  return { score, ev };
}

type Method = "legacy" | "v3" | "v5" | "v10" | "v11";
const METHODS: Method[] = ["legacy", "v3", "v5", "v10", "v11"];
type ScoreVec = Record<Method, number>;
type Ev11 = Extract<ReturnType<typeof standardScoreEvidence>, { version: "standard60-v11" }>;

type EvalRow = {
  study: string;
  fold: string;
  route: string;
  same: ScoreVec | null;
  sameEv11?: Ev11;
  candidates: Array<{
    claim: string;
    open: ScoreVec;
    full?: ScoreVec;
    openEv11?: Ev11;
  }>;
};

type R22Result = {
  before: number;
  after: number;
  v5: number;
  v10: number;
  v11: number;
  verdict: VerificationReport["verdict"];
  scored: boolean;
  paired: number | null;
  excess: number | null;
  cap: number | null;
  channel: number;
};

let e2eFullChecked = 0;
async function compareScoresFast(opts: VerifyOptions) {
  const rep11 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v11" });
  const ev11 = rep11.scoreBreakdown?.standardScore;
  const ch = rep11.scoreBreakdown?.channelPenaltyApplied ?? 0;

  // Sparse coverage (<16 paired cells, ceiling < 100): run legacy explicitly to get exact un-capped before
  if (ev11 && ev11.ceiling < 100) {
    const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    const before = legacy.matchScore;
    const cap = Math.min(before, ev11.ceiling - ch);
    assert.equal(rep11.matchScore, cap);
    assert.equal(rep11.verdict, legacy.verdict);
    assert.deepEqual(rep11.attributionGate, legacy.attributionGate);
    const result: R22Result = {
      before, after: cap, v5: cap, v10: cap, v11: rep11.matchScore,
      verdict: legacy.verdict, scored: !!legacy.scoreBreakdown,
      paired: ev11.pairedCells, excess: ev11.meanExcess, cap: ev11.ceiling, channel: ch,
    };
    return { legacy, result };
  }

  const delta = rep11.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
  const before = rep11.matchScore - delta;
  let legacy: VerificationReport = rep11;
  if (e2eFullChecked < 50 && ev11) {
    legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
    assert.equal(legacy.matchScore, before);
    assert.equal(legacy.verdict, rep11.verdict);
    assert.equal(legacy.recommendStage2, rep11.recommendStage2);
    assert.equal(legacy.attributionConfirmed, rep11.attributionConfirmed);
    assert.deepEqual(legacy.attributionGate, rep11.attributionGate);
    assert.deepEqual(legacy.topCandidates, rep11.topCandidates);
    assert.equal(legacy.permutationPValue, rep11.permutationPValue);
    assert.equal(legacy.scoreBreakdown?.baseColorScore, rep11.scoreBreakdown?.baseColorScore);
    assert.equal(legacy.scoreBreakdown?.channelPenaltyApplied, rep11.scoreBreakdown?.channelPenaltyApplied);
    const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
    const signed = applySignatureCheckToReport(JSON.parse(JSON.stringify(rep11)), sig);
    assert.deepEqual(
      signed,
      await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v11", signatureCheck: sig }),
    );
    e2eFullChecked++;
  }

  if (!ev11) {
    const result: R22Result = {
      before, after: before, v5: before, v10: before, v11: before,
      verdict: rep11.verdict, scored: !!rep11.scoreBreakdown,
      paired: null, excess: null, cap: null, channel: ch,
    };
    return { legacy, result };
  }

  const c = rep11.claimedModelResolved!;
  const model = opts.library!.models.find((m) => m.id === c.modelId)!;
  const stored = c.reasoningProfile === "cot_low" && model.cotCells ? model.cotCells : model.cells;
  const q = groupSamplesByCell(opts.samples);
  const r = Object.fromEntries(
    Object.keys(q).filter((k) => stored[k]).map((k) => [k, summarizeReferenceCell(stored[k])]),
  );
  const scoreP = (p: "standard60-v3" | "standard60-v5" | "standard60-v10") => {
    const ev = standardScoreEvidence(q, r, p);
    const cap = Math.min(before, ev.ceiling - ch);
    return cap - standardScoreDeduction(cap, ch, ev);
  };
  const v11 = scoreV11Checked(before, ch, q, r).score;
  assert.equal(v11, rep11.matchScore);
  const result: R22Result = {
    before,
    after: scoreP("standard60-v3"),
    v5: scoreP("standard60-v5"),
    v10: scoreP("standard60-v10"),
    v11,
    verdict: rep11.verdict,
    scored: !!rep11.scoreBreakdown,
    paired: ev11.pairedCells,
    excess: ev11.meanExcess,
    cap: ev11.ceiling,
    channel: ch,
  };
  return { legacy, result };
}

function windowToEvalRow(w: Window): EvalRow {
  const toVec = (r: any): ScoreVec => ({ legacy: r.before, v3: r.after, v5: r.v5, v10: r.v10, v11: r.v11 });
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

function loadRound21WithV11(study: "s6a" | "rebuilt", corpus: Map<string, ProbeSample[]>, start: number, end: number) {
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
      let smV11 = sm.before;
      let smEv11: Ev11 | undefined;
      if (sm.paired != null) {
        const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
        const r11 = scoreV11Checked(sm.before, sm.channel ?? 0, qCells, rMap.get(refId)!);
        smV11 = r11.score;
        smEv11 = r11.ev;
      }
      const cands: EvalRow["candidates"] = [];
      for (const c of w.candidates ?? []) {
        const op = c.open;
        const fu = c.full ?? op;
        let opV11 = op.before;
        let fuV11 = fu.before;
        let opEv11: Ev11 | undefined;
        if (op.paired != null) {
          const r11 = scoreV11Checked(op.before, op.channel ?? 0, qCells, rMap.get(c.claim)!);
          opV11 = r11.score;
          opEv11 = r11.ev;
        }
        if (fu.paired != null) {
          fuV11 =
            op.paired != null && fu.before === op.before && (fu.channel ?? 0) === (op.channel ?? 0)
              ? opV11
              : scoreV11Checked(fu.before, fu.channel ?? 0, qCells, rMap.get(c.claim)!).score;
        }
        cands.push({
          claim: c.claim,
          open: { legacy: op.before, v3: op.after, v5: op.v5, v10: op.v10, v11: opV11 },
          full: { legacy: fu.before, v3: fu.after, v5: fu.v5, v10: fu.v10, v11: fuV11 },
          openEv11: opEv11,
        });
      }
      rows.push({
        study,
        fold: fl.fold,
        route,
        same: { legacy: sm.before, v3: sm.after, v5: sm.v5, v10: sm.v10, v11: smV11 },
        sameEv11: smEv11,
        candidates: cands,
      });
    }
  }
  return rows;
}

const s6aR21 = loadRound21WithV11("s6a", s6Routes, 670, 870);
const rebR21 = loadRound21WithV11("rebuilt", rebuilt, 330, 430);

// Rescore subset39 & subset123 (seeds 110-130 from cached round21/subset.json)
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
        const smV11 = sm.paired != null ? scoreV11Checked(sm.before, sm.channel ?? 0, qCells, rMap.get(identity(route))!).score : sm.before;
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const op = c.open;
          const fu = c.full ?? op;
          const opV11 = op.paired != null ? scoreV11Checked(op.before, op.channel ?? 0, qCells, rMap.get(c.claim)!).score : op.before;
          const fuV11 = fu.paired != null
            ? (op.paired != null && fu.before === op.before && (fu.channel ?? 0) === (op.channel ?? 0) ? opV11 : scoreV11Checked(fu.before, fu.channel ?? 0, qCells, rMap.get(c.claim)!).score)
            : fu.before;
          cands.push({
            claim: c.claim,
            open: { legacy: op.before, v3: op.after, v5: op.v5, v10: op.v10, v11: opV11 },
            full: { legacy: fu.before, v3: fu.after, v5: fu.v5, v10: fu.v10, v11: fuV11 },
          });
        }
        target.push({
          study: st,
          fold: fl.fold,
          route,
          same: { legacy: sm.before, v3: sm.after, v5: sm.v5, v10: sm.v10, v11: smV11 },
          candidates: cands,
        });
      }
    }
  }
}
console.log(`R21+subset rescored: S6a=${s6aR21.length}, Rebuilt=${rebR21.length}, subset39=${subset39Rows.length}, subset123=${subset123Rows.length}, parityChecks=${parityChecked}`);

// 3. GATE 2b: Brand-New Round 22 Unseen Folds via exact evaluate()
// Pre-registered in protocol.md: S6a 200 folds (seeds 870-969), Rebuilt 100 folds (seeds 430-479)
console.log("\n=== RUNNING GATE 2b: BRAND-NEW UNSEEN FOLDS (S6a 870-969, Rebuilt 430-479) ===");
async function runFreshStudy(study: string, corpus: Map<string, ProbeSample[]>, start: number, end: number) {
  const cachePath = join(outDir, `${study}.json`);
  if (existsSync(cachePath)) {
    const cached = JSON.parse(readFileSync(cachePath, "utf8")) as { start: number; end: number; rows: EvalRow[] };
    if (cached.start === start && cached.end === end) {
      console.log(`  Loaded cached ${study}: ${cached.rows.length} windows`);
      return cached.rows;
    }
  }
  const rows: EvalRow[] = [];
  const t0 = Date.now();
  let foldIdx = 0;
  const totalFolds = (end - start) * 2;
  for (const fl of resample(corpus, start, end)) {
    const batch = await evaluate({ ...fl, study }, thresholds, new Set(), compareScoresFast as any);
    for (const w of batch) rows.push(windowToEvalRow(w));
    foldIdx++;
    if (foldIdx % 20 === 0 || foldIdx === totalFolds) {
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  ${study}: ${foldIdx}/${totalFolds} folds (${rows.length} windows) in ${sec}s`);
    }
  }
  writeFileSync(cachePath, JSON.stringify({ start, end, rows }), { mode: 0o600 });
  return rows;
}

const s6aNew = await runFreshStudy("s6a_r22_new", s6Routes, 870, 970);
const rebNew = await runFreshStudy("rebuilt_r22_new", rebuilt, 430, 480);
console.log(`Brand-new folds complete! Full legacy+sig E2E invariance checks passed: ${e2eFullChecked}`);

// 4. GATE 2c & 2d: Controls & Cross-Date via exact evaluate()
console.log("\n=== RUNNING GATE 2c & 2d: CONTROLS & CROSS-DATE (exact evaluate()) ===");
const ctrlRows: EvalRow[] = [];
const runCtrlFold = async (study: string, fold: string, libObj: ReferenceLibraryData, queries: Map<string, ProbeSample[]>) => {
  const batch = await evaluate({ study, fold, library: libObj, queries }, thresholds, new Set(), compareScoresFast as any);
  for (const w of batch) ctrlRows.push(windowToEvalRow(w));
};

// S1 & S2 (d=3)
for (const f of transfers(root, {})) {
  await runCtrlFold(f.study, f.fold, f.library, f.queries);
}
// S1_d6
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
// S2_d6 (fixed deployments.ts!)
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
// Partial & Builtin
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

// Multi-depth check (2, 3, 6, 9, 12 on the 10 >=15-rep direct models)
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
  const drop = { v3: 0, v5: 0, v10: 0, v11: 0 };
  const n90 = { legacy: 0, v3: 0, v5: 0, v10: 0, v11: 0 };
  let total = 0, wrongR11 = 0, wrongDrop11 = 0, wrongN = 0;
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
      const rep3 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v3" });
      const rep5 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v5" });
      const rep10 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v10" });
      const rep11 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v11" });
      total++;
      if (repLeg.matchScore >= 90) n90.legacy++;
      if (rep3.matchScore >= 90) n90.v3++;
      if (rep5.matchScore >= 90) n90.v5++;
      if (rep10.matchScore >= 90) n90.v10++;
      if (rep11.matchScore >= 90) n90.v11++;
      drop.v3 += repLeg.matchScore - rep3.matchScore;
      drop.v5 += repLeg.matchScore - rep5.matchScore;
      drop.v10 += repLeg.matchScore - rep10.matchScore;
      drop.v11 += repLeg.matchScore - rep11.matchScore;
      for (const other of dLib.models) {
        if (other.id === m.id) continue;
        const rCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(other.cells[k])]));
        const ev = standardScoreEvidence(qCells, rCells, "standard60-v11");
        if (ev.version === "standard60-v11") {
          wrongR11 += Math.max(ev.normZ, ev.structNormZ);
          wrongDrop11 += standardScoreDeduction(92, 0, ev);
          wrongN++;
        }
      }
    }
  }
  depthTable.push({
    depth, same: total,
    legacy90: n90.legacy, v3_90: n90.v3, v5_90: n90.v5, v10_90: n90.v10, v11_90: n90.v11,
    drop3: Number((drop.v3 / total).toFixed(4)),
    drop5: Number((drop.v5 / total).toFixed(4)),
    drop10: Number((drop.v10 / total).toFixed(4)),
    drop11: Number((drop.v11 / total).toFixed(4)),
    wrongMeanR11: Number((wrongR11 / wrongN).toFixed(4)),
    wrongFixed92Drop11: Number((wrongDrop11 / wrongN).toFixed(4)),
  });
}
writeBoth("depth", depthTable);

// 5. Leave-one-out ablation of v11's 4 new Z-scores on Round 21 primary blocks
const ablationRows: Record<string, string | number>[] = [];
for (const [study, rows] of [["s6a", s6aR21], ["rebuilt", rebR21]] as const) {
  for (const omit of ["none", "langDotZ", "fmtConsistZ", "langConsistZ", "dispZ", "all_v11_extra"] as const) {
    let s90 = 0, o90 = 0, o85 = 0, s95 = 0, o95 = 0;
    const scoreAbl = (leg: number, ev?: Ev11) => {
      if (!ev || ev.pairedCells < 16) return leg;
      const shift = Math.min(6, Math.max(0, leg - 80), Math.max(0, Math.round(3 * (ev.normZ - 1.5))));
      if (omit === "all_v11_extra") return leg - shift;
      const r = Math.hypot(
        omit === "langDotZ" ? 0 : Math.max(0, ev.langDotZ),
        omit === "fmtConsistZ" ? 0 : ev.fmtConsistZ,
        omit === "langConsistZ" ? 0 : ev.langConsistZ,
        omit === "dispZ" ? 0 : ev.dispZ,
      );
      const struct = Math.min(6, Math.max(0, leg - 80), Math.max(0, Math.round(3 * (r - 2.6))));
      return leg - Math.max(shift, struct);
    };
    for (const r of rows) {
      if (r.same) {
        const sc = scoreAbl(r.same.legacy, r.sameEv11);
        if (sc >= 90) s90++;
        if (sc >= 95) s95++;
      }
      for (const c of r.candidates) {
        const osc = scoreAbl(c.open.legacy, c.openEv11);
        if (osc >= 90) o90++;
        if (osc >= 85) o85++;
        if (osc >= 95) o95++;
      }
    }
    ablationRows.push({ study, omit, same90: s90, open90: o90, open85: o85, same95: s95, open95: o95 });
  }
}
writeBoth("ablation", ablationRows);

// 6. Fixed-score=92 acid test on confusing pairs + innocent routes (from unseen R22 seeds)
const fixed92Rows: Record<string, string | number>[] = [];
{
  const runAcid = (study: string, corpus: Map<string, ProbeSample[]>, start: number, end: number, cases: Array<{ label: string; a: string; b: string }>) => {
    const acc = new Map<string, { n: number; v3: number; v5: number; v10: number; v11: number }>();
    for (const fl of resample(corpus, start, end)) {
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, rows] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(rows)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const c of cases) {
        const qa = qMap.get(c.a), rb = rMap.get(identity(c.b));
        if (!qa || !rb) continue;
        const cur = acc.get(c.label) ?? { n: 0, v3: 0, v5: 0, v10: 0, v11: 0 };
        cur.n++;
        cur.v3 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v3"));
        cur.v5 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v5"));
        cur.v10 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v10"));
        cur.v11 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v11"));
        acc.set(c.label, cur);
      }
    }
    for (const [label, s] of acc) {
      fixed92Rows.push({
        study,
        case: label,
        n: s.n,
        v3: Number((s.v3 / s.n).toFixed(3)),
        v5: Number((s.v5 / s.n).toFixed(3)),
        v10: Number((s.v10 / s.n).toFixed(3)),
        v11: Number((s.v11 / s.n).toFixed(3)),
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

// 7. Compile summary, blocks, dates & formal checks.csv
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

// Formal Gate 1 + Gate 2 checks (exact pre-registered thresholds from protocol.md)
const find = (arr: Record<string, string | number>[], study: string, method: Method) =>
  arr.find((r) => r.study === study && r.method === method)!;
const g1v11 = gate1Results.find((r) => r.policy === "standard60-v11")!;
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

// Gate 1 checks
chk("gate1", "synthetic", "self_penalized", g1v11.selfPenalized, "=", 0);
chk("gate1", "synthetic", "self_reordered", g1v11.selfReorderedPenalized, "=", 0);
chk("gate1", "synthetic", "unbalanced_18_3_max_drop", g1v11.unbalancedMaxDrop, "=", 0);
chk("gate1", "synthetic", "iid_max_mean92", g1v11.iidMaxMean92, "<=", 0.70);
chk("gate1", "synthetic", "iid_max_pos92_pct", g1v11.iidMaxPos92Pct, "<=", 24.0);
chk("gate1", "synthetic", "iid_max_mean98", g1v11.iidMaxMean98, "<=", 0.90);
chk("gate1", "synthetic", "iid_depth_drift92", g1v11.iidDepthDrift92, "<=", 0.35);
chk("gate1", "synthetic", "iid_entropy_drift92", g1v11.iidEntropyDrift92, "<=", 0.35);
chk("gate1", "synthetic", "iid_hole_drift92", g1v11.iidHoleDrift92, "<=", 0.35);
chk("gate1", "synthetic", "e2e_narrow_3v3_95_pct", 100 * g1v11.e2eNarrow3v3Same95Ratio, ">=", 75.0);
chk("gate1", "synthetic", "e2e_narrow_3v12_95_pct", 100 * g1v11.e2eNarrow3v12Same95Ratio, ">=", 75.0);

// Gate 2 primary checks (S6a R21 + Rebuilt R21 + Brand-new R22)
for (const study of ["s6a_r21", "rebuilt_r21", "s6a_r22_new", "rebuilt_r22_new"] as const) {
  const leg = find(summaryRows, study, "legacy");
  const v5 = find(summaryRows, study, "v5");
  const v11 = find(summaryRows, study, "v11");
  chk("gate2", study, "same90_retention_vs_v5", Number(v11.same90) / Number(v5.same90), ">=", 0.98);
  chk("gate2", study, "wiped_zero", Number(v11.wiped), "=", 0);
  chk("gate2", study, "wiped10_zero", Number(v11.wiped10), "=", 0);
  chk("gate2", study, "lostHalf_le_1", Number(v11.lostHalfOrMore), "<=", 1);
  chk("gate2", study, "low_unchanged", Number(v11.low), "<=", Number(leg.low));
  chk("gate2", study, "open90_lt_v5", Number(v11.open90), "<", Number(v5.open90));
  chk("gate2", study, "open88_lt_v5", Number(v11.open88), "<", Number(v5.open88));
  chk("gate2", study, "open85_lt_v5", Number(v11.open85), "<", Number(v5.open85));
  chk("gate2", study, "fullAbove90_lt_v5", Number(v11.fullAbove90), "<", Number(v5.fullAbove90));
  chk("gate2", study, "covOpen_lt_v5", Number(v11.covOpen), "<", Number(v5.covOpen));
  chk("gate2", study, "both90Margin_gt_v5", Number(v11.both90Margin), ">", Number(v5.both90Margin));
}
// Block consistency
for (const blk of ["s6a_block1_670_769", "s6a_block2_770_869", "s6a_block3_870_969", "rebuilt_block1_330_379", "rebuilt_block2_380_429", "rebuilt_block3_430_479"]) {
  chk("gate2", blk, "open85_lt_v5", Number(find(blockRows, blk, "v11").open85), "<", Number(find(blockRows, blk, "v5").open85));
}
// Controls
for (const st of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin", "subset39", "subset123"]) {
  const leg = find(summaryRows, st, "legacy");
  const v5 = find(summaryRows, st, "v5");
  const v11 = find(summaryRows, st, "v11");
  chk("gate2", st, "low_unchanged", Number(v11.low), "<=", Number(leg.low));
  chk("gate2", st, "same90_retain_95pct", Number(v11.same90), ">=", 0.95 * Number(leg.same90));
  if (st === "builtin" || st === "subset39" || st === "subset123") {
    chk("gate2", st, "open85_le_v5", Number(v11.open85), "<=", Number(v5.open85));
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
console.log("\n=== ABLATION TABLE ===");
console.table(ablationRows);
console.log("\n=== FIXED-92 ACID TEST ===");
console.table(fixed92Rows);
console.log(`\n=== CHECKS: ${checks.filter((c) => c.pass).length}/${checks.length} PASSED ===`);
const failed = checks.filter((c) => !c.pass);
if (failed.length) console.table(failed);
