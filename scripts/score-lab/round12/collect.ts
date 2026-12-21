import assert from "node:assert/strict";
import {
  parseColorResponse,
  resolveReferenceModel,
  verifyEndpoint,
  type ProbeSample,
  type ReferenceLibraryData,
  type ThresholdsData,
  type VerifyOptions,
} from "../../../src/core/index.js";
import { isStandard60 } from "../../../src/core/standardScore.js";
import { cell, key, reparse, type Corpus } from "../datasets.js";
import { tasks } from "../selection.js";
import { archives } from "../archive.js";
import { identity, panel, upperScore, withoutSource } from "../round9/panel.js";
import { excludeIdentity } from "../round10/checks.js";
import { stagger, standard, type Fold } from "../round10/data.js";

export const natural = [
  [1, 2, 3],
  [4, 5, 6],
];
export function* resample(routes: Corpus, start = 10, end = 30): Generator<Fold> {
  for (let seed = start; seed < end; seed++) {
    const shuffled = stagger(routes, seed);
    for (const reps of natural) {
      const { library, queries } = panel(shuffled, reps, standard);
      yield { study: "reserve", fold: seed + "-" + reps.join(""), library, queries };
    }
  }
}

// Preserve every recorded answer and its order. Translate repetition labels
// of a held-out block to the three positions of a standard user query.
export function asWindow(rows: ProbeSample[]) {
  assert.equal(rows.length, 60);
  assert.equal(new Set(rows.map(key)).size, 60);
  const counts = new Map<string, number>();
  const samples = rows.map((r) => {
    const k = cell(r),
      rep = (counts.get(k) ?? 0) + 1;
    counts.set(k, rep);
    return { ...r, rep, trial_key: k + "|" + rep };
  });
  assert(isStandard60(samples, 60));
  return samples;
}

// Synthetic replay: the public library retains individual RGBs but may not
// retain their original syntax and timestamps. Reconstruct *both* sides in
// canonical form and keep disjoint indices. No merged host, CoT or metadata.
export function catalog(library: ReferenceLibraryData) {
  const data: Corpus = new Map();
  for (const m of library.models) {
    if (m.agentEnrollment) continue;
    const entries: ProbeSample[] = [];
    for (const task_id of tasks)
      for (const lang of ["en", "zh"]) {
        const k = task_id + "|" + lang;
        for (const [i, rgb] of (m.cells[k]?.rgb ?? []).slice(0, 6).entries()) {
          const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
          const raw_text =
            format === "hex"
              ? "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("")
              : rgb.join(",");
          const parsed = parseColorResponse(raw_text, format);
          assert.equal(parsed.status, "valid");
          entries.push({
            task_id,
            lang,
            rep: i + 1,
            temperature: 1,
            trial_key: k + "|" + (i + 1),
            format,
            raw_text,
            parsed,
          });
        }
      }
    if (entries.length === 120) {
      assert(!data.has(identity(m.id)));
      data.set(identity(m.id), entries);
    }
  }
  return data;
}

export function seenIdentities(library: ReferenceLibraryData, routes: Iterable<string>) {
  const seen = new Set<string>();
  for (const id of routes) {
    seen.add(identity(id));
    const match = resolveReferenceModel(library, id);
    if (match) seen.add(identity(match.agentEnrollment?.baseModelId ?? match.id));
  }
  return seen;
}

export async function compare(opts: VerifyOptions) {
  const legacy = await verifyEndpoint({ ...opts, standardScorePolicy: "legacy" });
  const next = await verifyEndpoint({ ...opts, standardScorePolicy: "standard60-v16" });
  assert.equal(next.verdict, legacy.verdict);
  assert.equal(next.recommendStage2, legacy.recommendStage2);
  assert.equal(next.attributionConfirmed, legacy.attributionConfirmed);
  assert.deepEqual(next.attributionGate, legacy.attributionGate);
  assert.deepEqual(next.topCandidates, legacy.topCandidates);
  assert.equal(next.permutationPValue, legacy.permutationPValue);
  assert.equal(next.scoreBreakdown?.baseColorScore, legacy.scoreBreakdown?.baseColorScore);
  assert.equal(
    next.scoreBreakdown?.channelPenaltyApplied,
    legacy.scoreBreakdown?.channelPenaltyApplied,
  );
  assert(next.matchScore <= legacy.matchScore);
  const support = next.scoreBreakdown?.standardScore;
  if (!support) assert.deepEqual(next, legacy);
  if (support) {
    assert.equal(legacy.verdict, "match");
    assert.equal(
      next.matchScore,
      support.ceiling === 100
        ? legacy.matchScore
        : Math.min(legacy.matchScore, support.ceiling - next.scoreBreakdown!.channelPenaltyApplied),
    );
    assert.equal(next.scoreBreakdown!.finalScore, next.matchScore);
  }
  const result = {
    before: legacy.matchScore,
    after: next.matchScore,
    verdict: legacy.verdict,
    scored: !!legacy.scoreBreakdown,
    paired: support?.pairedCells ?? null,
    excess: support?.meanExcess ?? null,
    cap: support?.ceiling ?? null,
    channel: legacy.scoreBreakdown?.channelPenaltyApplied ?? 0,
  };
  return { result, legacy };
}
export type Result = Awaited<ReturnType<typeof compare>>["result"];
export type Incorrect = { claim: string; full?: Result; open: Result };
export type Window = {
  study: string;
  fold: string;
  route: string;
  same: Result | null;
  alternatives: number;
  candidates: Incorrect[];
  fresh: boolean;
};

export async function evaluate(
  f: Fold,
  thresholds: ThresholdsData,
  seen: Set<string>,
  compareScores: typeof compare = compare,
) {
  const { study, fold, queries, library } = f;
  const out: Window[] = [];
  for (const [route, rows] of queries) {
    const samples = asWindow(rows),
      source = identity(route);
    const opts = { samples, plannedCalls: 60, stage: "stage1" as const, thresholds };
    const builtin = study === "builtin";
    const ref = builtin ? resolveReferenceModel(library, route)?.id : source;
    const same = ref
      ? await compareScores({ ...opts, library, claimedModel: ref, topK: library.modelCount })
      : null;
    if (same?.legacy.claimedModelResolved)
      assert.equal(same.legacy.claimedModelResolved.modelId, ref);
    const open = builtin ? excludeIdentity(library, route) : withoutSource(library, source);
    const ranking = builtin
      ? await verifyEndpoint({
          ...opts,
          library: open,
          claimedModel: "",
          permutations: 0,
          topK: open.modelCount,
        })
      : same!.legacy;
    if (!builtin && study !== "partial")
      assert.equal(ranking.topCandidates.length, library.modelCount);
    const candidates: Incorrect[] = [];
    let alternatives = 0;
    for (const c of ranking.topCandidates) {
      if (c.agentEnrollment || (!builtin && c.modelId === source)) continue;
      alternatives++;
      // Both scores are bounded above by the original color+3. A pruned
      // comparison can never reach any threshold reported below (>=80).
      if (ranking.thresholdUsed.metric === "u_reg_clipped" && upperScore(c, thresholds) < 80)
        continue;
      const probe = async (lib: ReferenceLibraryData) => {
        const r = await compareScores({ ...opts, library: lib, claimedModel: c.modelId });
        assert.equal(r.legacy.claimedModelResolved?.modelId, c.modelId);
        return r.result;
      };
      const full = builtin ? undefined : await probe(library);
      const removed = await probe(open);
      if (Math.max(full?.before ?? 0, removed.before) >= 80)
        candidates.push({ claim: c.modelId, full, open: removed });
    }
    out.push({
      study,
      fold,
      route,
      same: same?.result ?? null,
      alternatives,
      candidates,
      fresh: !seen.has(source),
    });
  }
  return out;
}

export async function historical(
  dir: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
) {
  const { cases, inventory } = archives(dir);
  const scores = [];
  for (const { id, payload } of cases) {
    const record = payload.report!;
    const binding = record.modelBinding;
    if (!binding?.claimedModelId) continue;
    const all = payload.samples!.map(reparse);
    const variants = [all];
    if (all.length > 60) {
      const subset = all.filter((s) => ["zh", "en"].includes(s.lang) && s.rep <= 3);
      if (subset.length === 60 && new Set(subset.map(key)).size === 60) variants.push(subset);
    }
    for (const samples of variants) {
      const stage = all === samples && record.stageUsed === "stage2" ? "stage2" : "stage1";
      const { result } = await compare({
        samples,
        plannedCalls: samples.length,
        modelBinding: binding,
        claimedModel: record.claimedModelInput,
        library,
        thresholds,
        stage,
      });
      scores.push({ id, n: samples.length, slice: samples !== all, ...result });
    }
  }
  return { files: inventory.files, digest: inventory.digest, records: cases.length, scores };
}
