import { verifyEndpoint, type VerifyOptions } from "../../src/core/index.js";

// Preserve the historical baseline of rounds 1–11 after the product switch.
export function verifyLegacy(options: VerifyOptions) {
  return verifyEndpoint({ ...options, standardScorePolicy: "legacy" });
}
