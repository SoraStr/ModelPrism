import assert from "node:assert/strict";
import { identity } from "../round9/panel.js";
import { groupByReference } from "../round13/report.js";
import type { ReplayWindow } from "./collect.js";
import { high, sides } from "./competition.js";

type Cell = { n: number; full: number; open: number; depths: Set<number> };

// P(score for B >= 90 | query from A), not P(A | high score for B).
// Count actual opportunities, including pruned negatives. No self/alias cells.
export function confusion(study: string, rows: ReplayWindow[]) {
  const matrix = [], ranked = [];
  const groups = groupByReference(rows, identity);
  const counts = new Map<string, Map<string, Cell>>();
  for (const [source, group] of groups) {
    const targets = new Map<string, Cell>();
    counts.set(source, targets);
    const dates = new Set<string>();
    for (const row of group.rows) {
      for (const date of row.queryDates) dates.add(date);
      const candidates = new Map(row.candidates.map((c) => [c.claim, c]));
      assert.equal(candidates.size, row.candidates.length);
      const ids = new Set(row.gallery.map((m) => m.id));
      assert(ids.has(source) && ids.size === row.gallery.length);
      assert.equal(ids.size - 1, Object.values(row.alternatives).reduce((a, b) => a + b, 0));
      for (const { id, depth } of row.gallery) {
        assert.equal(identity(id), id);
        if (id === source) continue;
        const cell = targets.get(id) ?? { n: 0, full: 0, open: 0, depths: new Set<number>() };
        cell.n++;
        cell.depths.add(depth);
        const c = candidates.get(id);
        if (c) {
          for (const side of sides) cell[side] += Number(c[side].scores.legacy >= high);
          candidates.delete(id);
        }
        targets.set(id, cell);
      }
      assert.equal(candidates.size, 0, "Unknown or same-identity negative claim");
    }
    const queryDates = [...dates].sort().join(";");
    for (const [claim, cell] of targets) {
      matrix.push({
        study, source, claim, queryDates, budget: 60,
        referenceDepths: [...cell.depths].sort((a, b) => a - b).map((d) => d || "uneven").join(";"),
        n: cell.n, full90: cell.full, fullPct: 100 * cell.full / cell.n,
        open90: cell.open, openPct: 100 * cell.open / cell.n,
      });
    }
  }
  // Retain both directions. A control may only query a subset of its gallery;
  // a missing reverse direction is untested, not a measured zero.
  for (const side of sides) {
    const positive = matrix.filter((m) => m[`${side}90`] > 0).sort((a, b) =>
      b[`${side}90`] * a.n - a[`${side}90`] * b.n || b.n - a.n ||
      a.source.localeCompare(b.source) || a.claim.localeCompare(b.claim));
    for (const [i, m] of positive.entries()) {
      const reverse = counts.get(m.claim)?.get(m.source);
      ranked.push({
        study, side, rank: i + 1, source: m.source, claim: m.claim,
        hits: m[`${side}90`], n: m.n, pct: m[`${side}Pct`],
        reverseHits: reverse?.[side] ?? "", reverseN: reverse?.n ?? "",
        reversePct: reverse ? 100 * reverse[side] / reverse.n : "",
      });
    }
  }
  return { matrix, ranked };
}
