import assert from "node:assert/strict";
import {
  computeAggregateDistance,
  groupSamplesByCell,
  type ThresholdsData,
  type ProbeSample,
} from "../../../src/core/index.js";
import { atCoverage } from "../analysis.js";
import { cell, type Corpus, windowOf } from "../datasets.js";
import { score, type Policy } from "../scoring.js";
import { aggregators, query, robustScores } from "./robust.js";
import {
  channels,
  relativeUsage,
  bank,
  likelihood,
  ratios,
  anchors,
  mapped,
  type Channel,
} from "./likelihood.js";
import { mixture, splice, crossCheck, pooledCheck } from "./mixture.js";
import { independence, languageTest } from "./integrity.js";

export function scaleFrom(s3: Corpus, s5: Corpus, ids: string[]) {
  const refs = ids.map((id) => bank(windowOf(s3, id, 1, 30)));
  const relative = ids.map((id) => bank(relativeUsage(windowOf(s3, id, 1, 30))));
  const centered: number[] = [];
  const values = channels.map(() => [] as number[]);
  ids.forEach((id, i) => {
    for (const start of [0, 3]) {
      const samples = windowOf(s5, id, start, 30);
      const obs = samples.map((s) => likelihood(refs, s));
      centered.push(
        ratios(
          relativeUsage(samples).map((s) => likelihood(relative, s).tokens),
          i,
        ).full[i],
      );
      channels.forEach((name, k) =>
        values[k].push(
          ratios(
            obs.map((x) => x[name]),
            i,
          ).full[i],
        ),
      );
    }
  });
  return {
    ...(Object.fromEntries(channels.map((k, i) => [k, anchors(values[i])])) as Record<
      Channel,
      number[]
    >),
    relative: anchors(centered),
  };
}

export function integrityStress(rows: ProbeSample[]) {
  const original = rows.map((r, i) => ({ ...r, response_id: String(i) }));
  const keys = [...new Set(rows.map(cell))].sort();
  const affected = new Set(keys.slice(0, Math.floor(0.7 * keys.length)));
  const replay = original.map((r) =>
    affected.has(cell(r)) ? original.find((t) => cell(t) === cell(r))! : r,
  );
  const rewritten = replay.map((r, i) => ({ ...r, response_id: String(i) }));
  return [original, replay, rewritten].map(
    (xs) => independence(xs, rows.length, keys.length).stats,
  );
}

const methods = [...aggregators, ...channels, "shift60", "relative"] as const;
type Method = (typeof methods)[number];
type Comparison = { source: number; claim: number; full: number; open: number; family: boolean };
function summary(rows: Comparison[], target: number) {
  const pos = rows.filter((r) => r.source === r.claim).map((r) => r.full);
  const neg = rows.filter((r) => r.source !== r.claim),
    family = neg.filter((r) => r.family);
  const { cut, count, fraction } = atCoverage(pos, target);
  const high = (xs: number[], cutoff: number) => xs.filter((x) => x >= cutoff).length;
  return {
    n: pos.length,
    wrong: neg.length,
    relatives: family.length,
    under60: pos.length - high(pos, 60),
    same80: high(pos, 80),
    same90: high(pos, 90),
    wrong90: high(
      neg.map((r) => r.full),
      90,
    ),
    open90: high(
      neg.map((r) => r.open),
      90,
    ),
    familyOpen90: high(
      family.map((r) => r.open),
      90,
    ),
    target,
    cut,
    fraction,
    matchedWrong: count(neg.map((r) => r.full)),
    matchedOpen: count(neg.map((r) => r.open)),
    matchedFamily: count(family.map((r) => r.open)),
  };
}

export function panel(
  ref: Corpus,
  q: Corpus,
  families: Map<string, string>,
  policy: Policy,
  thresholds: ThresholdsData,
  scales: ReturnType<typeof scaleFrom>,
  target: number,
) {
  const ids = [...ref.keys()].sort();
  assert.deepEqual(ids, [...q.keys()].sort());
  const refs = ids.map((m) => ref.get(m)!);
  const cells = refs.map((r) => groupSamplesByCell(r));
  const densities = refs.map(bank);
  const relativeBanks = refs.map((r) => bank(relativeUsage(r)));
  const queries = ids.map((id) => q.get(id)!);
  const obs = queries.map((rows) =>
    rows.map((s) => (s.parsed.rgb ? likelihood(densities, s) : null)),
  );
  const rows = new Map(methods.map((method) => [method, [] as Comparison[]]));
  const stress = [];
  const rawAnchor: number[][] = [];
  const mix: (ReturnType<typeof mixture> & {
    mode: string;
    id: string;
    other: string;
    score: number;
    identified: boolean;
    held: boolean;
    pooled: ReturnType<typeof pooledCheck>;
    heldGain: number[] | null;
  })[] = [];
  const errors: { name: Method; source: string; claim: string; full: number; open: number }[] = [];
  for (const [i, samples] of queries.entries()) {
    const { cells: qc, withReason } = query(samples);
    const colors = cells.map((rc) => robustScores(rc, qc, withReason, thresholds));
    rawAnchor.push(colors.map((c) => c.mean));
    const valid = obs[i].filter((x) => x != null);
    const family = ids.map((id) => families.get(id) === families.get(ids[i]));
    assert(families.get(ids[i]));
    const add = (name: Method, j: number, full: number, open: number) => {
      rows.get(name)!.push({ source: i, claim: j, full, open, family: family[j] });
      if (i !== j && open >= 90) errors.push({ name, source: ids[i], claim: ids[j], full, open });
    };
    for (const name of aggregators) {
      const raw = colors.map((c) => c[name]);
      const top = raw
        .map((_, k) => k)
        .sort((a, b) => raw[b] - raw[a])
        .slice(0, 3);
      raw.forEach((v, j) => {
        const apply = (removed: number) =>
          score(v, raw[top.find((k) => k !== j && k !== removed)!], policy).limited;
        add(name, j, apply(-1), apply(i));
      });
    }
    for (const name of channels) {
      const relative = ratios(
        valid.map((v) => v[name]),
        i,
      );
      relative.full.forEach((v, j) =>
        add(name, j, mapped(v, scales[name]), mapped(relative.open[j] ?? v, scales[name])),
      );
    }
    const shifted = samples.map((s) =>
      s.usage?.input_tokens == null
        ? s
        : { ...s, usage: { ...s.usage, input_tokens: s.usage.input_tokens + 60 } },
    );
    const relative = relativeUsage(samples);
    assert.deepEqual(
      relative.map((s) => s.usage?.input_tokens),
      relativeUsage(shifted).map((s) => s.usage?.input_tokens),
    );
    const rel = ratios(
      relative.filter((s) => s.parsed.rgb).map((s) => likelihood(relativeBanks, s).tokens),
      i,
    );
    rel.full.forEach((v, j) =>
      add("relative", j, mapped(v, scales.relative), mapped(rel.open[j] ?? v, scales.relative)),
    );
    const moved = ratios(
      shifted.filter((s) => s.parsed.rgb).map((s) => likelihood(densities, s).tokens),
      i,
    );
    moved.full.forEach((v, j) =>
      add("shift60", j, mapped(v, scales.tokens), mapped(moved.open[j] ?? v, scales.tokens)),
    );
    // Contaminate a single cell in turn, keeping the response metadata unchanged.
    const changes = aggregators.map(() => [] as number[]);
    for (const k of Object.keys(qc)) {
      const opposite = qc[k].rgb_arr.map(
        (p) => p.map((x) => (x < 50 ? 255 : 0)) as [number, number, number],
      );
      const altered = groupSamplesByCell(
        samples
          .filter((s) => cell(s) === k && s.parsed.rgb)
          .map((s, r) => {
            const rgb = opposite[r];
            return {
              ...s,
              parsed: {
                ...s.parsed,
                rgb,
                canonical_hex: "#" + rgb.map((x) => (x ? "FF" : "00")).join(""),
                voxel_bin_8: rgb.map((x) => (x ? 7 : 0)).join("_"),
              },
            };
          }),
      );
      const after = robustScores(cells[i], { ...qc, ...altered }, withReason, thresholds);
      aggregators.forEach((name, k) => changes[k].push(Math.abs(after[name] - colors[i][name])));
    }
    stress.push({
      id: ids[i],
      changes,
      integrity: integrityStress(samples),
      language: languageTest(samples.filter((s) => s.parsed.status === "valid")),
    });
    if (samples.length !== 60) continue;
    const distances = cells.map((rc, j) =>
      j === i
        ? NaN
        : computeAggregateDistance(cells[i], rc, { includeReasoningSideChannel: false })!.metrics
            .hybrid,
    );
    const sorted = ids
      .map((_, j) => j)
      .filter((j) => i !== j)
      .sort((a, b) => distances[a] - distances[b]);
    const alt = { near: sorted[0], far: sorted.at(-1)! };
    const index = new Map<ProbeSample, number[]>();
    for (const j of [i, alt.near, alt.far])
      queries[j].forEach((s, k) => {
        const p = obs[j][k];
        if (p) index.set(s, p.color);
      });
    function evaluate(mode: string, batch: ProbeSample[], j: number) {
      const evidence = batch.flatMap((s) =>
        index.has(s) ? [{ task: s.task_id, lang: s.lang, density: index.get(s)! }] : [],
      );
      const result = mixture(evidence, i);
      const held = crossCheck(evidence, i);
      const mixedQuery = query(batch);
      const raw =
        batch === samples
          ? colors.map((r) => r.mean)
          : cells.map(
              (c) => robustScores(c, mixedQuery.cells, mixedQuery.withReason, thresholds).mean,
            );
      const original = score(raw[i], Math.max(...raw.filter((_, k) => k !== i)), policy).limited;
      mix.push({
        mode,
        score: original,
        pooled: pooledCheck(evidence, i),
        held: result.mixed && !!held?.passes,
        heldGain: held?.gains ?? null,
        id: ids[i],
        other: ids[j],
        ...result,
        identified: result.alternative === j,
      });
    }
    evaluate("clean", samples, i);
    for (const [kind, j] of Object.entries(alt)) {
      evaluate(kind + "-pure", queries[j], j);
      for (const mode of ["third", "language"] as const) {
        evaluate(kind + "-" + mode, splice(samples, queries[j], mode), j);
      }
    }
  }
  const metrics = methods.map((method) => ({ method, ...summary(rows.get(method)!, target) }));
  return { metrics, stress, mix, errors, rawAnchor };
}
