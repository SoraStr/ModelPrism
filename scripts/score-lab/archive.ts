import { readdirSync, readFileSync, lstatSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  verifyEndpoint,
  isSameBaseModelPair,
  type ReferenceLibraryData,
  type ThresholdsData,
  type VerificationReport,
  type ProbeSample,
} from "../../src/core/index.js";
import { cell, reparse, sha } from "./datasets.js";
import { absolute } from "./features.js";
import { score, type Policy } from "./scoring.js";

interface Payload {
  report?: VerificationReport;
  samples?: ProbeSample[];
  confirmation?: { verdict?: string; mainSampleCount?: number };
  outcomes?: { standardResult?: Payload; stealthResult?: Payload }[];
}

export function archives(root: string) {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => /^hueprint.*\.json$/i.test(basename(f)) && lstatSync(join(root, f)).isFile())
    .sort(
      (a, b) =>
        Number(dirname(a) !== ".") - Number(dirname(b) !== ".") || (a < b ? -1 : a > b ? 1 : 0),
    );
  const seen = new Set<string>();
  const cases: { id: string; payload: Payload }[] = [];
  const skipped: string[] = [],
    duplicates: string[] = [],
    digests: string[] = [];
  function add(id: string, payload?: Payload) {
    if (
      !payload?.report?.queryStats ||
      !Array.isArray(payload.samples) ||
      !payload.samples.length ||
      !payload.samples.every(
        (s) =>
          s &&
          typeof s.task_id === "string" &&
          typeof s.raw_text === "string" &&
          typeof s.lang === "string" &&
          Number.isInteger(s.rep),
      )
    ) {
      skipped.push(id);
      return;
    }
    cases.push({ id, payload });
  }
  for (const [i, file] of files.entries()) {
    const id = "H" + String(i + 1).padStart(2, "0");
    const bytes = readFileSync(join(root, file));
    const digest = sha(bytes);
    digests.push(digest);
    if (seen.has(digest)) {
      duplicates.push(id);
      continue;
    }
    seen.add(digest);
    let body: Payload;
    try {
      body = JSON.parse(bytes.toString());
    } catch {
      skipped.push(id);
      continue;
    }
    if (Array.isArray(body?.outcomes)) {
      body.outcomes.forEach((o, j) => {
        add(id + "." + (j + 1), o?.standardResult);
        if (o?.stealthResult) add(id + "." + (j + 1) + "s", o.stealthResult);
      });
    } else add(id, body);
  }
  return {
    cases,
    inventory: { files: files.length, digest: sha(digests.join("|")), duplicates, skipped },
  };
}

export function display(score: number | null, flag?: string, sameBatch = true) {
  if (score === null) return { shown: null, state: "unscorable" };
  if (flag && !sameBatch) return { shown: null, state: "unlinked_check" };
  if (flag === "bimodal_evasion_detected" || flag === "inconclusive_drift")
    return { shown: null, state: "review" };
  return { shown: score, state: "experimental" };
}

// These are unlabelled diagnostics. Never pass records from this path into fitting.
export async function replayArchive(
  root: string,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData,
  policy: Policy,
) {
  const { cases, inventory } = archives(root);
  const results = [];
  for (const { id, payload } of cases) {
    const r = payload.report!;
    const samples = payload.samples!.map(reparse);
    const n = new Set(samples.map(cell)).size;
    const plannedCalls =
      r.queryStats.plannedCalls ??
      Math.max(samples.length, n * Math.max(...samples.map((s) => s.rep)));
    const options = {
      library,
      thresholds,
      samples,
      plannedCalls,
      failedCalls: r.queryStats.failedCalls ?? plannedCalls - samples.length,
      stage: r.stageUsed === "stage2" ? ("stage2" as const) : ("stage1" as const),
      stage2Mode: r.stage2Mode,
    };
    const main = await verifyEndpoint({
      ...options,
      claimedModel: r.claimedModelInput ?? "",
      modelBinding: r.modelBinding,
    });
    const claim = main.claimedModelResolved;
    const raw = absolute(main);
    let rival = 0;
    if (claim && raw !== null) {
      for (const m of library.models) {
        if (m.id === claim.modelId || isSameBaseModelPair(claim, m)) continue;
        // Isolate each reference. No gallery-dependent verdict bonus or query name penalty.
        const other = await verifyEndpoint({
          ...options,
          claimedModel: m.id,
          permutations: 0,
          library: { ...library, models: [m], modelCount: 1 },
        });
        const value = absolute(other);
        if (value !== null) rival = Math.max(rival, value);
      }
    }
    const trial = raw === null ? null : score(raw, rival, policy);
    const confirmation = payload.confirmation;
    const linked = confirmation?.mainSampleCount === samples.length;
    results.push({
      id,
      n: samples.length,
      valid: main.queryStats.validResponses,
      current: main.matchScore,
      raw,
      rival,
      guarded: trial?.guarded ?? null,
      ...display(trial?.limited ?? null, confirmation?.verdict, linked),
    });
  }
  return { inventory, results };
}
