import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { atCoverage } from "../analysis.js";
import { groupByReference } from "../round13/distribution.js";
import type { Window, Result } from "./collect.js";

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a: number[]) => {
  const m = avg(a);
  return Math.sqrt(avg(a.map((x) => (x - m) ** 2)));
};
const count = (a: number[], k: number) => a.filter((x) => x >= k).length;
const unique = (a: string[]) => [...new Set(a)].sort();
export function csv(dir: string, name: string, data: Record<string, string | number>[]) {
  if (!data.length) return;
  const keys = Object.keys(data[0]);
  const rows = data.map((r) =>
    keys
      .map((k) => {
        const x = r[k];
        if (typeof x === "string") return '"' + x.replaceAll('"', '""') + '"';
        assert(Number.isFinite(x));
        return +x.toFixed(5);
      })
      .join(","),
  );
  writeFileSync(join(dir, name + ".csv"), [keys.join(","), ...rows].join("\n") + "\n");
}

type Score = (r: Result) => number;
const methods: Record<string, Score> = { legacy: (r) => r.before, v1: (r) => r.after };
export function measure(group: Window[], score: Score) {
  const same = group.filter((r) => r.same?.scored);
  const pos = same.map((r) => score(r.same!));
  const wrong = group.flatMap((r) => r.candidates);
  const full = wrong.flatMap((c) => (c.full ? [score(c.full)] : []));
  const open = wrong.map((c) => score(c.open));
  const groups = groupByReference(same);
  const routes = [...groups.keys()].sort();
  const perRoute = routes.map((route) => groups.get(route)!.scores.map((r) => score(r)));
  const attr = (r: Window) => r.candidates.some((x) => score(x.open) >= 90);
  const hasFull = group[0].study !== "builtin";
  return {
    total: group.length,
    same: pos.length,
    avg: avg(pos),
    meanRouteSD: avg(perRoute.map(sd)),
    low: pos.length - count(pos, 60),
    same80: count(pos, 80),
    same85: count(pos, 85),
    same90: count(pos, 90),
    same95: count(pos, 95),
    routes: routes.length,
    routes90: perRoute.filter((x) => count(x, 90) > 0).length,
    altered: same.filter((r) => r.same!.before !== score(r.same!)).length,
    maxLoss: Math.max(...same.map((r) => r.same!.before - score(r.same!))),
    alternatives: group.reduce((n, r) => n + r.alternatives, 0),
    full80: hasFull ? count(full, 80) : "",
    full85: hasFull ? count(full, 85) : "",
    full90: hasFull ? count(full, 90) : "",
    full95: hasFull ? count(full, 95) : "",
    open80: count(open, 80),
    open85: count(open, 85),
    open90: count(open, 90),
    open95: count(open, 95),
    anyOpen90: group.filter(attr).length,
    sources90: unique(group.filter(attr).map((r) => r.route)).length,
    pairs90: unique(
      group.flatMap((r) =>
        r.candidates.filter((x) => score(x.open) >= 90).map((x) => r.route + "|" + x.claim),
      ),
    ).length,
  };
}
export function coverage(group: Window[], score: Score, target: number) {
  const folds = unique(group.map((r) => r.fold));
  const stats = folds.map((fold) => {
    const rows = group.filter((r) => r.fold === fold);
    const { cut, count } = atCoverage(
      rows.map((r) => score(r.same!)),
      target,
    );
    assert(cut >= 80);
    const wrong = rows.flatMap((r) => r.candidates);
    return {
      cut,
      full: count(wrong.map((x) => score(x.full!))),
      open: count(wrong.map((x) => score(x.open))),
    };
  });
  return {
    target,
    avgCut: avg(stats.map((x) => x.cut)),
    avgFull: avg(stats.map((x) => x.full)),
    avgOpen: avg(stats.map((x) => x.open)),
  };
}
export function summarize(dir: string, rows: Window[], other: Record<string, Score> = {}) {
  const summary = [],
    cuts = [],
    perRoute = [],
    errors = [],
    sweep = [],
    thresholds = [];
  const studies = unique(rows.map((r) => r.study));
  if (studies.includes("catalog")) studies.push("other");
  for (const study of studies) {
    const group = rows.filter((r) =>
      study === "other" ? r.study === "catalog" && r.fresh : r.study === study,
    );
    const main = ["S6a", "stagger", "reserve"].includes(study);
    for (const [method, score] of Object.entries({ ...methods, ...other })) {
      summary.push({ study, method, ...measure(group, score) });
      if (main)
        for (const target of [14, 22])
          cuts.push({ study, method, ...coverage(group, score, target) });
      if (main || study === "builtin" || study === "catalog")
        for (let cut = 80; cut <= 100; cut++) {
          const same = group.flatMap((r) => (r.same?.scored ? [score(r.same)] : []));
          thresholds.push({
            study,
            method,
            cut,
            same: count(same, cut),
            open: count(
              group.flatMap((r) => r.candidates.map((c) => score(c.open))),
              cut,
            ),
          });
        }
    }
    if (study === "other") continue;
    const groups = groupByReference(group);
    for (const route of [...groups.keys()].sort()) {
      const pos = groups.get(route)!.scores;
      if (!pos.length) continue;
      const before = pos.map((r) => r.before),
        after = pos.map((r) => r.after);
      perRoute.push({
        study,
        route,
        n: pos.length,
        meanBefore: avg(before),
        meanAfter: avg(after),
        sdBefore: sd(before),
        sdAfter: sd(after),
        before90: count(before, 90),
        after90: count(after, 90),
        lost95: count(before, 95) - count(after, 95),
        maxLoss: Math.max(...pos.map((r) => r.before - r.after)),
      });
    }
    for (const row of group)
      for (const { claim, open } of row.candidates)
        if (open.before >= 90) {
          errors.push({
            study,
            fold: row.fold,
            route: row.route,
            claim,
            before: open.before,
            after: open.after,
            paired: open.paired ?? "",
            meanExcess: open.excess ?? "",
            ceiling: open.cap ?? "",
          });
        }
    if (main || study === "catalog" || study === "builtin")
      for (const slope of [80, 85, 88, 90, 92, 95, 100]) {
        const score = (r: Result) => {
          if (r.paired == null || r.excess == null) return r.before;
          const cap = Math.min(
            r.paired < 12 ? 79 : r.paired < 16 ? 84 : 100,
            Math.max(80, Math.round(100 - slope * r.excess)),
          );
          return cap === 100 ? r.before : Math.min(r.before, cap - r.channel);
        };
        const m = measure(group, score);
        if (slope === 90) assert.deepEqual(m, measure(group, methods.v1));
        sweep.push({
          study,
          slope,
          same85: m.same85,
          same90: m.same90,
          same95: m.same95,
          routes90: m.routes90,
          open85: m.open85,
          open90: m.open90,
          open95: m.open95,
        });
      }
  }
  csv(dir, "summary", summary);
  csv(dir, "coverage", cuts);
  csv(dir, "routes", perRoute);
  csv(dir, "errors", errors);
  csv(dir, "slope", sweep);
  csv(dir, "thresholds", thresholds);
  return summary;
}
