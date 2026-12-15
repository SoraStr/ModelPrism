import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cell, reparse, sha } from "../datasets.js";
import {
  type ProbeSample,
  type ReferenceLibraryData,
  resolveReferenceModel,
} from "../../../src/core/index.js";
import { aggregate } from "./robust.js";
import { independence, languageTest } from "./integrity.js";
import { mixture, crossCheck, pooledCheck } from "./mixture.js";
import { bank, likelihood } from "./likelihood.js";

interface Payload {
  samples?: ProbeSample[];
  stage1Samples?: ProbeSample[];
  samplesA?: ProbeSample[];
  samplesB?: ProbeSample[];
  report?: {
    claimedModelInput?: string;
    queryStats?: { plannedCalls?: number };
    modelBinding?: { claimedModelId?: string | null };
  };
  scoring?: Payload;
  outcomes?: { standardResult?: Payload; stealthResult?: Payload }[];
  confirmation?: {
    mainSampleCount: number;
    cellDiagnostics: { crossTrackCellEnergy: number | null }[];
  };
}

function confirmation(p: Payload, n: number) {
  const c = p.confirmation;
  if (!c?.cellDiagnostics) return null;
  const values = c.cellDiagnostics
    .map((d) => d.crossTrackCellEnergy)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return {
    sameCount: c.mainSampleCount === n,
    shared: values.length,
    total: c.cellDiagnostics.length,
    comparable: c.mainSampleCount === n && values.length >= 3,
    summary: values.length ? aggregate(values) : null,
  };
}

// The public gallery has aggregate RGB per cell, no sample-level telemetry.
// Restrict the mixture diagnostic to colour and references spanning the query.
function gallery(library: ReferenceLibraryData) {
  return library.models
    .filter((m) => !m.agentEnrollment)
    .map((m) => {
      const cells = { ...m.cells, ...m.implicitCells };
      const samples = Object.entries(cells).flatMap(([k, v]) =>
        v.rgb.map((rgb, i) => {
          const [task_id, lang] = k.split("|");
          const raw_text = "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("");
          return reparse({ task_id, lang, rep: i + 1, raw_text, format: "hex" } as ProbeSample);
        }),
      );
      return { id: m.id, ref: bank(samples) };
    });
}

// Opt-in local directory of anonymized filenames. Never publish raw answers,
// original paths, request IDs or URLs. No fitting or label recovery here.
export function auditCases(root: string, lib: ReferenceLibraryData) {
  const models = gallery(lib);
  const seen = new Set<string>();
  const results = [];
  const skipped: string[] = [];
  function diagnose(id: string, p: Payload, rows: ProbeSample[]) {
    const samples = rows.map(reparse);
    const planned = Math.max(samples.length, p.report?.queryStats?.plannedCalls ?? 0);
    const keys = new Set(samples.map(cell));
    const { stats, unique } = independence(samples, planned, keys.size);
    const all = p.stage1Samples?.length
      ? independence(
          [...p.stage1Samples.map(reparse), ...samples],
          planned + p.stage1Samples.length,
          keys.size,
        ).stats
      : null;
    const byLanguage = languageTest(unique);
    const ref =
      p.report?.modelBinding?.claimedModelId === null
        ? null
        : resolveReferenceModel(lib, p.report?.claimedModelInput ?? "");
    const bilingual = unique.filter((s) => s.lang === "en" || s.lang === "zh");
    const panel = models.filter((m) => bilingual.every((s) => m.ref.has(cell(s))));
    const index = panel.findIndex((m) => m.id === ref?.id);
    let signal = null;
    if (
      !stats.defer &&
      index >= 0 &&
      panel.length >= 2 &&
      ["zh", "en"].every((l) => bilingual.some((s) => s.lang === l))
    ) {
      const refs = panel.map((m) => m.ref);
      const x = bilingual.map((s) => ({
        lang: s.lang,
        task: s.task_id,
        density: likelihood(refs, s).color,
      }));
      const mix = mixture(x, index);
      const check = crossCheck(x, index);
      signal = {
        pooled: pooledCheck(x, index),
        count: x.length,
        refs: panel.length,
        mixed: mix.mixed,
        byLanguage: mix.byLanguage,
        gain: mix.gain,
        languageGain: mix.languageGain,
        held: check ? mix.mixed && check.passes : null,
      };
    }
    return {
      id,
      n: rows.length,
      ...stats,
      combined: all,
      byLanguage,
      signal,
      confirmation: confirmation(p, samples.length),
    };
  }
  const inputs = readdirSync(root, { withFileTypes: true })
    .filter((f) => f.isFile() && /^[a-z0-9]{1,16}\.json$/i.test(f.name))
    .map((f) => f.name)
    .sort();
  for (const file of inputs) {
    const id = file.slice(0, -5);
    const bytes = readFileSync(join(root, file)),
      digest = sha(bytes);
    if (seen.has(digest)) continue;
    seen.add(digest);
    const doc: Payload = JSON.parse(bytes.toString());
    const p = doc.scoring ?? doc;
    const parts: [string, Payload, ProbeSample[] | undefined][] = [];
    if (p.outcomes)
      p.outcomes.forEach((o, i) => {
        if (o.standardResult)
          parts.push([id + "." + (i + 1), o.standardResult, o.standardResult.samples]);
        if (o.stealthResult)
          parts.push([id + "." + (i + 1) + "s", o.stealthResult, o.stealthResult.samples]);
      });
    else if (p.samplesA && p.samplesB)
      parts.push([id + "A", p, p.samplesA], [id + "B", p, p.samplesB]);
    else parts.push([id, p, p.samples]);
    if (!parts.length) skipped.push(id);
    for (const [label, part, rows] of parts) {
      if (
        !rows?.length ||
        !rows.every((s) => s.task_id && typeof s.raw_text === "string" && s.lang)
      ) {
        skipped.push(label);
        continue;
      }
      results.push(diagnose(label, part, rows));
    }
  }
  return {
    files: inputs.length,
    unique: seen.size,
    digest: sha([...seen].sort().join("|")),
    skipped,
    results,
  };
}
