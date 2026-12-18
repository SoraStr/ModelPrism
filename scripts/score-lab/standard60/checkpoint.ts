import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha } from "../datasets.js";
import type { Fold } from "../round10/data.js";
import { evaluate, type Window } from "../round12/collect.js";
import { compareScores } from "./compare.js";
import { dir, hashes, thresholds } from "./data.js";

// Opt-in only. Resume after an interrupted offline sweep, never before a
// candidate is frozen. A change of data, split, policy or code invalidates it.
export async function checkedFold(f: Fold, known: Set<string>, extra: Record<string, string> = {}) {
  const compute = () => evaluate(f, thresholds, known, compareScores);
  if (process.env.SCORE_LAB_RESUME !== "1") return compute();
  const folder = join(dir, "partial", sha(JSON.stringify([hashes, extra])));
  mkdirSync(folder, { recursive: true });
  const name = sha(JSON.stringify([f.study, f.fold, [...f.queries.keys()], [...known]]));
  const path = join(folder, name + ".json");
  if (existsSync(path)) {
    const raw: { rows: Window[]; digest: string } = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(raw.digest, sha(JSON.stringify(raw.rows)));
    assert.deepEqual(
      raw.rows.map((w) => w.route),
      [...f.queries.keys()],
    );
    assert(raw.rows.every((w) => w.study === f.study && w.fold === f.fold));
    return raw.rows;
  }
  const rows = await compute();
  const tmp = path + "." + process.pid;
  writeFileSync(tmp, JSON.stringify({ rows, digest: sha(JSON.stringify(rows)) }), { mode: 0o600 });
  renameSync(tmp, path);
  return rows;
}
