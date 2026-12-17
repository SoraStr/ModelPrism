import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  samplesToReferenceModel,
  type ProbeSample,
  type ReferenceLibraryData,
} from "../../../src/core/index.js";
import { key, masked, sha, type Corpus } from "../datasets.js";
import { loadGateways, partition, partitions } from "../partition.js";
import { deploymentPairs } from "../round6/transfer.js";
import { ALL } from "../selection.js";
import { plan } from "../round8/plans.js";
import { identity, panel } from "../round9/panel.js";

export const standard = plan("standard60", ALL, ALL);

export function development(root: string, hashes: Record<string, string>, test: Corpus) {
  const routes: Corpus = new Map(),
    backgroundRows: Corpus = new Map();
  const excluded = new Set([...test.keys()].map(identity));
  for (const file of ["exp_40u15r", "exp_heldout_confirm"]) {
    const bytes = readFileSync(join(root, "data", file + ".jsonl"));
    hashes[file] = sha(bytes);
    for (const line of bytes.toString().trim().split("\n")) {
      const s: ProbeSample = JSON.parse(line);
      if (!["en", "zh"].includes(s.lang) || s.temperature !== 1 || s.rep < 1) continue;
      const id = s.claimed_model!;
      assert(id && Number.isInteger(s.rep) && s.rep <= 15);
      if (excluded.has(identity(id))) continue;
      const data = s.rep <= 6 ? routes : backgroundRows;
      const a = data.get(id) ?? [];
      a.push(masked(s));
      data.set(id, a);
    }
  }
  assert.equal(routes.size, 19);
  assert.equal(backgroundRows.size, 9);
  for (const [id, rows] of backgroundRows) {
    assert(routes.has(id));
    assert.equal(rows.length, 180);
    assert.equal(new Set(rows.map(key)).size, rows.length);
  }
  return { routes, backgroundRows };
}

export interface Fold {
  study: string;
  fold: string;
  queries: Corpus;
  library: ReferenceLibraryData;
}

function transfer(study: string, fold: string, refs: Corpus, queries: Corpus): Fold {
  const models = [...refs].map(([id, rows]) =>
    samplesToReferenceModel(rows, { id, isCustom: false }),
  );
  assert.deepEqual([...queries.keys()].sort(), [...refs.keys()].sort());
  return {
    study,
    fold,
    queries,
    library: {
      models,
      modelCount: models.length,
      version: "transfer",
      protocol: "rgb100",
      generatedAt: "",
    },
  };
}

export function* splits(study: string, routes: Corpus): Generator<Fold> {
  for (const reps of partitions) {
    const { library, queries } = panel(routes, reps, standard);
    yield { study, fold: reps.join(""), queries, library };
  }
}

export function* transfers(root: string, hashes: Record<string, string>): Generator<Fold> {
  const gates = loadGateways(root, hashes);
  for (const reps of [
    [1, 2, 3],
    [4, 5, 6],
  ]) {
    const cut = (data: Corpus) =>
      new Map([...data].map(([id, rows]) => [id, partition(rows, reps, 60).ref]));
    yield transfer("S1", reps.join(""), cut(gates.cf), cut(gates.or));
  }
  for (const { budget, fold, refs, queries } of deploymentPairs(root, hashes))
    if (budget === 60) yield transfer("S2", fold, refs, queries);
}

// Stagger the split independently by route and task-language cell. Replicate
// counts remain three per cell on both sides, with every answer used once.
export function stagger(routes: Corpus, seed: number): Corpus {
  const out: Corpus = new Map();
  for (const [id, rows] of routes) {
    const orders = new Map<string, number[]>();
    out.set(
      id,
      rows.map((r) => {
        const k = [seed, id, r.task_id, r.lang].join("|");
        if (!orders.has(k)) {
          const rank = (rep: number) => sha(k + "|" + rep);
          orders.set(
            k,
            [1, 2, 3, 4, 5, 6].sort((a, b) => rank(a).localeCompare(rank(b))),
          );
        }
        const order = orders.get(k)!;
        assert(order.includes(r.rep));
        return { ...r, rep: 1 + order.indexOf(r.rep) };
      }),
    );
  }
  return out;
}

export function* staggered(routes: Corpus): Generator<Fold> {
  for (let i = 0; i < 10; i++) {
    const shuffled = stagger(routes, i);
    for (const reps of [
      [1, 2, 3],
      [4, 5, 6],
    ]) {
      const { library, queries } = panel(shuffled, reps, standard);
      yield { study: "stagger", fold: i + "-" + reps.join(""), queries, library };
    }
  }
}

export function* incomplete(routes: Corpus, raw: Corpus): Generator<Fold> {
  // Previously excluded routes with all 120 attempts but at least one invalid
  // answer. Score against the 70-identity gallery with no enrolled true label.
  const other = [...raw].filter(([id, rows]) => rows.length === 120 && !routes.has(id));
  assert.equal(other.length, 20);
  for (const reps of [
    [1, 2, 3],
    [4, 5, 6],
  ]) {
    const { library } = panel(routes, reps, standard);
    const queries: Corpus = new Map();
    for (const [id, rows] of other) {
      assert(!library.models.some((m) => m.id === identity(id)));
      queries.set(id, partition(rows, reps, 60).query);
    }
    yield { study: "partial", fold: reps.join(""), queries, library };
  }
}
