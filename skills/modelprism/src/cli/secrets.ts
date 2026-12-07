import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  collectHeaderSecrets,
  redactSecrets,
  redactUrlCredentials,
  sanitizeExtraHeaders,
} from "../core/index.js";
import { getStringFlag, type ParsedCliArgs } from "./args.js";

/**
 * Resolve API key strictly prioritizing explicit CLI key flags (`--api-key-env`, `--api-key-file`,
 * `--api-key`) over default ambient environment variables (`MODELPRISM_API_KEY*`).
 */
export function resolveApiKey(
  args: ParsedCliArgs,
  options: {
    envFlag?: string;
    fileFlag?: string;
    directFlag?: string;
    defaultEnvVars?: string[];
  } = {}
): string | undefined {
  const envFlag = options.envFlag ?? "api-key-env";
  const fileFlag = options.fileFlag ?? "api-key-file";
  const directFlag = options.directFlag ?? "api-key";
  const defaultEnvVars = options.defaultEnvVars ?? ["MODELPRISM_API_KEY"];

  const envName = getStringFlag(args, envFlag);
  if (envName) {
    const fromNamedEnv = process.env[envName]?.trim();
    if (!fromNamedEnv) {
      throw new Error(`Environment variable "${envName}" is empty or not set.`);
    }
    return fromNamedEnv;
  }

  const keyFile = getStringFlag(args, fileFlag);
  if (keyFile) {
    const content = readFileSync(resolve(keyFile), "utf8").trim();
    if (!content) {
      throw new Error(`API key file "${keyFile}" is empty.`);
    }
    return content;
  }

  const direct = getStringFlag(args, directFlag);
  if (direct) {
    return direct;
  }

  for (const envVar of defaultEnvVars) {
    const fromDefaultEnv = process.env[envVar]?.trim();
    if (fromDefaultEnv) return fromDefaultEnv;
  }

  return undefined;
}

export function parseHeaderFlags(
  rawHeaders: readonly string[] | undefined
): Record<string, string> | undefined {
  if (!rawHeaders || rawHeaders.length === 0) return undefined;
  const map: Record<string, string> = {};
  for (const item of rawHeaders) {
    const idx = item.indexOf(":");
    if (idx <= 0) {
      throw new Error('Invalid --header entry (missing ":"). Expected "Header-Name: value".');
    }
    const name = item.slice(0, idx).trim();
    const value = item.slice(idx + 1).trim();
    if (!name) {
      throw new Error('Invalid --header entry: empty header name. Expected "Header-Name: value".');
    }
    map[name] = value;
  }
  return sanitizeExtraHeaders(map);
}

export function collectCliSecrets(
  keys: Array<string | undefined>,
  headersList: Array<Record<string, string> | undefined>
): string[] {
  const out: string[] = [];
  for (const k of keys) {
    if (k && k.trim()) out.push(k.trim());
  }
  for (const h of headersList) {
    out.push(...collectHeaderSecrets(h));
  }
  return out;
}

export function safeRedactText(text: string, secrets: readonly string[]): string {
  const withoutUrlCreds = text.replace(
    /\b(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    "$1***:***@"
  );
  return redactSecrets(withoutUrlCreds, secrets);
}

export function safeRedactUrl(url: string): string {
  return redactUrlCredentials(url);
}
