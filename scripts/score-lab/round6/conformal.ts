import assert from "node:assert/strict";
import { sha } from "../datasets.js";
import type { Variant } from "./bayes.js";

export const methods = ["raw", "separate", "family", "channel", "margin", "veto"] as const;
export type Method = Variant | "raw" | "margin" | "veto";
export type Support = Record<Method, number>;
export interface Candidate {
  id: string;
  group: string;
  evidence: Support;
  display: number;
}
export interface Trial {
  source: string;
  group: string;
  full: Candidate[];
  open: Candidate[];
}

export function splitSources(trials: Trial[], grouped: boolean) {
  const groups = new Map<string, Trial[]>();
  for (const r of trials) {
    const key = grouped ? r.group : r.source;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const sorted = [...groups].sort(
    ([a, x], [b, y]) => y.length - x.length || sha(a).localeCompare(sha(b)),
  );
  const halves: [Trial[], Trial[]] = [[], []];
  for (const [, batch] of sorted) {
    const i = halves[0].length <= halves[1].length ? 0 : 1;
    halves[i].push(...batch);
  }
  assert(halves.every((xs) => xs.length > 0));
  return halves;
}

export interface Calibration {
  correct: number[];
  absentMax: number[];
}
export function calibrateSets(rows: Trial[], method: Method): Calibration {
  assert(
    rows.length && new Set(rows.map((r) => r.source)).size === rows.length,
    "One calibration unit per ID",
  );
  const correct = [],
    absentMax = [];
  for (const t of rows) {
    const truth = t.full.find((c) => c.id === t.source);
    assert(truth && t.open.length && !t.open.some((c) => c.id === t.source));
    correct.push(truth.evidence[method]);
    absentMax.push(Math.max(...t.open.map((c) => c.evidence[method])));
  }
  assert([...correct, ...absentMax].every(Number.isFinite));
  return { correct, absentMax };
}

// Larger scores support the claim. Use inclusive tails and strict p > alpha
// for the candidate set. The second test controls the maximum over the
// gallery on missing-source controls, not the mean of all negative pairs.
export function predict<M extends Method, C extends { evidence: Record<M, number> }>(
  candidates: C[],
  method: M,
  cal: Calibration,
  alpha: number,
) {
  assert(
    alpha > 0 && alpha < 1 && cal.correct.length > 0 && cal.correct.length === cal.absentMax.length,
  );
  assert(candidates.length && candidates.every((c) => Number.isFinite(c.evidence[method])));
  const n = cal.correct.length;
  const top = Math.max(...candidates.map((c) => c.evidence[method]));
  const members = candidates.filter((c) => {
    const s = c.evidence[method];
    return (1 + cal.correct.filter((v) => v <= s).length) / (n + 1) > alpha;
  });
  const openP = (1 + cal.absentMax.filter((v) => v >= top).length) / (n + 1);
  const single = members.length === 1 ? members[0] : null;
  return { members, openP, single, guarded: openP <= alpha ? single : null };
}

// Numerical high-score withholding only. Uncertain scores aren't relabelled
// as evidence for a different source or silently assigned a low score.
export function evaluate(trial: Trial, method: Method, cal: Calibration, alpha: number) {
  const full = predict(trial.full, method, cal, alpha),
    open = predict(trial.open, method, cal, alpha);
  const same = trial.full.find((c) => c.id === trial.source)!;
  const wrong = trial.full.filter((c) => c !== same);
  const covered = full.members.includes(same);
  const counts = {
    n: 1,
    covered: +covered,
    empty: +(full.members.length === 0),
    multi: +(full.members.length > 1),
    totalSize: full.members.length,
    onlyFamily: +(full.members.length > 1 && full.members.every((c) => c.group === trial.group)),
    rightOne: +(full.single === same),
    wrongOne: +(!!full.single && !covered),
    rightGuard: +(full.guarded === same),
    wrongGuard: +(!!full.guarded && !covered),
    absentEmpty: +(open.members.length === 0),
    absentOne: +!!open.single,
    absentGuard: +!!open.guarded,
  };
  const high: Record<string, number> = {};
  for (const cut of [80, 90]) {
    for (const [name, c, o] of [
      ["all", null, null],
      ["single", full.single, open.single],
      ["guard", full.guarded, open.guarded],
    ] as const) {
      const allow = (x: Candidate, selected: Candidate | null) =>
        x.display >= cut && (name === "all" || x === selected);
      high[name + "Same" + cut] = +allow(same, c);
      high[name + "Wrong" + cut] = wrong.filter((x) => allow(x, c)).length;
      high[name + "Absent" + cut] = trial.open.filter((x) => allow(x, o)).length;
      high[name + "Held" + cut] = +(same.display >= cut && !allow(same, c));
      high[name + "Sibling" + cut] = trial.open.filter(
        (x) => x.group === trial.group && allow(x, o),
      ).length;
    }
  }
  return { counts: { ...counts, ...high }, full, open };
}
