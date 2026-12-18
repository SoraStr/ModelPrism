/**
 * Round 29 — Pre-Registered Full Evaluation Runner for standard60-v13 (B1(3999) + C2)
 *
 * Strictly verifies scripts/score-lab/round29/frozen.sha256 before executing any evaluation.
 * Parallelized across Math.min(10, os.cpus().length) workers using deterministic independent seeds
 * derived from pre-committed MASTER_SEED = 20261229.
 *
 * Covers:
 *   - Gate 1A: 9-stat naive parity (<1e-11), 20-cell 19-black-1-cell exact 1/84 counterexample,
 *              non-standard key filtering, channel-penalty contract, replay idempotence, prod parity
 *   - Gate 1B: Official runGate1 (600 iidTrials, 200 e2eTrials) + all-depth entropy drift + 99/1 & 95/5 rare-color null
 *   - Gate 1C: MC stability vs B=9999 + 3v3 / 3v20 / 3v50(U=1060) median/P95 runtime
 *   - Gate 2 : Primary blocks (s6a_r21, rebuilt_r21, s6a_r22_new, rebuilt_r22_new, subset39/123) + 6 seed blocks
 *              + 8 controls (S1, S2, S1_d6, S2_d6, partial, builtin, subset39, subset123)
 *              + 4 October->November cross-date + multi-depth (2/3/6/9/12) + fixed92 + R26B/27 mixtures
 *              + 5-master-seed robustness (S1 & R22) + identity-clustered bootstrap 95% CIs
 *   - Local Blind Holdout (zero overlap with R1-R28; offline non-telemetry):
 *              77 untouched Dec-2026 cotCells models (10 seeds = 20 folds = 1,540 windows),
 *              22 pure-new min>=3,<6 open-set negatives vs rebuilt(123),
 *              6 untouched cells[6:9] tail models vs cells[0:6].
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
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
import { loadCorpora, masked, scoreLabOut, sha, type Corpus } from "../datasets.js";
import { loadGateways, partition } from "../partition.js";
import { deploymentPairs } from "../round6/transfer.js";
import { identity, panel } from "../round9/panel.js";
import { development, standard, transfers } from "../round10/data.js";
import { asWindow, catalog, evaluate, natural, resample, type Window } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { mixtures } from "../round26b/controls.js";
import { tasks } from "../selection.js";
import { sixDrawReferences } from "../standard60/deployments.js";
import { runGate1, type Gate1PolicySummary } from "../standard60/gate1.js";
import { STANDARD_KEYS, diagnose, nominalDeductionC2, scoreCandidate } from "./candidate.js";

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);
const MASTER_SEED = 20261229;
const ROBUST_SEEDS = [20261229, 20261231, 20261237, 20261241, 20261243] as const;

const outDir = join(scoreLabOut, "round29");
const repoDir = "scripts/score-lab/round29";
const tmpDir = join(outDir, "_tmp_workers");

function deriveSeed(master: number, tag: string): number {
  let h = (2166136261 ^ (master >>> 0)) >>> 0;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h || 1) >>> 0;
}

function verifyFrozenHashes(): void {
  const frozenLines = readFileSync("scripts/score-lab/round29/frozen.sha256", "utf8").trim().split("\n");
  for (const line of frozenLines) {
    if (!line.trim()) continue;
    const [hash, file] = line.split("  ");
    assert.equal(sha(readFileSync(file)), hash, `Frozen Round 29 hash mismatch: ${file}`);
  }
}

type Method = "legacy" | "v5" | "v11" | "v12" | "v13";
const METHODS: Method[] = ["legacy", "v5", "v11", "v12", "v13"];
type ScoreVec = Record<Method, number>;
type EvalRow = {
  study: string;
  fold: string;
  route: string;
  same: ScoreVec | null;
  candidates: Array<{ claim: string; open: ScoreVec; full?: ScoreVec }>;
};

let v13EvalCount = 0;
let v13ParityCount = 0;
function scoreV13(
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
  seed: number,
  forceParity = false,
): number {
  v13EvalCount++;
  const checkParity = forceParity || v13EvalCount <= 200 || v13EvalCount % 25 === 0;
  if (!checkParity && before + channel <= 80) {
    let paired = 0;
    for (const k of STANDARD_KEYS) {
      if ((q[k]?.rgb_arr.length ?? 0) >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2) paired++;
    }
    if (paired >= 16) return before;
  }
  const ev = standardScoreEvidence(q, r, "standard60-v13", { seed });
  assert(ev.version === "standard60-v13");
  const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
  const sc = capped - standardScoreDeduction(capped, channel, ev);
  if (checkParity) {
    const d = diagnose(q, r, { seed });
    const cand = scoreCandidate(before, channel, d);
    assert.equal(sc, cand, `v13 parity mismatch: prod=${sc} cand=${cand}`);
    assert.equal(ev.pNumerator, d.pNumerator, `v13 pNumerator mismatch`);
    assert.equal(ev.pDenominator, d.pDenominator, `v13 pDenominator mismatch`);
    assert.equal(ev.method, d.method, `v13 method mismatch`);
    v13ParityCount++;
  }
  return sc;
}

function scoreOther(
  policy: "standard60-v5" | "standard60-v11" | "standard60-v12",
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
): number {
  const ev = standardScoreEvidence(q, r, policy);
  const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
  return capped - standardScoreDeduction(capped, channel, ev);
}

function buildCotCorpus(library: ReferenceLibraryData): Corpus {
  const data: Corpus = new Map();
  for (const m of library.models) {
    if (m.agentEnrollment || !m.cotCells) continue;
    const idKey = identity(m.id);
    if (data.has(idKey)) continue;
    const entries: ProbeSample[] = [];
    for (const task_id of tasks) {
      for (const lang of ["en", "zh"] as const) {
        const k = `${task_id}|${lang}`;
        const rgbs = m.cotCells[k]?.rgb ?? [];
        if (rgbs.length < 6) break;
        for (let i = 0; i < 6; i++) {
          const rgb = rgbs[i];
          const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
          const raw_text =
            format === "hex" ? "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("") : rgb.join(",");
          const parsed = parseColorResponse(raw_text, format);
          assert.equal(parsed.status, "valid");
          entries.push({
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
    if (entries.length === 120) data.set(idKey, entries);
  }
  return data;
}

function mkSamplesFromCells(cells: Record<string, { rgb: [number, number, number][] }>, indices: number[]): ProbeSample[] {
  return tasks.flatMap((task_id) =>
    (["en", "zh"] as const).flatMap((lang) =>
      indices.map((idx, repIdx) => {
        const k = `${task_id}|${lang}`;
        const rgb = cells[k].rgb[idx];
        const format = task_id.startsWith("hex") ? ("hex" as const) : ("rgb_triplet" as const);
        const raw_text =
          format === "hex" ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : rgb.join(",");
        return {
          task_id,
          lang,
          rep: repIdx + 1,
          temperature: 1,
          trial_key: `${k}|${repIdx + 1}`,
          format,
          raw_text,
          parsed: parseColorResponse(raw_text, format),
        };
      }),
    ),
  );
}

// =========================================================================
// WORKER MODE 1: GATE 1B (Official runGate1 600 iidTrials + Rare-Color Null)
// =========================================================================
const args = process.argv.slice(2);
if (args[0] === "--worker-gate1") {
  const t0 = Date.now();
  const gate1Results = await runGate1(["standard60-v5", "standard60-v11", "standard60-v12", "standard60-v13"], {
    iidTrials: 600,
    e2eTrials: 200,
    verbose: false,
  });

  // Upgraded Gate 1B: all-depth entropy drift (200 trials x 5 archs x 5 depths) + rare-color 99/1 & 95/5 (2000 trials each)
  let sRng = 20261229;
  const lcg = () => {
    sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0;
    return sRng / 4294967296;
  };
  const wide6: [number, number, number][] = [
    [0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255],
  ];
  const narrow6: [number, number, number][] = [
    [102, 102, 102], [112, 102, 102], [102, 112, 102], [102, 102, 112], [112, 112, 102], [112, 102, 112],
  ];
  const archs: Array<{ name: string; draw: (k: string, n: number) => [number, number, number][] }> = [
    { name: "low_wide", draw: (_k, n) => Array.from({ length: n }, () => { const u = lcg(); return u < 0.9 ? wide6[0] : u < 0.97 ? wide6[1] : wide6[2]; }) },
    { name: "med_wide", draw: (_k, n) => Array.from({ length: n }, () => { const u = lcg(); return u < 0.45 ? wide6[0] : u < 0.75 ? wide6[1] : u < 0.9 ? wide6[2] : wide6[3]; }) },
    { name: "high_wide6", draw: (_k, n) => Array.from({ length: n }, () => wide6[Math.floor(lcg() * 6)]) },
    { name: "high_narrow6", draw: (_k, n) => Array.from({ length: n }, () => narrow6[Math.floor(lcg() * 6)]) },
    {
      name: "mixed_real",
      draw: (k, n) => {
        const hi = k.includes("_random|") || k.includes("_favorite|");
        return Array.from({ length: n }, () => hi ? wide6[Math.floor(lcg() * 6)] : lcg() < 0.6 ? wide6[0] : lcg() < 0.85 ? wide6[1] : wide6[2]);
      },
    },
  ];
  const allDepths = [2, 3, 6, 12, 20] as const;
  const meanByArchDepth = new Map<string, number>();
  for (const a of archs) {
    const sums = new Float64Array(allDepths.length);
    const Ntr = 250;
    for (let t = 0; t < Ntr; t++) {
      const q: Record<string, CellSummary> = {};
      const r20: Record<string, [number, number, number][]> = {};
      for (const k of KEYS) {
        q[k] = summarizeReferenceCell({ rgb: a.draw(k, 3), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r20[k] = a.draw(k, 20);
      }
      for (let di = 0; di < allDepths.length; di++) {
        const d = allDepths[di];
        const r: Record<string, CellSummary> = {};
        for (const k of KEYS) r[k] = summarizeReferenceCell({ rgb: r20[k].slice(0, d), syntaxCounts: {}, nTotal: d, nValid: d });
        const ev = standardScoreEvidence(q, r, "standard60-v13", { seed: deriveSeed(MASTER_SEED, `g1b_ed|${a.name}|${t}|${d}`) });
        sums[di] += standardScoreDeduction(92, 0, ev);
      }
    }
    for (let di = 0; di < allDepths.length; di++) meanByArchDepth.set(`${a.name}|${allDepths[di]}`, sums[di] / Ntr);
  }
  let maxAllDepthEntDrift = 0;
  for (const d of allDepths) {
    const vals = archs.map((a) => meanByArchDepth.get(`${a.name}|${d}`)!);
    maxAllDepthEntDrift = Math.max(maxAllDepthEntDrift, Math.max(...vals) - Math.min(...vals));
  }

  // Rare-color null calibration: 99/1 and 95/5 (2,000 IID trials each, 3v6)
  const rareAlphas = [0.0025, 0.015, 0.03, 0.06, 0.12] as const;
  const rareSummary: Record<string, { trials: number; maxExcess: number; rates: Record<string, number>; holmPass: boolean }> = {};
  const binomUpperP = (n: number, k: number, p0: number): number => {
    // Exact upper tail P(Bin(n, p0) >= k) in log-space
    if (k <= 0) return 1;
    if (k > n) return 0;
    const logFact = new Float64Array(n + 1);
    for (let i = 1; i <= n; i++) logFact[i] = logFact[i - 1] + Math.log(i);
    const lp = Math.log(p0), lq = Math.log(1 - p0);
    let maxL = -Infinity;
    const ls: number[] = [];
    for (let j = k; j <= n; j++) {
      const lv = logFact[n] - logFact[j] - logFact[n - j] + j * lp + (n - j) * lq;
      ls.push(lv);
      if (lv > maxL) maxL = lv;
    }
    let s = 0;
    for (const lv of ls) s += Math.exp(lv - maxL);
    return Math.min(1, Math.exp(maxL) * s);
  };
  for (const [label, pRare] of [["rare_99_1", 0.01], ["rare_95_5", 0.05]] as const) {
    const N = 2000;
    const hits = new Int32Array(rareAlphas.length);
    for (let t = 0; t < N; t++) {
      const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
      for (const k of KEYS) {
        q[k] = summarizeReferenceCell({ rgb: Array.from({ length: 3 }, () => (lcg() < pRare ? wide6[1] : wide6[0])), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r[k] = summarizeReferenceCell({ rgb: Array.from({ length: 6 }, () => (lcg() < pRare ? wide6[1] : wide6[0])), syntaxCounts: {}, nTotal: 6, nValid: 6 });
      }
      const ev = standardScoreEvidence(q, r, "standard60-v13", { seed: deriveSeed(MASTER_SEED, `rare|${label}|${t}`) });
      assert(ev.version === "standard60-v13");
      for (let ai = 0; ai < rareAlphas.length; ai++) {
        if (ev.omnibusP <= rareAlphas[ai] + 1e-12) hits[ai]++;
      }
    }
    const rates: Record<string, number> = {};
    let maxExcess = -Infinity;
    const pvals: number[] = [];
    for (let ai = 0; ai < rareAlphas.length; ai++) {
      const rate = hits[ai] / N;
      rates[String(rareAlphas[ai])] = Number(rate.toFixed(4));
      maxExcess = Math.max(maxExcess, rate - rareAlphas[ai]);
      pvals.push(binomUpperP(N, hits[ai], rareAlphas[ai]));
    }
    // Holm-Bonferroni at family-wise alpha = 0.01 across 5 alphas
    pvals.sort((a, b) => a - b);
    const holmPass = pvals.every((pv, idx) => pv > 0.01 / (rareAlphas.length - idx));
    rareSummary[label] = { trials: N, maxExcess: Number(maxExcess.toFixed(5)), rates, holmPass };
  }

  writeFileSync(
    join(tmpDir, "gate1.json"),
    JSON.stringify({ gate1Results, maxAllDepthEntDrift, rareSummary }),
  );
  console.log(`[gate1-worker] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(0);
}

// =========================================================================
// WORKER MODE 2: PRIMARY BLOCKS + SUBSET + 5-SEED ROBUSTNESS + BLIND COT (10 WORKERS)
// =========================================================================
if (args[0] === "--worker-shard") {
  const wIdx = Number(args[1]);
  const wTotal = Number(args[2]);
  const t0 = Date.now();
  const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
  const library: ReferenceLibraryData = JSON.parse(readFileSync("public/data/reference-library.json", "utf8"));
  const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
  const { s6Routes } = loadCorpora(root, {});
  const { routes: devRoutes } = development(root, {}, s6Routes);
  const rebuilt = catalog(library);
  const knownIds = new Set([...s6Routes.keys(), ...devRoutes.keys()].map(identity));
  const subsetCorpus = new Map([...rebuilt].filter(([id]) => !knownIds.has(identity(id))));
  const r21Dir = join(scoreLabOut, "round21");
  const r22Dir = join(scoreLabOut, "round22");

  // 1. Round 21 primary blocks (s6a 670-869, rebuilt 330-429)
  function shardR21(study: "s6a" | "rebuilt", corpus: Corpus, start: number, end: number): EvalRow[] {
    const cachedByKey = new Map<string, any>();
    for (let i = 0; i < 20; i++) {
      const d = JSON.parse(readFileSync(join(r21Dir, `${study}_${i}.json`), "utf8"));
      for (const row of d.rows) cachedByKey.set(row.fold + "|" + row.route, row);
    }
    const out: EvalRow[] = [];
    let fi = 0;
    for (const fl of resample(corpus, start, end)) {
      const mine = fi % wTotal === wIdx;
      fi++;
      if (!mine) continue;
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
        let sm11 = sm.before, sm12 = sm.before, sm13 = sm.before;
        if (sm.paired != null) {
          const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
          const refCells = rMap.get(refId)!;
          const ch = sm.channel ?? 0;
          sm11 = scoreOther("standard60-v11", sm.before, ch, qCells, refCells);
          sm12 = scoreOther("standard60-v12", sm.before, ch, qCells, refCells);
          sm13 = scoreV13(sm.before, ch, qCells, refCells, deriveSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|same`));
        }
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!;
          const opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
          const seed = deriveSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|${c.claim}`);
          const op11 = op.paired != null ? scoreOther("standard60-v11", op.before, opCh, qCells, refCells) : op.before;
          const op12 = op.paired != null ? scoreOther("standard60-v12", op.before, opCh, qCells, refCells) : op.before;
          const op13 = op.paired != null ? scoreV13(op.before, opCh, qCells, refCells, seed) : op.before;
          const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
          const fu11 = fu.paired != null ? (sameAsOp ? op11 : scoreOther("standard60-v11", fu.before, fuCh, qCells, refCells)) : fu.before;
          const fu12 = fu.paired != null ? (sameAsOp ? op12 : scoreOther("standard60-v12", fu.before, fuCh, qCells, refCells)) : fu.before;
          const fu13 = fu.paired != null ? (sameAsOp ? op13 : scoreV13(fu.before, fuCh, qCells, refCells, seed)) : fu.before;
          cands.push({
            claim: c.claim,
            open: { legacy: op.before, v5: op.v5, v11: op11, v12: op12, v13: op13 },
            full: { legacy: fu.before, v5: fu.v5, v11: fu11, v12: fu12, v13: fu13 },
          });
        }
        out.push({
          study: `${study}_r21`,
          fold: fl.fold,
          route,
          same: { legacy: sm.before, v5: sm.v5, v11: sm11, v12: sm12, v13: sm13 },
          candidates: cands,
        });
      }
    }
    return out;
  }

  // 2. Round 22 primary blocks (s6a 870-969, rebuilt 430-479) + 5-master-seed robustness!
  type SeedRobRow = { study: string; fold: string; route: string; kind: "same" | "cand"; claim: string; legacy: number; v5: number; seeds: number[] };
  const robOut: SeedRobRow[] = [];

  function shardR22(study: "s6a_r22_new" | "rebuilt_r22_new", corpus: Corpus, start: number, end: number): EvalRow[] {
    const cached = JSON.parse(readFileSync(join(r22Dir, `${study}.json`), "utf8"));
    const byKey = new Map<string, any>(cached.rows.map((r: any) => [r.fold + "|" + r.route, r]));
    const out: EvalRow[] = [];
    let fi = 0;
    for (const fl of resample(corpus, start, end)) {
      const mine = fi % wTotal === wIdx;
      const isRobSample = fi < 30; // first 30 folds (15 seeds) for 5-master-seed robustness check
      fi++;
      if (!mine) continue;
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, samples] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(samples)));
      for (const m of fl.library.models) {
        const cs: Record<string, CellSummary> = {};
        for (const [ck, c] of Object.entries(m.cells)) cs[ck] = summarizeReferenceCell(c);
        rMap.set(m.id, cs);
      }
      for (const [route, qCells] of qMap) {
        const w = byKey.get(fl.fold + "|" + route);
        assert(w, `Missing R22 row ${fl.fold}|${route}`);
        const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
        const refSame = rMap.get(refId)!;
        const sm12 = w.same != null ? (w.same.legacy > 80 ? scoreOther("standard60-v12", w.same.legacy, 0, qCells, refSame) : w.same.legacy) : null;
        const sm13 = w.same != null
          ? w.same.legacy > 80
            ? scoreV13(w.same.legacy, 0, qCells, refSame, deriveSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|same`))
            : w.same.legacy
          : null;
        if (isRobSample && w.same != null && w.same.legacy >= 88) {
          const sVals = ROBUST_SEEDS.map((ms, si) =>
            si === 0 ? sm13! : scoreV13(w.same.legacy, 0, qCells, refSame, deriveSeed(ms, `${study}|${fl.fold}|${route}|same`)),
          );
          robOut.push({ study, fold: fl.fold, route, kind: "same", claim: refId, legacy: w.same.legacy, v5: w.same.v5, seeds: sVals });
        }
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates) {
          const refCells = rMap.get(c.claim)!;
          const seed = deriveSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|${c.claim}`);
          const op12 = c.open.legacy > 80 ? scoreOther("standard60-v12", c.open.legacy, 0, qCells, refCells) : c.open.legacy;
          const op13 = c.open.legacy > 80 ? scoreV13(c.open.legacy, 0, qCells, refCells, seed) : c.open.legacy;
          const fu12 = c.full ? (c.full.legacy === c.open.legacy ? op12 : c.full.legacy > 80 ? scoreOther("standard60-v12", c.full.legacy, 0, qCells, refCells) : c.full.legacy) : undefined;
          const fu13 = c.full ? (c.full.legacy === c.open.legacy ? op13 : c.full.legacy > 80 ? scoreV13(c.full.legacy, 0, qCells, refCells, seed) : c.full.legacy) : undefined;
          if (isRobSample && c.open.legacy >= 88) {
            const sVals = ROBUST_SEEDS.map((ms, si) =>
              si === 0 ? op13 : scoreV13(c.open.legacy, 0, qCells, refCells, deriveSeed(ms, `${study}|${fl.fold}|${route}|${c.claim}`)),
            );
            robOut.push({ study, fold: fl.fold, route, kind: "cand", claim: c.claim, legacy: c.open.legacy, v5: c.open.v5, seeds: sVals });
          }
          cands.push({
            claim: c.claim,
            open: { legacy: c.open.legacy, v5: c.open.v5, v11: c.open.v11, v12: op12, v13: op13 },
            full: c.full ? { legacy: c.full.legacy, v5: c.full.v5, v11: c.full.v11, v12: fu12!, v13: fu13! } : undefined,
          });
        }
        out.push({
          study,
          fold: fl.fold,
          route,
          same: w.same ? { legacy: w.same.legacy, v5: w.same.v5, v11: w.same.v11, v12: sm12!, v13: sm13! } : null,
          candidates: cands,
        });
      }
    }
    return out;
  }

  // 3. subset39 & subset123
  const sub39Out: EvalRow[] = [], sub123Out: EvalRow[] = [];
  {
    const subData = JSON.parse(readFileSync(join(r21Dir, "subset.json"), "utf8")).rows as any[];
    const byKey = new Map(subData.map((r) => [`${r.study}|${r.fold}|${r.route}`, r]));
    let fi = 0;
    for (const fl of resample(rebuilt, 110, 130)) {
      const mine = fi % wTotal === wIdx;
      fi++;
      if (!mine) continue;
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, samples] of fl.queries) if (subsetCorpus.has(id)) qMap.set(id, groupSamplesByCell(asWindow(samples)));
      for (const m of fl.library.models) {
        const cs: Record<string, CellSummary> = {};
        for (const [ck, c] of Object.entries(m.cells)) cs[ck] = summarizeReferenceCell(c);
        rMap.set(m.id, cs);
      }
      for (const st of ["subset39", "subset123"] as const) {
        const target = st === "subset39" ? sub39Out : sub123Out;
        for (const [route, qCells] of qMap) {
          const w = byKey.get(`${st}|${fl.fold}|${route}`);
          assert(w);
          const sm = w.same, smRef = rMap.get(identity(route))!, smCh = sm.channel ?? 0;
          const sm11 = sm.paired != null ? scoreOther("standard60-v11", sm.before, smCh, qCells, smRef) : sm.before;
          const sm12 = sm.paired != null ? scoreOther("standard60-v12", sm.before, smCh, qCells, smRef) : sm.before;
          const sm13 = sm.paired != null ? scoreV13(sm.before, smCh, qCells, smRef, deriveSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|same`)) : sm.before;
          const cands: EvalRow["candidates"] = [];
          for (const c of w.candidates ?? []) {
            const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!;
            const opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
            const seed = deriveSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|${c.claim}`);
            const op11 = op.paired != null ? scoreOther("standard60-v11", op.before, opCh, qCells, refCells) : op.before;
            const op12 = op.paired != null ? scoreOther("standard60-v12", op.before, opCh, qCells, refCells) : op.before;
            const op13 = op.paired != null ? scoreV13(op.before, opCh, qCells, refCells, seed) : op.before;
            const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
            const fu11 = fu.paired != null ? (sameAsOp ? op11 : scoreOther("standard60-v11", fu.before, fuCh, qCells, refCells)) : fu.before;
            const fu12 = fu.paired != null ? (sameAsOp ? op12 : scoreOther("standard60-v12", fu.before, fuCh, qCells, refCells)) : fu.before;
            const fu13 = fu.paired != null ? (sameAsOp ? op13 : scoreV13(fu.before, fuCh, qCells, refCells, seed)) : fu.before;
            cands.push({
              claim: c.claim,
              open: { legacy: op.before, v5: op.v5, v11: op11, v12: op12, v13: op13 },
              full: { legacy: fu.before, v5: fu.v5, v11: fu11, v12: fu12, v13: fu13 },
            });
          }
          target.push({ study: st, fold: fl.fold, route, same: { legacy: sm.before, v5: sm.v5, v11: sm11, v12: sm12, v13: sm13 }, candidates: cands });
        }
      }
    }
  }

  // 4. Local Blind Holdout: 77 Untouched Dec-2026 cotCells models (10 seeds = 20 folds = 1,540 windows, live verifyEndpoint!)
  const cotCorpus = buildCotCorpus(library);
  const blindCotOut: EvalRow[] = [];
  {
    let fi = 0;
    for (const fl of resample(cotCorpus, 0, 10)) {
      const mine = fi % wTotal === wIdx;
      fi++;
      if (!mine) continue;
      const compareCot = async (opts: VerifyOptions) => {
        const seed = deriveSeed(MASTER_SEED, `blind_cot|${fl.fold}|${opts.claimedModel}|${opts.samples[0]?.raw_text}|${opts.samples[19]?.raw_text}`);
        const rep13 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v13", standardScoreSeed: seed });
        const ev13 = rep13.scoreBreakdown?.standardScore;
        const ch = rep13.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const delta13 = rep13.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
        let before = rep13.matchScore - delta13;
        if (ev13 && ev13.ceiling < 100) {
          const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
          before = leg.matchScore;
          const cap = Math.min(before, ev13.ceiling - ch);
          return { legacy: leg, result: { before, after: cap, v5: cap, v11: cap, v12: cap, v13: rep13.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown, paired: ev13.pairedCells, excess: ev13.meanExcess, cap: ev13.ceiling, channel: ch } };
        }
        if (!ev13) {
          return { legacy: rep13, result: { before, after: before, v5: before, v11: before, v12: before, v13: before, verdict: rep13.verdict, scored: !!rep13.scoreBreakdown, paired: null, excess: null, cap: null, channel: ch } };
        }
        const c = rep13.claimedModelResolved!;
        const model = opts.library!.models.find((m) => m.id === c.modelId)!;
        const q = groupSamplesByCell(opts.samples);
        const r = Object.fromEntries(Object.keys(q).filter((k) => model.cells[k]).map((k) => [k, summarizeReferenceCell(model.cells[k])]));
        return {
          legacy: rep13,
          result: {
            before,
            after: before,
            v5: scoreOther("standard60-v5", before, ch, q, r),
            v11: scoreOther("standard60-v11", before, ch, q, r),
            v12: scoreOther("standard60-v12", before, ch, q, r),
            v13: rep13.matchScore,
            verdict: rep13.verdict,
            scored: !!rep13.scoreBreakdown,
            paired: ev13.pairedCells,
            excess: ev13.meanExcess,
            cap: ev13.ceiling,
            channel: ch,
          },
        };
      };
      const batch = await evaluate({ ...fl, study: "blind_cot77" }, thresholds, new Set(), compareCot as any);
      for (const w of batch) {
        const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v11: x.v11, v12: x.v12, v13: x.v13 });
        blindCotOut.push({
          study: "blind_cot77",
          fold: w.fold,
          route: w.route,
          same: w.same && w.same.scored ? toV(w.same) : null,
          candidates: w.candidates.map((c) => ({ claim: c.claim, open: toV(c.open), full: c.full ? toV(c.full) : undefined })),
        });
      }
    }
  }

  const s6aR21 = shardR21("s6a", s6Routes, 670, 870);
  const rebR21 = shardR21("rebuilt", rebuilt, 330, 430);
  const s6aNew = shardR22("s6a_r22_new", s6Routes, 870, 970);
  const rebNew = shardR22("rebuilt_r22_new", rebuilt, 430, 480);

  writeFileSync(
    join(tmpDir, `shard_${wIdx}.json`),
    JSON.stringify({ s6aR21, rebR21, s6aNew, rebNew, sub39Out, sub123Out, blindCotOut, robOut, parityCount: v13ParityCount }),
  );
  console.log(`[shard-${wIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s (parity=${v13ParityCount})`);
  process.exit(0);
}

// =========================================================================
// PARENT EXECUTION
// =========================================================================
verifyFrozenHashes();
console.log("Verified all frozen Round 29 SHA256 hashes cleanly.");
mkdirSync(outDir, { recursive: true });
mkdirSync(repoDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const writeBoth = (name: string, rows: Record<string, string | number>[]) => {
  csv(outDir, name, rows);
  csv(repoDir, name, rows);
};

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const library: ReferenceLibraryData = JSON.parse(readFileSync("public/data/reference-library.json", "utf8"));
const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
const { s6Routes, rawS6 } = loadCorpora(root, {});
const { routes: devRoutes } = development(root, {}, s6Routes);
const rebuilt = catalog(library);

// Launch Gate 1B worker + 10 parallel primary/blind shard workers immediately!
const nWorkers = Math.min(10, cpus().length);
console.log(`\nSpawning 1 Gate-1B worker + ${nWorkers} shard workers in parallel (MASTER_SEED=${MASTER_SEED})...`);
const spawnWorker = (workerArgs: string[], tag: string) =>
  new Promise<void>((resolve, reject) => {
    const ch = spawn("node_modules/.bin/vite-node", ["--config", "vitest.config.ts", "scripts/score-lab/round29/run.ts", ...workerArgs], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    ch.stdout.on("data", (d) => process.stdout.write(d));
    ch.stderr.on("data", (d) => process.stderr.write(`[${tag} ERR] ${d}`));
    ch.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${tag} exited with ${code}`))));
  });

const gate1Promise = spawnWorker(["--worker-gate1"], "gate1");
const shardPromises = Array.from({ length: nWorkers }, (_, idx) =>
  spawnWorker(["--worker-shard", String(idx), String(nWorkers)], `shard-${idx}`),
);

// Meanwhile parent executes Gate 1A, Gate 1C, Live Controls, Cross-Date, Multi-Depth, Fixed92, Mixtures, Blind Open-Set & Tails!
// --- GATE 1A: Mathematical & Contract Invariants ---
console.log("\n=== RUNNING GATE 1A: MATHEMATICAL & CONTRACT INVARIANTS ===");
const gate1aChecks: Array<{ name: string; pass: boolean; detail: string }> = [];
{
  const BLK: [number, number, number] = [0, 0, 0];
  const RED: [number, number, number] = [255, 0, 0];
  const mkC = (rgbs: [number, number, number][]) =>
    summarizeReferenceCell({ rgb: rgbs, syntaxCounts: {}, nTotal: rgbs.length, nValid: rgbs.length });

  // 1A.0: Raw 9-stat parity vs independent naive O(N^2) kernel evaluation (< 1e-11)
  const mP0 = library.models.find((m) => !m.agentEnrollment && KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 6))!;
  const mP1 = library.models.find((m) => !m.agentEnrollment && m.id !== mP0.id && KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 6))!;
  const qP: Record<string, CellSummary> = {}, rP: Record<string, CellSummary> = {};
  for (const k of KEYS) { qP[k] = mkC(mP0.cells[k].rgb.slice(0, 3)); rP[k] = mkC(mP1.cells[k].rgb.slice(0, 6)); }
  const evProdP = standardScoreEvidence(qP, rP, "standard60-v13", { seed: 20261229 });
  const dCandP = diagnose(qP, rP, { seed: 20261229 });
  assert(evProdP.version === "standard60-v13");
  const prodCandExact =
    evProdP.pNumerator === dCandP.pNumerator &&
    evProdP.pDenominator === dCandP.pDenominator &&
    Math.abs(evProdP.truncScore - dCandP.truncScore) < 1e-12 &&
    evProdP.groupP.every((g, gi) => Math.abs(g - dCandP.groupP[gi]) < 1e-12);
  gate1aChecks.push({ name: "prod_candidate_exact_parity", pass: prodCandExact, detail: `${evProdP.pNumerator}/${evProdP.pDenominator}` });

  // 1A.1: 19-black-1-cell (3v6, 3R/0R) exact 1/84 across all 20 cell positions + analytical super-uniformity
  let exact20 = 0;
  let maxAnalyticalExc = -Infinity;
  const nCk = (n: number, k: number) => { let r = 1; for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - i + 1)) / i; return r; };
  const binP = (n: number, k: number, p: number) => nCk(n, k) * p ** k * (1 - p) ** (n - k);
  for (const targetKey of STANDARD_KEYS) {
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      q[k] = k === targetKey ? mkC([RED, RED, RED]) : mkC([BLK, BLK, BLK]);
      r[k] = mkC([BLK, BLK, BLK, BLK, BLK, BLK]);
    }
    const ev = standardScoreEvidence(q, r, "standard60-v13");
    assert(ev.version === "standard60-v13");
    if (ev.method === "exact-histogram" && ev.pNumerator === "1" && ev.pDenominator === "84") exact20++;
    const dist: Array<{ prob: number; p: number }> = [];
    for (let qr = 0; qr <= 3; qr++) {
      for (let rr = 0; rr <= 6; rr++) {
        const prob = binP(3, qr, 1 / 3) * binP(6, rr, 1 / 3);
        const qq = { ...q, [targetKey]: mkC([...Array(qr).fill(RED), ...Array(3 - qr).fill(BLK)]) };
        const rrMap = { ...r, [targetKey]: mkC([...Array(rr).fill(RED), ...Array(6 - rr).fill(BLK)]) };
        const e2 = standardScoreEvidence(qq, rrMap, "standard60-v13");
        assert(e2.version === "standard60-v13");
        dist.push({ prob, p: e2.omnibusP });
      }
    }
    for (const a of [...new Set(dist.map((x) => x.p))]) {
      let pr = 0;
      for (const x of dist) if (x.p <= a + 1e-12) pr += x.prob;
      maxAnalyticalExc = Math.max(maxAnalyticalExc, pr - a);
    }
  }
  gate1aChecks.push({ name: "counterexample_20cells_exact_1_84", pass: exact20 === 20, detail: `${exact20}/20` });
  gate1aChecks.push({ name: "counterexample_superuniform", pass: maxAnalyticalExc <= 1e-12, detail: `maxExc=${maxAnalyticalExc.toExponential(2)}` });

  // 1A.2: Non-standard key filtering (15 standard + 1 unknown|en => pairedCells=15, ceiling=84, ded=0)
  const q15: Record<string, CellSummary> = {}, r15: Record<string, CellSummary> = {};
  for (let i = 0; i < 15; i++) { q15[STANDARD_KEYS[i]] = mkC([BLK, BLK, BLK]); r15[STANDARD_KEYS[i]] = mkC([BLK, BLK, BLK]); }
  q15["unknown|en"] = mkC([RED, RED, RED]); r15["unknown|en"] = mkC([BLK, BLK, BLK]);
  const ev15 = standardScoreEvidence(q15, r15, "standard60-v13");
  assert(ev15.version === "standard60-v13");
  const ok15 = ev15.pairedCells === 15 && ev15.ceiling === 84 && ev15.reason === "coverage" && ev15.permutations === 0 && standardScoreDeduction(95, 0, ev15) === 0;
  gate1aChecks.push({ name: "nonstandard_key_filtering_15plus1", pass: ok15, detail: `paired=${ev15.pairedCells},ceil=${ev15.ceiling}` });

  // 1A.3: Channel-penalty contract assertions (Codex Sec 9.2)
  const fakeFull = (num: string, den: string, paired = 20, ceiling = 100) => ({
    paired, meanExcess: 0, ceiling, reason: paired < 16 ? ("coverage" as const) : ("color" as const),
    method: "exact-histogram" as const, seed: null, permutations: 0,
    pNumerator: num, pDenominator: den, omnibusP: Number(num) / Number(den), truncScore: 0, groupP: [1, 1, 1] as [number, number, number],
  });
  const c1 = scoreCandidate(95, 8, fakeFull("1", "1", 20, 100)) === 95;
  const c2 = scoreCandidate(95, 8, fakeFull("1", "4000", 20, 100)) === 89;
  const c3 = scoreCandidate(90, 8, fakeFull("1", "4000", 15, 84)) === 76;
  const c4 = scoreCandidate(72, 10, fakeFull("1", "4000", 20, 100)) === 70;
  gate1aChecks.push({ name: "channel_penalty_contract_4cases", pass: c1 && c2 && c3 && c4, detail: `${c1},${c2},${c3},${c4}` });

  // 1A.4: applySignatureCheckToReport zero-repermutation replay idempotence
  const pureBlackSamples = mkSamplesFromCells(Object.fromEntries(KEYS.map((k) => [k, { rgb: [BLK, BLK, BLK] }])), [0, 1, 2]);
  const blackModel = samplesToReferenceModel(pureBlackSamples, { id: "synthetic/black", isCustom: false });
  const blackLib: ReferenceLibraryData = { version: "g1a", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [blackModel] };
  const baseRep = await verifyEndpoint({ library: blackLib, samples: pureBlackSamples, thresholds, claimedModel: "synthetic/black", plannedCalls: 60, stage: "stage1", standardScorePolicy: "standard60-v13", standardScoreSeed: 42 });
  let sigOk = true;
  for (const status of ["verified_strict", "forged_uuid_signature", "ignored_by_proxy"] as const) {
    const sig = { status } as ThinkingSignatureCheckResult;
    const directRep = await verifyEndpoint({ library: blackLib, samples: pureBlackSamples, thresholds, claimedModel: "synthetic/black", plannedCalls: 60, stage: "stage1", standardScorePolicy: "standard60-v13", standardScoreSeed: 42, signatureCheck: sig });
    const replayed = applySignatureCheckToReport(JSON.parse(JSON.stringify(baseRep)), sig);
    const replayed2 = applySignatureCheckToReport(JSON.parse(JSON.stringify(replayed)), sig);
    if (replayed.matchScore !== directRep.matchScore || JSON.stringify(replayed) !== JSON.stringify(replayed2)) sigOk = false;
    if (status === "ignored_by_proxy" && replayed.matchScore !== 95) sigOk = false;
  }
  gate1aChecks.push({ name: "signature_replay_idempotence_and_95", pass: sigOk, detail: `ok=${sigOk}` });

  // 1A.5: Symmetry Q<->R & draw-order invariance with explicit seed
  const mA = library.models.find((m) => !m.agentEnrollment && KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 6))!;
  const mB = library.models.find((m) => !m.agentEnrollment && m.id !== mA.id && KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 6))!;
  const qSym: Record<string, CellSummary> = {}, rSym: Record<string, CellSummary> = {}, qRev: Record<string, CellSummary> = {};
  for (const k of KEYS) {
    qSym[k] = mkC(mA.cells[k].rgb.slice(0, 3));
    qRev[k] = mkC([...mA.cells[k].rgb.slice(0, 3)].reverse());
    rSym[k] = mkC(mB.cells[k].rgb.slice(0, 3));
  }
  const eQR = standardScoreEvidence(qSym, rSym, "standard60-v13", { seed: 777 });
  const eRQ = standardScoreEvidence(rSym, qSym, "standard60-v13", { seed: 777 });
  const eRev = standardScoreEvidence(qRev, rSym, "standard60-v13", { seed: 777 });
  assert(eQR.version === "standard60-v13" && eRQ.version === "standard60-v13" && eRev.version === "standard60-v13");
  const symOk = eQR.pNumerator === eRQ.pNumerator && eQR.pDenominator === eRQ.pDenominator && eQR.pNumerator === eRev.pNumerator && eQR.pDenominator === eRev.pDenominator;
  gate1aChecks.push({ name: "symmetry_and_draw_order_invariance", pass: symOk, detail: `${eQR.pNumerator}/${eQR.pDenominator}` });

  for (const c of gate1aChecks) console.log(`  [Gate 1A] ${c.name}: ${c.pass ? "PASS" : "FAIL"} (${c.detail})`);
}

// --- GATE 1C: MC Stability (vs B=9999) & Runtime (3v3, 3v20, 3v50 U=1060) ---
console.log("\n=== RUNNING GATE 1C: MC STABILITY (300 PANELS vs B=9999) & RUNTIME ===");
const gate1cRows: Record<string, string | number>[] = [];
let g1cMae = 0, g1cDiff2Pct = 0, g1cBnd1Pct = 0, g1cFlip90Pct = 0;
let g1cD3Ms = 0, g1cD20Ms = 0, g1cD50Ms = 0;
{
  const PAL6: [number, number, number][] = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255]];
  let stRng = 2026999;
  const rInt = (n: number) => { stRng = (Math.imul(stRng, 1664525) + 1013904223) >>> 0; return Math.floor((stRng / 4294967296) * n); };
  const N = 300;
  let mae = 0, diff2 = 0, bnd1 = 0, flip90 = 0;
  for (let t = 0; t < N; t++) {
    const isH1 = t >= 200;
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      q[k] = summarizeReferenceCell({ rgb: Array.from({ length: 3 }, () => (isH1 && rInt(10) < 2 ? PAL6[1] : PAL6[rInt(6)])), syntaxCounts: {}, nTotal: 3, nValid: 3 });
      r[k] = summarizeReferenceCell({ rgb: Array.from({ length: 6 }, () => PAL6[rInt(6)]), syntaxCounts: {}, nTotal: 6, nValid: 6 });
    }
    const ref = diagnose(q, r, { seed: 700000 + t, permutations: 9999 });
    const v13 = standardScoreEvidence(q, r, "standard60-v13", { seed: 100000 + t });
    assert(v13.version === "standard60-v13");
    const dRef = nominalDeductionC2(ref.pNumerator, ref.pDenominator);
    const d = nominalDeductionC2(v13.pNumerator, v13.pDenominator);
    const diff = Math.abs(d - dRef);
    mae += diff;
    if (diff >= 2) diff2++;
    if ((d > 0) !== (dRef > 0)) bnd1++;
    if ((92 - d >= 90) !== (92 - dRef >= 90)) flip90++;
  }
  g1cMae = mae / N;
  g1cDiff2Pct = (100 * diff2) / N;
  g1cBnd1Pct = (100 * bnd1) / N;
  g1cFlip90Pct = (100 * flip90) / N;
  gate1cRows.push({ metric: "mc_stability_vs_9999", n: N, mae: Number(g1cMae.toFixed(4)), diff2Pct: Number(g1cDiff2Pct.toFixed(2)), bnd1Pct: Number(g1cBnd1Pct.toFixed(2)), flip90Pct: Number(g1cFlip90Pct.toFixed(2)), medMs: "", p95Ms: "" });

  const buildUniq = (dR: number, seed: number) => {
    let s = seed >>> 0;
    const ri = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 4294967296) * n); };
    let cid = 0;
    const nxt = (): [number, number, number] => { const id = cid++; return [(id * 37) % 256, (Math.floor(id / 7) * 53 + 17) % 256, (Math.floor(id / 49) * 71 + 41) % 256]; };
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      const pool = Array.from({ length: 3 + dR }, () => nxt());
      for (let i = pool.length - 1; i > 0; i--) { const j = ri(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      q[k] = summarizeReferenceCell({ rgb: pool.slice(0, 3), syntaxCounts: {}, nTotal: 3, nValid: 3 });
      r[k] = summarizeReferenceCell({ rgb: pool.slice(3), syntaxCounts: {}, nTotal: dR, nValid: dR });
    }
    return { q, r };
  };
  for (const [label, dR] of [["runtime_d3_U120", 3], ["runtime_d20_U460", 20], ["runtime_d50_U1060", 50]] as const) {
    const times: number[] = [];
    for (let i = 0; i < 11; i++) {
      const { q, r } = buildUniq(dR, 5000 + dR * 10 + i);
      const t0 = performance.now();
      standardScoreEvidence(q, r, "standard60-v13", { seed: 100 + i });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const med = times[5], p95 = times[10];
    if (dR === 3) g1cD3Ms = med;
    if (dR === 20) g1cD20Ms = med;
    if (dR === 50) g1cD50Ms = med;
    gate1cRows.push({ metric: label, n: 11, mae: "", diff2Pct: "", bnd1Pct: "", flip90Pct: "", medMs: Number(med.toFixed(2)), p95Ms: Number(p95.toFixed(2)) });
  }
  writeBoth("gate1c", gate1cRows);
  console.log(`  MC Stability: MAE=${g1cMae.toFixed(4)}, >=2pt=${g1cDiff2Pct.toFixed(2)}%, Bnd1=${g1cBnd1Pct.toFixed(2)}%, Flip90=${g1cFlip90Pct.toFixed(2)}%`);
  console.log(`  Runtime med: d3=${g1cD3Ms.toFixed(2)}ms, d20(U=460)=${g1cD20Ms.toFixed(2)}ms, d50(U=1060)=${g1cD50Ms.toFixed(2)}ms`);
}

// --- LIVE CONTROLS, CROSS-DATE, MULTI-DEPTH, FIXED92, MIXTURES, BLIND OPEN-SET & TAILS ---
let e2eChecked = 0;
function makeCompareFast(studyTag: string, foldTag: string, masterSeed = MASTER_SEED) {
  return async (opts: VerifyOptions) => {
    const seed = deriveSeed(masterSeed, `${studyTag}|${foldTag}|${opts.claimedModel}|${opts.samples[0]?.raw_text}|${opts.samples[19]?.raw_text}`);
    const rep13 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v13", standardScoreSeed: seed });
    const ev13 = rep13.scoreBreakdown?.standardScore;
    const ch = rep13.scoreBreakdown?.channelPenaltyApplied ?? 0;
    if (ev13 && ev13.ceiling < 100) {
      const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      const before = leg.matchScore;
      const cap = Math.min(before, ev13.ceiling - ch);
      assert.equal(rep13.matchScore, cap);
      return { legacy: leg, result: { before, after: cap, v5: cap, v11: cap, v12: cap, v13: rep13.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown, paired: ev13.pairedCells, excess: ev13.meanExcess, cap: ev13.ceiling, channel: ch } };
    }
    const delta13 = rep13.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
    const before = rep13.matchScore - delta13;
    let leg: VerificationReport = rep13;
    if (e2eChecked < 30 && ev13) {
      leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      assert.equal(leg.matchScore, before);
      assert.equal(leg.verdict, rep13.verdict);
      const sig = { status: "verified_strict" } as ThinkingSignatureCheckResult;
      const replayed = applySignatureCheckToReport(JSON.parse(JSON.stringify(rep13)), sig);
      const direct = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v13", standardScoreSeed: seed, signatureCheck: sig });
      assert.deepEqual(replayed, direct);
      e2eChecked++;
    }
    if (!ev13) {
      return { legacy: leg, result: { before, after: before, v5: before, v11: before, v12: before, v13: before, verdict: rep13.verdict, scored: !!rep13.scoreBreakdown, paired: null, excess: null, cap: null, channel: ch } };
    }
    const c = rep13.claimedModelResolved!;
    const model = opts.library!.models.find((m) => m.id === c.modelId)!;
    const stored = c.reasoningProfile === "cot_low" && model.cotCells ? model.cotCells : model.cells;
    const q = groupSamplesByCell(opts.samples);
    const r = Object.fromEntries(Object.keys(q).filter((k) => stored[k]).map((k) => [k, summarizeReferenceCell(stored[k])]));
    const v13Check = scoreV13(before, ch, q, r, seed, true);
    assert.equal(v13Check, rep13.matchScore);
    return {
      legacy: leg,
      result: {
        before,
        after: before,
        v5: scoreOther("standard60-v5", before, ch, q, r),
        v11: scoreOther("standard60-v11", before, ch, q, r),
        v12: scoreOther("standard60-v12", before, ch, q, r),
        v13: rep13.matchScore,
        verdict: rep13.verdict,
        scored: !!rep13.scoreBreakdown,
        paired: ev13.pairedCells,
        excess: ev13.meanExcess,
        cap: ev13.ceiling,
        channel: ch,
      },
    };
  };
}

function windowToEvalRow(w: Window): EvalRow {
  const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v11: x.v11, v12: x.v12, v13: x.v13 });
  return {
    study: w.study,
    fold: w.fold,
    route: w.route,
    same: w.same && w.same.scored ? toV(w.same) : null,
    candidates: w.candidates.map((c) => ({ claim: c.claim, open: toV(c.open), full: c.full ? toV(c.full) : undefined })),
  };
}

console.log("\n=== RUNNING LIVE CONTROLS, CROSS-DATE, DEPTH, FIXED92, MIXTURES & BLIND OPEN-SET/TAILS ===");
const ctrlRows: EvalRow[] = [];
const s1RobRows: Array<{ study: string; fold: string; route: string; kind: "same"; claim: string; legacy: number; v5: number; seeds: number[] }> = [];

const runCtrlFold = async (study: string, fold: string, libObj: ReferenceLibraryData, queries: Map<string, ProbeSample[]>) => {
  const batch = await evaluate({ study, fold, library: libObj, queries }, thresholds, new Set(), makeCompareFast(study, fold) as any);
  for (const w of batch) ctrlRows.push(windowToEvalRow(w));
  if (study === "S1") {
    for (const [route, rows] of queries) {
      const samples = asWindow(rows);
      const claim = identity(route);
      const leg = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      const v5r = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v5" });
      const sVals: number[] = [];
      for (const ms of ROBUST_SEEDS) {
        const sd = deriveSeed(ms, `S1|${fold}|${claim}|${samples[0]?.raw_text}|${samples[19]?.raw_text}`);
        const r13 = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v13", standardScoreSeed: sd });
        sVals.push(r13.matchScore);
      }
      s1RobRows.push({ study: "S1", fold, route, kind: "same", claim, legacy: leg.matchScore, v5: v5r.matchScore, seeds: sVals });
    }
  }
};

for (const f of transfers(root, {})) await runCtrlFold(f.study, f.fold, f.library, f.queries);
const gates = loadGateways(root, {});
const s1Ref6Lib: ReferenceLibraryData = {
  models: [...gates.cf].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })),
  modelCount: gates.cf.size, version: "s1-depth6", protocol: "rgb100", generatedAt: "",
};
for (const reps of natural) {
  await runCtrlFold("S1_d6", reps.join(""), s1Ref6Lib, new Map([...gates.or].map(([id, rows]) => [id, partition(rows, reps, 60).ref])));
}
const s2Pairs60 = [...deploymentPairs(root, {})].filter((x) => x.budget === 60);
for (const { refs, pair } of sixDrawReferences(s2Pairs60)) {
  const lib6: ReferenceLibraryData = {
    models: [...refs].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })),
    modelCount: refs.size, version: "s2-depth6", protocol: "rgb100", generatedAt: "",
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

// Cross-date October -> November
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

// Multi-depth (2/3/6/9/12 on 10 >=15-rep models)
const directModels = library.models.filter((m) => !m.agentEnrollment);
const deepModels = directModels.filter((m) => KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 15));
const depthTable: Record<string, string | number>[] = [];
for (const depth of [2, 3, 6, 9, 12]) {
  const drop = { v5: 0, v11: 0, v12: 0, v13: 0 };
  const n90 = { legacy: 0, v5: 0, v11: 0, v12: 0, v13: 0 };
  let total = 0, w5 = 0, w11 = 0, w12 = 0, w13 = 0, wN = 0;
  for (let i = 0; i < 15; i += 3) {
    const qIdx = [i, i + 1, i + 2];
    const rIdx = Array.from({ length: 15 }, (_, k) => k).filter((k) => !qIdx.includes(k)).slice(0, depth);
    const dLib: ReferenceLibraryData = {
      version: "depth", generatedAt: "", protocol: "rgb100", modelCount: deepModels.length,
      models: deepModels.map((m) => samplesToReferenceModel(mkSamplesFromCells(m.cells, rIdx), { id: m.id, isCustom: false })),
    };
    for (const m of deepModels) {
      const q = mkSamplesFromCells(m.cells, qIdx);
      const qCells = groupSamplesByCell(q);
      const sd = deriveSeed(MASTER_SEED, `depth|${depth}|${i}|${m.id}`);
      const repLeg = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      const rep5 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v5" });
      const rep11 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v11" });
      const rep12 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v12" });
      const rep13 = await verifyEndpoint({ samples: q, claimedModel: m.id, library: dLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v13", standardScoreSeed: sd });
      total++;
      if (repLeg.matchScore >= 90) n90.legacy++;
      if (rep5.matchScore >= 90) n90.v5++;
      if (rep11.matchScore >= 90) n90.v11++;
      if (rep12.matchScore >= 90) n90.v12++;
      if (rep13.matchScore >= 90) n90.v13++;
      drop.v5 += repLeg.matchScore - rep5.matchScore;
      drop.v11 += repLeg.matchScore - rep11.matchScore;
      drop.v12 += repLeg.matchScore - rep12.matchScore;
      drop.v13 += repLeg.matchScore - rep13.matchScore;
      for (const other of dLib.models) {
        if (other.id === m.id) continue;
        const rCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(other.cells[k])]));
        w5 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v5"));
        w11 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v11"));
        w12 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v12"));
        w13 += standardScoreDeduction(92, 0, standardScoreEvidence(qCells, rCells, "standard60-v13", { seed: deriveSeed(MASTER_SEED, `depthw|${depth}|${i}|${m.id}|${other.id}`) }));
        wN++;
      }
    }
  }
  depthTable.push({
    depth, same: total, legacy90: n90.legacy, v5_90: n90.v5, v11_90: n90.v11, v12_90: n90.v12, v13_90: n90.v13,
    drop5: Number((drop.v5 / total).toFixed(4)), drop11: Number((drop.v11 / total).toFixed(4)),
    drop12: Number((drop.v12 / total).toFixed(4)), drop13: Number((drop.v13 / total).toFixed(4)),
    wrong92Drop5: Number((w5 / wN).toFixed(4)), wrong92Drop11: Number((w11 / wN).toFixed(4)),
    wrong92Drop12: Number((w12 / wN).toFixed(4)), wrong92Drop13: Number((w13 / wN).toFixed(4)),
  });
}
writeBoth("depth", depthTable);

// Fixed-score=92 acid test
const fixed92Rows: Record<string, string | number>[] = [];
{
  const runAcid = (study: string, corpus: Corpus, start: number, end: number, cases: Array<{ label: string; a: string; b: string }>) => {
    const acc = new Map<string, { n: number; v5: number; v11: number; v12: number; v13: number }>();
    for (const fl of resample(corpus, start, end)) {
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, rows] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(rows)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const c of cases) {
        const qa = qMap.get(c.a), rb = rMap.get(identity(c.b));
        if (!qa || !rb) continue;
        const cur = acc.get(c.label) ?? { n: 0, v5: 0, v11: 0, v12: 0, v13: 0 };
        cur.n++;
        cur.v5 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v5"));
        cur.v11 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v11"));
        cur.v12 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v12"));
        cur.v13 += standardScoreDeduction(92, 0, standardScoreEvidence(qa, rb, "standard60-v13", { seed: deriveSeed(MASTER_SEED, `acid|${study}|${fl.fold}|${c.label}`) }));
        acc.set(c.label, cur);
      }
    }
    for (const [label, s] of acc) {
      fixed92Rows.push({
        study, case: label, n: s.n,
        v5: Number((s.v5 / s.n).toFixed(3)), v11: Number((s.v11 / s.n).toFixed(3)),
        v12: Number((s.v12 / s.n).toFixed(3)), v13: Number((s.v13 / s.n).toFixed(3)),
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

// Round 26B/27 silent mixtures (seeds 870-872 S6a & 430-432 Rebuilt)
const mixtureRows: Record<string, string | number>[] = [];
for (const [study, corpus, start] of [["s6a", s6Routes, 870], ["rebuilt", rebuilt, 430]] as const) {
  const acc = new Map<string, { n: number; legMatch: number; leg90: number; v5_90: number; v11_90: number; v12_90: number; v13_90: number; leg85: number; v5_85: number; v11_85: number; v12_85: number; v13_85: number; drop5: number; drop11: number; drop12: number; drop13: number }>();
  for (const fl of resample(corpus, start, start + 3)) {
    const rMap = new Map<string, Record<string, CellSummary>>();
    for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
    for (const mx of mixtures({ ...fl, study })) {
      const claim = identity(mx.route);
      const repLeg = await verifyEndpoint({ samples: mx.samples, claimedModel: claim, library: fl.library, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      const cur = acc.get(mx.side) ?? { n: 0, legMatch: 0, leg90: 0, v5_90: 0, v11_90: 0, v12_90: 0, v13_90: 0, leg85: 0, v5_85: 0, v11_85: 0, v12_85: 0, v13_85: 0, drop5: 0, drop11: 0, drop12: 0, drop13: 0 };
      cur.n++;
      const ch = repLeg.scoreBreakdown?.channelPenaltyApplied ?? 0;
      let sc5 = repLeg.matchScore, sc11 = repLeg.matchScore, sc12 = repLeg.matchScore, sc13 = repLeg.matchScore;
      if (repLeg.verdict === "match") {
        cur.legMatch++;
        const qCells = groupSamplesByCell(mx.samples), rCells = rMap.get(claim)!;
        sc5 = scoreOther("standard60-v5", repLeg.matchScore, ch, qCells, rCells);
        sc11 = scoreOther("standard60-v11", repLeg.matchScore, ch, qCells, rCells);
        sc12 = scoreOther("standard60-v12", repLeg.matchScore, ch, qCells, rCells);
        sc13 = scoreV13(repLeg.matchScore, ch, qCells, rCells, deriveSeed(MASTER_SEED, `mix|${study}|${fl.fold}|${mx.route}|${mx.side}`));
      }
      if (repLeg.matchScore >= 90) cur.leg90++;
      if (sc5 >= 90) cur.v5_90++;
      if (sc11 >= 90) cur.v11_90++;
      if (sc12 >= 90) cur.v12_90++;
      if (sc13 >= 90) cur.v13_90++;
      if (repLeg.matchScore >= 85) cur.leg85++;
      if (sc5 >= 85) cur.v5_85++;
      if (sc11 >= 85) cur.v11_85++;
      if (sc12 >= 85) cur.v12_85++;
      if (sc13 >= 85) cur.v13_85++;
      cur.drop5 += repLeg.matchScore - sc5;
      cur.drop11 += repLeg.matchScore - sc11;
      cur.drop12 += repLeg.matchScore - sc12;
      cur.drop13 += repLeg.matchScore - sc13;
      acc.set(mx.side, cur);
    }
  }
  for (const [side, s] of acc) {
    mixtureRows.push({
      study, side, n: s.n, legMatch: s.legMatch,
      leg90: s.leg90, v5_90: s.v5_90, v11_90: s.v11_90, v12_90: s.v12_90, v13_90: s.v13_90,
      leg85: s.leg85, v5_85: s.v5_85, v11_85: s.v11_85, v12_85: s.v12_85, v13_85: s.v13_85,
      meanDrop5: Number((s.drop5 / Math.max(1, s.legMatch)).toFixed(3)),
      meanDrop11: Number((s.drop11 / Math.max(1, s.legMatch)).toFixed(3)),
      meanDrop12: Number((s.drop12 / Math.max(1, s.legMatch)).toFixed(3)),
      meanDrop13: Number((s.drop13 / Math.max(1, s.legMatch)).toFixed(3)),
    });
  }
}
writeBoth("mixtures", mixtureRows);

// Local Blind Holdout Part B & C: 22 pure-new open-set negatives + 6 untouched m.cells[6:9] tail models
const blindOpenTailRows: Record<string, string | number>[] = [];
const rebuiltLib6: ReferenceLibraryData = {
  version: "rebuilt6", protocol: "rgb100", generatedAt: "", modelCount: rebuilt.size,
  models: [...rebuilt].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })),
};
const touchedIds = new Set([...rebuilt.keys(), ...rawS6.keys(), ...devRoutes.keys()].map(identity));
const openNewModels = directModels.filter((m) => {
  if (touchedIds.has(identity(m.id))) return false;
  const lens = KEYS.map((k) => m.cells[k]?.rgb.length ?? 0);
  return Math.min(...lens) >= 3 && Math.min(...lens) < 6;
});
console.log(`  Blind open-set pure-new models: ${openNewModels.length}`);
{
  const acc: Record<Method, { o90: number; o88: number; o85: number; drop: number }> = {
    legacy: { o90: 0, o88: 0, o85: 0, drop: 0 }, v5: { o90: 0, o88: 0, o85: 0, drop: 0 },
    v11: { o90: 0, o88: 0, o85: 0, drop: 0 }, v12: { o90: 0, o88: 0, o85: 0, drop: 0 }, v13: { o90: 0, o88: 0, o85: 0, drop: 0 },
  };
  let pairsEval = 0;
  for (const m of openNewModels) {
    const qS = mkSamplesFromCells(m.cells, [0, 1, 2]);
    const rank = await verifyEndpoint({ samples: qS, claimedModel: "", library: rebuiltLib6, thresholds, stage: "stage1", plannedCalls: 60, permutations: 0, topK: rebuiltLib6.modelCount });
    const qCells = groupSamplesByCell(qS);
    for (const c of rank.topCandidates) {
      if (c.modelId === identity(m.id)) continue;
      const leg = await verifyEndpoint({ samples: qS, claimedModel: c.modelId, library: rebuiltLib6, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      if (leg.matchScore < 80) continue;
      pairsEval++;
      const ch = leg.scoreBreakdown?.channelPenaltyApplied ?? 0;
      const refM = rebuiltLib6.models.find((x) => x.id === c.modelId)!;
      const rCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(refM.cells[k])]));
      const sc: ScoreVec = leg.verdict === "match"
        ? {
            legacy: leg.matchScore,
            v5: scoreOther("standard60-v5", leg.matchScore, ch, qCells, rCells),
            v11: scoreOther("standard60-v11", leg.matchScore, ch, qCells, rCells),
            v12: scoreOther("standard60-v12", leg.matchScore, ch, qCells, rCells),
            v13: scoreV13(leg.matchScore, ch, qCells, rCells, deriveSeed(MASTER_SEED, `blind_open|${m.id}|${c.modelId}`)),
          }
        : { legacy: leg.matchScore, v5: leg.matchScore, v11: leg.matchScore, v12: leg.matchScore, v13: leg.matchScore };
      for (const k of METHODS) {
        if (sc[k] >= 90) acc[k].o90++;
        if (sc[k] >= 88) acc[k].o88++;
        if (sc[k] >= 85) acc[k].o85++;
        acc[k].drop += leg.matchScore - sc[k];
      }
    }
  }
  for (const k of METHODS) {
    blindOpenTailRows.push({
      cohort: `blind_openset_${openNewModels.length}`, method: k, models: openNewModels.length, pairsGt80: pairsEval,
      same90: "", open90: acc[k].o90, open88: acc[k].o88, open85: acc[k].o85, meanDrop: Number((acc[k].drop / Math.max(1, pairsEval)).toFixed(3)),
    });
  }
}

// 6 Untouched m.cells[6:9] tail models vs m.cells[0:6]
const TAIL6_IDS = [
  "openai/gpt-6-luna",
  "deepseek/deepseek-v4-flash-0731",
  "openai/gpt-6.1-terra",
  "z-ai/glm-5.4",
  "qwen/qwen4-max",
  "openai/gpt-5.6-luna",
];
{
  const acc: Record<Method, { s90: number; o90: number; o88: number; o85: number; drop: number }> = {
    legacy: { s90: 0, o90: 0, o88: 0, o85: 0, drop: 0 }, v5: { s90: 0, o90: 0, o88: 0, o85: 0, drop: 0 },
    v11: { s90: 0, o90: 0, o88: 0, o85: 0, drop: 0 }, v12: { s90: 0, o90: 0, o88: 0, o85: 0, drop: 0 }, v13: { s90: 0, o90: 0, o88: 0, o85: 0, drop: 0 },
  };
  let foundTail = 0;
  for (const id of TAIL6_IDS) {
    const m = directModels.find((x) => x.id === id);
    if (!m || !KEYS.every((k) => (m.cells[k]?.rgb.length ?? 0) >= 9)) continue;
    foundTail++;
    const qS = mkSamplesFromCells(m.cells, [6, 7, 8]);
    const qCells = groupSamplesByCell(qS);
    const refM = rebuiltLib6.models.find((x) => x.id === identity(id))!;
    const rCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(refM.cells[k])]));
    const leg = await verifyEndpoint({ samples: qS, claimedModel: refM.id, library: rebuiltLib6, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
    const ch = leg.scoreBreakdown?.channelPenaltyApplied ?? 0;
    const sc: ScoreVec = leg.verdict === "match"
      ? {
          legacy: leg.matchScore,
          v5: scoreOther("standard60-v5", leg.matchScore, ch, qCells, rCells),
          v11: scoreOther("standard60-v11", leg.matchScore, ch, qCells, rCells),
          v12: scoreOther("standard60-v12", leg.matchScore, ch, qCells, rCells),
          v13: scoreV13(leg.matchScore, ch, qCells, rCells, deriveSeed(MASTER_SEED, `blind_tail|${id}|same`)),
        }
      : { legacy: leg.matchScore, v5: leg.matchScore, v11: leg.matchScore, v12: leg.matchScore, v13: leg.matchScore };
    for (const k of METHODS) {
      if (sc[k] >= 90) acc[k].s90++;
      acc[k].drop += leg.matchScore - sc[k];
    }
    // Check wrong claims among top candidates
    for (const c of leg.topCandidates.slice(0, 10)) {
      if (c.modelId === refM.id) continue;
      const wLeg = await verifyEndpoint({ samples: qS, claimedModel: c.modelId, library: rebuiltLib6, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
      if (wLeg.matchScore < 80) continue;
      const wCh = wLeg.scoreBreakdown?.channelPenaltyApplied ?? 0;
      const wRef = rebuiltLib6.models.find((x) => x.id === c.modelId)!;
      const wrCells = Object.fromEntries(KEYS.map((k) => [k, summarizeReferenceCell(wRef.cells[k])]));
      const wsc: ScoreVec = wLeg.verdict === "match"
        ? {
            legacy: wLeg.matchScore,
            v5: scoreOther("standard60-v5", wLeg.matchScore, wCh, qCells, wrCells),
            v11: scoreOther("standard60-v11", wLeg.matchScore, wCh, qCells, wrCells),
            v12: scoreOther("standard60-v12", wLeg.matchScore, wCh, qCells, wrCells),
            v13: scoreV13(wLeg.matchScore, wCh, qCells, wrCells, deriveSeed(MASTER_SEED, `blind_tail|${id}|${c.modelId}`)),
          }
        : { legacy: wLeg.matchScore, v5: wLeg.matchScore, v11: wLeg.matchScore, v12: wLeg.matchScore, v13: wLeg.matchScore };
      for (const k of METHODS) {
        if (wsc[k] >= 90) acc[k].o90++;
        if (wsc[k] >= 88) acc[k].o88++;
        if (wsc[k] >= 85) acc[k].o85++;
      }
    }
  }
  for (const k of METHODS) {
    blindOpenTailRows.push({
      cohort: `blind_tail_${foundTail}`, method: k, models: foundTail, pairsGt80: foundTail,
      same90: acc[k].s90, open90: acc[k].o90, open88: acc[k].o88, open85: acc[k].o85, meanDrop: Number((acc[k].drop / Math.max(1, foundTail)).toFixed(3)),
    });
  }
}
writeBoth("blind_openset_tail", blindOpenTailRows);

// Wait for Gate 1B + all shard workers!
console.log("\nWaiting for Gate 1B & shard workers to finish...");
await Promise.all([gate1Promise, ...shardPromises]);

// Aggregate worker outputs
const gate1Payload = JSON.parse(readFileSync(join(tmpDir, "gate1.json"), "utf8")) as {
  gate1Results: Gate1PolicySummary[];
  maxAllDepthEntDrift: number;
  rareSummary: Record<string, { trials: number; maxExcess: number; rates: Record<string, number>; holmPass: boolean }>;
};
writeBoth(
  "gate1",
  gate1Payload.gate1Results.map((r) => ({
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

const s6aR21: EvalRow[] = [], rebR21: EvalRow[] = [], s6aNew: EvalRow[] = [], rebNew: EvalRow[] = [];
const subset39Rows: EvalRow[] = [], subset123Rows: EvalRow[] = [], blindCotRows: EvalRow[] = [];
const allRobRows: Array<{ study: string; fold: string; route: string; kind: string; claim: string; legacy: number; v5: number; seeds: number[] }> = [...s1RobRows];
let totalWorkerParity = v13ParityCount;

for (let i = 0; i < nWorkers; i++) {
  const d = JSON.parse(readFileSync(join(tmpDir, `shard_${i}.json`), "utf8"));
  s6aR21.push(...d.s6aR21);
  rebR21.push(...d.rebR21);
  s6aNew.push(...d.s6aNew);
  rebNew.push(...d.rebNew);
  subset39Rows.push(...d.sub39Out);
  subset123Rows.push(...d.sub123Out);
  blindCotRows.push(...d.blindCotOut);
  allRobRows.push(...d.robOut);
  totalWorkerParity += d.parityCount;
}
rmSync(tmpDir, { recursive: true, force: true });

// Upgraded Study Summarizer (with true per-window R90, Lost90/Gained90, per-query I90, & identity cluster bootstrap!)
type RawStudyStats = {
  study: string;
  method: Method;
  windows: number;
  sameScored: number;
  low: number;
  same90: number;
  v5Same90: number;
  kept90: number;
  lost90: number;
  gained90: number;
  R90Pct: number;
  same90RatioPct: number;
  altered: number;
  open85: number;
  open88: number;
  open90: number;
  fullAbove90: number;
  queryInv90: number;
  I90Pct: number;
  both90N: number;
  both90Sum: number;
  both90Margin: number;
  both90PairMargin: number;
  covOpen: number;
  wiped: number;
  wiped10: number;
  lostHalfOrMore: number;
};

function summarizeStudy(study: string, rows: EvalRow[], covTarget?: number): RawStudyStats[] {
  const out: RawStudyStats[] = [];
  for (const m of METHODS) {
    let sameN = 0, low = 0, s90 = 0, v5S90 = 0, kept90 = 0, lost90 = 0, gained90 = 0, altered = 0;
    let o85 = 0, o88 = 0, o90 = 0, fAbv90 = 0, qInv90 = 0;
    let b90N = 0, b90Sum = 0;
    const b90ByPair = new Map<string, { n: number; sum: number }>();
    const oldRoute90 = new Map<string, number>(), newRoute90 = new Map<string, number>();
    const byFold = new Map<string, { same: number[]; open: number[] }>();

    for (const r of rows) {
      const fl = byFold.get(r.fold) ?? { same: [], open: [] };
      const sc = r.same?.[m];
      const leg = r.same?.legacy;
      const v5s = r.same?.v5;
      if (sc != null && leg != null && v5s != null) {
        sameN++;
        if (sc < 60) low++;
        if (sc >= 90) s90++;
        if (v5s >= 90) {
          v5S90++;
          if (sc >= 90) kept90++;
          else lost90++;
        } else if (sc >= 90) {
          gained90++;
        }
        if (sc < leg) altered++;
        if (leg >= 90) oldRoute90.set(r.route, (oldRoute90.get(r.route) ?? 0) + 1);
        if (sc >= 90) newRoute90.set(r.route, (newRoute90.get(r.route) ?? 0) + 1);
        fl.same.push(sc);
      }
      let maxWrongFull = -1;
      for (const c of r.candidates) {
        const osc = c.open[m];
        const fsc = c.full?.[m] ?? osc;
        fl.open.push(osc);
        if (osc >= 85) o85++;
        if (osc >= 88) o88++;
        if (osc >= 90) o90++;
        if (sc != null && c.full && fsc >= 90 && fsc > sc) fAbv90++;
        if (c.full && fsc > maxWrongFull) maxWrongFull = fsc;
        if (sc != null && leg != null && c.open.legacy >= 90 && leg >= 90) {
          const margin = (c.open.legacy - osc) - (leg - sc);
          b90N++; b90Sum += margin;
          const pk = [identity(r.route), identity(c.claim)].sort().join("|");
          const cur = b90ByPair.get(pk) ?? { n: 0, sum: 0 };
          cur.n++; cur.sum += margin; b90ByPair.set(pk, cur);
        }
      }
      if (sc != null && maxWrongFull >= 90 && maxWrongFull > sc) qInv90++;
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
        const above = same.filter((x) => x > cut).length;
        const at = same.filter((x) => x === cut).length;
        const frac = at > 0 ? Math.max(0, Math.min(1, (covTarget - above) / at)) : 0;
        covVal += open.filter((x) => x > cut).length + frac * open.filter((x) => x === cut).length;
      }
      covVal /= byFold.size;
    }
    const pairWeighted = b90ByPair.size > 0 ? [...b90ByPair.values()].reduce((s, x) => s + x.sum / x.n, 0) / b90ByPair.size : 0;
    out.push({
      study, method: m, windows: rows.length, sameScored: sameN, low, same90: s90, v5Same90: v5S90,
      kept90, lost90, gained90,
      R90Pct: v5S90 > 0 ? (100 * kept90) / v5S90 : 100,
      same90RatioPct: v5S90 > 0 ? (100 * s90) / v5S90 : 100,
      altered, open85: o85, open88: o88, open90: o90, fullAbove90: fAbv90, queryInv90: qInv90,
      I90Pct: sameN > 0 ? (100 * qInv90) / sameN : 0,
      both90N: b90N, both90Sum: b90Sum,
      both90Margin: b90N > 0 ? b90Sum / b90N : 0,
      both90PairMargin: pairWeighted,
      covOpen: covTarget ? covVal : 0,
      wiped, wiped10, lostHalfOrMore: lostHalf,
    });
  }
  return out;
}

/** Identity-clustered bootstrap 95% CI (500 resamples by source identity!) for R90, dI90, dBoth90 */
function clusterBootstrapCI(rows: EvalRow[], bootB = 500) {
  const byId = new Map<string, EvalRow[]>();
  for (const r of rows) {
    const id = identity(r.route);
    const arr = byId.get(id) ?? [];
    arr.push(r);
    byId.set(id, arr);
  }
  const ids = [...byId.keys()].sort();
  const clusterStats = ids.map((id) => {
    const sub = byId.get(id)!;
    let sameN = 0, v5S90 = 0, kept90 = 0, inv5 = 0, inv13 = 0, b90N = 0, b90Sum5 = 0, b90Sum13 = 0;
    for (const r of sub) {
      if (!r.same) continue;
      sameN++;
      if (r.same.v5 >= 90) { v5S90++; if (r.same.v13 >= 90) kept90++; }
      let max5 = -1, max13 = -1;
      for (const c of r.candidates) {
        if (c.full) { max5 = Math.max(max5, c.full.v5); max13 = Math.max(max13, c.full.v13); }
        if (c.open.legacy >= 90 && r.same.legacy >= 90) {
          b90N++;
          b90Sum5 += (c.open.legacy - c.open.v5) - (r.same.legacy - r.same.v5);
          b90Sum13 += (c.open.legacy - c.open.v13) - (r.same.legacy - r.same.v13);
        }
      }
      if (max5 >= 90 && max5 > r.same.v5) inv5++;
      if (max13 >= 90 && max13 > r.same.v13) inv13++;
    }
    return { sameN, v5S90, kept90, inv5, inv13, b90N, b90Sum5, b90Sum13 };
  });
  let bs = 20261229;
  const rInt = (n: number) => { bs = (Math.imul(bs, 1664525) + 1013904223) >>> 0; return Math.floor((bs / 4294967296) * n); };
  const r90s: number[] = [], dI90s: number[] = [], dB90s: number[] = [];
  for (let b = 0; b < bootB; b++) {
    let sameN = 0, v5S90 = 0, kept90 = 0, inv5 = 0, inv13 = 0, b90N = 0, b90Sum5 = 0, b90Sum13 = 0;
    for (let k = 0; k < clusterStats.length; k++) {
      const c = clusterStats[rInt(clusterStats.length)];
      sameN += c.sameN; v5S90 += c.v5S90; kept90 += c.kept90;
      inv5 += c.inv5; inv13 += c.inv13;
      b90N += c.b90N; b90Sum5 += c.b90Sum5; b90Sum13 += c.b90Sum13;
    }
    if (v5S90 > 0) r90s.push((100 * kept90) / v5S90);
    if (sameN > 0) dI90s.push((100 * (inv5 - inv13)) / sameN);
    if (b90N > 0) dB90s.push((b90Sum13 - b90Sum5) / b90N);
  }
  const ci = (arr: number[]) => {
    if (arr.length === 0) return "NA";
    arr.sort((a, b) => a - b);
    const lo = arr[Math.floor(arr.length * 0.025)], hi = arr[Math.floor(arr.length * 0.975)];
    return `[${lo.toFixed(3)}, ${hi.toFixed(3)}]`;
  };
  return { clusters: ids.length, R90_CI: ci(r90s), dI90Pct_CI: ci(dI90s), dBoth90_CI: ci(dB90s) };
}

const toCsvRow = (s: RawStudyStats): Record<string, string | number> => ({
  study: s.study, method: s.method, windows: s.windows, sameScored: s.sameScored, low: s.low,
  same90: s.same90, kept90: s.kept90, lost90: s.lost90, gained90: s.gained90,
  R90Pct: Number(s.R90Pct.toFixed(3)), same90RatioPct: Number(s.same90RatioPct.toFixed(3)),
  altered: s.altered, open85: s.open85, open88: s.open88, open90: s.open90,
  fullAbove90: s.fullAbove90, queryInv90: s.queryInv90, I90Pct: Number(s.I90Pct.toFixed(4)),
  both90N: s.both90N, both90Margin: Number(s.both90Margin.toFixed(4)), both90PairMargin: Number(s.both90PairMargin.toFixed(4)),
  covOpen: s.covOpen ? Number(s.covOpen.toFixed(5)) : "", wiped: s.wiped, wiped10: s.wiped10, lostHalfOrMore: s.lostHalfOrMore,
});

const rawSummary: RawStudyStats[] = [
  ...summarizeStudy("s6a_r21", s6aR21, 22),
  ...summarizeStudy("rebuilt_r21", rebR21, 38),
  ...summarizeStudy("s6a_r22_new", s6aNew, 22),
  ...summarizeStudy("rebuilt_r22_new", rebNew, 38),
  ...summarizeStudy("subset39", subset39Rows),
  ...summarizeStudy("subset123", subset123Rows),
  ...["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin"].flatMap((st) =>
    summarizeStudy(st, ctrlRows.filter((r) => r.study === st)),
  ),
];
writeBoth("summary", rawSummary.map(toCsvRow));

const rawDates = ["October_to_November_CF_d3", "October_to_November_OR_d3", "October_to_November_CF_d6", "October_to_November_OR_d6"].flatMap(
  (st) => summarizeStudy(st, dateRows.filter((r) => r.study === st)),
);
writeBoth("dates", rawDates.map(toCsvRow));

const foldSeed = (f: string) => Number(f.split("-")[0]);
const rawBlocks = [
  ...summarizeStudy("s6a_block1_670_769", s6aR21.filter((r) => foldSeed(r.fold) < 770), 22),
  ...summarizeStudy("s6a_block2_770_869", s6aR21.filter((r) => foldSeed(r.fold) >= 770), 22),
  ...summarizeStudy("s6a_block3_870_969", s6aNew, 22),
  ...summarizeStudy("rebuilt_block1_330_379", rebR21.filter((r) => foldSeed(r.fold) < 380), 38),
  ...summarizeStudy("rebuilt_block2_380_429", rebR21.filter((r) => foldSeed(r.fold) >= 380), 38),
  ...summarizeStudy("rebuilt_block3_430_479", rebNew, 38),
];
writeBoth("blocks", rawBlocks.map(toCsvRow));

const rawBlindCot = summarizeStudy("blind_cot77", blindCotRows, 24);
writeBoth("blind_cot", rawBlindCot.map(toCsvRow));

// 5-Master-Seed Robustness Table
const seedRobCsv: Record<string, string | number>[] = [];
for (const st of ["S1", "s6a_r22_new", "rebuilt_r22_new"]) {
  const sub = allRobRows.filter((r) => r.study === st);
  for (const kind of ["same", "cand"] as const) {
    const subK = sub.filter((r) => r.kind === kind);
    if (subK.length === 0) continue;
    let exactMatchAll5 = 0, flip90Any = 0, maxSpread2 = 0;
    const perSeed90 = ROBUST_SEEDS.map((_, si) => subK.filter((r) => r.seeds[si] >= 90).length);
    for (const r of subK) {
      const mn = Math.min(...r.seeds), mx = Math.max(...r.seeds);
      if (mn === mx) exactMatchAll5++;
      if (mx - mn >= 2) maxSpread2++;
      if (mn < 90 && mx >= 90) flip90Any++;
    }
    seedRobCsv.push({
      study: st, kind, n: subK.length,
      s0_90: perSeed90[0], s1_90: perSeed90[1], s2_90: perSeed90[2], s3_90: perSeed90[3], s4_90: perSeed90[4],
      all5ExactPct: Number(((100 * exactMatchAll5) / subK.length).toFixed(2)),
      spreadGe2Pct: Number(((100 * maxSpread2) / subK.length).toFixed(2)),
      flip90AnyPct: Number(((100 * flip90Any) / subK.length).toFixed(2)),
    });
  }
}
writeBoth("seed_robustness", seedRobCsv);

// =========================================================================
// FORMAL PRE-REGISTERED CHECKS (UNROUNDED / EXACT INTEGER CROSS-MULTIPLICATION!)
// =========================================================================
const findRaw = (arr: RawStudyStats[], study: string, m: Method) => arr.find((r) => r.study === study && r.method === m)!;
const g1v13 = gate1Payload.gate1Results.find((r) => r.policy === "standard60-v13")!;

const checks: Array<{ gate: string; study: string; check: string; pass: number; unroundedValue: number; relation: string; limit: number }> = [];
const chk = (gate: string, study: string, check: string, value: number, relation: "<" | "<=" | ">" | ">=" | "=", limit: number, exactBool?: boolean) => {
  const pass =
    exactBool !== undefined
      ? exactBool
      : relation === "<" ? value < limit
      : relation === "<=" ? value <= limit
      : relation === ">" ? value > limit
      : relation === ">=" ? value >= limit
      : value === limit;
  checks.push({ gate, study, check, pass: +pass, unroundedValue: value, relation, limit });
};

// Gate 1A (6 checks)
for (const c of gate1aChecks) chk("gate1a", "math_contract", c.name, +c.pass, "=", 1, c.pass);

// Gate 1B (11 official + 3 upgraded = 14 checks)
chk("gate1b", "synthetic", "self_penalized", g1v13.selfPenalized, "=", 0);
chk("gate1b", "synthetic", "self_reordered", g1v13.selfReorderedPenalized, "=", 0);
chk("gate1b", "synthetic", "unbalanced_18_3_max_drop", g1v13.unbalancedMaxDrop, "=", 0);
chk("gate1b", "synthetic", "iid_max_mean92", g1v13.iidMaxMean92, "<=", 0.35);
chk("gate1b", "synthetic", "iid_max_pos92_pct", g1v13.iidMaxPos92Pct, "<=", 15.0);
chk("gate1b", "synthetic", "iid_max_mean98", g1v13.iidMaxMean98, "<=", 0.35);
chk("gate1b", "synthetic", "iid_depth_drift92", g1v13.iidDepthDrift92, "<=", 0.15);
chk("gate1b", "synthetic", "iid_entropy_drift92", g1v13.iidEntropyDrift92, "<=", 0.15);
chk("gate1b", "synthetic", "iid_hole_drift92", g1v13.iidHoleDrift92, "<=", 0.10);
chk("gate1b", "synthetic", "e2e_narrow_3v3_95_pct", 100 * g1v13.e2eNarrow3v3Same95Ratio, ">=", 90.0);
chk("gate1b", "synthetic", "e2e_narrow_3v12_95_pct", 100 * g1v13.e2eNarrow3v12Same95Ratio, ">=", 90.0);
chk("gate1b", "synthetic", "all_depth_entropy_drift", gate1Payload.maxAllDepthEntDrift, "<=", 0.15);
chk("gate1b", "synthetic", "rare_99_1_holm_valid", +gate1Payload.rareSummary.rare_99_1.holmPass, "=", 1, gate1Payload.rareSummary.rare_99_1.holmPass);
chk("gate1b", "synthetic", "rare_95_5_holm_valid", +gate1Payload.rareSummary.rare_95_5.holmPass, "=", 1, gate1Payload.rareSummary.rare_95_5.holmPass);

// Gate 1C (6 checks)
chk("gate1c", "stability_speed", "mc_mae_le_008", g1cMae, "<=", 0.08);
chk("gate1c", "stability_speed", "mc_diff2_pct_le_05", g1cDiff2Pct, "<=", 0.5);
chk("gate1c", "stability_speed", "mc_bnd1_pct_le_10", g1cBnd1Pct, "<=", 1.0);
chk("gate1c", "stability_speed", "runtime_d3_le_30ms", g1cD3Ms, "<=", 30.0);
chk("gate1c", "stability_speed", "runtime_d20_le_35ms", g1cD20Ms, "<=", 35.0);
chk("gate1c", "stability_speed", "runtime_d50_le_50ms", g1cD50Ms, "<=", 50.0);

// Gate 2 Primary blocks (4 x 12 = 48 checks using exact integer / unrounded comparisons!)
for (const study of ["s6a_r21", "rebuilt_r21", "s6a_r22_new", "rebuilt_r22_new"] as const) {
  const leg = findRaw(rawSummary, study, "legacy");
  const v5 = findRaw(rawSummary, study, "v5");
  const v13 = findRaw(rawSummary, study, "v13");
  chk("gate2", study, "R90_true_intersection_ge_98pct", v13.R90Pct, ">=", 98.0, 100 * v13.kept90 >= 98 * v13.v5Same90);
  chk("gate2", study, "wiped_zero", v13.wiped, "=", 0);
  chk("gate2", study, "wiped10_zero", v13.wiped10, "=", 0);
  chk("gate2", study, "lostHalf_le_1", v13.lostHalfOrMore, "<=", 1);
  chk("gate2", study, "low_unchanged", v13.low, "<=", leg.low);
  chk("gate2", study, "open90_lt_v5", v13.open90, "<", v5.open90);
  chk("gate2", study, "open88_lt_v5", v13.open88, "<", v5.open88);
  chk("gate2", study, "open85_lt_v5", v13.open85, "<", v5.open85);
  chk("gate2", study, "fullAbove90_lt_v5", v13.fullAbove90, "<", v5.fullAbove90);
  chk("gate2", study, "I90_queryInv_le_v5", v13.queryInv90, "<=", v5.queryInv90);
  chk("gate2", study, "covOpen_lt_v5", v13.covOpen, "<", v5.covOpen);
  chk("gate2", study, "both90Margin_gt_v5", v13.both90Margin, ">", v5.both90Margin, v13.both90Sum * v5.both90N > v5.both90Sum * v13.both90N);
}

// Gate 2 Block consistency (6 checks)
for (const blk of ["s6a_block1_670_769", "s6a_block2_770_869", "s6a_block3_870_969", "rebuilt_block1_330_379", "rebuilt_block2_380_429", "rebuilt_block3_430_479"]) {
  chk("gate2", blk, "open85_lt_v5", findRaw(rawBlocks, blk, "v13").open85, "<", findRaw(rawBlocks, blk, "v5").open85);
}

// Gate 2 Controls (8 x 2 + 3 = 19 checks)
for (const st of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin", "subset39", "subset123"]) {
  const leg = findRaw(rawSummary, st, "legacy");
  const v5 = findRaw(rawSummary, st, "v5");
  const v13 = findRaw(rawSummary, st, "v13");
  chk("gate2", st, "low_unchanged", v13.low, "<=", leg.low);
  chk("gate2", st, "same90_retain_95pct", v13.same90, ">=", 0.95 * leg.same90, 100 * v13.same90 >= 95 * leg.same90);
  if (st === "builtin" || st === "subset39" || st === "subset123") {
    chk("gate2", st, "open85_le_v5", v13.open85, "<=", v5.open85);
  }
}

// Local Blind Holdout (12 checks: 9 on blind_cot77 + 2 on open-set + 1 on tail6)
{
  const bLeg = findRaw(rawBlindCot, "blind_cot77", "legacy");
  const bV5 = findRaw(rawBlindCot, "blind_cot77", "v5");
  const bV13 = findRaw(rawBlindCot, "blind_cot77", "v13");
  chk("blind_holdout", "blind_cot77", "R90_ge_98pct", bV13.R90Pct, ">=", 98.0, 100 * bV13.kept90 >= 98 * bV13.v5Same90);
  chk("blind_holdout", "blind_cot77", "wiped_zero", bV13.wiped, "=", 0);
  chk("blind_holdout", "blind_cot77", "low_unchanged", bV13.low, "<=", bLeg.low);
  chk("blind_holdout", "blind_cot77", "open90_le_v5", bV13.open90, "<=", bV5.open90);
  chk("blind_holdout", "blind_cot77", "open85_le_v5", bV13.open85, "<=", bV5.open85);
  chk("blind_holdout", "blind_cot77", "fullAbove90_le_v5", bV13.fullAbove90, "<=", bV5.fullAbove90);
  chk("blind_holdout", "blind_cot77", "I90_le_v5", bV13.queryInv90, "<=", bV5.queryInv90);
  chk("blind_holdout", "blind_cot77", "covOpen_le_v5", bV13.covOpen, "<=", bV5.covOpen);
  chk("blind_holdout", "blind_cot77", "both90Margin_ge_v5", bV13.both90Margin, ">=", bV5.both90Margin, bV13.both90Sum * bV5.both90N >= bV5.both90Sum * bV13.both90N);

  const openV5 = blindOpenTailRows.find((r) => String(r.cohort).startsWith("blind_openset") && r.method === "v5")!;
  const openV13 = blindOpenTailRows.find((r) => String(r.cohort).startsWith("blind_openset") && r.method === "v13")!;
  chk("blind_holdout", "blind_openset", "open90_le_v5", Number(openV13.open90), "<=", Number(openV5.open90));
  chk("blind_holdout", "blind_openset", "open85_le_v5", Number(openV13.open85), "<=", Number(openV5.open85));

  const tailV5 = blindOpenTailRows.find((r) => String(r.cohort).startsWith("blind_tail") && r.method === "v5")!;
  const tailV13 = blindOpenTailRows.find((r) => String(r.cohort).startsWith("blind_tail") && r.method === "v13")!;
  chk("blind_holdout", "blind_tail6", "same90_ge_v5", Number(tailV13.same90), ">=", Number(tailV5.same90));
}

writeBoth("checks", checks);

// Print compact summary & cluster bootstrap CIs
console.log(`\n=== PARITY & E2E VERIFICATION ===`);
console.log(`  prod standardScore.ts === frozen candidate.ts checks: ${totalWorkerParity} (100% exact) | live E2E + sig replay checks: ${e2eChecked}`);
console.log("\n=== GATE 1B SUMMARY ===");
for (const r of gate1Payload.gate1Results) {
  console.log(`  ${r.policy.padEnd(15)} | m92=${r.iidMaxMean92.toFixed(4)} p>0=${r.iidMaxPos92Pct.toFixed(1)}% m98=${r.iidMaxMean98.toFixed(4)} dDr=${r.iidDepthDrift92.toFixed(4)} eDr=${r.iidEntropyDrift92.toFixed(4)} hDr=${r.iidHoleDrift92.toFixed(4)} | 3v3=${(100 * r.e2eNarrow3v3Same95Ratio).toFixed(1)}% 3v12=${(100 * r.e2eNarrow3v12Same95Ratio).toFixed(1)}%`);
}
console.log(`  Upgraded Gate 1B (v13): allDepthEntDrift=${gate1Payload.maxAllDepthEntDrift.toFixed(4)} | rare99/1=${JSON.stringify(gate1Payload.rareSummary.rare_99_1)} | rare95/5=${JSON.stringify(gate1Payload.rareSummary.rare_95_5)}`);

console.log("\n=== IDENTITY-CLUSTERED BOOTSTRAP 95% CIs (v13 vs v5, 500 resamples) ===");
for (const [label, rows] of [["s6a_r21", s6aR21], ["rebuilt_r21", rebR21], ["s6a_r22_new", s6aNew], ["rebuilt_r22_new", rebNew], ["blind_cot77", blindCotRows]] as const) {
  const ci = clusterBootstrapCI(rows);
  console.log(`  ${label.padEnd(16)} (clusters=${ci.clusters}): R90%=${ci.R90_CI} | dI90%(v5-v13)=${ci.dI90Pct_CI} | dBoth90(v13-v5)=${ci.dBoth90_CI}`);
}

const passedN = checks.filter((c) => c.pass === 1).length;
console.log(`\n=== PRE-REGISTERED CHECKS: ${passedN}/${checks.length} PASSED ===`);
const failed = checks.filter((c) => c.pass === 0);
if (failed.length) {
  console.log("FAILED CHECKS:");
  for (const f of failed) console.log(`  [${f.gate}] ${f.study} | ${f.check}: ${f.unroundedValue} ${f.relation} ${f.limit}`);
}
