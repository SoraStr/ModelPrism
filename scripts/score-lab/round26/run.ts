import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { ReferenceLibraryData, ThresholdsData } from "../../../src/core/index.js";
import { scoreLabOut, sha } from "../datasets.js";
import { identity } from "../round9/panel.js";
import { collect, type ReplayWindow } from "./collect.js";
import { primary, studies } from "./studies.js";
import { report } from "./report.js";
import { stress } from "../round26b/controls.js";
import { dispersionReport, recorder, type RecordRow } from "../round26b/report.js";

const workers = Number(process.env.SCORE_LAB_WORKERS ?? Math.min(6, availableParallelism()));
assert(Number.isInteger(workers) && workers >= 1 && workers <= availableParallelism());
const hashes: Record<string, string> = {};
const load = (name: string) => {
  const bytes = readFileSync(`public/data/${name}.json`);
  hashes[name] = sha(bytes);
  return JSON.parse(bytes.toString());
};
const library: ReferenceLibraryData = load("reference-library");
const thresholds: ThresholdsData = load("thresholds");
const families = new Map(library.models.filter((m) => !m.agentEnrollment).map((m) => [identity(m.id), m.family]));
const dispersion = process.argv.includes("--dispersion");
const name = dispersion ? "round26b" : "round26";
const out = join(scoreLabOut, name);
type Batch = { study: string; stats?: RecordRow[] } & Awaited<ReturnType<typeof collect>>;

async function runShard(shard: number, emit: (batch: Batch) => void) {
  const audited = new Set<string>();
  for (const f of studies(library, hashes, shard, workers)) {
    const audit = shard === 0 && !audited.has(f.study);
    const observer = dispersion ? recorder(f) : undefined;
    const data = await collect(f, thresholds, families, audit, observer?.record);
    if (observer) await stress(f, thresholds, observer.record);
    audited.add(f.study);
    emit({ study: f.study, ...data, stats: observer?.results() });
  }
}

// Send only aggregate evidence, never the captured answers or a score matrix on disk.
if (process.env.ROUND26_SHARD != null && process.send) {
  await runShard(Number(process.env.ROUND26_SHARD), (batch) => process.send!({ batch }));
  process.send({ hashes });
} else {
  const blocks = new Map<string, ReplayWindow[]>();
  const stats: RecordRow[] = [];
  let checked = 0, skipped = 0, windows = 0, folds = 0;
  const append = (batch: Batch) => {
    if (dispersion) {
      assert(batch.stats);
      stats.push(...batch.stats);
    }
    const rows = blocks.get(batch.study) ?? [];
    for (const row of batch.rows) rows.push({ ...row, gallery: batch.gallery });
    blocks.set(batch.study, rows);
    checked += batch.checked;
    skipped += batch.skipped;
    windows += batch.rows.length;
    if (++folds === 1 || folds % 10 === 0) console.log(`${name}: ${folds} folds, ${windows} windows`);
  };
  if (workers === 1) await runShard(0, append);
  else {
    const cli = join(createRequire(import.meta.url).resolve("vite-node/package.json"), "..", "vite-node.mjs");
    const children = Array.from({ length: workers }, (_, i) => fork(cli,
      ["--config", "vitest.config.ts", "scripts/score-lab/round26/run.ts", ...(dispersion ? ["--", "--dispersion"] : [])],
      { env: { ...process.env, ROUND26_SHARD: String(i) }, execArgv: [] },
    ));
    try {
      const results = await Promise.all(children.map((child, i) => new Promise<Record<string, string>>((resolve, reject) => {
        let sources: Record<string, string> | undefined;
        child.on("message", (m: { batch: Batch } | { hashes: Record<string, string> }) => {
          if ("batch" in m) append(m.batch);
          else sources = m.hashes;
        });
        child.on("error", reject);
        child.on("exit", (code) => code === 0 && sources ? resolve(sources) : reject(new Error(`round26 shard ${i}: ${code}`)));
      })));
      for (const result of results) {
        for (const [id, digest] of Object.entries(result)) {
          if (hashes[id]) assert.equal(hashes[id], digest, id);
          hashes[id] = digest;
        }
      }
    } finally {
      for (const child of children) if (child.exitCode == null && child.signalCode == null) child.kill();
    }
  }
  for (const { study, size, start, end } of primary) {
    const rows = blocks.get(study)!;
    assert.equal(rows.length, size * 2 * (end - start));
    assert.equal(new Set(rows.map((r) => r.fold + "|" + r.route)).size, rows.length);
  }
  for (const name of ["October_CF", "October_OR", "S1", "S2"]) assert.equal(blocks.get(name)?.length, name === "S2" ? 72 : 28);
  mkdirSync(out, { recursive: true });
  if (dispersion) {
    assert.equal(stats.filter((r) => r.side === "same" && r.method === "legacy").length, windows);
    dispersionReport(out, stats);
    for (const file of ["candidate", "controls", "report"]) {
      hashes[`round26b/${file}`] = sha(readFileSync(`scripts/score-lab/round26b/${file}.ts`));
    }
  } else report(out, blocks);
  for (const file of ["run", "studies", "calibration", "collect", "report", "competition", "confusion"]) {
    hashes[file] = sha(readFileSync(`scripts/score-lab/round26/${file}.ts`));
  }
  writeFileSync(join(out, "manifest.json"), JSON.stringify({ hashes, checked, skipped, folds, windows }, null, 2) + "\n");
  console.log({ checked, skipped, folds, windows, out });
}
