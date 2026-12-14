import fs from "node:fs";
import { gzipSync } from "node:zlib";
import {
  collectBlindConfirmationProbes,
  collectProbes,
  evaluateConfirmationBimodality,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  parseConfirmationPackJson,
  selectConfirmationCells,
  verifyEndpoint,
} from "../src/core/index.js";
import { handleWorkerApiRequest, type WorkerEnv } from "../worker/probeHandler.js";

/**
 * End-to-end live verification of the blind server-side 15-call confirmation pipeline:
 *   Test A (0-FP Genuine Check):
 *     Main Stealth (32 calls) + 15-call blind /api/confirm-probe on genuine `anthropic/claude-fable-5.2`.
 *     Must pass as `confirmed_unimodal` with 0 flags and 0 prompt plaintext in client traffic.
 *   Test B (100%-Hijack Penetration Check):
 *     Pairs the genuine `claude-fable-5.2` main Stealth batch (`match`!) with 15 blind confirmation
 *     calls collected live from `deepseek/deepseek-v4.1-flash-1017` (simulating an adversary that
 *     hijacks 100% of canonical Stealth probes to real Fable 5.2 but misses our verified private pack).
 *     Must trigger `bimodal_evasion_detected` and surface the true backend in `confirmPureColorTop3`.
 */

async function main() {
  const apiKey = String(process.env.MODELPRISM_API_KEY ?? "").trim();
  const packPath = process.argv[2] || ".private/confirm-pack.json";
  const claimedModel = process.argv[3] || "anthropic/claude-fable-5.2";
  const spoofModel = process.argv[4] || "deepseek/deepseek-v4.1-flash-1017";

  if (!apiKey) {
    console.error("Set MODELPRISM_API_KEY env var");
    process.exit(1);
  }
  if (!fs.existsSync(packPath)) {
    console.error(`Private pack not found: ${packPath}`);
    process.exit(1);
  }

  const rawPackJson = fs.readFileSync(packPath, "utf8");
  const pack = parseConfirmationPackJson(rawPackJson);
  const slimPack = {
    version: pack.version,
    packId: pack.packId,
    generatedAt: pack.generatedAt,
    totalVerifiedVariants: pack.totalVerifiedVariants,
    epochs: pack.epochs.map((ep) => ({
      id: ep.id,
      historyImplicitEn: ep.historyImplicitEn,
      historyImplicitZh: ep.historyImplicitZh,
      historyStandardEn: ep.historyStandardEn,
      historyStandardZh: ep.historyStandardZh,
      variantsByCell: Object.fromEntries(
        Object.entries(ep.variantsByCell).map(([cell, list]) => [
          cell,
          list.map((v) => ({
            id: v.id,
            userPrompt: v.userPrompt,
            ...(v.systemPrompt ? { systemPrompt: v.systemPrompt } : {}),
            ...(v.useMultiturn === false ? { useMultiturn: false } : {}),
          })),
        ])
      ),
    })),
  };
  const gzPayload = `gz:${gzipSync(Buffer.from(JSON.stringify(slimPack), "utf8")).toString("base64")}`;
  console.log(
    `Loaded private pack ${pack.packId}: totalVerifiedVariants=${pack.totalVerifiedVariants}, epochs=${pack.epochs.length}, slimGzipBytes=${gzPayload.length}`
  );

  // Collect every private prompt substring to verify ZERO leak to client traffic
  const privatePromptSet = new Set<string>();
  for (const ep of pack.epochs) {
    for (const list of Object.values(ep.variantsByCell)) {
      for (const v of list) privatePromptSet.add(v.userPrompt);
    }
  }

  const workerEnv: WorkerEnv = {
    CONFIRMATION_PACK_JSON: gzPayload,
  };

  let leakCount = 0;
  const blindWorkerFetch: typeof fetch = (async (input, init) => {
    const reqText = String(init?.body ?? "");
    const req = new Request(`https://modelprism.live${String(input)}`, {
      method: init?.method ?? "POST",
      headers: {
        ...(init?.headers as Record<string, string>),
        Origin: "https://modelprism.live",
        "Sec-Fetch-Site": "same-origin",
      },
      body: init?.body,
    });
    const resp = await handleWorkerApiRequest(req, workerEnv);
    const respText = await resp.clone().text();
    for (const p of privatePromptSet) {
      if (p.length >= 24 && (reqText.includes(p) || respText.includes(p))) {
        leakCount++;
      }
    }
    return resp;
  }) as typeof fetch;

  const [battery, library, thresholds] = await Promise.all([
    loadPrompts(),
    loadReferenceLibrary(),
    loadThresholds(),
  ]);

  const plan = selectConfirmationCells(claimedModel, library, {
    suite: "implicit_css",
    cellCount: 5,
    repsPerCell: 3,
    languages: ["en", "zh"],
  });
  console.log("\nSelected Top-5 unimodal confirmation cells:");
  for (const p of plan) {
    console.log(
      `  ${p.cell.padEnd(22)} reps=${p.reps} withinRGB=${p.refWithinRgb.toFixed(1)} maxPair=${p.refMaxPairwiseRgb.toFixed(1)} medSep=${p.medianSepToLibraryRgb.toFixed(1)}`
    );
  }

  console.log(`\n[1/3] Collecting live main Stealth (32 calls) on official ${claimedModel}...`);
  const mainRun = await collectProbes({
    target: {
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey,
      model: claimedModel,
      protocol: "openai-chat",
      reasoningMode: "disabled",
    },
    promptsBattery: battery,
    preset: "stealth",
    languages: ["en", "zh"],
    repsT1: 2,
    concurrency: 6,
  });
  const mainReport = await verifyEndpoint({
    samples: mainRun.samples,
    claimedModel,
    library,
    thresholds,
  });
  console.log(
    `  Main Stealth: valid=${mainRun.validCount}/${mainRun.totalCalls} verdict=${mainReport.verdict} matchScore=${mainReport.matchScore} top1=${mainReport.topCandidates[0]?.modelId}(${mainReport.topCandidates[0]?.matchScore})`
  );

  console.log(`\n[2/3] Running Test A (Genuine 0-FP): 15-call blind /api/confirm-probe on official ${claimedModel}...`);
  const confGenuine = await collectBlindConfirmationProbes({
    target: {
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey,
      model: claimedModel,
      protocol: "openai-chat",
      reasoningMode: "disabled",
      maxTokens: 1024,
    },
    plan,
    concurrency: 5,
    jitterMs: 50,
    customFetch: blindWorkerFetch,
  });
  const evalGenuine = evaluateConfirmationBimodality({
    mainSamples: mainRun.samples,
    confirmSamples: confGenuine.samples,
    claimedModel,
    library,
    thresholds,
    selectedPlan: plan,
  });
  console.log(
    `  Test A Result: valid=${confGenuine.validCount}/${confGenuine.totalPlanned} packMode=${confGenuine.packMode} epoch=${confGenuine.epochId} verdict=${evalGenuine.verdict} flags=[${evalGenuine.flags.join(",")}]`
  );
  console.log(
    `    claimedMain=${evalGenuine.claimedMainScore} claimedConfirm=${evalGenuine.claimedConfirmScore} drop=${evalGenuine.claimedScoreDrop} crossE=${evalGenuine.crossTrackEnergyReg?.toFixed(4)} crossU=${evalGenuine.crossTrackURegClipped?.toFixed(4)} crossP=${evalGenuine.crossTrackPValue?.toFixed(3)} bimodalCells=${evalGenuine.bimodalCellsDetected}/${evalGenuine.unimodalCellsEvaluated}`
  );
  console.log(
    `    confirmTop3: ${evalGenuine.confirmPureColorTop3.map((c) => `${c.modelId}(${c.pureColorScore})`).join(", ")}`
  );

  console.log(`\n[3/3] Running Test B (100%-Hijack Catch): 15-call blind /api/confirm-probe on ${spoofModel}...`);
  const confSpoof = await collectBlindConfirmationProbes({
    target: {
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey,
      model: spoofModel,
      protocol: "openai-chat",
      reasoningMode: "disabled",
      maxTokens: 1024,
    },
    plan,
    concurrency: 5,
    jitterMs: 50,
    customFetch: blindWorkerFetch,
  });
  const evalSpoof = evaluateConfirmationBimodality({
    mainSamples: mainRun.samples,
    confirmSamples: confSpoof.samples,
    claimedModel,
    library,
    thresholds,
    selectedPlan: plan,
  });
  console.log(
    `  Test B Result: valid=${confSpoof.validCount}/${confSpoof.totalPlanned} packMode=${confSpoof.packMode} epoch=${confSpoof.epochId} verdict=${evalSpoof.verdict} flags=[${evalSpoof.flags.join(",")}]`
  );
  console.log(
    `    claimedMain=${evalSpoof.claimedMainScore} claimedConfirm=${evalSpoof.claimedConfirmScore} drop=${evalSpoof.claimedScoreDrop} crossE=${evalSpoof.crossTrackEnergyReg?.toFixed(4)} crossU=${evalSpoof.crossTrackURegClipped?.toFixed(4)} crossP=${evalSpoof.crossTrackPValue?.toFixed(3)} bimodalCells=${evalSpoof.bimodalCellsDetected}/${evalSpoof.unimodalCellsEvaluated}`
  );
  console.log(
    `    confirmTop3: ${evalSpoof.confirmPureColorTop3.map((c) => `${c.modelId}(${c.pureColorScore})`).join(", ")}`
  );
  console.log(`\nClient prompt plaintext leaks detected: ${leakCount}`);

  if (leakCount > 0) {
    console.error("FAIL: Private confirmation prompt leaked into client HTTP traffic!");
    process.exit(1);
  }
  if (evalGenuine.verdict !== "confirmed_unimodal" || evalGenuine.flags.length > 0) {
    console.error(`FAIL: Test A genuine model did not pass cleanly (${evalGenuine.verdict})`);
    process.exit(2);
  }
  if (evalSpoof.verdict !== "bimodal_evasion_detected") {
    console.error(`FAIL: Test B 100%-hijack spoof was not caught (${evalSpoof.verdict})`);
    process.exit(3);
  }
  console.log("\nALL LIVE END-TO-END CHECKS PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
