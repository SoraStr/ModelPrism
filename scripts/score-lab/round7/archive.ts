import { verifyLegacy } from "../legacy.js";
import {
  isSameBaseModelPair,
  resolveReferenceModel,
  summarizeReferenceCell,
  type ReferenceLibraryData,
  type ReferenceModel,
  type ProbeSample,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { archives } from "../archive.js";
import { key, reparse } from "../datasets.js";
import { absolute } from "../features.js";
import { score, type Policy } from "../scoring.js";
import { tasks } from "../selection.js";
import { features, prepare, samplesToPanel } from "./features.js";
import { predict, type Model } from "./learn.js";
import { blend, veto } from "./evaluate.js";

// Exploratory transfer. Reuse only the available raw samples. Never learn
// from archived rankings or use channel verdicts to generate labels.
export async function inspectReports(
  root: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  policy: Policy,
  models: Model[],
) {
  const { inventory, cases } = archives(root);
  const results = [],
    skipped = [];
  for (const { id, payload } of cases) {
    const report = payload.report!;
    const claim =
      report.modelBinding?.claimedModelId === null
        ? null
        : resolveReferenceModel(library, report.claimedModelInput);
    const samples = payload
      .samples!.filter(
        (r) =>
          tasks.some((t) => t === r.task_id) &&
          ["en", "zh"].includes(r.lang) &&
          r.rep >= 1 &&
          r.rep <= 3 &&
          r.temperature === 1,
      )
      .map(reparse);
    if (!claim || samples.length !== 60 || new Set(samples.map(key)).size !== 60) {
      skipped.push(id);
      continue;
    }
    for (const budget of [30, 60]) {
      const query = samples.filter((x) => budget === 60 || x.lang === "en");
      const info = await scoreClaim(query, claim, library, thresholds, policy, models);
      if (!info) {
        skipped.push(id + "-" + budget);
        continue;
      }
      const { base, learned, shared } = info;
      results.push({
        id,
        budget,
        shared,
        limited: base,
        ...learned,
        blend: blend(base, learned.triplet),
        veto: veto(base, learned.triplet),
        uniformBlend: blend(base, learned.uniform),
        uniformVeto: veto(base, learned.uniform),
      });
    }
  }
  return { inventory, results, skipped };
}

export async function scoreClaim(
  query: ProbeSample[],
  claim: ReferenceModel,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  policy: Policy,
  models: Model[],
) {
  const q = samplesToPanel(query);
  let rival = 0,
    self: number | null = null,
    cot = false;
  for (const model of library.models) {
    if (model.id !== claim.id && isSameBaseModelPair(model, claim)) continue;
    const result = await verifyLegacy({
      claimedModel: model.id,
      library: { ...library, models: [model], modelCount: 1 },
      samples: query,
      thresholds,
      stage: "stage1",
      permutations: 0,
      plannedCalls: query.length,
    });
    const raw = absolute(result);
    if (model.id === claim.id) {
      self = raw;
      cot = result.claimedModelResolved?.reasoningProfile === "cot_low";
    } else if (raw != null) rival = Math.max(rival, raw);
  }
  const cells = (cot && claim.cotCells) || claim.cells;
  const refs = prepare(
    Object.fromEntries(
      Object.entries(cells)
        .filter(([k]) => q.has(k))
        .map(([k, c]) => [k, summarizeReferenceCell(c)]),
    ),
  );
  if (self == null || refs.size < Math.max(6, 0.6 * q.size)) {
    return null;
  }
  const x = features(refs, q);
  const learned = Object.fromEntries(models.map((m) => [m.name, predict(x, m).score]));
  const base = score(self, rival, policy).limited;

  return { base, learned, shared: refs.size };
}
