export * from "./core/types.js";
export * from "./core/i18n.js";
export * from "./core/parser.js";
export * from "./core/metrics.js";
export * from "./core/prompts.js";
export * from "./core/camouflage.js";
export * from "./core/confirmationPack.js";
export * from "./core/confirmation.js";
export * from "./core/library.js";
export * from "./core/modelBinding.js";
export * from "./core/customHeaders.js";
export * from "./core/collector.js";
export * from "./core/signatureProto.js";
export * from "./core/standardScore.js";
export * from "./core/antiEvasion.js";

// Re-export verdict engine WITHOUT deprecated `distanceToMatchScore` to prevent legacy scoring mistakes.
export {
  CHANNEL_PURITY_POOL_CAP,
  DEFAULT_STANDARD_SCORE_POLICY,
  applySignatureCheckToReport,
  classifyAttributionMode,
  compareEndpoints,
  computeDualTrackCompositeScore,
  distanceToCompositeColorScore,
  extractSignatureSwatchesFromSamples,
  verifyEndpoint,
  type CompareOptions,
  type StandardScorePolicy,
  type VerifyOptions,
} from "./core/verdict.js";
