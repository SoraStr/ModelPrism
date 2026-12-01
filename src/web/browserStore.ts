import type { ReferenceCell, ReferenceModel } from "../core/index.js";

const STORAGE_KEY = "hueprint-public-baselines-v1";
const HEX6_RE = /^#[0-9A-Fa-f]{6}$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_CELLS_PER_MODEL = 128;
const MAX_POINTS_PER_CELL = 500;
const MAX_CUSTOM_MODELS = 128;

interface BrowserBaselinePayload {
  version: string;
  updatedAt: string;
  models: ReferenceModel[];
}

// Fallback in-memory store for non-browser environments (e.g. Vitest / SSR) or blocked localStorage
let memoryFallbackRaw: string | null = null;

function readRawStorage(): string | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(STORAGE_KEY);
    }
  } catch {}
  return memoryFallbackRaw;
}

function writeRawStorage(value: string | null): void {
  memoryFallbackRaw = value;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      if (value === null) {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, value);
      }
    }
  } catch {}
}

function setSafeProp<V>(obj: Record<string, V>, key: string, value: V): void {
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
}

function sanitizeCountRecord(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>);
  for (let i = 0; i < Math.min(entries.length, 256); i++) {
    const [k, v] = entries[i];
    if (!k || k.length > 128 || FORBIDDEN_KEYS.has(k)) continue;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      setSafeProp(out, k, v);
    }
  }
  return out;
}

function sanitizeCellMap(raw: unknown): Record<string, ReferenceCell> {
  const out: Record<string, ReferenceCell> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>);
  for (let i = 0; i < Math.min(entries.length, MAX_CELLS_PER_MODEL); i++) {
    const [cellKey, cellVal] = entries[i];
    if (!cellKey || cellKey.length > 128 || FORBIDDEN_KEYS.has(cellKey)) continue;
    if (!cellVal || typeof cellVal !== "object" || Array.isArray(cellVal)) continue;
    const c = cellVal as Record<string, unknown>;
    if (!Array.isArray(c.rgb)) continue;

    const rgb: [number, number, number][] = [];
    for (let j = 0; j < Math.min(c.rgb.length, MAX_POINTS_PER_CELL); j++) {
      const pt = c.rgb[j];
      if (
        Array.isArray(pt) &&
        pt.length === 3 &&
        typeof pt[0] === "number" &&
        typeof pt[1] === "number" &&
        typeof pt[2] === "number" &&
        Number.isFinite(pt[0]) &&
        Number.isFinite(pt[1]) &&
        Number.isFinite(pt[2])
      ) {
        rgb.push([
          Math.max(0, Math.min(255, Math.round(pt[0]))),
          Math.max(0, Math.min(255, Math.round(pt[1]))),
          Math.max(0, Math.min(255, Math.round(pt[2]))),
        ]);
      }
    }
    if (rgb.length === 0) continue;

    const cell: ReferenceCell = {
      rgb,
      syntaxCounts: sanitizeCountRecord(c.syntaxCounts),
      nTotal:
        typeof c.nTotal === "number" && Number.isFinite(c.nTotal)
          ? Math.max(rgb.length, Math.round(c.nTotal))
          : rgb.length,
      nValid: rgb.length,
    };
    const thinkCounts = sanitizeCountRecord(c.thinkWordCounts);
    if (Object.keys(thinkCounts).length > 0) {
      cell.thinkWordCounts = thinkCounts;
    }
    const reasonBins = sanitizeCountRecord(c.reasonLenBins);
    if (Object.keys(reasonBins).length > 0) {
      cell.reasonLenBins = reasonBins;
    }
    setSafeProp(out, cellKey, cell);
  }
  return out;
}

/**
 * Validate and normalize an untrusted custom ReferenceModel object before storing in browser state.
 */
export function validateBaselineModelOrThrow(raw: unknown): ReferenceModel {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Baseline model must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id || id.length > 256 || FORBIDDEN_KEYS.has(id)) {
    throw new Error("Baseline model must include a valid non-empty `id`");
  }

  const cells = sanitizeCellMap(obj.cells);
  const implicitCells = sanitizeCellMap(obj.implicitCells);
  const cellCount = Object.keys(cells).length;
  const implicitCount = Object.keys(implicitCells).length;
  if (cellCount === 0 && implicitCount === 0) {
    throw new Error("Baseline model must contain at least one valid color cell");
  }

  const aliases = Array.isArray(obj.aliases)
    ? obj.aliases
        .filter((a): a is string => typeof a === "string" && a.trim().length > 0 && a.length <= 256)
        .slice(0, 64)
        .map((a) => a.trim())
    : [];

  const sources = Array.isArray(obj.sources)
    ? obj.sources
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0 && s.length <= 128)
        .slice(0, 16)
        .map((s) => s.trim())
    : ["custom"];

  const rawSwatches = Array.isArray(obj.signatureSwatches)
    ? obj.signatureSwatches
        .filter((h): h is string => typeof h === "string" && HEX6_RE.test(h.trim()))
        .slice(0, 32)
        .map((h) => h.trim().toUpperCase())
    : [];

  let signatureSwatches = rawSwatches;
  if (signatureSwatches.length === 0) {
    const firstCell = Object.values(cells)[0] ?? Object.values(implicitCells)[0];
    if (firstCell) {
      signatureSwatches = firstCell.rgb
        .slice(0, 6)
        .map(
          (c) =>
            "#" +
            c
              .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
              .join("")
        );
    }
  }

  const displayName =
    typeof obj.displayName === "string" && obj.displayName.trim()
      ? obj.displayName.trim().slice(0, 256)
      : id;
  const vendor =
    typeof obj.vendor === "string" && obj.vendor.trim()
      ? obj.vendor.trim().slice(0, 128)
      : id.includes("/")
        ? id.split("/")[0]
        : "custom";
  const family =
    typeof obj.family === "string" && obj.family.trim()
      ? obj.family.trim().slice(0, 128)
      : vendor;
  const sublineage =
    typeof obj.sublineage === "string" && obj.sublineage.trim()
      ? obj.sublineage.trim().slice(0, 128)
      : family;

  return {
    id,
    displayName,
    aliases,
    vendor,
    family,
    sublineage,
    isSingleton: typeof obj.isSingleton === "boolean" ? obj.isSingleton : true,
    sources,
    signatureSwatches,
    cellCount: cellCount > 0 ? cellCount : implicitCount,
    cells,
    ...(implicitCount > 0 ? { implicitCells } : {}),
    isCustom: true,
  };
}

function trySanitizeBaselineModel(raw: unknown): ReferenceModel | null {
  try {
    return validateBaselineModelOrThrow(raw);
  } catch {
    return null;
  }
}

export function loadBrowserCustomBaselines(): ReferenceModel[] {
  const raw = readRawStorage();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as BrowserBaselinePayload).models)
        ? (parsed as BrowserBaselinePayload).models
        : [];
    const out: ReferenceModel[] = [];
    for (const item of arr.slice(0, MAX_CUSTOM_MODELS)) {
      const clean = trySanitizeBaselineModel(item);
      if (clean) out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

function persistBrowserModels(models: ReferenceModel[]): void {
  const payload: BrowserBaselinePayload = {
    version: "1.0.0",
    updatedAt: new Date().toISOString(),
    models: models.slice(0, MAX_CUSTOM_MODELS).map((m) => ({ ...m, isCustom: true })),
  };
  writeRawStorage(JSON.stringify(payload));
}

export function saveBrowserCustomBaseline(model: ReferenceModel): ReferenceModel {
  const normalized = validateBaselineModelOrThrow(model);
  const existing = loadBrowserCustomBaselines();
  const key = normalized.id.toLowerCase();
  const idx = existing.findIndex((m) => m.id.toLowerCase() === key);
  let toWrite = normalized;

  if (idx >= 0) {
    const prev = existing[idx];
    const nextHasStd = Object.keys(toWrite.cells).length > 0;
    const prevHasStd = Object.keys(prev.cells).length > 0;
    const nextHasImp = Boolean(
      toWrite.implicitCells && Object.keys(toWrite.implicitCells).length > 0
    );
    const prevHasImp = Boolean(
      prev.implicitCells && Object.keys(prev.implicitCells).length > 0
    );
    if (!nextHasStd && prevHasStd) {
      toWrite = {
        ...toWrite,
        cells: prev.cells,
        cellCount: Object.keys(prev.cells).length,
        signatureSwatches:
          prev.signatureSwatches.length > 0
            ? prev.signatureSwatches
            : toWrite.signatureSwatches,
      };
    }
    if (!nextHasImp && prevHasImp) {
      toWrite = {
        ...toWrite,
        implicitCells: prev.implicitCells,
      };
    }
    existing[idx] = toWrite;
  } else {
    existing.push(toWrite);
  }

  persistBrowserModels(existing);
  return toWrite;
}

export function deleteBrowserCustomBaseline(id: string): boolean {
  const target = id.trim().toLowerCase();
  if (!target) return false;
  const existing = loadBrowserCustomBaselines();
  const filtered = existing.filter((m) => m.id.toLowerCase() !== target);
  if (filtered.length === existing.length) {
    return false;
  }
  persistBrowserModels(filtered);
  return true;
}

export function clearBrowserCustomBaselines(): void {
  writeRawStorage(null);
}
