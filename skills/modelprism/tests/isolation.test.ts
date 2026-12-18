import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadPrompts, loadReferenceLibrary, loadThresholds } from "../src/core/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(__dirname, "..");

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === ".git") continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

describe("Standalone Skill Isolation & Asset Integrity", () => {
  it("contains zero imports or references to the parent ModelPrism repository", () => {
    const files = walkFiles(skillRoot).filter((f) => /\.(ts|mjs|js|json)$/.test(f));
    expect(files.length).toBeGreaterThan(20);

    const forbiddenPatterns = [
      /\.\.\/\.\.\/src\b/,
      /\.\.\/\.\.\/public\b/,
      /\.\.\/\.\.\/worker\b/,
      /\/Users\/hexiguan\//,
    ];

    for (const file of files) {
      if (file.endsWith("isolation.test.ts")) continue;
      const content = readFileSync(file, "utf8");
      for (const re of forbiddenPatterns) {
        expect(re.test(content), `Forbidden parent-repo reference ${re} in ${file}`).toBe(false);
      }
    }
  });

  it("declares zero runtime dependencies and ships a self-contained node:* ESM bundle", () => {
    const pkg = JSON.parse(readFileSync(resolve(skillRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0);

    const bundlePath = resolve(skillRoot, "scripts/modelprism.mjs");
    expect(existsSync(bundlePath)).toBe(true);
    const bundle = readFileSync(bundlePath, "utf8");
    expect(bundle.startsWith("#!/usr/bin/env node\n")).toBe(true);

    // Every static ESM import inside the bundle must be a built-in `node:*` module
    const importMatches = bundle.matchAll(/^\s*import\s+[^"'\n]+?\s+from\s+["']([^"']+)["'];?/gm);
    for (const m of importMatches) {
      expect(m[1].startsWith("node:"), `Non-builtin import in bundle: ${m[1]}`).toBe(true);
    }
  });

  it("loads all offline data assets (including gzipped reference library) and ships SKILL.md + references", async () => {
    const [prompts, thresholds, library] = await Promise.all([
      loadPrompts(),
      loadThresholds(),
      loadReferenceLibrary(),
    ]);

    expect(Object.keys(prompts.standard.tasks).length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(prompts.implicit_css.tasks).length).toBeGreaterThanOrEqual(8);
    expect(thresholds.cutoffs.B6v6.u_reg_clipped.tau_mid).toBeGreaterThan(0);
    expect(thresholds.cutoffs.S2_cross_provider_6v6?.hybrid.tau_mid).toBeGreaterThan(0);
    expect(library.models.length).toBeGreaterThanOrEqual(200);
    expect(library.models.filter((m) => m.implicitCells && Object.keys(m.implicitCells).length > 0).length).toBeGreaterThanOrEqual(180);

    for (const doc of [
      "SKILL.md",
      "README.md",
      "README-ZH.md",
      "references/paper-principles.md",
      "references/forensics-playbook.md",
      "references/cli-reference.md",
    ]) {
      const p = resolve(skillRoot, doc);
      expect(existsSync(p), `Missing ${doc}`).toBe(true);
      expect(readFileSync(p, "utf8").trim().length, `Empty ${doc}`).toBeGreaterThan(300);
    }
  });
});
