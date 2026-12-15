import { mean, aggregators } from "./robust.js";
import type { panel } from "./panel.js";
type Run = Omit<ReturnType<typeof panel>, "rawAnchor"> & {
  study: string;
  budget: number;
  fold: string;
};
const rounded = (x: number) => Number(x.toFixed(5));
export function summarize(runs: Run[]) {
  const scoring = [],
    mixing = [],
    integrity = [],
    outlier = [],
    language = [];
  for (const study of ["S6a", "S1"])
    for (const budget of [30, 60]) {
      const group = runs.filter((r) => r.study === study && r.budget === budget);
      const stress = group.flatMap((r) => r.stress);
      if (budget === 60) {
        const informative = stress.filter((row) => row.language.p !== null);
        language.push({
          study,
          n: stress.length,
          informative: informative.length,
          pUnder05: informative.filter((r) => r.language.p! < 0.05).length,
          pUnder001: informative.filter((r) => r.language.p! < 0.001).length,
        });
      }
      for (const [idx, method] of aggregators.entries()) {
        const changes = stress.flatMap((s) => s.changes[idx]).sort((a, b) => a - b);
        outlier.push({
          study,
          budget,
          method,
          n: changes.length,
          meanChange: rounded(mean(changes)),
          p95: changes[Math.ceil(changes.length * 0.95) - 1],
          max: changes.at(-1)!,
        });
      }
      for (const [idx, mode] of ["original", "replay", "rewritten"].entries()) {
        const rows = stress.map((s) => s.integrity[idx]);
        integrity.push({
          study,
          budget,
          mode,
          n: rows.length,
          meanKish: rounded(mean(rows.map((s) => s.kish))),
          defer: rows.filter((s) => s.defer).length,
        });
      }
      for (const [i, { method }] of group[0].metrics.entries()) {
        const rows = group.map((r) => r.metrics[i]);
        const avg = (key: Exclude<keyof (typeof rows)[number], "method">) =>
          rounded(mean(rows.map((r) => r[key])));
        scoring.push({
          study,
          budget,
          method,
          folds: rows.length,
          n: avg("n"),
          wrong: avg("wrong"),
          relatives: avg("relatives"),
          under60: avg("under60"),
          same80: avg("same80"),
          same90: avg("same90"),
          wrong90: avg("wrong90"),
          open90: avg("open90"),
          familyOpen90: avg("familyOpen90"),
          target: avg("target"),
          matchedWrong: avg("matchedWrong"),
          matchedOpen: avg("matchedOpen"),
          matchedFamily: avg("matchedFamily"),
          wins: rows.filter((r, i) => r.matchedOpen < group[i].metrics[0].matchedOpen - 1e-9)
            .length,
        });
      }
      const sims = group.flatMap((r) => r.mix);
      for (const mode of new Set(sims.map((s) => s.mode))) {
        const rows = sims.filter((s) => s.mode === mode);
        mixing.push({
          study,
          mode,
          n: rows.length,
          mixed: rows.filter((s) => s.mixed).length,
          language: rows.filter((s) => s.byLanguage).length,
          held: rows.filter((s) => s.held).length,
          heldIdentified: rows.filter((s) => s.held && s.identified).length,
          pooled: rows.filter((s) => s.pooled.mixed).length,
          pooledHeld: rows.filter((s) => s.pooled.retained).length,
          pooledLanguage: rows.filter((s) => s.pooled.language).length,
          high80: rows.filter((s) => s.score >= 80).length,
          withheld80: rows.filter((s) => s.score >= 80 && s.pooled.retained).length,
          high90: rows.filter((s) => s.score >= 90).length,
          withheld90: rows.filter((s) => s.score >= 90 && s.pooled.retained).length,
          alertedSources: new Set(rows.filter((s) => s.pooled.retained).map((r) => r.id)).size,
        });
      }
    }
  return { scoring, mixing, integrity, outlier, language };
}
