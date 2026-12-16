import assert from "node:assert/strict";
import type { ThresholdsData } from "../../../src/core/index.js";
import type { Corpus } from "../datasets.js";
import { summarize, type Result } from "../round7/evaluate.js";
import type { Policy } from "../scoring.js";
import { reference, scorer } from "./scores.js";
import { type Plan, referenceCells, repeatChoices, siblingPlans } from "./plans.js";

export const methods = ["limited", "uniformBlend"] as const;
export function evaluate(
  ref: Corpus,
  q: Corpus,
  plans: Plan[],
  groups: Map<string, string>,
  thresholds: ThresholdsData,
  policy: Policy,
  knots: number[],
  target: number,
) {
  const ids = [...ref.keys()].sort();
  assert.deepEqual([...q.keys()].sort(), ids);
  assert(ids.every((id) => groups.has(id)));
  const data = referenceCells(ref);
  const refs = ids.map((id) => reference(data.get(id)!));
  const find = siblingPlans(ids, groups, data, plans.find((p) => p.name === "sibling30")!);
  const trials = ids.map((id) =>
    [2, 3].map((n) =>
      repeatChoices(q.get(id)!, n as 2 | 3).map((s) => scorer(refs, s, thresholds, policy, knots)),
    ),
  );
  const errors: {
      plan: string;
      method: string;
      rotation: number;
      source: string;
      claim: string;
      score: number;
    }[] = [],
    metrics = [],
    pairs = [];
  for (const p of plans) {
    const dynamic = p.name === "sibling30";
    const count = p.repeat === 2 ? 3 : 1;
    const reps = [];
    for (let k = 0; k < count; k++) {
      const results = methods.map(() => [] as Result[]);
      const duel = methods.map(() => 0);
      let fallbacks = 0,
        fallbacksOpen = 0;
      for (const [i, source] of ids.entries()) {
        const compute = trials[i][p.repeat - 2][k];
        const matches = ids.map((claim, j) => {
          const layout = dynamic ? find(claim) : p;
          const full = compute(layout, j);
          const open = i === j ? full : compute(dynamic ? find(claim, source) : p, j, i);
          fallbacks += Number(full.fallback);
          if (i !== j) fallbacksOpen += Number(open.fallback);
          const sibling = groups.get(source) === groups.get(claim);
          for (const [m, method] of methods.entries()) {
            const r = {
              source,
              claim,
              sibling,
              full: full[method],
              open: open[method],
              continuous: full[method],
            };
            results[m].push(r);
            if (i !== j && r.open >= 90)
              errors.push({ plan: p.name, method, rotation: k, source, claim, score: r.open });
          }
          return { sibling, layout, full };
        });
        for (const [j, r] of matches.entries()) {
          if (!r.sibling || i === j) continue;
          // Both hypotheses see the same observations, chosen for the claim.
          const truth = compute(r.layout, i);
          for (const [m, method] of methods.entries()) {
            const diff = truth[method] - r.full[method];
            const win = diff === 0 ? 0.5 : Number(diff > 0);
            duel[m] += win;
            if (!p.name.includes("-") || p.name === "drop-hex_nature")
              pairs.push({ plan: p.name, method, rotation: k, source, claim: ids[j], win });
          }
        }
      }
      reps.push(
        results.map((r, m) => {
          const full = summarize(r, target);
          const extra = summarize(r, Math.min(55, target));
          return {
            ...full,
            fallbacks,
            fallbacksOpen,
            duel: duel[m] / full.family,
            open55: extra.matchedOpen,
            family55: extra.matchedFamily,
          };
        }),
      );
    }
    for (const [i, method] of methods.entries()) {
      const avg = { ...reps[0][i] };
      for (const key of Object.keys(avg) as (keyof typeof avg)[])
        avg[key] = reps.reduce((s, r) => s + r[i][key], 0) / count;
      metrics.push({ plan: p.name, method, budget: p.budget, ...avg });
    }
  }
  return { metrics, errors, pairs };
}
