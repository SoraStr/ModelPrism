import assert from "node:assert/strict";
import {
  computeCellDistance,
  distanceToCompositeColorScore,
  groupSamplesByCell,
  type CellSummary,
  type ProbeSample,
  type ThresholdsData,
} from "../../src/core/index.js";

// The bit positions are stable across runs, languages and providers.
export const tasks = [
  "hex_calm",
  "hex_favorite",
  "hex_nature",
  "hex_night",
  "hex_ocean",
  "hex_random",
  "hex_warm",
  "rgb_favorite",
  "rgb_random",
  "rgb_warm",
] as const;
export const ALL = (1 << tasks.length) - 1;
export const followups = Array.from({ length: ALL }, (_, i) => i + 1).filter(
  (m) => tasks.filter((_, j) => m & (1 << j)).length === 5,
);
export const FIXED = tasks.reduce<number>(
  (m, t, i) =>
    ["hex_random", "rgb_favorite", "hex_nature", "hex_ocean", "rgb_warm"].includes(t)
      ? m | (1 << i)
      : m,
  0,
);
export const names = (m: number) => tasks.filter((_, i) => m & (1 << i));

export type Cells = Record<string, CellSummary>;
export type Plan = { targeted: number; transfer: number };

// No query (or source ID) is passed to this function. The pilot chooses the
// hypothesis pair, and only the reference halves decide which questions to ask.
export function selectQuestions(a: Cells, b: Cells): Plan {
  const evidence = tasks.map((t, i) => {
    function separation(lang: string) {
      const k = t + "|" + lang;
      if (!a[k] || !b[k] || a[k].n_valid < 2 || b[k].n_valid < 2) return { u: -1, v: -1 };
      const d = computeCellDistance(a[k], b[k], { includeReasoningSideChannel: false });
      return { u: d.u_reg_clipped!, v: d.energy_reg };
    }
    const zh = separation("zh"),
      en = separation("en");
    return { i, zu: zh.u, zv: zh.v, mu: Math.min(en.u, zh.u), mv: Math.min(en.v, zh.v) };
  });
  function choose(u: "zu" | "mu", v: "zv" | "mv") {
    return [...evidence]
      .sort((x, y) => y[u] - x[u] || y[v] - x[v] || x.i - y.i)
      .slice(0, 5)
      .reduce((mask, e) => mask | (1 << e.i), 0);
  }
  return { targeted: choose("zu", "zv"), transfer: choose("mu", "mv") };
}

export function strongestSibling(
  families: readonly string[],
  pilot: readonly number[],
  claim: number,
  removed = -1,
) {
  // Indices are in sorted ID order, including on ties.
  let winner = -1;
  for (let j = 0; j < families.length; j++) {
    if (j === claim || j === removed || families[j] !== families[claim]) continue;
    if (winner < 0 || pilot[j] > pilot[winner]) winner = j;
  }
  return winner;
}

// All masks use the same B3v3 cutoffs as the unmodified 30/60 lab anchors.
// Precompute independent cell contributions, never the 60-probe CoT flag.
// Even a change in reasoning metadata in an unasked cell must be invisible.
export function queryScores(refs: Cells[], samples: ProbeSample[], thresholds: ThresholdsData) {
  const cells = groupSamplesByCell(samples);
  let thoughts = 0;
  for (const s of samples) {
    if (
      s.parsed.has_reasoning_trace ||
      s.explicit_reasoning ||
      s.parsed.reasoning_char_len ||
      (s.usage?.reasoning_tokens ?? 0) > 0 ||
      (s.anthropic_telemetry?.has_thinking_block && s.usage?.reasoning_tokens == null)
    ) {
      thoughts |= s.lang === "en" ? ALL + 1 : 1 << tasks.findIndex((t) => t === s.task_id);
    }
  }
  const data = refs.map((ref) => {
    const keys = Object.keys(cells)
      .filter((k) => ref[k])
      .sort();
    return keys.map((k) => {
      const [task, lang] = k.split("|");
      const i = tasks.findIndex((t) => t === task);
      assert(i >= 0 && (lang === "zh" || lang === "en"));
      const basic = computeCellDistance(ref[k], cells[k], { includeReasoningSideChannel: false });
      const full = thoughts ? computeCellDistance(ref[k], cells[k]) : basic;
      return {
        bit: lang === "en" ? ALL + 1 : 1 << i,
        u: basic.u_reg_clipped,
        h: basic.hybrid,
        reason: full.hybrid,
      };
    });
  });
  const cut = thresholds.cutoffs.B3v3;
  const cache = new Map<number, number[]>();
  return (mask: number) => {
    const prior = cache.get(mask);
    if (prior) return prior;
    const active = mask | (ALL + 1);
    const withReason = Boolean(thoughts & active);
    const scores = data.map((cells) => {
      let n = 0,
        nu = 0,
        u = 0,
        h = 0;
      for (const d of cells) {
        if (!(active & d.bit)) continue;
        n++;
        h += withReason ? d.reason : d.h;
        if (d.u !== null) {
          nu++;
          u += d.u;
        }
      }
      assert(n >= 4 && nu >= Math.ceil(0.6 * n), "Cannot use U score on a sparse panel");
      const primary = distanceToCompositeColorScore(u / nu, cut.u_reg_clipped.tau_mid);
      const hybrid = distanceToCompositeColorScore(h / n, cut.hybrid.tau_mid);
      return Math.round(0.7 * primary + 0.3 * hybrid);
    });
    cache.set(mask, scores);
    return scores;
  };
}
