import { verifyLegacy } from "./legacy.js";
import {
  isSameBaseModelPair,
  resolveReferenceModel,
  summarizeReferenceCell,
  type ProbeSample,
  type ReferenceLibraryData,
  type ReferenceModel,
  type ThresholdsData,
} from "../../src/core/index.js";
import { archives } from "./archive.js";
import { key, reparse } from "./datasets.js";
import { absolute } from "./features.js";
import { score, type Policy } from "./scoring.js";
import { ALL, FIXED, names, selectQuestions, tasks } from "./selection.js";

// Separate diagnostic for unlabelled reports. Use the actual release gallery,
// with profile selection repeated for every observed subset. No labels inferred.
export async function familyArchive(
  root: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  policy: Policy,
) {
  const { cases, inventory } = archives(root);
  const results = [];
  const skipped = [];
  for (const { id, payload } of cases) {
    const report = payload.report!;
    const claim =
      report.modelBinding?.claimedModelId === null
        ? null
        : resolveReferenceModel(library, report.claimedModelInput);
    const rows = payload
      .samples!.filter(
        (r) =>
          tasks.some((t) => t === r.task_id) &&
          ["en", "zh"].includes(r.lang) &&
          r.rep >= 1 &&
          r.rep <= 3 &&
          r.temperature === 1,
      )
      .map(reparse);
    if (!claim || rows.length !== 60 || new Set(rows.map(key)).size !== 60) {
      skipped.push(id);
      continue;
    }
    async function ranked(samples: ProbeSample[]) {
      const candidates = [];
      for (const m of library.models) {
        if (isSameBaseModelPair(m, claim) && m.id !== claim!.id) continue;
        const r = await verifyLegacy({
          samples,
          thresholds,
          library: { ...library, models: [m], modelCount: 1 },
          permutations: 0,
          stage: "stage1",
          claimedModel: m.id,
        });
        const raw = absolute(r);
        if (raw !== null)
          candidates.push({
            model: m,
            raw,
            cot: r.claimedModelResolved?.reasoningProfile === "cot_low",
          });
      }
      return candidates.sort((a, b) => b.raw - a.raw || (a.model.id < b.model.id ? -1 : 1));
    }
    const pilot = await ranked(rows.filter((r) => r.lang === "en"));
    const ref = pilot.find((c) => c.model.id === claim.id);
    if (!ref) {
      skipped.push(id);
      continue;
    }
    const rival = pilot.find((c) => c.model.family === claim.family && c.model.id !== claim.id);
    function cells(c: { model: ReferenceModel; cot: boolean }) {
      return Object.fromEntries(
        Object.entries((c.cot && c.model.cotCells) || c.model.cells).map(([k, v]) => [
          k,
          summarizeReferenceCell(v),
        ]),
      );
    }
    const plan = rival
      ? selectQuestions(cells(ref), cells(rival))
      : { targeted: FIXED, transfer: FIXED };
    const cache = new Map<number, typeof pilot>([[0, pilot]]);
    async function result(mask: number) {
      if (!cache.has(mask)) {
        const chosen = names(mask);
        cache.set(
          mask,
          await ranked(rows.filter((r) => r.lang === "en" || chosen.some((t) => t === r.task_id))),
        );
      }
      const selected = cache.get(mask)!;
      const main = selected.find((c) => c.model.id === claim!.id);
      const competitor = selected.find((c) => c.model.id !== claim!.id);
      return main ? score(main.raw, competitor?.raw ?? 0, policy).limited : null;
    }
    results.push({
      id,
      rivalAvailable: Boolean(rival),
      selected: names(plan.targeted),
      quick: await result(0),
      fixed: await result(FIXED),
      targeted: await result(plan.targeted),
      transfer: await result(plan.transfer),
      standard: await result(ALL),
    });
  }
  return { inventory, skipped, results };
}
