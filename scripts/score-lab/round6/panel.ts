import assert from "node:assert/strict";
import type { ThresholdsData } from "../../../src/core/index.js";
import { measure } from "../partition.js";
import type { Corpus } from "../datasets.js";
import { score, type Policy } from "../scoring.js";
import { predictive, variants, windowMeans, type Prior } from "./bayes.js";
import type { Trial, Support, Candidate } from "./conformal.js";

// Removing a source cannot change a raw per-claim distance in these
// one-profile reference galleries. It can change sibling pooling and the
// strongest competitor. Recompute both, and omit the removed ID entirely.
export async function buildTrials(
  refs: Corpus,
  queries: Corpus,
  groups: Map<string, string>,
  priors: Map<string, Prior>,
  thresholds: ThresholdsData,
  policy: Policy,
): Promise<Trial[]> {
  const means = new Map([...refs].map(([id, rows]) => [id, windowMeans(rows)]));
  const base = await measure(refs, queries, thresholds);
  const family = (id: string) => {
    const f = groups.get(id);
    assert(f, "Missing family for " + id);
    return f;
  };
  const peers = new Map(
    [...refs.keys()].map((id) => [
      id,
      [...refs.keys()].filter((k) => k !== id && family(k) === family(id)),
    ]),
  );
  return base.map(({ source, candidates }) => {
    const q = windowMeans(queries.get(source)!);
    const view = (removed?: string): Candidate[] => {
      const active = candidates.filter((m) => m.id !== removed);
      assert(active.length > 1);
      const leaders = [...active].sort((a, b) => b.raw - a.raw);
      const evaluated = active.map(({ id, raw }) => {
        const siblings = peers
          .get(id)!
          .filter((m) => m !== removed)
          .map((m) => means.get(m)!);
        const evidence = { raw } as Support;
        for (const mode of variants)
          evidence[mode] = predictive(q, means.get(id)!, siblings, priors, mode);
        const display = score(
          raw,
          leaders[0].id === id ? leaders[1].raw : leaders[0].raw,
          policy,
        ).limited;
        return { id, group: family(id), evidence, display };
      });
      for (const c of evaluated) {
        const other = evaluated.filter((x) => x.id !== c.id);
        const maxRaw = Math.max(...other.map((x) => x.evidence.raw));
        const maxChannel = Math.max(...other.map((x) => x.evidence.channel));
        c.evidence.margin = c.evidence.raw - 2 * Math.max(0, maxRaw - c.evidence.raw);
        c.evidence.veto =
          c.evidence.raw - Math.min(20, 10 * Math.max(0, maxChannel - c.evidence.channel));
      }
      return evaluated;
    };
    return { source, group: family(source), full: view(), open: view(source) };
  });
}
