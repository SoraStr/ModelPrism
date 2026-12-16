import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { labeled, type Pair } from "./features.js";
import { scoreLabOut, sha, s6Identities, tier } from "./datasets.js";
import { calibrate } from "./scoring.js";
import { evaluate } from "./evaluate.js";
import { replayArchive } from "./archive.js";

const root = process.env.HUEPRINT_ROOT || join(homedir(), "pi/HuePrint");
const out = scoreLabOut;
const thresholdBytes = readFileSync("public/data/thresholds.json");
const libraryBytes = readFileSync("public/data/reference-library.json");
const thresholds = JSON.parse(thresholdBytes.toString());
const library = JSON.parse(libraryBytes.toString());
const hashes: Record<string, string> = {
  thresholds: sha(thresholdBytes),
  library: sha(libraryBytes),
};
const pairFile = join(out, "pairs.json");
const manifestFile = join(out, "inputs.json");
async function extract(): Promise<Pair[]> {
  if (process.env.SCORE_LAB_REPLAY === "1") {
    // Explicitly requested frozen inputs. Rescore without touching research logs.
    const bytes = readFileSync(pairFile);
    const metadata = JSON.parse(readFileSync(manifestFile, "utf8"));
    assert.equal(metadata.gptTier, tier, "GPT tier changed. Rebuild the matrix");
    assert.equal(metadata.pairs, sha(bytes), "Pair cache changed");
    assert.equal(metadata.library, hashes.library, "Library changed. Rebuild the matrix");
    assert.equal(metadata.thresholds, hashes.thresholds, "Thresholds changed. Rebuild the matrix");
    Object.assign(hashes, metadata);
    return JSON.parse(bytes.toString());
  }
  const rows = await labeled(root, hashes, thresholds);
  const bytes = JSON.stringify(rows);
  hashes.pairs = sha(bytes);
  mkdirSync(out, { recursive: true });
  writeFileSync(pairFile, bytes);
  writeFileSync(manifestFile, JSON.stringify(hashes, null, 2) + "\n");
  return rows;
}
const pairs = await extract();
assert.equal(pairs.length, 20 * 20 * 11 + 2 * s6Identities ** 2);
const policy = calibrate(pairs);
const metrics = evaluate(pairs, policy);
console.table(
  metrics.map(({ split, method, sameUnder60, same80, same90, wrong80, wrong90, open90 }) => ({
    split,
    method,
    sameUnder60,
    same80,
    same90,
    wrong80,
    wrong90,
    open90,
  })),
);
// User reports never become fit/calibration examples. Only collect anonymous diagnostics on opt-in.
const reports = process.env.SCORE_LAB_REPORTS;
const archive = reports ? await replayArchive(reports, library, thresholds, policy) : null;
if (archive) {
  console.log(
    "Unlabelled replays",
    archive.results.length,
    "from",
    archive.inventory.files,
    "files before deduplication and site expansion",
  );
}
const summary = { hashes, librarySize: library.models.length, policy, metrics, archive };
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
const header = Object.keys(metrics[0]).join(",");
writeFileSync(
  join(out, "metrics.csv"),
  [header, ...metrics.map((row) => Object.values(row).join(","))].join("\n") + "\n",
);
