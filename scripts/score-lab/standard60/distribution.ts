import assert from "node:assert/strict";
import { type Window } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { type Scores } from "./compare.js";
import { dir, read, round, schedule } from "./data.js";

// Count where previously high scores land. Keep a fixed set of windows:
// the reference version is chosen before comparing with the candidate.
const current =
  round === 21 ? "v10" : round === 20 ? "v9" : round === 19 ? "v8" : round === 18 ? "v7" : "v6";
type RecordRow = Record<string, number | string>;
const moves: RecordRow[] = [];
const directions: RecordRow[] = [];
const routeScores: RecordRow[] = [];
const average = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a: number[]) => {
  const x = a.slice().sort((a, b) => a - b);
  return (x[Math.floor((x.length - 1) / 2)] + x[Math.floor(x.length / 2)]) / 2;
};
for (const study of ["s6a", "rebuilt"]) {
  const rows = schedule.filter((x) => x.study === study).flatMap((s) => read(s.id));
  const grouped = new Map<string, Window[]>();
  const byPair = new Map<string, { correct: Scores; wrong: Scores; full: Scores; fold: string }[]>();
  const entries: Record<string, Scores[]> = { same: [], open: [], full: [] };
  for (const w of rows) {
    assert(w.same?.scored);
    const correct = w.same as Scores;
    if (!grouped.has(w.route)) grouped.set(w.route, []);
    grouped.get(w.route)!.push(w);
    entries.same.push(correct);
    for (const c of w.candidates) {
      const wrong = c.open as Scores,
        full = c.full as Scores;
      entries.open.push(wrong);
      entries.full.push(full);
      if (wrong.v5 < 90 && full.v5 < 90) continue;
      const key = w.route + "|" + c.claim;
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key)!.push({ correct, wrong, full, fold: w.fold });
    }
  }
  for (const [mode, cases] of Object.entries(entries)) {
    const high = cases.filter((s) => s.v5 >= 90);
    const fallen = high.filter((s) => s[current] < 90);
    for (let end = 84; end <= 100; end++) {
      const bucket = high.filter((s) => s[current] === end);
      moves.push({
        study,
        mode,
        v5High: high.length,
        below90: fallen.length,
        newScore: end,
        count: bucket.length,
        dropTotal: bucket.reduce((s, r) => s + r.v5 - end, 0),
      });
    }
    assert(high.every((s) => s[current] >= 84 && s[current] <= s.v5));
  }
  for (const [route, group] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
    const pos = group.map((s) => s.same as Scores);
    const losses = pos.map((s) => s.v5 - s[current]);
    routeScores.push({
      study,
      route,
      n: pos.length,
      median5: median(pos.map((s) => s.v5)),
      medianNew: median(pos.map((s) => s[current])),
      changed: losses.filter((v) => v > 0).length,
      meanDrop: average(losses),
      maxDrop: Math.max(...losses),
      highLost: pos.filter((s) => s.v5 >= 90 && s[current] < 90).length,
      below60: pos.filter((s) => s[current] < 60).length,
      anyHigherWrong: group.filter((w) =>
        w.candidates.some((c) => {
          const f = c.full as Scores;
          return f[current] >= 90 && f[current] > (w.same as Scores)[current];
        }),
      ).length,
    });
  }
  for (const [key, values] of [...byPair].sort(([a], [b]) => a.localeCompare(b))) {
    const [route, claim] = key.split("|");
    const below = values.filter(({ wrong }) => wrong.v5 >= 90 && wrong[current] < 90);
    const kept = values.filter(({ wrong }) => wrong[current] >= 90);
    const misses = values.filter(
      ({ full, correct }) => full[current] >= 90 && full[current] > correct[current],
    );
    const witness = misses
      .slice()
      .sort(
        (a, b) =>
          b.full[current] - b.correct[current] - (a.full[current] - a.correct[current]) ||
          a.fold.localeCompare(b.fold),
      )[0];
    directions.push({
      study,
      route,
      claim,
      open90V5: below.length + kept.length,
      open90New: kept.length,
      openPeakNew: kept.length ? Math.max(...kept.map((v) => v.wrong[current])) : "",
      fullAbove90V5: values.filter(({ full, correct }) => full.v5 >= 90 && full.v5 > correct.v5).length,
      fullAbove90New: misses.length,
      exampleFold: witness?.fold ?? "",
      fullCorrect: witness?.correct[current] ?? "",
      fullWrong: witness?.full[current] ?? "",
    });
  }
}
csv(dir, "score-moves", moves);
csv(dir, "directional-pairs", directions);
csv(dir, "route-scores", routeScores);
