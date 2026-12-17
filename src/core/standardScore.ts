import type { CellSummary, ProbeSample, StandardScoreEvidence } from "./types.js";

// Match the actual standard schedule. Other 60-call schedules (including a
// second-stage confirmation, English-only samples and stealth) use other cuts.
const TASKS = new Set([
  "hex_calm",
  "hex_favorite",
  "hex_nature",
  "hex_night",
  "hex_ocean",
  "hex_random",
  "hex_warm",
  "rgb_favorite",
  "rgb_random",
  "rgb_warm",
]);

export function isStandard60(samples: readonly ProbeSample[], plannedCalls: number): boolean {
  if (plannedCalls !== 60 || samples.length > 60) return false;
  const trials = new Set<string>();
  const langs = new Set<string>();
  for (const s of samples) {
    if (
      !TASKS.has(s.task_id) ||
      (s.lang !== "en" && s.lang !== "zh") ||
      (s.temperature ?? 1) !== 1 ||
      ![1, 2, 3].includes(s.rep) ||
      (s.camouflage_variant && s.camouflage_variant !== "canonical") ||
      s.format !== (s.task_id.startsWith("hex_") ? "hex" : "rgb_triplet")
    )
      return false;
    const key = s.task_id + "|" + s.lang + "|" + s.rep;
    if (trials.has(key)) return false;
    trials.add(key);
    langs.add(s.lang);
  }
  // A failed request can leave a hole. It cannot create another trial or
  // count as support in the paired coverage check below.
  return langs.size === 2;
}

type Cells = Record<string, CellSummary>;

/**
 * Bound high scores using the agreement of independent draws from each side.
 * Compare all color pairs within one task/language first, then weight cells
 * equally. A denser pooled reference does not get more votes.
 */
export function standardScoreEvidence(query: Cells, reference: Cells): StandardScoreEvidence {
  let excess = 0;
  let pairedCells = 0;
  for (const key of Object.keys(query).sort()) {
    const x = query[key].rgb_arr;
    const y = reference[key]?.rgb_arr;
    if (!y || x.length < 2 || y.length < 2) continue;
    let similarity = 0;
    for (const a of x) {
      for (const b of y) {
        const d2 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
        similarity += Math.exp(-d2 / (2 * 45 ** 2));
      }
    }
    excess += Math.max(0, 0.8 - similarity / (x.length * y.length));
    pairedCells++;
  }
  const meanExcess = pairedCells ? excess / pairedCells : 0;
  const colorLimit = Math.max(80, Math.round(100 - 90 * meanExcess));
  const coverageLimit = pairedCells < 12 ? 79 : pairedCells < 16 ? 84 : 100;
  return {
    version: "standard60-v1",
    pairedCells,
    meanExcess,
    ceiling: Math.min(colorLimit, coverageLimit),
    reason: coverageLimit <= colorLimit && coverageLimit < 100 ? "coverage" : "color",
  };
}
