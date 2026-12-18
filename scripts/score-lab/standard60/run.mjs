import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const cli = join(require.resolve("vite-node/package.json"), "..", "vite-node.mjs");
const round = Number(process.argv[2]);
assert([17, 18, 19, 20, 21].includes(round));
const workers = Number(process.env.SCORE_LAB_WORKERS ?? Math.min(6, availableParallelism()));
assert(Number.isInteger(workers) && workers > 0);
const root =
  process.env.SCORE_LAB_OUT ??
  join("outputs/score-lab", "gpt-" + (process.env.SCORE_LAB_GPT_TIER ?? "base"));
const shards = (tag, count) => Array.from({ length: count }, (_, i) => tag + "_" + i);
const development = ["old14_s6a", "old14_rebuilt", "old15_s6a", "old15_rebuilt"];
const historicalJobs = [...shards("s6a", 10), ...shards("rebuilt", 10)];
const primary = round === 21 ? [...shards("s6a", 20), ...shards("rebuilt", 20)] : historicalJobs;
const older = development.flatMap((k) => shards(k, 5));
const dir = "scripts/score-lab/standard60";

function execute(version, [script, group = ""]) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, SCORE_LAB_ROUND: String(version), SCORE_LAB_GROUP: group };
    const child = spawn(
      process.execPath,
      [cli, "--config", "vitest.config.ts", join(dir, script + ".ts")],
      { env, stdio: "inherit" },
    );
    child.on("error", reject);
    child.on("exit", (code, signal) =>
      code === 0 ? resolve() : reject(new Error([script, group, signal || code].join(" "))),
    );
  });
}

async function batch(version, jobs) {
  let failed;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (!failed && jobs.length) {
        try {
          await execute(version, jobs.shift());
        } catch (error) {
          failed = error;
        }
      }
    }),
  );
  if (failed) throw failed;
}

if (process.argv[3] !== "--report") {
  if (round >= 18) {
    // Fill missing development comparisons from source, never copy them into a primary trial.
    const missing = (name) => !existsSync(join(root, "round17", name + ".json"));
    await batch(17, [
      ...older.filter(missing).map((k) => ["earlier", k]),
      ...historicalJobs.filter(missing).map((k) => ["collect", k]),
    ]);
    for (let historical = 18; historical < round; historical++) {
      const missing = historicalJobs.filter(
        (k) => !existsSync(join(root, "round" + historical, k + ".json")),
      );
      await batch(
        historical,
        missing.map((k) => ["collect", k]),
      );
    }
  }
  const prior =
    round === 17
      ? older.map((k) => ["earlier", k])
      : [
          ...development,
          "old17_s6a",
          "old17_rebuilt",
          ...(round >= 19 ? ["old18_s6a", "old18_rebuilt"] : []),
          ...(round >= 20 ? ["old19_s6a", "old19_rebuilt"] : []),
          ...(round >= 21 ? ["old20_s6a", "old20_rebuilt"] : []),
        ].map((k) => ["previous", k]);
  await batch(round, [
    ...primary.map((k) => ["collect", k]),
    ["controls"],
    ["subset"],
    ["depth"],
    ...(round >= 20 ? [["dates"]] : []),
    ...prior,
  ]);
}
// Keep diagnostic tables even if a numerical acceptance criterion fails.
await execute(round, ["distribution"]);
if (round >= 20) await execute(round, ["topics"]);
if (round === 21) await execute(round, ["../round21/robustness"]);
await execute(round, ["report"]);
