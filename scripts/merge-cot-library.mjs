#!/usr/bin/env node
/**
 * Merge collected OpenRouter CoT-low (and new-model) JSONL samples into
 * public/data/reference-library.json as a dual-profile library:
 *   - Existing models preserve `cells` / `implicitCells` (standard/CoT-OFF baseline)
 *     and gain `cotCells` / `cotImplicitCells` (low-effort CoT baseline).
 *   - New models from the manifest are appended cleanly.
 *
 * Usage:
 *   node scripts/merge-cot-library.mjs \
 *     --samples path/to/cot_low_samples.jsonl \
 *     --manifest path/to/manifest.json \
 *     [--base public/data/reference-library.json] \
 *     [--out public/data/reference-library.json]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isValidParsedColorResponse, parseColorResponse } from "../src/core/parser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LIB = path.resolve(__dirname, "../public/data/reference-library.json");

function parseArgs(argv) {
  const args = {
    samples: "",
    manifest: "",
    base: DEFAULT_LIB,
    out: DEFAULT_LIB,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--samples") { args.samples = v; i++; }
    else if (k === "--manifest") { args.manifest = v; i++; }
    else if (k === "--base") { args.base = v; i++; }
    else if (k === "--out") { args.out = v; i++; }
    else { throw new Error(`Unknown arg: ${k}`); }
  }
  if (!args.samples || !args.manifest) {
    throw new Error("Required: --samples <jsonl> --manifest <json>");
  }
  return args;
}

function rgbToHex(rgb) {
  return (
    "#" +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function buildCellMapFromSamples(samples) {
  const stdGrouped = new Map();
  const impGrouped = new Map();

  for (const s of samples) {
    const ck = `${s.task_id}|${s.lang}`;
    const isImp = s.condition === "implicit_ui" || String(s.task_id || "").startsWith("imp_");
    const map = isImp ? impGrouped : stdGrouped;
    if (!map.has(ck)) map.set(ck, []);
    map.get(ck).push(s);
  }

  const aggregate = (grouped) => {
    const out = {};
    for (const ck of Array.from(grouped.keys()).sort()) {
      const rows = grouped.get(ck);
      const rgb = [];
      const syntaxCounts = {};
      const thinkWordCounts = {};
      const reasonLenBins = {};

      for (const r of rows) {
        const p = isValidParsedColorResponse(r.parsed)
          ? r.parsed
          : parseColorResponse(r.raw_text || "", r.format || "hex", r.explicit_reasoning || "");
        if (p.status !== "valid" || !p.rgb) continue;
        rgb.push([p.rgb[0], p.rgb[1], p.rgb[2]]);

        const syn = p.syntax;
        if (syn && "letter_case" in syn) {
          const sk = `case:${syn.letter_case}|hash:${syn.has_hash !== false ? "True" : "False"}`;
          syntaxCounts[sk] = (syntaxCounts[sk] ?? 0) + 1;
        } else if (syn && "space_after_comma" in syn) {
          const sk = `space:${syn.space_after_comma ? "True" : "False"}`;
          syntaxCounts[sk] = (syntaxCounts[sk] ?? 0) + 1;
        }
        if (p.first_think_word) {
          thinkWordCounts[p.first_think_word] = (thinkWordCounts[p.first_think_word] ?? 0) + 1;
        }
        const rTok = r.usage?.reasoning_tokens;
        const rLen = rTok != null && rTok > 0 ? rTok : p.reasoning_char_len || 0;
        const rBin = rLen === 0 ? "0" : `2^${Math.floor(Math.log2(Math.max(1, rLen)))}`;
        reasonLenBins[rBin] = (reasonLenBins[rBin] ?? 0) + 1;
      }

      if (rgb.length > 0) {
        const cell = {
          rgb,
          syntaxCounts,
          nTotal: rows.length,
          nValid: rgb.length,
        };
        if (Object.keys(thinkWordCounts).length > 0) cell.thinkWordCounts = thinkWordCounts;
        if (Object.keys(reasonLenBins).length > 0) cell.reasonLenBins = reasonLenBins;
        out[ck] = cell;
      }
    }
    return out;
  };

  return {
    cells: aggregate(stdGrouped),
    implicitCells: aggregate(impGrouped),
  };
}

function extractSwatches(cells) {
  const counts = {};
  for (const c of Object.values(cells)) {
    for (const triple of c.rgb) {
      const hx = rgbToHex(triple);
      counts[hx] = (counts[hx] ?? 0) + 1;
    }
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([hx]) => hx);
}

function main() {
  const args = parseArgs(process.argv);
  const lib = JSON.parse(fs.readFileSync(args.base, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(args.manifest, "utf8"));

  // Deduplicate JSONL by trial_key (prefer valid over invalid/error, latest wins among same validity)
  const byTrial = new Map();
  const rawLines = fs.readFileSync(args.samples, "utf8").split("\n");
  for (const line of rawLines) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try {
      rec = JSON.parse(s);
    } catch {
      continue;
    }
    if (!rec.trial_key) continue;
    const prev = byTrial.get(rec.trial_key);
    const curValid = rec.parsed?.status === "valid";
    const prevValid = prev?.parsed?.status === "valid";
    if (!prev || curValid || !prevValid) {
      byTrial.set(rec.trial_key, rec);
    }
  }

  // Group deduplicated samples by (target_id, profile)
  const grouped = new Map();
  for (const rec of byTrial.values()) {
    const key = `${rec.target_id}|${rec.profile}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(rec);
  }

  const byId = new Map();
  for (const m of lib.models) {
    byId.set(m.id, { ...m });
  }

  // Manifest lookup for new models
  const manifestById = new Map();
  for (const t of manifest.targets) {
    if (!manifestById.has(t.id)) manifestById.set(t.id, []);
    manifestById.get(t.id).push(t);
  }

  let updatedExisting = 0;
  let addedNew = 0;

  for (const [id, targetList] of manifestById.entries()) {
    const primaryTarget = targetList[0];
    const cotLowSamples = grouped.get(`${id}|cot_low`) || [];
    const cotOffSamples = grouped.get(`${id}|cot_off`) || [];

    if (byId.has(id)) {
      const m = byId.get(id);
      if (cotLowSamples.length > 0) {
        const built = buildCellMapFromSamples(cotLowSamples);
        if (Object.keys(built.cells).length >= 2) {
          m.cotCells = built.cells;
        }
        if (Object.keys(built.implicitCells).length >= 2) {
          m.cotImplicitCells = built.implicitCells;
        }
        const srcs = new Set(m.sources || []);
        srcs.add("OR_202612_COT_LOW");
        m.sources = Array.from(srcs);
        updatedExisting++;
      }
      byId.set(id, m);
    } else if (primaryTarget.isNewModel) {
      const shortName = id.includes("/") ? id.split("/")[1] : id;
      const offBuilt = cotOffSamples.length > 0 ? buildCellMapFromSamples(cotOffSamples) : null;
      const lowBuilt = cotLowSamples.length > 0 ? buildCellMapFromSamples(cotLowSamples) : null;

      // Optional-CoT new model (e.g. qwen4-35b-a3b) has both off & low; mandatory-CoT new models use low as primary cells.
      const hasBoth = Boolean(offBuilt && Object.keys(offBuilt.cells).length >= 2 && lowBuilt && Object.keys(lowBuilt.cells).length >= 2);
      const primaryCells = hasBoth ? offBuilt.cells : (lowBuilt?.cells ?? {});
      const primaryImp = hasBoth ? offBuilt.implicitCells : (lowBuilt?.implicitCells ?? {});

      if (Object.keys(primaryCells).length < 2) {
        console.warn(`[skip-new] ${id}: insufficient primary cells`);
        continue;
      }

      const newModel = {
        id,
        displayName: shortName,
        aliases: Array.from(new Set([id, shortName])),
        vendor: primaryTarget.vendor,
        family: primaryTarget.family,
        sublineage: primaryTarget.sublineage,
        isSingleton: false,
        sources: hasBoth ? ["OR_202612", "OR_202612_COT_LOW"] : ["OR_202612_COT_LOW"],
        signatureSwatches: extractSwatches(primaryCells),
        cellCount: Object.keys(primaryCells).length,
        cells: primaryCells,
      };
      if (Object.keys(primaryImp).length > 0) {
        newModel.implicitCells = primaryImp;
      }
      if (hasBoth) {
        newModel.cotCells = lowBuilt.cells;
        if (Object.keys(lowBuilt.implicitCells).length > 0) {
          newModel.cotImplicitCells = lowBuilt.implicitCells;
        }
      }
      byId.set(id, newModel);
      addedNew++;
    }
  }

  const finalModels = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  const outLib = {
    version: "1.2.1",
    protocol: lib.protocol,
    generatedAt: new Date().toISOString(),
    modelCount: finalModels.length,
    models: finalModels,
  };

  fs.writeFileSync(args.out, JSON.stringify(outLib));

  const sizeMb = (fs.statSync(args.out).size / (1024 * 1024)).toFixed(2);
  let withCotCells = 0;
  let withCotImp = 0;
  for (const m of finalModels) {
    if (m.cotCells && Object.keys(m.cotCells).length > 0) withCotCells++;
    if (m.cotImplicitCells && Object.keys(m.cotImplicitCells).length > 0) withCotImp++;
  }
  console.log(
    `[merged] models=${finalModels.length} (existing_updated=${updatedExisting}, added_new=${addedNew}) | ` +
      `cotCells=${withCotCells} cotImplicitCells=${withCotImp} | size=${sizeMb} MB -> ${args.out}`
  );
}

main();
