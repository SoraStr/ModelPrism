import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

let explicitDataDir: string | null = null;

export function setDataDirOverride(dir: string | null): void {
  explicitDataDir = dir ? resolve(dir) : null;
}

export function resolveSkillDataDir(): string {
  if (explicitDataDir) {
    return explicitDataDir;
  }
  const envDir = process.env.MODELPRISM_DATA_DIR?.trim();
  if (envDir) {
    return resolve(envDir);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../data"),      // bundled: scripts/modelprism.mjs -> data/
    resolve(here, "../../data"),   // source:  src/core/dataLoader.ts -> data/
    resolve(here, "data"),         // root fallback
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, "prompts.json"))) {
      return dir;
    }
  }
  return candidates[0];
}

/**
 * Load an offline JSON data asset from the standalone skill's `data/` directory.
 * Transparently supports both `<filename>` and gzip-compressed `<filename>.gz`.
 */
export async function readSkillDataJson<T>(filename: string): Promise<T> {
  const dataDir = resolveSkillDataDir();
  const plainPath = resolve(dataDir, filename);
  if (existsSync(plainPath)) {
    const raw = readFileSync(plainPath, "utf8");
    return JSON.parse(raw) as T;
  }
  const gzPath = resolve(dataDir, `${filename}.gz`);
  if (existsSync(gzPath)) {
    const compressed = readFileSync(gzPath);
    const raw = gunzipSync(compressed).toString("utf8");
    return JSON.parse(raw) as T;
  }
  throw new Error(
    `Offline data asset "${filename}" (or "${filename}.gz") not found in "${dataDir}".`
  );
}
