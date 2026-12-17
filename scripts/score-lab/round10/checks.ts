import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import {
  resolveReferenceModel,
  type ReferenceLibraryData,
  type ThresholdsData,
  type ProbeSample,
  type VerificationReport,
} from "../../../src/core/index.js";
import { archives } from "../archive.js";
import { key, reparse, type Corpus } from "../datasets.js";
import { partition } from "../partition.js";
import { tasks } from "../selection.js";
import { identity, upperScore } from "../round9/panel.js";
import { compact } from "./collect.js";
import { incomplete } from "./data.js";
import { adjust, compare, describe, query, reference, type Background } from "./metric.js";

export function rescore(
  report: VerificationReport,
  samples: ProbeSample[],
  library: ReferenceLibraryData,
  bg: Background,
  cutoff: number,
) {
  const before = compact(report);
  const claim = report.claimedModelResolved;
  const current = before.score;
  if (!before.eligible || !claim || !isStandard(samples))
    return { current, bounded: current, plusTwo: current, plusOne: current, downOnly: current };
  const ref = library.models.find((m) => m.id === claim.modelId);
  assert(ref);
  const evidence = compare(
    describe(reference(ref, claim.reasoningProfile === "cot_low"), bg),
    describe(query(samples), bg),
    bg,
  );
  return {
    current,
    bounded: adjust(before, evidence, cutoff),
    plusTwo: adjust(before, evidence, cutoff, "plusTwo"),
    plusOne: adjust(before, evidence, cutoff, "plusOne"),
    downOnly: adjust(before, evidence, cutoff, "downOnly"),
  };
}

export function isStandard(samples: ProbeSample[]) {
  return (
    samples.length === 60 &&
    samples.every(
      (s) =>
        (s.temperature ?? 1) === 1 &&
        (s.lang === "en" || s.lang === "zh") &&
        tasks.some((t) => t === s.task_id) &&
        [1, 2, 3].includes(s.rep),
    ) &&
    new Set(samples.map(key)).size === 60
  );
}

export async function historical(
  dir: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  bg: Background,
  cutoff: number,
) {
  const { inventory, cases } = archives(dir);
  const results = [];
  for (const { id, payload } of cases) {
    const old = payload.report!;
    const samples = payload
      .samples!.filter(
        (s) =>
          (s.temperature ?? 1) === 1 &&
          ["en", "zh"].includes(s.lang) &&
          tasks.some((t) => t === s.task_id) &&
          [1, 2, 3].includes(s.rep),
      )
      .map(reparse);
    if (
      old.modelBinding?.claimedModelId === null ||
      !isStandard(samples) ||
      !resolveReferenceModel(library, old.claimedModelInput ?? "")
    )
      continue;
    const r = await verifyLegacy({
      samples,
      library,
      thresholds,
      claimedModel: old.claimedModelInput,
      plannedCalls: 60,
      stage: "stage1",
    });
    results.push({ id, verdict: r.verdict, ...rescore(r, samples, library, bg, cutoff) });
  }
  return { files: inventory.files, cases: cases.length, digest: inventory.digest, results };
}

// Discard both API aliases and enrolled hosts when the true route is absent.
export function excludeIdentity(library: ReferenceLibraryData, route: string) {
  let reduced = library;
  // Removing one exact match can uncover a previously shadowed alias.
  for (;;) {
    const hit = resolveReferenceModel(reduced, route);
    if (!hit) return reduced;
    const id = identity(hit.agentEnrollment?.baseModelId ?? hit.id);
    const models = reduced.models.filter(
      (m) => identity(m.agentEnrollment?.baseModelId ?? m.id) !== id,
    );
    assert(models.length < reduced.models.length);
    reduced = { ...library, models, modelCount: models.length };
  }
}

export async function pressure(
  complete: Corpus,
  raw: Corpus,
  lib: ReferenceLibraryData,
  thresholds: ThresholdsData,
  bg: Background,
  cutoff: number,
) {
  const rows: Awaited<ReturnType<typeof measure>>[] = [];
  async function measure(
    study: string,
    route: string,
    fold: string,
    samples: ProbeSample[],
    library: ReferenceLibraryData,
  ) {
    assert.equal(samples.length, 60);
    const opts = { samples, library, thresholds, plannedCalls: 60, stage: "stage1" as const };
    const blind = await verifyLegacy({
      ...opts,
      claimedModel: "",
      permutations: 0,
      topK: library.models.length,
    });
    const row = {
      study,
      route,
      fold,
      valid: blind.queryStats.validResponses,
      scored: 0,
      current80: 0,
      bounded80: 0,
      current90: 0,
      bounded90: 0,
      added90: 0,
      lost90: 0,
    };
    const window = samples.map((s) => ({ ...s, rep: 1 + ((s.rep - 1) % 3) }));
    assert(isStandard(window));
    // Published references may contain some of the same observations.
    // Keep these same-label diagnostics separate from split-reference evaluation.
    const claim = study === "builtin" ? resolveReferenceModel(lib, route) : null;
    const same = claim
      ? rescore(
          await verifyLegacy({ ...opts, library: lib, claimedModel: claim.id }),
          window,
          lib,
          bg,
          cutoff,
        )
      : null;
    const high = [];
    for (const c of blind.topCandidates) {
      if (c.agentEnrollment) continue;
      row.scored++;
      // The query only has three repeats. If U is unavailable, use the
      // verifier directly. Below an upper bound of 80 the base is at most
      // 76 and the experimental correction cannot apply.
      if (blind.thresholdUsed.metric === "u_reg_clipped" && upperScore(c, thresholds) < 80)
        continue;
      const r = await verifyLegacy({ ...opts, claimedModel: c.modelId });
      assert.equal(r.claimedModelResolved?.modelId, c.modelId);
      const scores = rescore(r, window, library, bg, cutoff);
      const { current: old, bounded: next } = scores;
      if (old >= 87) high.push({ claim: c.modelId, ...scores });
      row.current80 += +(old >= 80);
      row.bounded80 += +(next >= 80);
      row.current90 += +(old >= 90);
      row.bounded90 += +(next >= 90);
      row.added90 += +(old < 90 && next >= 90);
      row.lost90 += +(old >= 90 && next < 90);
    }
    return { ...row, high, same };
  }
  for (const f of incomplete(complete, raw))
    for (const [route, samples] of f.queries)
      rows.push(await measure(f.study, route, f.fold, samples, f.library));
  for (const [route, samples] of complete) {
    const gallery = excludeIdentity(lib, route);
    for (const picks of [
      [1, 2, 3],
      [4, 5, 6],
    ])
      rows.push(
        await measure("builtin", route, picks.join(""), partition(samples, picks, 60).ref, gallery),
      );
  }
  return rows;
}
