import { execFileSync } from "node:child_process";
import { rmSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sdkDir = resolve(__dirname, "..");
const distDir = resolve(sdkDir, "dist");

rmSync(distDir, { recursive: true, force: true });

// 1. Build deduplicated ESM bundles with automatic shared chunks (0 node:* imports)
await build({
  absWorkingDir: sdkDir,
  entryPoints: {
    index: "src/index.ts",
    core: "src/core.ts",
    data: "src/data.ts",
  },
  outdir: distDir,
  bundle: true,
  splitting: true,
  platform: "neutral",
  format: "esm",
  target: "es2022",
  mainFields: ["module", "main"],
  outExtension: { ".js": ".mjs" },
  chunkNames: "chunks/[name]-[hash]",
  minify: false,
  sourcemap: false,
  logLevel: "info",
});

// 2. Build shared embedded reference-library CJS chunk once so index.cjs / core.cjs / data.cjs never duplicate 480 KiB
await build({
  absWorkingDir: sdkDir,
  entryPoints: { "chunks/reference-library": "src/embedded/referenceLibrary.ts" },
  outdir: distDir,
  bundle: true,
  platform: "neutral",
  format: "cjs",
  target: "es2022",
  outExtension: { ".js": ".cjs" },
  minify: false,
  logLevel: "info",
});

const externalizeRefLibPlugin = {
  name: "externalize-ref-lib-cjs",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /embedded\/referenceLibrary(?:\.js|\.ts)?$/ }, () => ({
      path: "./chunks/reference-library.cjs",
      external: true,
    }));
  },
};

// 3. Build CJS entry bundles referencing the shared reference-library chunk
await build({
  absWorkingDir: sdkDir,
  entryPoints: {
    index: "src/index.ts",
    core: "src/core.ts",
    data: "src/data.ts",
  },
  outdir: distDir,
  bundle: true,
  platform: "neutral",
  format: "cjs",
  target: "es2022",
  mainFields: ["module", "main"],
  outExtension: { ".js": ".cjs" },
  plugins: [externalizeRefLibPlugin],
  minify: false,
  sourcemap: false,
  logLevel: "info",
});

// 4. Emit full TypeScript .d.ts declarations into dist/
const tscBin = resolve(sdkDir, "../node_modules/.bin/tsc");
const localTscBin = resolve(sdkDir, "node_modules/.bin/tsc");
let resolvedTsc = "tsc";
try {
  statSync(localTscBin);
  resolvedTsc = localTscBin;
} catch {
  try {
    statSync(tscBin);
    resolvedTsc = tscBin;
  } catch {
    resolvedTsc = "tsc";
  }
}

execFileSync(resolvedTsc, ["-p", resolve(sdkDir, "tsconfig.build.json")], {
  cwd: sdkDir,
  stdio: "inherit",
});

console.log(`Built ModelPrism universal SDK (ESM + CJS + .d.ts) into ${distDir}`);
