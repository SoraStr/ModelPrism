import {
  gptReferenceId,
  validateAgentEnrollmentMeta,
  type AgentEnrollmentMeta,
  type ReferenceCell,
  type ReferenceModel,
} from "../core/index.js";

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
  let storage: Storage | undefined;
  try {
    if (typeof window !== "undefined") {
      storage = window.localStorage;
    }
  } catch {
    storage = undefined;
  }

  if (storage) {
    try {
      if (value === null) {
        storage.removeItem(STORAGE_KEY);
      } else {
        storage.setItem(STORAGE_KEY, value);
      }
      memoryFallbackRaw = value;
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to persist custom baselines to browser storage (quota exceeded or storage blocked): ${msg}`
      );
    }
  }

  memoryFallbackRaw = value;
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
  const cotCells = sanitizeCellMap(obj.cotCells);
  const cotImplicitCells = sanitizeCellMap(obj.cotImplicitCells);
  const cellCount = Object.keys(cells).length;
  const implicitCount = Object.keys(implicitCells).length;
  const cotCount = Object.keys(cotCells).length;
  const cotImplicitCount = Object.keys(cotImplicitCells).length;
  if (cellCount === 0 && implicitCount === 0 && cotCount === 0 && cotImplicitCount === 0) {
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

  let signatureSwatches = Array.from(new Set(rawSwatches));
  if (signatureSwatches.length === 0) {
    const firstCell =
      Object.values(cells)[0] ??
      Object.values(implicitCells)[0] ??
      Object.values(cotCells)[0] ??
      Object.values(cotImplicitCells)[0];
    if (firstCell) {
      signatureSwatches = Array.from(
        new Set(
          firstCell.rgb.map(
            (c) =>
              "#" +
              c
                .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
                .join("")
          )
        )
      ).slice(0, 6);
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

  let agentEnrollment: AgentEnrollmentMeta | undefined;
  if (obj.agentEnrollment !== undefined && obj.agentEnrollment !== null) {
    if (typeof obj.agentEnrollment !== "object" || Array.isArray(obj.agentEnrollment)) {
      throw new Error("Baseline model `agentEnrollment` must be an object");
    }
    const rawMeta = obj.agentEnrollment as Record<string, unknown>;
    const capStr = (v: unknown): string | undefined =>
      typeof v === "string" ? v.trim().slice(0, 256) : undefined;
    agentEnrollment = validateAgentEnrollmentMeta({
      baseModelId: capStr(rawMeta.baseModelId),
      agentName: capStr(rawMeta.agentName),
      subscriptionTier: capStr(rawMeta.subscriptionTier),
      agentVersion: capStr(rawMeta.agentVersion),
      reasoningEffort: capStr(rawMeta.reasoningEffort),
      enrolledAt: capStr(rawMeta.enrolledAt),
    });
  }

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
    cellCount: cellCount > 0 ? cellCount : implicitCount > 0 ? implicitCount : cotCount > 0 ? cotCount : cotImplicitCount,
    cells,
    ...(implicitCount > 0 ? { implicitCells } : {}),
    ...(cotCount > 0 ? { cotCells } : {}),
    ...(cotImplicitCount > 0 ? { cotImplicitCells } : {}),
    ...(agentEnrollment ? { agentEnrollment } : {}),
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
    const nextHasCot = Boolean(toWrite.cotCells && Object.keys(toWrite.cotCells).length > 0);
    const prevHasCot = Boolean(prev.cotCells && Object.keys(prev.cotCells).length > 0);
    const nextHasCotImp = Boolean(
      toWrite.cotImplicitCells && Object.keys(toWrite.cotImplicitCells).length > 0
    );
    const prevHasCotImp = Boolean(
      prev.cotImplicitCells && Object.keys(prev.cotImplicitCells).length > 0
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
    if (!nextHasCot && prevHasCot) {
      toWrite = {
        ...toWrite,
        cotCells: prev.cotCells,
      };
    }
    if (!nextHasCotImp && prevHasCotImp) {
      toWrite = {
        ...toWrite,
        cotImplicitCells: prev.cotImplicitCells,
      };
    }
    if (!toWrite.agentEnrollment && prev.agentEnrollment) {
      toWrite = {
        ...toWrite,
        agentEnrollment: prev.agentEnrollment,
      };
    }
    existing[idx] = toWrite;
  } else {
    if (existing.length >= MAX_CUSTOM_MODELS) {
      throw new Error(
        `Custom baseline limit reached (${MAX_CUSTOM_MODELS} models). Delete an existing custom baseline before saving a new one.`
      );
    }
    existing.push(toWrite);
  }

  persistBrowserModels(existing);
  return toWrite;
}

export function deleteBrowserCustomBaseline(id: string): boolean {
  const target = id.trim().toLowerCase();
  if (!target) return false;
  const existing = loadBrowserCustomBaselines();
  // A merged library entry can refer to a custom model saved under its original Pro ID.
  // Delete one stored record per click. Prefer the exact ID when both records exist.
  const base = gptReferenceId(target)?.replace(/^openai\//, "");
  const exact = existing.find((m) => m.id.toLowerCase() === target);
  const record = exact ?? (base && gptReferenceId(target) === target && existing.find((m) =>
    !m.agentEnrollment && (m.vendor === "openai" || m.vendor === "custom") &&
    gptReferenceId(m.id)?.replace(/^openai\//, "") === base
  ));
  const filtered = existing.filter((m) => m !== record);
  if (filtered.length === existing.length) {
    return false;
  }
  persistBrowserModels(filtered);
  return true;
}

export function clearBrowserCustomBaselines(): void {
  writeRawStorage(null);
}
