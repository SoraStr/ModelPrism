import assert from "node:assert/strict";
import {
  computeAggregateDistance,
  computeCellDistance,
  groupSamplesByCell,
  type ProbeSample,
} from "../../../src/core/index.js";
import { type Corpus, cell, windowOf } from "../datasets.js";
import { ALL, FIXED, names, tasks, type Cells } from "../selection.js";
import { features, samplesToPanel, widths } from "../round7/features.js";
import type { Model } from "../round7/learn.js";

export type Layout = { en: number; zh: number };
export type Plan = Layout & { name: string; repeat: 2 | 3; budget: number };
export function combos(size: number) {
  return Array.from({ length: ALL }, (_, i) => i + 1).filter((mask) => names(mask).length === size);
}
export const bit = (task: string) => {
  const i = tasks.findIndex((t) => t === task);
  assert(i >= 0);
  return 1 << i;
};
export const cells = (p: Layout) =>
  [...names(p.en).map((t) => t + "|en"), ...names(p.zh).map((t) => t + "|zh")].sort();
export function plan(name: string, en: number, zh = 0, repeat: 2 | 3 = 3): Plan {
  const budget = cells({ en, zh }).length * repeat;
  assert(budget > 0 && en >= 0 && en <= ALL && zh >= 0 && zh <= ALL);
  return { name, en, zh, repeat, budget };
}
export function subset(rows: ProbeSample[], layout: Layout) {
  const keys = new Set(cells(layout));
  return rows.filter((r) => keys.has(cell(r)));
}
export function repeatChoices(rows: ProbeSample[], repeat: 2 | 3) {
  const reps = [...new Set(rows.map((r) => r.rep))].sort((a, b) => a - b);
  assert.equal(reps.length, 3);
  return repeat === 3 ? [rows] : reps.map((k) => rows.filter((r) => r.rep !== k));
}
export function search(corpus: Corpus, dev: string[], groups: Map<string, string>) {
  const refs = dev.map((id) => samplesToPanel(windowOf(corpus, id, 1, 30)));
  const pairs: { family: boolean; diff: number[] }[] = [];
  for (const [i, source] of dev.entries())
    for (let start = 4; start <= 28; start += 3) {
      const q = samplesToPanel(windowOf(corpus, source, start, 30));
      // Compute each task separately so unobserved responses never improve a panel.
      const d = refs.map((r) => {
        const x = features(r, q);
        return tasks.map((task, k) =>
          q.has(task + "|en") ? widths.reduce((a, _, h) => a + x[k * widths.length + h], 0) : null,
        );
      });
      for (const [j, id] of dev.entries())
        if (i !== j) {
          pairs.push({
            family: groups.get(source) === groups.get(id),
            diff: d[j].map((v, k) => (v === null ? 0 : v - d[i][k]!)),
          });
        }
    }
  return [5, 6, 8].flatMap((size) =>
    combos(size)
      .map((mask) => {
        let won = 0,
          rel = 0,
          n = 0;
        const selected = tasks.map((_, i) => i).filter((i) => mask & (1 << i));
        for (const p of pairs) {
          const delta = selected.reduce((a, i) => a + p.diff[i], 0);
          const value = Math.abs(delta) < 1e-10 ? 0.5 : Number(delta > 0);
          won += value;
          if (p.family) {
            n++;
            rel += value;
          }
        }
        assert(n > 0);
        return {
          size,
          mask,
          questions: names(mask).join("|"),
          family: rel / n,
          all: won / pairs.length,
        };
      })
      .sort((a, b) => b.family - a.family || b.all - a.all || a.mask - b.mask),
  );
}

export function schedules(ranked: ReturnType<typeof search>, model: Model) {
  const best = (n: number) => ranked.find((x) => x.size === n)!.mask;
  const ordered = tasks
    .map((t, i) => ({
      t,
      w: model.weights.slice(i * widths.length, (i + 1) * widths.length).reduce((a, b) => a + b, 0),
    }))
    .sort((a, b) => b.w - a.w);
  const top = (n: number) => ordered.slice(0, n).reduce((m, x) => m | bit(x.t), 0);
  const out = [
    plan("english20", ALL, 0, 2),
    plan("english30", ALL),
    plan("standard60", ALL, ALL),
    plan("night30", ALL ^ bit("hex_nature"), bit("hex_night")),
    plan("fixed45", ALL, FIXED),
    plan("sibling30", best(5), best(5)),
  ];
  for (const [label, pick] of [
    ["weight", top],
    ["search", best],
  ] as const) {
    out.push(
      plan(label + "20", pick(5), pick(5), 2),
      plan(label + "24", pick(8)),
      plan(label + "Bi24", pick(6), pick(6), 2),
      plan(label + "30", pick(5), pick(5)),
      plan(label + "45", ALL, pick(5)),
    );
  }
  // Equal budgets for every one-task and two-task deletion.
  for (const task of tasks) {
    const mask = ALL ^ bit(task);
    out.push(plan("drop-" + task, mask), plan("both-" + task, mask, mask));
  }
  for (const mask of combos(5)) out.push(plan("control-" + mask, mask, mask));
  for (const mask of combos(8)) out.push(plan("omit-" + names(ALL ^ mask).join("+"), mask));
  return out;
}

// Only reference observations enter the shortlist. Omit a source before finding
// the sibling for an open-set query, even if it would have been the best rival.
export function siblingPlans(
  ids: string[],
  families: Map<string, string>,
  refs: Map<string, Cells>,
  fallback: Plan,
) {
  const result = new Map<string, { other: string; plan: Plan }[]>();
  for (const claim of ids) {
    const a = refs.get(claim)!;
    const rivals = ids
      .filter((id) => id !== claim && families.get(id) === families.get(claim))
      .map((other) => {
        const b = refs.get(other)!;
        const cost = computeAggregateDistance(a, b, { includeReasoningSideChannel: false })!.metrics
          .hybrid;
        const deltas = tasks.map((t) => {
          const gap = ["en", "zh"].reduce((s, l) => {
            const k = t + "|" + l;
            if (!a[k] || !b[k]) return -Infinity;
            const d = computeCellDistance(a[k], b[k], { includeReasoningSideChannel: false });
            return s + (d.u_reg_clipped ?? -Infinity);
          }, 0);
          return { t, gap };
        });
        const mask = deltas
          .sort((x, y) => y.gap - x.gap)
          .slice(0, 5)
          .reduce((s, x) => s | bit(x.t), 0);
        return { other, cost, plan: plan("sibling30", mask, mask) };
      })
      .sort((x, y) => x.cost - y.cost || x.other.localeCompare(y.other));
    result.set(claim, rivals);
  }
  return (claim: string, removed?: string) =>
    result.get(claim)!.find((x) => x.other !== removed)?.plan ?? fallback;
}
export const referenceCells = (refs: Corpus) =>
  new Map([...refs].map(([id, rows]) => [id, groupSamplesByCell(rows)]));
