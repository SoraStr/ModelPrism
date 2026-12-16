import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { evaluate } from "./evaluate.js";
import { tasks } from "../selection.js";
import { featureNames, offsets, widths } from "./features.js";
import type { Model } from "./learn.js";

type Fold = Omit<Awaited<ReturnType<typeof evaluate>>, "baseline"> & {
  study: string;
  budget: number;
  fold: string;
};
function csv(dir: string, name: string, rows: Record<string, string | number>[]) {
  const lines = [
    Object.keys(rows[0]).join(","),
    ...rows.map((r) =>
      Object.values(r)
        .map((v) =>
          typeof v === "number" ? Number(v.toFixed(7)) : '"' + v.replaceAll('"', '""') + '"',
        )
        .join(","),
    ),
  ];
  writeFileSync(join(dir, name + ".csv"), lines.join("\n") + "\n");
}
export function report(
  dir: string,
  runs: Fold[],
  models: Model[],
  refits: { omitted: string; models: Model[] }[],
  archive?: Record<string, string | number>[],
) {
  const methods = runs[0].metrics.map((m) => m.method);
  const summary = [],
    duels = [];
  for (const study of ["S5c", "S6a", "S1", "S2"])
    for (const budget of [30, 60]) {
      const folds = runs.filter((x) => x.study === study && x.budget === budget);
      if (!folds.length) continue;
      for (const [index, method] of methods.entries()) {
        const rows = folds.map((f) => f.metrics[index]);
        const avg: Record<string, number> = {};
        for (const k of Object.keys(rows[0]) as (keyof (typeof rows)[number])[]) {
          if (k !== "method") avg[k] = rows.reduce((s, r) => s + r[k], 0) / rows.length;
        }
        const base = folds.map((f) => f.metrics.find((m) => m.method === "limited")!);
        const less = (k: "matchedOpen" | "matchedFamily") =>
          rows.filter((r, i) => r[k] < base[i][k] - 1e-9).length;
        const both = rows.filter(
          (r, i) =>
            r.matchedOpen < base[i].matchedOpen - 1e-9 &&
            r.matchedFamily < base[i].matchedFamily - 1e-9,
        ).length;
        summary.push({
          study,
          budget,
          method,
          folds: rows.length,
          ...avg,
          openWins: less("matchedOpen"),
          siblingWins: less("matchedFamily"),
          both,
        });
      }
      if (study !== "S6a") continue;
      const comparisons = new Map<string, Fold["ranks"]>();
      for (const f of folds)
        for (const r of f.ranks) {
          const key = [r.source, r.claim].sort().join("|");
          if (!comparisons.has(key)) comparisons.set(key, []);
          comparisons.get(key)!.push(r);
        }
      assert.equal(comparisons.size, 112);
      for (const [key, rows] of [...comparisons].sort(([a], [b]) => a.localeCompare(b))) {
        assert.equal(rows.length, 2 * folds.length);
        const [modelA, modelB] = key.split("|");
        const entry: Record<string, number | string> = { budget, modelA, modelB, n: rows.length };
        for (const [i, name] of methods.entries())
          entry[name] = rows.reduce((s, x) => s + x.values[i], 0) / rows.length;
        duels.push(entry);
      }
    }
  csv(dir, "summary", summary);
  csv(dir, "duels", duels);
  csv(
    dir,
    "folds",
    runs.flatMap(({ study, budget, fold, metrics }) =>
      metrics.map((m) => ({ study, budget, fold, ...m })),
    ),
  );
  csv(
    dir,
    "weights",
    featureNames.map((feature, i) => ({
      feature,
      ...Object.fromEntries(models.map((m) => [m.name, m.weights[i]])),
    })),
  );
  csv(
    dir,
    "open90",
    runs.flatMap(({ study, budget, fold, errors }) =>
      errors.map((e) => ({ study, budget, fold, ...e, sibling: Number(e.sibling) })),
    ),
  );
  const stability = [];
  for (const [i, model] of models.entries()) {
    const blocks = [
      ...tasks.map((task, k) => ({ task, start: k * widths.length, end: (k + 1) * widths.length })),
      { task: "rgb", start: offsets.regions, end: offsets.syntax },
      { task: "syntax", start: offsets.syntax, end: featureNames.length },
    ];
    for (const { task, start, end } of blocks) {
      const mass = (m: Model) => m.weights.slice(start, end).reduce((s, v) => s + v, 0);
      const results = refits.map((r) => mass(r.models[i]));
      stability.push({
        method: model.name,
        task,
        weight: mass(model),
        min: Math.min(...results),
        max: Math.max(...results),
      });
    }
  }
  csv(dir, "stability", stability);
  if (archive?.length) csv(dir, "cases", archive);
  return summary;
}
