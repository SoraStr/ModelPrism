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
