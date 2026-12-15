import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rgbToGeometry, type ProbeSample } from "../../../src/core/index.js";
import { cell, reparse, sha } from "../datasets.js";

type RGB = [number, number, number];
export interface Observation {
  center: RGB;
  n: number;
}
export type Window = Map<string, Observation>;
export interface Prior {
  center: RGB;
  family: number;
  model: number;
  deployment: number;
  noise: number;
}
export const variants = ["separate", "family", "channel"] as const;
export type Variant = (typeof variants)[number];

const zero = (): RGB => [0, 0, 0];
function add(target: RGB, value: RGB, weight: number) {
  for (let d = 0; d < 3; d++) target[d] += value[d] * weight;
}
function sq(x: RGB, y: RGB) {
  return (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
}
function group<T>(xs: T[], key: (x: T) => string) {
  const map = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(x);
  }
  return map;
}
function observation(rows: ProbeSample[]): Observation {
  const center = zero();
  for (const row of rows) add(center, rgbToGeometry(row.parsed.rgb!), 1 / rows.length);
  return { center, n: rows.length };
}
export function windowMeans(samples: ProbeSample[]): Window {
  const rows = samples.filter((r) => r.parsed.status === "valid" && r.parsed.rgb);
  return new Map([...group(rows, cell)].map(([k, v]) => [k, observation(v)]));
}

// Empirical Bayes. Estimate one scalar variance per RGB axis for each task.
// Pool within-provider residuals and use the unequal group size correction
// in a nested one-way method-of-moments estimate. No gateway names leave fit.
export function fitTask(rows: ProbeSample[], groups: Map<string, string>): Prior {
  const centers: RGB[] = [],
    byFamily = new Map<string, RGB[]>();
  let residual = 0,
    df = 0,
    between = 0,
    providerDf = 0,
    effective = 0;
  let concentration = 0,
    invSize = 0;
  for (const [id, model] of group(rows, (r) => r.claimed_model!)) {
    const family = groups.get(id);
    assert(family, "Missing development family");
    const mu = observation(model).center;
    centers.push(mu);
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family)!.push(mu);
    const channels = group(model, (r) => r.provider ?? "");
    let sumSq = 0;
    for (const batch of channels.values()) {
      const { center, n } = observation(batch);
      for (const s of batch) residual += sq(rgbToGeometry(s.parsed.rgb!), center) / 3;
      df += n - 1;
      between += (n * sq(mu, center)) / 3;
      sumSq += n * n;
    }
    providerDf += channels.size - 1;
    effective += model.length - sumSq / model.length;
    concentration += sumSq / model.length ** 2;
    invSize += 1 / model.length;
  }
  const m = centers.length;
  assert(df > 0 && m > 1);
  const noise = Math.max(1, residual / df);
  const deployment = providerDf ? Math.max(0, (between - providerDf * noise) / effective) : 0;
  const center = zero();
  for (const c of centers) add(center, c, 1 / m);
  const samplingNoise = (noise * invSize + deployment * concentration) / m;
  const total = Math.max(
    1,
    centers.reduce((s, c) => s + sq(c, center), 0) / (3 * (m - 1)) - samplingNoise,
  );
  let within = 0;
  for (const family of byFamily.values()) {
    const f = zero();
    for (const c of family) add(f, c, 1 / family.length);
    for (const c of family) within += sq(c, f) / 3;
  }
  const model =
    m === byFamily.size
      ? total
      : Math.min(total, Math.max(1, within / (m - byFamily.size) - samplingNoise));
  return { center, noise, deployment, model, family: total - model };
}

export function fitPriors(root: string, groups: Map<string, string>, digest: string) {
  const data = readFileSync(
    join(root, "extensions/live_validation_20261111/data/s3a_hueprint_locked64_n30.jsonl"),
  );
  assert.equal(sha(data), digest);
  const rows = data
    .toString()
    .trim()
    .split("\n")
    .map((line) => reparse(JSON.parse(line)))
    .filter(
      (s) => s.lang === "en" && s.temperature === 1 && s.rep >= 4 && s.rep <= 30 && s.parsed.rgb,
    );
  return new Map([...group(rows, (r) => r.task_id)].map(([t, v]) => [t, fitTask(v, groups)]));
}

function noiseOf(p: Prior, n: number, mode: Variant) {
  return mode === "channel" ? p.deployment + p.noise / n : (p.noise + p.deployment) / n;
}

// Integrate the shared family mean, then the model mean conditional on it.
// The target contributes once to the family likelihood. A removed observation
// is excluded even if it is a sibling of the claimed model.
export function posterior(p: Prior, own: Observation, siblings: Observation[], mode: Variant) {
  const shared = mode === "separate" ? 0 : p.family;
  const model = p.model + p.family - shared;
  const mu = zero();
  let v = 0;
  if (shared > 0) {
    let precision = 1 / shared;
    add(mu, p.center, precision);
    for (const s of [own, ...siblings]) {
      const w = 1 / (model + noiseOf(p, s.n, mode));
      add(mu, s.center, w);
      precision += w;
    }
    v = 1 / precision;
    for (let d = 0; d < 3; d++) mu[d] *= v;
  } else add(mu, p.center, 1);
  const r = noiseOf(p, own.n, mode);
  const gain = model / (model + r);
  const center = zero();
  add(center, own.center, gain);
  add(center, mu, 1 - gain);
  return { center, variance: r * gain + (1 - gain) ** 2 * v };
}

export function predictive(
  query: Window,
  own: Window,
  siblings: Window[],
  priors: Map<string, Prior>,
  mode: Variant,
) {
  let sum = 0,
    n = 0;
  for (const [key, y] of query) {
    const x = own.get(key);
    if (!x) continue;
    // Only the hyperparameters transfer from English. The actual family,
    // target and query observations always match on both task and language.
    const p = priors.get(key.split("|")[0]);
    assert(p, "Unknown task");
    const peers = siblings.flatMap((r) => (r.has(key) ? [r.get(key)!] : []));
    const m = posterior(p, x, peers, mode);
    const r = noiseOf(p, y.n, mode);
    const v0 = p.model + p.family + r,
      v1 = m.variance + r;
    sum +=
      0.5 * (3 * Math.log(v0 / v1) + sq(y.center, p.center) / v0 - sq(y.center, m.center) / v1);
    n++;
  }
  assert(n >= 4, "Insufficient comparable cells");
  return sum / n;
}
