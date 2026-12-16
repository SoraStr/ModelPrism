import assert from "node:assert/strict";
import { featureNames, offsets, samplesToPanel, features, widths } from "./features.js";
import { buildGallery, windowOf, type Corpus } from "../datasets.js";
import { tasks } from "../selection.js";
import { anchors, mapped } from "../round5/likelihood.js";

export const names = ["uniform", "task", "scale", "region", "format", "hard", "triplet"] as const;
export type Name = (typeof names)[number];
export type Model = { name: Name; weights: number[]; knots: number[] };
export interface Example {
  x: number[];
  positive: boolean;
  weight: number;
}
export function dot(a: number[], b: number[]) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Projected gradient on weighted logistic loss with diagonal nonnegative
// coefficients. For ranking, x is the impostor vector minus the genuine
// vector for the SAME query. Never center the ranking differences.
export function optimize(rows: Example[], rank: boolean) {
  const size = rows[0].x.length;
  const total = rows.reduce((s, r) => s + r.weight, 0);
  assert(total > 0 && rows.every((r) => r.x.length === size && r.weight >= 0));
  const mean = Array<number>(size).fill(0),
    rms = mean.slice();
  if (!rank)
    for (const { x, weight } of rows)
      for (let j = 0; j < size; j++) mean[j] += (weight * x[j]) / total;
  for (const { x, weight } of rows)
    for (let j = 0; j < size; j++) rms[j] += (weight * (x[j] - mean[j]) ** 2) / total;
  const std = rms.map((x) => Math.max(0.03, Math.sqrt(x)));
  const data = rows.map((r) => ({
    x: r.x.map((v, j) => (v - mean[j]) / std[j]),
    y: r.positive ? -1 : 1,
    w: r.weight / total,
  }));
  const ridge = 0.05;
  const step = 1 / (ridge + 0.25 * data.reduce((s, r) => s + r.w * (1 + dot(r.x, r.x)), 0));
  let intercept = 0;
  const w = Array<number>(size).fill(0);
  for (let iter = 0; iter < 600; iter++) {
    let db = 0;
    const grad = w.map((x) => ridge * x);
    for (const r of data) {
      const diff = (-r.y * r.w) / (1 + Math.exp(r.y * (intercept + dot(w, r.x))));
      db += diff;
      for (let j = 0; j < size; j++) grad[j] += diff * r.x[j];
    }
    if (!rank) intercept -= step * db;
    for (let j = 0; j < size; j++) w[j] = Math.max(0, w[j] - step * grad[j]);
  }
  // Intercept and centering are constants across pairs. Calibrate the
  // resulting squared distance independently using later positive windows.
  const coeff = w.map((x, j) => x / std[j]);
  const sum = coeff.reduce((s, x) => s + x, 0);
  assert(sum > 0 && Number.isFinite(sum));
  return coeff.map((x) => x / sum);
}

function collapse(v: number[], name: Name) {
  if (name === "task")
    return tasks.map(
      (_, j) => widths.reduce((a, _, k) => a + v[j * widths.length + k], 0) / widths.length,
    );
  if (name === "scale") return v.slice(0, offsets.regions);
  if (name === "region") return v.slice(0, offsets.syntax);
  return v;
}
export function learn(s3: Corpus, s5: Corpus, dev: string[], groups: Map<string, string>) {
  assert(dev.length >= 3 && dev.every((id) => groups.has(id)), "Missing training label or family");
  const refs = dev.map((id) => samplesToPanel(windowOf(s3, id, 1, 30)));
  const { hard } = buildGallery(s3, dev, 30);
  const train: Example[] = [],
    weighted: Example[] = [],
    ranking: Example[] = [],
    cal: number[][] = [];
  for (const [i, id] of dev.entries()) {
    const siblings = dev.filter((m) => m !== id && groups.get(m) === groups.get(id));
    for (let start = 4; start <= 28; start += 3) {
      const q = samplesToPanel(windowOf(s3, id, start, 30));
      const distances = refs.map((r) => features(r, q));
      for (const [j, x] of distances.entries()) {
        const positive = i === j;
        const weight = positive ? 1 : 1 / (dev.length - 1);
        train.push({ x, positive, weight });
        // Allocate half the negative mass uniformly, a quarter to siblings
        // and a quarter to the closest reference. Redistribute empty groups.
        const focus = positive
          ? 1
          : 0.5 * weight +
            0.25 * Number(dev[j] === hard.get(id)) +
            0.25 * (siblings.length ? Number(siblings.includes(dev[j])) / siblings.length : weight);
        weighted.push({ x, positive, weight: focus });
        if (!positive)
          ranking.push({ x: x.map((v, k) => v - distances[i][k]), positive: false, weight: focus });
      }
    }
    for (const start of [0, 3])
      cal.push(features(refs[i], samplesToPanel(windowOf(s5, id, start, 30))));
  }
  assert.equal(train.length, 9 * dev.length ** 2);
  assert.equal(cal.length, 2 * dev.length);
  return names.map((name) => {
    const weights = featureNames.map(() => 0);
    if (name === "uniform") weights.fill(1 / offsets.regions, 0, offsets.regions);
    else {
      const source = name === "triplet" ? ranking : name === "hard" ? weighted : train;
      const values = optimize(
        source.map((r) => ({ ...r, x: collapse(r.x, name) })),
        name === "triplet",
      );
      if (name === "task")
        for (let i = 0; i < offsets.regions; i++)
          weights[i] = values[Math.floor(i / widths.length)] / widths.length;
      else values.forEach((v, i) => (weights[i] = v));
    }
    return { name, weights, knots: anchors(cal.map((x) => -dot(x, weights))) };
  });
}
export function predict(x: number[], m: Model) {
  const evidence = -dot(x, m.weights);
  return { evidence, score: mapped(evidence, m.knots) };
}
