import assert from "node:assert/strict";
import type { ProbeSample } from "../../../src/core/index.js";
import { cell } from "../datasets.js";

export function reasoning(s: ProbeSample) {
  return Boolean(
    s.parsed.has_reasoning_trace ||
      s.explicit_reasoning ||
      s.parsed.reasoning_char_len ||
      (s.usage?.reasoning_tokens ?? 0) > 0 ||
      (s.anthropic_telemetry?.has_thinking_block && s.usage?.reasoning_tokens == null),
  );
}

// This is an upper-bound proxy when IDs change or are absent. A repeated
// colour alone never identifies a replay. Keep planned coverage after merging.
export function independence(rows: ProbeSample[], planned: number, plannedCells: number) {
  assert(planned >= rows.length && plannedCells > 0);
  const groups = new Map<string, number>();
  const support = new Map<string, number>();
  const unique: ProbeSample[] = [];
  let withId = 0,
    valid = 0;
  for (const [i, s] of rows.entries()) {
    if (s.parsed.status !== "valid") continue;
    valid++;
    if (s.response_id) withId++;
    const ck = cell(s);
    const k = s.response_id
      ? JSON.stringify([ck, s.response_id, s.raw_text, s.explicit_reasoning ?? ""])
      : "unidentified" + i;
    if (!groups.has(k)) {
      support.set(ck, (support.get(ck) ?? 0) + 1);
      unique.push(s);
    }
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  const kish = valid ? valid ** 2 / [...groups.values()].reduce((s, n) => s + n * n, 0) : 0;
  const supported = [...support.values()].filter((n) => n >= 2).length;
  return {
    unique,
    stats: {
      planned,
      valid,
      withId,
      clusters: unique.length,
      kish,
      supported,
      plannedCells,
      defer: kish < 0.4 * planned || supported < 0.6 * plannedCells,
    },
  };
}

function choose(n: number, k: number) {
  let v = 1;
  for (let i = 1; i <= k; i++) v = (v * (n - i + 1)) / i;
  return v;
}

// Under exchangeability within each task, condition on the observed margins.
// Missing reasoning telemetry means "no observed signal", not no reasoning.
export function languageTest(rows: ProbeSample[]) {
  const tasks = new Map<string, number[]>();
  for (const s of rows) {
    if (s.lang !== "en" && s.lang !== "zh") continue;
    const counts = tasks.get(s.task_id) ?? [0, 0, 0, 0];
    counts[(s.lang === "zh" ? 2 : 0) + Number(reasoning(s))]++;
    tasks.set(s.task_id, counts);
  }
  let observed = 0,
    expected = 0,
    informative = 0,
    zhNoSignal = 0;
  let pmf = [1];
  for (const [a, b, c, d] of tasks.values()) {
    const n = a + b + c + d,
      k = a + c;
    if ((!a && !b) || (!c && !d)) continue;
    observed += a;
    expected += ((a + b) * k) / n;
    zhNoSignal += c;
    if (!k || k === n) {
      pmf = Array(a).fill(0).concat(pmf);
      continue;
    }
    informative++;
    const next = Array(pmf.length + Math.min(k, a + b)).fill(0);
    for (let i = Math.max(0, k - c - d); i <= Math.min(k, a + b); i++) {
      const prob = (choose(a + b, i) * choose(c + d, k - i)) / choose(n, k);
      pmf.forEach((v, j) => {
        next[i + j] += v * prob;
      });
    }
    pmf = next;
  }
  const tail = pmf.reduce(
    (sum, v, i) => sum + (Math.abs(i - expected) >= Math.abs(observed - expected) - 1e-10 ? v : 0),
    0,
  );
  return {
    enNoSignal: observed,
    zhNoSignal,
    informative,
    p: informative ? Math.min(1, tail) : null,
  };
}
