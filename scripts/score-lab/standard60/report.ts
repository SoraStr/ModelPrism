import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { identity } from "../round9/panel.js";
import type { Result, Window } from "../round12/collect.js";
import { pairedSensitivity } from "./sensitivity.js";
import { coverage, csv, measure } from "../round12/report.js";
import type { Scores } from "./compare.js";
import {
  dir,
  read,
  rebuilt,
  s6Routes,
  schedule,
  subset,
  round,
  s6Start,
  rebuiltStart,
  sections,
} from "./data.js";

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const count = (v: number[], t = 90) => v.filter((x) => x >= t).length;
const scoreFns = {
  legacy: (s: Result) => s.before,
  v3: (s: Result) => s.after,
  v5: (s: Result) => (s as Scores).v5,
  v6: (s: Result) => (s as Scores).v6,
  v7: (s: Result) => (s as Scores).v7,
  v8: (s: Result) => (s as Scores).v8,
  v9: (s: Result) => (s as Scores).v9,
  v10: (s: Result) => (s as Scores).v10,
};
const current =
  round === 21 ? "v10" : round === 20 ? "v9" : round === 19 ? "v8" : round === 18 ? "v7" : "v6";
const selected = scoreFns[current];
const methods = Object.entries(scoreFns).slice(0, round - 13);
const unique = (xs: string[]) => [...new Set(xs)].sort();
function validate(rows: Window[], study: string, start: number, end: number) {
  const routes = study.startsWith("subset") ? subset : study.endsWith("s6a") ? s6Routes : rebuilt;
  const n = study === "subset123" ? 123 : new Set([...routes.keys()].map(identity)).size;
  assert.equal(rows.length, 2 * (end - start) * routes.size);
  const found = new Set<string>();
  for (const w of rows) {
    assert.equal(w.study, study);
    assert(w.same?.scored && w.alternatives === n - 1);
    const ids = w.candidates.map((c) => identity(c.claim));
    assert(!ids.includes(identity(w.route)) && ids.length === new Set(ids).size);
    found.add(w.fold + "|" + w.route);
  }
  for (let i = start; i < end; i++) {
    for (const block of ["123", "456"]) {
      for (const k of routes.keys()) assert(found.has(i + "-" + block + "|" + k));
    }
  }
  assert.equal(found.size, rows.length);
}
const groups: Window[][] = [];
for (const study of ["s6a", "rebuilt"]) {
  const shards = schedule.filter((s) => s.study === study);
  const rows = shards.flatMap((s) => read(s.id));
  const start = study === "s6a" ? s6Start : rebuiltStart;
  validate(rows, study, start, start + sections * (study === "s6a" ? 100 : 50));
  groups.push(rows);
}
const ctrls = read("controls");
for (const [study, n] of Object.entries({
  S1: 28,
  S2: 72,
  S1_d6: 28,
  S2_d6: 72,
  partial: 40,
  builtin: 142,
  depth3: 27,
  depth6: 27,
})) {
  const rows = ctrls.filter((r) => r.study === study);
  assert.equal(rows.length, n);
  groups.push(rows);
}
const subsets = read("subset");
for (const study of ["subset39", "subset123"]) {
  const rows = subsets.filter((r) => r.study === study);
  validate(rows, study, 110, 130);
  groups.push(rows);
}
for (const [study, start, end] of [
  ["old14_s6a", 70, 170],
  ["old14_rebuilt", 40, 60],
  ["old15_s6a", 170, 270],
  ["old15_rebuilt", 60, 110],
  ["old17_s6a", 270, 370],
  ["old17_rebuilt", 130, 180],
  ["old18_s6a", 370, 470],
  ["old18_rebuilt", 180, 230],
  ["old19_s6a", 470, 570],
  ["old19_rebuilt", 230, 280],
  ["old20_s6a", 570, 670],
  ["old20_rebuilt", 280, 330],
] as const) {
  if (Number(study.slice(3, 5)) >= round) continue;
  const rows =
    round >= 18 ? read(study) : Array.from({ length: 5 }, (_, i) => read(study + "_" + i)).flat();
  validate(rows, study, start, end);
  groups.push(rows);
}
type Table = Record<string, string | number>[];
const summary: Table = [],
  cuts: Table = [],
  sweep: Table = [],
  paired: Table = [];
const routes: Table = [],
  pairs: Table = [],
  influence: Table = [],
  ablation: Table = [],
  blocks: Table = [],
  transitions: Table = [],
  sensitivity: Table = [];
const gates: {
  study: string;
  check: string;
  pass: number;
  value: number;
  relation: string;
  limit: number;
}[] = [];
function gate(
  study: string,
  check: string,
  value: number,
  relation: "<" | "<=" | ">=" | "=",
  limit: number,
) {
  const pass =
    relation === "<"
      ? value < limit
      : relation === "<="
        ? value <= limit
        : relation === ">="
          ? value >= limit
          : value === limit;
  gates.push({ study, check, pass: +pass, value, relation, limit });
}

function aggregate(group: Window[], score: (s: Result) => number) {
  const stats = measure(group, score);
  const allRoutes = unique(group.map((w) => w.route));
  const counts = allRoutes.map((k) => {
    const pos = group.filter((w) => w.route === k).flatMap((w) => (w.same?.scored ? [w.same] : []));
    return { old: count(pos.map(scoreFns.legacy)), current: count(pos.map(score)) };
  });
  const wrong = group.flatMap((w) =>
    w.candidates.flatMap((c) => (w.same?.scored && c.full ? [{ pos: w.same, neg: c.full }] : [])),
  );
  const countFlip = (threshold: number) =>
    wrong.filter(({ pos, neg }) => score(neg) >= threshold && score(neg) > score(pos)).length;
  const v5High = group.flatMap((w) => (w.same?.scored && scoreFns.v5(w.same) >= 90 ? [w.same] : []));
  return {
    ...stats,
    wiped: counts.filter((c) => c.old > 0 && !c.current).length,
    wiped10: counts.filter((c) => c.old >= 10 && !c.current).length,
    ...(round === 21 ? { wiped20: counts.filter((c) => c.old >= 20 && !c.current).length } : {}),
    lostHalfOrMore: counts.filter((c) => c.old > 0 && c.current * 2 <= c.old).length,
    fullAbove90: wrong.length ? countFlip(90) : 0,
    fullAbove95: wrong.length ? countFlip(95) : 0,
    v5SameRetention: v5High.length ? count(v5High.map(score)) / v5High.length : "",
  };
}

for (const group of groups) {
  const study = group[0].study;
  const main = study === "s6a" || study === "rebuilt";
  const positives = group.flatMap((w) => (w.same?.scored ? [w.same] : []));
  const wrong = group.flatMap((w) => w.candidates.map((c) => c.open));
  const full = group.flatMap((w) => w.candidates.flatMap((c) => (c.full ? [c.full] : [])));
  for (const r of [...positives, ...wrong, ...full]) {
    assert(Number.isInteger(selected(r)) && selected(r) >= 0);
    assert(selected(r) <= scoreFns.v5(r) && scoreFns.v5(r) <= r.before);
  }
  const metrics = Object.fromEntries(
    methods.map(([method, score]) => {
      const m = aggregate(group, score);
      summary.push({
        study,
        method,
        ...m,
        fullAbove90: study === "builtin" ? "" : m.fullAbove90,
        fullAbove95: study === "builtin" ? "" : m.fullAbove95,
      });
      const targets = study.endsWith("s6a") ? [14, 22] : study.endsWith("rebuilt") ? [24, 38] : [];
      const cover = targets.map((t) => coverage(group, score, t));
      cuts.push(...cover.map((c) => ({ study, method, ...c })));
      if (main) {
        for (let threshold = 80; threshold <= 100; threshold++)
          sweep.push({
            study,
            method,
            threshold,
            same: count(positives.map(score), threshold),
            full: count(full.map(score), threshold),
            open: count(wrong.map(score), threshold),
          });
        for (const mode of ["open", "full"] as const)
          for (const [lo, hi] of [
            [80, 84],
            [85, 89],
            [90, 94],
            [95, 100],
            [90, 100],
            [80, 100],
          ]) {
            const band = group.flatMap((w) =>
              w.candidates.flatMap((c) => {
                const neg = c[mode]!;
                return neg.before >= lo && neg.before <= hi ? [{ neg, pos: w.same! }] : [];
              }),
            );
            const margin = band.map(({ neg, pos }) => score(pos) - score(neg));
            const correctDrop = mean(band.map(({ pos }) => pos.before - score(pos)));
            const wrongDrop = mean(band.map(({ neg }) => neg.before - score(neg)));
            paired.push({
              study,
              method,
              mode,
              lo,
              hi,
              n: band.length,
              correctDrop,
              wrongDrop,
              marginChange: wrongDrop - correctDrop,
              correctHigher: margin.filter((x) => x > 0).length,
              tied: margin.filter((x) => !x).length,
              wrongHigher: margin.filter((x) => x < 0).length,
              over90AndHigher: band.filter(({ pos, neg }) => score(neg) >= 90 && score(neg) > score(pos))
                .length,
            });
          }
      }
      return [method, { ...m, cover: cover.at(-1)?.avgOpen ?? 0 }];
    }),
  );
  const { legacy, v3 } = metrics;
  const next = metrics[current];
  if (main && sections === 2) {
    const start = study === "s6a" ? s6Start : rebuiltStart;
    const size = study === "s6a" ? 100 : 50;
    for (const part of [0, 1]) {
      const first = start + part * size;
      const block = group.filter((w) => {
        const seed = Number.parseInt(w.fold, 10);
        return seed >= first && seed < first + size;
      });
      validate(block, study, first, first + size);
      const ref = measure(block, scoreFns.v5);
      const candidate = measure(block, selected);
      gate(study, "block" + (part + 1) + "_open90_v5", candidate.open90, "<", ref.open90);
      for (const [method, score] of methods) {
        const eq = coverage(block, score, study === "s6a" ? 22 : 38);
        blocks.push({
          study,
          part: part + 1,
          firstSeed: first,
          lastSeed: first + size - 1,
          method,
          ...aggregate(block, score),
          matchedOpen: eq.avgOpen,
        });
      }
    }
  }
  if (study === "s6a") {
    gate(study, "retain90", next.same90, ">=", 0.9 * legacy.same90);
    gate(study, "halve90", next.open90, "<=", 0.5 * legacy.open90);
  }
  if (main) {
    gate(study, "same90", next.same90, ">=", v3.same90);
    for (const k of ["v3", "v5"]) {
      gate(study, "open90_" + k, next.open90, "<", metrics[k].open90);
      gate(study, "fullAbove90_" + k, next.fullAbove90, "<=", metrics[k].fullAbove90);
      gate(study, "coverage_" + k, next.cover, "<", metrics[k].cover);
    }
    gate(study, "open85", next.open85, "<=", v3.open85);
    gate(study, "open95", next.open95, "<=", v3.open95);
    gate(study, "wiped10", next.wiped10, "<=", Math.max(0, v3.wiped10 - 1));
  }
  const transfer =
    study === "S1" || study === "S2" || (round >= 19 && (study === "S1_d6" || study === "S2_d6"));
  if (main || transfer || study === "builtin") gate(study, "low", next.low, "<=", legacy.low);
  if (transfer || study === "builtin") {
    gate(study, "retained", next.same90, ">=", 0.95 * legacy.same90);
    if (study === "builtin") {
      gate(study, "scored", next.same, "=", 140);
      gate(study, "open90_v3", next.open90, "<=", v3.open90);
    }
  }

  if (main) {
    for (const [method, prev] of methods) {
      if (method === current) continue;
      for (const [mode, values] of [
        ["same", positives],
        ["open", wrong],
        ["full", full],
      ] as const) {
        for (const cut of [85, 90, 95]) {
          const above = values.filter((s) => prev(s) >= cut);
          const added = values.filter((s) => prev(s) < cut && selected(s) >= cut).length;
          const removed = above.filter((s) => selected(s) < cut).length;
          const after = count(values.map(selected), cut);
          assert.equal(above.length + added - removed, after);
          transitions.push({
            study,
            method,
            mode,
            cut,
            before: above.length,
            after,
            added,
            removed,
            meanDropOnPreviousHigh: mean(above.map((s) => prev(s) - selected(s))),
          });
        }
      }
    }
    for (const [method, prev] of methods.filter(
      ([m]) =>
        m === "v3" ||
        m === "v5" ||
        (m === "v7" && round >= 19) ||
        (m === "v8" && round >= 20) ||
        (m === "v9" && round >= 21),
    )) {
      sensitivity.push(...pairedSensitivity(group, study, method, prev, selected));
    }
  }
  if (!main && !study.startsWith("subset") && !study.startsWith("old") && study !== "builtin") continue;
  for (const route of unique(group.map((w) => w.route))) {
    const routeRows = group.filter((w) => w.route === route);
    const pos = routeRows.flatMap((r) => (r.same?.scored ? [r.same] : []));
    const neg = routeRows.flatMap((r) => r.candidates.map((c) => c.open));
    const old = count(pos.map(scoreFns.legacy)),
      now = count(pos.map(selected));
    routes.push({
      study,
      route,
      n: pos.length,
      legacy: old,
      v3: count(pos.map(scoreFns.v3)),
      v5: count(pos.map(scoreFns.v5)),
      v6: count(pos.map(scoreFns.v6)),
      ...(round >= 18 ? { v7: count(pos.map(scoreFns.v7)) } : {}),
      ...(round >= 19 ? { v8: count(pos.map(scoreFns.v8)) } : {}),
      ...(round >= 20 ? { v9: count(pos.map(scoreFns.v9)) } : {}),
      ...(round === 21 ? { v10: now } : {}),
      lostHalfOrMore: +(old > 0 && 2 * now <= old),
      wiped10: +(old >= 10 && !now),
      wrongLegacy: count(neg.map(scoreFns.legacy)),
      wrongV3: count(neg.map(scoreFns.v3)),
      wrongV5: count(neg.map(scoreFns.v5)),
      wrongV6: count(neg.map(scoreFns.v6)),
      ...(round >= 18 ? { wrongV7: count(neg.map(scoreFns.v7)) } : {}),
      ...(round >= 19 ? { wrongV8: count(neg.map(scoreFns.v8)) } : {}),
      ...(round >= 20 ? { wrongV9: count(neg.map(scoreFns.v9)) } : {}),
      ...(round === 21 ? { wrongV10: count(neg.map(selected)) } : {}),
    });
  }
  if (study.startsWith("old")) continue;
  const top = group.flatMap((w) =>
    w.candidates
      .filter((c) => c.open.before >= 90)
      .map((c) => ({ pair: [identity(w.route), c.claim].sort().join(" | "), result: c.open })),
  );
  for (const pair of unique(top.map((s) => s.pair))) {
    const pos = top.filter((s) => s.pair === pair).map((s) => s.result);
    const neg = top.filter((s) => s.pair !== pair).map((s) => s.result);
    pairs.push({
      study,
      pair,
      legacy: pos.length,
      v3: count(pos.map(scoreFns.v3)),
      v5: count(pos.map(scoreFns.v5)),
      v6: count(pos.map(scoreFns.v6)),
      ...(round >= 18 ? { v7: count(pos.map(scoreFns.v7)) } : {}),
      ...(round >= 19 ? { v8: count(pos.map(scoreFns.v8)) } : {}),
      ...(round >= 20 ? { v9: count(pos.map(scoreFns.v9)) } : {}),
      ...(round === 21 ? { v10: count(pos.map(selected)) } : {}),
      [current + "_95"]: count(pos.map(selected), 95),
      peak: Math.max(...pos.map(selected)),
    });
    if (main)
      influence.push({
        study,
        excluded: pair,
        legacy: neg.length,
        v3: count(neg.map(scoreFns.v3)),
        v5: count(neg.map(scoreFns.v5)),
        v6: count(neg.map(scoreFns.v6)),
        ...(round >= 18 ? { v7: count(neg.map(scoreFns.v7)) } : {}),
        ...(round >= 19 ? { v8: count(neg.map(scoreFns.v8)) } : {}),
        ...(round >= 20 ? { v9: count(neg.map(scoreFns.v9)) } : {}),
        ...(round === 21 ? { v10: count(neg.map(selected)) } : {}),
      });
  }
  if (!main) continue;
  // Remove each additional term in isolation, keeping the same v5 output and queries.
  for (const omit of [
    "none",
    "spread",
    "repeat",
    "target",
    ...(round >= 18 ? ["contrast", "gapLimit"] : []),
    ...(round >= 19 ? ["recurrenceLimit"] : []),
    ...(round >= 20 ? ["languageLimit", "format"] : []),
    ...(round === 21 ? ["hexMismatch"] : []),
  ]) {
    const score = (s: Result) => {
      const { spread, repeat, gap, contrast, target6, before, channel, v5 } = s as Scores;
      const target = round === 17 ? (target6 ?? (s as Scores).target) : (s as Scores).target;
      if (spread == null || repeat == null || target == null) return v5;
      const { recurrence, difference, languageGap, formatGap, formatSpread } = s as Scores;
      const languageLimit = round < 20 || omit === "languageLimit" ? Infinity : 100 * languageGap!;
      const format = round < 20 || omit === "format" ? 0 : 500 * (formatGap! * formatSpread! - 0.05);
      const limit =
        round === 17 || omit === "gapLimit" ? Infinity : round >= 19 ? 40 * gap! - 5 : 20 * gap! - 1.5;
      const recurrenceLimit =
        round < 19 || omit === "recurrenceLimit" ? Infinity : 100 * (recurrence! + difference! - 0.42);
      const start = round === 20 ? 0.175 : round >= 19 ? 0.18 : round === 18 ? 0.185 : 0.183;
      const value = Math.max(
        0,
        omit === "spread" ? 0 : Math.min(250 * (spread - start), limit, recurrenceLimit, languageLimit),
        format,
        round < 21 || omit === "hexMismatch"
          ? 0
          : Math.min(3, 150 * ((s as Scores).hexMismatch! - 0.135)),
        omit === "contrast" || round === 17 ? 0 : 150 * contrast!,
        omit === "repeat" ? 0 : 120 * (repeat - (round === 17 ? 1 / 3 : round >= 20 ? 0.4 : 0.34)),
        omit === "target" ? 0 : before + channel - target,
      );
      const v = Math.min(
        v5,
        before - Math.min(6, Math.max(0, before + channel - 84), Math.round(value + 1e-9)),
      );
      if (omit === "none") assert.equal(v, selected(s));
      return v;
    };
    ablation.push({
      study,
      omit,
      same90: count(positives.map(score)),
      open90: count(wrong.map(score)),
      same95: count(positives.map(score), 95),
      open95: count(wrong.map(score), 95),
    });
  }
}
const self = readFileSync(join(dir, "identity.csv"), "utf8")
  .trim()
  .split("\n")
  .find((s) => s.startsWith('"standard60-' + current + '",'))!
  .split(",")
  .slice(1)
  .map(Number);
gate("self", "tested", self[0], "=", 194);
gate("self", "penalized", self[1], "=", 0);
gate("self", "reordered", self[2], "=", 0);
csv(dir, "summary", summary);
csv(dir, "checks", gates);
csv(dir, "paired", paired);
csv(dir, "coverage", cuts);
csv(dir, "routes", routes);
csv(dir, "thresholds", sweep);
csv(dir, "pairs", pairs);
csv(dir, "influence", influence);
csv(dir, "ablation", ablation);
csv(dir, "transitions", transitions);
csv(dir, "sensitivity", sensitivity);
csv(dir, "blocks", blocks);
console.table(
  summary
    .slice(0, 2 * methods.length)
    .map(({ study, method, same90, open90, open95, fullAbove90, wiped10 }) => ({
      study,
      method,
      same90,
      open90,
      open95,
      fullAbove90,
      wiped10,
    })),
);
const failed = gates.filter((g) => !g.pass);
console.log(gates.length, "numerical checks,", failed.length, "failures");
if (failed.length) console.table(failed);
// Failed development rounds remain reproducible. Never certify them by averaging away failures.
if (round === 19)
  assert.deepEqual(
    failed.map((x) => [x.study, x.check]),
    [
      ["rebuilt", "same90"],
      ["rebuilt", "fullAbove90_v3"],
      ["rebuilt", "wiped10"],
    ],
  );
if (round === 20)
  assert.deepEqual(
    failed.map((x) => [x.study, x.check]),
    [["s6a", "fullAbove90_v3"]],
  );
if ((round === 18 || round >= 21) && failed.length) process.exitCode = 1;
if (round === 17)
  assert.deepEqual(
    failed.map((x) => [x.study, x.check]),
    [
      ["s6a", "wiped10"],
      ["rebuilt", "wiped10"],
    ],
  );
