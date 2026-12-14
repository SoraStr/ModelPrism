import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { parseConfirmationPackJson } from "../src/core/index.js";

/**
 * Strips calibration debug stats from `.private/confirm-pack.json`, compresses it into
 * a compact `gz:<base64>` payload compatible with `worker/probeHandler.ts`, and emits:
 *   1. `.private/confirm-pack.runtime.gz.txt` (for Cloudflare Workers KV `CONFIRMATION_PACK_KV`)
 *   2. `.private/confirm-pack.secret-chunks/` (<= 4500-byte chunks for Cloudflare Worker Secrets
 *      `CONFIRMATION_PACK_JSON_1..N`, safely under the 5 KB per-secret Worker limit!)
 *
 * Security: writes strictly under `.private/` (gitignored). Never logs prompt contents.
 */
function main() {
  const inPath = process.argv[2] || ".private/confirm-pack.json";
  const outGzPath = process.argv[3] || ".private/confirm-pack.runtime.gz.txt";
  const chunkDir = ".private/confirm-pack.secret-chunks";
  const maxChunkBytes = 4500;

  if (!fs.existsSync(inPath)) {
    console.error(`Input pack not found: ${inPath}`);
    process.exit(1);
  }

  const pack = parseConfirmationPackJson(fs.readFileSync(inPath, "utf8"));
  const slimPack = {
    version: pack.version,
    packId: pack.packId,
    generatedAt: pack.generatedAt,
    totalVerifiedVariants: pack.totalVerifiedVariants,
    epochs: pack.epochs.map((ep) => ({
      id: ep.id,
      historyImplicitEn: ep.historyImplicitEn,
      historyImplicitZh: ep.historyImplicitZh,
      historyStandardEn: ep.historyStandardEn,
      historyStandardZh: ep.historyStandardZh,
      variantsByCell: Object.fromEntries(
        Object.entries(ep.variantsByCell).map(([cell, list]) => [
          cell,
          list.map((v) => ({
            id: v.id,
            userPrompt: v.userPrompt,
            ...(v.systemPrompt ? { systemPrompt: v.systemPrompt } : {}),
            ...(v.useMultiturn === false ? { useMultiturn: false } : {}),
          })),
        ])
      ),
    })),
  };

  const rawMinJson = JSON.stringify(slimPack);
  const gzPayload = `gz:${gzipSync(Buffer.from(rawMinJson, "utf8")).toString("base64")}`;

  fs.mkdirSync(path.dirname(outGzPath), { recursive: true });
  fs.writeFileSync(outGzPath, gzPayload, "utf8");

  fs.rmSync(chunkDir, { recursive: true, force: true });
  fs.mkdirSync(chunkDir, { recursive: true });
  const chunks: string[] = [];
  for (let i = 0; i < gzPayload.length; i += maxChunkBytes) {
    chunks.push(gzPayload.slice(i, i + maxChunkBytes));
  }
  chunks.forEach((chunk, idx) => {
    fs.writeFileSync(path.join(chunkDir, `CONFIRMATION_PACK_JSON_${idx + 1}.txt`), chunk, "utf8");
  });

  console.log(`Pack ID:          ${pack.packId}`);
  console.log(`Verified variants: ${pack.totalVerifiedVariants} across ${pack.epochs.length} epochs`);
  console.log(`Slim JSON size:   ${rawMinJson.length} bytes`);
  console.log(`Gzip+B64 size:    ${gzPayload.length} bytes -> ${outGzPath}`);
  console.log(`Secret chunks:    ${chunks.length} chunk(s) (<= ${maxChunkBytes} B each) -> ${chunkDir}/`);
  console.log("\n--- Option 1 (Recommended): Cloudflare Workers KV ---");
  console.log(`wrangler kv key put --binding=CONFIRMATION_PACK_KV "confirm-pack-v2" --path=${outGzPath}`);
  console.log("\n--- Option 2 (Zero-KV): Cloudflare Worker Secrets ---");
  if (chunks.length === 1) {
    console.log(`wrangler secret put CONFIRMATION_PACK_JSON < ${outGzPath}`);
  } else {
    chunks.forEach((_c, idx) => {
      console.log(
        `wrangler secret put CONFIRMATION_PACK_JSON_${idx + 1} < ${chunkDir}/CONFIRMATION_PACK_JSON_${idx + 1}.txt`
      );
    });
  }
}

main();
