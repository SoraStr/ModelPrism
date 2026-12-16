import { isValidParsedColorResponse, parseColorResponse } from "./parser.js";
import { rgbToHex } from "./metrics.js";
import { gptReferenceId, matchReferenceModel, validateAgentEnrollmentMeta } from "./modelBinding.js";
import type {
  AgentEnrollmentMeta,
  DemoScenariosData,
  ProbeSample,
  ReferenceCell,
  ReferenceLibraryData,
  ReferenceModel,
  ThresholdsData,
} from "./types.js";

let cachedLibrary: ReferenceLibraryData | null = null;
let cachedThresholds: ThresholdsData | null = null;
let cachedDemos: DemoScenariosData | null = null;

async function readDataJson<T>(filename: string): Promise<T> {
  const isNodeRuntime =
    typeof process !== "undefined" &&
    Boolean((process as { versions?: { node?: string } }).versions?.node) &&
    typeof window === "undefined";

  if (!isNodeRuntime) {
    const res = await fetch(`/data/${encodeURIComponent(filename)}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`Failed to load /data/${filename} (HTTP ${res.status})`);
    }
    return (await res.json()) as T;
  }

  const relPath = ["..", "..", "public", "data", filename].join("/");
  const url = new URL(relPath, import.meta.url);
  const fsMod = "node:fs/promises";
  const urlMod = "node:url";
  const fs = (await import(/* @vite-ignore */ fsMod)) as typeof import("node:fs/promises");
  const { fileURLToPath } = (await import(/* @vite-ignore */ urlMod)) as typeof import("node:url");
  const raw = await fs.readFile(fileURLToPath(url), "utf8");
  return JSON.parse(raw) as T;
}

export async function loadReferenceLibrary(): Promise<ReferenceLibraryData> {
  if (cachedLibrary) return cachedLibrary;
  cachedLibrary = mergeGptTiers(await readDataJson<ReferenceLibraryData>("reference-library.json"));
  return cachedLibrary;
}

export async function loadThresholds(): Promise<ThresholdsData> {
  if (cachedThresholds) return cachedThresholds;
  cachedThresholds = await readDataJson<ThresholdsData>("thresholds.json");
  return cachedThresholds;
}

export async function loadDemoScenarios(): Promise<DemoScenariosData> {
  if (cachedDemos) return cachedDemos;
  cachedDemos = await readDataJson<DemoScenariosData>("demo-scenarios.json");
  return cachedDemos;
}

export function setReferenceLibraryCache(data: ReferenceLibraryData): void {
  cachedLibrary = mergeGptTiers(data);
}

export function setThresholdsCache(data: ThresholdsData): void {
  cachedThresholds = data;
}

export function setDemoScenariosCache(data: DemoScenariosData): void {
  cachedDemos = data;
}

/**
 * Resolve a user-supplied model name (e.g. "gpt-4o", "openai/gpt-4o", "claude-sonnet-5")
 * against canonical IDs and aliases in the reference library.
 */
export function resolveReferenceModel(
  library: ReferenceLibraryData,
  query: string
): ReferenceModel | null {
  return matchReferenceModel(library.models, query)?.model ?? null;
}

function addCounts(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const totals = new Map(Object.entries(a));
  for (const [key, n] of Object.entries(b)) totals.set(key, (totals.get(key) ?? 0) + n);
  return Object.fromEntries(totals);
}

/** Pool observations only within the same suite, task and language. */
export function mergeCellMaps(
  a?: Record<string, ReferenceCell>,
  b?: Record<string, ReferenceCell>
): Record<string, ReferenceCell> | undefined {
  if (!a || !b) return a ?? b;
  const cells = new Map(Object.entries(a));
  for (const [key, y] of Object.entries(b)) {
    const x = cells.get(key);
    cells.set(key, !x ? y : {
      rgb: [...x.rgb, ...y.rgb],
      syntaxCounts: addCounts(x.syntaxCounts, y.syntaxCounts),
      ...(x.thinkWordCounts || y.thinkWordCounts
        ? { thinkWordCounts: addCounts(x.thinkWordCounts, y.thinkWordCounts) } : {}),
      ...(x.reasonLenBins || y.reasonLenBins
        ? { reasonLenBins: addCounts(x.reasonLenBins, y.reasonLenBins) } : {}),
      nTotal: (x.nTotal ?? x.rgb.length) + (y.nTotal ?? y.rgb.length),
      nValid: (x.nValid ?? x.rgb.length) + (y.nValid ?? y.rgb.length),
    });
  }
  return Object.fromEntries(cells);
}

export function computeTopSwatches(cells: Record<string, ReferenceCell>): string[] {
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

/** Fold legacy and newly enrolled GPT tiers before ranking or exporting a gallery. */
export function mergeGptTiers(library: ReferenceLibraryData): ReferenceLibraryData {
  const tierId = (m: ReferenceModel) =>
    !m.agentEnrollment && (m.vendor === "openai" || m.vendor === "custom")
      ? gptReferenceId(m.id)
      : null;
  const hasTier = library.models.some((m) => {
    if (!/-(?:pro|base)\b/i.test(m.id)) return false;
    const id = tierId(m);
    return id !== null && id !== m.id.toLowerCase();
  });
  if (!hasTier) return library;

  const groups = new Map<string, ReferenceModel[]>();
  for (const m of library.models) {
    const id = tierId(m);
    const key = id ? "openai/" + id.replace(/^openai\//, "") : "other:" + m.id;
    const group = groups.get(key) ?? [];
    group.push(m);
    groups.set(key, group);
  }
  const models = Array.from(groups, ([key, group]) => {
    const base = group.find((m) => m.id.toLowerCase() === key) ??
      group.find((m) => m.id.toLowerCase() === gptReferenceId(m.id)) ?? group[0];
    const id = tierId(base);
    if (!id || (group.length === 1 && id === base.id.toLowerCase())) return base;
    const short = id.replace(/^openai\//, "");
    const display = short.replace(/^gpt-/, "GPT-").replace(/-([a-z])/g, (_, c) => " " + c.toUpperCase());
    const model = {
      ...base,
      id,
      displayName: display + " (Base / Pro)",
      aliases: [...new Set([
        short, key, short + "-base", key + "-base",
        display + " Pro", display + " Base",
        ...group.flatMap((m) => [m.id, ...(m.aliases ?? [])]),
        short + "-pro", key + "-pro",
      ])],
      sources: [...new Set(group.flatMap((m) => m.sources ?? []))],
      ...(group.some((m) => m.isCustom) ? { isCustom: true } : {}),
    };
    for (const m of group) {
      if (m === base) continue;
      for (const suite of ["cells", "implicitCells", "cotCells", "cotImplicitCells"] as const) {
        if (m[suite]) model[suite] = mergeCellMaps(model[suite], m[suite])!;
      }
    }
    const primary = Object.keys(model.cells).length ? model.cells : model.implicitCells ?? {};
    model.cellCount = Object.keys(primary).length;
    model.signatureSwatches = computeTopSwatches(primary);
    return model;
  });
  return { ...library, modelCount: models.length, models };
}

export function samplesToReferenceModel(
  samples: readonly ProbeSample[],
  meta: {
    id: string;
    displayName?: string;
    vendor?: string;
    family?: string;
    sublineage?: string;
    aliases?: string[];
    isCustom?: boolean;
    agentEnrollment?: Partial<AgentEnrollmentMeta>;
  }
): ReferenceModel {
  const cellsByKey = new Map<string, ProbeSample[]>();
  const implicitByKey = new Map<string, ProbeSample[]>();

  const safeSet = <V>(obj: Record<string, V>, key: string, value: V): void => {
    if (key === "__proto__") {
      Object.defineProperty(obj, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } else {
      obj[key] = value;
    }
  };
  const safeInc = (obj: Record<string, number>, key: string): void => {
    const prev = Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : 0;
    safeSet(obj, key, prev + 1);
  };

  for (const s of samples) {
    if (Math.abs((s.temperature ?? 1.0) - 1.0) > 1e-4) continue;
    const ck = `${s.task_id}|${s.lang}`;
    const targetMap =
      s.condition === "implicit_ui" || s.task_id.startsWith("imp_") ? implicitByKey : cellsByKey;
    let bucket = targetMap.get(ck);
    if (!bucket) {
      bucket = [];
      targetMap.set(ck, bucket);
    }
    bucket.push(s);
  }

  const buildCellMap = (grouped: Map<string, ProbeSample[]>): Record<string, ReferenceCell> => {
    const out: Record<string, ReferenceCell> = {};
    for (const ck of Array.from(grouped.keys()).sort()) {
      const rows = grouped.get(ck)!;
      const rgb: [number, number, number][] = [];
      const syntaxCounts: Record<string, number> = {};
      const thinkWordCounts: Record<string, number> = {};
      const reasonLenBins: Record<string, number> = {};

      for (const r of rows) {
        const p = isValidParsedColorResponse(r.parsed)
          ? r.parsed
          : parseColorResponse(r.raw_text || "", r.format || "hex", r.explicit_reasoning || "");
        if (p.status !== "valid" || !p.rgb) continue;
        rgb.push([p.rgb[0], p.rgb[1], p.rgb[2]]);

        const syn = p.syntax;
        if (syn && "letter_case" in syn) {
          const sk = `case:${syn.letter_case}|hash:${syn.has_hash !== false ? "True" : "False"}`;
          safeInc(syntaxCounts, sk);
        } else if (syn && "space_after_comma" in syn) {
          const sk = `space:${syn.space_after_comma ? "True" : "False"}`;
          safeInc(syntaxCounts, sk);
        }
        if (p.first_think_word) {
          safeInc(thinkWordCounts, p.first_think_word);
        }
        const rTok = r.usage?.reasoning_tokens;
        const rLen = rTok != null && rTok > 0 ? rTok : p.reasoning_char_len || 0;
        const rBin = rLen === 0 ? "0" : `2^${Math.floor(Math.log2(Math.max(1, rLen)))}`;
        safeInc(reasonLenBins, rBin);
      }

      if (rgb.length > 0) {
        const cell: ReferenceCell = {
          rgb,
          syntaxCounts,
          nTotal: rows.length,
          nValid: rgb.length,
        };
        if (Object.keys(thinkWordCounts).length > 0) cell.thinkWordCounts = thinkWordCounts;
        if (Object.keys(reasonLenBins).length > 0) cell.reasonLenBins = reasonLenBins;
        safeSet(out, ck, cell);
      }
    }
    return out;
  };

  const cells = buildCellMap(cellsByKey);
  const implicitCells = buildCellMap(implicitByKey);
  const primaryCellsForMeta =
    Object.keys(cells).length > 0 ? cells : implicitCells;

  const validatedAgentMeta = meta.agentEnrollment
    ? validateAgentEnrollmentMeta(meta.agentEnrollment)
    : undefined;
  const vendorBase = validatedAgentMeta?.baseModelId ?? meta.id;
  const vendor = meta.vendor ?? (vendorBase.includes("/") ? vendorBase.split("/")[0] : "custom");
  const model: ReferenceModel = {
    id: meta.id,
    displayName: meta.displayName ?? meta.id,
    aliases: Array.from(new Set([meta.id, ...(meta.aliases ?? [])])),
    vendor,
    family: meta.family ?? vendor,
    sublineage: meta.sublineage ?? meta.id,
    isSingleton: false,
    sources: validatedAgentMeta ? ["subagent_enrollment"] : ["custom"],
    signatureSwatches: computeTopSwatches(primaryCellsForMeta),
    cellCount: Object.keys(primaryCellsForMeta).length,
    cells,
    ...(validatedAgentMeta ? { agentEnrollment: validatedAgentMeta } : {}),
    isCustom: meta.isCustom ?? true,
  };
  if (Object.keys(implicitCells).length > 0) {
    model.implicitCells = implicitCells;
  }
  return model;
}

/**
 * Merge one or more user-enrolled custom baselines into a ReferenceLibraryData instance
 * without mutating the original built-in library object.
 * Preserves existing standard or implicit cells when an update only populates the other suite.
 */
export function mergeCustomBaselines(
  baseLibrary: ReferenceLibraryData,
  customModels: readonly ReferenceModel[]
): ReferenceLibraryData {
  if (customModels.length === 0) return mergeGptTiers(baseLibrary);
  const byId = new Map<string, ReferenceModel>();
  for (const m of baseLibrary.models) {
    byId.set(m.id.toLowerCase(), m);
  }
  for (const cm of customModels) {
    const key = cm.id.toLowerCase();
    const prev = byId.get(key);
    let nextModel: ReferenceModel = { ...cm, isCustom: true };
    if (prev) {
      const nextHasStd = Object.keys(nextModel.cells).length > 0;
      const prevHasStd = Object.keys(prev.cells).length > 0;
      const nextHasImp = Boolean(
        nextModel.implicitCells && Object.keys(nextModel.implicitCells).length > 0
      );
      const prevHasImp = Boolean(
        prev.implicitCells && Object.keys(prev.implicitCells).length > 0
      );
      if (!nextHasStd && prevHasStd) {
        nextModel = {
          ...nextModel,
          cells: prev.cells,
          cellCount: Object.keys(prev.cells).length,
          signatureSwatches:
            prev.signatureSwatches.length > 0
              ? prev.signatureSwatches
              : nextModel.signatureSwatches,
        };
      }
      if (!nextHasImp && prevHasImp) {
        nextModel = {
          ...nextModel,
          implicitCells: prev.implicitCells,
        };
      }
      if (!nextModel.cotCells && prev.cotCells) {
        nextModel = { ...nextModel, cotCells: prev.cotCells };
      }
      if (!nextModel.cotImplicitCells && prev.cotImplicitCells) {
        nextModel = { ...nextModel, cotImplicitCells: prev.cotImplicitCells };
      }
      if (!nextModel.agentEnrollment && prev.agentEnrollment) {
        nextModel = { ...nextModel, agentEnrollment: prev.agentEnrollment };
      }
      const mergedAliases = Array.from(
        new Set([...(prev.aliases ?? []), ...(nextModel.aliases ?? [])])
      );
      nextModel = {
        ...nextModel,
        aliases: mergedAliases,
        family:
          nextModel.family && nextModel.family !== "custom" && nextModel.family !== nextModel.vendor
            ? nextModel.family
            : prev.family || nextModel.family,
        isSingleton: prev.isSingleton,
      };
    }
    byId.set(key, nextModel);
  }
  const merged = Array.from(byId.values());
  return mergeGptTiers({ ...baseLibrary, modelCount: merged.length, models: merged });
}
