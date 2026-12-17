import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import {
  samplesToReferenceModel,
  type ReferenceLibraryData,
  type ThresholdsData,
  type VerificationReport,
  type ReferenceModel,
  type ProbeSample,
} from "../../../src/core/index.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadGateways, partition } from "../partition.js";
import { type Corpus, key, masked, sha } from "../datasets.js";
import { deploymentPairs } from "../round6/transfer.js";
import { panel, withoutSource, upperScore } from "../round9/panel.js";
import { standard } from "../round10/data.js";
import { compact } from "../round10/collect.js";
import { adjust, compare, describe, query, reference, type Background } from "../round10/metric.js";

export function diagnostic(r: VerificationReport) {
  const b = r.scoreBreakdown;
  assert(b && r.claimedModelResolved);
  return {
    score: r.matchScore,
    base: b.baseColorScore,
    verdict: r.verdict,
    top: +(r.topCandidate?.modelId === r.claimedModelResolved.modelId),
    confirmed: +!!r.attributionConfirmed,
    cap:
      b.adjustments
        .filter((a) => a.cap != null)
        .map((a) => a.code)
        .join("+") || "none",
    effective: b.effectiveCap ?? -1,
  };
}

export function* designs() {
  for (const start of [1, 4])
    for (const q of [0, 1, 2]) {
      const later = 5 - start;
      const [a, b] = [0, 1, 2].filter((n) => n !== q);
      const claims: [string, number[][]][] = [
        ["one3", [[a, start]]],
        ["one3", [[b, start]]],
        [
          "one6",
          [
            [a, start],
            [a, later],
          ],
        ],
        [
          "one6",
          [
            [b, start],
            [b, later],
          ],
        ],
        [
          "two3",
          [
            [a, start],
            [b, start],
          ],
        ],
        [
          "two6",
          [
            [a, start],
            [a, later],
            [b, start],
            [b, later],
          ],
        ],
        ["local3", [[q, later]]],
      ];
      for (const [plan, refs] of claims) yield { plan, start, q, refs };
    }
}

export function combine(blocks: ProbeSample[][], held: ProbeSample[]) {
  const selected = blocks.flat();
  assert.equal(new Set(selected).size, selected.length);
  assert(!held.some((r) => selected.includes(r)), "Query appears in reference");
  for (const block of [...blocks, held]) {
    assert.equal(block.length, 60);
    assert.equal(new Set(block.map(key)).size, 60);
  }
  return selected;
}

function setup(root: string, hashes: Record<string, string>) {
  // deploymentPairs reuses the same masked observation objects in each
  // ordered comparison. Address each original block exactly once.
  const blocks = new Map<string, Corpus>();
  for (const f of deploymentPairs(root, hashes)) {
    const [start, i, j] = f.fold.split("-");
    if (f.budget === 60 && +j === (+i + 1) % 3) blocks.set([i, start].join("-"), f.refs);
  }
  assert.equal(blocks.size, 6);
  return (slot: number, start: number) => blocks.get([slot, start].join("-"))!;
}

// Secondary check: rotate over the earlier CF sample, later CF sample and
// later OR sample. This mixes changes in channel and date, unlike S2.
function dates(root: string, hashes: Record<string, string>) {
  const { cf, or } = loadGateways(root, hashes);
  const lookup: { paired_cf_id: string; model: string }[] = JSON.parse(
    readFileSync(
      join(root, "extensions/live_validation_20261111/configs/targets.s1_or_crossgateway.json"),
      "utf8",
    ),
  ).targets;
  const ids = new Map(lookup.map((t) => [t.paired_cf_id, t.model]));
  const early: Corpus = new Map();
  for (const name of ["exp_40u15r", "exp_heldout_confirm"]) {
    const bytes = readFileSync(join(root, "data", name + ".jsonl"));
    assert.equal(hashes[name], sha(bytes));
    for (const line of bytes.toString().trim().split("\n")) {
      const row: ProbeSample = JSON.parse(line);
      const id = ids.get(row.target_id!);
      if (!id || !["en", "zh"].includes(row.lang) || row.temperature !== 1 || row.rep > 6) continue;
      const rows = early.get(id) ?? [];
      rows.push(masked(row));
      early.set(id, rows);
    }
  }
  const groups = [early, cf, or];
  for (const [id, rows] of early) {
    const calls = new Set(rows.map((r) => r.timestamp_utc + "|" + key(r)));
    assert(!cf.get(id)!.some((r) => calls.has(r.timestamp_utc + "|" + key(r))));
    assert(!or.get(id)!.some((r) => calls.has(r.timestamp_utc + "|" + key(r))));
  }
  assert.equal(early.size, 14);
  return (slot: number, start: number): Corpus =>
    new Map(
      [...groups[slot]].map(([id, rows]) => [
        id,
        partition(rows, [start, start + 1, start + 2], 60).ref,
      ]),
    );
}

export async function depth(
  root: string,
  hashes: Record<string, string>,
  routes: Corpus,
  thresholds: ThresholdsData,
  bg: Background,
  cutoff: number,
) {
  const deploy = setup(root, hashes);
  const across = dates(root, hashes);
  const extra = new Map<number, ReferenceModel[]>();
  for (const start of [1, 4])
    extra.set(start, panel(routes, [start, start + 1, start + 2], standard).library.models);
  const rows = [];
  for (const [study, get] of [
    ["S2", deploy],
    ["dates", across],
  ] as const)
    for (const { plan, q, start, refs } of designs()) {
      const queries = get(q, start);
      const refsBySlot = refs.map(([i, s]) => get(i, s));
      const core = [...queries.keys()].map((id) => {
        const blocks = refsBySlot.map((g) => g.get(id)!);
        return samplesToReferenceModel(combine(blocks, queries.get(id)!), { id, isCustom: false });
      });
      for (const size of study === "S2" ? [6, 76] : [14]) {
        const models = size === core.length ? core : [...core, ...extra.get(start)!];
        assert.equal(new Set(models.map((m) => m.id)).size, size);
        const vectors = new Map(models.map((m) => [m.id, describe(reference(m), bg)]));
        const library: ReferenceLibraryData = {
          models,
          modelCount: size,
          version: "depth",
          protocol: "rgb100",
          generatedAt: "",
        };
        for (const [route, samples] of queries) {
          assert.equal(samples.length, 60);
          const opts = { samples, thresholds, stage: "stage1" as const, plannedCalls: 60 };
          const report = await verifyLegacy({
            ...opts,
            library,
            claimedModel: route,
            topK: size,
          });
          assert.equal(report.claimedModelResolved?.modelId, route);
          assert.equal(report.topCandidates.length, size);
          const base = diagnostic(report);
          const qv = describe(query(samples), bg);
          const evidence = compare(vectors.get(route)!, qv, bg);
          const bounded = adjust(compact(report), evidence, cutoff);
          const removed = withoutSource(library, route);
          const high = [];
          for (const candidate of report.topCandidates) {
            const claim = candidate.modelId;
            if (claim === route) continue;
            // Directly evaluate all five S2 alternatives, even far below 80.
            // For the additional 70 dense references, the round 9 score bound
            // screens only pairs unable to reach 80 in either condition.
            if (
              !queries.has(claim) &&
              report.thresholdUsed.metric === "u_reg_clipped" &&
              upperScore(candidate, thresholds) < 80
            )
              continue;
            const full = await verifyLegacy({ ...opts, library, claimedModel: claim });
            const open = await verifyLegacy({ ...opts, library: removed, claimedModel: claim });
            assert.equal(full.claimedModelResolved?.modelId, claim);
            assert.equal(open.claimedModelResolved?.modelId, claim);
            const metrics = compare(vectors.get(claim)!, qv, bg);
            high.push({
              claim,
              full: full.matchScore,
              open: open.matchScore,
              tenFull: adjust(compact(full), metrics, cutoff),
              tenOpen: adjust(compact(open), metrics, cutoff),
              core: queries.has(claim),
            });
          }
          rows.push({
            study,
            size,
            plan,
            route,
            querySlot: q,
            start,
            refSlot: refs[0][0],
            ...base,
            bounded,
            high,
          });
        }
      }
    }
  return rows;
}
export type Depth = Awaited<ReturnType<typeof depth>>;
