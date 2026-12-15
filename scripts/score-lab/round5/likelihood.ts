import assert from "node:assert/strict";
import { rgbToGeometry, type ProbeSample } from "../../../src/core/index.js";
import { cell } from "../datasets.js";
import { reasoning } from "./integrity.js";

export const channels = ["color", "syntax", "thinking", "tokens"] as const;
export type Channel = (typeof channels)[number];
export type Densities = Record<Channel, number[]>;

function format(s: ProbeSample) {
  const x = s.parsed.syntax;
  if (x && "letter_case" in x) return x.letter_case + "|" + x.has_hash;
  if (x && "space_after_comma" in x) return "comma|" + x.space_after_comma;
  return "other";
}
function bucket(s: ProbeSample) {
  const n = s.usage?.input_tokens;
  return n == null ? null : Math.min(256, Math.max(0, Math.floor(n)));
}

function features(s: ProbeSample) {
  return {
    rgb: rgbToGeometry(s.parsed.rgb!),
    syntax: format(s),
    thinking: reasoning(s),
    tokens: bucket(s),
  };
}
type Point = ReturnType<typeof features>;
export function bank(rows: ProbeSample[]) {
  const grouped = new Map<string, Point[]>();
  for (const s of rows) {
    if (!s.parsed.rgb || s.parsed.status !== "valid") continue;
    const k = cell(s),
      group = grouped.get(k) ?? [];
    group.push(features(s));
    grouped.set(k, group);
  }
  return grouped;
}

// Product model for observable channels. Use the same token support in
// both galleries. Missing reference telemetry has a uniform predictive prior.
export function likelihood(refs: ReturnType<typeof bank>[], s: ProbeSample): Densities {
  const k = cell(s),
    obs = features(s);
  const density: Densities = { color: [], syntax: [], thinking: [], tokens: [] };
  for (const ref of refs) {
    const support = ref.get(k) ?? [];
    const n = support.length;
    let kernel = 0,
      syntax = 0,
      thought = 0,
      token = 0,
      logged = 0;
    for (const v of support) {
      const d2 =
        (v.rgb[0] - obs.rgb[0]) ** 2 + (v.rgb[1] - obs.rgb[1]) ** 2 + (v.rgb[2] - obs.rgb[2]) ** 2;
      kernel += Math.exp(-d2 / (2 * 7.5 ** 2));
      syntax += Number(obs.syntax === v.syntax);
      thought += Number(obs.thinking === v.thinking);
      if (v.tokens !== null) {
        logged++;
        token += Number(obs.tokens === v.tokens);
      }
    }
    const broad = 1 / 100 ** 3;
    const c = n
      ? (0.95 * kernel) / (n * (Math.sqrt(2 * Math.PI) * 7.5) ** 3) + 0.05 * broad
      : broad;
    const f = (c * (syntax + 0.5)) / (n + 11 * 0.5);
    const t = (f * (thought + 0.5)) / (n + 1);
    density.color.push(c);
    density.syntax.push(f);
    density.thinking.push(t);
    density.tokens.push(obs.tokens === null ? t : (t * (token + 0.01)) / (logged + 257 * 0.01));
  }
  return density;
}

// The alternative is a per-observation uniform mixture of other references.
// Removing the source changes the denominator and its model count together.
export function ratios(observations: number[][], source: number) {
  assert(observations.length > 0);
  const n = observations[0].length;
  assert(n >= 3 && source >= 0 && source < n);
  const full = new Array<number>(n).fill(0),
    open = new Array<number>(n).fill(0);
  for (const p of observations) {
    assert(p.length === n);
    let total = 0,
      without = 0;
    for (let i = 0; i < n; i++) {
      total += p[i];
      if (i !== source) without += p[i];
    }
    for (let i = 0; i < n; i++) {
      full[i] += Math.log((p[i] * (n - 1)) / (total - p[i]));
      if (i !== source) open[i] += Math.log((p[i] * (n - 2)) / (without - p[i]));
    }
  }
  return {
    full: full.map((x) => x / observations.length),
    open: open.map((x, i) => (i === source ? null : x / observations.length)),
  };
}

export function anchors(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))];
  const scale = [at(0.05), at(0.2), at(2 / 3)];
  assert(scale.every(Number.isFinite) && scale[0] < scale[1] && scale[1] < scale[2]);
  return scale;
}
export function mapped(x: number, [lo, mid, hi]: number[]) {
  const y = x < mid ? 60 + (20 * (x - lo)) / (mid - lo) : 80 + (10 * (x - mid)) / (hi - mid);
  return Math.round(Math.max(0, Math.min(100, y)));
}

// Keep only the differences between input lengths in one query (or one
// reference). Do not borrow the minimum from any other model or window.
export function relativeUsage(samples: ProbeSample[]) {
  const logged = samples.flatMap((s) =>
    s.usage?.input_tokens == null ? [] : [s.usage.input_tokens],
  );
  const offset = logged.length ? Math.min(...logged) : 0;
  return samples.map((s) =>
    s.usage?.input_tokens == null
      ? s
      : { ...s, usage: { ...s.usage, input_tokens: s.usage.input_tokens - offset } },
  );
}
