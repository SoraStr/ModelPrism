import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ThresholdsData } from "../../src/core/index.js";
import { sha } from "./datasets.js";
import { labeled, type Pair } from "./features.js";
// Support a fresh checkout and a fast path with the exact previous run's matrix.
export async function previousPairs(
  root: string,
  out: string,
  hashes: Record<string, string>,
  thresholds: ThresholdsData,
): Promise<Pair[]> {
  if (!existsSync(join(out, "pairs.json"))) return labeled(root, hashes, thresholds);
  const manifest = JSON.parse(readFileSync(join(out, "inputs.json"), "utf8"));
  const bytes = readFileSync(join(out, "pairs.json"));
  for (const [key, digest] of Object.entries({ ...hashes, pairs: sha(bytes) })) {
    assert.equal(
      manifest[key],
      digest,
      "Changed input " + key + ". Rebuild with npm run score:lab",
    );
  }
  return JSON.parse(bytes.toString());
}
