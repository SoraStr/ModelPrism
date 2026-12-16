#!/usr/bin/env node
/**
 * Reference-library release check: S6a 71-route leave-one-out unseen-model blind replay.
 *
 * For each S6a model with >= 6 valid responses across all 20 (en, zh) standard cells,
 * removes the model (and any shared-alias entries) from `public/data/reference-library.json`,
 * splits its responses into 2 non-overlapping windows (reps 1..3 and reps 4..6), and runs
 * `verifyEndpoint` in blind mode for both Quick (10x3 en) and Standard (20x3 en+zh).
 *
 * Usage:
 *   node scripts/check-s6a-unseen.mjs [--data-dir /path/to/s6a/data] [--max-standard-false-pass 4]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build as esbuildBuild } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const LIB_PATH = path.join(ROOT, "public", "data", "reference-library.json");
const THRESH_PATH = path.join(ROOT, "public", "data", "thresholds.json");
const PROMPTS_PATH = path.join(ROOT, "public", "data", "prompts.json");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

function normalizeId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^(?:gw|s3|cf)-/, "");
}

function tokenSetForModel(m) {
  const set = new Set();
  for (const cand of [m.id, m.agentEnrollment?.baseModelId, ...(m.aliases || [])]) {
    const n = normalizeId(cand);
    if (!n) continue;
    set.add(n);
    const bare = n.includes("/") ? n.split("/").pop() : n;
    if (bare) set.add(bare);
  }
  return set;
}

async function loadCoreVerdict() {
  const tmpFile = path.join(os.tmpdir(), `modelprism-s6a-verdict-${process.pid}.mjs`);
  await esbuildBuild({
    entryPoints: [path.join(ROOT, "src", "core", "verdict.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: tmpFile,
    logLevel: "silent",
  });
  try {
    const mod = await import(pathToFileURL(tmpFile).href);
    return mod;
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dataDir =
    args["data-dir"] ||
    process.env.HUEPRINT_S6A_DIR ||
    path.resolve(ROOT, "..", "pi", "HuePrint", "extensions", "scale_validation_20261130", "data");
  const maxStandardFalsePass = Number(args["max-standard-false-pass"] ?? 4);

  if (!Number.isSafeInteger(maxStandardFalsePass) || maxStandardFalsePass < 0) {
    throw new Error("--max-standard-false-pass must be a nonnegative integer.");
  }
  const shardNames = ["s6a_or_shard_a.jsonl", "s6a_or_shard_b.jsonl", "s6a_or_shard_c.jsonl"];
  const shardPaths = shardNames.map((n) => path.join(dataDir, n));
  const missing = shardPaths.filter((p) => !fs.existsSync(p));
  if (missing.length > 0) {
    console.error(
      `[check-s6a-unseen] S6a data shards not found in ${dataDir} (missing: ${missing.map((p) => path.basename(p)).join(", ")}). Pass --data-dir or set HUEPRINT_S6A_DIR.`
    );
    process.exit(2);
  }

  const library = JSON.parse(fs.readFileSync(LIB_PATH, "utf8"));
  const thresholds = JSON.parse(fs.readFileSync(THRESH_PATH, "utf8"));
  const prompts = JSON.parse(fs.readFileSync(PROMPTS_PATH, "utf8"));
  const stdTasks = Object.keys(prompts.standard.tasks).sort();
  const cells20 = [];
  for (const t of stdTasks) {
    cells20.push(`${t}|en`, `${t}|zh`);
  }
  const cellSet = new Set(cells20);

  const byModel = new Map();
  for (const sp of shardPaths) {
    const lines = fs.readFileSync(sp, "utf8").split("\n");
    let usable = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.parsed?.status !== "valid" || !row.claimed_model ||
          !Number.isInteger(row.rep) || row.rep < 1 || row.rep > 6 ||
          !Array.isArray(row.parsed.rgb) || row.parsed.rgb.length !== 3 ||
          !row.parsed.rgb.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) continue;
      const ck = `${row.task_id}|${row.lang}`;
      if (!cellSet.has(ck)) continue;
      const mid = row.claimed_model;
      if (!byModel.has(mid)) byModel.set(mid, new Map());
      const cmap = byModel.get(mid);
      if (!cmap.has(ck)) cmap.set(ck, []);
      const cell = cmap.get(ck);
      if (cell.some((r) => r.rep === row.rep)) {
        throw new Error(`Duplicate S6a repetition: ${mid} ${ck} #${row.rep}`);
      }
      cell.push(row);
      usable++;
    }
    if (!usable) throw new Error(`No usable S6a rows in ${path.basename(sp)}`);
  }

  const eligibleModels = [...byModel.keys()]
    .filter((m) => cells20.every((ck) => (byModel.get(m).get(ck)?.length ?? 0) >= 6))
    .sort();

  // The absolute false-pass ceiling only applies to this fixed release cohort.
  if (cells20.length !== 20 || eligibleModels.length !== 71) {
    throw new Error(`S6a expected 71 models × 20 cells × 6 repeats, got ${eligibleModels.length} models × ${cells20.length} cells.`);
  }
  const { verifyEndpoint } = await loadCoreVerdict();

  const libTokens = new Map(library.models.map((m) => [m.id, tokenSetForModel(m)]));
  const results = {
    quick: { total: 0, passed: 0, examples: [] },
    standard: { total: 0, passed: 0, examples: [] },
  };

  for (const modelId of eligibleModels) {
    const targetNorm = normalizeId(modelId);
    const targetBare = targetNorm.includes("/") ? targetNorm.split("/").pop() : targetNorm;
    const removedTokens = new Set([targetNorm, targetBare]);
    for (const m of library.models) {
      const toks = libTokens.get(m.id);
      if (toks.has(targetNorm) || (targetBare && toks.has(targetBare))) {
        for (const t of toks) removedTokens.add(t);
      }
    }

    const leaveOneOutLib = {
      ...library,
      models: library.models.filter((m) => {
        const toks = libTokens.get(m.id);
        for (const t of toks) {
          if (removedTokens.has(t)) return false;
        }
        return true;
      }),
    };

    leaveOneOutLib.modelCount = leaveOneOutLib.models.length;
    const cmap = byModel.get(modelId);
    const orderedByCell = new Map();
    for (const ck of cells20) {
      const sorted = [...cmap.get(ck)].sort(
        (a, b) => (Number(a.rep) || 0) - (Number(b.rep) || 0) || String(a.trial_key).localeCompare(String(b.trial_key))
      );
      orderedByCell.set(ck, sorted.slice(0, 6));
    }

    for (let w = 0; w < 2; w++) {
      const sliceStart = w * 3;
      const sliceEnd = sliceStart + 3;
      const stdWindow = [];
      const quickWindow = [];
      for (const ck of cells20) {
        const rows = orderedByCell.get(ck).slice(sliceStart, sliceEnd);
        stdWindow.push(...rows);
        if (ck.endsWith("|en")) quickWindow.push(...rows);
      }

      const qRep = await verifyEndpoint({
        claimedModel: `unseen/${modelId}`,
        modelBinding: { requestModelId: modelId, claimedModelId: null, source: "none" },
        samples: quickWindow,
        plannedCalls: quickWindow.length,
        library: leaveOneOutLib,
        thresholds,
        locale: "en-US",
        permutations: 0,
      });
      results.quick.total++;
      if (qRep.attributionGate?.passed && qRep.topCandidate) {
        results.quick.passed++;
        results.quick.examples.push({
          unseenModel: modelId,
          window: w + 1,
          wrongTop1: qRep.topCandidate.modelId,
          score: qRep.topCandidate.matchScore,
          reason: qRep.attributionGate.reason,
        });
      }

      const sRep = await verifyEndpoint({
        claimedModel: `unseen/${modelId}`,
        modelBinding: { requestModelId: modelId, claimedModelId: null, source: "none" },
        samples: stdWindow,
        plannedCalls: stdWindow.length,
        library: leaveOneOutLib,
        thresholds,
        locale: "en-US",
        permutations: 0,
      });
      results.standard.total++;
      if (sRep.attributionGate?.passed && sRep.topCandidate) {
        results.standard.passed++;
        results.standard.examples.push({
          unseenModel: modelId,
          window: w + 1,
          wrongTop1: sRep.topCandidate.modelId,
          score: sRep.topCandidate.matchScore,
          reason: sRep.attributionGate.reason,
        });
      }
    }
  }

  if (results.quick.total !== 142 || results.standard.total !== 142) {
    throw new Error("Incomplete S6a replay: expected 142 windows per mode.");
  }
  console.log(
    JSON.stringify(
      {
        eligibleModels: eligibleModels.length,
        windowsPerMode: eligibleModels.length * 2,
        quick: {
          falseAttributionPasses: `${results.quick.passed}/${results.quick.total}`,
          ratePct: Number(((results.quick.passed / Math.max(1, results.quick.total)) * 100).toFixed(2)),
          examples: results.quick.examples,
        },
        standard: {
          falseAttributionPasses: `${results.standard.passed}/${results.standard.total}`,
          ratePct: Number(((results.standard.passed / Math.max(1, results.standard.total)) * 100).toFixed(2)),
          maxAllowed: maxStandardFalsePass,
          examples: results.standard.examples,
        },
      },
      null,
      2
    )
  );

  if (results.standard.passed > maxStandardFalsePass) {
    console.error(
      `[check-s6a-unseen] FAIL: Standard unseen false-pass count ${results.standard.passed} exceeds ceiling ${maxStandardFalsePass}.`
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
