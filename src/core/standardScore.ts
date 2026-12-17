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

type Colors = CellSummary["rgb_arr"];

/** All pairs contribute to the kernels. Only exact recurrence excludes the
 * diagonal within a group. Two equal RGB values from different draws count. */
function similarity(a: Colors, b: Colors, within = false) {
  let fine = 0,
    wide = 0,
    hits = 0;
  const pairs = a.length * b.length;
  for (const x of a)
    for (const y of b) {
      const squared = (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
      fine += Math.exp(-squared / (2 * 3 ** 2));
      if (!within) wide += Math.exp(-squared / (2 * 45 ** 2));
      if (!squared) hits++;
    }
  const diagonal = within ? a.length : 0;
  return { fine: fine / pairs, wide: wide / pairs, exact: (hits - diagonal) / (pairs - diagonal) };
}

// Accumulate the dot product against all earlier cells before updating the
// histogram. A color's frequency is normalized separately on each side.
// This counts each unordered pair of cells once, even with unequal depths.
function recurringDifference(previous: Map<string, number>, a: Colors, b: Colors) {
  const delta = new Map<string, number>();
  for (const [group, sign] of [[a, 1], [b, -1]] as const) {
    const weight = sign / group.length;
    for (const rgb of group) {
      const key = rgb.join(",");
      delta.set(key, (delta.get(key) ?? 0) + weight);
    }
  }
  let sum = 0;
  for (const [key, difference] of delta) {
    const earlier = previous.get(key) ?? 0;
    sum += difference * earlier;
    previous.set(key, earlier + difference);
  }
  return sum;
}

/** Weight task-language cells equally, regardless of reference depth.
 * v1 is retained solely for reproducing the earlier offline control. */
export function standardScoreEvidence(
  query: Cells,
  reference: Cells,
  version: StandardScoreEvidence["version"] = "standard60-v1",
): StandardScoreEvidence {
  let excess = 0,
    pairedCells = 0;
  let hexCells = 0,
    hexTail = 0,
    distance = 0,
    gaps = 0,
    exact = 0;
  const previous = version === "standard60-v4" ? new Map<string, number>() : undefined;
  let crossCell = 0;
  for (const key of Object.keys(query).sort()) {
    const x = query[key].rgb_arr;
    const y = reference[key]?.rgb_arr;
    if (!y || x.length < 2 || y.length < 2) continue;
    const cross = similarity(x, y);
    const tail = Math.max(0, 0.8 - cross.wide);
    excess += tail;
    pairedCells++;
    if (version === "standard60-v1") continue;
    const xx = similarity(x, x, true),
      yy = similarity(y, y, true);
    distance += Math.max(0, (xx.fine + yy.fine) / 2 - cross.fine);
    gaps += 1 - cross.fine;
    exact += (xx.exact + yy.exact) / 2 - cross.exact;
    if (previous) crossCell += recurringDifference(previous, x, y);
    if (key.startsWith("hex_")) {
      hexTail += tail;
      hexCells++;
    }
  }
  const count = Math.max(1, pairedCells);
  const meanExcess = excess / count;
  const coverageLimit = pairedCells < 12 ? 79 : pairedCells < 16 ? 84 : 100;
  if (version === "standard60-v1") {
    const colorLimit = Math.max(80, Math.round(100 - 90 * meanExcess));
    return {
      version,
      pairedCells,
      meanExcess,
      ceiling: Math.min(colorLimit, coverageLimit),
      reason: coverageLimit <= colorLimit && coverageLimit < 100 ? "coverage" : "color",
    };
  }

  // HEX and RGB triplets have different broad color variability. Use both
  // formats for the fine-scale distance and the exact recurrence contrast.
  const shape = hexTail / Math.max(1, hexCells) + 0.8 * (distance / count) + 0.2 * (gaps / count);
  const shapeTarget = 110 - 60 * shape;
  const exactTarget = 100 - 200 * (exact / count + 0.75 * crossCell / count);
  return {
    version,
    pairedCells,
    meanExcess,
    ceiling: coverageLimit,
    target: Math.max(80, Math.min(100, shapeTarget, exactTarget)),
    reason: coverageLimit < 100 ? "coverage" : exactTarget < shapeTarget ? "exact" : "color",
  };
}

/** A soft adjustment only. The sparse-reference ceiling is applied separately.
 * Use the visible score with channel charges added back so these deductions
 * cannot cancel one another. A signed or noisy sample never earns new points. */
export function standardScoreDeduction(
  visible: number,
  channel: number,
  evidence: StandardScoreEvidence,
) {
  if (evidence.version === "standard60-v1" || evidence.pairedCells < 16 || evidence.target >= 100)
    return 0;
  return Math.min(4, Math.max(0, Math.round(0.8 * (visible + channel - evidence.target))));
}
