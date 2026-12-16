import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import type { verifyEndpoint } from "../../../src/core/index.js";

export const baseline = "ba4f12e79af1cdefc19197deb8a8d6840d0a2431";

// Compile the pinned scorer without changing the checkout or loading any archive as code.
// Both scorers receive the same in-memory library and thresholds.
export function loadBaseline(): typeof verifyEndpoint {
  const dir = mkdtempSync(join(tmpdir(), "score-lab-"));
  try {
    const files = execFileSync("git", ["ls-tree", "-r", "--name-only", baseline, "src/core"],
      { encoding: "utf8" }).trim().split("\n");
    for (const file of files) {
      if (!/^src\/core\/[\w-]+\.ts$/.test(file)) continue;
      writeFileSync(join(dir, file.slice("src/core/".length)),
        execFileSync("git", ["show", baseline + ":" + file]));
    }
    const outfile = join(dir, "before.cjs");
    buildSync({
      entryPoints: [join(dir, "verdict.ts")], bundle: true, platform: "node",
      format: "cjs", outfile, define: { "import.meta.url": "undefined" },
    });
    return createRequire(import.meta.url)(outfile).verifyEndpoint;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
