/**
 * Gate 1 — Policy-Agnostic Mathematical & Statistical Correctness Suite (Route A+)
 *
 * Tests any StandardScorePolicy on purely synthetic / structural invariants (zero
 * labeled model fitting):
 *   1a. Self-identity & order-reversal invariance across 194 direct library models
 *   1b. Deterministic unbalanced-depth invariance (HEX/RGB & EN/ZH: 3/3, 18/3, 3/18, 18/18)
 *   1c. True i.i.d. null (X ~ P^3, Y ~ P^nY) across 5 archetypes x 5 depths + missing cells
 *   1d. Full verifyEndpoint end-to-end synthetic null (narrow & wide palettes, 3v3 & 3v12)
 *
 * Usage:
 *   node_modules/.bin/vite-node --config vitest.config.ts scripts/score-lab/standard60/gate1.ts [policy1,policy2,...]
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseColorResponse,
  samplesToReferenceModel,
  summarizeReferenceCell,
  verifyEndpoint,
  type CellSummary,
  type ProbeSample,
  type ReferenceLibraryData,
  type StandardScorePolicy,
  type ThresholdsData,
} from "../../../src/core/index.js";
import {
  standardScoreDeduction,
  standardScoreEvidence,
} from "../../../src/core/standardScore.js";
import { tasks } from "../selection.js";

export type Gate1PolicySummary = {
  policy: StandardScorePolicy;
  selfTested: number;
  selfPenalized: number;
  selfReorderedPenalized: number;
  unbalancedMaxDrop: number;
  unbalancedDetail: Record<string, number>;
  iidMaxMean92: number;
  iidMaxPos92Pct: number;
  iidMaxMean98: number;
  iidDepthDrift92: number;
  iidEntropyDrift92: number;
  iidHoleDrift92: number;
  e2eNarrow3v3Same95Ratio: number;
  e2eNarrow3v12Same95Ratio: number;
  passed: boolean;
  failures: string[];
};

const KEYS = tasks.flatMap((t) => [t + "|en", t + "|zh"]);

// Pre-registered Gate 1 thresholds (calibrated to unbiased permutation-style behavior)
export const GATE1_LIMITS = {
  selfPenalized: 0,
  selfReorderedPenalized: 0,
  unbalancedMaxDrop: 0,
  iidMaxMean92: 0.70,
  iidMaxPos92Pct: 24.0,
  iidMaxMean98: 0.90,
  iidDepthDrift92: 0.35,
  iidEntropyDrift92: 0.35,
  iidHoleDrift92: 0.35,
  e2eNarrowSame95MinRatio: 0.75,
} as const;

function mkSample(task_id: string, lang: string, rep: number, rgb: readonly [number, number, number]): ProbeSample {
  const format = task_id.startsWith("hex_") ? ("hex" as const) : ("rgb_triplet" as const);
  const raw_text =
    format === "hex"
      ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("")
      : rgb.join(",");
  const parsed = parseColorResponse(raw_text, format);
  assert.equal(parsed.status, "valid");
  return {
    task_id,
    lang,
    rep,
    temperature: 1,
    trial_key: `${task_id}|${lang}|${rep}`,
    format,
    raw_text,
    parsed,
  };
}

function mkRng(seedInit: number) {
  let s = seedInit >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export async function runGate1(
  policies: StandardScorePolicy[],
  options?: { iidTrials?: number; e2eTrials?: number; verbose?: boolean; seed?: number },
): Promise<Gate1PolicySummary[]> {
  const iidTrials = options?.iidTrials ?? 500;
  const e2eTrials = options?.e2eTrials ?? 150;
  const verbose = options?.verbose ?? true;
  const baseSeed = options?.seed;
  const deriveSeed = (tag: string): number | undefined => {
    if (baseSeed === undefined) return undefined;
    let h = (2166136261 ^ (baseSeed >>> 0)) >>> 0;
    for (let i = 0; i < tag.length; i++) {
      h ^= tag.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return (h || 1) >>> 0;
  };
  const library: ReferenceLibraryData = JSON.parse(
    readFileSync("public/data/reference-library.json", "utf8"),
  );
  const thresholds: ThresholdsData = JSON.parse(readFileSync("public/data/thresholds.json", "utf8"));
  const direct = library.models.filter((m) => !m.agentEnrollment);

  // Pre-build 194 self-identity panels
  const selfPanels: Array<{ q: Record<string, CellSummary>; rev: Record<string, CellSummary> }> = [];
  for (const m of direct) {
    const q: Record<string, CellSummary> = {};
    for (const k of KEYS) {
      const c = m.cells[k];
      if (!c || c.rgb.length < 3) continue;
      q[k] = summarizeReferenceCell({ ...c, rgb: c.rgb.slice(0, 3), nTotal: 3, nValid: 3 });
    }
    if (Object.keys(q).length < 16) continue;
    const rev = Object.fromEntries(
      Object.entries(q)
        .reverse()
        .map(([k, c]) => [k, { ...c, rgb_arr: [...c.rgb_arr].reverse() }]),
    );
    selfPanels.push({ q, rev });
  }
  assert.equal(selfPanels.length, 194);

  // Pre-build Gate 1c i.i.d. synthetic bank (shared across all policies for apples-to-apples comparison)
  const rng = mkRng(49817);
  const wide6: [number, number, number][] = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
    [255, 0, 255],
  ];
  // Astra's narrow palette: RGB100 40/44 -> RGB255 102/112
  const narrow6: [number, number, number][] = [
    [102, 102, 102],
    [112, 102, 102],
    [102, 112, 102],
    [102, 102, 112],
    [112, 112, 102],
    [112, 102, 112],
  ];
  const archs: Array<{ name: string; draw: (k: string, n: number) => [number, number, number][] }> = [
    {
      name: "low_wide",
      draw: (_k, n) =>
        Array.from({ length: n }, () => {
          const u = rng();
          return u < 0.9 ? wide6[0] : u < 0.97 ? wide6[1] : wide6[2];
        }),
    },
    {
      name: "med_wide",
      draw: (_k, n) =>
        Array.from({ length: n }, () => {
          const u = rng();
          return u < 0.45 ? wide6[0] : u < 0.75 ? wide6[1] : u < 0.9 ? wide6[2] : wide6[3];
        }),
    },
    {
      name: "high_wide6",
      draw: (_k, n) => Array.from({ length: n }, () => wide6[Math.floor(rng() * 6)]),
    },
    {
      name: "high_narrow6",
      draw: (_k, n) => Array.from({ length: n }, () => narrow6[Math.floor(rng() * 6)]),
    },
    {
      name: "mixed_real",
      draw: (k, n) => {
        const hi = k.includes("_random|") || k.includes("_favorite|");
        return Array.from({ length: n }, () =>
          hi
            ? wide6[Math.floor(rng() * 6)]
            : rng() < 0.6
              ? wide6[0]
              : rng() < 0.85
                ? wide6[1]
                : wide6[2],
        );
      },
    },
  ];
  const depths = [2, 3, 6, 12, 20] as const;
  type BankEntry = { arch: string; nY: number; holes: number; q: Record<string, CellSummary>; r: Record<string, CellSummary> };
  const iidBank: BankEntry[] = [];
  for (const a of archs) {
    for (let t = 0; t < iidTrials; t++) {
      // Draw 3 query and 20 ref per cell; shallower depths take prefixes (paired across depth!)
      const qFull: Record<string, CellSummary> = {};
      const r20Raw: Record<string, [number, number, number][]> = {};
      for (const k of KEYS) {
        qFull[k] = summarizeReferenceCell({ rgb: a.draw(k, 3), syntaxCounts: {}, nTotal: 3, nValid: 3 });
        r20Raw[k] = a.draw(k, 20);
      }
      for (const nY of depths) {
        const r: Record<string, CellSummary> = {};
        for (const k of KEYS) {
          r[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, nY), syntaxCounts: {}, nTotal: nY, nValid: nY });
        }
        iidBank.push({ arch: a.name, nY, holes: 0, q: qFull, r });
      }
      // Also check missing-cell holes (16/20 and 18/20) on mixed_real at nY=6
      if (a.name === "mixed_real") {
        for (const holes of [2, 4]) {
          const keep = KEYS.slice(holes);
          const rHole: Record<string, CellSummary> = {};
          for (const k of keep) {
            rHole[k] = summarizeReferenceCell({ rgb: r20Raw[k].slice(0, 6), syntaxCounts: {}, nTotal: 6, nValid: 6 });
          }
          iidBank.push({ arch: a.name, nY: 6, holes, q: qFull, r: rHole });
        }
      }
    }
  }

  // Pre-build Gate 1d E2E narrow-palette synthetic windows (3v3 and 3v12)
  const e2eRng = mkRng(23932);
  const e2eNarrowColors: [number, number, number][] = [
    [100, 100, 100],
    [110, 100, 100],
    [100, 110, 100],
    [100, 100, 110],
    [110, 110, 100],
    [110, 100, 110],
  ];
  const e2eCases: Array<{ nY: number; qSamples: ProbeSample[]; lib: ReferenceLibraryData }> = [];
  for (const nY of [3, 12]) {
    for (let t = 0; t < e2eTrials; t++) {
      const qSamples: ProbeSample[] = [];
      const rSamples: ProbeSample[] = [];
      for (const task_id of tasks) {
        for (const lang of ["en", "zh"]) {
          for (let i = 1; i <= 3; i++) {
            qSamples.push(mkSample(task_id, lang, i, e2eNarrowColors[Math.floor(e2eRng() * 6)]));
          }
          for (let i = 1; i <= nY; i++) {
            rSamples.push(mkSample(task_id, lang, i, e2eNarrowColors[Math.floor(e2eRng() * 6)]));
          }
        }
      }
      const model = samplesToReferenceModel(rSamples, { id: "synthetic/narrow", isCustom: false });
      e2eCases.push({
        nY,
        qSamples,
        lib: { version: "gate1", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [model] },
      });
    }
  }

  const summaries: Gate1PolicySummary[] = [];
  for (const policy of policies) {
    assert(policy !== "legacy", "Gate 1 expects a standard60-* policy");
    // 1a. Self-identity & reversal
    let selfPenalized = 0, selfReorderedPenalized = 0;
    for (let si = 0; si < selfPanels.length; si++) {
      const { q, rev } = selfPanels[si];
      const sd = deriveSeed(`self|${si}`);
      const evOpt = sd !== undefined ? { seed: sd } : undefined;
      if (standardScoreDeduction(100, 0, standardScoreEvidence(q, q, policy, evOpt)) > 0) selfPenalized++;
      if (standardScoreDeduction(100, 0, standardScoreEvidence(q, rev, policy, evOpt)) > 0) selfReorderedPenalized++;
    }

    // 1b. Deterministic unbalanced-depth invariance (full verifyEndpoint!)
    const unbalancedDetail: Record<string, number> = {};
    let unbalancedMaxDrop = 0;
    const unbalSpecs: Array<{ label: string; colorFn: (t: string, l: string) => [number, number, number]; depthFn: (t: string, l: string) => number }> = [
      { label: "fmt_3_3", colorFn: (t) => (t.startsWith("hex_") ? [0, 0, 255] : [255, 0, 0]), depthFn: () => 3 },
      { label: "fmt_18_3", colorFn: (t) => (t.startsWith("hex_") ? [0, 0, 255] : [255, 0, 0]), depthFn: (t) => (t.startsWith("hex_") ? 18 : 3) },
      { label: "fmt_3_18", colorFn: (t) => (t.startsWith("hex_") ? [0, 0, 255] : [255, 0, 0]), depthFn: (t) => (t.startsWith("hex_") ? 3 : 18) },
      { label: "fmt_18_18", colorFn: (t) => (t.startsWith("hex_") ? [0, 0, 255] : [255, 0, 0]), depthFn: () => 18 },
      { label: "lang_18_3", colorFn: (_t, l) => (l === "en" ? [0, 0, 255] : [255, 0, 0]), depthFn: (_t, l) => (l === "en" ? 18 : 3) },
      { label: "lang_3_18", colorFn: (_t, l) => (l === "en" ? [0, 0, 255] : [255, 0, 0]), depthFn: (_t, l) => (l === "en" ? 3 : 18) },
    ];
    for (const sp of unbalSpecs) {
      const qS: ProbeSample[] = [];
      const rS: ProbeSample[] = [];
      for (const t of tasks) {
        for (const l of ["en", "zh"]) {
          const c = sp.colorFn(t, l);
          for (let i = 1; i <= 3; i++) qS.push(mkSample(t, l, i, c));
          const nR = sp.depthFn(t, l);
          for (let i = 1; i <= nR; i++) rS.push(mkSample(t, l, i, c));
        }
      }
      const model = samplesToReferenceModel(rS, { id: "det/" + sp.label, isCustom: false });
      const rep = await verifyEndpoint({
        library: { version: "det", protocol: "rgb100", generatedAt: "", modelCount: 1, models: [model] },
        samples: qS,
        thresholds,
        claimedModel: model.id,
        plannedCalls: 60,
        stage: "stage1",
        standardScorePolicy: policy,
        standardScoreSeed: deriveSeed(`unbal|${sp.label}`),
      });
      const drop = 100 - rep.matchScore;
      unbalancedDetail[sp.label] = drop;
      unbalancedMaxDrop = Math.max(unbalancedMaxDrop, drop);
    }

    // 1c. True i.i.d. null across archetypes, depths, holes
    const acc = new Map<string, { sum92: number; pos92: number; sum98: number; n: number }>();
    for (let bi = 0; bi < iidBank.length; bi++) {
      const row = iidBank[bi];
      const k = `${row.arch}|${row.nY}|${row.holes}`;
      const cur = acc.get(k) ?? { sum92: 0, pos92: 0, sum98: 0, n: 0 };
      const sd = deriveSeed(`iid|${bi}|${k}`);
      const ev = standardScoreEvidence(row.q, row.r, policy, sd !== undefined ? { seed: sd } : undefined);
      const d92 = standardScoreDeduction(92, 0, ev);
      const d98 = standardScoreDeduction(98, 0, ev);
      cur.sum92 += d92;
      cur.pos92 += Number(d92 > 0);
      cur.sum98 += d98;
      cur.n++;
      acc.set(k, cur);
    }
    let iidMaxMean92 = 0, iidMaxPos92Pct = 0, iidMaxMean98 = 0, iidDepthDrift92 = 0;
    for (const a of archs) {
      const m92s: number[] = [];
      for (const nY of depths) {
        const c = acc.get(`${a.name}|${nY}|0`)!;
        const m92 = c.sum92 / c.n;
        const p92 = (100 * c.pos92) / c.n;
        const m98 = c.sum98 / c.n;
        m92s.push(m92);
        iidMaxMean92 = Math.max(iidMaxMean92, m92);
        iidMaxPos92Pct = Math.max(iidMaxPos92Pct, p92);
        iidMaxMean98 = Math.max(iidMaxMean98, m98);
      }
      iidDepthDrift92 = Math.max(iidDepthDrift92, Math.max(...m92s) - Math.min(...m92s));
    }
    const d3Means = archs.map((a) => {
      const c = acc.get(`${a.name}|3|0`)!;
      return c.sum92 / c.n;
    });
    const iidEntropyDrift92 = Math.max(...d3Means) - Math.min(...d3Means);
    const holeMeans = [0, 2, 4].map((h) => {
      const c = acc.get(`mixed_real|6|${h}`)!;
      return c.sum92 / c.n;
    });
    const iidHoleDrift92 = Math.max(...holeMeans) - Math.min(...holeMeans);

    // 1d. Full verifyEndpoint narrow-palette retention
    const ratioForDepth = async (depth: number) => {
      let leg95 = 0, pol95 = 0;
      for (let ci = 0; ci < e2eCases.length; ci++) {
        const c = e2eCases[ci];
        if (c.nY !== depth) continue;
        const opts = {
          library: c.lib,
          samples: c.qSamples,
          thresholds,
          claimedModel: "synthetic/narrow",
          plannedCalls: 60,
          stage: "stage1" as const,
          standardScoreSeed: deriveSeed(`e2e|${depth}|${ci}`),
        };
        const leg = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
        const pol = await verifyEndpoint({ ...opts, standardScorePolicy: policy });
        if (leg.matchScore >= 95) leg95++;
        if (pol.matchScore >= 95) pol95++;
      }
      return leg95 > 0 ? pol95 / leg95 : 1;
    };
    const e2eNarrow3v3Same95Ratio = await ratioForDepth(3);
    const e2eNarrow3v12Same95Ratio = await ratioForDepth(12);

    const failures: string[] = [];
    if (selfPenalized > GATE1_LIMITS.selfPenalized) failures.push(`selfPenalized=${selfPenalized}`);
    if (selfReorderedPenalized > GATE1_LIMITS.selfReorderedPenalized) failures.push(`selfReordered=${selfReorderedPenalized}`);
    if (unbalancedMaxDrop > GATE1_LIMITS.unbalancedMaxDrop) failures.push(`unbalancedMaxDrop=${unbalancedMaxDrop}`);
    if (iidMaxMean92 > GATE1_LIMITS.iidMaxMean92) failures.push(`iidMaxMean92=${iidMaxMean92.toFixed(3)}>${GATE1_LIMITS.iidMaxMean92}`);
    if (iidMaxPos92Pct > GATE1_LIMITS.iidMaxPos92Pct) failures.push(`iidMaxPos92Pct=${iidMaxPos92Pct.toFixed(1)}%>${GATE1_LIMITS.iidMaxPos92Pct}%`);
    if (iidMaxMean98 > GATE1_LIMITS.iidMaxMean98) failures.push(`iidMaxMean98=${iidMaxMean98.toFixed(3)}>${GATE1_LIMITS.iidMaxMean98}`);
    if (iidDepthDrift92 > GATE1_LIMITS.iidDepthDrift92) failures.push(`iidDepthDrift92=${iidDepthDrift92.toFixed(3)}>${GATE1_LIMITS.iidDepthDrift92}`);
    if (iidEntropyDrift92 > GATE1_LIMITS.iidEntropyDrift92) failures.push(`iidEntropyDrift92=${iidEntropyDrift92.toFixed(3)}>${GATE1_LIMITS.iidEntropyDrift92}`);
    if (iidHoleDrift92 > GATE1_LIMITS.iidHoleDrift92) failures.push(`iidHoleDrift92=${iidHoleDrift92.toFixed(3)}>${GATE1_LIMITS.iidHoleDrift92}`);
    if (e2eNarrow3v3Same95Ratio < GATE1_LIMITS.e2eNarrowSame95MinRatio) failures.push(`e2eNarrow3v3=${(100 * e2eNarrow3v3Same95Ratio).toFixed(1)}%`);
    if (e2eNarrow3v12Same95Ratio < GATE1_LIMITS.e2eNarrowSame95MinRatio) failures.push(`e2eNarrow3v12=${(100 * e2eNarrow3v12Same95Ratio).toFixed(1)}%`);

    const summary: Gate1PolicySummary = {
      policy,
      selfTested: selfPanels.length,
      selfPenalized,
      selfReorderedPenalized,
      unbalancedMaxDrop,
      unbalancedDetail,
      iidMaxMean92,
      iidMaxPos92Pct,
      iidMaxMean98,
      iidDepthDrift92,
      iidEntropyDrift92,
      iidHoleDrift92,
      e2eNarrow3v3Same95Ratio,
      e2eNarrow3v12Same95Ratio,
      passed: failures.length === 0,
      failures,
    };
    summaries.push(summary);
    if (verbose) {
      console.log(
        `\n[Gate 1] ${policy}: ${summary.passed ? "PASS" : "FAIL (" + failures.join(", ") + ")"}`
      );
      console.log(
        `  self=${selfPenalized}/${selfPanels.length} (rev=${selfReorderedPenalized}) | unbalMaxDrop=${unbalancedMaxDrop} (${JSON.stringify(unbalancedDetail)})`
      );
      console.log(
        `  iid: maxMean92=${iidMaxMean92.toFixed(3)} maxP>0=${iidMaxPos92Pct.toFixed(1)}% maxMean98=${iidMaxMean98.toFixed(3)} depthDrift=${iidDepthDrift92.toFixed(3)} entDrift=${iidEntropyDrift92.toFixed(3)} holeDrift=${iidHoleDrift92.toFixed(3)}`
      );
      console.log(
        `  e2e narrow >=95 retention: 3v3=${(100 * e2eNarrow3v3Same95Ratio).toFixed(1)}% 3v12=${(100 * e2eNarrow3v12Same95Ratio).toFixed(1)}%`
      );
    }
  }
  return summaries;
}

export { GATE1_LIMITS as gate1Limits };
