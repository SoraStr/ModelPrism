import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { atCoverage } from "../analysis.js";
import { adjust, checks, methods, quartile, type Method } from "./metric.js";
import type { Batch, Entry } from "./collect.js";
import type { pressure } from "./checks.js";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / xs.length;
const high = (xs: number[], cut: number) => xs.filter((x) => x >= cut).length;
const round = (x: number) => Number(x.toFixed(5));

export function calibration(data: Batch[], omit?: string) {
  assert(data.length && data.every((b) => b.study === "dev"));
  return quartile(
    data.flatMap((b) =>
      b.entries
        .filter((e) => !e.open && e.route !== omit && e.full.eligible && e.evidence.shared >= 16)
        .map((e) => e.evidence.specific),
    ),
  );
}

function measure(batches: Batch[], method: Method, cutoff: number) {
  const study = batches[0].study;
  const all = batches.flatMap((b) => b.entries);
  const same = all.filter((e) => !e.open);
  const negatives = all.filter((e) => e.open);
  const score = (e: Entry) => adjust(e.full, e.evidence, cutoff, method);
  const absent = (e: Entry) => adjust(e.open!, e.evidence, cutoff, method);
  const pos = same.map(score),
    full = negatives.map(score),
    open = negatives.map(absent);
  const moved = (rows: Entry[], actual: (r: Entry) => number, from: (r: Entry) => number) =>
    rows.filter((r) => from(r) < 90 && actual(r) >= 90).length;
  return {
    study,
    method,
    same: pos.length,
    wrong: sum(batches.map((b) => b.wrong)),
    under60: pos.filter((x) => x < 60).length,
    same80: high(pos, 80),
    same85: high(pos, 85),
    same90: high(pos, 90),
    same95: high(pos, 95),
    full80: high(full, 80),
    full85: high(full, 85),
    full90: high(full, 90),
    full95: high(full, 95),
    open80: high(open, 80),
    open85: high(open, 85),
    open90: high(open, 90),
    open95: high(open, 95),
    routes: new Set(same.map((e) => e.route)).size,
    routes90: new Set(same.filter((_, i) => pos[i] >= 90).map((e) => e.route)).size,
    openPairs90: new Set(
      negatives.filter((_, i) => open[i] >= 90).map((e) => JSON.stringify([e.route, e.claim])),
    ).size,
    gained90: moved(same, score, (e) => e.full.score),
    lost90: moved(same, (e) => e.full.score, score),
    newOpen90: moved(negatives, absent, (e) => e.open!.score),
    removedOpen90: moved(negatives, (e) => e.open!.score, absent),
  };
}

function csv(dir: string, name: string, rows: Record<string, string | number>[]) {
  assert(rows.length);
  const keys = Object.keys(rows[0]);
  const lines = rows.map((row) =>
    keys
      .map((k) => {
        const v = row[k];
        if (typeof v === "number") {
          assert(Number.isFinite(v));
          return round(v);
        }
        return '"' + v.replaceAll('"', '""') + '"';
      })
      .join(","),
  );
  writeFileSync(join(dir, name + ".csv"), [keys.join(","), ...lines].join("\n") + "\n");
}

export function report(
  dir: string,
  all: Batch[],
  cutoff: number,
  stress: Awaited<ReturnType<typeof pressure>>,
) {
  const summary = [],
    coverage = [],
    routes = [],
    errors = [];
  for (const study of ["dev", "S6a", "stagger", "S1", "S2"]) {
    const batches = all.filter((b) => b.study === study);
    assert.equal(batches.length, study === "S1" ? 2 : study === "S2" ? 12 : 20);
    for (const method of methods) {
      const metrics = measure(batches, method, cutoff);
      summary.push(metrics);
      if (study !== "S6a" && study !== "stagger") continue;
      for (const target of [14, 22]) {
        const values = batches.map((b) => {
          const same = b.entries.filter((e) => !e.open);
          const wrong = b.entries.filter((e) => e.open);
          const score = (e: Entry) => adjust(e.full, e.evidence, cutoff, method);
          const { cut, count } = atCoverage(same.map(score), target);
          assert(cut >= 80, "Unscored negatives may enter this comparison");
          return {
            cut,
            full: count(wrong.map(score)),
            open: count(wrong.map((e) => adjust(e.open!, e.evidence, cutoff, method))),
          };
        });
        coverage.push({
          study,
          method,
          target,
          avgCut: mean(values.map((v) => v.cut)),
          avgFull: mean(values.map((v) => v.full)),
          avgOpen: mean(values.map((v) => v.open)),
        });
      }
    }
    const allEntries = batches.flatMap((b) => b.entries);
    for (const id of [...new Set(allEntries.map((e) => e.route))].sort()) {
      const same = allEntries.filter((e) => !e.open && e.route === id);
      const old = same.map((e) => e.full.score);
      const next = same.map((e) => adjust(e.full, e.evidence, cutoff));
      routes.push({
        study,
        route: id,
        windows: old.length,
        currentMean: mean(old),
        boundedMean: mean(next),
        delta: mean(next) - mean(old),
        current90: high(old, 90),
        bounded90: high(next, 90),
        gained90: same.filter((_, i) => old[i] < 90 && next[i] >= 90).length,
        lost90: same.filter((_, i) => old[i] >= 90 && next[i] < 90).length,
      });
    }
    for (const { entries, fold } of batches)
      for (const e of entries) {
        if (!e.open) continue;
        const next = adjust(e.open, e.evidence, cutoff);
        if (Math.max(next, e.open.score) >= 90)
          errors.push({
            study,
            fold,
            route: e.route,
            claim: e.claim,
            current: e.open.score,
            bounded: next,
          });
      }
  }
  const main = summary.find((r) => r.study === "S6a" && r.method === "current")!;
  assert.deepEqual(
    [
      main.same,
      main.wrong,
      main.under60,
      main.same80,
      main.same90,
      main.full80,
      main.full90,
      main.open80,
      main.open90,
    ],
    [1420, 97980, 35, 1097, 438, 358, 20, 442, 20],
    "Round 9 baseline changed",
  );
  const dev = all.filter((b) => b.study === "dev");
  const omitted = [...new Set(dev.flatMap((b) => b.entries.map((e) => e.route)))]
    .sort()
    .map((id) => {
      const cut = calibration(dev, id);
      const result = measure(
        all.filter((b) => b.study === "S6a"),
        "bounded",
        cut,
      );
      return { omitted: id, cutoff: cut, same90: result.same90, open90: result.open90 };
    });
  const stressErrors = stress.flatMap(({ study, route, fold, high }) =>
    high.filter((r) => checks.some((k) => r[k] >= 90)).map((e) => ({ study, fold, route, ...e })),
  );
  const external = ["partial", "builtin"].flatMap((study) => {
    const subset = stress.filter((r) => r.study === study);
    assert.equal(subset.length, study === "partial" ? 40 : 142);
    const cases = subset.flatMap((r) => r.high);
    const same = subset.flatMap((r) => (r.same ? [r.same] : []));
    return checks.map((method) => ({
      study,
      method,
      windows: subset.length,
      unscored: subset.filter((r) => !r.scored).length,
      same: same.length,
      same90: high(
        same.map((e) => e[method]),
        90,
      ),
      gained90: same.filter((e) => e.current < 90 && e[method] >= 90).length,
      lost90: same.filter((e) => e.current >= 90 && e[method] < 90).length,
      comparisons: sum(subset.map((r) => r.scored)),
      open90: high(
        cases.map((e) => e[method]),
        90,
      ),
      newOpen90: cases.filter((e) => e.current < 90 && e[method] >= 90).length,
      removedOpen90: cases.filter((e) => e.current >= 90 && e[method] < 90).length,
    }));
  });
  csv(dir, "summary", summary);
  csv(dir, "coverage", coverage);
  csv(dir, "routes", routes);
  csv(dir, "errors", errors);
  csv(dir, "sensitivity", omitted);
  csv(dir, "stress", external);
  csv(dir, "stress-errors", stressErrors);
  return { summary, coverage, external };
}
