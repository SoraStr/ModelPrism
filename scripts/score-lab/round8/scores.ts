import assert from "node:assert/strict";
import {
  computeCellDistance,
  distanceToCompositeColorScore,
  groupSamplesByCell,
  type ProbeSample,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { reasoning } from "../round5/integrity.js";
import { mapped } from "../round5/likelihood.js";
import { kernel, prepare } from "../round7/features.js";
import { blend } from "../round7/evaluate.js";
import { score, type Policy } from "../scoring.js";
import { cell } from "../datasets.js";
import type { Cells } from "../selection.js";
import { cells, type Layout } from "./plans.js";

export function reference(ref: Cells) {
  return { cells: ref, prepared: prepare(ref) };
}
export function scorer(
  refs: ReturnType<typeof reference>[],
  samples: ProbeSample[],
  t: ThresholdsData,
  policy: Policy,
  knots: number[],
) {
  const query = groupSamplesByCell(samples);
  const q = prepare(query);
  const flags = new Set(samples.filter(reasoning).map(cell));
  // Precompute independent terms. Restrict every downstream operation to
  // the selected cells, including CoT detection and the strongest rival.
  const data = refs.map((ref) => {
    const terms = new Map<
      string,
      { u: number | null; e: number; h: number; reason: number; mmd: number }
    >();
    for (const [k, y] of q) {
      const x = ref.prepared.get(k);
      if (!x) continue;
      const distances = computeCellDistance(ref.cells[k], query[k], {
        includeReasoningSideChannel: false,
      });
      const reason = flags.size
        ? computeCellDistance(ref.cells[k], query[k]).hybrid
        : distances.hybrid;
      const cross = kernel(x.rgb, y.rgb);
      const mmd =
        cross.reduce((s, v, i) => s + Math.max(0, (x.self[i] + y.self[i]) / 2 - v), 0) /
        cross.length;
      terms.set(k, {
        u: distances.u_reg_clipped,
        e: distances.energy_reg,
        h: distances.hybrid,
        reason,
        mmd,
      });
    }
    return terms;
  });
  const cut = t.cutoffs.B3v3;
  function calculate(p: Layout) {
    const keys = cells(p);
    const withReason = keys.some((k) => flags.has(k));
    const raw = data.map((terms) => {
      let n = 0,
        nu = 0,
        u = 0,
        e = 0,
        h = 0,
        mmd = 0;
      for (const k of keys) {
        const d = terms.get(k);
        if (!d) continue;
        n++;
        e += d.e;
        mmd += d.mmd;
        h += withReason ? d.reason : d.h;
        if (d.u != null) {
          nu++;
          u += d.u;
        }
      }
      assert(n >= 4, "Sparse reference or query cannot be scored");
      const fallback = nu < Math.ceil(0.6 * n);
      const primary = fallback
        ? distanceToCompositeColorScore(e / n, cut.energy_reg.tau_mid)
        : distanceToCompositeColorScore(u / nu, cut.u_reg_clipped.tau_mid);
      const hybrid = distanceToCompositeColorScore(h / n, cut.hybrid.tau_mid);
      return {
        fallback,
        raw: Math.round(0.7 * primary + 0.3 * hybrid),
        uniform: mapped(-mmd / n, knots),
      };
    });
    const top = raw
      .map((_, i) => i)
      .sort((a, b) => raw[b].raw - raw[a].raw)
      .slice(0, 3);
    return (index: number, removed = -1) => {
      assert(index !== removed);
      const alt = top.find((i) => i !== index && i !== removed);
      const limited = score(raw[index].raw, alt == null ? 0 : raw[alt].raw, policy).limited;
      return {
        fallback: raw[index].fallback,
        limited,
        uniformBlend: blend(limited, raw[index].uniform),
      };
    };
  }
  const cache = new Map<string, ReturnType<typeof calculate>>();
  return (p: Layout, index: number, removed = -1) => {
    const id = p.en + "|" + p.zh;
    let fn = cache.get(id);
    if (!fn) {
      fn = calculate(p);
      cache.set(id, fn);
    }
    return fn(index, removed);
  };
}
