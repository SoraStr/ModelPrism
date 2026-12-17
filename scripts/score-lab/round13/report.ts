import assert from "node:assert/strict";
import { coverage, csv, measure } from "../round12/report.js";
import type { Result, Window } from "../round12/collect.js";
import { limited, type RecordSet } from "./replay.js";
import { candidate, type Diagnostic } from "./candidate.js";

export function summarize(
  dir: string,
  dataset: RecordSet,
  policies: Record<string, (d: Diagnostic) => number> = { v2: candidate },
  scores: Record<string, (r: Result) => number> = {},
) {
  const { rows, info } = dataset;
  const measures = [],
    cuts = [],
    perRoute = [],
    issues = [],
    bins = [];
  const methods: Record<string, (r: Result) => number> = {
    legacy: (r) => r.before,
    v1: (r) => r.after,
  };
  for (const [name, fn] of Object.entries(policies))
    methods[name] = (r) => limited(r, info.get(r), fn);
  Object.assign(methods, scores);
  const groups = [...new Set(rows.map((r) => r.study)), "other"].sort();
  const last = Object.values(methods).at(-1)!;
  for (const study of groups) {
    const subset = rows.filter((r) =>
      study === "other" ? r.study === "catalog" && r.fresh : r.study === study,
    );
    if (!subset.length) continue;
    const eligible = [
      "S6a",
      "stagger",
      "reserve",
      "challenge",
      "catalog",
      "rebuild",
      "holdout",
      "gallery",
    ].includes(study);
    const byRoute = new Map<string, Window[]>();
    for (const row of subset) {
      const g = byRoute.get(row.route) ?? [];
      byRoute.set(row.route, g);
      g.push(row);
    }
    for (const [method, score] of Object.entries(methods)) {
      const stats = measure(subset, score);
      measures.push({ study, method, ...stats });
      if (eligible) {
        for (const target of study === "catalog" || study === "rebuild" || study === "gallery"
          ? [24, 38]
          : [14, 22])
          cuts.push({ study, method, ...coverage(subset, score, target) });
        for (let cut = 80; cut <= 100; cut++) {
          const same = subset.filter((r) => score(r.same!) >= cut).length;
          const open = subset.reduce(
            (a, r) => a + r.candidates.filter((c) => score(c.open) >= cut).length,
            0,
          );
          bins.push({ study, method, cut, same, open });
        }
      }
    }
    if (study === "other") continue;
    for (const [route, group] of byRoute) {
      const pos = group.flatMap((r) => (r.same?.scored ? [r.same] : []));
      if (!pos.length) continue;
      assert(pos.every((r) => last(r) <= r.before));
      const count = (cut: number, score: (r: Result) => number) =>
        pos.filter((x) => score(x) >= cut).length;
      perRoute.push({
        study,
        route,
        n: pos.length,
        before90: count(90, methods.legacy),
        after90: count(90, last),
        lost85: count(85, methods.legacy) - count(85, last),
        lost95: count(95, methods.legacy) - count(95, last),
        meanLoss: pos.reduce((s, r) => s + (r.before - last(r)), 0) / pos.length,
        maxLoss: Math.max(...pos.map((r) => r.before - last(r))),
      });
      const claims = new Set(
        group.flatMap((r) => r.candidates.filter((c) => c.open.before >= 90).map((c) => c.claim)),
      );
      for (const claim of claims) {
        const items = group.flatMap((r) =>
          r.candidates.filter((c) => c.claim === claim && c.open.before >= 90).map((c) => c.open),
        );
        issues.push({
          study,
          route,
          claim,
          old90: items.length,
          v1: items.filter((c) => c.after >= 90).length,
          final90: items.filter((c) => last(c) >= 90).length,
          oldPeak: Math.max(...items.map((r) => r.before)),
          newPeak: Math.max(...items.map(last)),
        });
      }
    }
  }
  csv(dir, "summary", measures);
  csv(dir, "coverage", cuts);
  csv(dir, "routes", perRoute);
  csv(dir, "pairs", issues);
  csv(dir, "thresholds", bins);
  console.table(
    measures
      .filter((r) =>
        ["S6a", "stagger", "reserve", "challenge", "rebuild", "holdout", "gallery"].includes(
          r.study,
        ),
      )
      .map((r) => ({
        study: r.study,
        method: r.method,
        same90: r.same90,
        open90: r.open90,
        same95: r.same95,
        open95: r.open95,
        routes90: r.routes90,
      })),
  );
  return { measures, cuts };
}
