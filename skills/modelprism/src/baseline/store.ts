import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import {
  loadReferenceLibrary,
  mergeCustomBaselines,
  rgbToHex,
  validateAgentEnrollmentMeta,
  type ReferenceCell,
  type ReferenceLibraryData,
  type ReferenceModel,
} from "../core/index.js";

const VALID_BASELINE_ID_RE = /^[a-zA-Z0-9._/@:-]{1,128}$/;

export function resolveBaselinesFilePath(explicitPath?: string): string {
  const fromArg = explicitPath?.trim();
  if (fromArg) return resolve(fromArg);
  const fromEnv = process.env.MODELPRISM_BASELINES_FILE?.trim();
  if (fromEnv) return resolve(fromEnv);
  return resolve(homedir(), ".modelprism-skill", "baselines.json");
}

function validateBaselineId(id: string): string {
  const clean = id.trim();
  if (!clean || !VALID_BASELINE_ID_RE.test(clean) || clean.includes("..")) {
    throw new Error(
      `Invalid baseline model ID "${id}". Use 1-128 chars from [a-zA-Z0-9._/@:-] without "..".`
    );
  }
  return clean;
}

function parseBaselinesPayload(raw: string, filePath: string): ReferenceModel[] {
  const parsed = JSON.parse(raw) as { models?: ReferenceModel[] } | ReferenceModel[];
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray(parsed.models)
      ? parsed.models
      : null;
  if (!list) {
    throw new Error(`Invalid custom baselines format in "${filePath}": expected array or { models: [] }.`);
  }
  return list.filter(
    (m): m is ReferenceModel =>
      Boolean(m) &&
      typeof m === "object" &&
      typeof m.id === "string" &&
      m.id.trim().length > 0 &&
      typeof m.cells === "object" &&
      m.cells !== null
  );
}

function loadCustomBaselinesStrict(filePath: string): ReferenceModel[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  try {
    return parseBaselinesPayload(raw, filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Refusing to overwrite corrupted custom baselines file "${filePath}" (${msg}). Fix or back up the file before retrying.`
    );
  }
}

export function loadCustomBaselines(explicitPath?: string): ReferenceModel[] {
  const filePath = resolveBaselinesFilePath(explicitPath);
  if (!existsSync(filePath)) return [];
  try {
    const raw = readFileSync(filePath, "utf8");
    return parseBaselinesPayload(raw, filePath);
  } catch {
    return [];
  }
}

function mergeCellMaps(
  prev: Record<string, ReferenceCell> | undefined,
  next: Record<string, ReferenceCell> | undefined
): Record<string, ReferenceCell> | undefined {
  if (!prev && !next) return undefined;
  const out: Record<string, ReferenceCell> = { ...(prev ?? {}) };
  for (const [ck, cell] of Object.entries(next ?? {})) {
    const old = out[ck];
    if (!old) {
      out[ck] = cell;
    } else {
      const mergedSyntax: Record<string, number> = { ...old.syntaxCounts };
      for (const [sk, sv] of Object.entries(cell.syntaxCounts ?? {})) {
        mergedSyntax[sk] = (mergedSyntax[sk] ?? 0) + sv;
      }
      const mergedThink: Record<string, number> = { ...(old.thinkWordCounts ?? {}) };
      for (const [tk, tv] of Object.entries(cell.thinkWordCounts ?? {})) {
        mergedThink[tk] = (mergedThink[tk] ?? 0) + tv;
      }
      const mergedBins: Record<string, number> = { ...(old.reasonLenBins ?? {}) };
      for (const [bk, bv] of Object.entries(cell.reasonLenBins ?? {})) {
        mergedBins[bk] = (mergedBins[bk] ?? 0) + bv;
      }
      const mergedCell: ReferenceCell = {
        rgb: [...old.rgb, ...cell.rgb],
        syntaxCounts: mergedSyntax,
        nTotal: (old.nTotal ?? old.rgb.length) + (cell.nTotal ?? cell.rgb.length),
        nValid: (old.nValid ?? old.rgb.length) + (cell.nValid ?? cell.rgb.length),
      };
      if (Object.keys(mergedThink).length > 0) mergedCell.thinkWordCounts = mergedThink;
      if (Object.keys(mergedBins).length > 0) mergedCell.reasonLenBins = mergedBins;
      out[ck] = mergedCell;
    }
  }
  return out;
}

function computeTopSwatches(cells: Record<string, ReferenceCell>): string[] {
  const counts: Record<string, number> = {};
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

function writeBaselinesAtomic(filePath: string, models: ReferenceModel[]): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(
    {
      version: "1.0.0",
      updatedAt: new Date().toISOString(),
      models,
    },
    null,
    2
  );
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, filePath);
}

export function saveCustomBaseline(
  model: ReferenceModel,
  options: { baselinesFile?: string; merge?: boolean } = {}
): { savedModel: ReferenceModel; filePath: string; totalCustom: number } {
  const cleanId = validateBaselineId(model.id);
  const filePath = resolveBaselinesFilePath(options.baselinesFile);
  const existing = loadCustomBaselinesStrict(filePath);
  const idx = existing.findIndex((m) => m.id.toLowerCase() === cleanId.toLowerCase());

  let toStore: ReferenceModel = {
    ...model,
    id: cleanId,
    isCustom: true,
  };

  if (idx >= 0 && options.merge) {
    const prev = existing[idx];
    if (prev.agentEnrollment || toStore.agentEnrollment) {
      if (!prev.agentEnrollment || !toStore.agentEnrollment) {
        throw new Error(
          `Cannot --merge "${cleanId}": one side has subagent enrollment provenance and the other does not.`
        );
      }
      const prevEffort = (prev.agentEnrollment.reasoningEffort ?? "").trim().toLowerCase();
      const nextEffort = (toStore.agentEnrollment.reasoningEffort ?? "").trim().toLowerCase();
      const sameTriple =
        prev.agentEnrollment.baseModelId.toLowerCase() ===
          toStore.agentEnrollment.baseModelId.toLowerCase() &&
        prev.agentEnrollment.agentName.toLowerCase() ===
          toStore.agentEnrollment.agentName.toLowerCase() &&
        prev.agentEnrollment.subscriptionTier.toLowerCase() ===
          toStore.agentEnrollment.subscriptionTier.toLowerCase() &&
        prevEffort === nextEffort;
      if (!sameTriple) {
        throw new Error(
          `Cannot --merge "${cleanId}": provenance triple mismatch (` +
            `existing: ${prev.agentEnrollment.baseModelId} | ${prev.agentEnrollment.agentName} | ${prev.agentEnrollment.subscriptionTier}; ` +
            `incoming: ${toStore.agentEnrollment.baseModelId} | ${toStore.agentEnrollment.agentName} | ${toStore.agentEnrollment.subscriptionTier}).`
        );
      }
    }
    const mergedCells = mergeCellMaps(prev.cells, toStore.cells) ?? {};
    const mergedImplicit = mergeCellMaps(prev.implicitCells, toStore.implicitCells);
    const mergedCot = mergeCellMaps(prev.cotCells, toStore.cotCells);
    const mergedCotImplicit = mergeCellMaps(prev.cotImplicitCells, toStore.cotImplicitCells);
    const primaryCellsForMeta =
      Object.keys(mergedCells).length > 0 ? mergedCells : mergedImplicit ?? {};
    const mergedSwatches = computeTopSwatches(primaryCellsForMeta);
    const mergedAgentEnrollment = toStore.agentEnrollment
      ? {
          ...(prev.agentEnrollment ?? {}),
          ...toStore.agentEnrollment,
        }
      : prev.agentEnrollment;
    toStore = {
      ...prev,
      ...toStore,
      aliases: Array.from(new Set([...(prev.aliases ?? []), ...(toStore.aliases ?? [])])),
      sources: Array.from(new Set([...(prev.sources ?? []), ...(toStore.sources ?? [])])),
      signatureSwatches:
        mergedSwatches.length > 0 ? mergedSwatches : prev.signatureSwatches ?? toStore.signatureSwatches,
      cells: mergedCells,
      cellCount: Object.keys(primaryCellsForMeta).length,
      ...(mergedImplicit ? { implicitCells: mergedImplicit } : {}),
      ...(mergedCot ? { cotCells: mergedCot } : {}),
      ...(mergedCotImplicit ? { cotImplicitCells: mergedCotImplicit } : {}),
      ...(mergedAgentEnrollment ? { agentEnrollment: mergedAgentEnrollment } : {}),
    };
  }

  const next = [...existing];
  if (idx >= 0) next[idx] = toStore;
  else next.push(toStore);

  writeBaselinesAtomic(filePath, next);
  return { savedModel: toStore, filePath, totalCustom: next.length };
}

export function deleteCustomBaseline(
  id: string,
  explicitPath?: string
): { deleted: boolean; filePath: string; remaining: number } {
  const cleanId = validateBaselineId(id);
  const filePath = resolveBaselinesFilePath(explicitPath);
  const existing = loadCustomBaselinesStrict(filePath);
  const next = existing.filter((m) => m.id.toLowerCase() !== cleanId.toLowerCase());
  const deleted = next.length !== existing.length;
  if (deleted) {
    writeBaselinesAtomic(filePath, next);
  }
  return { deleted, filePath, remaining: next.length };
}

export async function loadMergedReferenceLibrary(
  explicitBaselinesPath?: string
): Promise<{
  library: ReferenceLibraryData;
  customCount: number;
  baselinesFile: string;
}> {
  const baseLib = await loadReferenceLibrary();
  const baselinesFile = resolveBaselinesFilePath(explicitBaselinesPath);
  const customModels = loadCustomBaselines(baselinesFile);
  if (customModels.length === 0) {
    return { library: baseLib, customCount: 0, baselinesFile };
  }
  return {
    library: mergeCustomBaselines(baseLib, customModels),
    customCount: customModels.length,
    baselinesFile,
  };
}

/**
 * Promote one or more local custom/subagent baselines into an official `reference-library.json`
 * (marking promoted entries `isCustom: false`, validating mandatory agent-enrollment provenance,
 * and optionally writing a synced `.json.gz` bundle for the standalone Skill).
 */
export function mergeBaselinesIntoOfficialLibrary(options: {
  targetLibraryPath: string;
  baselinesFile?: string;
  ids?: readonly string[];
  syncSkillGzPath?: string;
  dryRun?: boolean;
}): {
  targetLibraryPath: string;
  syncSkillGzPath: string | null;
  mergedIds: string[];
  totalModelsBefore: number;
  totalModelsAfter: number;
  dryRun: boolean;
} {
  const targetAbs = resolve(options.targetLibraryPath);
  if (!existsSync(targetAbs)) {
    throw new Error(`Target official library JSON not found: "${targetAbs}".`);
  }
  const baselinesFile = resolveBaselinesFilePath(options.baselinesFile);
  const localModels = loadCustomBaselinesStrict(baselinesFile);
  if (localModels.length === 0) {
    throw new Error(`No local custom baselines found in "${baselinesFile}".`);
  }

  const filterSet =
    options.ids && options.ids.length > 0
      ? new Set(options.ids.map((s) => s.trim().toLowerCase()).filter(Boolean))
      : null;
  const selected = filterSet
    ? localModels.filter((m) => filterSet.has(m.id.toLowerCase()))
    : localModels;

  if (selected.length === 0) {
    throw new Error(
      `None of the requested baseline ID(s) (${options.ids?.join(", ")}) exist in "${baselinesFile}".`
    );
  }

  // Validate agentEnrollment provenance strictly before promoting into the shared library.
  const promoted: ReferenceModel[] = selected.map((m) => {
    const cleanMeta = m.agentEnrollment ? validateAgentEnrollmentMeta(m.agentEnrollment) : undefined;
    const { isCustom: _dropCustom, ...rest } = m;
    return {
      ...rest,
      ...(cleanMeta ? { agentEnrollment: cleanMeta } : {}),
    };
  });

  const baseLib = JSON.parse(readFileSync(targetAbs, "utf8")) as ReferenceLibraryData;
  if (!baseLib || !Array.isArray(baseLib.models)) {
    throw new Error(`Invalid official reference-library.json format at "${targetAbs}".`);
  }
  const totalModelsBefore = baseLib.models.length;

  const byId = new Map<string, ReferenceModel>();
  for (const m of baseLib.models) {
    byId.set(m.id.toLowerCase(), m);
  }
  for (const pm of promoted) {
    const key = pm.id.toLowerCase();
    const prev = byId.get(key);
    if (prev) {
      const mergedCells = mergeCellMaps(prev.cells, pm.cells) ?? {};
      const mergedImplicit = mergeCellMaps(prev.implicitCells, pm.implicitCells);
      const mergedCot = mergeCellMaps(prev.cotCells, pm.cotCells);
      const mergedCotImplicit = mergeCellMaps(prev.cotImplicitCells, pm.cotImplicitCells);
      const primaryCells =
        Object.keys(mergedCells).length > 0 ? mergedCells : mergedImplicit ?? {};
      const swatches = computeTopSwatches(primaryCells);
      byId.set(key, {
        ...prev,
        ...pm,
        aliases: Array.from(new Set([...(prev.aliases ?? []), ...(pm.aliases ?? [])])),
        sources: Array.from(new Set([...(prev.sources ?? []), ...(pm.sources ?? [])])),
        signatureSwatches: swatches.length > 0 ? swatches : prev.signatureSwatches,
        cells: mergedCells,
        cellCount: Object.keys(primaryCells).length,
        ...(mergedImplicit ? { implicitCells: mergedImplicit } : {}),
        ...(mergedCot ? { cotCells: mergedCot } : {}),
        ...(mergedCotImplicit ? { cotImplicitCells: mergedCotImplicit } : {}),
      });
    } else {
      byId.set(key, pm);
    }
  }

  const nextModels = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  const nextLib: ReferenceLibraryData = {
    ...baseLib,
    generatedAt: new Date().toISOString(),
    modelCount: nextModels.length,
    models: nextModels,
  };

  const syncGzAbs = options.syncSkillGzPath?.trim() ? resolve(options.syncSkillGzPath) : null;
  if (!options.dryRun) {
    const jsonText = JSON.stringify(nextLib);
    const tmpTarget = `${targetAbs}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpTarget, jsonText, "utf8");
    renameSync(tmpTarget, targetAbs);

    if (syncGzAbs) {
      mkdirSync(dirname(syncGzAbs), { recursive: true });
      const tmpGz = `${syncGzAbs}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpGz, gzipSync(Buffer.from(jsonText, "utf8"), { level: 9 }));
      renameSync(tmpGz, syncGzAbs);
    }
  }

  return {
    targetLibraryPath: targetAbs,
    syncSkillGzPath: syncGzAbs,
    mergedIds: promoted.map((m) => m.id),
    totalModelsBefore,
    totalModelsAfter: nextModels.length,
    dryRun: Boolean(options.dryRun),
  };
}
