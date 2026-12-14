function generateShortUuid8(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID().replace(/-/g, "").slice(0, 8).toLowerCase();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(4);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return Math.random().toString(16).slice(2, 10).padEnd(8, "0");
}

/**
 * Build a collision-free UTC ISO + 8-char UUID export filename:
 * `<prefix>-YYYYMMDDTHHMMSSZ-<8hex>.json` (e.g. `hueprint-report-20261209T174616Z-a3f8c21e.json`).
 */
export function buildTimestampUuidFilename(prefix: string, date = new Date()): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "hueprint-report";
  const utcStamp = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `${safePrefix}-${utcStamp}-${generateShortUuid8()}.json`;
}

/**
 * Trigger a browser download for a JSON object with a sanitized filename.
 */
export function downloadJson(filename: string, data: unknown): void {
  const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "-");
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
