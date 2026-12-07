import { chmodSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const entryPoint = resolve(rootDir, "src/cli/main.ts");
const outfile = resolve(rootDir, "scripts/modelprism.mjs");

await build({
  absWorkingDir: rootDir,
  entryPoints: [entryPoint],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  minify: false,
  sourcemap: false,
  packages: "bundle",
  banner: {
    js: "#!/usr/bin/env node\n",
  },
  external: ["node:*"],
  logLevel: "info",
});

chmodSync(outfile, 0o755);
const sizeKb = (statSync(outfile).size / 1024).toFixed(1);
console.log(`Built standalone zero-dependency CLI: ${outfile} (${sizeKb} KiB)`);
