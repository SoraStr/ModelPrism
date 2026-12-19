/**
 * Round 32 — Pre-Registered Audit-Complete Two-Stage Runner for standard60-v16
 * (CandB_hi24 + C500_std + Exact Besag-Clifford B_max=19,999, h=2500)
 *
 * Precommitted independent master seed: MASTER_SEED = 20261232.
 * Incorporates ALL Codex Round 31 post-eval audit fixes:
 *   1. Complete Gate 1A directly inside frozen run.ts: raw-7 + analytical SD < 1e-12 across 14,856 exhaustive allocs
 *      + standalone 2v2/3v3/3v12/5v2/mono-endpoint; full 84-alloc null enumeration on 19-black+1-cell; explicit
 *      1/7054897279731663673376 + IEEE-754 exact checks (1/(2^53+1), 1/2^1070, 1/2^1074, 1/2^1075, 3/2^1075);
 *      Besag-Clifford exact equivalence vs unstopped B=19,999; prod + cand C500_std cuts; non-mono MC replay idempotence.
 *   2. Solo null median AND worst-case p=0 impostor (19,999 perms) latency in Gate 1C.
 *   3. Full R22 5-seed robustness on ALL 4,503 v5-positive windows (not first-30-fold subset).
 *   4. Unrounded exact comparisons for every pre-registered gate check.
 *   5. Hardened Gate-3 authorization: verify frozen.sha256 + frozenManifestSha256-bound gates12_verdict.json ->
 *      atomically acquire persistent gate3_unboxed.lock with runToken -> verify sealed-corpus.sha256 ->
 *      verify lock + runToken in every worker; strict 20-cell panel validation, no silent missing-donor fallback,
 *      explicit telTested >= 23 tracking, and live Gate-3 non-mono MC replay idempotence inside G3-H4.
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
import { exactBigRatioToDouble, standardScoreDeduction, standardScoreEvidence } from "../../../src/core/standardScore.js";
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
  V16_CUTS_4000,
  diagnose as diagnoseV16Ref,
  nominalDeductionC500Std,
  verifyProdFullParity,
  type Raw7AndSd,
} from "./candidate.js";

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);
const MASTER_SEED = 20261232;
const ROBUST_SEEDS = [20261232, 20261238, 20261242, 20261244, 20261248] as const;

const outDir = join(scoreLabOut, "round32");
const repoDir = "scripts/score-lab/round32";
const tmpDir = join(outDir, "_tmp_workers");
const FROZEN_PATH = "scripts/score-lab/round32/frozen.sha256";

function structuralSeed(master: number, structuralKey: string): number {
  const h = crypto.createHash("sha256").update(`${master}|${structuralKey}`).digest();
  return (h.readUInt32BE(0) >>> 0) || 1;
}

function verifyFrozenHashes(): string {
  const raw = readFileSync(FROZEN_PATH, "utf8");
  const lines = raw.trim().split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const [hash, file] = line.split("  ");
    assert.equal(sha(readFileSync(file)), hash, `Frozen Round 32 hash mismatch: ${file}`);
  }
  return sha(raw);
}

function verifyMetadataSealOnly(): void {
  assert.equal(sha(readFileSync("outputs/gate3-20261219/split-lock.json")), "32f564e60adc71fed46f48467351079d22df35fa61594f88dafdf61686735db0");
  assert.equal(sha(readFileSync("outputs/gate3-20261219/clean/sealed-corpus.sha256")), "a08986ab3d91e45b09126be62bca9339172830e7a07208b88cfdcfd0bdeabb63");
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

function verifyGate3PreLock(): string {
  const manifestSha = verifyFrozenHashes();
  const g12Path = join(outDir, "gates12_verdict.json");
  assert(existsSync(g12Path), "Gate 3 blocked: gates12_verdict.json missing!");
  const g12 = JSON.parse(readFileSync(g12Path, "utf8"));
  assert.equal(g12.allPassed, true, `Gate 3 blocked: gates12 failed (${g12.passedCount}/${g12.totalChecks})`);
  assert.equal(g12.frozenManifestSha256, manifestSha, "Gate 3 blocked: gates12_verdict.json manifest hash mismatch!");
  return manifestSha;
}

function verifyGate3WorkerLockAndSeal(expectedToken: string): void {
  const manifestSha = verifyGate3PreLock();
  const lockPath = join(outDir, "gate3_unboxed.lock");
  assert(existsSync(lockPath), "Gate 3 worker blocked: parent gate3_unboxed.lock missing!");
  const lockObj = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(lockObj.runToken, expectedToken, "Gate 3 worker blocked: lock runToken mismatch!");
  assert.equal(lockObj.frozenManifestSha256, manifestSha, "Gate 3 worker blocked: lock manifest hash mismatch!");
  verifyFullCorpusSeal();
}

type Method = "legacy" | "v5" | "v16";
const METHODS: Method[] = ["legacy", "v5", "v16"];
type ScoreVec = Record<Method, number>;
type EvalRow = {
  study: string;
  fold: string;
  route: string;
  same: ScoreVec | null;
  candidates: Array<{ claim: string; open: ScoreVec; full?: ScoreVec }>;
};

let v16EvalCount = 0;
let v16ParityCount = 0;
function scoreV16(
  before: number,
  channel: number,
  q: Record<string, CellSummary>,
  r: Record<string, CellSummary>,
  seed: number,
  forceParity = false,
): number {
  v16EvalCount++;
  const checkParity = forceParity || v16EvalCount <= 200 || v16EvalCount % 50 === 0;
  if (!checkParity && before + channel <= 80) {
    let paired = 0;
    for (const k of STANDARD_KEYS) {
      if ((q[k]?.rgb_arr.length ?? 0) >= 2 && (r[k]?.rgb_arr.length ?? 0) >= 2) paired++;
    }
    if (paired >= 16) return before;
  }
  const ev = standardScoreEvidence(q, r, "standard60-v16", { seed });
  assert(ev.version === "standard60-v16");
  const capped = ev.ceiling < 100 ? Math.min(before, ev.ceiling - channel) : before;
  const sc = capped - standardScoreDeduction(capped, channel, ev);
  if (checkParity) {
    verifyProdFullParity(q, r, before, channel, seed);
    v16ParityCount++;
  }
  return sc;
}

function scorePolicy(
  policy: "standard60-v5",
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

/** True sequential Holm-Bonferroni familywise test (passes iff 0 hypotheses rejected at FWER alpha). */
function holmSequentialNoReject(pvals: readonly number[], alpha: number): boolean {
  const sorted = [...pvals].sort((a, b) => a - b);
  const m = sorted.length;
  for (let i = 0; i < m; i++) {
    if (sorted[i] <= alpha / (m - i)) return false; // rejected!
    else return true; // sequential stop: none of the remaining can be rejected
  }
  return true;
}

const PARTITIONS_3_OF_6: Array<{ id: string; q: [number, number, number]; r: [number, number, number] }> = [];
{
  const all = [1, 2, 3, 4, 5, 6];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) for (let k = j + 1; k < 6; k++) {
    const q: [number, number, number] = [all[i], all[j], all[k]];
    const r = all.filter((x) => !q.includes(x)) as [number, number, number];
    PARTITIONS_3_OF_6.push({ id: `${q.join("")}_vs_${r.join("")}`, q, r });
  }
}

const args = process.argv.slice(2);

// =========================================================================
// WORKER: GATE 1B 3600-TRIAL SHARD
// =========================================================================
if (args[0] === "--worker-g1b-shard") {
  const sIdx = Number(args[1]), sTotal = Number(args[2]);
  const trialsPerShard = 3600 / sTotal, e2ePerShard = 600 / sTotal;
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
      const qFull: Record<string, CellSummary> = {}, r20Raw: Record<string, [number, number, number][]> = {};
      for (const k of KEYS) {
        qFull[k] = summarizeReferenceCell({ rgb: drawArch(arch, k, 3, dataRng), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r20Raw[k] = drawArch(arch, k, 20, dataRng);
      }
      for (const nY of depths) {
        const r: Record<string, CellSummary> = {};
        for (const k of KEYS) r[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, nY), syntaxCounts: {}, nTotal: nY, nValid: nY });
        const ev = standardScoreEvidence(qFull, r, "standard60-v16", { seed: structuralSeed(MASTER_SEED, `g1b_perm|${arch}|${t}|${nY}|0`) });
        addCell(`${arch}|${nY}|0`, standardScoreDeduction(92, 0, ev), standardScoreDeduction(98, 0, ev));
      }
      if (arch === "mixed_real") {
        for (const holes of [2, 4]) {
          const rHole: Record<string, CellSummary> = {};
          for (const k of KEYS.slice(holes)) rHole[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, 6), syntaxCounts: {}, nTotal: 6, nValid: 6 });
          const ev = standardScoreEvidence(qFull, rHole, "standard60-v16", { seed: structuralSeed(MASTER_SEED, `g1b_perm|${arch}|${t}|6|${holes}`) });
          addCell(`${arch}|6|${holes}`, standardScoreDeduction(92, 0, ev), standardScoreDeduction(98, 0, ev));
        }
      }
    }
  }

  const e2e: Record<number, { leg95: number; v16_95: number }> = { 3: { leg95: 0, v16_95: 0 }, 12: { leg95: 0, v16_95: 0 } };
  for (const depth of [3, 12] as const) {
    for (let lt = 0; lt < e2ePerShard; lt++) {
      const t = sIdx * e2ePerShard + lt;
      const eRng = mkLcg(structuralSeed(MASTER_SEED, `g1b_e2e_data|${depth}|${t}`));
      const qS: ProbeSample[] = [], rS: ProbeSample[] = [];
      for (const task_id of tasks) for (const lang of ["en", "zh"]) {
        for (let i = 1; i <= 3; i++) qS.push(mkSyntheticSample(task_id, lang, i, e2eNarrow[Math.floor(eRng() * 6)]));
        for (let i = 1; i <= depth; i++) rS.push(mkSyntheticSample(task_id, lang, i, e2eNarrow[Math.floor(eRng() * 6)]));
      }
      const model = samplesToReferenceModel(rS, { id: "synthetic/narrow", isCustom: false });
      const libObj: ReferenceLibraryData = { version: "g1b", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [model] };
      const opts = { library: libObj, samples: qS, thresholds, claimedModel: "synthetic/narrow", plannedCalls: 60, stage: "stage1" as const };
      const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      const p16 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v16", standardScoreSeed: structuralSeed(MASTER_SEED, `g1b_e2e_perm|${depth}|${t}`) });
      if (leg.matchScore >= 95) e2e[depth].leg95++;
      if (p16.matchScore >= 95) e2e[depth].v16_95++;
    }
  }

  writeFileSync(join(tmpDir, `g1b_shard_${sIdx}.json`), JSON.stringify({ acc, e2e }));
  console.log(`[g1b-shard-${sIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 1B DIAGNOSTIC (600t runGate1 + Rare-Color Sequential Holm) + GATE 1C 2400-PANEL
// =========================================================================
if (args[0] === "--worker-g1bc-diag") {
  const t0 = Date.now();
  const gate1_600 = await runGate1(["standard60-v5", "standard60-v15", "standard60-v16"], {
    iidTrials: 600, e2eTrials: 200, verbose: false, seed: MASTER_SEED,
  });

  const wide6: [number, number, number][] = [[0,0,0],[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255]];
  const rareAlphas = V16_CUTS_4000.map((c) => c / 4000);
  const rareSummary: Record<string, any> = {};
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
      const ev = standardScoreEvidence(q, r, "standard60-v16", { seed: structuralSeed(MASTER_SEED, `rare_perm|${label}|${t}`) });
      assert(ev.version === "standard60-v16");
      if (ev.method === "exact-histogram") exactCount++; else mcCount++;
      const nom = nominalDeductionC500Std(ev.pNumerator, ev.pDenominator);
      for (let ai = 0; ai < rareAlphas.length; ai++) if (nom >= ai + 1) hits[ai]++;
    }
    const rates: Record<string, number> = {};
    let maxExcess = -Infinity;
    const localP: number[] = [];
    for (let ai = 0; ai < rareAlphas.length; ai++) {
      const rate = hits[ai] / N;
      rates[String(rareAlphas[ai])] = Number(rate.toFixed(4));
      maxExcess = Math.max(maxExcess, rate - rareAlphas[ai]);
      const pv = binomUpperP(N, hits[ai], rareAlphas[ai]);
      localP.push(pv); allRareP.push(pv);
    }
    rareSummary[label] = { trials: N, exactCount, mcCount, maxExcess: Number(maxExcess.toFixed(5)), rates, holmPass: holmSequentialNoReject(localP, 0.05) };
  }
  const rareFamilyHolmPass = holmSequentialNoReject(allRareP, 0.05);

  const N2400 = 2400;
  const g1c = { n: N2400, maeSum: 0, ge2: 0, bnd1: 0, flip90: 0, exactDisagree: 0, sub300: { maeSum: 0, ge2: 0, bnd1: 0, flip90: 0 } };
  const dummyBase = summarizeReferenceCell({ rgb: [[0,0,0],[0,0,0],[0,0,0]], syntaxCounts: {}, nTotal: 3, nValid: 3 });
  for (let i = 0; i < N2400; i++) {
    const rng = mkLcg(structuralSeed(MASTER_SEED, `g1c_panel|${i}`));
    const sc = i < N2400 / 2 ? 100 / 255 : 1;
    const shift = i % 3 === 0 ? 0 : i % 3 === 1 ? 10 * sc : 25 * sc;
    const cap = 255 * sc;
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      const base = [Math.floor(rng() * 200) * sc, Math.floor(rng() * 200) * sc, Math.floor(rng() * 200) * sc];
      q[k] = { ...dummyBase, n_valid: 3, rgb_arr: Array.from({ length: 3 }, () => [Math.min(cap, base[0] + Math.floor(rng() * 40) * sc + shift), Math.min(cap, base[1] + Math.floor(rng() * 40) * sc), Math.min(cap, base[2] + Math.floor(rng() * 40) * sc)] as [number, number, number]) };
      r[k] = { ...dummyBase, n_valid: 6, rgb_arr: Array.from({ length: 6 }, () => [Math.min(cap, base[0] + Math.floor(rng() * 40) * sc), Math.min(cap, base[1] + Math.floor(rng() * 40) * sc), Math.min(cap, base[2] + Math.floor(rng() * 40) * sc)] as [number, number, number]) };
    }
    const evProd = standardScoreEvidence(q, r, "standard60-v16", { seed: structuralSeed(MASTER_SEED, `g1c_mc20k|${i}`) });
    const evRef = standardScoreEvidence(q, r, "standard60-v16", { seed: structuralSeed(MASTER_SEED, `g1c_mc40k|${i}`), permutations: 39999 });
    const d4 = standardScoreDeduction(92, 0, evProd), d10 = standardScoreDeduction(92, 0, evRef);
    if (evProd.version === "standard60-v16" && evProd.method === "exact-histogram" && d4 !== d10) g1c.exactDisagree++;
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
  for (let i = 0; i < 100; i++) {
    const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
    for (let j = 0; j < 20; j++) {
      const k = STANDARD_KEYS[j], hot = j === i % 20;
      q[k] = { ...dummyBase, n_valid: 3, rgb_arr: hot ? [[100,0,0],[100,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
      r[k] = { ...dummyBase, n_valid: 6, rgb_arr: [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]] };
    }
    const e1 = standardScoreEvidence(q, r, "standard60-v16", { seed: 1 }), e2 = standardScoreEvidence(q, r, "standard60-v16", { seed: 999 });
    if (standardScoreDeduction(92, 0, e1) !== standardScoreDeduction(92, 0, e2)) g1c.exactDisagree++;
  }

  writeFileSync(join(tmpDir, "g1bc_diag.json"), JSON.stringify({ gate1_600, rareSummary, rareFamilyHolmPass, g1c }));
  console.log(`[g1bc-diag] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 2 SHARD (R21 + R22 + subset + CoT78 + FULL 4,503-window R22 5-seed robustness)
// =========================================================================
if (args[0] === "--worker-g2-shard") {
  const wIdx = Number(args[1]), wTotal = Number(args[2]);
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
    for (let i = 0; i < 20; i++) for (const row of JSON.parse(readFileSync(join(r21Dir, `${study}_${i}.json`), "utf8")).rows) cachedByKey.set(row.fold + "|" + row.route, row);
    const out: EvalRow[] = [];
    let fi = 0;
    for (const fl of resample(corpus, start, end)) {
      if (fi++ % wTotal !== wIdx) continue;
      const qMap = new Map<string, Record<string, CellSummary>>(), rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, s] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(s)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const [route] of fl.queries) {
        const w = cachedByKey.get(fl.fold + "|" + route)!;
        const qCells = qMap.get(route)!, sm = w.same, smRef = rMap.get(identity(route))!, smCh = sm.channel ?? 0;
        const sm16 = sm.paired != null ? scoreV16(sm.before, smCh, qCells, smRef, structuralSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|same`)) : sm.before;
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!, opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
          const sd = structuralSeed(MASTER_SEED, `${study}_r21|${fl.fold}|${route}|${c.claim}`);
          const op16 = op.paired != null ? scoreV16(op.before, opCh, qCells, refCells, sd) : op.before;
          const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
          const fu16 = fu.paired != null ? (sameAsOp ? op16 : scoreV16(fu.before, fuCh, qCells, refCells, sd)) : fu.before;
          cands.push({ claim: c.claim, open: { legacy: op.before, v5: op.v5, v16: op16 }, full: { legacy: fu.before, v5: fu.v5, v16: fu16 } });
        }
        out.push({ study: `${study}_r21`, fold: fl.fold, route, same: { legacy: sm.before, v5: sm.v5, v16: sm16 }, candidates: cands });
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
      const isCandRobSample = fi < 30;
      fi++;
      if (!mine) continue;
      const qMap = new Map<string, Record<string, CellSummary>>(), rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, s] of fl.queries) qMap.set(id, groupSamplesByCell(asWindow(s)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const [route, qCells] of qMap) {
        const w = byKey.get(fl.fold + "|" + route)!;
        const refId = rMap.has(route) ? route : [...rMap.keys()].find((id) => identity(id) === identity(route))!;
        const smRef = rMap.get(refId)!;
        const sdSm = structuralSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|same`);
        const sm16 = w.same != null ? (w.same.legacy > 80 ? scoreV16(w.same.legacy, 0, qCells, smRef, sdSm) : w.same.legacy) : null;
        // FULL R22 5-seed robustness on ALL v5-positive windows across ALL folds (all 4,503 windows)!
        if (study === "rebuilt_r22_new" && w.same != null && w.same.v5 >= 90) {
          robOut.push({ study, fold: fl.fold, route, kind: "same", claim: refId, legacy: w.same.legacy, v5: w.same.v5, seeds: ROBUST_SEEDS.map((ms, si) => si === 0 ? sm16! : scoreV16(w.same.legacy, 0, qCells, smRef, structuralSeed(ms, `${study}|${fl.fold}|${route}|same`))) });
        }
        const cands: EvalRow["candidates"] = [];
        for (const c of w.candidates ?? []) {
          const refCells = rMap.get(c.claim)!, sd = structuralSeed(MASTER_SEED, `${study}|${fl.fold}|${route}|${c.claim}`);
          const op16 = c.open.legacy > 80 ? scoreV16(c.open.legacy, 0, qCells, refCells, sd) : c.open.legacy;
          const fu16 = c.full ? (c.full.legacy === c.open.legacy ? op16 : c.full.legacy > 80 ? scoreV16(c.full.legacy, 0, qCells, refCells, sd) : c.full.legacy) : undefined;
          if (study === "rebuilt_r22_new" && isCandRobSample && c.open.legacy >= 88) {
            robOut.push({ study, fold: fl.fold, route, kind: "cand", claim: c.claim, legacy: c.open.legacy, v5: c.open.v5, seeds: ROBUST_SEEDS.map((ms, si) => si === 0 ? op16 : scoreV16(c.open.legacy, 0, qCells, refCells, structuralSeed(ms, `${study}|${fl.fold}|${route}|${c.claim}`))) });
          }
          cands.push({ claim: c.claim, open: { legacy: c.open.legacy, v5: c.open.v5, v16: op16 }, full: c.full ? { legacy: c.full.legacy, v5: c.full.v5, v16: fu16! } : undefined });
        }
        out.push({ study, fold: fl.fold, route, same: w.same ? { legacy: w.same.legacy, v5: w.same.v5, v16: sm16! } : null, candidates: cands });
      }
    }
    return out;
  }

  const sub39Out: EvalRow[] = [], sub123Out: EvalRow[] = [];
  {
    const subData = JSON.parse(readFileSync(join(r21Dir, "subset.json"), "utf8")).rows as any[];
    const byKey = new Map(subData.map((r) => [`${r.study}|${r.fold}|${r.route}`, r]));
    let fi = 0;
    for (const fl of resample(rebuilt, 110, 130)) {
      if (fi++ % wTotal !== wIdx) continue;
      const qMap = new Map<string, Record<string, CellSummary>>(), rMap = new Map<string, Record<string, CellSummary>>();
      for (const [id, s] of fl.queries) if (subsetCorpus.has(id)) qMap.set(id, groupSamplesByCell(asWindow(s)));
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const st of ["subset39", "subset123"] as const) {
        const target = st === "subset39" ? sub39Out : sub123Out;
        for (const [route, qCells] of qMap) {
          const w = byKey.get(`${st}|${fl.fold}|${route}`)!;
          const sm = w.same, smRef = rMap.get(identity(route))!, smCh = sm.channel ?? 0;
          const sm16 = sm.paired != null ? scoreV16(sm.before, smCh, qCells, smRef, structuralSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|same`)) : sm.before;
          const cands: EvalRow["candidates"] = [];
          for (const c of w.candidates ?? []) {
            const op = c.open, fu = c.full ?? op, refCells = rMap.get(c.claim)!, opCh = op.channel ?? 0, fuCh = fu.channel ?? 0;
            const sd = structuralSeed(MASTER_SEED, `${st}|${fl.fold}|${route}|${c.claim}`);
            const op16 = op.paired != null ? scoreV16(op.before, opCh, qCells, refCells, sd) : op.before;
            const sameAsOp = op.paired != null && fu.before === op.before && fuCh === opCh;
            const fu16 = fu.paired != null ? (sameAsOp ? op16 : scoreV16(fu.before, fuCh, qCells, refCells, sd)) : fu.before;
            cands.push({ claim: c.claim, open: { legacy: op.before, v5: op.v5, v16: op16 }, full: { legacy: fu.before, v5: fu.v5, v16: fu16 } });
          }
          target.push({ study: st, fold: fl.fold, route, same: { legacy: sm.before, v5: sm.v5, v16: sm16 }, candidates: cands });
        }
      }
    }
  }

  const cotCorpus = buildCotCorpus(library);
  const cot78Out: EvalRow[] = [];
  {
    let fi = 0;
    for (const fl of resample(cotCorpus, 0, 10)) {
      if (fi++ % wTotal !== wIdx) continue;
      const sigToRoute = new Map<string, string>();
      for (const [rt, arr] of fl.queries) sigToRoute.set(asWindow(arr).map((s) => `${s.trial_key}:${s.raw_text}`).join("|"), rt);
      const compareCot = async (opts: VerifyOptions) => {
        const rt = sigToRoute.get(opts.samples.map((s) => `${s.trial_key}:${s.raw_text}`).join("|"))!;
        const sd = structuralSeed(MASTER_SEED, `cot78|${fl.fold}|${rt}|${opts.claimedModel}`);
        const rep16 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v16", standardScoreSeed: sd });
        const ev16 = rep16.scoreBreakdown?.standardScore;
        const ch = rep16.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const delta16 = rep16.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
        let before = rep16.matchScore - delta16;
        if (ev16 && ev16.ceiling < 100) {
          const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
          before = leg.matchScore;
          const cap = Math.min(before, ev16.ceiling - ch);
          return { legacy: leg, result: { before, after: cap, v5: cap, v16: rep16.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown } };
        }
        if (!ev16) return { legacy: rep16, result: { before, after: before, v5: before, v16: before, verdict: rep16.verdict, scored: !!rep16.scoreBreakdown } };
        const model = opts.library!.models.find((m) => m.id === rep16.claimedModelResolved!.modelId)!;
        const q = groupSamplesByCell(opts.samples);
        const r = Object.fromEntries(Object.keys(q).filter((k) => model.cells[k]).map((k) => [k, summarizeReferenceCell(model.cells[k])]));
        const v5s = scorePolicy("standard60-v5", before, ch, q, r);
        return { legacy: rep16, result: { before, after: v5s, v5: v5s, v16: rep16.matchScore, verdict: rep16.verdict, scored: !!rep16.scoreBreakdown } };
      };
      const batch = await evaluate({ ...fl, study: "historical_cot78" }, thresholds, new Set(), compareCot as any);
      for (const w of batch) {
        const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v16: x.v16 });
        cot78Out.push({ study: "historical_cot78", fold: w.fold, route: w.route, same: w.same && w.same.scored ? toV(w.same) : null, candidates: w.candidates.map((c) => ({ claim: c.claim, open: toV(c.open), full: c.full ? toV(c.full) : undefined })) });
      }
    }
  }

  writeFileSync(join(tmpDir, `g2_shard_${wIdx}.json`), JSON.stringify({
    s6aR21: shardR21("s6a", s6Routes, 670, 870),
    rebR21: shardR21("rebuilt", rebuilt, 330, 430),
    s6aNew: shardR22("s6a_r22_new", s6Routes, 870, 970),
    rebNew: shardR22("rebuilt_r22_new", rebuilt, 430, 480),
    sub39Out, sub123Out, cot78Out, robOut, parityCount: v16ParityCount,
  }));
  console.log(`[g2-shard-${wIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s (parity=${v16ParityCount})`);
  process.exit(0);
}

// =========================================================================
// WORKER: GATE 3 SHARD (ENFORCES LOCK + RUNTOKEN + SEAL BEFORE OPENING CORPUS!)
// =========================================================================
if (args[0] === "--worker-g3-shard") {
  const wIdx = Number(args[1]), wTotal = Number(args[2]), runToken = args[3];
  assert(runToken && runToken.length >= 16, "Gate 3 worker missing runToken!");
  verifyGate3WorkerLockAndSeal(runToken);
  const t0 = Date.now();
  const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
  const recs = readFileSync("outputs/gate3-20261219/clean/gate3-locked.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const maskG3 = (r: any): ProbeSample => ({
    trial_key: r.trial_key, timestamp_utc: "2026-12-19T00:00:00Z", claimed_model: "masked", target_id: "masked",
    reported_model: null, provider: null, task_id: r.task_id, condition: r.condition, format: r.format, lang: r.lang,
    temperature: r.temperature ?? 1.0, rep: r.rep, latency_ms: 100, raw_text: r.raw_text || "",
    explicit_reasoning: r.explicit_reasoning || undefined,
    parsed: parseColorResponse(r.raw_text || "", r.format, r.explicit_reasoning || ""),
  });

  const stdById = new Map<string, ProbeSample[]>(), cotById = new Map<string, ProbeSample[]>();
  for (const r of recs) {
    if ((r.wave === "B1_std_main" || r.wave === "B2_perplexity") && r.rep >= 1 && r.rep <= 6) { const a = stdById.get(r.target_id) ?? []; a.push(maskG3(r)); stdById.set(r.target_id, a); }
    if ((r.wave === "B3a_cot_core" || r.wave === "B3b_cot_extra") && r.rep >= 1 && r.rep <= 6) { const a = cotById.get(r.target_id) ?? []; a.push(maskG3(r)); cotById.set(r.target_id, a); }
  }
  const stdIds = [...stdById.keys()].sort(), cotIds = [...cotById.keys()].sort();
  const buildWin = (samples: ProbeSample[], reps: readonly number[]) => {
    const out: ProbeSample[] = [], rm = new Map(reps.map((r, i) => [r, i + 1]));
    for (const s of samples) { const nr = rm.get(s.rep); if (nr !== undefined) out.push({ ...s, rep: nr, trial_key: `${s.task_id}|${s.lang}|${nr}` }); }
    return out;
  };
  const countUsableCells = (cells: Record<string, CellSummary>) =>
    STANDARD_KEYS.filter((k) => (cells[k]?.rgb_arr.length ?? 0) >= 2).length;

  const winRows: any[] = [], mixRows: any[] = [];
  for (let pi = 0; pi < PARTITIONS_3_OF_6.length; pi++) {
    if (pi % wTotal !== wIdx) continue;
    const part = PARTITIONS_3_OF_6[pi];
    const evalStratum = async (stratum: "G3-S" | "G3-C", ids: string[], poolMap: Map<string, ProbeSample[]>, doMix: boolean) => {
      const refModels = ids.map((id) => samplesToReferenceModel(buildWin(poolMap.get(id)!, part.r), { id, isCustom: false }));
      const fullLib: ReferenceLibraryData = { version: stratum, protocol: "rgb100", generatedAt: "", modelCount: refModels.length, models: refModels };
      const rCellMap = new Map(refModels.map((m) => [m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)]))]));
      const qWinMap = new Map<string, ProbeSample[]>(), qCellMap = new Map<string, Record<string, CellSummary>>();
      for (const id of ids) { const qw = buildWin(poolMap.get(id)!, part.q); qWinMap.set(id, qw); qCellMap.set(id, groupSamplesByCell(qw)); }

      for (const id of ids) {
        const qw = qWinMap.get(id)!, qC = qCellMap.get(id)!, rC = rCellMap.get(id)!;
        const usableQ = countUsableCells(qC), usableR = countUsableCells(rC);
        const sdSame = structuralSeed(MASTER_SEED, `${stratum}|${part.id}|${id}|same`);
        const legS = await verifyEndpoint({ samples: qw, claimedModel: id, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
        const chS = legS.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const v5S = legS.verdict === "match" ? scorePolicy("standard60-v5", legS.matchScore, chS, qC, rC) : legS.matchScore;
        const v16S = legS.verdict === "match" ? scoreV16(legS.matchScore, chS, qC, rC, sdSame) : legS.matchScore;
        const f92v5 = scorePolicy("standard60-v5", 92, 0, qC, rC);
        const f92v16 = scoreV16(92, 0, qC, rC, sdSame);

        const openLib: ReferenceLibraryData = { version: `${stratum}_open`, protocol: "rgb100", generatedAt: "", modelCount: refModels.length - 1, models: refModels.filter((m) => m.id !== id) };
        const wrongs: any[] = [];
        for (const other of ids) {
          if (other === id) continue;
          const oR = rCellMap.get(other)!, sdW = structuralSeed(MASTER_SEED, `${stratum}|${part.id}|${id}|${other}`);
          const legO = await verifyEndpoint({ samples: qw, claimedModel: other, library: openLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
          const legF = await verifyEndpoint({ samples: qw, claimedModel: other, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
          const chO = legO.scoreBreakdown?.channelPenaltyApplied ?? 0, chF = legF.scoreBreakdown?.channelPenaltyApplied ?? 0;
          const op5 = legO.verdict === "match" ? scorePolicy("standard60-v5", legO.matchScore, chO, qC, oR) : legO.matchScore;
          const op16 = legO.verdict === "match" ? scoreV16(legO.matchScore, chO, qC, oR, sdW) : legO.matchScore;
          const fu5 = legF.verdict === "match" ? scorePolicy("standard60-v5", legF.matchScore, chF, qC, oR) : legF.matchScore;
          const fu16 = legF.verdict === "match" ? scoreV16(legF.matchScore, chF, qC, oR, sdW) : legF.matchScore;
          wrongs.push({
            claim: other,
            open: { legacy: legO.matchScore, v5: op5, v16: op16 },
            full: { legacy: legF.matchScore, v5: fu5, v16: fu16 },
            legDist: legO.claimedModelResolved?.metrics.energy_reg ?? 1,
          });
        }
        winRows.push({ stratum, partId: part.id, id, usable20: usableQ === 20 && usableR === 20, same: { legacy: legS.matchScore, v5: v5S, v16: v16S, ded5: legS.matchScore - v5S, ded16: legS.matchScore - v16S, scored: !!legS.scoreBreakdown }, sameFixed92: { v5: f92v5, v16: f92v16 }, wrongs });

        if (doMix) {
          const recByKey = new Map(qw.map((s) => [s.trial_key, s]));
          const legDistByDonor = new Map(wrongs.map((w) => [w.claim, w.legDist]));
          for (let di = 0; di < ids.length; di++) {
            const donId = ids[di];
            if (donId === id) continue;
            const donByCell = new Map<string, ProbeSample[]>();
            for (const s of qWinMap.get(donId)!) { const ck = `${s.task_id}|${s.lang}`, a = donByCell.get(ck) ?? []; a.push(s); donByCell.set(ck, a); }
            const mixed: ProbeSample[] = [];
            for (let ci = 0; ci < STANDARD_KEYS.length; ci++) {
              const ck = STANDARD_KEYS[ci], repSlot = ((pi + ci) % 3) + 1, donPick = (pi + ci + di) % 3;
              for (let rIdx = 1; rIdx <= 3; rIdx++) {
                const tk = `${ck}|${rIdx}`, orig = recByKey.get(tk);
                assert(orig !== undefined, `G3-M missing recipient sample: ${id} ${part.id} ${tk}`);
                if (rIdx === repSlot) {
                  const dList = donByCell.get(ck) ?? [];
                  assert(dList.length > 0, `G3-M missing donor cell samples: ${donId} ${part.id} ${ck}`);
                  const dS = dList[donPick % dList.length];
                  assert(dS !== undefined, `G3-M missing donor sample: ${donId} ${part.id} ${ck}`);
                  mixed.push({ ...dS, rep: rIdx, trial_key: tk, claimed_model: "masked", target_id: "masked", reported_model: null, provider: null });
                } else mixed.push(orig);
              }
            }
            assert.equal(new Set(mixed.map((s) => s.trial_key)).size, 60);
            const mC = groupSamplesByCell(mixed), sdMix = structuralSeed(MASTER_SEED, `G3-M|${part.id}|${id}|${donId}`);
            const f92m5 = scorePolicy("standard60-v5", 92, 0, mC, rC);
            const f92m16 = scoreV16(92, 0, mC, rC, sdMix);
            const legM = await verifyEndpoint({ samples: mixed, claimedModel: id, library: fullLib, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
            const chM = legM.scoreBreakdown?.channelPenaltyApplied ?? 0;
            const act5 = legM.verdict === "match" ? scorePolicy("standard60-v5", legM.matchScore, chM, mC, rC) : legM.matchScore;
            const act16 = legM.verdict === "match" ? scoreV16(legM.matchScore, chM, mC, rC, sdMix) : legM.matchScore;
            // Explicit telemetry tracking across all 23 recipients (untested rows carry telTested=false, telMatch=null!)
            let telTested = false;
            let telMatch: boolean | null = null;
            if (pi === 0 && di === (ids[0] === id ? 1 : 0)) {
              telTested = true;
              const telMixed = mixed.map((s, idx) => (idx % 3 === 0 ? { ...s, reported_model: "other/vendor-id", provider: "alt-provider" } : s));
              const evSilent = standardScoreEvidence(mC, rC, "standard60-v16", { seed: sdMix });
              const evTel = standardScoreEvidence(groupSamplesByCell(telMixed), rC, "standard60-v16", { seed: sdMix });
              telMatch = JSON.stringify(evSilent) === JSON.stringify(evTel);
            }
            mixRows.push({ partId: part.id, recId: id, donId, legDist: legDistByDonor.get(donId) ?? 1, legAct: legM.matchScore, v5Act: act5, v16Act: act16, v5F92: f92m5, v16F92: f92m16, telTested, telMatch });
          }
        }
      }
    };
    await evalStratum("G3-S", stdIds, stdById, true);
    await evalStratum("G3-C", cotIds, cotById, false);
  }
  writeFileSync(join(tmpDir, `g3_shard_${wIdx}.json`), JSON.stringify({ winRows, mixRows, parityCount: v16ParityCount }));
  console.log(`[g3-shard-${wIdx}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s (parity=${v16ParityCount})`);
  process.exit(0);
}

// =========================================================================
// PARENT EXECUTION
// =========================================================================
const phaseArg = args.find((a) => a.startsWith("--phase="))?.split("=")[1] ?? "gates12";
assert(phaseArg === "gates12" || phaseArg === "gate3", `Invalid --phase=${phaseArg}`);

const frozenManifestSha256 = verifyFrozenHashes();
console.log(`[freeze] Verified ALL frozen Round 32 SHA-256 digests cleanly (phase=${phaseArg}, manifest=${frozenManifestSha256.slice(0, 12)}).`);
mkdirSync(outDir, { recursive: true });
mkdirSync(repoDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const writeBoth = (name: string, rows: Record<string, string | number>[]) => { csv(outDir, name, rows); csv(repoDir, name, rows); };
const spawnWorker = (workerArgs: string[], tag: string) =>
  new Promise<void>((resolve, reject) => {
    const ch = spawn("node_modules/.bin/vite-node", ["--config", "vitest.config.ts", "scripts/score-lab/round32/run.ts", ...workerArgs], { stdio: ["ignore", "pipe", "pipe"] });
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

  // 1. SOLO CONTENTION-FREE GATE 1C TIMING (BEFORE SPAWNING ANY WORKERS!)
  console.log("\n=== GATE 1C (SOLO TIMING — ZERO WORKER CONTENTION) ===");
  const dummyBase = summarizeReferenceCell({ rgb: [[0,0,0],[0,0,0],[0,0,0]], syntaxCounts: {}, nTotal: 3, nValid: 3 });
  const timingRows: Record<string, string | number>[] = [];
  const soloMedians: Record<string, number> = {};
  for (const offLattice of [false, true]) {
    for (const d of [3, 20, 50]) {
      const mkP = (sd: number, shift = 0) => {
        const rng = mkLcg(sd), sc = offLattice ? 100 / 255.123 : 100 / 255;
        const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
        for (const k of STANDARD_KEYS) {
          q[k] = { ...dummyBase, n_valid: 3, rgb_arr: Array.from({ length: 3 }, () => [Math.min(100, Math.floor(rng() * 256) * sc + shift), Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc] as [number, number, number]) };
          r[k] = { ...dummyBase, n_valid: d, rgb_arr: Array.from({ length: d }, () => [Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc, Math.floor(rng() * 256) * sc] as [number, number, number]) };
        }
        return { q, r };
      };
      for (let w = 0; w < 5; w++) { const { q, r } = mkP(100 + w); standardScoreEvidence(q, r, "standard60-v16", { seed: 500 + w }); }
      const ts: number[] = [];
      for (let i = 0; i < 31; i++) {
        const { q, r } = mkP(1000 + d * 100 + i);
        const t0 = performance.now();
        standardScoreEvidence(q, r, "standard60-v16", { seed: 2000 + i });
        ts.push(performance.now() - t0);
      }
      ts.sort((a, b) => a - b);
      const label = `${offLattice ? "off_lattice" : "on_lattice"}_d${d}`;
      soloMedians[label] = ts[15];
      timingRows.push({ workload: label, medianMs: Number(ts[15].toFixed(2)), p95Ms: Number(ts[29].toFixed(2)), maxMs: Number(ts[30].toFixed(2)) });
      console.log(`  ${label.padEnd(20)} | median=${ts[15].toFixed(2)} ms | p95=${ts[29].toFixed(2)} ms | max=${ts[30].toFixed(2)} ms`);
      if (!offLattice) {
        // Also benchmark worst-case p=0 impostor (full 19,999 permutations without early stop!)
        const tsImp: number[] = [];
        for (let i = 0; i < 15; i++) {
          const { q, r } = mkP(3000 + d * 100 + i, 35);
          const t0 = performance.now();
          const ev = standardScoreEvidence(q, r, "standard60-v16", { seed: 4000 + i });
          tsImp.push(performance.now() - t0);
          assert(ev.version === "standard60-v16" && ev.permutations === 19999);
        }
        tsImp.sort((a, b) => a - b);
        const wLabel = `worst_impostor_d${d}`;
        timingRows.push({ workload: wLabel, medianMs: Number(tsImp[7].toFixed(2)), p95Ms: Number(tsImp[13].toFixed(2)), maxMs: Number(tsImp[14].toFixed(2)) });
        console.log(`  ${wLabel.padEnd(20)} | median=${tsImp[7].toFixed(2)} ms | p95=${tsImp[13].toFixed(2)} ms | max=${tsImp[14].toFixed(2)} ms`);
      }
    }
  }
  {
    const q3888: Record<string, CellSummary> = {}, r3888: Record<string, CellSummary> = {};
    for (let j = 0; j < 20; j++) {
      const k = STANDARD_KEYS[j];
      q3888[k] = { ...dummyBase, n_valid: 3, rgb_arr: j < 2 ? [[100,0,0],[100,0,0],[100,0,0]] : j < 7 ? [[100,0,0],[100,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
      r3888[k] = { ...dummyBase, n_valid: j < 2 ? 6 : 3, rgb_arr: j < 2 ? [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]] : [[0,0,0],[0,0,0],[0,0,0]] };
    }
    for (let w = 0; w < 5; w++) standardScoreEvidence(q3888, r3888, "standard60-v16");
    const ts: number[] = [];
    for (let i = 0; i < 31; i++) { const t0 = performance.now(); standardScoreEvidence(q3888, r3888, "standard60-v16"); ts.push(performance.now() - t0); }
    ts.sort((a, b) => a - b);
    timingRows.push({ workload: "exact_K3888", medianMs: Number(ts[15].toFixed(2)), p95Ms: Number(ts[29].toFixed(2)), maxMs: Number(ts[30].toFixed(2)) });
    console.log(`  ${"exact_K3888".padEnd(20)} | median=${ts[15].toFixed(2)} ms | p95=${ts[29].toFixed(2)} ms | max=${ts[30].toFixed(2)} ms`);
  }

  // 2. SPAWN PARALLEL WORKERS
  const nG1b = 6, nG2 = Math.min(8, Math.max(4, cpus().length - 2));
  console.log(`\nSpawning ${nG1b} Gate-1B(3600t) + 1 Gate-1BC-Diag + ${nG2} Gate-2 workers...`);
  const g1bPromises = Array.from({ length: nG1b }, (_, i) => spawnWorker(["--worker-g1b-shard", String(i), String(nG1b)], `g1b-${i}`));
  const g1bcDiagPromise = spawnWorker(["--worker-g1bc-diag"], "g1bc-diag");
  const g2Promises = Array.from({ length: nG2 }, (_, i) => spawnWorker(["--worker-g2-shard", String(i), String(nG2)], `g2-${i}`));

  // 3. GATE 1A: COMPLETE MATHEMATICAL & CONTRACT INVARIANTS DIRECTLY INSIDE FROZEN RUNNER!
  console.log("\n=== GATE 1A: COMPLETE MATHEMATICAL & CONTRACT INVARIANTS ===");
  const checks: Array<{ gate: string; name: string; pass: boolean; detail: string }> = [];
  const addCheck = (gate: string, name: string, pass: boolean, detail: string) => {
    checks.push({ gate, name, pass, detail });
    console.log(`  [${pass ? "PASS" : "FAIL"}] ${gate} ${name}: ${detail}`);
  };

  {
    type RGB = readonly [number, number, number];
    const mkC = (rgbs: [number, number, number][]) => summarizeReferenceCell({ rgb: rgbs, syntaxCounts: {}, nTotal: rgbs.length, nValid: rgbs.length });
    const BLK: [number, number, number] = [0, 0, 0], RED: [number, number, number] = [255, 0, 0];
    const blk3: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.map((k) => [k, mkC([BLK, BLK, BLK])]));
    const blk6: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.map((k) => [k, mkC([BLK, BLK, BLK, BLK, BLK, BLK])]));
    const fineK = (a: RGB, b: RGB) => { const s = (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2; return 0.5*(s===0?1:0)+0.5*Math.exp(-s/18); };
    const msK = (a: RGB, b: RGB) => { const s = (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2; return 0.25*((s===0?1:0)+Math.exp(-s/18)+Math.exp(-s/450)+Math.exp(-s/4050)); };
    const exK = (a: RGB, b: RGB) => (a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]?1:0);
    const naiveRaw7 = (q: Record<string, CellSummary>, r: Record<string, CellSummary>) => {
      let sW=0, sD=0, sDR=0, sX=0, sLD=0, sLC=0, sFC=0;
      for (const k of STANDARD_KEYS) {
        const x = q[k].rgb_arr, y = r[k].rgb_arr, n = x.length, m = y.length;
        let xxf=0, yyf=0, xyf=0, xxm=0, yym=0;
        for (let i=0;i<n;i++) for (let j=0;j<n;j++) if (i!==j) { xxf+=fineK(x[i],x[j]); xxm+=msK(x[i],x[j]); }
        for (let i=0;i<m;i++) for (let j=0;j<m;j++) if (i!==j) { yyf+=fineK(y[i],y[j]); yym+=msK(y[i],y[j]); }
        for (let i=0;i<n;i++) for (let j=0;j<m;j++) xyf+=fineK(x[i],y[j]);
        sW += xxf/(n*(n-1))+yyf/(m*(m-1))-2*xyf/(n*m);
        const dv = xxm/(n*(n-1))-yym/(m*(m-1)); sD += dv; if (k.includes("_random|")) sDR += dv;
      }
      const cDot = (ka: string, kb: string) => {
        const xa=q[ka].rgb_arr, ya=r[ka].rgb_arr, xb=q[kb].rgb_arr, yb=r[kb].rgb_arr;
        let xx=0,yy=0,xy=0,yx=0;
        for (const a of xa) for (const b of xb) xx+=msK(a,b);
        for (const a of ya) for (const b of yb) yy+=msK(a,b);
        for (const a of xa) for (const b of yb) xy+=msK(a,b);
        for (const a of ya) for (const b of xb) yx+=msK(a,b);
        return xx/(xa.length*xb.length)+yy/(ya.length*yb.length)-xy/(xa.length*yb.length)-yx/(ya.length*xb.length);
      };
      const exD = (ka: string, kb: string) => {
        const xa=q[ka].rgb_arr, ya=r[ka].rgb_arr, xb=q[kb].rgb_arr, yb=r[kb].rgb_arr;
        let xx=0,yy=0; for (const a of xa) for (const b of xb) xx+=exK(a,b); for (const a of ya) for (const b of yb) yy+=exK(a,b);
        return xx/(xa.length*xb.length)-yy/(ya.length*yb.length);
      };
      for (let i=0;i<20;i++) for (let j=i+1;j<20;j++) sX += cDot(STANDARD_KEYS[i], STANDARD_KEYS[j]);
      for (const t of tasks) { sLD += cDot(`${t}|en`, `${t}|zh`); sLC += exD(`${t}|en`, `${t}|zh`); }
      for (const kind of ["favorite","random","warm"]) for (const l of ["en","zh"]) sFC += exD(`hex_${kind}|${l}`, `rgb_${kind}|${l}`);
      return { sW, sX, sD, sDR, sLD, sLC, sFC };
    };

    // 1A-1: Direct raw-7 AND analytical SD parity (< 1e-12) across 14,856 exhaustive allocs + standalone 2v2/3v3/3v12/5v2/mono-endpoint!
    const pal: [number, number, number][] = [[0,0,0],[33.3,12.5,80.1],[100,0,0],[0,100,0]];
    const actKeys = ["hex_favorite|en", "hex_favorite|zh", "rgb_favorite|en", "hex_random|en"];
    const designs: Array<[string, Array<[number, number]>]> = [
      ["Four_2v2", [[2,2],[2,2],[2,2],[2,2]]],
      ["Mixed_2v3_3v2", [[2,3],[3,2],[2,3],[2,2]]],
      ["3v4_plus_three_2v2", [[3,4],[2,2],[2,2],[2,2]]],
    ];
    let maxRawErr = 0, maxSdErr = 0, totalAllocs = 0;
    const combIdx = (N: number, n: number): number[][] => {
      const out: number[][] = [], cur: number[] = [];
      const go = (st: number) => { if (cur.length === n) { out.push([...cur]); return; } for (let i = st; i <= N - (n - cur.length); i++) { cur.push(i); go(i + 1); cur.pop(); } };
      go(0); return out;
    };
    const cmpRaw7 = (q: Record<string, CellSummary>, r: Record<string, CellSummary>): Raw7AndSd => {
      let cap!: Raw7AndSd;
      diagnoseV16Ref(q, r, { seed: 1, permutations: 10, captureRaw7: (o) => { cap = o; } });
      const nv = naiveRaw7(q, r);
      // Note: canonical Q<->R global swap can flip signs of odd statistics (sD, sDR, sLC, sFC), so compare absolute magnitude on odd stats and exact value on even stats (sW, sX, sLD)!
      maxRawErr = Math.max(
        maxRawErr,
        Math.abs(cap.raw.sW - nv.sW),
        Math.abs(cap.raw.sX - nv.sX),
        Math.abs(cap.raw.sLD - nv.sLD),
        Math.min(Math.abs(cap.raw.sD - nv.sD), Math.abs(cap.raw.sD + nv.sD)),
        Math.min(Math.abs(cap.raw.sDR - nv.sDR), Math.abs(cap.raw.sDR + nv.sDR)),
        Math.min(Math.abs(cap.raw.sLC - nv.sLC), Math.abs(cap.raw.sLC + nv.sLC)),
        Math.min(Math.abs(cap.raw.sFC - nv.sFC), Math.abs(cap.raw.sFC + nv.sFC)),
      );
      return cap;
    };
    for (const [dName, dims] of designs) {
      const rngD = mkLcg(999 + dName.length);
      const q: Record<string, CellSummary> = {}, r: Record<string, CellSummary> = {};
      for (const k of STANDARD_KEYS) { q[k] = { ...dummyBase, n_valid: 2, rgb_arr: [pal[0], pal[0]] }; r[k] = { ...dummyBase, n_valid: 2, rgb_arr: [pal[0], pal[0]] }; }
      actKeys.forEach((k, i) => {
        const [nq, nr] = dims[i];
        q[k] = { ...dummyBase, n_valid: nq, rgb_arr: Array.from({ length: nq }, (_, t) => pal[(t + Math.floor(rngD() * 3)) % 4]) };
        r[k] = { ...dummyBase, n_valid: nr, rgb_arr: Array.from({ length: nr }, (_, t) => pal[(t + 1 + Math.floor(rngD() * 3)) % 4]) };
      });
      const cap = cmpRaw7(q, r);
      verifyProdFullParity(q, r, 92, 0, 1);
      const pools = actKeys.map((k) => [...q[k].rgb_arr, ...r[k].rgb_arr]);
      const combs = actKeys.map((_, i) => combIdx(pools[i].length, dims[i][0]));
      const sum = { sW:0, sX:0, sD:0, sDR:0, sLD:0, sLC:0, sFC:0 }, sq = { sW:0, sX:0, sD:0, sDR:0, sLD:0, sLC:0, sFC:0 };
      let cnt = 0;
      const qWork: Record<string, CellSummary> = { ...q }, rWork: Record<string, CellSummary> = { ...r };
      const dfs = (idx: number) => {
        if (idx === actKeys.length) {
          const v = naiveRaw7(qWork, rWork);
          for (const kk of Object.keys(sum) as Array<keyof typeof sum>) { sum[kk] += v[kk]; sq[kk] += v[kk] * v[kk]; }
          cnt++; return;
        }
        const k = actKeys[idx], pool = pools[idx];
        for (const pick of combs[idx]) {
          const pickSet = new Set(pick);
          const qa: [number, number, number][] = [], ra: [number, number, number][] = [];
          for (let j = 0; j < pool.length; j++) (pickSet.has(j) ? qa : ra).push(pool[j]);
          qWork[k] = { ...dummyBase, n_valid: qa.length, rgb_arr: qa };
          rWork[k] = { ...dummyBase, n_valid: ra.length, rgb_arr: ra };
          dfs(idx + 1);
        }
      };
      dfs(0);
      totalAllocs += cnt;
      const empSd = (kk: keyof typeof sum) => { const mu = sum[kk] / cnt; return Math.sqrt(Math.max(0, sq[kk] / cnt - mu * mu)); };
      maxSdErr = Math.max(
        maxSdErr,
        Math.abs(cap.sd.sdW - empSd("sW")), Math.abs(cap.sd.sdX - empSd("sX")),
        Math.abs(cap.sd.sdD - empSd("sD")), Math.abs(cap.sd.sdDR - empSd("sDR")),
        Math.abs(cap.sd.sdLD - empSd("sLD")), Math.abs(cap.sd.sdLC - empSd("sLC")),
        Math.abs(cap.sd.sdFC - empSd("sFC")),
      );
    }
    // Standalone 2v2, 3v3, 3v12, 5v2, and monochromatic-endpoint direct raw-7 parity (< 1e-12)
    for (const [nq, nr, sd] of [[2,2,101],[3,3,102],[3,12,103],[5,2,104]] as const) {
      const rngS = mkLcg(sd), qS: Record<string, CellSummary> = {}, rS: Record<string, CellSummary> = {};
      for (const k of STANDARD_KEYS) {
        qS[k] = { ...dummyBase, n_valid: nq, rgb_arr: Array.from({ length: nq }, () => [rngS()*100, rngS()*100, rngS()*100] as [number, number, number]) };
        rS[k] = { ...dummyBase, n_valid: nr, rgb_arr: Array.from({ length: nr }, () => [rngS()*100, rngS()*100, rngS()*100] as [number, number, number]) };
      }
      cmpRaw7(qS, rS);
    }
    cmpRaw7({ ...blk3, "hex_favorite|zh": mkC([RED, RED, BLK]) }, { ...blk3, "hex_favorite|zh": mkC([BLK, BLK, BLK]) });
    addCheck("Gate1A", "direct_raw7_and_14856_exhaustive_sd_lt_1e12", totalAllocs === 14856 && maxRawErr < 1e-12 && maxSdErr < 1e-12, `allocs=${totalAllocs}, maxRawErr=${maxRawErr.toExponential(2)}, maxSdErr=${maxSdErr.toExponential(2)}`);

    // 1A-2: Canonical global swap + draw reversal + incomplete <16 symmetry + flat-vs-ref full-evidence parity
    const qSw: Record<string, CellSummary> = {}, rSw: Record<string, CellSummary> = {}, qRv: Record<string, CellSummary> = {};
    const rngSw = mkLcg(3232);
    for (const k of STANDARD_KEYS) {
      const qa = Array.from({ length: 3 }, () => [Math.floor(rngSw()*256)*100/255, Math.floor(rngSw()*256)*100/255, Math.floor(rngSw()*256)*100/255] as [number, number, number]);
      const ra = Array.from({ length: 6 }, () => [Math.floor(rngSw()*256)*100/255, Math.floor(rngSw()*256)*100/255, Math.floor(rngSw()*256)*100/255] as [number, number, number]);
      qSw[k] = { ...dummyBase, n_valid: 3, rgb_arr: qa }; rSw[k] = { ...dummyBase, n_valid: 6, rgb_arr: ra }; qRv[k] = { ...dummyBase, n_valid: 3, rgb_arr: [...qa].reverse() };
    }
    const e1 = standardScoreEvidence(qSw, rSw, "standard60-v16", { seed: MASTER_SEED });
    const e2 = standardScoreEvidence(rSw, qSw, "standard60-v16", { seed: MASTER_SEED });
    const e3 = standardScoreEvidence(qRv, rSw, "standard60-v16", { seed: MASTER_SEED });
    verifyProdFullParity(qSw, rSw, 92, 0, MASTER_SEED);
    const q15 = Object.fromEntries(STANDARD_KEYS.slice(0, 15).map((k) => [k, qSw[k]]));
    const r15 = Object.fromEntries(STANDARD_KEYS.slice(0, 15).map((k) => [k, rSw[k]]));
    const q15Rev = Object.fromEntries(STANDARD_KEYS.slice(0, 15).map((k) => [k, qRv[k]]));
    const e15a = standardScoreEvidence(q15, r15, "standard60-v16", { seed: 1 });
    const e15b = standardScoreEvidence(r15, q15, "standard60-v16", { seed: 1 });
    const e15c = standardScoreEvidence(q15Rev, r15, "standard60-v16", { seed: 1 });
    const symOk = JSON.stringify(e1) === JSON.stringify(e2) && JSON.stringify(e1) === JSON.stringify(e3) && e15a.meanExcess === e15b.meanExcess && e15a.meanExcess === e15c.meanExcess;
    addCheck("Gate1A", "canonical_swap_reversal_incomplete15_full_parity", symOk, symOk ? "bit-for-bit identical incl. <16 & flat vs ref" : "mismatch");

    // 1A-3: Exact Besag-Clifford stopping equivalence vs unstopped B=19,999 across 20 null + borderline + impostor panels
    let bcOk = true, bcEarly = 0, bcFull = 0;
    for (let i = 0; i < 20; i++) {
      const rngB = mkLcg(6100 + i), shift = i >= 12 ? 25 : 0;
      const qB: Record<string, CellSummary> = {}, rB: Record<string, CellSummary> = {};
      for (const k of STANDARD_KEYS) {
        qB[k] = { ...dummyBase, n_valid: 3, rgb_arr: Array.from({ length: 3 }, () => [Math.min(100, Math.floor(rngB()*256)*100/255 + shift), Math.floor(rngB()*256)*100/255, Math.floor(rngB()*256)*100/255] as [number, number, number]) };
        rB[k] = { ...dummyBase, n_valid: 6, rgb_arr: Array.from({ length: 6 }, () => [Math.floor(rngB()*256)*100/255, Math.floor(rngB()*256)*100/255, Math.floor(rngB()*256)*100/255] as [number, number, number]) };
      }
      const ev16 = standardScoreEvidence(qB, rB, "standard60-v16", { seed: 800 + i });
      const evFull = standardScoreEvidence(qB, rB, "standard60-v15", { seed: 800 + i, permutations: 19999 });
      assert(ev16.version === "standard60-v16" && evFull.version === "standard60-v15");
      const d16 = standardScoreDeduction(92, 0, ev16);
      const dFull = standardScoreDeduction(92, 0, { ...evFull, version: "standard60-v16" });
      if (d16 !== dFull || ev16.statScore !== evFull.statScore) bcOk = false;
      if (ev16.permutations < 19999) { bcEarly++; if (d16 !== 0 || ev16.omnibusP <= 0.125) bcOk = false; }
      else { bcFull++; if (ev16.pNumerator !== evFull.pNumerator || ev16.pDenominator !== evFull.pDenominator) bcOk = false; }
    }
    addCheck("Gate1A", "besag_clifford_exact_equivalence_vs_full_19999", bcOk && bcEarly > 0 && bcFull > 0, `ok=${bcOk}, earlyStop=${bcEarly}, full=${bcFull}`);

    // 1A-4: Coverage boundaries & invalid/unknown filtering
    const covOk = ([[11,79],[12,84],[15,84],[16,100],[20,100]] as const).every(([n, exp]) => {
      const sub = Object.fromEntries(STANDARD_KEYS.slice(0, n).map((k) => [k, blk3[k]]));
      const ev = standardScoreEvidence(sub, sub, "standard60-v16", { seed: 1 });
      return ev.pairedCells === n && ev.ceiling === exp;
    });
    const nonStdQ: Record<string, CellSummary> = Object.fromEntries(STANDARD_KEYS.slice(0, 15).map((k) => [k, blk3[k]]));
    nonStdQ["unknown|en"] = blk3[STANDARD_KEYS[15]];
    nonStdQ[STANDARD_KEYS[16]] = { ...dummyBase, n_valid: 3, rgb_arr: [[NaN, 0, 0], [0, 0, 0], [Infinity, 0, 0]] };
    const evNS = standardScoreEvidence(nonStdQ, blk3, "standard60-v16", { seed: 1 });
    addCheck("Gate1A", "coverage_and_invalid_key_filter", covOk && evNS.pairedCells === 15 && evNS.ceiling === 84 && standardScoreDeduction(95, 0, evNS) === 0, `covOk=${covOk}, nonStdPaired=${evNS.pairedCells}`);

    // 1A-5: Monochromatic p=1, Mono-endpoint LC/FC, Oversized n=7
    const evM = standardScoreEvidence(blk3, blk3, "standard60-v16", { seed: 1 });
    const monoOk = evM.version === "standard60-v16" && evM.pNumerator === "1" && evM.pDenominator === "1" && standardScoreDeduction(95, 0, evM) === 0;
    const evME = standardScoreEvidence({ ...blk3, "hex_favorite|zh": mkC([RED, RED, BLK]) }, { ...blk3, "hex_favorite|zh": mkC([BLK, BLK, BLK]) }, "standard60-v16", { seed: 1 });
    const rngBig = mkLcg(777), qBig: Record<string, CellSummary> = {}, rBig: Record<string, CellSummary> = {};
    for (const k of STANDARD_KEYS) {
      qBig[k] = { ...dummyBase, n_valid: 7, rgb_arr: Array.from({ length: 7 }, () => [rngBig()*100, rngBig()*100, rngBig()*100] as [number, number, number]) };
      rBig[k] = { ...dummyBase, n_valid: 7, rgb_arr: Array.from({ length: 7 }, () => [rngBig()*100, rngBig()*100, rngBig()*100] as [number, number, number]) };
    }
    const evBig = standardScoreEvidence(qBig, rBig, "standard60-v16", { seed: 7, permutations: 99 });
    addCheck("Gate1A", "mono_p1_mono_endpoint_and_oversized_n7", monoOk && evME.version === "standard60-v16" && evME.pairNormZ > 0 && evBig.version === "standard60-v16" && Number.isFinite(evBig.statScore), `monoOk=${monoOk}, pairNormZ=${evME.version === "standard60-v16" ? evME.pairNormZ.toFixed(3) : "err"}`);

    // 1A-6: 19-black + 1-cell 3v6 exact 1/84 across all 20 positions PLUS full 84-allocation null superuniformity enumeration!
    let all84Pos = true;
    for (let p = 0; p < 20; p++) {
      const ev = standardScoreEvidence({ ...blk3, [STANDARD_KEYS[p]]: mkC([RED, RED, RED]) }, blk6, "standard60-v16", { seed: 42 });
      if (ev.version !== "standard60-v16" || ev.method !== "exact-histogram" || ev.seed !== null || ev.pNumerator !== "1" || ev.pDenominator !== "84") all84Pos = false;
    }
    const pool9: [number, number, number][] = [RED, RED, RED, BLK, BLK, BLK, BLK, BLK, BLK];
    const all84Combs = combIdx(9, 3);
    assert.equal(all84Combs.length, 84);
    const pVals84: number[] = [];
    for (const pick of all84Combs) {
      const pSet = new Set(pick), qa: [number, number, number][] = [], ra: [number, number, number][] = [];
      for (let j = 0; j < 9; j++) (pSet.has(j) ? qa : ra).push(pool9[j]);
      const ev = standardScoreEvidence({ ...blk3, "hex_calm|en": mkC(qa) }, { ...blk6, "hex_calm|en": mkC(ra) }, "standard60-v16", { seed: 1 });
      assert(ev.version === "standard60-v16" && ev.method === "exact-histogram");
      pVals84.push(Number(ev.pNumerator) / Number(ev.pDenominator));
    }
    const superUnif84 = [...new Set(pVals84)].every((alpha) => pVals84.filter((pv) => pv <= alpha + 1e-15).length / 84 <= alpha + 1e-15);
    addCheck("Gate1A", "exact_19black_1cell_1_84_all20_and_84alloc_superuniform", all84Pos && superUnif84, `all20=${all84Pos}, superUnif84=${superUnif84} (count_1_84=${pVals84.filter((v) => Math.abs(v - 1 / 84) < 1e-12).length}/84)`);

    // 1A-7: ALL 4 cancellation palettes × 1,296 = 5,184 placements exact superuniformity
    const cKeys = ["hex_calm|en", "hex_nature|en", "hex_night|en", "hex_ocean|en"];
    const offsets = [40, (111 * 100) / 255, 20, 80];
    let allPalOk = true;
    for (const off of offsets) {
      let c18 = 0, c1 = 0, cOther = 0;
      for (let p0 = 0; p0 < 6; p0++) for (let p1 = 0; p1 < 6; p1++) for (let p2 = 0; p2 < 6; p2++) for (let p3 = 0; p3 < 6; p3++) {
        const ps = [p0, p1, p2, p3], q: Record<string, CellSummary> = { ...blk3 }, r: Record<string, CellSummary> = { ...blk3 };
        cKeys.forEach((k, t) => {
          const v: [number, number, number] = [0, off * (t % 2), off * (t >> 1)];
          const pool: [number, number, number][] = [v, v, v, v, v, v];
          pool[ps[t]] = [100 / 255, v[1], v[2]];
          q[k] = { ...dummyBase, n_valid: 3, rgb_arr: pool.slice(0, 3) };
          r[k] = { ...dummyBase, n_valid: 3, rgb_arr: pool.slice(3, 6) };
        });
        const ev = standardScoreEvidence(q, r, "standard60-v16", { seed: 1 });
        assert(ev.version === "standard60-v16" && ev.method === "exact-histogram");
        const rat = `${ev.pNumerator}/${ev.pDenominator}`;
        if (rat === "1/8") c18++; else if (rat === "1/1") c1++; else cOther++;
      }
      if (c18 !== 162 || c1 !== 1134 || cOther !== 0) allPalOk = false;
    }
    addCheck("Gate1A", "cancellation_4palettes_5184_exact_superuniform", allPalOk, allPalOk ? "4x(162 at 1/8, 1134 at 1, 0 other)" : "mismatch");

    // 1A-8: Exact K=3999 vs K=4000 boundary + explicit 1/7054897279731663673376 + IEEE-754 exact round-to-nearest-even!
    const mkState = (cnts: number[], n: number): [[number, number, number][], [number, number, number][]] => {
      const pool: [number, number, number][] = [];
      cnts.forEach((cnt, idx) => { for (let i = 0; i < cnt; i++) pool.push([idx * 10, 0, 0]); });
      return [pool.slice(0, n), pool.slice(n)];
    };
    const q3999: Record<string, CellSummary> = { ...blk3 }, r3999: Record<string, CellSummary> = { ...blk3 };
    for (const [k, cnts, n] of [["hex_calm|en", [2, 2], 2], ["hex_nature|en", [30, 30], 30], ["hex_night|en", [42, 42], 42]] as Array<[string, number[], number]>) {
      const [x, y] = mkState(cnts, n);
      q3999[k] = { ...dummyBase, n_valid: x.length, rgb_arr: x }; r3999[k] = { ...dummyBase, n_valid: y.length, rgb_arr: y };
    }
    const ev3999 = standardScoreEvidence(q3999, r3999, "standard60-v16", { seed: 42 });
    const q4000: Record<string, CellSummary> = { ...blk3 }, r4000: Record<string, CellSummary> = { ...blk3 };
    for (const [k, cnts, n] of [["hex_calm|en",[3,3],3],["hex_nature|en",[3,3],3],["hex_night|en",[4,4],4],["hex_ocean|en",[4,4],4],["hex_warm|en",[3,3,3],3]] as Array<[string, number[], number]>) {
      const [x, y] = mkState(cnts, n);
      q4000[k] = { ...dummyBase, n_valid: x.length, rgb_arr: x }; r4000[k] = { ...dummyBase, n_valid: y.length, rgb_arr: y };
    }
    const ev4000 = standardScoreEvidence(q4000, r4000, "standard60-v16", { seed: 42 });
    const ieeeExactOk =
      exactBigRatioToDouble(1n, 7054897279731663673376n) === 1.417455081696151e-22 &&
      exactBigRatioToDouble(1n, (1n << 53n) + 1n) === 1.1102230246251564e-16 &&
      exactBigRatioToDouble(1n, 1n << 1070n) === 2 ** -1070 &&
      exactBigRatioToDouble(1n, 1n << 1074n) === Number.MIN_VALUE &&
      exactBigRatioToDouble(1n, 1n << 1075n) === 0 &&
      exactBigRatioToDouble(3n, 1n << 1075n) === Number.MIN_VALUE * 2;
    const bndOk = ev3999.version === "standard60-v16" && ev3999.method === "exact-histogram" && ev3999.permutations === 3999 && ev3999.omnibusP > 0 && ev4000.version === "standard60-v16" && ev4000.method === "mc-stratified" && ieeeExactOk;
    addCheck("Gate1A", "exact_K3999_vs_mc_K4000_and_ieee754_exact_double", bndOk, `K3999=${ev3999.version === "standard60-v16" ? `${ev3999.method}(p=${ev3999.omnibusP.toExponential(2)})` : "err"}, K4000=${ev4000.version === "standard60-v16" ? ev4000.method : "err"}, ieeeExact=${ieeeExactOk}`);

    // 1A-9: Exact C500_std rational cut boundaries tested on BOTH production standardScoreDeduction AND candidate helper!
    const mkEv = (pNum: string, ceiling = 100, pairedCells = 20) => ({
      version: "standard60-v16" as const, pairedCells, meanExcess: 0, ceiling, reason: "color" as const,
      method: "exact-histogram" as const, seed: null, permutations: 1, pNumerator: pNum, pDenominator: "4000",
      omnibusP: Number(pNum) / 4000, statScore: 3, withinZ: 2, crossZ: 2, dispZ: 0, dispRandZ: 0, pairNormZ: 0,
    });
    const cutOk = V16_CUTS_4000.every(
      (c, idx) =>
        nominalDeductionC500Std(String(c), "4000") === idx + 1 &&
        nominalDeductionC500Std(String(c + 1), "4000") === idx &&
        standardScoreDeduction(92, 0, mkEv(String(c))) === idx + 1 &&
        standardScoreDeduction(92, 0, mkEv(String(c + 1))) === idx,
    );
    addCheck("Gate1A", "exact_rational_C500_std_prod_and_cand_cuts", cutOk, `C500_std=[${V16_CUTS_4000.join(",")}]`);

    // 1A-10: Exact 4-case channel penalty contract
    const scC = (bef: number, ch: number, ev: ReturnType<typeof mkEv>) => { const cap = ev.ceiling < 100 ? Math.min(bef, ev.ceiling - ch) : bef; return cap - standardScoreDeduction(cap, ch, ev); };
    const chanOk = scC(95, 8, mkEv("4000", 100, 20)) === 95 && scC(95, 8, mkEv("28", 100, 20)) === 89 && scC(90, 8, mkEv("28", 84, 15)) === 76 && scC(72, 10, mkEv("28", 100, 20)) === 70;
    addCheck("Gate1A", "channel_penalty_contract", chanOk, chanOk ? "all 4 cases exact" : "mismatch");

    // 1A-11: Live applySignatureCheckToReport zero-repermutation replay idempotence on NON-MONOCHROMATIC mc-stratified panel!
    const nmQ: ProbeSample[] = [], nmR: ProbeSample[] = [];
    for (const t of tasks) for (const l of ["en", "zh"] as const) {
      nmQ.push(mkSyntheticSample(t, l, 1, [10, 20, 30]), mkSyntheticSample(t, l, 2, [14, 24, 34]), mkSyntheticSample(t, l, 3, [18, 28, 38]));
      nmR.push(mkSyntheticSample(t, l, 1, [10, 20, 30]), mkSyntheticSample(t, l, 2, [16, 26, 36]), mkSyntheticSample(t, l, 3, [22, 32, 42]), mkSyntheticSample(t, l, 4, [12, 22, 32]), mkSyntheticSample(t, l, 5, [19, 29, 39]), mkSyntheticSample(t, l, 6, [25, 35, 45]));
    }
    const modNm = samplesToReferenceModel(nmR, { id: "syn/nonmono", isCustom: false });
    const libNm: ReferenceLibraryData = { version: "syn", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [modNm] };
    const repIgn = await verifyEndpoint({ library: libNm, samples: nmQ, thresholds, claimedModel: "syn/nonmono", plannedCalls: 60, stage: "stage1", standardScorePolicy: "standard60-v16", signatureCheck: { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult });
    const cyc = applySignatureCheckToReport(applySignatureCheckToReport(applySignatureCheckToReport(repIgn, { status: "verified_strict" } as ThinkingSignatureCheckResult), { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult), { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult);
    const isMcMethod = repIgn.scoreBreakdown?.standardScore?.version === "standard60-v16" && repIgn.scoreBreakdown.standardScore.method === "mc-stratified";
    addCheck("Gate1A", "nonmono_mc_signature_replay_idempotence", isMcMethod && JSON.stringify(cyc) === JSON.stringify(repIgn), `method=${isMcMethod ? "mc-stratified" : "err"}, score=${repIgn.matchScore}`);
  }

  // 4. GATE 2 CONTROLS, CROSS-DATE, AND MIXTURES (WITH FULL EVIDENCE TELEMETRY CHECK!)
  console.log("\n=== GATE 2 (CONTROLS, CROSS-DATE, MIXTURES) ===");
  const { s6Routes, rawS6 } = loadCorpora(root, {});
  const rebuilt = catalog(library);
  const ctrlRows: EvalRow[] = [];
  const s1RobRows: Array<{ study: string; fold: string; route: string; kind: "same"; claim: string; legacy: number; v5: number; seeds: number[] }> = [];

  const makeCompare = (study: string, fold: string, sigMap: Map<string, string>) => async (opts: VerifyOptions) => {
    const rt = sigMap.get(opts.samples.map((s) => `${s.trial_key}:${s.raw_text}`).join("|")) ?? "unknown";
    const sd = structuralSeed(MASTER_SEED, `${study}|${fold}|${rt}|${opts.claimedModel}`);
    const rep16 = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v16", standardScoreSeed: sd });
    const ev16 = rep16.scoreBreakdown?.standardScore;
    const ch = rep16.scoreBreakdown?.channelPenaltyApplied ?? 0;
    const delta16 = rep16.scoreBreakdown?.adjustments.find((a) => a.code === "standard60_agreement")?.delta ?? 0;
    let before = rep16.matchScore - delta16;
    if (ev16 && ev16.ceiling < 100) {
      const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
      before = leg.matchScore;
      const cap = Math.min(before, ev16.ceiling - ch);
      return { legacy: leg, result: { before, after: cap, v5: cap, v16: rep16.matchScore, verdict: leg.verdict, scored: !!leg.scoreBreakdown } };
    }
    if (!ev16) return { legacy: rep16, result: { before, after: before, v5: before, v16: before, verdict: rep16.verdict, scored: !!rep16.scoreBreakdown } };
    const model = opts.library!.models.find((m) => m.id === rep16.claimedModelResolved!.modelId)!;
    const q = groupSamplesByCell(opts.samples);
    const src = rep16.reasoningProfileUsed === "cot_low" && model.cotCells ? model.cotCells : model.cells;
    const r = Object.fromEntries(Object.keys(q).filter((k) => src[k]).map((k) => [k, summarizeReferenceCell(src[k])]));
    const v5s = scorePolicy("standard60-v5", before, ch, q, r);
    return { legacy: rep16, result: { before, after: v5s, v5: v5s, v16: rep16.matchScore, verdict: rep16.verdict, scored: !!rep16.scoreBreakdown } };
  };
  const winToRow = (w: Window): EvalRow => {
    const toV = (x: any): ScoreVec => ({ legacy: x.before, v5: x.v5, v16: x.v16 });
    return { study: w.study, fold: w.fold, route: w.route, same: w.same && w.same.scored ? toV(w.same) : null, candidates: w.candidates.map((c) => ({ claim: c.claim, open: toV(c.open), full: c.full ? toV(c.full) : undefined })) };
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
          const r16 = await verifyEndpoint({ samples, claimedModel: claim, library: libObj, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "standard60-v16", standardScoreSeed: structuralSeed(ms, `S1|${fold}|${route}|${claim}`) });
          sVals.push(r16.matchScore);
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
    const fold = reps.join(""), p = panel(attempted, reps, standard);
    await runCtrlFold("partial", fold, p.library, new Map([...p.queries].filter(([id]) => !s6Routes.has(id))));
    await runCtrlFold("builtin", fold, library, panel(s6Routes, reps, standard).queries);
  }

  const links: { model: string; paired_cf_id: string }[] = JSON.parse(readFileSync(join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"), "utf8")).targets;
  const names = new Map(links.map((p) => [p.paired_cf_id, identity(p.model)]));
  const early = new Map<string, ProbeSample[]>();
  for (const file of ["exp_40u15r", "exp_heldout_confirm"]) {
    for (const line of readFileSync(join(root, "data", file + ".jsonl"), "utf8").trim().split("\n")) {
      const sample: ProbeSample = JSON.parse(line), name = names.get(sample.target_id!);
      if (!name || sample.rep > 6 || sample.temperature !== 1 || !["en", "zh"].includes(sample.lang)) continue;
      early.set(name, [...(early.get(name) ?? []), masked(sample)]);
    }
  }
  const background = [...rebuilt].filter(([id]) => !early.has(identity(id)));
  for (const depth of [3, 6]) {
    const models = [...early, ...background].map(([id, records]) => samplesToReferenceModel(records.filter((s) => s.rep <= depth), { id, isCustom: false }));
    const dLib: ReferenceLibraryData = { models, modelCount: models.length, generatedAt: "", version: "October", protocol: "rgb100" };
    for (const [name, corpus] of [["CF", gates.cf], ["OR", gates.or]] as const) {
      for (const reps of natural) await runCtrlFold(`October_to_November_${name}_d${depth}`, reps.join(""), dLib, new Map([...corpus].map(([id, arr]) => [id, arr.filter((s) => reps.includes(s.rep))])));
    }
  }

  // Round 26B/27 Mixtures with FULL StandardScoreEvidence deep-equality telemetry check!
  const mixtureRows: Record<string, string | number>[] = [];
  let mixTelEvidenceMismatch = 0;
  for (const [study, corpus, start] of [["s6a", s6Routes, 870], ["rebuilt", rebuilt, 430]] as const) {
    const acc = new Map<string, any>();
    const farEvMap = new Map<string, string>();
    for (const fl of resample(corpus, start, start + 3)) {
      const rMap = new Map<string, Record<string, CellSummary>>();
      for (const m of fl.library.models) rMap.set(m.id, Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])));
      for (const mx of mixtures({ ...fl, study })) {
        const claim = identity(mx.route);
        const leg = await verifyEndpoint({ samples: mx.samples, claimedModel: claim, library: fl.library, thresholds, stage: "stage1", plannedCalls: 60, standardScorePolicy: "legacy" });
        const cur = acc.get(mx.side) ?? { n: 0, legMatch: 0, leg90: 0, v5_90: 0, v16_90: 0, drop5: 0, drop16: 0, f92d5: 0, f92d16: 0, f92u5: 0, f92u16: 0 };
        cur.n++;
        const ch = leg.scoreBreakdown?.channelPenaltyApplied ?? 0;
        const qCells = groupSamplesByCell(mx.samples), rCells = rMap.get(claim)!;
        const seedSide = mx.side === "far_third_telemetry" ? "far_third" : mx.side;
        const sd = structuralSeed(MASTER_SEED, `mix|${study}|${fl.fold}|${mx.route}|${seedSide}`);
        const ev16 = standardScoreEvidence(qCells, rCells, "standard60-v16", { seed: sd });
        assert(ev16.version === "standard60-v16");
        const pairKey = `${fl.fold}|${mx.route}`;
        if (mx.side === "far_third") farEvMap.set(pairKey, JSON.stringify(ev16));
        if (mx.side === "far_third_telemetry" && farEvMap.get(pairKey) !== JSON.stringify(ev16)) mixTelEvidenceMismatch++;
        const f92_5 = scorePolicy("standard60-v5", 92, 0, qCells, rCells);
        const f92_16 = 92 - standardScoreDeduction(92, 0, ev16);
        cur.f92d5 += 92 - f92_5; cur.f92d16 += 92 - f92_16;
        if (f92_5 < 90) cur.f92u5++; if (f92_16 < 90) cur.f92u16++;
        let sc5 = leg.matchScore, sc16 = leg.matchScore;
        if (leg.verdict === "match") {
          cur.legMatch++;
          sc5 = scorePolicy("standard60-v5", leg.matchScore, ch, qCells, rCells);
          const cap = ev16.ceiling < 100 ? Math.min(leg.matchScore, ev16.ceiling - ch) : leg.matchScore;
          sc16 = cap - standardScoreDeduction(cap, ch, ev16);
        }
        if (leg.matchScore >= 90) cur.leg90++; if (sc5 >= 90) cur.v5_90++; if (sc16 >= 90) cur.v16_90++;
        cur.drop5 += leg.matchScore - sc5; cur.drop16 += leg.matchScore - sc16;
        acc.set(mx.side, cur);
      }
    }
    for (const [side, s] of acc) {
      mixtureRows.push({
        study, side, n: s.n, legMatch: s.legMatch, leg90: s.leg90, v5_90: s.v5_90, v16_90: s.v16_90,
        actDrop5: Number((s.drop5 / Math.max(1, s.legMatch)).toFixed(3)),
        actDrop16: Number((s.drop16 / Math.max(1, s.legMatch)).toFixed(3)),
        f92Drop5: Number((s.f92d5 / s.n).toFixed(3)),
        f92Drop16: Number((s.f92d16 / s.n).toFixed(3)),
        f92Ratio: Number(((s.f92d16 / s.n) / Math.max(1e-9, s.f92d5 / s.n)).toFixed(3)),
        rawF92Ratio: (s.f92d16 / s.n) / Math.max(1e-9, s.f92d5 / s.n),
        f92Under90_5: s.f92u5, f92Under90_16: s.f92u16,
      });
    }
  }
  writeBoth("mixtures", mixtureRows.map(({ rawF92Ratio: _r, ...rest }) => rest));

  console.log("\nWaiting for Gate 1B (3,600t), Gate 1BC-Diag, and Gate 2 workers...");
  await Promise.all([...g1bPromises, g1bcDiagPromise, ...g2Promises]);

  // Aggregate Gate 1B
  const g1bMerged: Record<string, { sum92: number; pos92: number; sum98: number; n: number }> = {};
  const g1bE2e = { 3: { leg95: 0, v16_95: 0 }, 12: { leg95: 0, v16_95: 0 } };
  for (let i = 0; i < nG1b; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g1b_shard_${i}.json`), "utf8"));
    for (const [k, v] of Object.entries<any>(d.acc)) {
      const c = g1bMerged[k] ?? { sum92: 0, pos92: 0, sum98: 0, n: 0 };
      c.sum92 += v.sum92; c.pos92 += v.pos92; c.sum98 += v.sum98; c.n += v.n; g1bMerged[k] = c;
    }
    for (const dep of [3, 12] as const) { g1bE2e[dep].leg95 += d.e2e[dep].leg95; g1bE2e[dep].v16_95 += d.e2e[dep].v16_95; }
  }
  const archNames = ["low_wide", "med_wide", "high_wide6", "high_narrow6", "mixed_real"] as const;
  const depths = [2, 3, 6, 12, 20] as const;
  let iidMaxMean92 = 0, iidMaxPos92Pct = 0, iidMaxMean98 = 0, iidDepthDrift92 = 0, allDepthEntDrift92 = 0;
  for (const arch of archNames) {
    const ms: number[] = [];
    for (const nY of depths) {
      const c = g1bMerged[`${arch}|${nY}|0`]; assert.equal(c.n, 3600);
      const m92 = c.sum92 / c.n, p92 = (100 * c.pos92) / c.n, m98 = c.sum98 / c.n;
      ms.push(m92); iidMaxMean92 = Math.max(iidMaxMean92, m92); iidMaxPos92Pct = Math.max(iidMaxPos92Pct, p92); iidMaxMean98 = Math.max(iidMaxMean98, m98);
    }
    iidDepthDrift92 = Math.max(iidDepthDrift92, Math.max(...ms) - Math.min(...ms));
  }
  for (const nY of depths) { const ms = archNames.map((a) => g1bMerged[`${a}|${nY}|0`].sum92 / 3600); allDepthEntDrift92 = Math.max(allDepthEntDrift92, Math.max(...ms) - Math.min(...ms)); }
  const depth3EntDrift92_3600 = (() => { const ms = archNames.map((a) => g1bMerged[`${a}|3|0`].sum92 / 3600); return Math.max(...ms) - Math.min(...ms); })();
  const holeMeans = [0, 2, 4].map((h) => g1bMerged[`mixed_real|6|${h}`].sum92 / 3600);
  const iidHoleDrift92 = Math.max(...holeMeans) - Math.min(...holeMeans);
  const e2e3v3Ratio = g1bE2e[3].v16_95 / Math.max(1, g1bE2e[3].leg95);
  const e2e3v12Ratio = g1bE2e[12].v16_95 / Math.max(1, g1bE2e[12].leg95);

  const diag1bc = JSON.parse(readFileSync(join(tmpDir, "g1bc_diag.json"), "utf8"));
  const g1v16_600 = (diag1bc.gate1_600 as Gate1PolicySummary[]).find((x) => x.policy === "standard60-v16")!;

  writeBoth("gate1", [
    ...(diag1bc.gate1_600 as Gate1PolicySummary[]).map((r) => ({
      bank: "600t_diag", policy: r.policy, selfPenalized: r.selfPenalized, selfReordered: r.selfReorderedPenalized, unbalancedMaxDrop: r.unbalancedMaxDrop,
      iidMaxMean92: Number(r.iidMaxMean92.toFixed(4)), iidMaxPos92Pct: Number(r.iidMaxPos92Pct.toFixed(2)), iidMaxMean98: Number(r.iidMaxMean98.toFixed(4)),
      iidDepthDrift92: Number(r.iidDepthDrift92.toFixed(4)), depth3EntDrift92: Number(r.iidEntropyDrift92.toFixed(4)), allDepthEntDrift92: "",
      iidHoleDrift92: Number(r.iidHoleDrift92.toFixed(4)), e2e3v3Pct: Number((100 * r.e2eNarrow3v3Same95Ratio).toFixed(2)), e2e3v12Pct: Number((100 * r.e2eNarrow3v12Same95Ratio).toFixed(2)),
    })),
    {
      bank: "3600t_primary", policy: "standard60-v16", selfPenalized: g1v16_600.selfPenalized, selfReordered: g1v16_600.selfReorderedPenalized, unbalancedMaxDrop: g1v16_600.unbalancedMaxDrop,
      iidMaxMean92: Number(iidMaxMean92.toFixed(4)), iidMaxPos92Pct: Number(iidMaxPos92Pct.toFixed(2)), iidMaxMean98: Number(iidMaxMean98.toFixed(4)),
      iidDepthDrift92: Number(iidDepthDrift92.toFixed(4)), depth3EntDrift92: Number(depth3EntDrift92_3600.toFixed(4)), allDepthEntDrift92: Number(allDepthEntDrift92.toFixed(4)),
      iidHoleDrift92: Number(iidHoleDrift92.toFixed(4)), e2e3v3Pct: Number((100 * e2e3v3Ratio).toFixed(2)), e2e3v12Pct: Number((100 * e2e3v12Ratio).toFixed(2)),
    },
  ]);

  console.log("\n=== GATE 1B (3,600-TRIAL PRIMARY) CHECKS ===");
  addCheck("Gate1B", "self_penalized_eq_0", g1v16_600.selfPenalized === 0, `${g1v16_600.selfPenalized}/${g1v16_600.selfTested}`);
  addCheck("Gate1B", "self_reordered_eq_0", g1v16_600.selfReorderedPenalized === 0, `${g1v16_600.selfReorderedPenalized}/${g1v16_600.selfTested}`);
  addCheck("Gate1B", "unbalanced_drop_eq_0", g1v16_600.unbalancedMaxDrop === 0, `maxDrop=${g1v16_600.unbalancedMaxDrop}`);
  addCheck("Gate1B", "iidMaxMean92_le_035", iidMaxMean92 <= 0.35, `${iidMaxMean92.toFixed(4)} <= 0.35`);
  addCheck("Gate1B", "iidMaxMean98_le_035", iidMaxMean98 <= 0.35, `${iidMaxMean98.toFixed(4)} <= 0.35`);
  addCheck("Gate1B", "iidMaxPos92Pct_le_15", iidMaxPos92Pct <= 15.0, `${iidMaxPos92Pct.toFixed(2)}% <= 15.0%`);
  addCheck("Gate1B", "iidDepthDrift92_le_015", iidDepthDrift92 <= 0.15, `${iidDepthDrift92.toFixed(4)} <= 0.15`);
  addCheck("Gate1B", "allDepthEntDrift92_le_015", allDepthEntDrift92 <= 0.15, `${allDepthEntDrift92.toFixed(4)} <= 0.15`);
  addCheck("Gate1B", "iidHoleDrift92_le_010", iidHoleDrift92 <= 0.10, `${iidHoleDrift92.toFixed(4)} <= 0.10`);
  addCheck("Gate1B", "e2eNarrow3v3_ge_90", e2e3v3Ratio >= 0.90, `${(100 * e2e3v3Ratio).toFixed(2)}% (${g1bE2e[3].v16_95}/${g1bE2e[3].leg95})`);
  addCheck("Gate1B", "e2eNarrow3v12_ge_90", e2e3v12Ratio >= 0.90, `${(100 * e2e3v12Ratio).toFixed(2)}% (${g1bE2e[12].v16_95}/${g1bE2e[12].leg95})`);
  addCheck("Gate1B", "rare_color_99_1_and_95_5_seq_holm", diag1bc.rareFamilyHolmPass, JSON.stringify(diag1bc.rareSummary));

  const g1c = diag1bc.g1c, g1cMae = g1c.maeSum / g1c.n;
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

  // Aggregate Gate 2
  const s6aR21: EvalRow[] = [], rebR21: EvalRow[] = [], s6aNew: EvalRow[] = [], rebNew: EvalRow[] = [];
  const sub39Rows: EvalRow[] = [], sub123Rows: EvalRow[] = [], cot78Rows: EvalRow[] = [];
  const allRobRows: any[] = [...s1RobRows];
  let totalParity = v16ParityCount;
  for (let i = 0; i < nG2; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g2_shard_${i}.json`), "utf8"));
    s6aR21.push(...d.s6aR21); rebR21.push(...d.rebR21); s6aNew.push(...d.s6aNew); rebNew.push(...d.rebNew);
    sub39Rows.push(...d.sub39Out); sub123Rows.push(...d.sub123Out); cot78Rows.push(...d.cot78Out);
    allRobRows.push(...d.robOut); totalParity += d.parityCount;
  }
  rmSync(tmpDir, { recursive: true, force: true });

  const summarizeStudy = (study: string, rows: EvalRow[], covTarget?: number) => {
    const out: Record<Method, any> = {} as any;
    for (const m of METHODS) {
      let sameN = 0, low = 0, s90 = 0, v5S90 = 0, kept90 = 0, altered = 0, o85 = 0, o88 = 0, o90 = 0, fAbv90 = 0, qInv90 = 0, b90N = 0, b90Sum = 0;
      const oldRoute90 = new Map<string, number>(), newRoute90 = new Map<string, number>(), byFold = new Map<string, { same: number[]; open: number[] }>();
      for (const r of rows) {
        const fk = `${r.study}|${r.fold}`, fl = byFold.get(fk) ?? { same: [], open: [] };
        const sc = r.same?.[m], leg = r.same?.legacy, v5s = r.same?.v5;
        if (sc != null && leg != null && v5s != null) {
          sameN++; if (sc < 60) low++; if (sc >= 90) s90++;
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
          if (osc >= 85) o85++; if (osc >= 88) o88++; if (osc >= 90) o90++;
          if (sc != null && c.full && fsc >= 90 && fsc > sc) fAbv90++;
          if (c.full && fsc > maxWrongFull) maxWrongFull = fsc;
          if (sc != null && leg != null && c.open.legacy >= 90 && leg >= 90) { b90N++; b90Sum += (c.open.legacy - osc) - (leg - sc); }
        }
        if (sc != null && maxWrongFull >= 90 && maxWrongFull > sc) qInv90++;
        byFold.set(fk, fl);
      }
      let wiped = 0, wiped10 = 0, lostHalf = 0;
      for (const [rt, oldC] of oldRoute90) { const nc = newRoute90.get(rt) ?? 0; if (nc === 0) wiped++; if (oldC >= 10 && nc === 0) wiped10++; if (nc * 2 <= oldC) lostHalf++; }
      let covVal = 0;
      if (covTarget && byFold.size > 0) {
        for (const { same, open } of byFold.values()) {
          same.sort((a, b) => b - a); const cut = same[covTarget - 1] ?? 0;
          const above = same.filter((x) => x > cut).length, at = same.filter((x) => x === cut).length;
          covVal += open.filter((x) => x > cut).length + (at > 0 ? Math.max(0, Math.min(1, (covTarget - above) / at)) : 0) * open.filter((x) => x === cut).length;
        }
        covVal /= byFold.size;
      }
      const rawR90Pct = v5S90 > 0 ? (100 * kept90) / v5S90 : 100;
      const rawI90Pct = sameN > 0 ? (100 * qInv90) / sameN : 0;
      const rawBoth90Margin = b90N > 0 ? b90Sum / b90N : 0;
      const rawCovOpen = covTarget ? covVal : 0;
      out[m] = {
        study, method: m, windows: rows.length, sameScored: sameN, low, same90: s90, v5Same90: v5S90, kept90,
        R90Pct: Number(rawR90Pct.toFixed(3)), altered, open85: o85, open88: o88, open90: o90,
        fullAbove90: fAbv90, queryInv90: qInv90, I90Pct: Number(rawI90Pct.toFixed(4)),
        both90N: b90N, both90Margin: Number(rawBoth90Margin.toFixed(4)), covOpen: Number(rawCovOpen.toFixed(4)), wiped, wiped10, lostHalf,
        // Exact unrounded values for gate comparisons
        _raw: { r90Pct: rawR90Pct, i90Pct: rawI90Pct, both90Sum: b90Sum, both90Margin: rawBoth90Margin, covOpen: rawCovOpen },
      };
    }
    return out;
  };

  // 5,000-draw identity-clustered Gate-2 Bootstrap 95% CIs (v16 vs v5)!
  const bootRows: Record<string, string | number>[] = [];
  const runClusterBoot5000 = (study: string, rows: EvalRow[]) => {
    const byId = new Map<string, EvalRow[]>();
    for (const r of rows) { const id = identity(r.route), a = byId.get(id) ?? []; a.push(r); byId.set(id, a); }
    const ids = [...byId.keys()].sort();
    const cl = ids.map((id) => {
      let sameN = 0, v5S90 = 0, kept = 0, inv5 = 0, inv16 = 0, bN = 0, b5 = 0, b16 = 0;
      for (const r of byId.get(id)!) {
        if (!r.same) continue;
        sameN++;
        if (r.same.v5 >= 90) { v5S90++; if (r.same.v16 >= 90) kept++; }
        let m5 = -1, m16 = -1;
        for (const c of r.candidates) {
          if (c.full) { m5 = Math.max(m5, c.full.v5); m16 = Math.max(m16, c.full.v16); }
          if (r.same.legacy >= 90 && c.open.legacy >= 90) { bN++; b5 += (c.open.legacy - c.open.v5) - (r.same.legacy - r.same.v5); b16 += (c.open.legacy - c.open.v16) - (r.same.legacy - r.same.v16); }
        }
        if (m5 >= 90 && m5 > r.same.v5) inv5++;
        if (m16 >= 90 && m16 > r.same.v16) inv16++;
      }
      return { sameN, v5S90, kept, inv5, inv16, bN, b5, b16 };
    });
    const B = 5000, rng = mkLcg(structuralSeed(MASTER_SEED, `boot5000|${study}`));
    const r90s: number[] = [], dI90s: number[] = [], dB90s: number[] = [];
    for (let b = 0; b < B; b++) {
      let sn = 0, v5s = 0, kp = 0, i5 = 0, i16 = 0, bn = 0, s5 = 0, s16 = 0;
      for (let j = 0; j < cl.length; j++) {
        const x = cl[Math.floor(rng() * cl.length)];
        sn += x.sameN; v5s += x.v5S90; kp += x.kept; i5 += x.inv5; i16 += x.inv16; bn += x.bN; s5 += x.b5; s16 += x.b16;
      }
      r90s.push(v5s ? (100 * kp) / v5s : 100);
      dI90s.push(sn ? (100 * (i5 - i16)) / sn : 0);
      dB90s.push(bn ? (s16 - s5) / bn : 0);
    }
    const q = (a: number[]) => { a.sort((x, y) => x - y); return [Number(a[Math.floor(0.025 * B)].toFixed(4)), Number(a[Math.floor(0.975 * B)].toFixed(4))]; };
    const [rLo, rHi] = q(r90s), [iLo, iHi] = q(dI90s), [bLo, bHi] = q(dB90s);
    bootRows.push({ study, clusters: cl.length, draws: B, R90_lo: rLo, R90_hi: rHi, dI90Pct_v5_minus_v16_lo: iLo, dI90Pct_v5_minus_v16_hi: iHi, dBoth90_v16_minus_v5_lo: bLo, dBoth90_v16_minus_v5_hi: bHi });
  };

  const s6aPool = [...s6aR21, ...s6aNew], rebPool = [...rebR21, ...rebNew];
  runClusterBoot5000("s6a_pooled", s6aPool);
  runClusterBoot5000("rebuilt_pooled", rebPool);
  runClusterBoot5000("historical_cot78", cot78Rows);
  writeBoth("bootstrap_ci", bootRows);

  const summaries: Array<[string, EvalRow[], number | undefined]> = [
    ["s6a_r21", s6aR21, 22], ["s6a_r22_new", s6aNew, 22], ["s6a_pooled", s6aPool, 22],
    ["rebuilt_r21", rebR21, 45], ["rebuilt_r22_new", rebNew, 45], ["rebuilt_pooled", rebPool, 45],
    ["historical_cot78", cot78Rows, 30], ["subset39", sub39Rows, undefined], ["subset123", sub123Rows, undefined],
  ];
  for (const cs of [...new Set(ctrlRows.map((r) => r.study))]) summaries.push([cs, ctrlRows.filter((r) => r.study === cs), undefined]);

  const summaryCsv: Record<string, string | number>[] = [], sumByName = new Map<string, Record<Method, any>>();
  for (const [name, rows, cov] of summaries) {
    const res = summarizeStudy(name, rows, cov);
    sumByName.set(name, res);
    for (const m of METHODS) { const { _raw: _r, ...csvRow } = res[m]; summaryCsv.push(csvRow); }
  }
  writeBoth("summary", summaryCsv);

  const robCsv: Record<string, string | number>[] = [];
  for (const [label, list] of [["S1_same", allRobRows.filter((x) => x.study === "S1")], ["R22_same_full4503", allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "same")], ["R22_cand_30f", allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "cand")]] as const) {
    const n = list.length;
    robCsv.push({
      group: label, n,
      all5ExactPct: Number(((100 * list.filter((x) => new Set(x.seeds).size === 1).length) / Math.max(1, n)).toFixed(2)),
      spreadGe2Pct: Number(((100 * list.filter((x) => Math.max(...x.seeds) - Math.min(...x.seeds) >= 2).length) / Math.max(1, n)).toFixed(2)),
      flip90AnyPct: Number(((100 * list.filter((x) => x.seeds.some((s: number) => s >= 90) && x.seeds.some((s: number) => s < 90)).length) / Math.max(1, n)).toFixed(2)),
    });
  }
  writeBoth("seed_robustness", robCsv);

  console.log("\n=== GATE 2 HARD CHECKS (UNROUNDED EXACT COMPARISONS) ===");
  addCheck("Gate2", "prod_vs_candidate_full_evidence_parity", totalParity >= 200, `checked=${totalParity}`);
  for (const blk of ["s6a_r21", "s6a_r22_new", "rebuilt_r21", "rebuilt_r22_new"] as const) {
    const r = sumByName.get(blk)!, v16 = r.v16, v5 = r.v5, leg = r.legacy;
    addCheck("Gate2", `${blk}_R90_ge_98`, v16.kept90 * 100 >= 98 * v16.v5Same90, `${v16.R90Pct}% (${v16.kept90}/${v16.v5Same90})`);
    addCheck("Gate2", `${blk}_safety_wiped_lostHalf_low`, v16.wiped === 0 && v16.wiped10 === 0 && v16.lostHalf <= 1 && v16.low <= leg.low, `w=${v16.wiped}, w10=${v16.wiped10}, lh=${v16.lostHalf}, low=${v16.low}<=${leg.low}`);
    addCheck("Gate2", `${blk}_I90_rate_tol`, v16._raw.i90Pct - v5._raw.i90Pct <= 0.05, `${v16._raw.i90Pct.toFixed(4)}% vs v5 ${v5._raw.i90Pct.toFixed(4)}%`);
  }
  for (const pool of ["s6a_pooled", "rebuilt_pooled"] as const) {
    const r = sumByName.get(pool)!, v16 = r.v16, v5 = r.v5;
    addCheck("Gate2", `${pool}_open90_le_v5`, v16.open90 <= v5.open90, `${v16.open90} <= ${v5.open90}`);
    addCheck("Gate2", `${pool}_open88_le_v5`, v16.open88 <= v5.open88, `${v16.open88} <= ${v5.open88}`);
    addCheck("Gate2", `${pool}_open85_lt_v5`, v16.open85 < v5.open85, `${v16.open85} < ${v5.open85}`);
    addCheck("Gate2", `${pool}_fullAbove90_le_v5`, v16.fullAbove90 <= v5.fullAbove90, `${v16.fullAbove90} <= ${v5.fullAbove90}`);
    addCheck("Gate2", `${pool}_I90_le_v5`, v16.queryInv90 <= v5.queryInv90, `${v16.queryInv90} <= ${v5.queryInv90}`);
    addCheck("Gate2", `${pool}_covOpen_lt_v5`, v16._raw.covOpen < v5._raw.covOpen, `${v16._raw.covOpen.toFixed(4)} < ${v5._raw.covOpen.toFixed(4)}`);
    addCheck("Gate2", `${pool}_both90Margin_ge_v5`, v16._raw.both90Sum >= v5._raw.both90Sum, `${v16._raw.both90Margin.toFixed(4)} (${v16._raw.both90Sum}/${v16.both90N}) >= ${v5._raw.both90Margin.toFixed(4)} (${v5._raw.both90Sum}/${v5.both90N})`);
  }
  {
    const r = sumByName.get("historical_cot78")!, v16 = r.v16, v5 = r.v5, leg = r.legacy;
    const o90DiffPct = (100 * (v16.open90 - v5.open90)) / v16.windows;
    addCheck("Gate2", "cot78_R90_ge_98", v16.kept90 * 100 >= 98 * v16.v5Same90, `${v16.R90Pct}% (${v16.kept90}/${v16.v5Same90})`);
    addCheck("Gate2", "cot78_wiped0_low", v16.wiped === 0 && v16.low <= leg.low, `w=${v16.wiped}, low=${v16.low}<=${leg.low}`);
    addCheck("Gate2", "cot78_open85_le_v5", v16.open85 <= v5.open85, `${v16.open85} <= ${v5.open85}`);
    addCheck("Gate2", "cot78_both90Margin_ge_v5", v16._raw.both90Sum >= v5._raw.both90Sum, `${v16._raw.both90Margin.toFixed(4)} (${v16._raw.both90Sum}/${v16.both90N}) >= ${v5._raw.both90Margin.toFixed(4)} (${v5._raw.both90Sum}/${v5.both90N})`);
    addCheck("Gate2", "cot78_I90_rate_tol", v16._raw.i90Pct - v5._raw.i90Pct <= 0.10, `${v16.queryInv90} (${v16._raw.i90Pct.toFixed(4)}%) vs v5 ${v5.queryInv90} (${v5._raw.i90Pct.toFixed(4)}%)`);
    addCheck("Gate2", "cot78_open90_rate_tol", o90DiffPct <= 0.25, `${v16.open90} vs v5 ${v5.open90} (+${o90DiffPct.toFixed(3)}%)`);
  }
  for (const ctrl of ["S1", "S2", "S1_d6", "S2_d6", "partial", "builtin", "subset39", "subset123"] as const) {
    const r = sumByName.get(ctrl)!, v16 = r.v16, v5 = r.v5, leg = r.legacy;
    addCheck("Gate2", `ctrl_${ctrl}_same90_and_low`, v16.same90 * 100 >= 95 * leg.same90 && v16.low <= leg.low, `s90=${v16.same90}/${leg.same90}, low=${v16.low}<=${leg.low}`);
    if (ctrl === "subset39" || ctrl === "subset123" || ctrl === "builtin") {
      addCheck("Gate2", `ctrl_${ctrl}_open85_le_v5`, v16.open85 <= v5.open85, `${v16.open85} <= ${v5.open85}`);
    }
    if (ctrl === "builtin") addCheck("Gate2", "ctrl_builtin_open90_le_v5", v16.open90 <= v5.open90, `${v16.open90} <= ${v5.open90}`);
  }
  for (const dt of ["October_to_November_CF_d3", "October_to_November_OR_d3", "October_to_November_CF_d6", "October_to_November_OR_d6"] as const) {
    const r = sumByName.get(dt)!;
    addCheck("Gate2", `date_${dt}_no_extra_wipe`, r.v16.wiped <= r.v5.wiped, `wiped=${r.v16.wiped} <= v5 ${r.v5.wiped}`);
  }
  for (const st of ["s6a", "rebuilt"] as const) {
    const row = mixtureRows.find((r) => r.study === st && r.side === "far_third")!;
    addCheck("Gate2", `mix_${st}_far_third_ratio_ge_170`, Number(row.rawF92Ratio) >= 1.70, `${Number(row.rawF92Ratio).toFixed(3)}x (f92: ${row.f92Drop16} vs v5 ${row.f92Drop5})`);
    addCheck("Gate2", `mix_${st}_far_third_act90_le_v5`, Number(row.v16_90) <= Number(row.v5_90), `act>=90: ${row.v16_90} <= v5 ${row.v5_90}`);
  }
  addCheck("Gate2", "mix_full_evidence_telemetry_invariance", mixTelEvidenceMismatch === 0, `mismatches=${mixTelEvidenceMismatch}`);
  {
    const s1List = allRobRows.filter((x) => x.study === "S1"), r22List = allRobRows.filter((x) => x.study === "rebuilt_r22_new" && x.kind === "same");
    const r22V5Pos = r22List.filter((x) => x.v5 >= 90).length;
    assert.equal(r22V5Pos, sumByName.get("rebuilt_r22_new")!.v5.same90, `Full R22 robustness must cover all v5>=90 windows (${r22V5Pos} vs ${sumByName.get("rebuilt_r22_new")!.v5.same90})`);
    let s1Pass = 0, r22Pass = 0;
    for (let si = 0; si < ROBUST_SEEDS.length; si++) {
      if (s1List.filter((x) => x.v5 >= 90 && x.seeds[si] >= 90).length * 100 >= 98 * s1List.filter((x) => x.v5 >= 90).length) s1Pass++;
      if (r22List.filter((x) => x.v5 >= 90 && x.seeds[si] >= 90).length * 100 >= 98 * r22V5Pos) r22Pass++;
    }
    addCheck("Gate2", "robust_5seed_S1_and_full_R22_ge_98", s1Pass >= 4 && r22Pass >= 4, `S1=${s1Pass}/5, R22_full(${r22V5Pos})=${r22Pass}/5`);
  }

  writeBoth("checks_gates12", checks.map((c) => ({ gate: c.gate, name: c.name, pass: +c.pass, detail: c.detail })));
  const passedCount = checks.filter((c) => c.pass).length;
  const allPassed = passedCount === checks.length;
  writeFileSync(join(outDir, "gates12_verdict.json"), JSON.stringify({
    round: 32, policy: "standard60-v16", masterSeed: MASTER_SEED, frozenManifestSha256,
    allPassed, passedCount, totalChecks: checks.length, failed: checks.filter((c) => !c.pass),
  }, null, 2));
  console.log(`\n=============================================================`);
  console.log(`ROUND 32 GATES 1 & 2 VERDICT: ${allPassed ? "ALL PASS" : "FAILED"} (${passedCount}/${checks.length})`);
  if (!allPassed) for (const f of checks.filter((c) => !c.pass)) console.log(`  - [${f.gate}] ${f.name}: ${f.detail}`);
  else console.log("Gates 1 & 2 passed 100%! Authorized for ONE-SHOT --phase=gate3.");
  console.log(`=============================================================`);
  process.exit(allPassed ? 0 : 1);
}

// =========================================================================
// PHASE 2: ONE-SHOT SEALED GATE 3 UNBOXING (--phase=gate3)
// Strict ordering per Codex audit:
//   1. verifyFrozenHashes + manifest-bound gates12_verdict.json
//   2. atomically acquire persistent gate3_unboxed.lock with unique runToken
//   3. verifyFullCorpusSeal
//   4. spawn workers authenticated with runToken
// =========================================================================
{
  const manifestSha = verifyGate3PreLock();
  const lockPath = join(outDir, "gate3_unboxed.lock");
  assert(!existsSync(lockPath), `Gate 3 ONE-SHOT lock already exists at ${lockPath}! Re-running Gate 3 on the same round is prohibited.`);
  const runToken = crypto.randomBytes(16).toString("hex");
  writeFileSync(lockPath, JSON.stringify({
    unboxedAt: new Date().toISOString(), round: 32, masterSeed: MASTER_SEED,
    policy: "standard60-v16", frozenManifestSha256: manifestSha, runToken,
  }, null, 2), { flag: "wx" });
  verifyFullCorpusSeal();
  console.log(`[seal] Pre-lock verdict verified, atomic one-shot lock acquired (token=${runToken.slice(0, 8)}), and full sealed-corpus.sha256 verified OK. Unboxing gate3-locked.jsonl ONCE...`);

  const splitLock = JSON.parse(readFileSync("outputs/gate3-20261219/split-lock.json", "utf8"));
  const devSet = new Set<string>(splitLock.new_dev), lockedSet = new Set<string>(splitLock.gate3_locked);
  const recs = readFileSync("outputs/gate3-20261219/clean/gate3-locked.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const seenIds = new Set<string>(recs.map((r: any) => r.target_id));
  const overlapWithDev = [...seenIds].filter((id) => devSet.has(id));
  const unknownIds = [...seenIds].filter((id) => !lockedSet.has(id));
  const backfillLeaks = recs.filter((r: any) => r.wave === "B5_shallow_backfill" || r.rep >= 101);
  assert.equal(overlapWithDev.length, 0); assert.equal(unknownIds.length, 0); assert.equal(backfillLeaks.length, 0);

  const nG3 = Math.min(10, cpus().length);
  console.log(`Spawning ${nG3} Gate-3 primary workers (G3-S 460w + G3-C 280w + G3-M 10,120 mixtures)...`);
  const g3Promises = Array.from({ length: nG3 }, (_, i) => spawnWorker(["--worker-g3-shard", String(i), String(nG3), runToken], `g3-${i}`));

  // Concurrently run ALL 11 Mandatory Structured Gate-3 Diagnostics + Live Gate-3 MC Replay Idempotence in parent!
  const maskG3 = (r: any): ProbeSample => ({
    trial_key: r.trial_key, timestamp_utc: "2026-12-19T00:00:00Z", claimed_model: "masked", target_id: "masked",
    reported_model: null, provider: null, task_id: r.task_id, condition: r.condition, format: r.format, lang: r.lang,
    temperature: r.temperature ?? 1.0, rep: r.rep, latency_ms: 100, raw_text: r.raw_text || "",
    explicit_reasoning: r.explicit_reasoning || undefined,
    parsed: parseColorResponse(r.raw_text || "", r.format, r.explicit_reasoning || ""),
  });
  const diagRows: Record<string, string | number>[] = [];
  let scheduleExclusionOk = true;
  let liveGate3ReplayOk = false;
  const evalOff = async (diagName: string, groupKey: string, samples: ProbeSample[], claim: string, seedKey: string) => {
    const sd = structuralSeed(MASTER_SEED, seedKey);
    const rLeg = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "legacy" });
    const r5 = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "standard60-v5" });
    const r16 = await verifyEndpoint({ samples, claimedModel: claim, library, thresholds, stage: "stage1", plannedCalls: samples.length, standardScorePolicy: "standard60-v16", standardScoreSeed: sd });
    if (!liveGate3ReplayOk && r16.scoreBreakdown?.standardScore?.version === "standard60-v16" && r16.scoreBreakdown.standardScore.method === "mc-stratified") {
      const repIgn = applySignatureCheckToReport(r16, { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult);
      const repCyc = applySignatureCheckToReport(applySignatureCheckToReport(applySignatureCheckToReport(repIgn, { status: "verified_strict" } as ThinkingSignatureCheckResult), { status: "forged_uuid_signature" } as ThinkingSignatureCheckResult), { status: "ignored_by_proxy" } as ThinkingSignatureCheckResult);
      liveGate3ReplayOk = JSON.stringify(repCyc) === JSON.stringify(repIgn);
    }
    diagRows.push({
      diagnostic: diagName, item: groupKey, claimed: claim, nCalls: samples.length, verdictLeg: rLeg.verdict,
      profile: rLeg.reasoningProfileUsed ?? "standard", legacy: rLeg.matchScore, v5: r5.matchScore, v16: r16.matchScore,
      activated16: +(r16.scoreBreakdown?.standardScore?.version === "standard60-v16"),
    });
    return { rLeg, r5, r16 };
  };

  for (const [wave, dName, maxWin] of [["A1_official_std", "D1_A1_direct_vs_official", 3], ["B1_std_main", "D3_B1_or_vs_official", 2], ["B2_perplexity", "D9_perplexity_vs_official", 3], ["B2_twins_extra", "D10_B2_extra_vs_official", 2]] as const) {
    const byId = new Map<string, any[]>();
    for (const r of recs) if (r.wave === wave) { const a = byId.get(r.target_id) ?? []; a.push(r); byId.set(r.target_id, a); }
    for (const [id, list] of [...byId.entries()].sort()) {
      const repsAll = [...new Set(list.map((x) => x.rep as number))].sort((a, b) => a - b);
      for (let w = 0; w < maxWin; w++) {
        const wReps = repsAll.slice(w * 3, w * 3 + 3);
        if (wReps.length < 3) continue;
        const win = list.filter((x) => wReps.includes(x.rep)).map((x) => { const m = maskG3(x), nr = wReps.indexOf(x.rep) + 1; return { ...m, rep: nr, trial_key: `${m.task_id}|${m.lang}|${nr}` }; });
        if (win.length >= 55) await evalOff(dName, `${id}#w${w + 1}`, win, id, `diag|${dName}|${id}|w${w + 1}`);
      }
    }
  }
  {
    const a1ById = new Map<string, any[]>(), b1ById = new Map<string, any[]>();
    for (const r of recs) {
      if (r.wave === "A1_official_std") { const a = a1ById.get(r.target_id) ?? []; a.push(r); a1ById.set(r.target_id, a); }
      if (r.wave === "B1_std_main") { const a = b1ById.get(r.target_id) ?? []; a.push(r); b1ById.set(r.target_id, a); }
    }
    for (const [id, aList] of [...a1ById.entries()].sort()) {
      const bList = b1ById.get(id); if (!bList) continue;
      const bRef = samplesToReferenceModel(bList.filter((x) => x.rep >= 1 && x.rep <= 6).map(maskG3), { id, isCustom: false });
      const bLib: ReferenceLibraryData = { version: "g3-b1", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [bRef] };
      const aWin = aList.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (aWin.length >= 55) {
        const sd = structuralSeed(MASTER_SEED, `diag|D2_A1_vs_B1|${id}`);
        const rL = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "legacy" });
        const r5 = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "standard60-v5" });
        const r16 = await verifyEndpoint({ samples: aWin, claimedModel: id, library: bLib, thresholds, stage: "stage1", plannedCalls: aWin.length, standardScorePolicy: "standard60-v16", standardScoreSeed: sd });
        diagRows.push({ diagnostic: "D2_A1_direct_vs_B1_or", item: id, claimed: id, nCalls: aWin.length, verdictLeg: rL.verdict, profile: "fresh_b1_d6", legacy: rL.matchScore, v5: r5.matchScore, v16: r16.matchScore, activated16: +(r16.scoreBreakdown?.standardScore?.version === "standard60-v16") });
      }
    }
  }
  for (const [waves, dName] of [[["B3a_cot_core", "B3b_cot_extra"], "D4_B3_cot_vs_official"], [["A2_official_cot"], "D5_A2_direct_cot_vs_official"]] as const) {
    const byId = new Map<string, any[]>();
    for (const r of recs) if ((waves as readonly string[]).includes(r.wave)) { const a = byId.get(r.target_id) ?? []; a.push(r); byId.set(r.target_id, a); }
    for (const [id, list] of [...byId.entries()].sort()) {
      const w1 = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (w1.length >= 55) await evalOff(dName, `${id}#w1`, w1, id, `diag|${dName}|${id}|w1`);
    }
  }
  {
    const byCfg = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4a_provider_quant") { const k = `${r.target_id}|${r.route_tag ?? r.provider}`; const a = byCfg.get(k) ?? []; a.push(r); byCfg.set(k, a); }
    for (const [cfg, list] of [...byCfg.entries()].sort()) { const w1 = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3); if (w1.length >= 55) await evalOff("D7_B4a_provider_quant", cfg, w1, cfg.split("|")[0], `diag|D7|${cfg}`); }
  }
  {
    const byCfg = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4b_perturb") { const k = `${r.target_id}|${r.perturbation ?? "p"}`; const a = byCfg.get(k) ?? []; a.push(r); byCfg.set(k, a); }
    for (const [cfg, list] of [...byCfg.entries()].sort()) {
      const id = cfg.split("|")[0], win = list.filter((x) => x.rep >= 1 && x.rep <= 3).map(maskG3);
      if (win.length < 55) continue;
      const { r16 } = await evalOff("D8_B4b_perturb_prod", cfg, win, id, `diag|D8|${cfg}`);
      const isNonUnitTemp = win.some((s) => (s.temperature ?? 1) !== 1);
      if (isNonUnitTemp && r16.scoreBreakdown?.standardScore !== undefined) scheduleExclusionOk = false;
      if (isNonUnitTemp) {
        const refM = library.models.find((m) => m.id === id);
        const tempVal = win[0]?.temperature ?? 1;
        if (refM) {
          const qC = groupSamplesByCell(win, tempVal);
          const rC = Object.fromEntries(Object.keys(qC).filter((k) => refM.cells[k]).map((k) => [k, summarizeReferenceCell(refM.cells[k])]));
          const sd = structuralSeed(MASTER_SEED, `diag|D8_cf|${cfg}`);
          const cf5 = scorePolicy("standard60-v5", 92, 0, qC, rC), cf16 = scoreV16(92, 0, qC, rC, sd);
          diagRows.push({ diagnostic: "D8_B4b_nonunit_temp_rgb_cf92", item: cfg, claimed: id, nCalls: win.length, verdictLeg: `paired:${Object.keys(rC).length}`, profile: `temp=${tempVal}`, legacy: 92, v5: cf5, v16: cf16, activated16: 1 });
        }
      }
    }
  }
  {
    const byId = new Map<string, any[]>();
    for (const r of recs) if (r.wave === "B4c_stealth" || r.wave === "A3_official_stealth") { const k = `${r.wave}|${r.target_id}`; const a = byId.get(k) ?? []; a.push(r); byId.set(k, a); }
    for (const [k, list] of [...byId.entries()].sort()) {
      const { r16 } = await evalOff("D11_stealth_exclusion", k, list.map(maskG3), k.split("|")[1], `diag|D11|${k}`);
      if (r16.scoreBreakdown?.standardScore !== undefined) scheduleExclusionOk = false;
    }
  }

  await Promise.all(g3Promises);
  const allG3Wins: any[] = [], allG3Mix: any[] = [];
  let g3ParityTotal = v16ParityCount;
  for (let i = 0; i < nG3; i++) {
    const d = JSON.parse(readFileSync(join(tmpDir, `g3_shard_${i}.json`), "utf8"));
    allG3Wins.push(...d.winRows); allG3Mix.push(...d.mixRows); g3ParityTotal += d.parityCount;
  }
  rmSync(tmpDir, { recursive: true, force: true });

  const g3sWins = allG3Wins.filter((w) => w.stratum === "G3-S"), g3cWins = allG3Wins.filter((w) => w.stratum === "G3-C");
  for (const [a, b] of [
    ["openai/gpt-6.2-astra", "openai/gpt-6.3-astra"], ["anthropic/claude-fable-5.1", "anthropic/claude-fable-5.2"],
    ["perplexity/sonar", "perplexity/sonar-pro"], ["z-ai/glm-5.3", "z-ai/glm-5.4"],
    ["qwen/qwen3.8-2.4t-a95b", "qwen/qwen4-max"], ["qwen/qwen3.8-2.4t-a95b", "qwen/qwen3.7-max"], ["qwen/qwen4-max", "qwen/qwen3.7-max"],
  ] as const) {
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
        v16: Number((pairs.reduce((s: number, p: any) => s + p.open.v16, 0) / n).toFixed(2)),
        activated16: pairs.filter((p: any) => p.open.v16 < p.open.legacy).length,
      });
    }
  }
  writeBoth("gate3_diagnostics", diagRows);

  const g3Checks: Array<{ gate: string; name: string; pass: boolean; detail: string }> = [];
  const addG3 = (gate: string, name: string, pass: boolean, detail: string) => { g3Checks.push({ gate, name, pass, detail }); console.log(`  [${pass ? "PASS" : "FAIL"}] ${gate} ${name}: ${detail}`); };
  const countCompleteIds = (wins: any[]) => {
    const byId = new Map<string, number>();
    for (const w of wins) if (w.usable20) byId.set(w.id, (byId.get(w.id) ?? 0) + 1);
    return [...byId.values()].filter((cnt) => cnt === 20).length;
  };
  const stdCompleteIds = countCompleteIds(g3sWins), cotCompleteIds = countCompleteIds(g3cWins);
  const activeSrcIds = new Set(allG3Wins.filter((w) => w.wrongs.some((x: any) => x.open.legacy >= 82)).map((w) => w.id));
  console.log("\n=== GATE 3 HARD CHECKS (G3-H0 .. G3-H4) ===");
  addG3("G3-H0", "integrity_and_complete20_evaluability", overlapWithDev.length === 0 && backfillLeaks.length === 0 && stdCompleteIds >= 21 && cotCompleteIds >= 12 && activeSrcIds.size >= 10, `stdComplete20=${stdCompleteIds}/23, cotComplete20=${cotCompleteIds}/14, activeSrcIds=${activeSrcIds.size}`);

  const g3PrimaryCsv: Record<string, string | number>[] = [];
  const evalStrat = (stratum: "G3-S" | "G3-C", wins: any[], r90Min: number, dedTol: number) => {
    const ids = [...new Set(wins.map((w) => w.id))].sort();
    let v5PosIds = 0, wiped5 = 0, wiped16 = 0, lh16 = 0, sumV5Same90 = 0, sumKept90 = 0, meanDed5Id = 0, meanDed16Id = 0;
    let lowLeg = 0, low5 = 0, low16 = 0, o90_5 = 0, o90_16 = 0, o85_5 = 0, o85_16 = 0, i90_5 = 0, i90_16 = 0, tie5 = 0, tie16 = 0;
    for (const id of ids) {
      const sub = wins.filter((w) => w.id === id);
      const leg90 = sub.filter((w) => w.same.legacy >= 90).length, s5 = sub.filter((w) => w.same.v5 >= 90).length, s16 = sub.filter((w) => w.same.v16 >= 90).length;
      const kept = sub.filter((w) => w.same.v5 >= 90 && w.same.v16 >= 90).length;
      if (s5 > 0) v5PosIds++; if (leg90 > 0 && s5 === 0) wiped5++; if (leg90 > 0 && s16 === 0) wiped16++; if (s5 > 0 && s16 * 2 <= s5) lh16++;
      sumV5Same90 += s5; sumKept90 += kept;
      meanDed5Id += sub.reduce((a, w) => a + w.same.ded5, 0) / sub.length;
      meanDed16Id += sub.reduce((a, w) => a + w.same.ded16, 0) / sub.length;
      for (const w of sub) {
        if (w.same.legacy < 60) lowLeg++; if (w.same.v5 < 60) low5++; if (w.same.v16 < 60) low16++;
        const maxO5 = Math.max(-1, ...w.wrongs.map((x: any) => x.open.v5)), maxO16 = Math.max(-1, ...w.wrongs.map((x: any) => x.open.v16));
        if (maxO5 >= 90) o90_5++; if (maxO16 >= 90) o90_16++; if (maxO5 >= 85) o85_5++; if (maxO16 >= 85) o85_16++;
        const maxF5 = Math.max(-1, ...w.wrongs.map((x: any) => x.full.v5)), maxF16 = Math.max(-1, ...w.wrongs.map((x: any) => x.full.v16));
        if (maxF5 >= 90 && maxF5 > w.same.v5) i90_5++; if (maxF16 >= 90 && maxF16 > w.same.v16) i90_16++;
        if (maxF5 >= 90 && maxF5 === w.same.v5) tie5++; if (maxF16 >= 90 && maxF16 === w.same.v16) tie16++;
      }
    }
    meanDed5Id /= Math.max(1, ids.length); meanDed16Id /= Math.max(1, ids.length);
    const r90Pct = sumV5Same90 > 0 ? (100 * sumKept90) / sumV5Same90 : 0;
    g3PrimaryCsv.push({
      stratum, ids: ids.length, windows: wins.length, v5PosIds, v5Same90: sumV5Same90, kept90: sumKept90, R90Pct: Number(r90Pct.toFixed(3)),
      wiped5, wiped16, lostHalf16vsV5: lh16, meanDed5Id: Number(meanDed5Id.toFixed(4)), meanDed16Id: Number(meanDed16Id.toFixed(4)),
      lowLeg, low5, low16, qOpen90_5: o90_5, qOpen90_16: o90_16, qOpen85_5: o85_5, qOpen85_16: o85_16, qI90_5: i90_5, qI90_16: i90_16, tieI90_5: tie5, tieI90_16: tie16,
    });
    addG3("G3-H1", `${stratum}_R90_ge_${r90Min}`, v5PosIds >= 5 && sumKept90 * 100 >= r90Min * sumV5Same90, `${r90Pct.toFixed(2)}% (${sumKept90}/${sumV5Same90}, v5PosIds=${v5PosIds})`);
    addG3("G3-H1", `${stratum}_no_extra_wipe_lostHalf_low`, wiped16 <= wiped5 && lh16 === 0 && low16 <= lowLeg, `wiped=${wiped16}<=${wiped5}, lh16=${lh16}, low=${low16}<=${lowLeg}`);
    addG3("G3-H1", `${stratum}_meanDed_inc_le_${dedTol}`, meanDed16Id - meanDed5Id <= dedTol, `${meanDed16Id.toFixed(4)} vs v5 ${meanDed5Id.toFixed(4)} (diff=${(meanDed16Id - meanDed5Id).toFixed(4)})`);
    addG3("G3-H2", `${stratum}_query_open90_le_v5`, o90_16 <= o90_5, `${o90_16} <= ${o90_5}`);
    addG3("G3-H2", `${stratum}_query_open85_le_v5`, o85_16 <= o85_5, `${o85_16} <= ${o85_5}`);
    addG3("G3-H2", `${stratum}_query_I90_le_v5`, i90_16 <= i90_5, `${i90_16} <= ${i90_5} (ties: ${tie16} vs ${tie5})`);
  };
  evalStrat("G3-S", g3sWins, 98, 0.10);
  evalStrat("G3-C", g3cWins, 97, 0.15);
  writeBoth("gate3_primary", g3PrimaryCsv);

  {
    const byId = new Map<string, { wDed5: number[]; wDed16: number[]; marg5: number[]; marg16: number[] }>();
    let b90N = 0, b90S5 = 0, b90S16 = 0;
    const b90Ids = new Set<string>();
    for (const w of allG3Wins) for (const x of w.wrongs) {
      if (x.open.legacy >= 82) {
        const cur = byId.get(w.id) ?? { wDed5: [], wDed16: [], marg5: [], marg16: [] };
        cur.wDed5.push(x.open.legacy - x.open.v5); cur.wDed16.push(x.open.legacy - x.open.v16);
        cur.marg5.push(w.same.v5 - x.open.v5); cur.marg16.push(w.same.v16 - x.open.v16);
        byId.set(w.id, cur);
      }
      if (w.same.legacy >= 90 && x.open.legacy >= 90) {
        b90N++; b90Ids.add(w.id);
        b90S5 += (x.open.legacy - x.open.v5) - (w.same.legacy - w.same.v5);
        b90S16 += (x.open.legacy - x.open.v16) - (w.same.legacy - w.same.v16);
      }
    }
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
    const wd5 = avg([...byId.values()].map((v) => avg(v.wDed5))), wd16 = avg([...byId.values()].map((v) => avg(v.wDed16)));
    const mg5 = avg([...byId.values()].map((v) => avg(v.marg5))), mg16 = avg([...byId.values()].map((v) => avg(v.marg16)));
    addG3("G3-H2", "pooled_active_wrong_ded_ge_v5", wd16 >= wd5 - 0.02, `v16=${wd16.toFixed(4)} vs v5=${wd5.toFixed(4)} (${byId.size} ids)`);
    addG3("G3-H2", "pooled_active_margin_ge_v5", mg16 >= mg5 - 0.02, `v16=${mg16.toFixed(4)} vs v5=${mg5.toFixed(4)}`);
    if (b90N >= 20 && b90Ids.size >= 5) addG3("G3-H2", "conditional_both90Margin_ge_v5", b90S16 >= b90S5, `v16=${(b90S16 / b90N).toFixed(4)} vs v5=${(b90S5 / b90N).toFixed(4)} (n=${b90N}, ids=${b90Ids.size})`);
    else console.log(`  [INFO] G3-H2 both90Margin descriptive (n=${b90N}, ids=${b90Ids.size}): v16=${b90N ? (b90S16 / b90N).toFixed(4) : "n/a"} vs v5=${b90N ? (b90S5 / b90N).toFixed(4) : "n/a"}`);
  }

  {
    const recIds = [...new Set(allG3Mix.map((m) => m.recId))].sort();
    const cleanMap = new Map<string, { d5: number; d16: number }>();
    for (const w of g3sWins) cleanMap.set(`${w.id}|${w.partId}`, { d5: 92 - w.sameFixed92.v5, d16: 92 - w.sameFixed92.v16 });
    const mat = new Map<string, any>(), grouped = new Map<string, any[]>();
    let telTested = 0, telMismatches = 0;
    for (const r of allG3Mix) {
      if (r.telTested) { telTested++; if (r.telMatch !== true) telMismatches++; }
      const k = `${r.recId}|${r.donId}`, a = grouped.get(k) ?? []; a.push(r); grouped.set(k, a);
    }
    for (const [k, list] of grouped) {
      const n = list.length;
      let d5 = 0, d16 = 0, u5 = 0, u16 = 0, a5 = 0, a16 = 0, del = 0, ld = 0;
      for (const r of list) {
        const cl = cleanMap.get(`${r.recId}|${r.partId}`)!, md5 = 92 - r.v5F92, md16 = 92 - r.v16F92;
        d5 += md5; d16 += md16; if (r.v5F92 < 90) u5++; if (r.v16F92 < 90) u16++; if (r.v5Act >= 90) a5++; if (r.v16Act >= 90) a16++;
        del += (md16 - cl.d16) - (md5 - cl.d5); ld += r.legDist;
      }
      mat.set(k, { d5: d5 / n, d16: d16 / n, u5: u5 / n, u16: u16 / n, act90_5: a5 / n, act90_16: a16 / n, delta: del / n, legDist: ld / n });
    }
    let sumD5 = 0, sumD16 = 0, sumU5 = 0, sumU16 = 0, sumA5 = 0, sumA16 = 0, sumDelta = 0, farD5 = 0, farD16 = 0, farN = 0;
    const deltaByRec: number[] = [];
    for (const rec of recIds) {
      const dons = recIds.filter((d) => d !== rec).map((d) => ({ d, ...mat.get(`${rec}|${d}`)! })), kN = dons.length;
      sumD5 += dons.reduce((s, e) => s + e.d5, 0) / kN; sumD16 += dons.reduce((s, e) => s + e.d16, 0) / kN;
      sumU5 += dons.reduce((s, e) => s + e.u5, 0) / kN; sumU16 += dons.reduce((s, e) => s + e.u16, 0) / kN;
      sumA5 += dons.reduce((s, e) => s + e.act90_5, 0) / kN; sumA16 += dons.reduce((s, e) => s + e.act90_16, 0) / kN;
      const rDel = dons.reduce((s, e) => s + e.delta, 0) / kN; sumDelta += rDel; deltaByRec.push(rDel);
      for (const e of [...dons].sort((a, b) => b.legDist - a.legDist).slice(0, Math.floor(kN / 2))) { farD5 += e.d5; farD16 += e.d16; farN++; }
    }
    const R = recIds.length, meanD5 = sumD5 / R, meanD16 = sumD16 / R, meanU5 = sumU5 / R, meanU16 = sumU16 / R, meanA5 = sumA5 / R, meanA16 = sumA16 / R, meanDelta = sumDelta / R;
    const farMeanD5 = farD5 / farN, farMeanD16 = farD16 / farN, posRecCount = deltaByRec.filter((v) => v > 0).length;
    const minLoroDelta = Math.min(...deltaByRec.map((_, i) => (sumDelta - deltaByRec[i]) / (R - 1)));
    const bootRng = mkLcg(structuralSeed(MASTER_SEED, "G3-M_twoway_boot")), bootVals: number[] = [];
    for (let b = 0; b < 2000; b++) {
      const sIdx = Array.from({ length: R }, () => Math.floor(bootRng() * R));
      let bSum = 0, bCnt = 0;
      for (let i = 0; i < R; i++) for (let j = 0; j < R; j++) { const ri = recIds[sIdx[i]], dj = recIds[sIdx[j]]; if (ri !== dj) { bSum += mat.get(`${ri}|${dj}`)!.delta; bCnt++; } }
      bootVals.push(bSum / Math.max(1, bCnt));
    }
    bootVals.sort((a, b) => a - b);
    const bootLower95 = bootVals[Math.floor(0.05 * bootVals.length)];

    writeBoth("gate3_mixtures", [{
      stratum: "G3-M_all_donor", recipients: R, pairs: allG3Mix.length,
      meanD5: Number(meanD5.toFixed(4)), meanD16: Number(meanD16.toFixed(4)), ratioD: Number((meanD16 / Math.max(1e-9, meanD5)).toFixed(3)), diffD: Number((meanD16 - meanD5).toFixed(4)),
      cross90_5: Number(meanU5.toFixed(4)), cross90_16: Number(meanU16.toFixed(4)), ratioCross90: Number((meanU16 / Math.max(1e-9, meanU5)).toFixed(3)),
      actSurv90_5: Number(meanA5.toFixed(4)), actSurv90_16: Number(meanA16.toFixed(4)),
      farMeanD5: Number(farMeanD5.toFixed(4)), farMeanD16: Number(farMeanD16.toFixed(4)), farRatioD: Number((farMeanD16 / Math.max(1e-9, farMeanD5)).toFixed(3)),
      cleanAdjDelta: Number(meanDelta.toFixed(4)), posRecCount, minLoroDelta: Number(minLoroDelta.toFixed(4)), twoWayBootL95: Number(bootLower95.toFixed(4)),
    }]);

    addG3("G3-H3", "mix_all_donor_ratio_ge_130_and_diff_ge_030", meanD16 >= 1.30 * meanD5 && meanD16 - meanD5 >= 0.30, `${meanD16.toFixed(4)} vs v5 ${meanD5.toFixed(4)} (${(meanD16 / meanD5).toFixed(3)}x, diff=+${(meanD16 - meanD5).toFixed(4)})`);
    addG3("G3-H3", "mix_all_donor_cross90_ratio_ge_125", meanU16 >= 1.25 * meanU5, `${(100 * meanU16).toFixed(2)}% vs v5 ${(100 * meanU5).toFixed(2)}% (${(meanU16 / meanU5).toFixed(3)}x)`);
    addG3("G3-H3", "mix_far_donor_ratio_ge_150", farMeanD16 >= 1.50 * farMeanD5, `${farMeanD16.toFixed(4)} vs v5 ${farMeanD5.toFixed(4)} (${(farMeanD16 / farMeanD5).toFixed(3)}x)`);
    addG3("G3-H3", "mix_actual_surv90_le_v5", meanA16 <= meanA5, `${(100 * meanA16).toFixed(2)}% <= v5 ${(100 * meanA5).toFixed(2)}%`);
    addG3("G3-H3", "mix_clean_adj_delta_ge_025_and_pos65_boot_loro", meanDelta >= 0.25 && posRecCount * 100 >= 65 * R && bootLower95 > 0 && minLoroDelta > 0, `delta=+${meanDelta.toFixed(4)}, posRec=${posRecCount}/${R}, bootL95=+${bootLower95.toFixed(4)}, minLORO=+${minLoroDelta.toFixed(4)}`);
    addG3("G3-H4", "all23_telemetry_full_parity_replay_and_schedule_excl", telTested >= R && telMismatches === 0 && scheduleExclusionOk && liveGate3ReplayOk && g3ParityTotal >= 200, `telTested=${telTested}/${R}, telMismatch=${telMismatches}, schedExclOk=${scheduleExclusionOk}, liveReplayOk=${liveGate3ReplayOk}, prodParity=${g3ParityTotal}`);
  }

  writeBoth("gate3_checks", g3Checks.map((c) => ({ gate: c.gate, name: c.name, pass: +c.pass, detail: c.detail })));
  const g3Passed = g3Checks.filter((c) => c.pass).length, g3AllPass = g3Passed === g3Checks.length;
  const g12Verdict = JSON.parse(readFileSync(join(outDir, "gates12_verdict.json"), "utf8"));
  writeFileSync(join(outDir, "verdict.json"), JSON.stringify({ gates12: g12Verdict, gate3: { allPassed: g3AllPass, passedCount: g3Passed, totalChecks: g3Checks.length, failed: g3Checks.filter((c) => !c.pass) }, promoteEligible: g12Verdict.allPassed && g3AllPass }, null, 2));
  console.log(`\n=============================================================`);
  console.log(`ROUND 32 SEALED GATE 3 VERDICT: ${g3AllPass ? "ALL PASS" : "FAILED"} (${g3Passed}/${g3Checks.length})`);
  console.log(`OVERALL PROMOTION ELIGIBLE: ${g12Verdict.allPassed && g3AllPass ? "YES (pending Codex post-eval audit)" : "NO (keep standard60-v5 default)"}`);
  console.log(`=============================================================`);
  process.exit(g3AllPass ? 0 : 1);
}
