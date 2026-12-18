import assert from "node:assert/strict";
import { atCoverage } from "../analysis.js";
import { identity } from "../round9/panel.js";
import { csv } from "../round12/report.js";
import { groupByReference } from "../round13/report.js";
import { methods, type Method, type Scores } from "./calibration.js";
import type { Family, Observation, ReplayWindow } from "./collect.js";
import { competition, sides } from "./competition.js";
import { confusion } from "./confusion.js";
import { primary } from "./studies.js";

const cuts = [60, 75, 80, 85, 90, 95];
const families: Family[] = ["sameFamily", "otherFamily", "unknown"];

// The denominator includes proven sub-60 negatives, which have no individual
// stored score. Never use this summary for a lower cut or a negative mean.
export function crossings(values: Scores[], method: Method, cut: number, total: number) {
  assert(cut >= 60 && total >= values.length);
  let passed = 0, gained = 0, lost = 0, raised = 0;
  for (const s of values) {
    passed += Number(s[method] >= cut);
    gained += Number(s[method] >= cut && s.legacy < cut);
    lost += Number(s[method] < cut && s.legacy >= cut);
    raised += Number(s[method] > s.legacy);
  }
  return { total, passed, pct: total ? (100 * passed) / total : "", gained, lost, raised };
}

function perModel(rows: Observation[], study: string, resolve: (route: string) => string) {
  return [...groupByReference(rows, resolve)].flatMap(([id, { scores, rows: group }]) => {
    const wrong = group.flatMap((r) => r.candidates);
    return methods.map((method) => ({
      study, id, method, n: scores.length,
      low: scores.filter((r) => r.scores[method] < 60).length,
      same80: scores.filter((r) => r.scores[method] >= 80).length,
      same90: scores.filter((r) => r.scores[method] >= 90).length,
      raised: scores.filter((r) => r.scores[method] > r.scores.legacy).length,
      meanGain: scores.reduce((n, r) => n + r.scores[method] - r.scores.legacy, 0) / scores.length,
      newFull60: crossings(wrong.map((c) => c.full.scores), method, 60, wrong.length).gained,
      newOpen60: crossings(wrong.map((c) => c.open.scores), method, 60, wrong.length).gained,
      newOpen80: crossings(wrong.map((c) => c.open.scores), method, 80, wrong.length).gained,
    }));
  });
}

export function report(dir: string, blocks: Map<string, ReplayWindow[]>) {
  const table = [], summary = [], reasons = [], coverage = [], routes = [], references = [], pairs = [];
  const competitionStats = [], highClaims = [], matrix = [], ranked = [];
  for (const study of [...blocks.keys()].sort()) {
    const rows = blocks.get(study)!.sort((a, b) => a.fold.localeCompare(b.fold) || a.route.localeCompare(b.route));
    const distinctions = competition(study, rows);
    const risks = confusion(study, rows);
    competitionStats.push(...distinctions.summary);
    highClaims.push(...distinctions.cases);
    matrix.push(...risks.matrix);
    ranked.push(...risks.ranked);
    const positives = rows.map((r) => r.same.scores);
    const wrong = rows.flatMap((r) => r.candidates);
    const alternatives = rows.reduce((n, r) => n + Object.values(r.alternatives).reduce((a, b) => a + b, 0), 0);
    assert.equal(risks.matrix.reduce((n, cell) => n + cell.n, 0), alternatives);
    for (const side of sides) {
      const hits = risks.matrix.reduce((n, cell) => n + cell[`${side}90`], 0);
      assert.equal(hits, distinctions.cases.filter((c) => c.side === side).length);
    }
    const total = (family: Family) => rows.reduce((n, r) => n + r.alternatives[family], 0);
    const low = rows.filter((r) => r.same.scores.legacy < 60);
    const reasonsByKey = new Map<string, number>();
    for (const { same: s } of low) {
      const key = [s.verdict, s.reason, s.depth].join("|");
      reasonsByKey.set(key, (reasonsByKey.get(key) ?? 0) + 1);
    }
    for (const [key, n] of reasonsByKey) {
      const [verdict, reason, depth] = key.split("|");
      reasons.push({ study, verdict, reason, depth, n });
    }
    routes.push(...perModel(rows, study, (id) => id));
    references.push(...perModel(rows, study, identity));
    for (const method of methods) {
      for (const cut of cuts) {
        table.push({ study, method, cut, side: "same", family: "all", ...crossings(positives, method, cut, rows.length) });
        for (const side of sides) {
          table.push({ study, method, cut, side, family: "all", ...crossings(wrong.map((c) => c[side].scores), method, cut, alternatives) });
          for (const family of families) {
            const subset = wrong.filter((c) => c.family === family).map((c) => c[side].scores);
            table.push({ study, method, cut, side, family, ...crossings(subset, method, cut, total(family)) });
          }
        }
      }
      const margins = rows.flatMap((r) => r.candidates.filter((c) => c.full.scores[method] >= 90)
        .map((c) => c.full.scores[method] - r.same.scores[method]));
      const stat = (side: typeof sides[number], cut: number) => crossings(wrong.map((c) => c[side].scores), method, cut, alternatives);
      summary.push({
        study, method, n: rows.length, low: positives.filter((s) => s[method] < 60).length,
        same80: crossings(positives, method, 80, rows.length).passed, same90: crossings(positives, method, 90, rows.length).passed,
        alternatives, full60: stat("full", 60).passed, open60: stat("open", 60).passed,
        full80: stat("full", 80).passed, open80: stat("open", 80).passed,
        full90: stat("full", 90).passed, open90: stat("open", 90).passed,
        above90: margins.filter((v) => v > 0).length, ge6: margins.filter((v) => v >= 6).length, gt6: margins.filter((v) => v > 6).length,
      });
      const target = primary.find((p) => p.study === study)?.target;
      if (target) {
        const folds = [...new Set(rows.map((r) => r.fold))];
        let full = 0, open = 0, minCut = 100;
        for (const fold of folds) {
          const batch = rows.filter((r) => r.fold === fold);
          const { cut, count } = atCoverage(batch.map((r) => r.same.scores[method]), target);
          assert(cut >= 60);
          minCut = Math.min(cut, minCut);
          const candidates = batch.flatMap((r) => r.candidates);
          full += count(candidates.map((c) => c.full.scores[method]));
          open += count(candidates.map((c) => c.open.scores[method]));
        }
        coverage.push({ study, method, target, minCut, full: full / folds.length, open: open / folds.length });
      }
    }
    const raised = new Map<string, number>();
    for (const r of rows) for (const c of r.candidates) for (const side of sides) {
      const s = c[side].scores;
      for (const cut of cuts) if (s.legacy < cut && s.conditional >= cut) {
        const key = [side, cut, r.route, c.claim].join("|");
        raised.set(key, (raised.get(key) ?? 0) + 1);
      }
    }
    for (const [key, n] of raised) {
      const [side, cut, source, claim] = key.split("|");
      pairs.push({ study, side, cut, source, claim, n });
    }
  }
  csv(dir, "summary", summary);
  csv(dir, "thresholds", table);
  csv(dir, "low-reasons", reasons);
  csv(dir, "coverage", coverage);
  csv(dir, "routes", routes);
  csv(dir, "references", references);
  csv(dir, "raised-pairs", pairs);
  csv(dir, "competition", competitionStats);
  csv(dir, "high-claims", highClaims);
  csv(dir, "confusion-matrix", matrix);
  csv(dir, "confusion-ranked", ranked);
  console.table(summary);
}
