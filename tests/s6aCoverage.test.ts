import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("fails the release check on empty, duplicated or incomplete S6a shards", () => {
  const dir = mkdtempSync(join(tmpdir(), "s6a-coverage-"));
  try {
    for (const scenario of ["empty", "duplicate", "partial"]) {
      for (const shard of ["a", "b", "c"]) {
        const row = JSON.stringify({
          parsed: { status: "valid", rgb: [42, 60, 90] },
          task_id: "hex_warm", lang: "en", rep: 1, claimed_model: shard,
        });
        writeFileSync(join(dir, `s6a_or_shard_${shard}.jsonl`),
          scenario === "empty" ? "" : scenario === "duplicate" ? row + "\n" + row : row);
      }
      const result = spawnSync(process.execPath, ["scripts/check-s6a-unseen.mjs", "--data-dir", dir],
        { encoding: "utf8" });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        scenario === "empty" ? "No usable" : scenario === "duplicate" ? "Duplicate" : "expected 71"
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
