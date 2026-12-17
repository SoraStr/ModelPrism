import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { atCoverage } from "../analysis.js";
import { methods, score, type Calibration, type Observation, type Method } from "./conditional.js";
import type { Depth, diagnostic } from "./depth.js";

export type Row = Observation & { fold: string };
export type Low = ReturnType<typeof diagnostic> & { study: string; fold: string; route: string };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const count = (xs: number[], t: number) => xs.filter((x) => x >= t).length;
const unique = (xs: string[]) => [...new Set(xs)].sort();

function csv(dir: string, name: string, rows: Record<string, number | string>[]) {
  assert(rows.length);
  const keys = Object.keys(rows[0]);
  const body = rows.map((row) =>
    keys
      .map((k) => {
        const x = row[k];
        if (typeof x === "string") return '"' + x.replaceAll('"', '""') + '"';
        assert(Number.isFinite(x));
        return +x.toFixed(5);
      })
      .join(","),
  );
  writeFileSync(join(dir, name + ".csv"), [keys.join(","), ...body].join("\n") + "\n");
}

function compareScores(rows: Row[], model: Calibration, wrong: number, method: Method) {
  const same = rows.filter((e) => !e.open),
    neg = rows.filter((e) => e.open);
  const value = (e: Row) => score(e.full, e.evidence, e.expected, model, method);
  const absent = (e: Row) => score(e.open!, e.evidence, e.expected, model, method);
  const pos = same.map(value),
    full = neg.map(value),
    open = neg.map(absent);
  const routes = unique(same.map((e) => e.route));
  const perRoute = routes.map((id) => same.filter((e) => e.route === id).map(value));
  const study = rows[0].study;
  const entry = {
    study,
    method,
    same: pos.length,
    wrong,
    low: pos.length - count(pos, 60),
    same80: count(pos, 80),
    same85: count(pos, 85),
    same90: count(pos, 90),
    routes90: perRoute.filter((xs) => count(xs, 90)).length,
    full90: count(full, 90),
    open80: count(open, 80),
    open85: count(open, 85),
    open90: count(open, 90),
    open95: count(open, 95),
    addedOpen90: neg.filter((e, i) => e.open!.score < 90 && open[i] >= 90).length,
    removedOpen90: neg.filter((e, i) => e.open!.score >= 90 && open[i] < 90).length,
  };
  const cuts = [];
  if (study === "S6a" || study === "stagger") {
    for (const target of [14, 22]) {
      const errors = unique(rows.map((e) => e.fold)).map((f) => {
        const { cut, count } = atCoverage(same.filter((e) => e.fold === f).map(value), target);
        assert(cut >= 80);
        return count(neg.filter((e) => e.fold === f).map(absent));
      });
      cuts.push({ study, method, target, meanOpen: mean(errors) });
    }
  }
  return { entry, cuts };
}

// Post-hoc pooling control. A single source must score at least 75 for
// the pooled result to exceed both individual scores.
export function corroborate(merged: number, a: number, b: number) {
  const best = Math.max(a, b);
  return best >= 75 ? merged : Math.min(merged, best);
}

export function poolingCheck(rows: Depth) {
  const result = [];
  for (const size of [6, 76, 14])
    for (const plan of ["two3", "two6"]) {
      const selected = rows.filter((r) => r.size === size && r.plan === plan);
      const same = [],
        wrong = [];
      for (const r of selected) {
        const parts = rows.filter(
          (e) =>
            e.size === size &&
            e.plan === (plan === "two3" ? "one3" : "one6") &&
            e.route === r.route &&
            e.start === r.start &&
            e.querySlot === r.querySlot,
        );
        assert.equal(parts.length, 2);
        const [a, b] = parts;
        assert.notEqual(a.refSlot, b.refSlot);
        same.push(corroborate(r.score, a.score, b.score));
        // Only multi-source claims have separate scores. Leave the 70
        // single-source distractors unaltered and out of this comparison.
        for (const h of r.high.filter((e) => e.core)) {
          const part = (p: Depth[number]) => p.high.find((e) => e.claim === h.claim)!.open;
          wrong.push(corroborate(h.open, part(a), part(b)));
        }
      }
      result.push({
        study: selected[0].study,
        size,
        plan,
        same: same.length,
        low: same.length - count(same, 60),
        same75: count(same, 75),
        same80: count(same, 80),
        same90: count(same, 90),
        corePairs: wrong.length,
        core60: count(wrong, 60),
        core75: count(wrong, 75),
        core80: count(wrong, 80),
        core90: count(wrong, 90),
      });
    }
  return result;
}

export function summarizeDepth(rows: Depth) {
  const table = [],
    byRoute = [],
    changes = [];
  for (const size of [6, 76, 14]) {
    const group = rows.filter((e) => e.size === size);
    const study = group[0].study;
    for (const plan of ["one3", "one6", "two3", "two6", "local3"]) {
      const selected = group.filter((e) => e.plan === plan);
      assert.equal(selected.length, (size === 14 ? 84 : 36) * (plan.startsWith("one") ? 2 : 1));
      const core = selected.flatMap((e) => e.high.filter((h) => h.core));
      assert.equal(core.length, selected.length * (size === 14 ? 13 : 5));
      for (const algorithm of ["current", "bounded"]) {
        const pos = selected.map((e) => (algorithm === "current" ? e.score : e.bounded));
        const full = selected.flatMap((e) =>
          e.high.map((h) => (algorithm === "current" ? h.full : h.tenFull)),
        );
        const open = selected.flatMap((e) =>
          e.high.map((h) => (algorithm === "current" ? h.open : h.tenOpen)),
        );
        const coreOpen = core.map((h) => (algorithm === "current" ? h.open : h.tenOpen));
        table.push({
          study,
          size,
          plan,
          algorithm,
          same: pos.length,
          avg: mean(pos),
          low: pos.length - count(pos, 60),
          same80: count(pos, 80),
          same90: count(pos, 90),
          wrong: pos.length * (size - 1),
          full80: count(full, 80),
          full90: count(full, 90),
          open80: count(open, 80),
          open90: count(open, 90),
          corePairs: coreOpen.length,
          core60: count(coreOpen, 60),
          core75: count(coreOpen, 75),
          core80: count(coreOpen, 80),
        });
      }
    }
    // Pair each original single-deployment observation with its pooled
    // counterpart. The two alternatives share one query and one pooled result.
    for (const route of unique(group.map((r) => r.route))) {
      const subset = group.filter((r) => r.route === route);
      const pairs = subset
        .filter((r) => r.plan === "one6")
        .map((r) => {
          const other = subset.filter(
            (x) => x.start === r.start && x.querySlot === r.querySlot && x.plan === "two3",
          );
          assert.equal(other.length, 1);
          return { before: r.score, after: other[0].score };
        });
      assert.equal(pairs.length, 12);
      byRoute.push({
        study,
        size,
        route,
        oneAvg: mean(pairs.map((p) => p.before)),
        twoAvg: mean(pairs.map((p) => p.after)),
        recovered60: pairs.filter((r) => r.before < 60 && r.after >= 60).length,
        lost60: pairs.filter((r) => r.before >= 60 && r.after < 60).length,
        gained80: pairs.filter((r) => r.before < 80 && r.after >= 80).length,
        lost80: pairs.filter((r) => r.before >= 80 && r.after < 80).length,
      });
    }
    for (const row of group.filter((r) => r.plan === "one6")) {
      const paired = group.find(
        (x) =>
          x.plan === "two3" &&
          x.route === row.route &&
          x.querySlot === row.querySlot &&
          x.start === row.start,
      )!;
      // Only the alternatives whose own references change are fully evaluated below 80.
      for (const h of row.high.filter((x) => x.core)) {
        const next = paired.high.find((x) => x.claim === h.claim)!;
        changes.push({
          study,
          size,
          route: row.route,
          claim: h.claim,
          start: row.start,
          querySlot: row.querySlot,
          refSlot: row.refSlot,
          before: h.open,
          after: next.open,
        });
      }
    }
  }
  const transitions = [];
  for (const size of [6, 76, 14]) {
    const a = changes.filter((e) => e.size === size);
    for (const t of [60, 75, 80, 90]) {
      transitions.push({
        study: a[0].study,
        size,
        threshold: t,
        paired: a.length,
        gained: a.filter((e) => e.before < t && e.after >= t).length,
        lost: a.filter((e) => e.before >= t && e.after < t).length,
      });
    }
  }
  return { table, byRoute, transitions };
}

export function report(
  dir: string,
  rows: Row[],
  model: Calibration,
  denoms: Map<string, number>,
  low: Low[],
  depth: Depth,
) {
  const summary = [],
    coverage = [],
    mistakes = [],
    causes = [];
  for (const [study, wrong] of denoms) {
    const subset = rows.filter((r) => r.study === study);
    for (const method of methods) {
      const { entry, cuts } = compareScores(subset, model, wrong, method);
      summary.push(entry);
      coverage.push(...cuts);
    }
    for (const e of subset.filter((r) => !!r.open)) {
      const [current, bounded, partial, conditional, guarded] = methods.map((m) =>
        score(e.open!, e.evidence, e.expected, model, m),
      );
      if (Math.max(current, bounded, partial, conditional, guarded) >= 90)
        mistakes.push({
          study,
          fold: e.fold,
          route: e.route,
          claim: e.claim,
          current,
          bounded,
          partial,
          conditional,
          guarded,
        });
    }
    const below = low.filter((x) => x.study === study);
    assert.equal(below.length, subset.filter((r) => !r.open && r.full.score < 60).length);
    const crossed = below.filter((e) => e.base >= 60 && e.effective >= 0 && e.effective < 60);
    causes.push({
      study,
      total: below.length,
      baseLow: below.filter((e) => e.base < 60).length,
      crossedDispersion: crossed.filter((e) => e.cap === "cap_excess_dispersion").length,
      crossedReplay: crossed.filter((e) => e.cap === "cap_cache_replay").length,
      top: below.filter((e) => e.top).length,
      suspicious: below.filter((e) => e.verdict === "suspicious").length,
      mismatch: below.filter((e) => e.verdict === "mismatch").length,
      confirmed: below.filter((e) => e.confirmed).length,
    });
  }
  const { table, byRoute, transitions } = summarizeDepth(depth);
  const pooling = poolingCheck(depth);
  csv(dir, "pooling", pooling);
  csv(dir, "conditional", summary);
  csv(dir, "coverage", coverage);
  csv(dir, "errors", mistakes);
  csv(dir, "low", causes);
  csv(dir, "depth", table);
  csv(dir, "paired", byRoute);
  csv(dir, "transitions", transitions);
  return { summary, coverage, causes, table, byRoute, transitions, pooling };
}
