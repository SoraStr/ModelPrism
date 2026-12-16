import assert from "node:assert/strict";
import {
  resolveReferenceModel,
  summarizeReferenceCell,
  type ReferenceLibraryData,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { archives } from "../archive.js";
import { key, reparse } from "../datasets.js";
import type { Policy } from "../scoring.js";
import { tasks } from "../selection.js";
import { scoreClaim } from "../round7/archive.js";
import { blend } from "../round7/evaluate.js";
import type { Model } from "../round7/learn.js";
import { cells, repeatChoices, siblingPlans, subset, type Plan } from "./plans.js";

export async function archiveReview(
  root: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  policy: Policy,
  models: Model[],
  plans: Plan[],
) {
  const { cases, inventory } = archives(root);
  const refs = library.models.filter((m) => !m.agentEnrollment);
  const groups = new Map(refs.map((m) => [m.id, m.family]));
  const refCells = new Map(
    refs.map((m) => [
      m.id,
      Object.fromEntries(Object.entries(m.cells).map(([k, c]) => [k, summarizeReferenceCell(c)])),
    ]),
  );
  const choose = siblingPlans(
    [...groups.keys()],
    groups,
    refCells,
    plans.find((p) => p.name === "sibling30")!,
  );
  const results = [],
    skipped = [];
  for (const { id, payload } of cases) {
    const r = payload.report!;
    const claim =
      r.modelBinding?.claimedModelId === null
        ? null
        : resolveReferenceModel(library, r.claimedModelInput);
    const all = payload
      .samples!.filter(
        (x) =>
          tasks.some((t) => t === x.task_id) &&
          ["en", "zh"].includes(x.lang) &&
          x.temperature === 1 &&
          x.rep >= 1 &&
          x.rep <= 3,
      )
      .map(reparse);
    if (!claim || all.length !== 60 || new Set(all.map(key)).size !== 60) {
      skipped.push(id);
      continue;
    }
    const cached = new Map<string, Awaited<ReturnType<typeof scoreClaim>>>();
    for (const p of plans) {
      if (p.name.includes("-") && !["drop-hex_nature", "both-hex_nature"].includes(p.name))
        continue;
      const layout = p.name === "sibling30" ? choose(claim.id) : p;
      const windows = repeatChoices(all, p.repeat);
      for (const [rotation, w] of windows.entries()) {
        const sample = subset(w, layout);
        assert.equal(sample.length, p.budget);
        const k = sample.map(key).sort().join(";");
        if (!cached.has(k))
          cached.set(k, await scoreClaim(sample, claim, library, thresholds, policy, models));
        const info = cached.get(k);
        if (!info) {
          skipped.push(id + "-" + p.name + "-" + rotation);
          continue;
        }
        results.push({
          id,
          plan: p.name,
          rotation,
          budget: p.budget,
          shared: info.shared,
          limited: info.base,
          uniformBlend: blend(info.base, info.learned.uniform),
          questions: cells(layout).join(" "),
        });
      }
    }
  }
  return { results, inventory, skipped };
}
