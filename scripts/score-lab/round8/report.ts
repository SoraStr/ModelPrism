import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { methods, type evaluate } from "./evaluate.js";
import { cells, type Plan, type search } from "./plans.js";

type Fold = ReturnType<typeof evaluate> & { study: string; fold: string };
type Row = Fold["metrics"][number];

function csv(dir: string, name: string, rows: Record<string, string | number>[]) {
  if (!rows.length) return;
  const lines = [
    Object.keys(rows[0]).join(","),
    ...rows.map((r) =>
      Object.values(r)
        .map((x) =>
          typeof x === "number" ? Number(x.toFixed(7)) : '"' + x.replaceAll('"', '""') + '"',
        )
        .join(","),
    ),
  ];
  writeFileSync(join(dir, name + ".csv"), lines.join("\n") + "\n");
}

function summarize(rows: Row[]) {
  assert(rows.length);
  const result = { ...rows[0] };
  for (const k of Object.keys(result) as (keyof Row)[]) {
    if (k === "plan" || k === "method") continue;
    result[k] = rows.reduce((s, r) => s + r[k], 0) / rows.length;
  }
  return result;
}

export function report(
  dir: string,
  folds: Fold[],
  plans: Plan[],
  ranked: ReturnType<typeof search>,
  archive?: Record<string, string | number>[],
) {
  const summary = [],
    duels = [],
    controls = [];
  for (const study of ["S6a", "S1", "S2"])
    for (const method of methods) {
      const panel = folds.filter((f) => f.study === study);
      const grouped = panel.map(
        (f) => new Map(f.metrics.filter((r) => r.method === method).map((r) => [r.plan, r])),
      );
      for (const p of plans) {
        if (!grouped[0].has(p.name)) continue;
        const rows = grouped.map((g) => g.get(p.name)!);
        const anchor = p.budget <= 30 ? "english30" : p.budget === 45 ? "fixed45" : "standard60";
        const base = grouped.map((g) => g.get(anchor)!);
        const openWins = rows.filter((r, i) => r.matchedOpen < base[i].matchedOpen - 1e-9).length;
        const familyWins = rows.filter(
          (r, i) => r.matchedFamily < base[i].matchedFamily - 1e-9,
        ).length;
        const result = {
          study,
          ...summarize(rows),
          folds: panel.length,
          anchor,
          openWins,
          familyWins,
        };
        if (p.name.startsWith("control-")) controls.push(result);
        else summary.push(result);
      }
      if (study !== "S6a") continue;
      const rivals = new Map<string, number[]>();
      for (const f of panel)
        for (const r of f.pairs) {
          if (r.method !== method) continue;
          const id = [r.plan, ...[r.source, r.claim].sort()].join("|");
          if (!rivals.has(id)) rivals.set(id, []);
          rivals.get(id)!.push(r.win);
        }
      for (const [id, values] of [...rivals].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const [plan, modelA, modelB] = id.split("|");
        assert.equal(
          values.length,
          40 * (plans.find((p) => p.name === plan)!.repeat === 2 ? 3 : 1),
        );
        duels.push({
          method,
          plan,
          modelA,
          modelB,
          count: values.length,
          accuracy: values.reduce((s, v) => s + v, 0) / values.length,
        });
      }
    }
  const main = summary.filter((s) => !s.plan.includes("-") || s.plan.endsWith("-hex_nature"));
  const paired = [];
  for (const method of methods)
    for (const semantic of ["random", "favorite", "warm"]) {
      const rows = summary.filter((x) => x.study === "S6a" && x.method === method);
      const both = rows.find((r) => r.plan === "omit-hex_" + semantic + "+rgb_" + semantic)!;
      const others = rows.filter((r) => r.plan.startsWith("omit-"));
      paired.push({
        method,
        semantic,
        hexRemoved: rows.find((r) => r.plan === "drop-hex_" + semantic)!.matchedOpen,
        rgbRemoved: rows.find((r) => r.plan === "drop-rgb_" + semantic)!.matchedOpen,
        bothRemoved: both.matchedOpen,
        relative: both.matchedFamily,
        rankOf45: 1 + others.filter((r) => r.matchedOpen < both.matchedOpen - 1e-9).length,
      });
    }
  csv(dir, "summary", main);
  csv(
    dir,
    "ablation",
    summary.filter((r) => r.plan.includes("-")),
  );
  csv(dir, "redundancy", paired);
  csv(dir, "controls", controls);
  csv(dir, "search", ranked);
  csv(
    dir,
    "schedules",
    plans.map((p) => ({
      ...p,
      questions: p.name === "sibling30" ? "claim-specific (mask is fallback)" : cells(p).join(" "),
    })),
  );
  csv(dir, "duels", duels);
  csv(
    dir,
    "folds",
    folds.flatMap((f) => f.metrics.map((r) => ({ study: f.study, fold: f.fold, ...r }))),
  );
  csv(
    dir,
    "open90",
    folds.flatMap((f) => f.errors.map((r) => ({ study: f.study, fold: f.fold, ...r }))),
  );
  if (archive) csv(dir, "cases", archive);
  return { summary, paired, controls };
}
