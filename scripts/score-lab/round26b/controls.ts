import assert from "node:assert/strict";
import {
  computeAggregateDistance, summarizeReferenceCell,
  type ProbeSample, type ThresholdsData, type VerificationReport,
} from "../../../src/core/index.js";
import { verifyLegacy } from "../legacy.js";
import { splice } from "../round5/mixture.js";
import { identity } from "../round9/panel.js";
import type { Fold } from "../round10/data.js";
import { asWindow } from "../round12/collect.js";
import { primary } from "../round26/studies.js";

// Fix neighbors before looking at held-out responses. For pooled identities
// choose one actual route as donor, never concatenate two query routes.
export function* mixtures(f: Fold) {
  const queries = new Map<string, ProbeSample[]>();
  for (const [route, records] of f.queries) {
    if (!queries.has(identity(route))) queries.set(identity(route), asWindow(records));
  }
  const refs = f.library.models.map((m) => ({
    id: m.id, cells: Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])),
  }));
  const pairs = new Map<string, { near: string; far: string }>();
  for (const a of refs) {
    const others = refs.filter((b) => b.id !== a.id).map((b) => ({
      id: b.id, distance: computeAggregateDistance(a.cells, b.cells, { includeReasoningSideChannel: false })!.metrics.hybrid,
    })).sort((x, y) => x.distance - y.distance || x.id.localeCompare(y.id));
    assert(others.length >= 2);
    pairs.set(a.id, { near: others[0].id, far: others.at(-1)!.id });
  }
  for (const [route, records] of f.queries) {
    const source = identity(route);
    const original = asWindow(records);
    for (const [kind, donor] of Object.entries(pairs.get(source)!)) {
      const other = queries.get(donor)!;
      assert(donor !== source && other.length === 60);
      for (const mode of ["third", "language"] as const) {
        const mixed = splice(original, other, mode);
        const replaced = mixed.map((s, i) => s !== original[i]);
        assert.equal(replaced.filter(Boolean).length, mode === "third" ? 20 : 30);
        const silent = mixed.map((s) => ({ ...s, response_id: undefined, usage: undefined }));
        yield { route, side: `${kind}_${mode}`, samples: silent };
        if (kind === "far" && mode === "third") {
          // Paired positive control for the separate mixed-upstream cap.
          const samples = silent.map((s, i) => ({ ...s, usage: {
            input_tokens: replaced[i] ? 800 : 75, output_tokens: 8, cached_tokens: 0, reasoning_tokens: 0,
          } }));
          yield { route, side: "far_third_telemetry", samples };
        }
      }
    }
  }
}

export async function stress(
  f: Fold, thresholds: ThresholdsData,
  record: (route: string, samples: ProbeSample[], side: string, report: VerificationReport) => void,
) {
  const plan = primary.find((p) => p.study === f.study);
  if (!plan || Number(f.fold.split("-")[0]) >= plan.start + 3) return;
  for (const { route, side, samples } of mixtures(f)) {
    const r = await verifyLegacy({ samples, claimedModel: identity(route), library: f.library, thresholds,
      stage: "stage1", plannedCalls: 60 });
    assert.equal(r.claimedModelResolved?.modelId, identity(route));
    assert(r.scoreBreakdown);
    if (side === "far_third_telemetry") {
      assert(r.anomalies.some((a) => a.code === "mixed_upstream_telemetry"));
      if (r.verdict !== "match") assert(r.matchScore <= 55);
    }
    record(route, samples, side, r);
  }
}
