export interface ParsedCliArgs {
  command: string;
  subcommand: string | null;
  positionals: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
}

const BOOLEAN_FLAGS = new Set([
  "help",
  "h",
  "version",
  "v",
  "auto-stage2",
  "with-sig",
  "with-cross-sig",
  "include-stealth",
  "include-samples",
  "merge",
  "quiet",
  "q",
  "pretty",
  "fail-on-mismatch",
  "fold-system",
]);

const MULTI_VALUE_FLAGS = new Set(["header", "header-a", "header-b", "H"]);

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx > 2) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (MULTI_VALUE_FLAGS.has(key)) {
          if (!multiFlags[key]) multiFlags[key] = [];
          multiFlags[key].push(val);
        } else {
          flags[key] = val;
        }
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        flags[key] = true;
      } else {
        i++;
        if (MULTI_VALUE_FLAGS.has(key)) {
          if (!multiFlags[key]) multiFlags[key] = [];
          multiFlags[key].push(next);
        } else {
          flags[key] = next;
        }
      }
      continue;
    }
    if (token.startsWith("-") && token.length === 2) {
      const short = token.slice(1);
      if (short === "h") {
        flags.help = true;
      } else if (short === "v") {
        flags.version = true;
      } else if (short === "q") {
        flags.quiet = true;
      } else if (short === "c") {
        const next = argv[++i];
        if (next !== undefined) flags.concurrency = next;
      } else if (short === "H") {
        const next = argv[++i];
        if (next !== undefined) {
          if (!multiFlags.header) multiFlags.header = [];
          multiFlags.header.push(next);
        }
      } else {
        flags[short] = true;
      }
      continue;
    }
    positionals.push(token);
  }

  const command = positionals[0] ?? "help";
  const subcommand = positionals[1] ?? null;
  return {
    command: command.toLowerCase(),
    subcommand: subcommand ? subcommand.toLowerCase() : null,
    positionals,
    flags,
    multiFlags,
  };
}

export function getStringFlag(
  args: ParsedCliArgs,
  ...names: string[]
): string | undefined {
  for (const n of names) {
    const v = args.flags[n];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

export function getBoolFlag(args: ParsedCliArgs, ...names: string[]): boolean {
  for (const n of names) {
    const v = args.flags[n];
    if (v === true) return true;
    if (typeof v === "string" && ["1", "true", "yes"].includes(v.toLowerCase())) return true;
  }
  return false;
}

export function getNumberFlag(
  args: ParsedCliArgs,
  fallback: number,
  ...names: string[]
): number {
  const raw = getStringFlag(args, ...names);
  if (raw === undefined) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}
