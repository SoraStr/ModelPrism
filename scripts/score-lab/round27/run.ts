import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProbeSample, ReferenceLibraryData, ThresholdsData, VerificationReport } from "../../../src/core/index.js";
import { scoreLabOut, sha } from "../datasets.js";
import { verifyLegacy } from "../legacy.js";
import { identity } from "../round9/panel.js";
import { asWindow } from "../round12/collect.js";
import { csv } from "../round12/report.js";
import { primary, studies } from "../round26/studies.js";
import { stress } from "../round26b/controls.js";
import { observe } from "./notice.js";

const out = join(scoreLabOut, "round27");
const hashes: Record<string, string> = {};
function load(name: string) {
  const bytes = readFileSync(`public/data/${name}.json`);
  hashes[name] = sha(bytes);
  return JSON.parse(bytes.toString());
}
const library: ReferenceLibraryData = load("reference-library");
const thresholds: ThresholdsData = load("thresholds");
function counters() {
  return { total: 0, withInput: 0, withId: 0, matched: 0, high: 0, notice: 0, highNotice: 0,
    varianceOnly: 0, highVarianceOnly: 0, generalSignal: 0, generalNamesSplit: 0, routingSignal: 0,
    alreadyRechecking: 0 };
}
const groups = new Map<string, ReturnType<typeof counters> & { study: string; side: string }>();
const routes = new Map<string, Set<string>>();
let folds = 0, windows = 0;
for (const f of studies(library, hashes, 0, 1)) {
  const { study } = f;
  function record(route: string, samples: ProbeSample[], side: string, report: VerificationReport) {
    assert.equal(report.claimedModelResolved?.modelId, identity(route));
    assert.equal(report.stageUsed, "stage1");
    assert.equal(report.queryStats.plannedCalls, 60);
    const key = `${study}|${side}`;
    const row = groups.get(key) ?? { study, side, ...counters() };
    const o = observe(report, samples);
    row.total++;
    row.withInput += Number(samples.some((s) => (s.usage?.input_tokens ?? 0) > 0));
    row.withId += Number(samples.some((s) => !!s.response_id));
    row.highNotice += Number(o.high && o.notice);
    row.highVarianceOnly += Number(o.high && o.varianceOnly);
    for (const k of Object.keys(o) as (keyof typeof o)[]) row[k] += Number(o[k]);
    if (o.notice) {
      const affected = routes.get(key) ?? new Set<string>();
      affected.add(route);
      routes.set(key, affected);
    }
    groups.set(key, row);
  }
  const verify = (route: string, samples: ProbeSample[]) => verifyLegacy({
    library: f.library, thresholds, claimedModel: identity(route), samples, plannedCalls: 60, stage: "stage1", locale: "zh-CN",
  });
  for (const [route, rows] of f.queries) {
    const samples = asWindow(rows);
    record(route, samples, "same", await verify(route, samples));
    windows++;
  }
  // Use the exact same artificial billing split on UNMIXED answers. This
  // distinguishes detection of the injected signal from detection of a swap.
  const paired: { route: string; samples: ProbeSample[] }[] = [];
  await stress(f, thresholds, (route, samples, side, report) => {
    record(route, samples, side, report);
    if (side === "far_third_telemetry") {
      const original = asWindow(f.queries.get(route)!);
      paired.push({ route, samples: original.map((s, i) => ({ ...s, response_id: undefined, usage: samples[i].usage })) });
    }
  });
  for (const { route, samples } of paired) {
    record(route, samples, "same_split_billing", await verify(route, samples));
  }
  if (++folds % 25 === 0) console.log(`round27: ${folds} folds, ${windows} queries`);
}
for (const { study, start, end, size } of primary) {
  assert.equal(groups.get(`${study}|same`)?.total, 2 * (end - start) * size);
  for (const side of ["near_third", "near_language", "far_third", "far_language", "far_third_telemetry", "same_split_billing"]) {
    assert.equal(groups.get(`${study}|${side}`)?.total, 6 * size);
  }
}
assert.equal(windows, 26656);
const summary = [...groups].map(([key, row]) => ({ ...row, noticeRoutes: routes.get(key)?.size ?? 0 }));
for (const path of ["round27/run", "round27/notice", "round26/studies", "round26b/controls", "round5/mixture", "legacy"]) {
  hashes[path] = sha(readFileSync(`scripts/score-lab/${path}.ts`));
}
for (const path of ["core/verdict", "core/metrics", "web/easy/planBuilder"]) hashes[path] = sha(readFileSync(`src/${path}.ts`));
mkdirSync(out, { recursive: true });
csv(out, "summary", summary);
writeFileSync(join(out, "manifest.json"), JSON.stringify({ hashes, folds, windows }, null, 2) + "\n");
console.log({ folds, windows, out });
