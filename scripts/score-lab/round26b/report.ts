import assert from "node:assert/strict";
import type { ProbeSample, VerificationReport } from "../../../src/core/index.js";
import type { Fold } from "../round10/data.js";
import { csv } from "../round12/report.js";
import { evaluator, methods, type Method } from "./candidate.js";

function empty() {
  return {
    total: 0, evaluated: 0, suspicious: 0, unsupported: 0, telemetry: 0, routing: 0, matched: 0,
    dispersionBelow60: 0, winnerDiffers: 0, above60: 0, gained60: 0, lost60: 0,
    raised: 0, lowered: 0, gained70: 0, lost70: 0, above75: 0, above90: 0,
  };
}
type Counts = ReturnType<typeof empty>;
export type RecordRow = Counts & { study: string; fold: string; route: string; side: string; method: Method };

// Keep only per-route counters; no raw reports, query text or pair matrices.
export function recorder(f: Fold) {
  const evaluate = evaluator(f.library);
  const groups = new Map<string, RecordRow[]>();
  function record(route: string, samples: ProbeSample[], side: string, r: VerificationReport) {
    const key = route + "|" + side;
    let group = groups.get(key);
    if (!group) {
      group = methods.map((method) => ({ study: f.study, fold: f.fold, route, side, method, ...empty() }));
      groups.set(key, group);
    }
    const { scores, winner, claim, telemetry, routing, evidence } = evaluate(samples, r);
    const b = r.scoreBreakdown!;
    const dispersion = b.adjustments.some((a) => a.code === "cap_excess_dispersion");
    const preCap = b.baseColorScore - b.channelPenaltyApplied;
    const crossed = dispersion && preCap >= 60 && scores.legacy < 60;
    for (const row of group) {
      const score = scores[row.method];
      assert(score === scores.legacy || (r.verdict === "suspicious" && score <= 74));
      if (side === "far_third_telemetry") assert.equal(score, scores.legacy);
      row.total++;
      row.evaluated++;
      row.suspicious += Number(r.verdict === "suspicious");
      row.unsupported += Number(r.verdict === "suspicious" && !evidence);
      row.telemetry += +telemetry;
      row.routing += +routing;
      row.matched += Number(r.verdict === "match");
      row.dispersionBelow60 += +crossed;
      row.winnerDiffers += Number(crossed && winner !== claim);
      row.above60 += Number(score >= 60);
      row.gained60 += Number(scores.legacy < 60 && score >= 60);
      row.lost60 += Number(scores.legacy >= 60 && score < 60);
      row.raised += Number(score > scores.legacy);
      row.lowered += Number(score < scores.legacy);
      row.gained70 += Number(scores.legacy < 70 && score >= 70);
      row.lost70 += Number(scores.legacy >= 70 && score < 70);
      row.above75 += Number(score >= 75);
      row.above90 += Number(score >= 90);
    }
  }
  function results() {
    // Every pruned wrong claim has a mismatch ceiling below 60. Include its
    // exposure, not an invented numeric score or a fabricated telemetry flag.
    for (const route of f.queries.keys()) for (const side of ["full", "open"]) {
      const key = route + "|" + side;
      const group = groups.get(key) ?? methods.map((method) => ({ study: f.study, fold: f.fold, route, side, method, ...empty() }));
      for (const row of group) {
        assert(row.evaluated <= f.library.modelCount - 1);
        row.total = f.library.modelCount - 1;
      }
      groups.set(key, group);
    }
    return [...groups.values()].flat();
  }
  return { record, results };
}

function aggregate(records: RecordRow[], group: "study" | "route" | "fold") {
  const groups = new Map<string, Counts & { study: string; slot: string; side: string; method: Method }>();
  const keys = Object.keys(empty()) as (keyof Counts)[];
  for (const r of records) {
    const slot = group === "study" ? "all" : r[group];
    const key = [r.study, slot, r.side, r.method].join("|");
    let target = groups.get(key);
    if (!target) {
      target = { study: r.study, slot, side: r.side, method: r.method, ...empty() };
      groups.set(key, target);
    }
    for (const k of keys) target[k] += r[k];
  }
  return [...groups.values()].map((r) => ({ ...r, below60: r.total - r.above60,
    net60: r.gained60 - r.lost60, passPct: 100 * r.above60 / r.total }));
}

export function dispersionReport(dir: string, records: RecordRow[]) {
  records.sort((a, b) => a.study.localeCompare(b.study) || a.side.localeCompare(b.side) || a.fold.localeCompare(b.fold) ||
    a.route.localeCompare(b.route) || methods.indexOf(a.method) - methods.indexOf(b.method));
  const summary = aggregate(records, "study");
  for (const r of summary) {
    const legacy = summary.find((x) => x.study === r.study && x.side === r.side && x.method === "legacy")!;
    assert.equal(r.above60 - legacy.above60, r.net60);
    assert.equal(r.above75, legacy.above75);
    assert.equal(r.above90, legacy.above90);
  }
  csv(dir, "summary", summary);
  csv(dir, "routes", aggregate(records, "route"));
  csv(dir, "folds", aggregate(records, "fold"));
  console.table(summary.filter((r) => ["s6a", "rebuilt"].includes(r.study) && ["same", "full", "open"].includes(r.side))
    .map(({ study, side, method, total, below60, gained60, lost60, net60 }) => ({ study, side, method, total, below60, gained60, lost60, net60 })));
}
