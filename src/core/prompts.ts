import { applyPromptCamouflage } from "./camouflage.js";
import type {
  CamouflageMode,
  ProbeCondition,
  ProbeFormat,
  ProbeLang,
  ProbeMessage,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
} from "./types.js";

let cachedPrompts: PromptsBatteryData | null = null;

async function readJsonRelativeToCore<T>(filename: string): Promise<T> {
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

/**
 * Load data/prompts.json resolved relative to import.meta.url (works via npx from any cwd).
 */
export async function loadPrompts(): Promise<PromptsBatteryData> {
  if (cachedPrompts) return cachedPrompts;
  cachedPrompts = await readJsonRelativeToCore<PromptsBatteryData>("prompts.json");
  return cachedPrompts;
}

export function setPromptsCache(data: PromptsBatteryData): void {
  cachedPrompts = data;
}

export interface PresetSchedulePart {
  suite: "standard" | "implicit_css";
  languages: ProbeLang[];
  tasks?: string[];
  repsT1: number;
  repsT0: number;
  repStart: number;
}

export interface PresetScheduleSpec {
  preset: ProbePreset;
  suite: "standard" | "implicit_css" | "mixed";
  languages: ProbeLang[];
  tasks?: string[];
  repsT1: number;
  repsT0: number;
  repStart: number;
  expectedCalls: number;
  parts?: readonly PresetSchedulePart[];
}

export const VALID_PROBE_PRESETS: readonly ProbePreset[] = [
  "recommended",
  "recommended_stage2",
  "quick",
  "stage2",
  "stage2_confirm",
  "standard",
  "deep",
  "stealth",
  "stealth_stage2",
  "standard_stage2",
  "deep_stage2",
] as const;

export function isValidProbePreset(value: unknown): value is ProbePreset {
  return typeof value === "string" && (VALID_PROBE_PRESETS as readonly string[]).includes(value);
}

export function getPresetScheduleSpec(preset: ProbePreset): PresetScheduleSpec {
  switch (preset) {
    case "recommended":
      return {
        preset,
        suite: "mixed",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 72,
        parts: [
          {
            suite: "implicit_css",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 1,
          },
          {
            suite: "standard",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 1,
          },
        ],
      };
    case "recommended_stage2":
      return {
        preset,
        suite: "mixed",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 3,
        expectedCalls: 72,
        parts: [
          {
            suite: "implicit_css",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 3,
          },
          {
            suite: "standard",
            languages: ["en", "zh"],
            repsT1: 2,
            repsT0: 0,
            repStart: 3,
          },
        ],
      };
    case "quick":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 30,
      };
    case "stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 30,
      };
    case "stage2_confirm":
      return {
        preset,
        suite: "standard",
        languages: ["en"],
        repsT1: 6,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 60,
      };
    case "standard":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 60,
      };
    case "deep":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh", "ru", "ar"],
        repsT1: 3,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 120,
      };
    case "stealth":
      return {
        preset,
        suite: "implicit_css",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 1,
        expectedCalls: 32,
      };
    case "stealth_stage2":
      return {
        preset,
        suite: "implicit_css",
        languages: ["en", "zh"],
        repsT1: 2,
        repsT0: 0,
        repStart: 3,
        expectedCalls: 32,
      };
    case "standard_stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 60,
      };
    case "deep_stage2":
      return {
        preset,
        suite: "standard",
        languages: ["en", "zh", "ru", "ar"],
        repsT1: 3,
        repsT0: 0,
        repStart: 4,
        expectedCalls: 120,
      };
    default:
      throw new Error(
        `Invalid probe preset "${String(preset)}". Expected one of: ${VALID_PROBE_PRESETS.join(", ")}.`
      );
  }
}

/**
 * Pick the matching Stage-2 continuation preset for a Stage-1 run so standard and
 * stealth suites are never mixed and repetition indices stay strictly disjoint.
 */
export function resolveStage2Preset(
  stage1Preset?: ProbePreset,
  previousSamples?: readonly ProbeSample[],
  mode: "independent" | "append" = "independent"
): ProbePreset {
  if (previousSamples && previousSamples.length > 0) {
    const hasStealth = previousSamples.some((s) => String(s.task_id || "").startsWith("imp_"));
    const hasStandard = previousSamples.some((s) => !String(s.task_id || "").startsWith("imp_"));
    if (hasStealth && hasStandard) return "recommended_stage2";
    if (hasStealth) return "stealth_stage2";
    const langs = new Set(previousSamples.map((s) => String(s.lang || "").toLowerCase()));
    if (langs.has("ru") || langs.has("ar")) return "deep_stage2";
    if (langs.has("zh")) return "standard_stage2";
    return mode === "independent" ? "stage2_confirm" : "stage2";
  }
  switch (stage1Preset) {
    case "recommended":
    case "recommended_stage2":
      return "recommended_stage2";
    case "stealth":
    case "stealth_stage2":
      return "stealth_stage2";
    case "deep":
    case "deep_stage2":
      return "deep_stage2";
    case "standard":
    case "standard_stage2":
      return "standard_stage2";
    default:
      return mode === "independent" ? "stage2_confirm" : "stage2";
  }
}

export interface ProbeJob {
  trialKey: string;
  taskId: string;
  format: ProbeFormat;
  condition: ProbeCondition;
  lang: ProbeLang;
  temperature: number;
  rep: number;
  parity: "odd" | "even";
  systemPrompt: string;
  userPrompt: string;
  historyMessages?: ProbeMessage[];
  camouflageVariant?: string;
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function buildProbeJobs(
  battery: PromptsBatteryData,
  options: {
    preset?: ProbePreset;
    tasks?: string[];
    languages?: ProbeLang[];
    repsT1?: number;
    repsT0?: number;
    repStart?: number;
    seed?: number;
    targetId?: string;
    camouflage?: CamouflageMode;
  } = {}
): ProbeJob[] {
  const preset = options.preset ?? "standard";
  const spec = getPresetScheduleSpec(preset);
  const parts: readonly PresetSchedulePart[] = spec.parts ?? [
    {
      suite: spec.suite === "implicit_css" ? "implicit_css" : "standard",
      languages: spec.languages,
      tasks: spec.tasks,
      repsT1: spec.repsT1,
      repsT0: spec.repsT0,
      repStart: spec.repStart,
    },
  ];
  const targetId = options.targetId ?? "probe";
  const camouflageMode: CamouflageMode = options.camouflage ?? "none";
  const seedValue = options.seed ?? 20260711;
  const jobs: ProbeJob[] = [];

  for (const part of parts) {
    const suite = part.suite === "implicit_css" ? battery.implicit_css : battery.standard;
    const taskIds =
      options.tasks && options.tasks.length > 0
        ? options.tasks.filter((t) => t in suite.tasks)
        : part.tasks && part.tasks.length > 0
          ? part.tasks.filter((t) => t in suite.tasks)
          : Object.keys(suite.tasks);

    const languages =
      options.languages && options.languages.length > 0
        ? options.languages.filter((l) => suite.languages.includes(l))
        : part.languages;

    const repsT1 = options.repsT1 ?? part.repsT1;
    const repsT0 = options.repsT0 ?? part.repsT0;
    const repStart = options.repStart ?? part.repStart;

    for (const taskId of taskIds) {
      const task = suite.tasks[taskId];
      for (const lang of languages) {
        const systemPrompt = suite.systemPrompts[task.format]?.[lang] ?? suite.systemPrompts.hex[lang];
        const userPrompt = task.prompts[lang];
        if (!systemPrompt || !userPrompt) continue;

        const tempConfigs: Array<[number, number, number]> = [
          [1.0, repsT1, repStart],
          [0.0, repsT0, 1],
        ];
        for (const [temp, count, startIdx] of tempConfigs) {
          for (let offset = 0; offset < count; offset++) {
            const rep = startIdx + offset;
            const trialKey = `${targetId}|${taskId}|${lang}|T${temp.toFixed(1)}|r${rep}`;
            if (camouflageMode !== "none") {
              const cam = applyPromptCamouflage({
                mode: camouflageMode,
                taskId,
                format: task.format,
                lang,
                rep,
                trialKey,
                seed: seedValue,
                canonicalSystemPrompt: systemPrompt,
                canonicalUserPrompt: userPrompt,
              });
              jobs.push({
                trialKey,
                taskId,
                format: task.format,
                condition: task.condition,
                lang,
                temperature: temp,
                rep,
                parity: rep % 2 === 1 ? "odd" : "even",
                systemPrompt: cam.systemPrompt,
                userPrompt: cam.userPrompt,
                ...(cam.historyMessages ? { historyMessages: cam.historyMessages } : {}),
                camouflageVariant: cam.variantTag,
              });
            } else {
              jobs.push({
                trialKey,
                taskId,
                format: task.format,
                condition: task.condition,
                lang,
                temperature: temp,
                rep,
                parity: rep % 2 === 1 ? "odd" : "even",
                systemPrompt,
                userPrompt,
              });
            }
          }
        }
      }
    }
  }

  return seededShuffle(jobs, seedValue);
}
