import { verifyLegacy } from "../legacy.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import {
  isSameBaseModelPair,
  resolveReferenceModel,
  type ReferenceLibraryData,
  type ProbeSample,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { archives } from "../archive.js";
import { masked, sha, reparse, key, windowOf, type Corpus } from "../datasets.js";
import { absolute } from "../features.js";
import { tasks } from "../selection.js";
import { calibrateSets, predict, type Trial } from "./conformal.js";

// S2 supplies three target deployments per label. Rotate through every
// ordered pair, never reusing the reference provider as the query provider.
export function deploymentPairs(root: string, hashes: Record<string, string>) {
  const file = "live_validation_20261111/data/s2_multiprovider.jsonl";
  const bytes = readFileSync(join(root, "extensions", file));
  hashes[file] = sha(bytes);
  const deployments = new Map<string, Map<string, ProbeSample[]>>();
  for (const line of bytes.toString().trim().split("\n")) {
    const row: ProbeSample = JSON.parse(line);
    assert(row.claimed_model && row.target_id && row.temperature === 1);
    const group = deployments.get(row.claimed_model) ?? new Map<string, ProbeSample[]>();
    const rows = group.get(row.target_id) ?? [];
    rows.push(masked(row));
    group.set(row.target_id, rows);
    deployments.set(row.claimed_model, group);
  }
  assert.equal(deployments.size, 6);
  const bySlot: Corpus[] = [new Map(), new Map(), new Map()];
  for (const [id, batches] of deployments) {
    assert.equal(batches.size, 3);
    [...batches.keys()].sort().forEach((k, i) => bySlot[i].set(id, batches.get(k)!));
  }
  const windows = [];
  for (const budget of [30, 60] as const)
    for (const start of [1, 4]) {
      const data = bySlot.map(
        (slot) => new Map([...slot.keys()].map((id) => [id, windowOf(slot, id, start, budget)])),
      );
      for (const [i, refs] of data.entries())
        for (const [j, queries] of data.entries()) {
          if (i !== j) windows.push({ budget, fold: [start, i, j].join("-"), refs, queries });
        }
    }
  return windows;
}

// Transfer diagnostic only. Budgets, available references and CoT selection
// differ from S5c. Never add these unlabelled reports to calibration.
export async function replayUnknown(
  root: string,
  lib: ReferenceLibraryData,
  thresholds: ThresholdsData,
  fixed: Trial[],
) {
  const { cases, inventory } = archives(root);
  const cal = calibrateSets(fixed, "raw");
  const results = [],
    skipped = [];
  for (const { id, payload } of cases) {
    const report = payload.report!;
    const claim =
      report.modelBinding?.claimedModelId === null
        ? null
        : resolveReferenceModel(lib, report.claimedModelInput);
    const samples = payload
      .samples!.filter(
        (s) =>
          s.temperature === 1 &&
          s.rep >= 1 &&
          s.rep <= 3 &&
          (s.lang === "en" || s.lang === "zh") &&
          tasks.some((t) => s.task_id === t),
      )
      .map(reparse);
    if (!claim || samples.length !== 60 || new Set(samples.map(key)).size !== 60) {
      skipped.push(id);
      continue;
    }
    for (const budget of [30, 60]) {
      const query = samples.filter((s) => budget === 60 || s.lang === "en");
      const candidates = [];
      for (const m of lib.models) {
        if (m.id !== claim.id && isSameBaseModelPair(claim, m)) continue;
        const r = await verifyLegacy({
          library: { ...lib, models: [m], modelCount: 1 },
          thresholds,
          samples: query,
          claimedModel: m.id,
          permutations: 0,
          stage: "stage1",
          plannedCalls: budget,
        });
        const raw = absolute(r);
        if (raw != null) candidates.push({ id: m.id, group: m.family, evidence: { raw } });
      }
      if (!candidates.some((c) => c.id === claim.id)) {
        skipped.push(id + "-" + budget);
        continue;
      }
      const r = predict(candidates, "raw", cal, 0.1);
      results.push({
        id,
        budget,
        valid: query.filter((s) => s.parsed.status === "valid").length,
        eligible: candidates.length,
        members: r.members.length,
        includesClaim: r.members.some((c) => c.id === claim.id),
        soleClaim: r.single?.id === claim.id,
        guardClaim: r.guarded?.id === claim.id,
        openP: r.openP,
      });
    }
  }
  return { inventory, skipped, results };
}
