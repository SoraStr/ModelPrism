/**
 * Round 30 — Pre-Registered Two-Stage Evaluation Runner for standard60-v14 (CandB_hi24 + C4b)
 *
 * Strictly verifies scripts/score-lab/round30/frozen.sha256 before executing ANY phase.
 *
 * Usage:
 *   npm run score:round30 -- --phase=gates12   (Runs Gates 1A, 1B 3600-trial, 1C solo+2400-panel, Gate 2; NEVER touches gate3-locked.jsonl)
 *   npm run score:round30 -- --phase=gate3     (Requires gates12_verdict.json allPassed=true; verifies sealed-corpus.sha256; unboxes gate3-locked.jsonl ONCE)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import {
  STANDARD_KEYS,
  V14_CUTS_4000,
  diagnose,
  nominalDeductionC4b,
  scoreCandidate,
  verifyProdParity,
} from "./candidate.js";

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);
const MASTER_SEED = 20261230;
const ROBUST_SEEDS = [20261230, 20261231, 20261237, 20261241, 20261243] as const;

const outDir = join(scoreLabOut, "round30");
const repoDir = "scripts/score-lab/round30";
const tmpDir = join(outDir, "_tmp_workers");

/** Observation-independent structural seed derivation (SHA-256 over master + structural key). */
function structuralSeed(master: number, structuralKey: string): number {
  const h = crypto.createHash("sha256").update(`${master}|${structuralKey}`).digest();
  return (h.readUInt32BE(0) >>> 0) || 1;
}

function verifyFrozenHashes(): void {
  const lines = readFileSync("scripts/score-lab/round30/frozen.sha256", "utf8").trim().split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const [hash, file] = line.split("  ");
    assert.equal(sha(readFileSync(file)), hash, `Frozen Round 30 hash mismatch: ${file}`);
  }
}

function verifyMetadataSealOnly(): void {
  const splitExpected = "32f564e60adc71fed46f48467351079d22df35fa61594f88dafdf61686735db0";
  const sealExpected = "a08986ab3d91e45b09126be62bca9339172830e7a07208b88cfdcfd0bdeabb63";
  assert.equal(sha(readFileSync("outputs/gate3-20261219/split-lock.json")), splitExpected, "split-lock.json hash mismatch");
  assert.equal(sha(readFileSync("outputs/gate3-20261219/clean/sealed-corpus.sha256")), sealExpected, "sealed-corpus.sha256 hash mismatch");
}

function verifyFullCorpusSeal(): void {
  verifyMetadataSealOnly();
  const base = "outputs/gate3-20261219";
  const lines = readFileSync(join(base, "clean/sealed-corpus.sha256"), "utf8").trim().split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const [exp, rel] = line.trim().split(/\s+/);
    assert.equal(sha(readFileSync(join(base, rel))), exp, `Sealed corpus hash mismatch: ${rel}`);
  }
}

type Method = "legacy" | "v5" | "v13" | "v14";
const METHODS: Method[] = ["legacy", "v5", "v13", "v14"];
type ScoreVec = Record<Method, number>;
type EvalRow = {
  study: string;
  fold: string;
  route: string;
  same: ScoreVec | null;
  candidates: Array<{ claim: string; open: ScoreVec; full?: ScoreVec }>;
};

let v14EvalCount = 0;
let v14ParityCount = 0;
function scoreV14(
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
  seed: number,
  forceParity = false,
): number {
  v14EvalCount++;
  const checkParity = forceParity || v14EvalCount <= 200 || v14EvalCount % 50 === 0;
  if (!checkParity && before + channel <= 80) {
    let paired = 0;
    for (const k of STANDARD_KEYS) {
      if ((q[k]?.rgb_arr.length ?? 0) >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2) paired++;
    }
    if (paired >= 16) return before;
  }
  const ev = standardScoreEvidence(q, r, "standard60-v14", { seed });
  assert(ev.version === "standard60-v14");
  const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
  const sc = capped - standardScoreDeduction(capped, channel, ev);
  if (checkParity) {
    verifyProdParity(q, r, before, channel, seed);
    v14ParityCount++;
  }
  return sc;
}

function scorePolicy(
  policy: "standard60-v5" | "standard60-v13",
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
  seed?: number,
): number {
  const ev = standardScoreEvidence(q, r, policy, seed !== undefined ? { seed } : undefined);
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
          const raw_text = format === "hex" ? "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("") : rgb.join(",");
          entries.push({ task_id, lang, rep: i + 1, temperature: 1, trial_key: `${k}|${i + 1}`, format, raw_text, parsed: parseColorResponse(raw_text, format) });
        }
      }
    }
    if (entries.length === 120) data.set(idKey, entries);
  }
  return data;
}

function mkLcg(seedInit: number) {
  let s = seedInit >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function mkSyntheticSample(task_id: string, lang: string, rep: number, rgb: readonly [number, number, number]): ProbeSample {
  const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
  const raw_text = format === "hex" ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : rgb.join(",");
  const parsed = parseColorResponse(raw_text, format);
  assert.equal(parsed.status, "valid");
  return { task_id, lang, rep, temperature: 1, trial_key: `${task_id}|${lang}|${rep}`, format, raw_text, parsed };
}

function binomUpperP(n: number, k: number, p0: number): number {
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
}

// 20 oriented 3-of-6 partitions (C(6,3) = 20)
const PARTITIONS_3_OF_6: Array<{ id: string; q: [number, number, number]; r: [number, number, number] }> = [];
{
  const all = [1, 2, 3, 4, 5, 6];
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      for (let k = j + 1; k < 6; k++) {
        const q: [number, number, number] = [all[i], all[j], all[k]];
        const r = all.filter((x) => !q.includes(x)) as [number, number, number];
        PARTITIONS_3_OF_6.push({ id: `${q.join("")}_vs_${r.join("")}`, q, r });
      }
    }
  }
}

const args = process.argv.slice(2);

// =========================================================================
// WORKER: GATE 1B 3600-TRIAL SHARD (600 trials/shard × 6 = 3,600 trials!)
// =========================================================================
if (args[0] === "--worker-g1b-shard") {
  const sIdx = Number(args[1]);
  const sTotal = Number(args[2]);
  const trialsPerShard = 3600 / sTotal;
  const e2ePerShard = 600 / sTotal;
  const t0 = Date.now();
  const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
  const wide6: [number, number, number][] = [[0,0,0],[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255]];
  const narrow6: [number, number, number][] = [[102,102,102],[112,102,102],[102,112,102],[102,102,112],[112,112,102],[112,102,112]];
  const e2eNarrow: [number, number, number][] = [[100,100,100],[110,100,100],[100,110,100],[100,100,110],[110,110,100],[110,100,110]];
  const depths = [2, 3, 6, 12, 20] as const;
  const archNames = ["low_wide", "med_wide", "high_wide6", "high_narrow6", "mixed_real"] as const;

  const drawArch = (arch: (typeof archNames)[number], k: string, n: number, rng: () => number): [number, number, number][] => {
    if (arch === "low_wide") return Array.from({ length: n }, () => { const u = rng(); return u < 0.9 ? wide6[0] : u < 0.97 ? wide6[1] : wide6[2]; });
    if (arch === "med_wide") return Array.from({ length: n }, () => { const u = rng(); return u < 0.45 ? wide6[0] : u < 0.75 ? wide6[1] : u < 0.9 ? wide6[2] : wide6[3]; });
    if (arch === "high_wide6") return Array.from({ length: n }, () => wide6[Math.floor(rng() * 6)]);
    if (arch === "high_narrow6") return Array.from({ length: n }, () => narrow6[Math.floor(rng() * 6)]);
    const hi = k.includes("_random|") || k.includes("_favorite|");
    return Array.from({ length: n }, () => hi ? wide6[Math.floor(rng() * 6)] : rng() < 0.6 ? wide6[0] : rng() < 0.85 ? wide6[1] : wide6[2]);
  };

  const acc: Record<string, { sum92: number; pos92: number; sum98: number; n: number }> = {};
  const addCell = (key: string, d92: number, d98: number) => {
    const c = acc[key] ?? { sum92: 0, pos92: 0, sum98: 0, n: 0 };
    c.sum92 += d92; c.pos92 += Number(d92 > 0); c.sum98 += d98; c.n++;
    acc[key] = c;
  };

  for (const arch of archNames) {
    for (let lt = 0; lt < trialsPerShard; lt++) {
      const t = sIdx * trialsPerShard + lt;
      const dataRng = mkLcg(structuralSeed(MASTER_SEED, `g1b_data|${arch}|${t}`));
      const qFull: Record<string, CellSummary> = {};
      const r20Raw: Record<string, [number, number, number][]> = {};
      for (const k of KEYS) {
        qFull[k] = summarizeReferenceCell({ rgb: drawArch(arch, k, 3, dataRng), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r20Raw[k] = drawArch(arch, k, 20, dataRng);
      }
      for (const nY of depths) {
        const r: Record<string, CellSummary> = {};
        for (const k of KEYS) r[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, nY), syntaxCounts: {}, nTotal: nY, nValid: nY });
        const ev = standardScoreEvidence(qFull, r, "standard60-v14", { seed: structuralSeed(MASTER_SEED, `g1b_perm|${arch}|${t}|${nY}|0`) });
        addCell(`${arch}|${nY}|0`, standardScoreDeduction(92, 0, ev), standardScoreDeduction(98, 0, ev));
      }
      if (arch === "mixed_real") {
        for (const holes of [2, 4]) {
          const rHole: Record<string, CellSummary> = {};
          for (const k of KEYS.slice(holes)) rHole[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, 6), syntaxCounts: {}, nTotal: 6, nValid: 6 });
          const ev = standardScoreEvidence(qFull, rHole, "standard60-v14", { seed: structuralSeed(MASTER_SEED, `g1b_perm|${arch}|${t}|6|${holes}`) });
          addCell(`${arch}|6|${holes}`, standardScoreDeduction(92, 0, ev), standardScoreDeduction(98, 0, ev));
        }
      }
    }
  }

  // E2E narrow palette (600 trials per depth across 6 shards = 100/shard)
  const e2e: Record<number, { leg95: number; v14_95: number }> = { 3: { leg95: 0, v14_95: 0 }, 12: { leg95: 0, v14_95: 0 } };
  for (const depth of [3, 12] as const) {
    for (let lt = 0; lt < e2ePerShard; lt++) {
      const t = sIdx * e2ePerShard + lt;
      const eRng = mkLcg(structuralSeed(MASTER_SEED, `g1b_e2e_data|${depth}|${t}`));
      const qS: ProbeSample[] = [], rS: ProbeSample[] = [];
      for (const task_id of tasks) {
        for (const lang of ["en", "zh"]) {
          for (let i = 1; i <= 3; i++) qS.push(mkSyntheticSample(task_id, lang, i, e2eNarrow[Math.floor(eRng() * 6)]));
          for (let i = 1; i <= depth; i++) rS.push(mkSyntheticSample(task_id, lang, i, e2eNarrow[Math.floor(eRng() * 6)]));
        }
      }
      const model = samplesToReferenceModel(rS, { id: "synthetic/narrow", isCustom: false });
      const libObj: ReferenceLibraryData = { version: "g1b", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [model] };
      const opts = { library: libObj, samples: qS, thresholds, claimedModel: "synthetic/narrow", plannedCalls: 60, stage: "stage1" as const };
      const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      const p14 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v14", standardScoreSeed: structuralSeed(MASTER_SEED, `g1b_e2e_perm|${depth}|${t}`) });
      if (leg.matchScore >= 95) e2e[depth].leg95++;
      if (p14.matchScore >= 95) e2e[depth].v14_95++;
    }
  }

  writeFileSync(join(tmpDir, `g1b_shard_${sIdx}.json`), JSON.stringify({ acc, e2e }));
  console.log(`[g1b-shard-${sIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 1B DIAGNOSTIC (600-trial official runGate1 + Rare-Color 99/1 & 95/5) + GATE 1C 2400-PANEL
// =========================================================================
if (args[0] === "--worker-g1bc-diag") {
  const t0 = Date.now();
  const gate1_600 = await runGate1(["standard60-v5", "standard60-v13", "standard60-v14"], {
    iidTrials: 600,
    e2eTrials: 200,
    verbose: false,
    seed: MASTER_SEED,
  });

  // Rare-color null calibration: 99/1 & 95/5 (2,000 trials each across ALL 6 C4b cuts, exact-histogram + MC)
  const wide6: [number, number, number][] = [[0,0,0],[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255]];
  const rareAlphas = V14_CUTS_4000.map((c) => c / 4000);
  const rareSummary: Record<string, { trials: number; exactCount: number; mcCount: number; maxExcess: number; rates: Record<string, number>; holmPass: boolean }> = {};
  const allRareP: number[] = [];
  for (const [label, pRare] of [["rare_99_1", 0.01], ["rare_95_5", 0.05]] as const) {
    const N = 2000;
    const hits = new Int32Array(rareAlphas.length);
    let exactCount = 0, mcCount = 0;
    for (let t = 0; t < N; t++) {
      const lcg = mkLcg(structuralSeed(MASTER_SEED, `rare_data|${label}|${t}`));
      const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
      for (const k of KEYS) {
        q[k] = summarizeReferenceCell({ rgb: Array.from({ length: 3 }, () => (lcg() < pRare ? wide6[1] : wide6[0])), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r[k] = summarizeReferenceCell({ rgb: Array.from({ length: 6 }, () => (lcg() < pRare ? wide6[1] : wide6[0])), syntaxCounts: {}, nTotal: 6, nValid: 6 });
      }
      const ev = standardScoreEvidence(q, r, "standard60-v14", { seed: structuralSeed(MASTER_SEED, `rare_perm|${label}|${t}`) });
      assert(ev.version === "standard60-v14");
      if (ev.method === "exact-histogram") exactCount++;
      else mcCount++;
      const nom = nominalDeductionC4b(ev.pNumerator, ev.pDenominator);
      for (let ai = 0; ai < rareAlphas.length; ai++) {
        if (nom >= ai + 1) hits[ai]++;
      }
    }
    const rates: Record<string, number> = {};
    let maxExcess = -Infinity;
    const localP: number[] = [];
    for (let ai = 0; ai < rareAlphas.length; ai++) {
      const rate = hits[ai] / N;
      rates[String(rareAlphas[ai])] = Number(rate.toFixed(4));
      maxExcess = Math.max(maxExcess, rate - rareAlphas[ai]);
      const pv = binomUpperP(N, hits[ai], rareAlphas[ai]);
      localP.push(pv);
      allRareP.push(pv);
    }
    localP.sort((a, b) => a - b);
    rareSummary[label] = {
      trials: N,
      exactCount,
      mcCount,
      maxExcess: Number(maxExcess.toFixed(5)),
      rates,
      holmPass: localP.every((pv, idx) => pv > 0.05 / (rareAlphas.length - idx)),
    };
  }
  allRareP.sort((a, b) => a - b);
  const rareFamilyHolmPass = allRareP.every((pv, idx) => pv > 0.05 / (allRareP.length - idx));

  // Gate 1C: 2,400-panel MC stability (1,200 RGB100 + 1,200 legacy-scale, independent B=9999 ref) + 300-panel subset
  const N2400 = 2400;
  const g1c = { n: N2400, maeSum: 0, ge2: 0, bnd1: 0, flip90: 0, exactDisagree: 0, sub300: { maeSum: 0, ge2: 0, bnd1: 0, flip90: 0 } };
  const dummyBase = summarizeReferenceCell({ rgb: [[0,0,0],[0,0,0],[0,0,0]], syntaxCounts: {}, nTotal: 3, nValid: 3 });
  for (let i = 0; i < N2400; i++) {
    const rng = mkLcg(structuralSeed(MASTER_SEED, `g1c_panel|${i}`));
    const rgb100 = i < N2400 / 2;
    const sc = rgb100 ? 100 / 255 : 1;
    const shift = i % 3 === 0 ? 0 : i % 3 === 1 ? 10 * sc : 25 * sc;
    const cap = 255 * sc;
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      const base = [Math.floor(rng() * 200) * sc, Math.floor(rng() * 200) * sc, Math.floor(rng() * 200) * sc];
      q[k] = { ...dummyBase, n_valid: 3, rgb_arr: Array.from({ length: 3 }, () => [Math.min(cap, base[0] + Math.floor(rng() * 40) * sc + shift), Math.min(cap, base[1] + Math.floor(rng() * 40) * sc), Math.min(cap, base[2] + Math.floor(rng() * 40) * sc)] as [number, number, number]) };
      r[k] = { ...dummyBase, n_valid: 6, rgb_arr: Array.from({ length: 6 }, () => [Math.min(cap, base[0] + Math.floor(rng() * 40) * sc), Math.min(cap, base[1] + Math.floor(rng() * 40) * sc), Math.min(cap, base[2] + Math.floor(rng() * 40) * sc)] as [number, number, number]) };
    }
    const ev4 = standardScoreEvidence(q, r, "standard60-v14", { seed: structuralSeed(MASTER_SEED, `g1c_mc4|${i}`), permutations: 3999 });
    const ev10 = standardScoreEvidence(q, r, "standard60-v14", { seed: structuralSeed(MASTER_SEED, `g1c_mc10|${i}`), permutations: 9999 });
    assert(ev4.version === "standard60-v14" && ev10.version === "standard60-v14");
    const d4 = standardScoreDeduction(92, 0, ev4);
    const d10 = standardScoreDeduction(92, 0, ev10);
    if (ev4.method === "exact-histogram" && d4 !== d10) g1c.exactDisagree++;
    g1c.maeSum += Math.abs(d4 - d10);
    if (Math.abs(d4 - d10) >= 2) g1c.ge2++;
    if ((d4 > 0) !== (d10 > 0)) g1c.bnd1++;
    if ((92 - d4 >= 90) !== (92 - d10 >= 90)) g1c.flip90++;
    if (i < 300) {
      g1c.sub300.maeSum += Math.abs(d4 - d10);
      if (Math.abs(d4 - d10) >= 2) g1c.sub300.ge2++;
      if ((d4 > 0) !== (d10 > 0)) g1c.sub300.bnd1++;
      if ((92 - d4 >= 90) !== (92 - d10 >= 90)) g1c.sub300.flip90++;
    }
  }
  // Explicit exact-branch repeatability check (100 exact panels)
  for (let i = 0; i < 100; i++) {
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (let j = 0; j < 20; j++) {
      const k = STANDARD_KEYS[j];
      const hot = j === i % 20;
      q[k] = { ...dummyBase, n_valid: 3, rgb_arr: hot ? [[100,0,0],[100,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
      r[k] = { ...dummyBase, n_valid: 6, rgb_arr: [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]] };
    }
    const e1 = standardScoreEvidence(q, r, "standard60-v14", { seed: 1 });
    const e2 = standardScoreEvidence(q, r, "standard60-v14", { seed: 999 });
    if (standardScoreDeduction(92, 0, e1) !== standardScoreDeduction(92, 0, e2)) g1c.exactDisagree++;
  }

  writeFileSync(join(tmpDir, "g1bc_diag.json"), JSON.stringify({ gate1_600, rareSummary, rareFamilyHolmPass, g1c }));
  console.log(`[g1bc-diag] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 2 PRIMARY BLOCKS + SUBSET + 5-SEED ROBUSTNESS + FULL COT78 (SHARDED)
// =========================================================================
if (args[0] === "--worker-g2-shard") {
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
        rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      }
      for (const [route] of fl.queries) {
        const w = cachedByKey.get(fl.fold + "|" + route);
        assert(w, `Missing r21 cache ${study} ${fl.fold} ${route}`);
        const qCells = qMap.get(route)!;
        const sm = w.same;
        const smRef = rMap.get(identity(route))!;
        const smCh = sm.channel ?? 0;
        const sdSm = structuralSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|same`);
        const sm13 = sm.paired != null ? scorePolicy("standard60-v13", sm.before, smCh, qCells, smRef, sdSm) : sm.before;
        const sm14 = sm.paired != null ? scoreV14(sm.before, smCh, qCells, smRef, sdSm) : sm.before;
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!;
          const opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
          const sd = structuralSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|${c.claim}`);
          const op13 = op.paired != null ? scorePolicy("standard60-v13", op.before, opCh, qCells, refCells, sd) : op.before;
          const op14 = op.paired != null ? scoreV14(op.before, opCh, qCells, refCells, sd) : op.before;
          const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
          const fu13 = fu.paired != null ? (sameAsOp ? op13 : scorePolicy("standard60-v13", fu.before, fuCh, qCells, refCells, sd)) : fu.before;
          const fu14 = fu.paired != null ? (sameAsOp ? op14 : scoreV14(fu.before, fuCh, qCells, refCells, sd)) : fu.before;
          cands.push({
            claim: c.claim,
            open: { legacy: op.before, v5: op.v5, v13: op13, v14: op14 },
            full: { legacy: fu.before, v5: fu.v5, v13: fu13, v14: fu14 },
          });
        }
        out.push({ study: `${study}_r21`, fold: fl.fold, route, same: { legacy: sm.before, v5: sm.v5, v13: sm13, v14: sm14 }, candidates: cands });
      }
    }
    return out;
  }

  const robOut: Array<{ study: string; fold: string; route: string; kind: "same" | "cand"; claim: string; legacy: number; v5: number; seeds: number[] }> = [];
  function shardR22(study: "s6a_r22_new" | "rebuilt_r22_new", corpus: Corpus, start: number, end: number): EvalRow[] {
    const cached = JSON.parse(readFileSync(join(r22Dir, `${study}.json`), "utf8"));
    const byKey = new Map<string, any>(cached.rows.map((r: any) => [r.fold + "|" + r.route, r]));
    const out: EvalRow[] = [];
    let fi = 0;
    for (const fl of resample(corpus, start, end)) {
      const mine = fi % wTotal === wIdx;
      const isRobSample = fi < 30;
      fi++;
      if (!mine) continue;
      const qMap = new Map<string, Record<string, CellSummary>>();
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, samples] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(samples)));
      for (const m of fl.library.models) {
        rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      }
      for (const [route, qCells] of qMap) {
        const w = byKey.get(fl.fold + "|" + route);
        assert(w, `Missing r22 cache ${study} ${fl.fold} ${route}`);
        const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
        const smRef = rMap.get(refId)!;
        const sdSm = structuralSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|same`);
        const sm13 = w.same != null ? (w.same.legacy > 80 ? scorePolicy("standard60-v13", w.same.legacy, 0, qCells, smRef, sdSm) : w.same.legacy) : null;
        const sm14 = w.same != null ? (w.same.legacy > 80 ? scoreV14(w.same.legacy, 0, qCells, smRef, sdSm) : w.same.legacy) : null;
        if (study === "rebuilt_r22_new" && isRobSample && w.same != null && w.same.legacy >= 88) {
          robOut.push({
            study, fold: fl.fold, route, kind: "same", claim: refId, legacy: w.same.legacy, v5: w.same.v5,
            seeds: ROBUST_SEEDS.map((ms, si) => si === 0 ? sm14! : scoreV14(w.same.legacy, 0, qCells, smRef, structuralSeed(ms, `${study}|${fl.fold}|${route}|same`))),
          });
        }
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const refCells = rMap.get(c.claim)!;
          const sd = structuralSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|${c.claim}`);
          const op13 = c.open.legacy > 80 ? scorePolicy("standard60-v13", c.open.legacy, 0, qCells, refCells, sd) : c.open.legacy;
          const op14 = c.open.legacy > 80 ? scoreV14(c.open.legacy, 0, qCells, refCells, sd) : c.open.legacy;
          const fu13 = c.full ? (c.full.legacy === c.open.legacy ? op13 : c.full.legacy > 80 ? scorePolicy("standard60-v13", c.full.legacy, 0, qCells, refCells, sd) : c.full.legacy) : undefined;
          const fu14 = c.full ? (c.full.legacy === c.open.legacy ? op14 : c.full.legacy > 80 ? scoreV14(c.full.legacy, 0, qCells, refCells, sd) : c.full.legacy) : undefined;
          if (study === "rebuilt_r22_new" && isRobSample && c.open.legacy >= 88) {
            robOut.push({
              study, fold: fl.fold, route, kind: "cand", claim: c.claim, legacy: c.open.legacy, v5: c.open.v5,
              seeds: ROBUST_SEEDS.map((ms, si) => si === 0 ? op14 : scoreV14(c.open.legacy, 0, qCells, refCells, structuralSeed(ms, `${study}|${fl.fold}|${route}|${c.claim}`))),
            });
          }
          cands.push({
            claim: c.claim,
            open: { legacy: c.open.legacy, v5: c.open.v5, v13: op13, v14: op14 },
            full: c.full ? { legacy: c.full.legacy, v5: c.full.v5, v13: fu13!, v14: fu14! } : undefined,
          });
        }
        out.push({ study, fold: fl.fold, route, same: w.same ? { legacy: w.same.legacy, v5: w.same.v5, v13: sm13!, v14: sm14! } : null, candidates: cands });
      }
    }
    return out;
  }

  // Subset 39 & 123 (from r21Dir/subset.json, resample rebuilt 110..130, exact Round 29 cache structure)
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
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const st of ["subset39", "subset123"] as const) {
        const target = st === "subset39" ? sub39Out : sub123Out;
        for (const [route, qCells] of qMap) {
          const w = byKey.get(`${st}|${fl.fold}|${route}`);
          assert(w);
          const sm = w.same, smRef = rMap.get(identity(route))!, smCh = sm.channel ?? 0;
          const sdSm = structuralSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|same`);
          const sm13 = sm.paired != null ? scorePolicy("standard60-v13", sm.before, smCh, qCells, smRef, sdSm) : sm.before;
          const sm14 = sm.paired != null ? scoreV14(sm.before, smCh, qCells, smRef, sdSm) : sm.before;
          const cands: EvalRow["candidates"] = [];
          for (const c of w.candidates ?? []) {
            const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!;
            const opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
            const sd = structuralSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|${c.claim}`);
            const op13 = op.paired != null ? scorePolicy("standard60-v13", op.before, opCh, qCells, refCells, sd) : op.before;
            const op14 = op.paired != null ? scoreV14(op.before, opCh, qCells, refCells, sd) : op.before;
            const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
            const fu13 = fu.paired != null ? (sameAsOp ? op13 : scorePolicy("standard60-v13", fu.before, fuCh, qCells, refCells, sd)) : fu.before;
            const fu14 = fu.paired != null ? (sameAsOp ? op14 : scoreV14(fu.before, fuCh, qCells, refCells, sd)) : fu.before;
            cands.push({ claim: c.claim, open: { legacy: op.before, v5: op.v5, v13: op13, v14: op14 }, full: { legacy: fu.before, v5: fu.v5, v13: fu13, v14: fu14 } });
          }
          target.push({ study: st, fold: fl.fold, route, same: { legacy: sm.before, v5: sm.v5, v13: sm13, v14: sm14 }, candidates: cands });
        }
      }
    }
  }

  // Full historical_cot78 (10 seeds = 20 folds = 1,560 windows, observation-independent structural seeds!)
  const cotCorpus = buildCotCorpus(library);
  const cot78Out: EvalRow[] = [];
  const cot78RobOut: Array<{ fold: string; route: string; claim: string; kind: "same" | "open" | "full"; legacy: number; v5: number; seeds: number[] }> = [];
  {
    let fi = 0;
    for (const fl of resample(cotCorpus, 0, 10)) {
      const mine = fi % wTotal === wIdx;
      fi++;
      if (!mine) continue;
      // Map window samples -> route key ONLY to recover the structural route ID (seed never hashes raw_text!)
      const sigToRoute = new Map<string, string>();
      for (const [rt, arr] of fl.queries) {
        sigToRoute.set(asWindow(arr).map((s) => `${s.trial_key}:${s.raw_text}`).join("|"), rt);
      }
      const compareCot = async (opts: VerifyOptions) => {
        const rt = sigToRoute.get(opts.samples.map((s) => `${s.trial_key}:${s.raw_text}`).join("|"))!;
        const sd = structuralSeed(MASTER_SEED, `cot78|${fl.fold}|${rt}|${opts.claimedModel}`);
        const rep14 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v14", standardScoreSeed: sd });
        const ev14 = rep14.scoreBreakdown?.standardScore;
        const ch = rep14.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const delta14 = rep14.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
        let before = rep14.matchScore - delta14;
        if (ev14 && ev14.ceiling < 100) {
          const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
          before = leg.matchScore;
          const cap = Math.min(before, ev14.ceiling - ch);
          return { legacy: leg, result: { before, after: cap, v5: cap, v13: cap, v14: rep14.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown, paired: ev14.pairedCells, excess: ev14.meanExcess, cap: ev14.ceiling, channel: ch } };
        }
        if (!ev14) {
          return { legacy: rep14, result: { before, after: before, v5: before, v13: before, v14: before, verdict: rep14.verdict, scored: !!rep14.scoreBreakdown, paired: null, excess: null, cap: null, channel: ch } };
        }
        const c = rep14.claimedModelResolved!;
        const model = opts.library!.models.find((m) => m.id === c.modelId)!;
        const q = groupSamplesByCell(opts.samples);
        const r = Object.fromEntries(Object.keys(q).filter((k) => model.cells[k]).map((k) => [k, summarizeReferenceCell(model.cells[k])]));
        const v5s = scorePolicy("standard60-v5", before, ch, q, r);
        const v13s = scorePolicy("standard60-v13", before, ch, q, r, sd);
        // 5-seed robustness on CoT windows (same & candidates with before >= 84)
        const isSame = rt === opts.claimedModel;
        const kind: "same" | "open" | "full" = isSame ? "same" : (opts.library!.modelCount < cotCorpus.size ? "open" : "full");
        if (before >= 84) {
          cot78RobOut.push({
            fold: fl.fold, route: rt, claim: opts.claimedModel, kind, legacy: before, v5: v5s,
            seeds: ROBUST_SEEDS.map((ms, si) => si === 0 ? rep14.matchScore : scoreV14(before, ch, q, r, structuralSeed(ms, `cot78|${fl.fold}|${rt}|${opts.claimedModel}`))),
          });
        }
        return {
          legacy: rep14,
          result: { before, after: v5s, v5: v5s, v13: v13s, v14: rep14.matchScore, verdict: rep14.verdict, scored: !!rep14.scoreBreakdown, paired: ev14.pairedCells, excess: ev14.meanExcess, cap: ev14.ceiling, channel: ch },
        };
      };
      const batch = await evaluate({ ...fl, study: "historical_cot78" }, thresholds, new Set(), compareCot as any);
      for (const w of batch) {
        const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v13: x.v13, v14: x.v14 });
        cot78Out.push({
          study: "historical_cot78", fold: w.fold, route: w.route,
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
    join(tmpDir, `g2_shard_${wIdx}.json`),
    JSON.stringify({ s6aR21, rebR21, s6aNew, rebNew, sub39Out, sub123Out, cot78Out, robOut, cot78RobOut, parityCount: v14ParityCount }),
  );
  console.log(`[g2-shard-${wIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s (parity=${v14ParityCount})`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 3 SHARD (G3-S 460w + G3-C 280w + G3-M 10,120 all-donor mixtures!)
// =========================================================================
if (args[0] === "--worker-g3-shard") {
  const wIdx = Number(args[1]);
  const wTotal = Number(args[2]);
  const t0 = Date.now();
  const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
  const recs = readFileSync("outputs/gate3-20261219/clean/gate3-locked.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const maskG3 = (r: any): ProbeSample => ({
    trial_key: r.trial_key,
    timestamp_utc: "2026-12-19T00:00:00Z",
    claimed_model: "masked",
    target_id: "masked",
    reported_model: null,
    provider: null,
    task_id: r.task_id,
    condition: r.condition,
    format: r.format,
    lang: r.lang,
    temperature: r.temperature ?? 1.0,
    rep: r.rep,
    latency_ms: 100,
    raw_text: r.raw_text || "",
    explicit_reasoning: r.explicit_reasoning || undefined,
    parsed: parseColorResponse(r.raw_text || "", r.format, r.explicit_reasoning || ""),
  });

  // Group fresh standard (B1_std_main + B2_perplexity reps 1..6) and fresh CoT (B3a_cot_core + B3b_cot_extra reps 1..6)
  const stdById = new Map<string, ProbeSample[]>();
  const cotById = new Map<string, ProbeSample[]>();
  for (const r of recs) {
    if ((r.wave === "B1_std_main" || r.wave === "B2_perplexity") && r.rep >= 1 && r.rep <= 6) {
      const arr = stdById.get(r.target_id) ?? []; arr.push(maskG3(r)); stdById.set(r.target_id, arr);
    }
    if ((r.wave === "B3a_cot_core" || r.wave === "B3b_cot_extra") && r.rep >= 1 && r.rep <= 6) {
      const arr = cotById.get(r.target_id) ?? []; arr.push(maskG3(r)); cotById.set(r.target_id, arr);
    }
  }
  const stdIds = [...stdById.keys()].sort();
  const cotIds = [...cotById.keys()].sort();

  const buildWindowFromReps = (samples: ProbeSample[], reps: readonly number[]): ProbeSample[] => {
    const out: ProbeSample[] = [];
    const repMap = new Map(reps.map((r, idx) => [r, idx + 1]));
    for (const s of samples) {
      const nr = repMap.get(s.rep);
      if (nr === undefined) continue;
      out.push({ ...s, rep: nr, trial_key: `${s.task_id}|${s.lang}|${nr}` });
    }
    return out;
  };

  type G3WindowRow = {
    stratum: "G3-S" | "G3-C";
    partId: string;
    id: string;
    same: ScoreVec & { ded5: number; ded14: number; scored: boolean };
    sameFixed92: { v5: number; v14: number };
    wrongs: Array<{ claim: string; open: ScoreVec; full: ScoreVec; legDist: number }>;
  };
  const winRows: G3WindowRow[] = [];
  const mixRows: Array<{ partId: string; recId: string; donId: string; legDist: number; legAct: number; v5Act: number; v14Act: number; v5F92: number; v14F92: number; telMatch: boolean }> = [];

  for (let pi = 0; pi < PARTITIONS_3_OF_6.length; pi++) {
    if (pi % wTotal !== wIdx) continue;
    const part = PARTITIONS_3_OF_6[pi];

    const evalFreshStratum = async (stratum: "G3-S" | "G3-C", ids: string[], poolMap: Map<string, ProbeSample[]>, doMixtures: boolean) => {
      const refModels = ids.map((id) => samplesToReferenceModel(buildWindowFromReps(poolMap.get(id)!, part.r), { id, isCustom: false }));
      const fullLib: ReferenceLibraryData = { version: stratum, protocol: "rgb100", generatedAt: "", modelCount: refModels.length, models: refModels };
      const rCellMap = new Map(refModels.map((m) => [m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)]))]));
      const qWinMap = new Map<string, ProbeSample[]>();
      const qCellMap = new Map<string, Record<string, CellSummary>>();
      for (const id of ids) {
        const qw = buildWindowFromReps(poolMap.get(id)!, part.q);
        qWinMap.set(id, qw);
        qCellMap.set(id, groupSamplesByCell(qw));
      }

      for (const id of ids) {
        const qw = qWinMap.get(id)!;
        const qC = qCellMap.get(id)!;
        const rC = rCellMap.get(id)!;
        const sdSame = structuralSeed(MASTER_SEED, `${stratum}|${part.id}|${id}|same`);
        const legS = await verifyEndpoint({ samples: qw, claimedModel: id, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
        const chS = legS.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const v5S = legS.verdict === "match" ? scorePolicy("standard60-v5", legS.matchScore, chS, qC, rC) : legS.matchScore;
        const v13S = legS.verdict === "match" ? scorePolicy("standard60-v13", legS.matchScore, chS, qC, rC, sdSame) : legS.matchScore;
        const v14S = legS.verdict === "match" ? scoreV14(legS.matchScore, chS, qC, rC, sdSame) : legS.matchScore;
        const f92v5 = scorePolicy("standard60-v5", 92, 0, qC, rC);
        const f92v14 = scoreV14(92, 0, qC, rC, sdSame);

        // Open-set library excluding source identity
        const openModels = refModels.filter((m) => m.id !== id);
        const openLib: ReferenceLibraryData = { version: `${stratum}_open`, protocol: "rgb100", generatedAt: "", modelCount: openModels.length, models: openModels };

        const wrongs: G3WindowRow["wrongs"] = [];
        for (const other of ids) {
          if (other === id) continue;
          const oR = rCellMap.get(other)!;
          const sdW = structuralSeed(MASTER_SEED, `${stratum}|${part.id}|${id}|${other}`);
          const legOpen = await verifyEndpoint({ samples: qw, claimedModel: other, library: openLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
          const legFull = await verifyEndpoint({ samples: qw, claimedModel: other, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
          const chO = legOpen.scoreBreakdown?.channelPenaltyApplied ?? 0;
          const chF = legFull.scoreBreakdown?.channelPenaltyApplied ?? 0;
          const op5 = legOpen.verdict === "match" ? scorePolicy("standard60-v5", legOpen.matchScore, chO, qC, oR) : legOpen.matchScore;
          const op13 = legOpen.verdict === "match" ? scorePolicy("standard60-v13", legOpen.matchScore, chO, qC, oR, sdW) : legOpen.matchScore;
          const op14 = legOpen.verdict === "match" ? scoreV14(legOpen.matchScore, chO, qC, oR, sdW) : legOpen.matchScore;
          const fu5 = legFull.verdict === "match" ? scorePolicy("standard60-v5", legFull.matchScore, chF, qC, oR) : legFull.matchScore;
          const fu13 = legFull.verdict === "match" ? scorePolicy("standard60-v13", legFull.matchScore, chF, qC, oR, sdW) : legFull.matchScore;
          const fu14 = legFull.verdict === "match" ? scoreV14(legFull.matchScore, chF, qC, oR, sdW) : legFull.matchScore;
          const legDist = legOpen.claimedModelResolved?.metrics.energy_reg ?? 1;
          wrongs.push({
            claim: other,
            open: { legacy: legOpen.matchScore, v5: op5, v13: op13, v14: op14 },
            full: { legacy: legFull.matchScore, v5: fu5, v13: fu13, v14: fu14 },
            legDist,
          });
        }

        winRows.push({
          stratum,
          partId: part.id,
          id,
          same: { legacy: legS.matchScore, v5: v5S, v13: v13S, v14: v14S, ded5: legS.matchScore - v5S, ded14: legS.matchScore - v14S, scored: !!legS.scoreBreakdown },
          sameFixed92: { v5: f92v5, v14: f92v14 },
          wrongs,
        });

        // G3-M: All-donor 1/3 silent mixtures (23 × 22 × 20 = 10,120 comparisons!)
        if (doMixtures) {
          const recCleanByKey = new Map(qw.map((s) => [s.trial_key, s]));
          const legDistByDonor = new Map(wrongs.map((w) => [w.claim, w.legDist]));
          for (let di = 0; di < ids.length; di++) {
            const donId = ids[di];
            if (donId === id) continue;
            const donByCell = new Map<string, ProbeSample[]>();
            for (const s of qWinMap.get(donId)!) {
              const ck = `${s.task_id}|${s.lang}`;
              const a = donByCell.get(ck) ?? []; a.push(s); donByCell.set(ck, a);
            }
            // Balanced deterministic replacement position per cell (1, 2, or 3)
            const mixed: ProbeSample[] = [];
            for (let ci = 0; ci < STANDARD_KEYS.length; ci++) {
              const ck = STANDARD_KEYS[ci];
              const repSlot = ((pi + ci) % 3) + 1; // 1..3 balanced across cells & partitions
              const donPick = (pi + ci + di) % 3;
              for (let rIdx = 1; rIdx <= 3; rIdx++) {
                const tk = `${ck}|${rIdx}`;
                const orig = recCleanByKey.get(tk);
                if (!orig) continue;
                if (rIdx === repSlot) {
                  const dList = donByCell.get(ck) ?? [];
                  const dS = dList[donPick % Math.max(1, dList.length)];
                  if (dS) {
                    mixed.push({ ...dS, rep: rIdx, trial_key: tk, claimed_model: "masked", target_id: "masked", reported_model: null, provider: null });
                  } else {
                    mixed.push(orig);
                  }
                } else {
                  mixed.push(orig);
                }
              }
            }
            assert.equal(new Set(mixed.map((s) => s.trial_key)).size, mixed.length, "Duplicate trial_key in G3-M mixture");
            const mC = groupSamplesByCell(mixed);
            const sdMix = structuralSeed(MASTER_SEED, `G3-M|${part.id}|${id}|${donId}`);
            const f92m5 = scorePolicy("standard60-v5", 92, 0, mC, rC);
            const f92m14 = scoreV14(92, 0, mC, rC, sdMix);
            // Actual-score via verifyEndpoint
            const legM = await verifyEndpoint({ samples: mixed, claimedModel: id, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
            const chM = legM.scoreBreakdown?.channelPenaltyApplied ?? 0;
            const act5 = legM.verdict === "match" ? scorePolicy("standard60-v5", legM.matchScore, chM, mC, rC) : legM.matchScore;
            const act14 = legM.verdict === "match" ? scoreV14(legM.matchScore, chM, mC, rC, sdMix) : legM.matchScore;
            // Paired telemetry invariance verification on first partition
            let telMatch = true;
            if (pi === 0 && di < 3) {
              const telMixed = mixed.map((s, idx) => (idx % 3 === 0 ? { ...s, reported_model: "other/vendor-id", provider: "alt-provider" } : s));
              const evSilent = standardScoreEvidence(mC, rC, "standard60-v14", { seed: sdMix });
              const evTel = standardScoreEvidence(groupSamplesByCell(telMixed), rC, "standard60-v14", { seed: sdMix });
              telMatch = JSON.stringify(evSilent) === JSON.stringify(evTel);
            }
            mixRows.push({
              partId: part.id,
              recId: id,
              donId,
              legDist: legDistByDonor.get(donId) ?? 1,
              legAct: legM.matchScore,
              v5Act: act5,
              v14Act: act14,
              v5F92: f92m5,
              v14F92: f92m14,
              telMatch,
            });
          }
        }
      }
    };

    await evalFreshStratum("G3-S", stdIds, stdById, true);
    await evalFreshStratum("G3-C", cotIds, cotById, false);
  }

  writeFileSync(join(tmpDir, `g3_shard_${wIdx}.json`), JSON.stringify({ winRows, mixRows, parityCount: v14ParityCount }));
  console.log(`[g3-shard-${wIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s (parity=${v14ParityCount})`);
  process.exit(0);
}

// =========================================================================
// PARENT EXECUTION
// =========================================================================
const phaseArg = args.find((a) => a.startsWith("--phase="))?.split("=")[1] ?? "gates12";
assert(phaseArg === "gates12" || phaseArg === "gate3", `Invalid --phase=${phaseArg}; expected gates12 or gate3`);

verifyFrozenHashes();
console.log(`[freeze] Verified ALL frozen Round 30 SHA-256 digests cleanly (phase=${phaseArg}).`);
mkdirSync(outDir, { recursive: true });
mkdirSync(repoDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const writeBoth = (name: string, rows: Record<string, string | number>[]) => {
  csv(outDir, name, rows);
  csv(repoDir, name, rows);
};

const spawnWorker = (workerArgs: string[], tag: string) =>
  new Promise<void>((resolve, reject) => {
    const ch = spawn("node_modules/.bin/vite-node", ["--config", "vitest.config.ts", "scripts/score-lab/round30/run.ts", ...workerArgs], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    ch.stdout.on("data", (d) => process.stdout.write(d));
    ch.stderr.on("data", (d) => process.stderr.write(`[${tag} ERR] ${d}`));
    ch.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${tag} exited with ${code}`))));
  });

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const library: ReferenceLibraryData = JSON.parse(readFileSync("public/data/reference-library.json", "utf8"));
const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));

if (phaseArg === "gates12") {
  verifyMetadataSealOnly();
  console.log("[seal] Metadata-only digest check PASS (gate3-locked.jsonl NOT opened in gates12).");

  // =======================================================================
  // STEP 1: SOLO CONTENTION-FREE GATE 1C TIMING (BEFORE SPAWNING WORKERS!)
  // =======================================================================
  console.log("\n=== GATE 1C (SOLO TIMING — ZERO WORKER CONTENTION) ===");
  const dummyBase = summarizeReferenceCell({ rgb: [[0,0,0],[0,0,0],[0,0,0]], syntaxCounts: {}, nTotal: 3, nValid: 3 });
  const timingRows: Record<string, string | number>[] = [];
  const soloMedians: Record<string, number> = {};
  for (const offLattice of [false, true]) {
    for (const d of [3, 20, 50]) {
      const mkP = (sd: number) => {
        const rng = mkLcg(sd);
        const sc = offLattice ? 100 / 255.123 : 100 / 255;
        const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
        for (const k of STANDARD_KEYS) {
          q[k] = { ...dummyBase, n_valid: 3, rgb_arr: Array.from({ length: 3 }, () => [Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc] as [number, number, number]) };
          r[k] = { ...dummyBase, n_valid: d, rgb_arr: Array.from({ length: d }, () => [Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc] as [number, number, number]) };
        }
        return { q, r };
      };
      for (let w = 0; w < 5; w++) {
        const { q, r } = mkP(100 + w);
        standardScoreEvidence(q, r, "standard60-v14", { seed: 500 + w, permutations: 3999 });
      }
      const ts: number[] = [];
      for (let i = 0; i < 31; i++) {
        const { q, r } = mkP(1000 + d * 100 + i);
        const t0 = performance.now();
        standardScoreEvidence(q, r, "standard60-v14", { seed: 2000 + i, permutations: 3999 });
        ts.push(performance.now() - t0);
      }
      ts.sort((a, b) => a - b);
      const label = `${offLattice ? "off_lattice" : "on_lattice"}_d${d}`;
      soloMedians[label] = ts[15];
      timingRows.push({
        workload: label, medianMs: Number(ts[15].toFixed(2)), p95Ms: Number(ts[29].toFixed(2)), maxMs: Number(ts[30].toFixed(2)),
      });
      console.log(`  ${label.padEnd(16)} | median=${ts[15].toFixed(2)} ms | p95=${ts[29].toFixed(2)} ms | max=${ts[30].toFixed(2)} ms`);
    }
  }
  // Exact K=3888 timing diagnostic
  let exact3888Median = 0;
  {
    const q3888: Record<string, CellSummary> = {}, r3888: Record<string, CellSummary> = {};
    for (let j = 0; j < 20; j++) {
      const k = STANDARD_KEYS[j];
      q3888[k] = { ...dummyBase, n_valid: 3, rgb_arr: j < 2 ? [[100,0,0],[100,0,0],[100,0,0]] : j < 7 ? [[100,0,0],[100,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
      r3888[k] = { ...dummyBase, n_valid: j < 2 ? 6 : 3, rgb_arr: j < 2 ? [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
    }
    for (let w = 0; w < 5; w++) standardScoreEvidence(q3888, r3888, "standard60-v14");
    const ts: number[] = [];
    for (let i = 0; i < 31; i++) {
      const t0 = performance.now();
      const ev = standardScoreEvidence(q3888, r3888, "standard60-v14");
      ts.push(performance.now() - t0);
      assert(ev.version === "standard60-v14" && ev.method === "exact-histogram" && ev.permutations === 3888);
    }
    ts.sort((a, b) => a - b);
    exact3888Median = ts[15];
    timingRows.push({ workload: "exact_K3888", medianMs: Number(ts[15].toFixed(2)), p95Ms: Number(ts[29].toFixed(2)), maxMs: Number(ts[30].toFixed(2)) });
    console.log(`  exact_K3888      | median=${ts[15].toFixed(2)} ms | p95=${ts[29].toFixed(2)} ms | max=${ts[30].toFixed(2)} ms`);
  }

  // =======================================================================
  // STEP 2: LAUNCH PARALLEL WORKERS (6 Gate-1B + 1 Gate-1BC-Diag + 8 Gate-2)
  // =======================================================================
  const nG1b = 6;
  const nG2 = Math.min(8, Math.max(4, cpus().length - 2));
  console.log(`\nSpawning ${nG1b} Gate-1B(3600t) workers + 1 Gate-1BC-Diag worker + ${nG2} Gate-2 workers...`);
  const g1bPromises = Array.from({ length: nG1b }, (_, i) => spawnWorker(["--worker-g1b-shard", String(i), String(nG1b)], `g1b-${i}`));
  const g1bcDiagPromise = spawnWorker(["--worker-g1bc-diag"], "g1bc-diag");
  const g2Promises = Array.from({ length: nG2 }, (_, i) => spawnWorker(["--worker-g2-shard", String(i), String(nG2)], `g2-${i}`));

  // =======================================================================
  // STEP 3: CONCURRENTLY RUN GATE 1A (ALL 16 HARD CHECKS) + GATE 2 CONTROLS/MIXTURES IN PARENT
  // =======================================================================
  console.log("\n=== GATE 1A: 16 MATHEMATICAL & CONTRACT INVARIANTS ===");
  const checks: Array<{ gate: string; name: string; pass: boolean; detail: string }> = [];
  const addCheck = (gate: string, name: string, pass: boolean, detail: string) => {
    checks.push({ gate, name, pass, detail });
    console.log(`  [${pass ? "PASS" : "FAIL"}] ${gate} ${name}: ${detail}`);
  };

  {
    const mkC = (rgbs: [number, number, number][]) => summarizeReferenceCell({ rgb: rgbs, syntaxCounts: {}, nTotal: rgbs.length, nValid: rgbs.length });
    const BLK: [number, number, number] = [0, 0, 0], RED: [number, number, number] = [255, 0, 0];
    const blk3: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.map((k) => [k, mkC([BLK, BLK, BLK])]));
    const blk6: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.map((k) => [k, mkC([BLK, BLK, BLK, BLK, BLK, BLK])]));

    // 1A-1: 19-black + 1-cell 3v6 exact 1/84 across all 20 positions + BigInt superuniformity
    let all84 = true;
    for (let p = 0; p < 20; p++) {
      const q = { ...blk3, [STANDARD_KEYS[p]]: mkC([RED, RED, RED]) };
      const ev = standardScoreEvidence(q, blk6, "standard60-v14", { seed: 42 });
      if (ev.version !== "standard60-v14" || ev.method !== "exact-histogram" || ev.seed !== null || ev.pNumerator !== "1" || ev.pDenominator !== "84") all84 = false;
    }
    addCheck("Gate1A", "exact_19black_1cell_1_84_all20", all84, all84 ? "20/20 exact 1/84" : "mismatch");

    // 1A-2: Codex cancellation counterexample Q->R, R->Q + all 1,296 placements exact superuniformity
    const cKeys = ["hex_calm|en", "hex_nature|en", "hex_night|en", "hex_ocean|en"];
    const off = (111 * 100) / 255;
    let c18 = 0, c1 = 0, cOther = 0, fwdRevOk = true;
    for (let p0 = 0; p0 < 6; p0++) for (let p1 = 0; p1 < 6; p1++) for (let p2 = 0; p2 < 6; p2++) for (let p3 = 0; p3 < 6; p3++) {
      const ps = [p0, p1, p2, p3];
      const q: Record<string, CellSummary> = { ...blk3 }, r: Record<string, CellSummary> = { ...blk3 };
      cKeys.forEach((k, t) => {
        const v: [number, number, number] = [0, off * (t % 2), off * (t >> 1)];
        const pool: [number, number, number][] = [v, v, v, v, v, v];
        pool[ps[t]] = [100 / 255, v[1], v[2]];
        q[k] = { ...dummyBase, n_valid: 3, rgb_arr: pool.slice(0, 3) };
        r[k] = { ...dummyBase, n_valid: 3, rgb_arr: pool.slice(3, 6) };
      });
      const ev = standardScoreEvidence(q, r, "standard60-v14", { seed: 1 });
      assert(ev.version === "standard60-v14" && ev.method === "exact-histogram");
      const rat = `${ev.pNumerator}/${ev.pDenominator}`;
      if (rat === "1/8") c18++; else if (rat === "1/1") c1++; else cOther++;
      if (p0 === 1 && p1 === 0 && p2 === 1 && p3 === 0) {
        const evR = standardScoreEvidence(r, q, "standard60-v14", { seed: 1 });
        assert(evR.version === "standard60-v14");
        if (evR.pNumerator !== "1" || evR.pDenominator !== "8") fwdRevOk = false;
      }
    }
    const bigIntSuperOk = BigInt(c18) * 8n <= 1296n && cOther === 0 && c18 === 162 && c1 === 1134 && fwdRevOk;
    addCheck("Gate1A", "cancellation_1296_exact_superuniform", bigIntSuperOk, `1/8=${c18}, 1/1=${c1}, other=${cOther}, fwdRevOk=${fwdRevOk}`);

    // 1A-3: Monochromatic p=1, Coverage 11/12/15/16/20, non-standard key & non-finite filtering
    const evMono = standardScoreEvidence(blk3, blk3, "standard60-v14", { seed: 1 });
    const monoOk = evMono.version === "standard60-v14" && evMono.pNumerator === "1" && evMono.pDenominator === "1" && standardScoreDeduction(95, 0, evMono) === 0;
    addCheck("Gate1A", "monochromatic_p1_ded0", monoOk, monoOk ? "p=1/1, ded=0" : "fail");

    const covSpecs: Array<[number, number]> = [[11, 79], [12, 84], [15, 84], [16, 100], [20, 100]];
    const covOk = covSpecs.every(([n, exp]) => {
      const sub = Object.fromEntries(STANDARD_KEYS.slice(0, n).map((k) => [k, blk3[k]]));
      const ev = standardScoreEvidence(sub, sub, "standard60-v14", { seed: 1 });
      return ev.pairedCells === n && ev.ceiling === exp;
    });
    const nonStdQ: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.slice(0, 15).map((k) => [k, blk3[k]]));
    nonStdQ["unknown|en"] = blk3[STANDARD_KEYS[15]];
    nonStdQ[STANDARD_KEYS[16]] = { ...dummyBase, n_valid: 3, rgb_arr: [[NaN, 0, 0], [0, 0, 0], [Infinity, 0, 0]] };
    const evNonStd = standardScoreEvidence(nonStdQ, blk3, "standard60-v14", { seed: 1 });
    addCheck("Gate1A", "coverage_and_invalid_key_filter", covOk && evNonStd.pairedCells === 15 && evNonStd.ceiling === 84, `covOk=${covOk}, nonStdPaired=${evNonStd.pairedCells}`);

    // 1A-4: Monochromatic-endpoint consistency pair retains signal + Oversized n=7 zero NaN
    const qMonoEnd = { ...blk3, "hex_favorite|zh": mkC([RED, RED, BLK]) };
    const rMonoEnd = { ...blk3, "hex_favorite|zh": mkC([BLK, BLK, BLK]) };
    const evME = standardScoreEvidence(qMonoEnd, rMonoEnd, "standard60-v14", { seed: 1 });
    const meOk = evME.version === "standard60-v14" && evME.pairNormZ > 0;
    const rngBig = mkLcg(777);
    const qBig: Record<string, CellSummary> = {}, rBig: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      qBig[k] = { ...dummyBase, n_valid: 7, rgb_arr: Array.from({ length: 7 }, () => [rngBig() * 100, rngBig() * 100, rngBig() * 100] as [number, number, number]) };
      rBig[k] = { ...dummyBase, n_valid: 7, rgb_arr: Array.from({ length: 7 }, () => [rngBig() * 100, rngBig() * 100, rngBig() * 100] as [number, number, number]) };
    }
    const evBig = standardScoreEvidence(qBig, rBig, "standard60-v14", { seed: 7, permutations: 99 });
    const bigOk = evBig.version === "standard60-v14" && Number.isFinite(evBig.statScore);
    addCheck("Gate1A", "mono_endpoint_and_oversized_n7", meOk && bigOk, `monoPairNormZ=${evME.version === "standard60-v14" ? evME.pairNormZ.toFixed(3) : "err"}, n7Finite=${bigOk}`);

    // 1A-5: Exact rational C4b threshold boundaries + Channel contract + Q<->R swap + Replay idempotence + Telemetry invariance
    const cutOk = V14_CUTS_4000.every((c, idx) => nominalDeductionC4b(String(c), "4000") === idx + 1 && nominalDeductionC4b(String(c + 1), "4000") === idx);
    addCheck("Gate1A", "exact_rational_cut_boundaries", cutOk, `C4b cuts=[${V14_CUTS_4000.join(",")}]`);

    const mkEv = (pNum: string, ceiling = 100, pairedCells = 20) => ({
      version: "standard60-v14" as const, pairedCells, meanExcess: 0, ceiling, reason: "color" as const,
      method: "exact-histogram" as const, seed: null, permutations: 1, pNumerator: pNum, pDenominator: "4000",
      omnibusP: Number(pNum) / 4000, statScore: 3, withinZ: 2, crossZ: 2, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
    });
    const scContract = (bef: number, ch: number, ev: ReturnType<typeof mkEv>) => {
      const cap = ev.ceiling < 100 ? Math.min(bef, ev.ceiling - ch) : bef;
      return cap - standardScoreDeduction(cap, ch, ev);
    };
    const chanOk =
      scContract(95, 8, mkEv("4000", 100, 20)) === 95 &&
      scContract(95, 8, mkEv("28", 100, 20)) === 89 &&
      scContract(90, 8, mkEv("28", 84, 15)) === 76 &&
      scContract(72, 10, mkEv("28", 100, 20)) === 70;
    addCheck("Gate1A", "channel_penalty_contract", chanOk, chanOk ? "all 4 cases exact" : "mismatch");

    // Global swap + reversal + prod/candidate parity + replay idempotence
    const qSwap: Record<string, CellSummary> = {}, rSwap: Record<string, CellSummary> = {}, qRev: Record<string, CellSummary> = {};
    const rngSw = mkLcg(3030);
    for (const k of STANDARD_KEYS) {
      const qa = Array.from({ length: 3 }, () => [Math.floor(rngSw() * 256) * 100 / 255, Math.floor(rngSw() * 256) * 100 / 255, Math.floor(rngSw() * 256) * 100 / 255] as [number, number, number]);
      const ra = Array.from({ length: 6 }, () => [Math.floor(rngSw() * 256) * 100 / 255, Math.floor(rngSw() * 256) * 100 / 255, Math.floor(rngSw() * 256) * 100 / 255] as [number, number, number]);
      qSwap[k] = { ...dummyBase, n_valid: 3, rgb_arr: qa };
      rSwap[k] = { ...dummyBase, n_valid: 6, rgb_arr: ra };
      qRev[k] = { ...dummyBase, n_valid: 3, rgb_arr: [...qa].reverse() };
    }
    const e1 = standardScoreEvidence(qSwap, rSwap, "standard60-v14", { seed: 20261230 });
    const e2 = standardScoreEvidence(rSwap, qSwap, "standard60-v14", { seed: 20261230 });
    const e3 = standardScoreEvidence(qRev, rSwap, "standard60-v14", { seed: 20261230 });
    verifyProdParity(qSwap, rSwap, 92, 0, 20261230);
    const symOk = JSON.stringify(e1) === JSON.stringify(e2) && JSON.stringify(e1) === JSON.stringify(e3);
    addCheck("Gate1A", "canonical_swap_reversal_and_prod_parity", symOk, symOk ? "bit-for-bit identical" : "mismatch");

    // Replay idempotence via live verifyEndpoint
    const qSamples: ProbeSample[] = tasks.flatMap((t) => (["en", "zh"] as const).flatMap((l) => [1, 2, 3].map((rep) => mkSyntheticSample(t, l, rep, BLK))));
    const modBlk = samplesToReferenceModel(qSamples, { id: "syn/blk", isCustom: false });
    const libBlk: ReferenceLibraryData = { version: "syn", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [modBlk] };
    const repIgn = await verifyEndpoint({ library: libBlk, samples: qSamples, thresholds, claimedModel: "syn/blk", plannedCalls: 60, stage: "stage1", standardScorePolicy: "standard60-v14", standardScoreSeed: 42, signatureCheck: { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult });
    const cyc = applySignatureCheckToReport(applySignatureCheckToReport(applySignatureCheckToReport(repIgn, { status: "verified_strict" } as ThinkingSignatureCheckResult), { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult), { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult);
    addCheck("Gate1A", "signature_replay_idempotence", repIgn.matchScore === 95 && JSON.stringify(cyc) === JSON.stringify(repIgn), `ignoredScore=${repIgn.matchScore}`);
  }

  // Gate 2 Live Controls, Cross-Date, Multi-Depth, Fixed92, and Mixtures (in Parent)
  console.log("\n=== GATE 2 (CONTROLS, CROSS-DATE, MULTI-DEPTH, FIXED92, MIXTURES) ===");
  const { s6Routes, rawS6 } = loadCorpora(root, {});
  const rebuilt = catalog(library);

  const ctrlRows: EvalRow[] = [];
  const s1RobRows: Array<{ study: string; fold: string; route: string; kind: "same"; claim: string; legacy: number; v5: number; seeds: number[] }> = [];
  const makeCompare = (study: string, fold: string, sigMap: Map<string, string>) => async (opts: VerifyOptions) => {
    const rt = sigMap.get(opts.samples.map((s) => `${s.trial_key}:${s.raw_text}`).join("|")) ?? "unknown";
    const sd = structuralSeed(MASTER_SEED, `${study}|${fold}|${rt}|${opts.claimedModel}`);
    const rep14 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v14", standardScoreSeed: sd });
    const ev14 = rep14.scoreBreakdown?.standardScore;
    const ch = rep14.scoreBreakdown?.channelPenaltyApplied ?? 0;
    const delta14 = rep14.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
    let before = rep14.matchScore - delta14;
    if (ev14 && ev14.ceiling < 100) {
      const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      before = leg.matchScore;
      const cap = Math.min(before, ev14.ceiling - ch);
      return { legacy: leg, result: { before, after: cap, v5: cap, v13: cap, v14: rep14.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown, paired: ev14.pairedCells, excess: ev14.meanExcess, cap: ev14.ceiling, channel: ch } };
    }
    if (!ev14) {
      return { legacy: rep14, result: { before, after: before, v5: before, v13: before, v14: before, verdict: rep14.verdict, scored: !!rep14.scoreBreakdown, paired: null, excess: null, cap: null, channel: ch } };
    }
    const c = rep14.claimedModelResolved!;
    const model = opts.library!.models.find((m) => m.id === c.modelId)!;
    const q = groupSamplesByCell(opts.samples);
    const useCot = rep14.reasoningProfileUsed === "cot_low" && model.cotCells;
    const src = useCot ? model.cotCells! : model.cells;
    const r = Object.fromEntries(Object.keys(q).filter((k) => src[k]).map((k) => [k, summarizeReferenceCell(src[k])]));
    return {
      legacy: rep14,
      result: {
        before, after: before,
        v5: scorePolicy("standard60-v5", before, ch, q, r),
        v13: scorePolicy("standard60-v13", before, ch, q, r, sd),
        v14: rep14.matchScore,
        verdict: rep14.verdict, scored: !!rep14.scoreBreakdown, paired: ev14.pairedCells, excess: ev14.meanExcess, cap: ev14.ceiling, channel: ch,
      },
    };
  };
  const winToRow = (w: Window): EvalRow => {
    const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v13: x.v13, v14: x.v14 });
    return {
      study: w.study, fold: w.fold, route: w.route,
      same: w.same && w.same.scored ? toV(w.same) : null,
      candidates: w.candidates.map((c) => ({ claim: c.claim, open: toV(c.open), full: c.full ? toV(c.full) : undefined })),
    };
  };
  const runCtrlFold = async (study: string, fold: string, libObj: ReferenceLibraryData, queries: Map<string, ProbeSample[]>) => {
    const sigMap = new Map<string, string>();
    for (const [rt, arr] of queries) sigMap.set(asWindow(arr).map((s) => `${s.trial_key}:${s.raw_text}`).join("|"), rt);
    const batch = await evaluate({ study, fold, library: libObj, queries }, thresholds, new Set(), makeCompare(study, fold, sigMap) as any);
    for (const w of batch) ctrlRows.push(winToRow(w));
    if (study === "S1") {
      for (const [route, rows] of queries) {
        const samples = asWindow(rows), claim = identity(route);
        const leg = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
        const v5r = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v5" });
        const sVals: number[] = [];
        for (const ms of ROBUST_SEEDS) {
          const r14 = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v14", standardScoreSeed: structuralSeed(ms, `S1|${fold}|${route}|${claim}`) });
          sVals.push(r14.matchScore);
        }
        s1RobRows.push({ study: "S1", fold, route, kind: "same", claim, legacy: leg.matchScore, v5: v5r.matchScore, seeds: sVals });
      }
    }
  };

  for (const f of transfers(root, {})) await runCtrlFold(f.study, f.fold, f.library, f.queries);
  const gates = loadGateways(root, {});
  const s1Ref6Lib: ReferenceLibraryData = { models: [...gates.cf].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })), modelCount: gates.cf.size, version: "s1-d6", protocol: "rgb100", generatedAt: "" };
  for (const reps of natural) await runCtrlFold("S1_d6", reps.join(""), s1Ref6Lib, new Map([...gates.or].map(([id, rows]) => [id, partition(rows, reps, 60).ref])));
  const s2Pairs60 = [...deploymentPairs(root, {})].filter((x) => x.budget === 60);
  for (const { refs, pair } of sixDrawReferences(s2Pairs60)) {
    const lib6: ReferenceLibraryData = { models: [...refs].map(([id, rows]) => samplesToReferenceModel(rows, { id, isCustom: false })), modelCount: refs.size, version: "s2-d6", protocol: "rgb100", generatedAt: "" };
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
  const links: { model: string; paired_cf_id: string }[] = JSON.parse(readFileSync(join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"), "utf8")).targets;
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
    const models = [...early, ...background].map(([id, records]) => samplesToReferenceModel(records.filter((s) => s.rep <= depth), { id, isCustom: false }));
    const dLib: ReferenceLibraryData = { models, modelCount: models.length, generatedAt: "", version: "October", protocol: "rgb100" };
    for (const [name, corpus] of [["CF", gates.cf], ["OR", gates.or]] as const) {
      const study = `October_to_November_${name}_d${depth}`;
      const prevLen = ctrlRows.length;
      for (const reps of natural) {
        const queries = new Map([...corpus].map(([id, arr]) => [id, arr.filter((s) => reps.includes(s.rep))]));
        await runCtrlFold(study, reps.join(""), dLib, queries);
      }
      dateRows.push(...ctrlRows.slice(prevLen));
    }
  }

  // Round 26B/27 Silent Mixtures (WITH SHARED STRUCTURAL SEED BETWEEN far_third & far_third_telemetry!)
  const mixtureRows: Record<string, string | number>[] = [];
  let mixTelMismatch = 0;
  for (const [study, corpus, start] of [["s6a", s6Routes, 870], ["rebuilt", rebuilt, 430]] as const) {
    const acc = new Map<string, { n: number; legMatch: number; leg90: number; v5_90: number; v13_90: number; v14_90: number; drop5: number; drop13: number; drop14: number; f92d5: number; f92d14: number; f92u5: number; f92u14: number }>();
    const farBaseScores = new Map<string, number>();
    for (const fl of resample(corpus, start, start + 3)) {
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const mx of mixtures({ ...fl, study })) {
        const claim = identity(mx.route);
        const leg = await verifyEndpoint({ samples: mx.samples, claimedModel: claim, library: fl.library, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
        const cur = acc.get(mx.side) ?? { n: 0, legMatch: 0, leg90: 0, v5_90: 0, v13_90: 0, v14_90: 0, drop5: 0, drop13: 0, drop14: 0, f92d5: 0, f92d14: 0, f92u5: 0, f92u14: 0 };
        cur.n++;
        const ch = leg.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const qCells = groupSamplesByCell(mx.samples), rCells = rMap.get(claim)!;
        // Strip telemetry suffix so far_third and far_third_telemetry share IDENTICAL permutation seed!
        const seedSide = mx.side === "far_third_telemetry" ? "far_third" : mx.side;
        const sd = structuralSeed(MASTER_SEED, `mix|${study}|${fl.fold}|${mx.route}|${seedSide}`);
        const f92_5 = scorePolicy("standard60-v5", 92, 0, qCells, rCells);
        const f92_14 = scoreV14(92, 0, qCells, rCells, sd);
        cur.f92d5 += 92 - f92_5; cur.f92d14 += 92 - f92_14;
        if (f92_5 < 90) cur.f92u5++;
        if (f92_14 < 90) cur.f92u14++;
        let sc5 = leg.matchScore, sc13 = leg.matchScore, sc14 = leg.matchScore;
        if (leg.verdict === "match") {
          cur.legMatch++;
          sc5 = scorePolicy("standard60-v5", leg.matchScore, ch, qCells, rCells);
          sc13 = scorePolicy("standard60-v13", leg.matchScore, ch, qCells, rCells, sd);
          sc14 = scoreV14(leg.matchScore, ch, qCells, rCells, sd);
        }
        const pairKey = `${fl.fold}|${mx.route}`;
        if (mx.side === "far_third") farBaseScores.set(pairKey, f92_14);
        if (mx.side === "far_third_telemetry" && farBaseScores.get(pairKey) !== f92_14) mixTelMismatch++;
        if (leg.matchScore >= 90) cur.leg90++;
        if (sc5 >= 90) cur.v5_90++;
        if (sc13 >= 90) cur.v13_90++;
        if (sc14 >= 90) cur.v14_90++;
        cur.drop5 += leg.matchScore - sc5; cur.drop13 += leg.matchScore - sc13; cur.drop14 += leg.matchScore - sc14;
        acc.set(mx.side, cur);
      }
    }
    for (const [side, s] of acc) {
      mixtureRows.push({
        study, side, n: s.n, legMatch: s.legMatch, leg90: s.leg90, v5_90: s.v5_90, v13_90: s.v13_90, v14_90: s.v14_90,
        actDrop5: Number((s.drop5 / Math.max(1, s.legMatch)).toFixed(3)),
        actDrop13: Number((s.drop13 / Math.max(1, s.legMatch)).toFixed(3)),
        actDrop14: Number((s.drop14 / Math.max(1, s.legMatch)).toFixed(3)),
        f92Drop5: Number((s.f92d5 / s.n).toFixed(3)),
        f92Drop14: Number((s.f92d14 / s.n).toFixed(3)),
        f92Ratio: Number(((s.f92d14 / s.n) / Math.max(1e-9, s.f92d5 / s.n)).toFixed(3)),
        f92Under90_5: s.f92u5,
        f92Under90_14: s.f92u14,
      });
    }
  }
  writeBoth("mixtures", mixtureRows);

  // Wait for ALL parallel workers!
  console.log("\nWaiting for Gate 1B (3,600t), Gate 1BC-Diag, and Gate 2 workers...");
  await Promise.all([...g1bPromises, g1bcDiagPromise, ...g2Promises]);

  // =======================================================================
  // AGGREGATE GATE 1B (3,600-TRIAL) + GATE 1C (2,400-PANEL)
  // =======================================================================
  const g1bMerged: Record<string, { sum92: number; pos92: number; sum98: number; n: number }> = {};
  const g1bE2e = { 3: { leg95: 0, v14_95: 0 }, 12: { leg95: 0, v14_95: 0 } };
  for (let i = 0; i < nG1b; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g1b_shard_${i}.json`), "utf8"));
    for (const [k, v] of Object.entries<any>(d.acc)) {
      const c = g1bMerged[k] ?? { sum92: 0, pos92: 0, sum98: 0, n: 0 };
      c.sum92 += v.sum92; c.pos92 += v.pos92; c.sum98 += v.sum98; c.n += v.n;
      g1bMerged[k] = c;
    }
    for (const dep of [3, 12] as const) {
      g1bE2e[dep].leg95 += d.e2e[dep].leg95;
      g1bE2e[dep].v14_95 += d.e2e[dep].v14_95;
    }
  }
  const archNames = ["low_wide", "med_wide", "high_wide6", "high_narrow6", "mixed_real"] as const;
  const depths = [2, 3, 6, 12, 20] as const;
  let iidMaxMean92 = 0, iidMaxPos92Pct = 0, iidMaxMean98 = 0, iidDepthDrift92 = 0, allDepthEntDrift92 = 0;
  for (const arch of archNames) {
    const ms: number[] = [];
    for (const nY of depths) {
      const c = g1bMerged[`${arch}|${nY}|0`];
      assert.equal(c.n, 3600);
      const m92 = c.sum92 / c.n, p92 = (100 * c.pos92) / c.n, m98 = c.sum98 / c.n;
      ms.push(m92);
      iidMaxMean92 = Math.max(iidMaxMean92, m92);
      iidMaxPos92Pct = Math.max(iidMaxPos92Pct, p92);
      iidMaxMean98 = Math.max(iidMaxMean98, m98);
    }
    iidDepthDrift92 = Math.max(iidDepthDrift92, Math.max(...ms) - Math.min(...ms));
  }
  for (const nY of depths) {
    const ms = archNames.map((a) => g1bMerged[`${a}|${nY}|0`].sum92 / 3600);
    allDepthEntDrift92 = Math.max(allDepthEntDrift92, Math.max(...ms) - Math.min(...ms));
  }
  const holeMeans = [0, 2, 4].map((h) => g1bMerged[`mixed_real|6|${h}`].sum92 / 3600);
  const iidHoleDrift92 = Math.max(...holeMeans) - Math.min(...holeMeans);
  const e2e3v3Ratio = g1bE2e[3].v14_95 / Math.max(1, g1bE2e[3].leg95);
  const e2e3v12Ratio = g1bE2e[12].v14_95 / Math.max(1, g1bE2e[12].leg95);

  const diag1bc = JSON.parse(readFileSync(join(tmpDir, "g1bc_diag.json"), "utf8"));
  const g1v14_600 = (diag1bc.gate1_600 as Gate1PolicySummary[]).find((x) => x.policy === "standard60-v14")!;

  writeBoth("gate1", [
    ...(diag1bc.gate1_600 as Gate1PolicySummary[]).map((r) => ({
      bank: "600t_diag", policy: r.policy, selfPenalized: r.selfPenalized, selfReordered: r.selfReorderedPenalized,
      unbalancedMaxDrop: r.unbalancedMaxDrop, iidMaxMean92: Number(r.iidMaxMean92.toFixed(4)),
      iidMaxPos92Pct: Number(r.iidMaxPos92Pct.toFixed(2)), iidMaxMean98: Number(r.iidMaxMean98.toFixed(4)),
      iidDepthDrift92: Number(r.iidDepthDrift92.toFixed(4)), allDepthEntDrift92: Number(r.iidEntropyDrift92.toFixed(4)),
      iidHoleDrift92: Number(r.iidHoleDrift92.toFixed(4)), e2e3v3Pct: Number((100 * r.e2eNarrow3v3Same95Ratio).toFixed(2)),
      e2e3v12Pct: Number((100 * r.e2eNarrow3v12Same95Ratio).toFixed(2)),
    })),
    {
      bank: "3600t_primary", policy: "standard60-v14", selfPenalized: g1v14_600.selfPenalized, selfReordered: g1v14_600.selfReorderedPenalized,
      unbalancedMaxDrop: g1v14_600.unbalancedMaxDrop, iidMaxMean92: Number(iidMaxMean92.toFixed(4)),
      iidMaxPos92Pct: Number(iidMaxPos92Pct.toFixed(2)), iidMaxMean98: Number(iidMaxMean98.toFixed(4)),
      iidDepthDrift92: Number(iidDepthDrift92.toFixed(4)), allDepthEntDrift92: Number(allDepthEntDrift92.toFixed(4)),
      iidHoleDrift92: Number(iidHoleDrift92.toFixed(4)), e2e3v3Pct: Number((100 * e2e3v3Ratio).toFixed(2)),
      e2e3v12Pct: Number((100 * e2e3v12Ratio).toFixed(2)),
    },
  ]);

  console.log("\n=== GATE 1B (3,600-TRIAL PRIMARY) CHECKS ===");
  addCheck("Gate1B", "self_penalized_eq_0", g1v14_600.selfPenalized === 0, `${g1v14_600.selfPenalized}/${g1v14_600.selfTested}`);
  addCheck("Gate1B", "self_reordered_eq_0", g1v14_600.selfReorderedPenalized === 0, `${g1v14_600.selfReorderedPenalized}/${g1v14_600.selfTested}`);
  addCheck("Gate1B", "unbalanced_drop_eq_0", g1v14_600.unbalancedMaxDrop === 0, `maxDrop=${g1v14_600.unbalancedMaxDrop}`);
  addCheck("Gate1B", "iidMaxMean92_le_035", iidMaxMean92 <= 0.35, `${iidMaxMean92.toFixed(4)} <= 0.35`);
  addCheck("Gate1B", "iidMaxMean98_le_035", iidMaxMean98 <= 0.35, `${iidMaxMean98.toFixed(4)} <= 0.35`);
  addCheck("Gate1B", "iidMaxPos92Pct_le_15", iidMaxPos92Pct <= 15.0, `${iidMaxPos92Pct.toFixed(2)}% <= 15.0%`);
  addCheck("Gate1B", "iidDepthDrift92_le_015", iidDepthDrift92 <= 0.15, `${iidDepthDrift92.toFixed(4)} <= 0.15`);
  addCheck("Gate1B", "allDepthEntDrift92_le_015", allDepthEntDrift92 <= 0.15, `${allDepthEntDrift92.toFixed(4)} <= 0.15`);
  addCheck("Gate1B", "iidHoleDrift92_le_010", iidHoleDrift92 <= 0.10, `${iidHoleDrift92.toFixed(4)} <= 0.10`);
  addCheck("Gate1B", "e2eNarrow3v3_ge_90", e2e3v3Ratio >= 0.90, `${(100 * e2e3v3Ratio).toFixed(2)}% (${g1bE2e[3].v14_95}/${g1bE2e[3].leg95})`);
  addCheck("Gate1B", "e2eNarrow3v12_ge_90", e2e3v12Ratio >= 0.90, `${(100 * e2e3v12Ratio).toFixed(2)}% (${g1bE2e[12].v14_95}/${g1bE2e[12].leg95})`);
  addCheck("Gate1B", "rare_color_99_1_and_95_5_holm", diag1bc.rareFamilyHolmPass, JSON.stringify(diag1bc.rareSummary));

  const g1c = diag1bc.g1c;
  const g1cMae = g1c.maeSum / g1c.n;
  writeBoth("gate1c", [
    { metric: "mc_2400_mae", value: Number(g1cMae.toFixed(4)), limit: 0.08 },
    { metric: "mc_2400_ge2_count", value: g1c.ge2, limit: 12 },
    { metric: "mc_2400_bnd1_count", value: g1c.bnd1, limit: 24 },
    { metric: "mc_2400_flip90_count", value: g1c.flip90, limit: 24 },
    { metric: "mc_300_sub_bnd1_pct", value: Number(((100 * g1c.sub300.bnd1) / 300).toFixed(2)), limit: 1.0 },
    { metric: "exact_disagree", value: g1c.exactDisagree, limit: 0 },
    ...timingRows.map((r) => ({ metric: `solo_median_${r.workload}_ms`, value: r.medianMs, limit: r.workload === "on_lattice_d3" ? 30 : r.workload === "on_lattice_d20" ? 35 : r.workload === "on_lattice_d50" ? 50 : 999 })),
  ]);
  console.log("\n=== GATE 1C (2,400-PANEL STABILITY + SOLO TIMING) CHECKS ===");
  addCheck("Gate1C", "mc_mae_le_008", g1cMae <= 0.08, `${g1cMae.toFixed(4)} <= 0.08`);
  addCheck("Gate1C", "mc_ge2_le_12_of_2400", g1c.ge2 <= 12, `${g1c.ge2}/2400`);
  addCheck("Gate1C", "mc_bnd1_le_24_of_2400", g1c.bnd1 <= 24, `${g1c.bnd1}/2400 (${((100 * g1c.bnd1) / 2400).toFixed(2)}%)`);
  addCheck("Gate1C", "mc_flip90_le_24_of_2400", g1c.flip90 <= 24, `${g1c.flip90}/2400 (${((100 * g1c.flip90) / 2400).toFixed(2)}%)`);
  addCheck("Gate1C", "exact_disagree_eq_0", g1c.exactDisagree === 0, `${g1c.exactDisagree}`);
  addCheck("Gate1C", "solo_d3_le_30ms", soloMedians.on_lattice_d3 <= 30, `${soloMedians.on_lattice_d3.toFixed(2)} ms`);
  addCheck("Gate1C", "solo_d20_le_35ms", soloMedians.on_lattice_d20 <= 35, `${soloMedians.on_lattice_d20.toFixed(2)} ms`);
  addCheck("Gate1C", "solo_d50_le_50ms", soloMedians.on_lattice_d50 <= 50, `${soloMedians.on_lattice_d50.toFixed(2)} ms`);

  // =======================================================================
  // AGGREGATE GATE 2 SHARDS & VERIFY ALL PRE-REGISTERED CHECKS
  // =======================================================================
  const s6aR21: EvalRow[] = [], rebR21: EvalRow[] = [], s6aNew: EvalRow[] = [], rebNew: EvalRow[] = [];
  const sub39Rows: EvalRow[] = [], sub123Rows: EvalRow[] = [], cot78Rows: EvalRow[] = [];
  const allRobRows: any[] = [...s1RobRows];
  const allCotRobRows: any[] = [];
  let totalParity = v14ParityCount;
  for (let i = 0; i < nG2; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g2_shard_${i}.json`), "utf8"));
    s6aR21.push(...d.s6aR21); rebR21.push(...d.rebR21); s6aNew.push(...d.s6aNew); rebNew.push(...d.rebNew);
    sub39Rows.push(...d.sub39Out); sub123Rows.push(...d.sub123Out); cot78Rows.push(...d.cot78Out);
    allRobRows.push(...d.robOut); allCotRobRows.push(...d.cot78RobOut);
    totalParity += d.parityCount;
  }
  rmSync(tmpDir, { recursive: true, force: true });

  const summarizeStudy = (study: string, rows: EvalRow[], covTarget?: number) => {
    const out: Record<Method, any> = {} as any;
    for (const m of METHODS) {
      let sameN = 0, low = 0, s90 = 0, v5S90 = 0, kept90 = 0, altered = 0, o85 = 0, o88 = 0, o90 = 0, fAbv90 = 0, qInv90 = 0, b90N = 0, b90Sum = 0;
      const oldRoute90 = new Map<string, number>(), newRoute90 = new Map<string, number>();
      const byFold = new Map<string, { same: number[]; open: number[] }>();
      for (const r of rows) {
        const fk = `${r.study}|${r.fold}`;
        const fl = byFold.get(fk) ?? { same: [], open: [] };
        const sc = r.same?.[m], leg = r.same?.legacy, v5s = r.same?.v5;
        if (sc != null && leg != null && v5s != null) {
          sameN++;
          if (sc < 60) low++;
          if (sc >= 90) s90++;
          if (v5s >= 90) { v5S90++; if (sc >= 90) kept90++; }
          if (sc < leg) altered++;
          if (leg >= 90) oldRoute90.set(r.route, (oldRoute90.get(r.route) ?? 0) + 1);
          if (sc >= 90) newRoute90.set(r.route, (newRoute90.get(r.route) ?? 0) + 1);
          fl.same.push(sc);
        }
        let maxWrongFull = -1;
        for (const c of r.candidates) {
          const osc = c.open[m], fsc = c.full?.[m] ?? osc;
          fl.open.push(osc);
          if (osc >= 85) o85++;
          if (osc >= 88) o88++;
          if (osc >= 90) o90++;
          if (sc != null && c.full && fsc >= 90 && fsc > sc) fAbv90++;
          if (c.full && fsc > maxWrongFull) maxWrongFull = fsc;
          if (sc != null && leg != null && c.open.legacy >= 90 && leg >= 90) {
            b90N++; b90Sum += (c.open.legacy - osc) - (leg - sc);
          }
        }
        if (sc != null && maxWrongFull >= 90 && maxWrongFull > sc) qInv90++;
        byFold.set(fk, fl);
      }
      let wiped = 0, wiped10 = 0, lostHalf = 0;
      for (const [rt, oldC] of oldRoute90) {
        const nc = newRoute90.get(rt) ?? 0;
        if (nc === 0) wiped++;
        if (oldC >= 10 && nc === 0) wiped10++;
        if (nc * 2 <= oldC) lostHalf++;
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
      out[m] = {
        study, method: m, windows: rows.length, sameScored: sameN, low, same90: s90, v5Same90: v5S90, kept90,
        R90Pct: v5S90 > 0 ? Number(((100 * kept90) / v5S90).toFixed(3)) : 100,
        altered, open85: o85, open88: o88, open90: o90, fullAbove90: fAbv90, queryInv90: qInv90,
        I90Pct: sameN > 0 ? Number(((100 * qInv90) / sameN).toFixed(4)) : 0,
        both90N: b90N, both90Margin: b90N > 0 ? Number((b90Sum / b90N).toFixed(4)) : 0,
        covOpen: covTarget ? Number(covVal.toFixed(4)) : 0,
        wiped, wiped10, lostHalf,
      };
    }
    return out;
  };

  const s6aPool = [...s6aR21, ...s6aNew];
  const rebPool = [...rebR21, ...rebNew];
  const summaries: Array<[string, EvalRow[], number | undefined]> = [
    ["s6a_r21", s6aR21, 22],
    ["s6a_r22_new", s6aNew, 22],
    ["s6a_pooled", s6aPool, 22],
    ["rebuilt_r21", rebR21, 45],
    ["rebuilt_r22_new", rebNew, 45],
    ["rebuilt_pooled", rebPool, 45],
    ["historical_cot78", cot78Rows, 30],
    ["subset39", sub39Rows, undefined],
    ["subset123", sub123Rows, undefined],
  ];
  const ctrlStudies = [...new Set(ctrlRows.map((r) => r.study))];
  for (const cs of ctrlStudies) summaries.push([cs, ctrlRows.filter((r) => r.study === cs), undefined]);

  const summaryCsv: Record<string, string | number>[] = [];
  const sumByName = new Map<string, Record<Method, any>>();
  for (const [name, rows, cov] of summaries) {
    const res = summarizeStudy(name, rows, cov);
    sumByName.set(name, res);
    for (const m of METHODS) summaryCsv.push(res[m]);
  }
  writeBoth("summary", summaryCsv);

  // 5-seed robustness CSV
  const robCsv: Record<string, string | number>[] = [];
  for (const [label, list] of [["S1_same", allRobRows.filter((x) => x.study === "S1")], ["R22_same", allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "same")], ["R22_cand", allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "cand")]] as const) {
    const n = list.length;
    const all5Exact = list.filter((x) => new Set(x.seeds).size === 1).length;
    const spreadGe2 = list.filter((x) => Math.max(...x.seeds) - Math.min(...x.seeds) >= 2).length;
    const flip90 = list.filter((x) => x.seeds.some((s: number) => s >= 90) && x.seeds.some((s: number) => s < 90)).length;
    robCsv.push({
      group: label, n,
      all5ExactPct: Number(((100 * all5Exact) / Math.max(1, n)).toFixed(2)),
      spreadGe2Pct: Number(((100 * spreadGe2) / Math.max(1, n)).toFixed(2)),
      flip90AnyPct: Number(((100 * flip90) / Math.max(1, n)).toFixed(2)),
    });
  }
  writeBoth("seed_robustness", robCsv);

  // Evaluate ALL pre-registered Gate 2 checks
  console.log("\n=== GATE 2 HARD CHECKS ===");
  addCheck("Gate2", "prod_vs_candidate_parity_samples", totalParity >= 200, `checked=${totalParity}`);
  for (const blk of ["s6a_r21", "s6a_r22_new", "rebuilt_r21", "rebuilt_r22_new"] as const) {
    const r = sumByName.get(blk)!;
    const v14 = r.v14, v5 = r.v5, leg = r.legacy;
    addCheck("Gate2", `${blk}_R90_ge_98`, v14.kept90 * 100 >= 98 * v14.v5Same90, `${v14.R90Pct}% (${v14.kept90}/${v14.v5Same90})`);
    addCheck("Gate2", `${blk}_safety_wiped_lostHalf_low`, v14.wiped === 0 && v14.wiped10 === 0 && v14.lostHalf <= 1 && v14.low <= leg.low, `w=${v14.wiped}, w10=${v14.wiped10}, lh=${v14.lostHalf}, low=${v14.low}<=${leg.low}`);
    addCheck("Gate2", `${blk}_I90_rate_tol`, v14.I90Pct - v5.I90Pct <= 0.05, `${v14.I90Pct}% vs v5 ${v5.I90Pct}%`);
  }
  for (const pool of ["s6a_pooled", "rebuilt_pooled"] as const) {
    const r = sumByName.get(pool)!;
    const v14 = r.v14, v5 = r.v5;
    addCheck("Gate2", `${pool}_open90_le_v5`, v14.open90 <= v5.open90, `${v14.open90} <= ${v5.open90}`);
    addCheck("Gate2", `${pool}_open88_le_v5`, v14.open88 <= v5.open88, `${v14.open88} <= ${v5.open88}`);
    addCheck("Gate2", `${pool}_open85_lt_v5`, v14.open85 < v5.open85, `${v14.open85} < ${v5.open85}`);
    addCheck("Gate2", `${pool}_fullAbove90_le_v5`, v14.fullAbove90 <= v5.fullAbove90, `${v14.fullAbove90} <= ${v5.fullAbove90}`);
    addCheck("Gate2", `${pool}_I90_le_v5`, v14.queryInv90 <= v5.queryInv90, `${v14.queryInv90} <= ${v5.queryInv90}`);
    addCheck("Gate2", `${pool}_covOpen_lt_v5`, v14.covOpen < v5.covOpen, `${v14.covOpen} < ${v5.covOpen}`);
    addCheck("Gate2", `${pool}_both90Margin_ge_v5`, v14.both90Margin >= v5.both90Margin, `${v14.both90Margin} >= ${v5.both90Margin}`);
  }
  // Full historical_cot78 (1,560w)
  {
    const r = sumByName.get("historical_cot78")!;
    const v14 = r.v14, v5 = r.v5, leg = r.legacy;
    const o90DiffPct = (100 * (v14.open90 - v5.open90)) / v14.windows;
    const i90DiffPct = v14.I90Pct - v5.I90Pct;
    addCheck("Gate2", "cot78_R90_ge_98", v14.kept90 * 100 >= 98 * v14.v5Same90, `${v14.R90Pct}% (${v14.kept90}/${v14.v5Same90})`);
    addCheck("Gate2", "cot78_wiped0_low", v14.wiped === 0 && v14.low <= leg.low, `w=${v14.wiped}, low=${v14.low}<=${leg.low}`);
    addCheck("Gate2", "cot78_open85_le_v5", v14.open85 <= v5.open85, `${v14.open85} <= ${v5.open85}`);
    addCheck("Gate2", "cot78_both90Margin_ge_v5", v14.both90Margin >= v5.both90Margin, `${v14.both90Margin} >= ${v5.both90Margin}`);
    addCheck("Gate2", "cot78_I90_rate_tol", i90DiffPct <= 0.10, `${v14.queryInv90} (${v14.I90Pct}%) vs v5 ${v5.queryInv90} (${v5.I90Pct}%)`);
    addCheck("Gate2", "cot78_open90_rate_tol", o90DiffPct <= 0.25, `${v14.open90} vs v5 ${v5.open90} (${o90DiffPct >= 0 ? "+" : ""}${o90DiffPct.toFixed(3)}%)`);
  }
  // Controls & Cross-Date
  for (const ctrl of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin", "subset39", "subset123"] as const) {
    const r = sumByName.get(ctrl)!;
    const v14 = r.v14, v5 = r.v5, leg = r.legacy;
    addCheck("Gate2", `ctrl_${ctrl}_same90_and_low`, v14.same90 * 100 >= 95 * leg.same90 && v14.low <= leg.low, `s90=${v14.same90}/${leg.same90}, low=${v14.low}<=${leg.low}`);
    if (ctrl === "subset39" || ctrl === "subset123") {
      addCheck("Gate2", `ctrl_${ctrl}_open85_le_v5`, v14.open85 <= v5.open85, `${v14.open85} <= ${v5.open85}`);
    }
    if (ctrl === "builtin") {
      addCheck("Gate2", "ctrl_builtin_open90_and_open85_tol", v14.open90 <= v5.open90 && v14.open85 <= v5.open85 + 1, `o90=${v14.open90}<=${v5.open90}, o85=${v14.open85}<=${v5.open85}+1`);
    }
  }
  for (const dt of ["October_to_November_CF_d3", "October_to_November_OR_d3", "October_to_November_CF_d6", "October_to_November_OR_d6"] as const) {
    const r = sumByName.get(dt)!;
    addCheck("Gate2", `date_${dt}_no_extra_wipe`, r.v14.wiped <= r.v5.wiped, `wiped=${r.v14.wiped} <= v5 ${r.v5.wiped} (s90=${r.v14.same90} vs v5 ${r.v5.same90})`);
  }
  // Mixtures hard checks
  for (const st of ["s6a", "rebuilt"] as const) {
    const row = mixtureRows.find((r) => r.study === st && r.side === "far_third")!;
    addCheck("Gate2", `mix_${st}_far_third_ratio_ge_170`, Number(row.f92Ratio) >= 1.70, `${row.f92Ratio}x (f92: ${row.f92Drop14} vs v5 ${row.f92Drop5})`);
    addCheck("Gate2", `mix_${st}_far_third_act90_le_v5`, Number(row.v14_90) <= Number(row.v5_90), `act>=90: ${row.v14_90} <= v5 ${row.v5_90}`);
  }
  addCheck("Gate2", "mix_telemetry_invariance_exact", mixTelMismatch === 0, `mismatches=${mixTelMismatch}`);

  // 5-seed robustness check (>= 4/5 seeds preserve R90 >= 98% on R22_same & S1_same)
  {
    const s1List = allRobRows.filter((x) => x.study === "S1");
    const r22List = allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "same");
    let s1PassSeeds = 0, r22PassSeeds = 0;
    for (let si = 0; si < ROBUST_SEEDS.length; si++) {
      const s1Keep = s1List.filter((x) => x.v5 >= 90 && x.seeds[si] >= 90).length;
      const s1V5 = s1List.filter((x) => x.v5 >= 90).length;
      if (s1Keep * 100 >= 95 * s1V5) s1PassSeeds++;
      const r22Keep = r22List.filter((x) => x.v5 >= 90 && x.seeds[si] >= 90).length;
      const r22V5 = r22List.filter((x) => x.v5 >= 90).length;
      if (r22Keep * 100 >= 98 * r22V5) r22PassSeeds++;
    }
    addCheck("Gate2", "robust_5seed_S1_and_R22", s1PassSeeds >= 4 && r22PassSeeds >= 4, `S1=${s1PassSeeds}/5, R22=${r22PassSeeds}/5`);
  }

  writeBoth("checks_gates12", checks.map((c) => ({ gate: c.gate, name: c.name, pass: +c.pass, detail: c.detail })));
  const passedCount = checks.filter((c) => c.pass).length;
  const allPassed = passedCount === checks.length;
  writeFileSync(join(outDir, "gates12_verdict.json"), JSON.stringify({ allPassed, passedCount, totalChecks: checks.length, failed: checks.filter((c) => !c.pass) }, null, 2));
  console.log(`\n=============================================================`);
  console.log(`ROUND 30 GATES 1 & 2 VERDICT: ${allPassed ? "ALL PASS" : "FAILED"} (${passedCount}/${checks.length})`);
  if (!allPassed) {
    console.log("FAILED CHECKS:");
    for (const f of checks.filter((c) => !c.pass)) console.log(`  - [${f.gate}] ${f.name}: ${f.detail}`);
    console.log("Gate 3 remains SEALED. Do NOT unbox gate3-locked.jsonl.");
  } else {
    console.log("Gates 1 & 2 passed 100%! Ready for ONE-SHOT --phase=gate3.");
  }
  console.log(`=============================================================`);
  process.exit(allPassed ? 0 : 1);
}

// =========================================================================
// PHASE 2: ONE-SHOT SEALED GATE 3 UNBOXING (--phase=gate3)
// =========================================================================
{
  const g12Path = join(outDir, "gates12_verdict.json");
  assert(existsSync(g12Path), "Must run --phase=gates12 and pass 100% before --phase=gate3!");
  const g12Verdict = JSON.parse(readFileSync(g12Path, "utf8"));
  assert.equal(g12Verdict.allPassed, true, `Gates 1 & 2 did not pass (${g12Verdict.passedCount}/${g12Verdict.totalChecks}); Gate 3 blocked!`);
  verifyFullCorpusSeal();
  console.log("[seal] Full sealed-corpus.sha256 verified OK! Authorizing ONE-SHOT Gate 3 evaluation on gate3-locked.jsonl...");

  const splitLock = JSON.parse(readFileSync("outputs/gate3-20261219/split-lock.json", "utf8"));
  const devSet = new Set<string>(splitLock.new_dev);
  const lockedSet = new Set<string>(splitLock.gate3_locked);
  const recs = readFileSync("outputs/gate3-20261219/clean/gate3-locked.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));

  // G3-H0 integrity assertions
  const seenIds = new Set<string>(recs.map((r: any) => r.target_id));
  const overlapWithDev = [...seenIds].filter((id) => devSet.has(id));
  const unknownIds = [...seenIds].filter((id) => !lockedSet.has(id));
  const backfillLeaks = recs.filter((r: any) => r.wave === "B5_shallow_backfill" || r.rep >= 101);
  assert.equal(overlapWithDev.length, 0, `Identity leak from new_dev: ${overlapWithDev}`);
  assert.equal(unknownIds.length, 0, `Unexpected locked ids: ${unknownIds}`);
  assert.equal(backfillLeaks.length, 0, `B5 backfill contamination: ${backfillLeaks.length}`);

  // Spawn 10 parallel workers for G3-S (460w), G3-C (280w), and G3-M (10,120 all-donor mixtures!)
  const nG3 = Math.min(10, cpus().length);
  console.log(`Spawning ${nG3} Gate-3 primary workers (G3-S 460w + G3-C 280w + G3-M 10,120 mixtures)...`);
  const g3Promises = Array.from({ length: nG3 }, (_, i) => spawnWorker(["--worker-g3-shard", String(i), String(nG3)], `g3-${i}`));

  // Concurrently run ALL 11 Mandatory Structured Gate-3 Diagnostics in parent!
  const maskG3 = (r: any): ProbeSample => ({
    trial_key: r.trial_key, timestamp_utc: "2026-12-19T00:00:00Z", claimed_model: "masked", target_id: "masked",
    reported_model: null, provider: null, task_id: r.task_id, condition: r.condition, format: r.format, lang: r.lang,
    temperature: r.temperature ?? 1.0, rep: r.rep, latency_ms: 100, raw_text: r.raw_text || "",
    explicit_reasoning: r.explicit_reasoning || undefined,
    parsed: parseColorResponse(r.raw_text || "", r.format, r.explicit_reasoning || ""),
  });
  const diagRows: Record<string, string | number>[] = [];
  let scheduleExclusionOk = true;

  // Diagnostic helper: evaluate a 60-call window against official library
  const evalAgainstOfficial = async (diagName: string, groupKey: string, samples: ProbeSample[], claim: string, seedKey: string) => {
    const sd = structuralSeed(MASTER_SEED, seedKey);
    const rLeg = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "legacy" });
    const r5 = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "standard60-v5" });
    const r14 = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "standard60-v14", standardScoreSeed: sd });
    diagRows.push({
      diagnostic: diagName, item: groupKey, claimed: claim, nCalls: samples.length,
      verdictLeg: rLeg.verdict, profile: rLeg.reasoningProfileUsed ?? "standard",
      legacy: rLeg.matchScore, v5: r5.matchScore, v14: r14.matchScore,
      activated14: +(r14.scoreBreakdown?.standardScore?.version === "standard60-v14"),
    });
    return { rLeg, r5, r14 };
  };

  // D1 & D3: Anthropic Official Direct (A1) & OpenRouter Standard (B1/B2) vs Official Library
  for (const [wave, dName, maxWin] of [["A1_official_std", "D1_A1_direct_vs_official", 3], ["B1_std_main", "D3_B1_or_vs_official", 2], ["B2_perplexity", "D9_perplexity_vs_official", 3], ["B2_twins_extra", "D10_B2_extra_vs_official", 2]] as const) {
    const byId = new Map<string, any[]>();
    for (const r of recs) if (r.wave === wave) { const a = byId.get(r.target_id) ?? []; a.push(r); byId.set(r.target_id, a); }
    for (const [id, list] of [...byId.entries()].sort()) {
      const repsAll = [...new Set(list.map((x) => x.rep as number))].sort((a, b) => a - b);
      for (let w = 0; w < maxWin; w++) {
        const wReps = repsAll.slice(w * 3, w * 3 + 3);
        if (wReps.length < 3) continue;
        const win = list.filter((x) => wReps.includes(x.rep)).map((x) => {
          const m = maskG3(x);
          const nr = wReps.indexOf(x.rep) + 1;
          return { ...m, rep: nr, trial_key: `${m.task_id}|${m.lang}|${nr}` };
        });
        if (win.length >= 55) await evalAgainstOfficial(dName, `${id}#w${w + 1}`, win, id, `diag|${dName}|${id}|w${w + 1}`);
      }
    }
  }

  // D4 & D5: Fresh CoT (B3a/B3b & A2 Direct CoT) vs Official Library
  for (const [waves, dName] of [[["B3a_cot_core", "B3b_cot_extra"], "D4_B3_cot_vs_official"], [["A2_official_cot"], "D5_A2_direct_cot_vs_official"]] as const) {
    const byId = new Map<string, any[]>();
    for (const r of recs) if ((waves as readonly string[]).includes(r.wave)) { const a = byId.get(r.target_id) ?? []; a.push(r); byId.set(r.target_id, a); }
    for (const [id, list] of [...byId.entries()].sort()) {
      const w1 = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (w1.length >= 55) await evalAgainstOfficial(dName, `${id}#w1`, w1, id, `diag|${dName}|${id}|w1`);
    }
  }

  // D2: Anthropic Direct (A1) vs Fresh OpenRouter (B1) on the 3 shared locked identities
  {
    const a1ById = new Map<string, any[]>();
    const b1ById = new Map<string, any[]>();
    for (const r of recs) {
      if (r.wave === "A1_official_std") { const a = a1ById.get(r.target_id) ?? []; a.push(r); a1ById.set(r.target_id, a); }
      if (r.wave === "B1_std_main") { const a = b1ById.get(r.target_id) ?? []; a.push(r); b1ById.set(r.target_id, a); }
    }
    for (const [id, aList] of [...a1ById.entries()].sort()) {
      const bList = b1ById.get(id);
      if (!bList) continue;
      const bRef = samplesToReferenceModel(bList.filter((x) => x.rep >= 1 && x.rep <= 6).map(maskG3), { id, isCustom: false });
      const bLib: ReferenceLibraryData = { version: "g3-b1", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [bRef] };
      const aWin = aList.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (aWin.length >= 55) {
        const sd = structuralSeed(MASTER_SEED, `diag|D2_A1_vs_B1|${id}`);
        const rL = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "legacy" });
        const r5 = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "standard60-v5" });
        const r14 = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "standard60-v14", standardScoreSeed: sd });
        diagRows.push({
          diagnostic: "D2_A1_direct_vs_B1_or", item: id, claimed: id, nCalls: aWin.length,
          verdictLeg: rL.verdict, profile: "fresh_b1_d6", legacy: rL.matchScore, v5: r5.matchScore, v14: r14.matchScore,
          activated14: +(r14.scoreBreakdown?.standardScore?.version === "standard60-v14"),
        });
      }
    }
  }

  // D7: B4a Cross-provider quantization drift vs Official Library
  {
    const byCfg = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4a_provider_quant") { const k = `${r.target_id}|${r.route_tag ?? r.provider}`; const a = byCfg.get(k) ?? []; a.push(r); byCfg.set(k, a); }
    for (const [cfg, list] of [...byCfg.entries()].sort()) {
      const id = cfg.split("|")[0];
      const w1 = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (w1.length >= 55) await evalAgainstOfficial("D7_B4a_provider_quant", cfg, w1, id, `diag|D7|${cfg}`);
    }
  }

  // D8: B4b Real perturbations (PRESERVING ACTUAL TEMPERATURE/METADATA + schedule exclusion check + separate RGB counterfactual)
  {
    const byCfg = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4b_perturb") { const k = `${r.target_id}|${r.perturbation ?? "p"}`; const a = byCfg.get(k) ?? []; a.push(r); byCfg.set(k, a); }
    for (const [cfg, list] of [...byCfg.entries()].sort()) {
      const id = cfg.split("|")[0];
      const win = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (win.length < 55) continue;
      const { r14 } = await evalAgainstOfficial("D8_B4b_perturb_prod", cfg, win, id, `diag|D8|${cfg}`);
      const isNonUnitTemp = win.some((s) => (s.temperature ?? 1) !== 1);
      if (isNonUnitTemp && r14.scoreBreakdown?.standardScore !== undefined) scheduleExclusionOk = false;
      if (isNonUnitTemp) {
        const refM = library.models.find((m) => m.id === id);
        if (refM) {
          const qC = groupSamplesByCell(win);
          const rC = Object.fromEntries(Object.keys(qC).filter((k) => refM.cells[k]).map((k) => [k, summarizeReferenceCell(refM.cells[k])]));
          const sd = structuralSeed(MASTER_SEED, `diag|D8_cf|${cfg}`);
          const cf5 = scorePolicy("standard60-v5", 92, 0, qC, rC);
          const cf14 = scoreV14(92, 0, qC, rC, sd);
          diagRows.push({
            diagnostic: "D8_B4b_nonunit_temp_rgb_cf92", item: cfg, claimed: id, nCalls: win.length,
            verdictLeg: "cf_fixed92", profile: `temp=${win[0]?.temperature}`, legacy: 92, v5: cf5, v14: cf14, activated14: 1,
          });
        }
      }
    }
  }

  // D11: Implicit CSS / Stealth schedule exclusion verification (MUST NOT activate standard60!)
  {
    const byId = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4c_stealth" || r.wave === "A3_official_stealth") { const k = `${r.wave}|${r.target_id}`; const a = byId.get(k) ?? []; a.push(r); byId.set(k, a); }
    for (const [k, list] of [...byId.entries()].sort()) {
      const id = k.split("|")[1];
      const win = list.map(maskG3);
      const { r14 } = await evalAgainstOfficial("D11_stealth_exclusion", k, win, id, `diag|D11|${k}`);
      if (r14.scoreBreakdown?.standardScore !== undefined) scheduleExclusionOk = false;
    }
  }

  // Wait for all Gate-3 primary workers!
  await Promise.all(g3Promises);
  const allG3Wins: any[] = [];
  const allG3Mix: any[] = [];
  let g3ParityTotal = v14ParityCount;
  for (let i = 0; i < nG3; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g3_shard_${i}.json`), "utf8"));
    allG3Wins.push(...d.winRows);
    allG3Mix.push(...d.mixRows);
    g3ParityTotal += d.parityCount;
  }
  rmSync(tmpDir, { recursive: true, force: true });

  // Named locked twin families diagnostic (D6) on G3-S
  const TWIN_FAMILIES: Array<[string, string]> = [
    ["openai/gpt-6.2-astra", "openai/gpt-6.3-astra"],
    ["anthropic/claude-fable-5.1", "anthropic/claude-fable-5.2"],
    ["perplexity/sonar", "perplexity/sonar-pro"],
    ["z-ai/glm-5.3", "z-ai/glm-5.4"],
    ["qwen/qwen3.8-2.4t-a95b", "qwen/qwen4-max"],
    ["qwen/qwen3.8-2.4t-a95b", "qwen/qwen3.7-max"],
    ["qwen/qwen4-max", "qwen/qwen3.7-max"],
  ];
  const g3sWins = allG3Wins.filter((w) => w.stratum === "G3-S");
  const g3cWins = allG3Wins.filter((w) => w.stratum === "G3-C");
  for (const [a, b] of TWIN_FAMILIES) {
    for (const [src, tgt] of [[a, b], [b, a]]) {
      const pairs = g3sWins.filter((w) => w.id === src).flatMap((w) => w.wrongs.filter((x: any) => x.claim === tgt));
      if (!pairs.length) continue;
      const n = pairs.length;
      diagRows.push({
        diagnostic: "D6_named_twins_G3S", item: `${src}->${tgt}`, claimed: tgt, nCalls: n,
        verdictLeg: `act>=82:${pairs.filter((p: any) => p.open.legacy >= 82).length}`,
        profile: `90-95:${pairs.filter((p: any) => p.open.legacy >= 90 && p.open.legacy <= 95).length}`,
        legacy: Number((pairs.reduce((s: number, p: any) => s + p.open.legacy, 0) / n).toFixed(2)),
        v5: Number((pairs.reduce((s: number, p: any) => s + p.open.v5, 0) / n).toFixed(2)),
        v14: Number((pairs.reduce((s: number, p: any) => s + p.open.v14, 0) / n).toFixed(2)),
        activated14: pairs.filter((p: any) => p.open.v14 < p.open.legacy).length,
      });
    }
  }
  writeBoth("gate3_diagnostics", diagRows);

  // =======================================================================
  // EVALUATE ALL HARD GATE-3 CHECKS (G3-H0 .. G3-H4)
  // =======================================================================
  const g3Checks: Array<{ gate: string; name: string; pass: boolean; detail: string }> = [];
  const addG3 = (gate: string, name: string, pass: boolean, detail: string) => {
    g3Checks.push({ gate, name, pass, detail });
    console.log(`  [${pass ? "PASS" : "FAIL"}] ${gate} ${name}: ${detail}`);
  };

  const stdIdCount = new Set(g3sWins.map((w) => w.id)).size;
  const cotIdCount = new Set(g3cWins.map((w) => w.id)).size;
  const activeSourceIds = new Set(
    allG3Wins.filter((w) => w.wrongs.some((x: any) => x.open.legacy >= 82)).map((w) => w.id),
  );
  console.log("\n=== GATE 3 HARD CHECKS (G3-H0 .. G3-H4) ===");
  addG3("G3-H0", "integrity_and_evaluability",
    overlapWithDev.length === 0 && backfillLeaks.length === 0 && stdIdCount >= 21 && cotIdCount >= 12 && activeSourceIds.size >= 10,
    `stdIds=${stdIdCount}/23, cotIds=${cotIdCount}/14, activeSrcIds=${activeSourceIds.size}, devOverlap=0, b5Leak=0`,
  );

  // Primary strata summary (G3-S & G3-C)
  const g3PrimaryCsv: Record<string, string | number>[] = [];
  const evalStratumSummary = (stratum: "G3-S" | "G3-C", wins: any[], r90Min: number, dedTol: number) => {
    const ids = [...new Set(wins.map((w) => w.id))].sort();
    let v5PosIds = 0, wiped5 = 0, wiped14 = 0, lh5 = 0, lh14 = 0;
    let sumV5Same90 = 0, sumKept90 = 0, meanDed5Id = 0, meanDed14Id = 0;
    let low5 = 0, low14 = 0, lowLeg = 0;
    let o90_5 = 0, o90_14 = 0, o85_5 = 0, o85_14 = 0, i90_5 = 0, i90_14 = 0, tieI90_5 = 0, tieI90_14 = 0;
    for (const id of ids) {
      const sub = wins.filter((w) => w.id === id);
      const leg90 = sub.filter((w) => w.same.legacy >= 90).length;
      const s5 = sub.filter((w) => w.same.v5 >= 90).length;
      const s14 = sub.filter((w) => w.same.v14 >= 90).length;
      const kept = sub.filter((w) => w.same.v5 >= 90 && w.same.v14 >= 90).length;
      if (s5 > 0) v5PosIds++;
      if (leg90 > 0 && s5 === 0) wiped5++;
      if (leg90 > 0 && s14 === 0) wiped14++;
      if (s5 > 0 && s14 * 2 <= s5) lh14++;
      if (leg90 > 0 && s5 * 2 <= leg90) lh5++;
      sumV5Same90 += s5; sumKept90 += kept;
      meanDed5Id += sub.reduce((a, w) => a + w.same.ded5, 0) / sub.length;
      meanDed14Id += sub.reduce((a, w) => a + w.same.ded14, 0) / sub.length;
      for (const w of sub) {
        if (w.same.legacy < 60) lowLeg++;
        if (w.same.v5 < 60) low5++;
        if (w.same.v14 < 60) low14++;
        const maxO5 = Math.max(-1, ...w.wrongs.map((x: any) => x.open.v5));
        const maxO14 = Math.max(-1, ...w.wrongs.map((x: any) => x.open.v14));
        if (maxO5 >= 90) o90_5++;
        if (maxO14 >= 90) o90_14++;
        if (maxO5 >= 85) o85_5++;
        if (maxO14 >= 85) o85_14++;
        const maxF5 = Math.max(-1, ...w.wrongs.map((x: any) => x.full.v5));
        const maxF14 = Math.max(-1, ...w.wrongs.map((x: any) => x.full.v14));
        if (maxF5 >= 90 && maxF5 > w.same.v5) i90_5++;
        if (maxF14 >= 90 && maxF14 > w.same.v14) i90_14++;
        if (maxF5 >= 90 && maxF5 === w.same.v5) tieI90_5++;
        if (maxF14 >= 90 && maxF14 === w.same.v14) tieI90_14++;
      }
    }
    meanDed5Id /= Math.max(1, ids.length);
    meanDed14Id /= Math.max(1, ids.length);
    const r90Pct = sumV5Same90 > 0 ? (100 * sumKept90) / sumV5Same90 : 0;

    g3PrimaryCsv.push({
      stratum, ids: ids.length, windows: wins.length, v5PosIds, v5Same90: sumV5Same90, kept90: sumKept90,
      R90Pct: Number(r90Pct.toFixed(3)), wiped5, wiped14, lostHalf14vsV5: lh14,
      meanDed5Id: Number(meanDed5Id.toFixed(4)), meanDed14Id: Number(meanDed14Id.toFixed(4)),
      lowLeg, low5, low14, qOpen90_5: o90_5, qOpen90_14: o90_14, qOpen85_5: o85_5, qOpen85_14: o85_14,
      qI90_5: i90_5, qI90_14: i90_14, tieI90_5, tieI90_14,
    });

    addG3("G3-H1", `${stratum}_R90_ge_${r90Min}`, v5PosIds >= 5 && sumKept90 * 100 >= r90Min * sumV5Same90, `${r90Pct.toFixed(2)}% (${sumKept90}/${sumV5Same90}, v5PosIds=${v5PosIds})`);
    addG3("G3-H1", `${stratum}_no_extra_wipe_or_lostHalf_or_low`, wiped14 <= wiped5 && lh14 === 0 && low14 <= lowLeg, `wiped=${wiped14}<=${wiped5}, lh14=${lh14}, low=${low14}<=${lowLeg}`);
    addG3("G3-H1", `${stratum}_meanDed_inc_le_${dedTol}`, meanDed14Id - meanDed5Id <= dedTol, `${meanDed14Id.toFixed(4)} vs v5 ${meanDed5Id.toFixed(4)} (diff=${(meanDed14Id - meanDed5Id).toFixed(4)})`);
    addG3("G3-H2", `${stratum}_query_open90_le_v5`, o90_14 <= o90_5, `${o90_14} <= ${o90_5}`);
    addG3("G3-H2", `${stratum}_query_open85_le_v5`, o85_14 <= o85_5, `${o85_14} <= ${o85_5}`);
    addG3("G3-H2", `${stratum}_query_I90_le_v5`, i90_14 <= i90_5, `${i90_14} <= ${i90_5} (ties: ${tieI90_14} vs ${tieI90_5})`);
  };
  evalStratumSummary("G3-S", g3sWins, 98, 0.10);
  evalStratumSummary("G3-C", g3cWins, 97, 0.15);
  writeBoth("gate3_primary", g3PrimaryCsv);

  // Pooled equal-identity active wrong-claim deduction & margin + conditional both90Margin
  {
    const byId = new Map<string, { wDed5: number[]; wDed14: number[]; marg5: number[]; marg14: number[] }>();
    let b90N = 0, b90Sum5 = 0, b90Sum14 = 0;
    const b90Ids = new Set<string>();
    for (const w of allG3Wins) {
      for (const x of w.wrongs) {
        if (x.open.legacy >= 82) {
          const cur = byId.get(w.id) ?? { wDed5: [], wDed14: [], marg5: [], marg14: [] };
          cur.wDed5.push(x.open.legacy - x.open.v5);
          cur.wDed14.push(x.open.legacy - x.open.v14);
          cur.marg5.push(w.same.v5 - x.open.v5);
          cur.marg14.push(w.same.v14 - x.open.v14);
          byId.set(w.id, cur);
        }
        if (w.same.legacy >= 90 && x.open.legacy >= 90) {
          b90N++; b90Ids.add(w.id);
          b90Sum5 += (x.open.legacy - x.open.v5) - (w.same.legacy - w.same.v5);
          b90Sum14 += (x.open.legacy - x.open.v14) - (w.same.legacy - w.same.v14);
        }
      }
    }
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
    const idWDed5 = avg([...byId.values()].map((v) => avg(v.wDed5)));
    const idWDed14 = avg([...byId.values()].map((v) => avg(v.wDed14)));
    const idMarg5 = avg([...byId.values()].map((v) => avg(v.marg5)));
    const idMarg14 = avg([...byId.values()].map((v) => avg(v.marg14)));
    addG3("G3-H2", "pooled_active_wrong_ded_ge_v5", idWDed14 >= idWDed5 - 0.02, `v14=${idWDed14.toFixed(4)} vs v5=${idWDed5.toFixed(4)} (${byId.size} active ids)`);
    addG3("G3-H2", "pooled_active_margin_ge_v5", idMarg14 >= idMarg5 - 0.02, `v14=${idMarg14.toFixed(4)} vs v5=${idMarg5.toFixed(4)}`);
    if (b90N >= 20 && b90Ids.size >= 5) {
      addG3("G3-H2", "conditional_both90Margin_ge_v5", b90Sum14 >= b90Sum5, `v14=${(b90Sum14 / b90N).toFixed(4)} vs v5=${(b90Sum5 / b90N).toFixed(4)} (n=${b90N}, ids=${b90Ids.size})`);
    } else {
      console.log(`  [INFO] G3-H2 both90Margin descriptive only (support n=${b90N}, ids=${b90Ids.size} < 20/5): v14=${b90N ? (b90Sum14 / b90N).toFixed(4) : "n/a"} vs v5=${b90N ? (b90Sum5 / b90N).toFixed(4) : "n/a"}`);
    }
  }

  // G3-H3: All-donor 1/3 silent mixtures (equal recipient & donor weights + two-way identity bootstrap + LORO!)
  {
    const recIds = [...new Set(allG3Mix.map((m) => m.recId))].sort();
    // Clean fixed92 deduction per (recId, partId) from G3-S
    const cleanMap = new Map<string, { d5: number; d14: number }>();
    for (const w of g3sWins) cleanMap.set(`${w.id}|${w.partId}`, { d5: 92 - w.sameFixed92.v5, d14: 92 - w.sameFixed92.v14 });

    // Build recipient x donor matrix of mean (across 20 partitions) metrics!
    const mat = new Map<string, { d5: number; d14: number; u5: number; u14: number; act90_5: number; act90_14: number; delta: number; legDist: number }>();
    const grouped = new Map<string, any[]>();
    for (const r of allG3Mix) {
      const k = `${r.recId}|${r.donId}`;
      const a = grouped.get(k) ?? []; a.push(r); grouped.set(k, a);
    }
    let telMismatches = 0;
    for (const r of allG3Mix) if (!r.telMatch) telMismatches++;

    for (const [k, list] of grouped) {
      const n = list.length;
      let d5 = 0, d14 = 0, u5 = 0, u14 = 0, a5 = 0, a14 = 0, del = 0, ld = 0;
      for (const r of list) {
        const cl = cleanMap.get(`${r.recId}|${r.partId}`)!;
        const md5 = 92 - r.v5F92, md14 = 92 - r.v14F92;
        d5 += md5; d14 += md14;
        if (r.v5F92 < 90) u5++;
        if (r.v14F92 < 90) u14++;
        if (r.v5Act >= 90) a5++;
        if (r.v14Act >= 90) a14++;
        del += (md14 - cl.d14) - (md5 - cl.d5);
        ld += r.legDist;
      }
      mat.set(k, { d5: d5 / n, d14: d14 / n, u5: u5 / n, u14: u14 / n, act90_5: a5 / n, act90_14: a14 / n, delta: del / n, legDist: ld / n });
    }

    // Equal recipient & donor weight aggregates + far-donor (top-50% farthest donors per recipient by candidate-independent legDist!)
    let sumD5 = 0, sumD14 = 0, sumU5 = 0, sumU14 = 0, sumA5 = 0, sumA14 = 0, sumDelta = 0;
    let farD5 = 0, farD14 = 0, farN = 0;
    const deltaByRec: number[] = [];
    for (const rec of recIds) {
      const donEntries = recIds.filter((d) => d !== rec).map((d) => ({ d, ...mat.get(`${rec}|${d}`)! }));
      const kN = donEntries.length;
      const rD5 = donEntries.reduce((s, e) => s + e.d5, 0) / kN;
      const rD14 = donEntries.reduce((s, e) => s + e.d14, 0) / kN;
      const rU5 = donEntries.reduce((s, e) => s + e.u5, 0) / kN;
      const rU14 = donEntries.reduce((s, e) => s + e.u14, 0) / kN;
      const rA5 = donEntries.reduce((s, e) => s + e.act90_5, 0) / kN;
      const rA14 = donEntries.reduce((s, e) => s + e.act90_14, 0) / kN;
      const rDel = donEntries.reduce((s, e) => s + e.delta, 0) / kN;
      sumD5 += rD5; sumD14 += rD14; sumU5 += rU5; sumU14 += rU14; sumA5 += rA5; sumA14 += rA14; sumDelta += rDel;
      deltaByRec.push(rDel);
      // Top-50% farthest donors by frozen candidate-independent legacy distance
      const sortedFar = [...donEntries].sort((a, b) => b.legDist - a.legDist).slice(0, Math.floor(kN / 2));
      for (const e of sortedFar) { farD5 += e.d5; farD14 += e.d14; farN++; }
    }
    const R = recIds.length;
    const meanD5 = sumD5 / R, meanD14 = sumD14 / R;
    const meanU5 = sumU5 / R, meanU14 = sumU14 / R;
    const meanA5 = sumA5 / R, meanA14 = sumA14 / R;
    const meanDelta = sumDelta / R;
    const farMeanD5 = farD5 / farN, farMeanD14 = farD14 / farN;
    const posRecCount = deltaByRec.filter((v) => v > 0).length;
    const minLoroDelta = Math.min(...deltaByRec.map((_, i) => (sumDelta - deltaByRec[i]) / (R - 1)));

    // Two-way shared-role identity bootstrap (2,000 resamples of the R identities; keep all off-diagonal pairs (i, j) where sampled id_a != id_b!)
    const bootRng = mkLcg(structuralSeed(MASTER_SEED, "G3-M_twoway_boot"));
    const bootVals: number[] = [];
    for (let b = 0; b < 2000; b++) {
      const sampleIdx = Array.from({ length: R }, () => Math.floor(bootRng() * R));
      let bSum = 0, bCnt = 0;
      for (let i = 0; i < R; i++) {
        for (let j = 0; j < R; j++) {
          const ri = recIds[sampleIdx[i]], dj = recIds[sampleIdx[j]];
          if (ri === dj) continue;
          bSum += mat.get(`${ri}|${dj}`)!.delta;
          bCnt++;
        }
      }
      bootVals.push(bSum / Math.max(1, bCnt));
    }
    bootVals.sort((a, b) => a - b);
    const bootLower95 = bootVals[Math.floor(0.05 * bootVals.length)];

    writeBoth("gate3_mixtures", [
      {
        stratum: "G3-M_all_donor", recipients: R, pairs: allG3Mix.length,
        meanD5: Number(meanD5.toFixed(4)), meanD14: Number(meanD14.toFixed(4)),
        ratioD: Number((meanD14 / Math.max(1e-9, meanD5)).toFixed(3)),
        diffD: Number((meanD14 - meanD5).toFixed(4)),
        cross90_5: Number(meanU5.toFixed(4)), cross90_14: Number(meanU14.toFixed(4)),
        ratioCross90: Number((meanU14 / Math.max(1e-9, meanU5)).toFixed(3)),
        actSurv90_5: Number(meanA5.toFixed(4)), actSurv90_14: Number(meanA14.toFixed(4)),
        farMeanD5: Number(farMeanD5.toFixed(4)), farMeanD14: Number(farMeanD14.toFixed(4)),
        farRatioD: Number((farMeanD14 / Math.max(1e-9, farMeanD5)).toFixed(3)),
        cleanAdjDelta: Number(meanDelta.toFixed(4)), posRecCount, minLoroDelta: Number(minLoroDelta.toFixed(4)),
        twoWayBootL95: Number(bootLower95.toFixed(4)),
      },
    ]);

    addG3("G3-H3", "mix_all_donor_ratio_ge_130_and_diff_ge_030", meanD14 >= 1.30 * meanD5 && meanD14 - meanD5 >= 0.30, `${meanD14.toFixed(4)} vs v5 ${meanD5.toFixed(4)} (${(meanD14 / meanD5).toFixed(3)}x, diff=+${(meanD14 - meanD5).toFixed(4)})`);
    addG3("G3-H3", "mix_all_donor_cross90_ratio_ge_125", meanU14 >= 1.25 * meanU5, `${(100 * meanU14).toFixed(2)}% vs v5 ${(100 * meanU5).toFixed(2)}% (${(meanU14 / meanU5).toFixed(3)}x)`);
    addG3("G3-H3", "mix_far_donor_ratio_ge_150", farMeanD14 >= 1.50 * farMeanD5, `${farMeanD14.toFixed(4)} vs v5 ${farMeanD5.toFixed(4)} (${(farMeanD14 / farMeanD5).toFixed(3)}x)`);
    addG3("G3-H3", "mix_actual_surv90_le_v5", meanA14 <= meanA5, `${(100 * meanA14).toFixed(2)}% <= v5 ${(100 * meanA5).toFixed(2)}%`);
    addG3("G3-H3", "mix_clean_adj_delta_ge_025_and_pos65_boot_loro",
      meanDelta >= 0.25 && posRecCount * 100 >= 65 * R && bootLower95 > 0 && minLoroDelta > 0,
      `delta=+${meanDelta.toFixed(4)}, posRec=${posRecCount}/${R}, bootL95=+${bootLower95.toFixed(4)}, minLORO=+${minLoroDelta.toFixed(4)}`,
    );
    addG3("G3-H4", "telemetry_parity_and_schedule_exclusion", telMismatches === 0 && scheduleExclusionOk && g3ParityTotal >= 200, `telMismatch=${telMismatches}, schedExclOk=${scheduleExclusionOk}, prodParity=${g3ParityTotal}`);
  }

  writeBoth("gate3_checks", g3Checks.map((c) => ({ gate: c.gate, name: c.name, pass: +c.pass, detail: c.detail })));
  const g3Passed = g3Checks.filter((c) => c.pass).length;
  const g3AllPass = g3Passed === g3Checks.length;
  writeFileSync(join(outDir, "verdict.json"), JSON.stringify({ gates12: g12Verdict, gate3: { allPassed: g3AllPass, passedCount: g3Passed, totalChecks: g3Checks.length, failed: g3Checks.filter((c) => !c.pass) }, promoteEligible: g12Verdict.allPassed && g3AllPass }, null, 2));
  console.log(`\n=============================================================`);
  console.log(`ROUND 30 SEALED GATE 3 VERDICT: ${g3AllPass ? "ALL PASS" : "FAILED"} (${g3Passed}/${g3Checks.length})`);
  console.log(`OVERALL PROMOTION ELIGIBLE: ${g12Verdict.allPassed && g3AllPass ? "YES (pending Codex post-eval audit)" : "NO (keep standard60-v5 default)"}`);
  console.log(`=============================================================`);
  process.exit(g3AllPass ? 0 : 1);
}
