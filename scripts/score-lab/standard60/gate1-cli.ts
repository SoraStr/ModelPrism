import type { StandardScorePolicy } from "../../../src/core/index.js";
import { runGate1 } from "./gate1.js";

const arg = process.env.SCORE_LAB_POLICIES ?? process.argv[2] ?? "standard60-v5,standard60-v10";
const list = arg.split(",").map((s) => s.trim()).filter(Boolean) as StandardScorePolicy[];
const iidTrials = Number(process.env.SCORE_LAB_GATE1_TRIALS ?? 500);
const e2eTrials = Number(process.env.SCORE_LAB_GATE1_E2E ?? 150);

const res = await runGate1(list, { iidTrials, e2eTrials, verbose: true });
console.table(
  res.map((r) => ({
    policy: r.policy,
    pass: r.passed,
    self: r.selfPenalized,
    unbalDrop: r.unbalancedMaxDrop,
    max92: Number(r.iidMaxMean92.toFixed(3)),
    maxPosPct: Number(r.iidMaxPos92Pct.toFixed(1)),
    max98: Number(r.iidMaxMean98.toFixed(3)),
    depthDrift: Number(r.iidDepthDrift92.toFixed(3)),
    entDrift: Number(r.iidEntropyDrift92.toFixed(3)),
    holeDrift: Number(r.iidHoleDrift92.toFixed(3)),
    e2e95_3v3: Number((100 * r.e2eNarrow3v3Same95Ratio).toFixed(1)),
    e2e95_3v12: Number((100 * r.e2eNarrow3v12Same95Ratio).toFixed(1)),
  })),
);
