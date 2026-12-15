import assert from "node:assert/strict";
import type { ProbeSample } from "../../../src/core/index.js";
import { cell } from "../datasets.js";

export interface Evidence {
  lang: string;
  density: number[];
}

// Compare a single component against a claim + one alternative. The same
// alternative is used for both languages. The gain is diagnostic only.
export function mixture(data: Evidence[], claim: number) {
  const n = data[0]?.density.length;
  assert(n > 1 && claim >= 0 && claim < n);
  const counts = data.reduce((v, s) => v + Number(s.lang === "en"), 0);
  assert(counts && counts < data.length && data.every((x) => x.lang === "zh" || x.lang === "en"));
  const line = Math.log(20 * (n - 1) * 25);
  let single = -Infinity,
    pooled = -Infinity,
    conditional = -Infinity;
  let best = -1,
    alternative = -1,
    shareEn = 0,
    shareZh = 0;
  for (let i = 0; i < n; i++) {
    if (i === claim) continue;
    const en = [0, 0, 0, 0, 0],
      zh = [0, 0, 0, 0, 0];
    for (const row of data) {
      const a = row.density[claim],
        b = row.density[i];
      const target = row.lang === "en" ? en : zh;
      for (let j = 0; j <= 4; j++) target[j] += Math.log(a * (1 - j / 4) + b * (j / 4));
    }
    for (const j of [0, 4])
      if (en[j] + zh[j] > single) {
        single = en[j] + zh[j];
        best = j === 0 ? claim : i;
      }
    for (let j = 0; j <= 4; j++) pooled = Math.max(pooled, en[j] + zh[j]);
    const e = Math.max(...en),
      z = Math.max(...zh);
    if (e + z > conditional) {
      conditional = e + z;
      alternative = i;
      shareEn = en.indexOf(e) / 4;
      shareZh = zh.indexOf(z) / 4;
    }
  }
  const gain = conditional - single,
    languageGain = conditional - pooled;
  return {
    best,
    alternative,
    shareEn,
    shareZh,
    line,
    gain,
    languageGain,
    mixed: gain > line,
    byLanguage: languageGain > line,
  };
}

export function splice(a: ProbeSample[], b: ProbeSample[], mode: "third" | "language") {
  const key = (r: ProbeSample) => cell(r) + "|" + r.rep;
  const other = new Map(b.map((s) => [key(s), s]));
  const first = Math.min(...a.map((s) => s.rep));
  return a.map((s) => {
    const replacement = other.get(key(s));
    assert(replacement, "No paired alternative trial");
    const swap = mode === "language" ? s.lang === "zh" : s.rep === first;
    return swap ? replacement : s;
  });
}

export function crossCheck(rows: (Evidence & { task: string })[], claim: number) {
  const tasks = [...new Set(rows.map((r) => r.task))].sort();
  const half = new Set(tasks.filter((_, i) => i % 2 === 0));
  const gains = [];
  let line = 0;
  for (const inside of [true, false]) {
    const train = rows.filter((s) => half.has(s.task) === inside);
    const test = rows.filter((s) => half.has(s.task) !== inside);
    if (
      ["en", "zh"].some((l) => !train.some((s) => s.lang === l) || !test.some((s) => s.lang === l))
    )
      return null;
    const m = mixture(train, claim);
    line = m.line;
    let gain = 0;
    for (const { lang, density: p } of test) {
      const w = lang === "en" ? m.shareEn : m.shareZh;
      gain += Math.log(((1 - w) * p[claim] + w * p[m.alternative]) / p[m.best]);
    }
    gains.push(gain);
  }
  return { gains, passes: gains.every((x) => x > 0) && gains[0] + gains[1] > line };
}

// Soften the effect of a reference missing a mode with only three samples.
// Pool over models for the same observed cell, never over query answers.
export function pooledCheck(rows: (Evidence & { task: string })[], claim: number) {
  const softened = rows.map((r) => {
    const avg = r.density.reduce((a, b) => a + b, 0) / r.density.length;
    return { ...r, density: r.density.map((v) => 0.8 * v + 0.2 * avg) };
  });
  const result = mixture(softened, claim);
  const validation = crossCheck(softened, claim);
  return {
    mixed: result.mixed,
    language: result.byLanguage,
    retained: result.mixed && !!validation?.passes,
  };
}
