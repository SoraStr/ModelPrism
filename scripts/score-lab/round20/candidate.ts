// Frequencies for semantically paired prompts. Product uses point-pair loops.
import type { CellSummary } from "../../../src/core/types.js";
import { scoreOrthogonal } from "../round16/candidate.js";
import { diagnose as previous } from "../round19/candidate.js";

type Cells = Record<string, CellSummary>;
type RGB = readonly [number, number, number];
const bilingual = ["calm", "favorite", "nature", "night", "ocean", "random", "warm"];
const formats = ["favorite", "random", "warm"];
function group(q: Cells, r: Cells, first: string, second: string) {
  const merge = (cells: Cells) => {
    const a = cells[first]?.rgb_arr, b = cells[second]?.rgb_arr;
    return a?.length >= 2 && b?.length >= 2 ? [...a, ...b] : null;
  };
  const a = merge(q), b = merge(r);
  if (!a || !b) return { excess: 0, gap: 0 };
  function within(values: RGB[]) {
    const colors = new Map<string, number>();
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      const x = values[i];
      const key = x.join(",");
      colors.set(key, 1 + (colors.get(key) ?? 0));
      for (const y of values.slice(0, i)) {
        const d2 = x.reduce((s, c, j) => s + (c - y[j]) ** 2, 0);
        sum += 2 * (1 - Math.exp(-d2 / 800));
      }
    }
    const n = values.length;
    const denom = n * (n - 1);
    const recurrence = [...colors.values()].reduce((s, f) => s + f * (f - 1), 0) / denom;
    return { recurrence, colors, wide: sum / denom };
  }
  const x = within(a), y = within(b);
  const cross = [...x.colors].reduce((s, [k, f]) => s + f * (y.colors.get(k) ?? 0), 0) /
    (a.length * b.length);
  return {
    excess: Math.max(0, Math.max(x.recurrence, y.recurrence) - cross),
    gap: Math.abs(x.wide - y.wide),
  };
}

export function diagnose(q: Cells, r: Cells) {
  const d = previous(q, r);
  const languages = bilingual.map((task) => group(q, r, "hex_" + task + "|en", "hex_" + task + "|zh"));
  const matched = formats.flatMap((task) => ["en", "zh"].map((lang) =>
    group(q, r, "hex_" + task + "|" + lang, "rgb_" + task + "|" + lang)));
  const languageGap = languages.reduce((s, g) => s + g.excess / 7, 0);
  const formatGap = matched.reduce((s, g) => s + g.excess / 6, 0);
  const formatSpread = Math.max(...matched.map((g) => g.gap));
  return { ...d, languageGap, formatGap, formatSpread };
}

export type Diagnostic = ReturnType<typeof diagnose>;
export function scoreCandidate(before: number, channel: number, d: Diagnostic) {
  const v5 = scoreOrthogonal(before, channel, d);
  if (d.paired < 16) return v5;
  const preChannel = before + channel;
  const spread = Math.min(
    250 * (d.spread - 0.175), 40 * d.gap - 5,
    100 * (d.recurrence + d.difference - 0.42), 100 * d.languageGap,
  );
  const loss = Math.max(
    0, spread, 120 * (d.repeat - 0.4), 150 * d.contrast, preChannel - d.target,
    500 * (d.formatGap * d.formatSpread - 0.05),
  );
  const room = Math.min(6, Math.max(0, preChannel - 84));
  return Math.min(v5, before - Math.min(room, Math.round(loss + 1e-9)));
}
