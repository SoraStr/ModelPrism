import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scoreLabOut, sha } from "../datasets.js";
import type { Window, Result } from "../round12/collect.js";
import { csv, measure, coverage } from "../round12/report.js";
import type { Comparison } from "./compare.js";

const dir = join(scoreLabOut, "round15");
const read = (file: string): { hashes: Record<string, string>; rows: Window[] } =>
  JSON.parse(readFileSync(join(dir, file + ".json"), "utf8"));
const controls = read("controls");
const expected = {
  library: sha(readFileSync("public/data/reference-library.json")),
  thresholds: sha(readFileSync("public/data/thresholds.json")),
  candidate: sha(readFileSync("scripts/score-lab/round15/candidate.ts")),
};
for (const [k, v] of Object.entries(expected)) assert.equal(controls.hashes[k], v);
const rows = [...controls.rows];
for (const [study, start, end, size] of [
  ["s6a", 170, 270, 71],
  ["rebuilt", 60, 110, 123],
] as const) {
  const seen = new Map<string, Set<string>>();
  for (let i = 1; i <= 4; i++) {
    const batch = read(study + "_" + i);
    for (const [k, v] of Object.entries(batch.hashes)) assert.equal(controls.hashes[k], v);
    for (const w of batch.rows) {
      assert.equal(w.study, study);
      const group = seen.get(w.fold) ?? new Set<string>();
      assert(!group.has(w.route));
      group.add(w.route);
      seen.set(w.fold, group);
      assert.equal(w.alternatives, study === "s6a" ? 69 : 122);
      assert(w.same?.scored);
      rows.push(w);
    }
  }
  assert.equal(seen.size, 2 * (end - start));
  for (let i = start; i < end; i++)
    for (const block of ["123", "456"]) assert.equal(seen.get(i + "-" + block)?.size, size);
}

const count = (arr: number[], cut = 90) => arr.filter((v) => v >= cut).length;
const methods = {
  legacy: (r: Result) => r.before,
  v3: (r: Result) => r.after,
  v4: (r: Result) => {
    const value = (r as Comparison).v4;
    assert(Number.isInteger(value) && value <= r.before && value >= 0);
    return value;
  },
};
const measures: (ReturnType<typeof measure> & { study: string; method: string })[] = [],
  cuts = [],
  pairs = [],
  perRoute = [],
  bins = [],
  changes = [];
for (const study of new Set(rows.map((w) => w.study))) {
  const group = rows.filter((w) => w.study === study);
  const main = study === "s6a" || study === "rebuilt";
  const same = group.flatMap((w) => (w.same?.scored ? [w.same] : []));
  const wrong = group.flatMap((w) => w.candidates.map((c) => c.open));
  for (const [method, score] of Object.entries(methods)) {
    const stats = measure(group, score);
    measures.push({ study, method, ...stats });
    if (main) {
      for (const target of study === "s6a" ? [14, 22] : [24, 38])
        cuts.push({ study, method, ...coverage(group, score, target) });
      for (let cut = 80; cut <= 100; cut++)
        bins.push({
          study,
          method,
          cut,
          same: count(same.map(score), cut),
          open: count(wrong.map(score), cut),
        });
    }
  }
  for (const [subset, results] of [
    ["same", same],
    ["open", wrong],
  ] as const) {
    for (const threshold of [85, 90, 95]) {
      const old = results.filter((r) => r.before >= threshold);
      changes.push({
        study,
        subset,
        threshold,
        legacy: old.length,
        v3: count(results.map(methods.v3), threshold),
        v4: count(results.map(methods.v4), threshold),
        lostFromV3: old.filter((r) => r.after >= threshold && methods.v4(r) < threshold).length,
        gainedFromV3: old.filter((r) => r.after < threshold && methods.v4(r) >= threshold).length,
      });
    }
  }
  for (const route of [...new Set(group.map((r) => r.route))].sort()) {
    const subset = group.filter((r) => r.route === route);
    const pos = subset.flatMap((w) => (w.same?.scored ? [w.same] : []));
    const at90 = (score: (r: Result) => number) => count(pos.map(score));
    if (pos.length)
      perRoute.push({
        study,
        route,
        n: pos.length,
        legacy90: at90(methods.legacy),
        v3: at90(methods.v3),
        v4: at90(methods.v4),
        maxLoss: Math.max(...pos.map((r) => r.before - methods.v4(r))),
      });
    const high = subset.flatMap((w) => w.candidates.filter((c) => c.open.before >= 90));
    for (const claim of [...new Set(high.map((c) => c.claim))].sort()) {
      const items = high.filter((c) => c.claim === claim).map((c) => c.open);
      pairs.push({
        study,
        route,
        claim,
        legacy90: items.length,
        v3: count(items.map(methods.v3)),
        v4: count(items.map(methods.v4)),
        oldPeak: Math.max(...items.map(methods.legacy)),
        v3Peak: Math.max(...items.map(methods.v3)),
        v4Peak: Math.max(...items.map(methods.v4)),
      });
    }
  }
}
function check(study: string) {
  const get = (name: string) => measures.find((m) => m.study === study && m.method === name)!;
  const legacy = get("legacy"),
    a = get("v3"),
    b = get("v4");
  return {
    study,
    v3Retained: a.same90 / legacy.same90,
    v3Removed: 1 - a.open90 / legacy.open90,
    v4Retained: b.same90 / legacy.same90,
    v4Removed: 1 - b.open90 / legacy.open90,
    relative: b.same90 / a.same90,
    change90: b.open90 - a.open90,
    change85: b.open85 - a.open85,
    changeLow: b.low - legacy.low,
  };
}
// Diagnostics on the selected high-score band. Excluding one pair from the
// counts holds the rankings fixed. This is not a leave-out retraining run.
const dropped = [];
const influence = [];
for (const study of ["s6a", "rebuilt"]) {
  const group = rows.filter((w) => w.study === study);
  const wrong = group.flatMap((w) =>
    w.candidates
      .filter((c) => c.open.before >= 90)
      .map((c) => ({
        pair: [w.route, c.claim].sort().join(" | "),
        result: c.open,
      })),
  );
  const same = group.flatMap((w) => (w.same && w.same.before >= 90 ? [w.same] : []));
  for (const pair of [...new Set(wrong.map((w) => w.pair))].sort()) {
    const rest = wrong.filter((w) => w.pair !== pair);
    const after = rest.filter((w) => w.result.after >= 90).length;
    influence.push({
      study,
      excluded: pair,
      legacy: rest.length,
      v3: after,
      removed: 1 - after / rest.length,
    });
  }
  for (const [subset, old] of [
    ["same", same],
    ["open", wrong.map((w) => w.result)],
  ] as const) {
    for (const method of ["v3", "v4"] as const) {
      const values = old.map(methods[method]);
      const below = values.filter((s) => s < 90);
      assert(below.every((s) => s >= 86));
      dropped.push({
        study,
        subset,
        method,
        old90: old.length,
        below90: below.length,
        at89: below.filter((s) => s === 89).length,
        at88: below.filter((s) => s === 88).length,
        at87: below.filter((s) => s === 87).length,
        at86: below.filter((s) => s === 86).length,
        meanLoss: old.reduce((n, r) => n + r.before - methods[method](r), 0) / old.length,
      });
    }
  }
}
csv(dir, "influence", influence);
csv(dir, "high-band", dropped);

const s = check("s6a"),
  b = check("rebuilt");
const selected =
  s.v4Retained >= 0.9 &&
  s.v4Removed >= 0.5 &&
  s.relative >= 0.99 &&
  b.relative >= 0.99 &&
  b.change90 < 0 &&
  s.change85 + b.change85 < 0 &&
  s.changeLow <= 0 &&
  b.changeLow <= 0
    ? "v4"
    : "v3";
csv(dir, "checks", [s, b]);
csv(dir, "summary", measures);
csv(dir, "coverage", cuts);
csv(dir, "routes", perRoute);
csv(dir, "pairs", pairs);
csv(dir, "thresholds", bins);
csv(dir, "transitions", changes);
console.table(
  measures.map(({ study, method, same90, open90, open95, routes90 }) => ({
    study,
    method,
    same90,
    open90,
    open95,
    routes90,
  })),
);
console.log("Round 15", s, b, selected);
