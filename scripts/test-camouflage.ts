import fs from "node:fs";
import path from "node:path";
import {
  analyzeDirectionalSteering,
  collectProbes,
  detectSplitChannels,
  evaluateCamouflageInvariance,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  redactSecrets,
  scorePureColorAgainstLibrary,
  verifyEndpoint,
  type ApiProtocol,
  type CamouflageMode,
  type ProbeLang,
  type ProbePreset,
  type ProbeSample,
} from "../src/core/index.js";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[a.slice(2)] = next;
        i++;
      } else {
        out[a.slice(2)] = true;
      }
    }
  }
  return out;
}

function fmtNum(v: number | null | undefined, digits = 3): string {
  return v == null || !Number.isFinite(v) ? "n/a" : v.toFixed(digits);
}

async function runOfflineReplay(args: Record<string, string | boolean>) {
  const lib = await loadReferenceLibrary();
  const thresholds = await loadThresholds();
  const stdPath = typeof args["offline-std"] === "string" ? args["offline-std"] : "";
  const stealthPath = typeof args["offline-stealth"] === "string" ? args["offline-stealth"] : "";
  const claimed = String(args.claimed ?? "anthropic/claude-fable-5.2");
  const suspectArg = typeof args.suspect === "string" ? args.suspect : "";

  const stdSamples: ProbeSample[] = stdPath
    ? (JSON.parse(fs.readFileSync(stdPath, "utf8")).samples ?? [])
    : [];
  const stealthSamples: ProbeSample[] = stealthPath
    ? (JSON.parse(fs.readFileSync(stealthPath, "utf8")).samples ?? [])
    : [];

  if (stdSamples.length > 0) {
    console.log(`\n=== OFFLINE STANDARD (${stdSamples.length} samples) SPLIT-CHANNEL CHECK ===`);
    const split = detectSplitChannels(stdSamples, claimed, lib, thresholds);
    console.log(
      `selectiveProbeRoutingDetected=${split.selectiveProbeRoutingDetected} | surfaceRiftDetected=${split.surfaceRiftDetected}`
    );
    for (const ax of split.axes) {
      console.log(
        `  [${ax.axis}] gap=${ax.claimedScoreGap ?? "n/a"} crossE=${fmtNum(ax.crossGroupEnergyReg, 4)} crossP=${fmtNum(ax.crossGroupPValue, 3)} | ${ax.summary}`
      );
    }
  }

  let inferredSuspect = suspectArg;
  if (stealthSamples.length > 0) {
    console.log(`\n=== OFFLINE STEALTH (${stealthSamples.length} samples) PURE-COLOR ATTRIBUTION ===`);
    const stRank = scorePureColorAgainstLibrary(stealthSamples, lib, thresholds, {
      topK: 5,
      permutationTopN: 5,
      claimedModelId: claimed,
    });
    if (stRank.claimedCandidate) {
      console.log(
        `  Claimed (${stRank.claimedCandidate.modelId}): score=${stRank.claimedCandidate.pureColorScore} E=${fmtNum(stRank.claimedCandidate.metrics.energy_reg, 4)} U=${fmtNum(stRank.claimedCandidate.metrics.u_reg_clipped, 4)} p=${fmtNum(stRank.claimedCandidate.permutationPValue, 3)}`
      );
    }
    for (let i = 0; i < stRank.ranked.length; i++) {
      const c = stRank.ranked[i];
      console.log(
        `  #${i + 1} ${c.modelId.padEnd(36)} [${c.profile.padEnd(7)}] score=${String(c.pureColorScore).padStart(2)} al=${c.alignedCells}/${c.sharedCells} E=${fmtNum(c.metrics.energy_reg, 4)} U=${fmtNum(c.metrics.u_reg_clipped, 4)} hex=${fmtNum(c.metrics.hex_jsd, 3)} p=${fmtNum(c.permutationPValue, 3)}`
      );
    }
    if (!inferredSuspect && stRank.ranked[0]) {
      inferredSuspect = stRank.ranked[0].modelId;
    }
  }

  if (stdSamples.length > 0 && inferredSuspect) {
    const thinkOnly = stdSamples.filter(
      (s) =>
        s.anthropic_telemetry?.has_thinking_block ||
        (s.usage?.reasoning_tokens ?? 0) > 0 ||
        s.parsed.has_reasoning_trace
    );
    const targetPool = thinkOnly.length >= 12 ? thinkOnly : stdSamples;
    const steer = analyzeDirectionalSteering(targetPool, claimed, inferredSuspect, lib);
    if (steer) {
      console.log(
        `\n=== DIRECTIONAL STEERING TEST (${steer.suspectModelId} -> ${steer.claimedModelId}, n=${targetPool.length}) ===`
      );
      console.log(
        `  suspected=${steer.directionalSteeringSuspected} | strongPositive(cos>0.3)=${steer.strongPositiveCells}/${steer.evaluatedCells} | positive=${steer.positiveCosineCells}/${steer.evaluatedCells} | meanCos=${fmtNum(steer.meanCosine, 3)} | signTestP=${fmtNum(steer.signTestPValue, 4)}`
      );
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args["offline-std"] || args["offline-stealth"]) {
    await runOfflineReplay(args);
    return;
  }

  const baseUrl = String(args["base-url"] ?? process.env.MODELPRISM_BASE_URL ?? "").trim();
  const apiKey = String(args["api-key"] ?? process.env.MODELPRISM_API_KEY ?? "").trim();
  const model = String(args.model ?? process.env.MODELPRISM_MODEL ?? "").trim();
  const claimed = String(args.claimed ?? model).trim();
  const protocol = String(args.protocol ?? "auto") as ApiProtocol;
  const suite = String(args.suite ?? "stealth").toLowerCase(); // stealth | standard
  const modesRaw = String(args.modes ?? "none,paraphrase,code_todo,multiturn");
  const modes = modesRaw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean) as CamouflageMode[];
  const langs = String(args.langs ?? "en,zh")
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean) as ProbeLang[];
  const reps = Math.max(1, Math.min(6, Number(args.reps ?? 2)));
  const concurrency = Math.max(1, Math.min(8, Number(args.concurrency ?? 3)));
  const jitterMs = Math.max(0, Number(args["jitter-ms"] ?? 150));
  const outDir = typeof args.out === "string" ? args.out : "";
  const suspectArg = typeof args.suspect === "string" ? args.suspect : "";

  if (!baseUrl || !apiKey || !model) {
    console.error(
      [
        "Usage:",
        "  Live test:",
        "    ./node_modules/.bin/vite-node scripts/test-camouflage.ts \\",
        "      --base-url <url> --api-key <key> --model <model> [--claimed <ref_id>] \\",
        "      [--protocol auto|anthropic-messages|openai-chat] [--suite stealth|standard] \\",
        "      [--modes none,paraphrase,code_todo,multiturn] [--langs en,zh] [--reps 2] [--out <dir>]",
        "  Offline replay:",
        "    ./node_modules/.bin/vite-node scripts/test-camouflage.ts \\",
        "      --offline-std <std.json> --offline-stealth <stealth.json> --claimed <ref_id>",
      ].join("\n")
    );
    process.exit(1);
  }

  const battery = await loadPrompts();
  const library = await loadReferenceLibrary();
  const thresholds = await loadThresholds();
  const preset: ProbePreset = suite === "standard" ? "standard" : "stealth";

  console.log(
    `[test-camouflage] target=${baseUrl} model=${model} claimed=${claimed} suite=${preset} langs=${langs.join(",")} reps=${reps} modes=${modes.join(",")}`
  );

  const collectedByMode = new Map<CamouflageMode, ProbeSample[]>();
  const summaryRows: Array<Record<string, unknown>> = [];

  for (let mIdx = 0; mIdx < modes.length; mIdx++) {
    const mode = modes[mIdx];
    console.log(`\n--- Running mode="${mode}" (${preset}, reps=${reps}, concurrency=${concurrency}) ---`);
    const result = await collectProbes({
      target: {
        baseUrl,
        apiKey,
        model,
        protocol,
      },
      preset,
      languages: langs,
      repsT1: reps,
      repsT0: 0,
      repStart: 1,
      concurrency,
      jitterMs: mode === "none" ? 0 : jitterMs,
      seed: 20261209 + mIdx * 97,
      camouflage: mode,
      promptsBattery: battery,
      onError: (err, trialKey) => {
        console.warn(`  [warn] ${trialKey}: ${redactSecrets(err.message, [apiKey])}`);
      },
    });

    collectedByMode.set(mode, result.samples);

    const official = await verifyEndpoint({
      samples: result.samples,
      claimedModel: claimed,
      requestModel: model,
      library,
      thresholds,
      locale: "zh-CN",
    });

    const pure = scorePureColorAgainstLibrary(result.samples, library, thresholds, {
      topK: 5,
      permutationTopN: 5,
      claimedModelId: claimed,
    });
    const split = detectSplitChannels(result.samples, claimed, library, thresholds);

    const thinkCount = result.samples.filter(
      (s) =>
        s.anthropic_telemetry?.has_thinking_block || (s.usage?.reasoning_tokens ?? 0) > 0
    ).length;

    console.log(
      `  valid=${result.validCount}/${result.totalCalls} failed=${result.failedCount} think=${thinkCount}/${result.samples.length} protocol=${result.protocolUsed} elapsed=${(result.elapsedMs / 1000).toFixed(1)}s`
    );
    console.log(
      `  Official verdict: ${official.verdict} (score=${official.matchScore}, top1=${official.topCandidate?.modelId ?? "n/a"} ${official.topCandidate?.matchScore ?? ""})`
    );
    console.log(
      `  Pure-color claimed (${pure.claimedCandidate?.modelId ?? claimed}): score=${pure.claimedCandidate?.pureColorScore ?? "n/a"} E=${fmtNum(pure.claimedCandidate?.metrics.energy_reg, 4)} U=${fmtNum(pure.claimedCandidate?.metrics.u_reg_clipped, 4)} p=${fmtNum(pure.claimedCandidate?.permutationPValue, 3)}`
    );
    console.log("  Pure-color Top-5:");
    for (let i = 0; i < pure.ranked.length; i++) {
      const c = pure.ranked[i];
      console.log(
        `    #${i + 1} ${c.modelId.padEnd(36)} [${c.profile.padEnd(7)}] score=${String(c.pureColorScore).padStart(2)} al=${c.alignedCells}/${c.sharedCells} E=${fmtNum(c.metrics.energy_reg, 4)} U=${fmtNum(c.metrics.u_reg_clipped, 4)} p=${fmtNum(c.permutationPValue, 3)}`
      );
    }
    if (split.axes.length > 0) {
      console.log(
        `  Split-channel check: selectiveRouting=${split.selectiveProbeRoutingDetected} surfaceRift=${split.surfaceRiftDetected}`
      );
      for (const ax of split.axes) {
        console.log(`    [${ax.axis}] ${ax.summary}`);
      }
    }

    summaryRows.push({
      mode,
      valid: result.validCount,
      total: result.totalCalls,
      thinkCount,
      officialVerdict: official.verdict,
      officialScore: official.matchScore,
      pureClaimedScore: pure.claimedCandidate?.pureColorScore ?? null,
      pureClaimedP: pure.claimedCandidate?.permutationPValue ?? null,
      pureTop1: pure.ranked[0]?.modelId ?? null,
      pureTop1Score: pure.ranked[0]?.pureColorScore ?? null,
      pureTop1P: pure.ranked[0]?.permutationPValue ?? null,
      selectiveRouting: split.selectiveProbeRoutingDetected,
      surfaceRift: split.surfaceRiftDetected,
    });
  }

  // Head-to-head Canonical vs each Camouflaged mode invariance / rift report
  const canonicalSamples = collectedByMode.get("none");
  const invarianceReports: Record<string, unknown> = {};
  if (canonicalSamples && canonicalSamples.length > 0) {
    console.log("\n=== CANONICAL vs CAMOUFLAGED INVARIANCE / RIFT COMPARISON ===");
    for (const [mode, camSamples] of collectedByMode.entries()) {
      if (mode === "none") continue;
      const inv = evaluateCamouflageInvariance(
        canonicalSamples,
        camSamples,
        claimed,
        library,
        thresholds
      );
      invarianceReports[mode] = inv;
      console.log(
        `  [none vs ${mode.padEnd(10)}] status=${inv.status.padEnd(22)} directScore=${inv.directMatchScore ?? "n/a"} E=${fmtNum(inv.directEnergyReg, 4)} U=${fmtNum(inv.directURegClipped, 4)} p=${fmtNum(inv.directPValue, 3)} | claimed: ${inv.canonicalClaimedScore ?? "n/a"} -> ${inv.camouflagedClaimedScore ?? "n/a"} | top1: ${inv.canonicalTop1?.modelId ?? "n/a"}(${inv.canonicalTop1?.pureColorScore ?? ""}) -> ${inv.camouflagedTop1?.modelId ?? "n/a"}(${inv.camouflagedTop1?.pureColorScore ?? ""})`
      );
      const topDrifted = [...inv.cells]
        .sort((a, b) => b.energyReg - a.energyReg)
        .slice(0, 3);
      for (const c of topDrifted) {
        console.log(
          `      drift-cell ${c.cell.padEnd(20)} E=${fmtNum(c.energyReg, 3)} rgbShift=${c.centroidShiftRgb.toFixed(1)} | can=[${c.canonicalHexes.join(",")}] vs cam=[${c.camouflagedHexes.join(",")}]`
        );
      }
    }
  }

  if (suspectArg && canonicalSamples && canonicalSamples.length > 0) {
    const steer = analyzeDirectionalSteering(canonicalSamples, claimed, suspectArg, library);
    if (steer) {
      console.log(`\n=== DIRECTIONAL STEERING ON CANONICAL (${steer.suspectModelId} -> ${steer.claimedModelId}) ===`);
      console.log(
        `  suspected=${steer.directionalSteeringSuspected} strongPos=${steer.strongPositiveCells}/${steer.evaluatedCells} meanCos=${fmtNum(steer.meanCosine, 3)} p=${fmtNum(steer.signTestPValue, 4)}`
      );
    }
  }

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `camouflage-bench-${preset}-${Date.now()}.json`);
    const payload = {
      generatedAt: new Date().toISOString(),
      target: { baseUrl, model, claimed, protocol, preset, langs, reps },
      summaryRows,
      invarianceReports,
      samplesByMode: Object.fromEntries(collectedByMode.entries()),
    };
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
    console.log(`\n[saved] ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
