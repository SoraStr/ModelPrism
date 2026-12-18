import assert from "node:assert/strict";
import { groupSamplesByCell, summarizeReferenceCell } from "../../../src/core/index.js";
import { identity } from "../round9/panel.js";
import { asWindow, resample, type Result } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { scoreCandidate as scoreV9 } from "../round20/candidate.js";
import { diagnose, scoreCandidate as scoreV10 } from "../round21/candidate.js";
import type { Scores } from "./compare.js";
import { dir, round, read, schedule, s6Routes, rebuilt } from "./data.js";

assert([20, 21].includes(round));
const scoreCandidate = round === 20 ? scoreV9 : scoreV10;
// Isolate the selected additional checks. Keep the actual 60-call base, v5 evidence and
// original coverage fixed. The masks are not alternative product schedules.
const variants = ["all", "withoutRandom", "onlyRandom", "v5"] as const;
const table = [];
for (const study of ["s6a", "rebuilt"]) {
  const totals = new Map<string, number[]>();
  const collect = (
    group: string,
    result: Result,
    query: ReturnType<typeof groupSamplesByCell>,
    ref: ReturnType<typeof groupSamplesByCell>,
  ) => {
    const s = result as Scores;
    if (s.v5 < 90) return;
    const d = diagnose(query, ref);
    const subset = (random: boolean) =>
      Object.fromEntries(Object.entries(query).filter(([k]) => k.includes("_random|") === random));
    const fields = [d, diagnose(subset(false), ref), diagnose(subset(true), ref)];
    const scores = fields.map((diagnostic) =>
      s.paired != null
        ? scoreCandidate(s.before, s.channel, {
            ...diagnostic,
            paired: d.paired,
            ceiling: d.ceiling,
            normZ: d.normZ,
          })
        : s.before,
    );
    assert.equal(scores[0], round === 20 ? s.v9 : s.v10);
    scores.push(s.v5);
    for (const cut of [90, 95]) {
      const id = group + "-" + cut;
      const counts = totals.get(id) ?? Array(variants.length).fill(0);
      scores.forEach((score, j) => (counts[j] += Number(score >= cut)));
      totals.set(id, counts);
    }
  };
  for (const { id, start, end } of schedule.filter((x) => x.study === study)) {
    const rows = new Map(read(id).map((w) => [w.fold + "|" + w.route, w]));
    for (const f of resample(study === "s6a" ? s6Routes : rebuilt, start, end)) {
      const refs = new Map(
        f.library.models.map((m) => [
          m.id,
          Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])),
        ]),
      );
      for (const [route, samples] of f.queries) {
        const k = f.fold + "|" + route;
        const w = rows.get(k)!;
        rows.delete(k);
        if ((w.same as Scores).v5 < 90 && w.candidates.every((c) => (c.open as Scores).v5 < 90))
          continue;
        const q = groupSamplesByCell(asWindow(samples));
        collect("same", w.same!, q, refs.get(identity(route))!);
        for (const c of w.candidates) collect("open", c.open, q, refs.get(c.claim)!);
      }
    }
    assert.equal(rows.size, 0);
  }
  for (const [label, counts] of totals) {
    const [group, cut] = label.split("-");
    table.push({
      study,
      group,
      cut: Number(cut),
      ...Object.fromEntries(variants.map((name, i) => [name, counts[i]])),
    });
  }
}
csv(dir, "topics", table);
console.table(table);
