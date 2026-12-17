import { verifyLegacy } from "./legacy.js";
import assert from "node:assert/strict";
import {
  type VerificationReport,
  type ThresholdsData,
} from "../../src/core/index.js";
import { buildGallery, loadCorpora, windowOf } from "./datasets.js";

export function absolute(report: VerificationReport): number | null {
  const b = report.scoreBreakdown;
  if (
    !report.claimedModelResolved ||
    report.insufficientData ||
    report.insufficientReference ||
    b?.primaryColorScore == null ||
    b.hybridColorScore == null
  )
    return null;
  return Math.round(0.7 * b.primaryColorScore + 0.3 * b.hybridColorScore);
}

export interface Features {
  raw: number;
  energy: number;
  hybrid: number;
  u: number;
  soft: number;
}

export function features(report: VerificationReport): Features | null {
  const raw = absolute(report);
  const m = report.claimedModelResolved?.metrics;
  if (raw == null || m?.u_reg_clipped == null) return null;
  return {
    raw,
    energy: m.energy_reg,
    hybrid: m.hybrid,
    u: m.u_reg_clipped,
    soft: m.soft_voxel_jsd,
  };
}

export type Split = "fit" | "cal" | "quick" | "standard";
export interface Pair extends Features {
  split: Split;
  source: string;
  claim: string;
  start: number;
  hard: boolean;
  old: number;
  absent: number | null;
  rival: number;
  absentRival: number;
}

export async function labeled(
  root: string,
  hashes: Record<string, string>,
  thresholds: ThresholdsData,
) {
  const { s3, s5, s6, dev, test } = loadCorpora(root, hashes);
  const rows: Pair[] = [];
  for (const budget of [30, 60] as const) {
    for (const isDev of [true, false]) {
      if (budget === 60 && isDev) continue;
      const ids = isDev ? dev : test;
      const { library, hard } = buildGallery(isDev ? s3 : s6, ids, budget);
      for (const source of ids) {
        const reduced = {
          ...library,
          models: library.models.filter((m) => m.id !== source),
          modelCount: library.modelCount - 1,
        };
        const windows: [Split, number][] = isDev
          ? Array.from({ length: 9 }, (_, i) => ["fit", 4 + 3 * i] as [Split, number])
          : [[budget === 30 ? "quick" : "standard", 4]];
        if (isDev) windows.push(["cal", 0], ["cal", 3]);
        for (const [split, start] of windows) {
          const samples = windowOf(
            split === "fit" ? s3 : split === "cal" ? s5 : s6,
            source,
            start,
            budget,
          );
          const query = {
            library,
            thresholds,
            samples,
            stage: "stage1" as const,
            plannedCalls: budget,
          };
          const batch: Pair[] = [];
          for (const claim of ids) {
            const main = await verifyLegacy({ ...query, claimedModel: claim });
            const f = features(main);
            assert(f && main.claimedModelResolved?.modelId === claim);
            let absent: number | null = null;
            if (!isDev && claim !== source) {
              const open = await verifyLegacy({
                ...query,
                claimedModel: claim,
                library: reduced,
              });
              assert.deepEqual(
                features(open),
                f,
                "Removing an unrelated entry altered absolute features",
              );
              absent = open.matchScore;
            }
            batch.push({
              split,
              start,
              source,
              claim,
              hard: hard.get(source) === claim,
              old: main.matchScore,
              absent,
              ...f,
              rival: 0,
              absentRival: 0,
            });
          }
          for (const pair of batch) {
            const rest = batch.filter((c) => c !== pair);
            pair.rival = Math.max(...rest.map((c) => c.raw));
            pair.absentRival = Math.max(
              ...rest.filter((c) => c.claim !== source).map((c) => c.raw),
            );
            rows.push(pair);
          }
        }
      }
      console.log("Completed", isDev ? "development" : "test", budget, "probes per query");
    }
  }
  return rows;
}
