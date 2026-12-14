import type {
  CompareVerdictLevel,
  ModelBinding,
  ProbeSample,
  VerificationReport,
} from "../core/index.js";
import type { ScoreSourceMode, SelfAuditCaveat } from "../selfaudit/responseIngestor.js";

export type ForensicSeverity = "hard_evidence" | "strong_signal" | "note";

export interface ForensicFinding {
  id: string;
  severity: ForensicSeverity;
  category:
    | "leaked_tag"
    | "duplicate_backend"
    | "token_arithmetic"
    | "tokenizer_mismatch"
    | "response_id"
    | "syntax_drift"
    | "brand_color_clue"
    | "dispersion_guard"
    | "self_audit_caveat";
  affectedModels: string[];
  title: string;
  observation: string;
  interpretation: string;
  evidenceSamples?: Array<{
    trialKey: string;
    responseId?: string | null;
    rawText: string;
    detail: string;
  }>;
}

export interface EndpointSampleSet {
  label: string;
  claimedModel: string;
  modelBinding?: ModelBinding;
  stage?: "stage1" | "stage2" | "auto";
  stage2Mode?: "independent" | "append";
  samples: ProbeSample[];
  plannedCalls?: number;
  failedCalls?: number;
  existingReport?: VerificationReport | null;
}

export interface PureColorRankEntry {
  modelId: string;
  profile: "standard" | "cot_low";
  uRegClipped: number | null;
  energyReg: number;
  hybrid: number;
  hexJsd: number;
  sharedCells: number;
}

export interface ResponseIdAuditStats {
  totalWithId: number;
  uniqueCount: number;
  msg01Count: number;
  msg01ValidBase58Count: number;
  msg01UuidV7Count: number;
  firstTimestampUtc: string | null;
  lastTimestampUtc: string | null;
  prefixShapes: Record<string, number>;
}

export interface TokenAuditStats {
  inputTokenRange: [number, number] | null;
  outputTokenRange: [number, number] | null;
  outputTokenMedian: number | null;
  reasoningTokenRange: [number, number] | null;
  reasoningTokenMedian: number | null;
  cotNonZeroCount: number;
  cotRate: number;
  hexVisibleTokenDist: Record<string, number>;
  rgbVisibleTokenDist: Record<string, number>;
  arithmeticAnomalies: Array<{
    trialKey: string;
    responseId: string | null;
    rawText: string;
    format: string;
    outputTokens: number;
    reasoningTokens: number;
    visibleDiff: number;
  }>;
  unstableRawVisibleTokens: Array<{
    rawText: string;
    observedDiffs: number[];
  }>;
  zhMinusEnInputRange: [number, number] | null;
}

export interface SyntaxAuditStats {
  hexTotal: number;
  hexLowerCount: number;
  rgbTotal: number;
  rgbSpacedCount: number;
  refRgbSpacedRate: number | null;
  brandColorHits: Array<{
    cellKey: string;
    hex: string;
    count: number;
    brand: string;
  }>;
}

export interface EndpointForensicSummary {
  label: string;
  claimedModel: string;
  resolvedRefId: string | null;
  sampleCount: number;
  validCount: number;
  latencyMedianMs: number | null;
  verdict: VerificationReport;
  claimedPureColorStd: PureColorRankEntry | null;
  claimedPureColorCot: PureColorRankEntry | null;
  topPureColorCandidates: PureColorRankEntry[];
  topSameVendorCandidates: PureColorRankEntry[];
  highDispersionUShrinkageRisk: boolean;
  responseIdStats: ResponseIdAuditStats;
  tokenStats: TokenAuditStats;
  syntaxStats: SyntaxAuditStats;
  keyCellColors: Record<string, string[]>;
}

export interface PairwiseComparisonEntry {
  modelA: string;
  modelB: string;
  uRegClipped: number | null;
  energyReg: number;
  hybrid: number;
  hexJsd: number;
  permutationPValue: number | null;
  sameGatewayVerdict: CompareVerdictLevel;
  crossProviderVerdict: CompareVerdictLevel;
  referencePairStd: { u: number | null; e: number; h: number } | null;
  referencePairCot: { u: number | null; e: number; h: number } | null;
  suspectedSharedBackend: boolean;
}

export interface FullForensicsReport {
  analyzedAt: string;
  sourceMode: ScoreSourceMode | "live_probe" | "offline_import";
  caveat: SelfAuditCaveat | null;
  endpointCount: number;
  totalSamples: number;
  endpoints: EndpointForensicSummary[];
  pairwiseMatrix: PairwiseComparisonEntry[];
  findings: ForensicFinding[];
}
