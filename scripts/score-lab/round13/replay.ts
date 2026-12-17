import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  groupSamplesByCell,
  resolveReferenceModel,
  summarizeReferenceCell,
  type ReferenceLibraryData,
  type ReferenceModel,
  type CellSummary,
} from "../../../src/core/index.js";
import { standardScoreEvidence } from "../../../src/core/standardScore.js";
import { loadCorpora, sha, scoreLabOut } from "../datasets.js";
import { panel, identity } from "../round9/panel.js";
import { development, splits, staggered, transfers, standard, type Fold } from "../round10/data.js";
import {
  asWindow,
  catalog,
  natural,
  resample,
  type Result,
  type Window,
} from "../round12/collect.js";
import { diagnostics, type Diagnostic } from "./candidate.js";

type Cells = Record<string, CellSummary>;
type Source = { hashes: Record<string, string>; rows: Window[] };
function cells(ref: ReferenceModel, cot = false): Cells {
  const data = cot ? ref.cotCells! : ref.cells;
  return Object.fromEntries(
    Object.entries(data)
      .filter(([k]) => k.endsWith("|en") || k.endsWith("|zh"))
      .map(([k, c]) => [k, summarizeReferenceCell(c)]),
  );
}
export type RecordSet = { rows: Window[]; info: Map<Result, Diagnostic> };
export function load(
  directory = scoreLabOut,
  extra = true,
  includeHoldout = false,
  verify?: (q: Cells, r: Cells, result: Result, d: Diagnostic) => void,
): RecordSet {
  const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
  const bytes = readFileSync("public/data/reference-library.json");
  const library: ReferenceLibraryData = JSON.parse(bytes.toString());
  const hashes: Record<string, string> = {
    library: sha(bytes),
    thresholds: sha(readFileSync("public/data/thresholds.json")),
  };
  const { s6Routes, rawS6 } = loadCorpora(root, hashes);
  const all = catalog(library);
  const groups: Iterable<Fold>[] = [];
  const source = (name: string): Source =>
    JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
  const original = source("round12/results");
  const rows = original.rows;
  function append(path: string, name: string, corpus: typeof s6Routes, start: number, end: number) {
    const s = source(path);
    assert.deepEqual(hashes, s.hashes);
    assert.equal(s.rows.length, corpus.size * 2 * (end - start));
    for (const r of s.rows) {
      assert.equal(r.study, path.split("/").pop());
      rows.push({ ...r, study: name });
    }
    groups.push(
      (function* () {
        for (const f of resample(corpus, start, end)) yield { ...f, study: name };
      })(),
    );
  }
  if (extra) {
    append("round13/challenge", "challenge", s6Routes, 30, 70);
    append("round13/rebuild", "rebuild", all, 30, 40);
  }
  if (includeHoldout) {
    append("round14/holdA", "holdout", s6Routes, 70, 120);
    append("round14/holdB", "holdout", s6Routes, 120, 170);
    append("round14/gallery", "gallery", all, 40, 60);
  }
  const { routes } = development(root, hashes, s6Routes);
  groups.push(
    splits("dev", routes),
    splits("S6a", s6Routes),
    staggered(s6Routes),
    resample(s6Routes),
    transfers(root, hashes),
  );
  const attempted = new Map([...rawS6].filter(([, v]) => v.length === 120));
  for (const reps of natural) {
    const fold = reps.join("");
    const p = panel(attempted, reps, standard);
    const queries = new Map([...p.queries].filter(([id]) => !s6Routes.has(id)));
    groups.push([
      { study: "partial", fold, queries, library: p.library },
      { study: "builtin", fold, queries: panel(s6Routes, reps, standard).queries, library },
      { study: "catalog", fold, ...panel(all, reps, standard) },
    ]);
  }
  const info = new Map<Result, Diagnostic>();
  const pending = new Set(rows);
  for (const g of groups)
    for (const f of g) {
      const refs = new Map(f.library.models.map((m) => [m.id, m]));
      const prepared = new Map<string, Cells>();
      const selected = rows.filter((r) => r.study === f.study && r.fold === f.fold);
      assert.equal(selected.length, f.queries.size);
      assert.equal(new Set(selected.map((r) => r.route)).size, f.queries.size);
      for (const row of selected) {
        assert(pending.delete(row));
        const q = groupSamplesByCell(asWindow(f.queries.get(row.route)!));
        const inspect = (claim: string, result?: Result | null) => {
          if (!result || result.paired == null) return;
          const m = refs.get(claim)!;
          if (!prepared.has(claim)) prepared.set(claim, cells(m));
          let r = prepared.get(claim)!;
          // Match the profile used by the original verifier, including CoT.
          const agrees = (r: Cells) => {
            const v = standardScoreEvidence(q, r);
            return (
              v.pairedCells === result.paired &&
              v.meanExcess === result.excess &&
              v.ceiling === result.cap
            );
          };
          if (m.cotCells && !agrees(r)) r = cells(m, true);
          assert(agrees(r));
          const obs = diagnostics(q, r);
          assert.equal(obs.paired, result.paired);
          verify?.(q, r, result, obs);
          info.set(result, obs);
        };
        const claim =
          f.study === "builtin"
            ? resolveReferenceModel(library, row.route)?.id
            : identity(row.route);
        if (claim) inspect(claim, row.same);
        for (const c of row.candidates) {
          inspect(c.claim, c.full);
          inspect(c.claim, c.open);
        }
      }
    }
  assert.equal(pending.size, 0);
  const { formula, ...inputHashes } = original.hashes;
  assert.deepEqual(hashes, inputHashes);
  return { rows, info };
}

export function limited(r: Result, d: Diagnostic | undefined, limit: (d: Diagnostic) => number) {
  if (!d) return r.before;
  const cap = limit(d);
  assert(Number.isInteger(cap) && cap >= 79 && cap <= 100);
  return cap === 100 ? r.before : Math.min(r.before, cap - r.channel);
}
