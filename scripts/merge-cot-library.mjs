#!/usr/bin/env node
/**
 * Merge collected baseline JSONL samples (from OpenRouter or generic OpenAI-compatible
 * collectors such as Bailian) into `public/data/reference-library.json` (and optionally
 * sync `skills/modelprism/data/reference-library.json.gz`):
 *
 *   - Existing models support `mergeMode: "append"` (default for multi-source enrichment:
 *     appends valid samples onto existing `cells` / `implicitCells` / `cotCells` / `cotImplicitCells`
 *     up to `--max-per-cell`) or `mergeMode: "replace"` (replaces target cell maps).
 *   - New models (`isNewModel: true`) are added with full dual-profile support (`cot_off` + `cot_low`,
 *     or mandatory-CoT where `cot_low` serves as primary `cells`/`implicitCells` and `cotCells`/`cotImplicitCells`).
 *   - Source tags are resolved from `sample.source_tag`, `target.sourceTag` / `target.sourceTagCot`,
 *     `manifest.sourceTag` / `manifest.sourceTagCot`, or `--source-tag` / `--source-tag-cot`
 *     (defaulting to `OR_202612` / `OR_202612_COT_LOW` for backward compatibility).
 *
 * Usage:
 *   node scripts/merge-cot-library.mjs \
 *     --samples path/to/samples.jsonl \
 *     --manifest path/to/manifest.json \
 *     [--source-tag BAILIAN_202612] \
 *     [--source-tag-cot BAILIAN_202612_COT_LOW] \
 *     [--merge-mode append|replace] \
 *     [--max-per-cell 16] \
 *     [--sync-skill] \
 *     [--base public/data/reference-library.json] \
 *     [--out public/data/reference-library.json]
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { isValidParsedColorResponse, parseColorResponse } from "../src/core/parser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LIB = path.resolve(__dirname, "../public/data/reference-library.json");
const SKILL_LIB_GZ = path.resolve(__dirname, "../skills/modelprism/data/reference-library.json.gz");

function parseArgs(argv) {
  const args = {
    samples: "",
    manifest: "",
    base: DEFAULT_LIB,
    out: DEFAULT_LIB,
    sourceTag: "",
    sourceTagCot: "",
    mergeMode: "",
    maxPerCell: 16,
    syncSkill: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--samples") { args.samples = v; i++; }
    else if (k === "--manifest") { args.manifest = v; i++; }
    else if (k === "--base") { args.base = v; i++; }
    else if (k === "--out") { args.out = v; i++; }
    else if (k === "--source-tag") { args.sourceTag = v; i++; }
    else if (k === "--source-tag-cot") { args.sourceTagCot = v; i++; }
    else if (k === "--merge-mode") { args.mergeMode = v; i++; }
    else if (k === "--max-per-cell") { args.maxPerCell = Number(v); i++; }
    else if (k === "--sync-skill") { args.syncSkill = true; }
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

function mergeCountDict(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

function mergeCellMaps(existingMap, incomingMap, mode, maxPerCell) {
  if (!incomingMap || Object.keys(incomingMap).length === 0) return existingMap;
  if (!existingMap || Object.keys(existingMap).length === 0 || mode === "replace") {
    return incomingMap;
  }
  const out = { ...existingMap };
  for (const [ck, inc] of Object.entries(incomingMap)) {
    const prev = out[ck];
    if (!prev) {
      out[ck] = inc;
      continue;
    }
    const prevRgb = Array.isArray(prev.rgb) ? prev.rgb : [];
    const room = maxPerCell > 0 ? Math.max(0, maxPerCell - prevRgb.length) : inc.rgb.length;
    if (room === 0) continue;
    const takeRgb = inc.rgb.slice(0, room);
    const ratio = inc.rgb.length > 0 ? takeRgb.length / inc.rgb.length : 1;
    const scaleCounts = (dict) => {
      if (!dict) return undefined;
      if (ratio >= 1) return dict;
      const entries = Object.entries(dict).filter(([, v]) => typeof v === "number" && v > 0);
      if (entries.length === 0) return {};
      const total = entries.reduce((sum, [, v]) => sum + v, 0);
      const targetSum = Math.min(takeRgb.length, Math.max(0, Math.round(total * ratio)));
      if (targetSum === 0) return {};
      const parts = entries.map(([k, v]) => {
        const exact = (v * targetSum) / total;
        const floorVal = Math.floor(exact);
        return { k, floorVal, frac: exact - floorVal };
      });
      let rem = targetSum - parts.reduce((sum, p) => sum + p.floorVal, 0);
      parts.sort((a, b) => b.frac - a.frac || a.k.localeCompare(b.k));
      for (let i = 0; i < parts.length && rem > 0; i++, rem--) {
        parts[i].floorVal += 1;
      }
      const scaled = {};
      for (const p of parts) {
        if (p.floorVal > 0) scaled[p.k] = p.floorVal;
      }
      return scaled;
    };
    const merged = {
      rgb: [...prevRgb, ...takeRgb],
      syntaxCounts: mergeCountDict(prev.syntaxCounts, scaleCounts(inc.syntaxCounts)),
      nTotal: (prev.nTotal ?? prevRgb.length) + Math.round((inc.nTotal ?? inc.rgb.length) * ratio),
      nValid: prevRgb.length + takeRgb.length,
    };
    const tw = mergeCountDict(prev.thinkWordCounts, scaleCounts(inc.thinkWordCounts));
    if (Object.keys(tw).length > 0) merged.thinkWordCounts = tw;
    const rl = mergeCountDict(prev.reasonLenBins, scaleCounts(inc.reasonLenBins));
    if (Object.keys(rl).length > 0) merged.reasonLenBins = rl;
    out[ck] = merged;
  }
  return out;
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

function collectSourceTags(samples, fallbackTag) {
  const tags = new Set();
  for (const s of samples) {
    if (typeof s.source_tag === "string" && s.source_tag.trim()) {
      tags.add(s.source_tag.trim());
    }
  }
  if (tags.size === 0 && fallbackTag) tags.add(fallbackTag);
  return Array.from(tags);
}

function main() {
  const args = parseArgs(process.argv);
  const lib = JSON.parse(fs.readFileSync(args.base, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(args.manifest, "utf8"));

  const defaultOffTag = args.sourceTag || manifest.sourceTag || "OR_202612";
  const defaultCotTag =
    args.sourceTagCot ||
    manifest.sourceTagCot ||
    (args.sourceTag || manifest.sourceTag ? `${defaultOffTag}_COT_LOW` : "OR_202612_COT_LOW");
  const defaultMergeMode = args.mergeMode || manifest.mergeMode || "append";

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
    const key = `${rec.target_id}|${rec.profile || "cot_off"}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(rec);
  }

  const byId = new Map();
  for (const m of lib.models) {
    byId.set(m.id, { ...m });
  }

  const manifestById = new Map();
  for (const t of manifest.targets || []) {
    if (!manifestById.has(t.id)) manifestById.set(t.id, []);
    manifestById.get(t.id).push(t);
  }

  let updatedExisting = 0;
  let addedNew = 0;

  for (const [id, targetList] of manifestById.entries()) {
    const primaryTarget = targetList.reduce((acc, t) => ({
      ...acc,
      ...t,
      aliases: Array.from(
        new Set([...(Array.isArray(acc.aliases) ? acc.aliases : []), ...(Array.isArray(t.aliases) ? t.aliases : [])])
      ),
      isNewModel: Boolean(acc.isNewModel || t.isNewModel),
      alsoMergeIntoPrimaryCells: Boolean(acc.alsoMergeIntoPrimaryCells || t.alsoMergeIntoPrimaryCells),
      populateCotOnMandatory: Boolean(acc.populateCotOnMandatory || t.populateCotOnMandatory),
      sourceTag: t.sourceTag || acc.sourceTag,
      sourceTagCot: t.sourceTagCot || acc.sourceTagCot,
      mergeMode: t.mergeMode || acc.mergeMode,
    }), {});
    const mode = primaryTarget.mergeMode || defaultMergeMode;
    const cotLowSamples = grouped.get(`${id}|cot_low`) || [];
    const cotOffSamples = grouped.get(`${id}|cot_off`) || [];

    if (byId.has(id)) {
      const m = byId.get(id);
      let touched = false;
      const srcs = new Set(m.sources || []);

      if (Array.isArray(primaryTarget.aliases) && primaryTarget.aliases.length > 0) {
        m.aliases = Array.from(new Set([...(m.aliases || []), ...primaryTarget.aliases]));
      }
      if (typeof primaryTarget.releasedAt === "string" && primaryTarget.releasedAt.trim()) {
        m.releasedAt = primaryTarget.releasedAt.trim();
      }

      if (cotOffSamples.length > 0) {
        const builtOff = buildCellMapFromSamples(cotOffSamples);
        if (Object.keys(builtOff.cells).length >= 2) {
          m.cells = mergeCellMaps(m.cells, builtOff.cells, mode, args.maxPerCell);
          m.cellCount = Object.keys(m.cells).length;
          m.signatureSwatches = extractSwatches(m.cells);
          touched = true;
        }
        if (Object.keys(builtOff.implicitCells).length >= 2) {
          m.implicitCells = mergeCellMaps(m.implicitCells, builtOff.implicitCells, mode, args.maxPerCell);
          touched = true;
        }
        if (touched) {
          for (const tg of collectSourceTags(cotOffSamples, primaryTarget.sourceTag || defaultOffTag)) {
            srcs.add(tg);
          }
        }
      }

      if (cotLowSamples.length > 0) {
        const builtCot = buildCellMapFromSamples(cotLowSamples);
        let cotTouched = false;
        if (Object.keys(builtCot.cells).length >= 2) {
          m.cotCells = mergeCellMaps(m.cotCells, builtCot.cells, mode, args.maxPerCell);
          cotTouched = true;
        }
        if (Object.keys(builtCot.implicitCells).length >= 2) {
          m.cotImplicitCells = mergeCellMaps(
            m.cotImplicitCells,
            builtCot.implicitCells,
            mode,
            args.maxPerCell
          );
          cotTouched = true;
        }
        // For mandatory-thinking existing models (e.g. glm-5.4, qwen3.8-2.4t-a95b) when explicitly configured:
        if (primaryTarget.alsoMergeIntoPrimaryCells) {
          if (Object.keys(builtCot.cells).length >= 2) {
            m.cells = mergeCellMaps(m.cells, builtCot.cells, mode, args.maxPerCell);
            m.cellCount = Object.keys(m.cells).length;
            m.signatureSwatches = extractSwatches(m.cells);
          }
          if (Object.keys(builtCot.implicitCells).length >= 2) {
            m.implicitCells = mergeCellMaps(
              m.implicitCells,
              builtCot.implicitCells,
              mode,
              args.maxPerCell
            );
          }
        }
        if (cotTouched) {
          touched = true;
          for (const tg of collectSourceTags(cotLowSamples, primaryTarget.sourceTagCot || defaultCotTag)) {
            srcs.add(tg);
          }
        }
      }

      if (touched) {
        m.sources = Array.from(srcs);
        updatedExisting++;
      }
      byId.set(id, m);
    } else if (primaryTarget.isNewModel) {
      const shortName = id.includes("/") ? id.split("/")[1] : id;
      const offBuilt = cotOffSamples.length > 0 ? buildCellMapFromSamples(cotOffSamples) : null;
      const lowBuilt = cotLowSamples.length > 0 ? buildCellMapFromSamples(cotLowSamples) : null;

      const hasOff = Boolean(offBuilt && Object.keys(offBuilt.cells).length >= 2);
      const hasLow = Boolean(lowBuilt && Object.keys(lowBuilt.cells).length >= 2);
      const hasBoth = hasOff && hasLow;
      const primaryCells = hasOff ? offBuilt.cells : (lowBuilt?.cells ?? {});
      const primaryImp = hasOff ? offBuilt.implicitCells : (lowBuilt?.implicitCells ?? {});

      if (Object.keys(primaryCells).length < 2) {
        console.warn(`[skip-new] ${id}: insufficient primary cells`);
        continue;
      }

      const srcs = new Set();
      if (hasOff) {
        for (const tg of collectSourceTags(cotOffSamples, primaryTarget.sourceTag || defaultOffTag)) {
          srcs.add(tg);
        }
      }
      if (hasLow) {
        for (const tg of collectSourceTags(cotLowSamples, primaryTarget.sourceTagCot || defaultCotTag)) {
          srcs.add(tg);
        }
      }

      const extraAliases = Array.isArray(primaryTarget.aliases) ? primaryTarget.aliases : [];
      const newModel = {
        id,
        displayName: primaryTarget.displayName || shortName,
        aliases: Array.from(new Set([id, shortName, ...extraAliases])),
        vendor: primaryTarget.vendor,
        family: primaryTarget.family,
        sublineage: primaryTarget.sublineage,
        isSingleton: Boolean(primaryTarget.isSingleton),
        sources: Array.from(srcs),
        signatureSwatches: extractSwatches(primaryCells),
        cellCount: Object.keys(primaryCells).length,
        cells: primaryCells,
        releasedAt:
          typeof primaryTarget.releasedAt === "string" && primaryTarget.releasedAt.trim()
            ? primaryTarget.releasedAt.trim()
            : new Date().toISOString(),
      };
      if (Object.keys(primaryImp).length > 0) {
        newModel.implicitCells = primaryImp;
      }
      if (hasBoth || (hasLow && primaryTarget.populateCotOnMandatory)) {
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
    version: lib.version || "1.2.1",
    protocol: lib.protocol,
    generatedAt: new Date().toISOString(),
    modelCount: finalModels.length,
    models: finalModels,
  };

  const jsonStr = JSON.stringify(outLib);
  const outTmp = `${args.out}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(outTmp, jsonStr);
  fs.renameSync(outTmp, args.out);

  if (args.syncSkill && fs.existsSync(path.dirname(SKILL_LIB_GZ))) {
    const gz = zlib.gzipSync(Buffer.from(jsonStr, "utf8"), { level: 9 });
    const gzTmp = `${SKILL_LIB_GZ}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(gzTmp, gz);
    fs.renameSync(gzTmp, SKILL_LIB_GZ);
    console.log(
      `[synced-skill] ${SKILL_LIB_GZ} (${(gz.length / 1024).toFixed(1)} KiB)`
    );
  }

  const sizeMb = (fs.statSync(args.out).size / (1024 * 1024)).toFixed(2);
  let withImp = 0;
  let withCotCells = 0;
  let withCotImp = 0;
  for (const m of finalModels) {
    if (m.implicitCells && Object.keys(m.implicitCells).length > 0) withImp++;
    if (m.cotCells && Object.keys(m.cotCells).length > 0) withCotCells++;
    if (m.cotImplicitCells && Object.keys(m.cotImplicitCells).length > 0) withCotImp++;
  }
  console.log(
    `[merged] models=${finalModels.length} (existing_updated=${updatedExisting}, added_new=${addedNew}) | ` +
      `implicit=${withImp} cotCells=${withCotCells} cotImplicitCells=${withCotImp} | size=${sizeMb} MB -> ${args.out}`
  );
}

main();
