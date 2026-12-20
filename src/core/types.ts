export type Locale = "en-US" | "zh-CN";
export type ProbeLang = "en" | "zh" | "ru" | "ar";
export type ProbeFormat = "hex" | "rgb_triplet" | "single_word";
export type ProbeCondition = "random" | "favorite" | "semantic_anchor" | "implicit_ui";
export type CamouflageMode = "none" | "paraphrase" | "code_todo" | "multiturn" | "mixed";

export interface ProbeMessage {
  role: "user" | "assistant";
  content: string;
}

export type ApiProtocol =
  | "auto"
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "cloudflare"
  | "cloudflare-gateway"
  | "openai"
  | "cc"
  | "responses"
  | "anthropic";

export type NormalizedProtocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "cloudflare"
  | "cloudflare-gateway";

export type ReasoningMode = "disabled" | "auto" | "low" | "medium" | "high";

export type ParseStatus = "valid" | "empty" | "refusal" | "invalid";

export interface HexSyntaxInfo {
  has_hash: boolean;
  letter_case: "upper" | "lower" | "mixed" | "numeric_only";
  is_websafe_pair: boolean;
  strict_single_token_format: boolean;
}

export interface RgbTripletSyntaxInfo {
  space_after_comma: boolean;
  strict_single_token_format: boolean;
}

export interface SingleWordSyntaxInfo {
  strict_single_token_format: boolean;
}

export type SyntaxInfo = HexSyntaxInfo | RgbTripletSyntaxInfo | SingleWordSyntaxInfo;

export interface ParsedColorResponse {
  parser_version: "3.0";
  visible_text: string;
  has_reasoning_trace: boolean;
  reasoning_char_len: number;
  first_think_word: string | null;
  status: ParseStatus;
  rgb: [number, number, number] | null;
  voxel_bin_8: string | null;
  canonical_hex: string | null;
  syntax: SyntaxInfo | null;
}

export type ThinkingSignatureKind =
  | "anthropic_proto"
  | "fake_uuid"
  | "b64_other"
  | "other"
  | "none";

export interface AnthropicSampleTelemetry {
  has_thinking_block: boolean;
  thinking_signature_kind: ThinkingSignatureKind;
  thinking_signature_len: number;
  thinking_signature_prefix?: string | null;
  cache_creation_tokens?: number | null;
  service_tier?: string | null;
  inference_geo?: string | null;
  speed?: string | null;
}

export interface AgentEnrollmentMeta {
  sourceType: "subagent_enrollment";
  /** Underlying declared or canonical model ID (e.g. "google/gemini-4-neon"). Mandatory. */
  baseModelId: string;
  /** Host IDE / Agent harness name (e.g. "Antigravity Desktop"). Mandatory. */
  agentName: string;
  /** Subscription tier label (e.g. "Google AI Pro", "Google AI Ultra 5x"). Mandatory. */
  subscriptionTier: string;
  /** Optional host IDE / Agent version (e.g. "2.38.0"). */
  agentVersion?: string;
  /** Optional reasoning / thinking effort setting (e.g. "default", "low", "high"). */
  reasoningEffort?: string;
  /** ISO-8601 timestamp when this subagent baseline cluster was enrolled or updated. */
  enrolledAt: string;
}

export interface NearestAgentBaselineNotice {
  candidateModelId: string;
  enrollment: AgentEnrollmentMeta;
  /** Closest non-agent (bare API) candidate for side-by-side reference, if available. */
  closestRawApiModelId: string | null;
  closestRawApiMatchScore: number | null;
  /** True when this verification itself ran in `subagent_self_audit` mode. */
  isSelfAuditMode: boolean;
  /** Neutral bilingual advisory message (informational only; never raises a subscription alarm). */
  message: string;
}

export interface SampleUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  reasoning_tokens?: number | null;
  cached_tokens?: number | null;
  neurons?: number | null;
}

export interface ProbeSample {
  trial_key: string;
  timestamp_utc?: string;
  target_id?: string;
  protocol?: string;
  claimed_model?: string;
  reported_model?: string | null;
  provider?: string | null;
  task_id: string;
  condition?: ProbeCondition | string;
  format: ProbeFormat;
  lang: ProbeLang | string;
  temperature?: number;
  temperature_sent?: number | null;
  rep: number;
  parity?: "odd" | "even";
  latency_ms?: number | null;
  response_id?: string | null;
  finish_reason?: string | null;
  usage?: SampleUsage;
  anthropic_telemetry?: AnthropicSampleTelemetry;
  raw_text: string;
  explicit_reasoning?: string;
  /** Mandatory per-sample provenance tag for subagent-enrolled baselines (model, agent, subscription). */
  agent_enrollment?: AgentEnrollmentMeta;
  /** Optional camouflage variant tag (e.g. "canonical", "paraphrase:p1", "code_todo:css", "multiturn:ts"). */
  camouflage_variant?: string;
  parsed: ParsedColorResponse;
}

export interface CellSummary {
  n_valid: number;
  hex_counts: Record<string, number>;
  voxel_counts: Record<string, number>;
  soft_voxel_counts: Record<string, number>;
  syntax_counts: Record<string, number>;
  think_word_counts: Record<string, number>;
  reason_len_bins: Record<string, number>;
  rgb_arr: [number, number, number][]; // RGB100 coordinates
}

export interface CellDistanceMetrics {
  robust_manifold: number;
  hybrid: number;
  hybrid_reg: number;
  soft_voxel_jsd: number;
  energy_reg: number;
  voxel_jsd: number;
  hex_jsd: number;
  energy_norm: number;
  energy_raw: number;
  w2_norm: number;
  w2_raw: number;
  w2_centroid: number;
  w2_cov: number;
  side_jsd: number;
  u_e2: number | null;
  u_reg_signed: number | null;
  u_reg_clipped: number | null;
  /** Concave p=0.5 power mean of per-cell u_reg_clipped across shared cells: (mean(sqrt(u_i)))^2. */
  u_reg_sqrt_mean?: number | null;
}

export interface ReferenceCell {
  rgb: [number, number, number][]; // raw [0..255] integers
  syntaxCounts: Record<string, number>;
  thinkWordCounts?: Record<string, number>;
  reasonLenBins?: Record<string, number>;
  nTotal?: number;
  nValid?: number;
}

export interface ReferenceModel {
  id: string;
  displayName: string;
  /** Optional localized Chinese display name (used for curated/unlisted weights such as Claude Unknown I). */
  displayNameZh?: string;
  aliases: string[];
  vendor: string;
  family: string;
  sublineage: string;
  isSingleton: boolean;
  sources: string[];
  /** Optional human-readable provenance badge shown in UI (e.g. "未知来源" / "Unknown source"). */
  sourceLabel?: Partial<Record<Locale, string>>;
  /** Optional localized description shown in LibraryInspectorDialog. */
  description?: Partial<Record<Locale, string>>;
  signatureSwatches: string[];
  cellCount: number;
  cells: Record<string, ReferenceCell>;
  implicitCells?: Record<string, ReferenceCell>;
  /** Low-effort CoT baseline (standard 4-lang cells) collected for reasoning-capable models. */
  cotCells?: Record<string, ReferenceCell>;
  /** Low-effort CoT stealth baseline (implicit CSS/JSON cells) collected for reasoning-capable models. */
  cotImplicitCells?: Record<string, ReferenceCell>;
  /** Provenance metadata when this reference cluster was enrolled via Skill subagent mode. */
  agentEnrollment?: AgentEnrollmentMeta;
  /** Optional ISO-8601 release timestamp used for automatic "New Models" discovery in LibraryView. */
  releasedAt?: string;
  isCustom?: boolean;
}

export interface ReferenceLibraryData {
  version: string;
  protocol: string;
  generatedAt: string;
  modelCount: number;
  models: ReferenceModel[];
}

export interface PromptTask {
  id: string;
  format: ProbeFormat;
  condition: ProbeCondition;
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  prompts: Record<string, string>;
}

export interface PromptSuite {
  languages: ProbeLang[];
  systemPrompts: Record<string, Record<string, string>>;
  tasks: Record<string, PromptTask>;
}

export interface PromptsBatteryData {
  version: string;
  standard: PromptSuite;
  implicit_css: PromptSuite;
}

export interface CutoffPair {
  tau_mid: number;
  tau_u0?: number;
  tau_drift?: number;
  eer?: number;
  auc?: number;
}

export interface DistributionPercentiles {
  n: number;
  mean: number;
  p0: number;
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p100: number;
}

export interface ThresholdsData {
  protocol: string;
  constants: {
    rgbScale: number;
    energyDelta0: number;
    w2CovReg: number;
    w2LengthScale: number;
    hardVoxelWidth: number;
    softVoxelWidth: number;
  };
  cutoffs: {
    B3v3: Record<string, CutoffPair>;
    B6v6: Record<string, CutoffPair>;
    B8v7: Record<string, CutoffPair>;
    B10_stage1: Record<string, CutoffPair>;
    B10_stage2: Record<string, CutoffPair>;
    S2_cross_provider_6v6?: Record<string, CutoffPair>;
    S2_cross_provider_3v3?: Record<string, CutoffPair>;
    S2_cross_provider_10x6?: Record<string, CutoffPair>;
    S2_cross_provider_10x3?: Record<string, CutoffPair>;
  };
  distributions: Record<
    string,
    Record<string, { genuine: DistributionPercentiles; impostor: DistributionPercentiles }>
  >;
}

export interface DemoScenario {
  id: string;
  kind: "match" | "swap" | "downgrade" | "drift";
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  claimedModel: string;
  actualModel: string;
  sourceCohort: string;
  expectedVerdict: VerdictLevel;
  expectedTop1: string;
  stage1Samples: ProbeSample[];
  stage2Samples: ProbeSample[];
}

export interface DemoScenariosData {
  version: string;
  scenarios: DemoScenario[];
}

export type ProbePreset =
  | "recommended"
  | "recommended_stage2"
  | "quick"
  | "stage2"
  | "stage2_confirm"
  | "standard"
  | "deep"
  | "stealth"
  | "stealth_stage2"
  | "standard_stage2"
  | "deep_stage2";

export type CompareMode = "same_gateway" | "cross_provider";

export type TransportMode = "relay" | "direct";

export interface CollectorTarget {
  protocol?: ApiProtocol;
  baseUrl: string;
  apiKey?: string;
  model: string;
  accountId?: string;
  maxTokens?: number;
  reasoningMode?: ReasoningMode;
  temperature?: number;
  /** Fold system prompt into the user message (useful when a relay intercepts requests carrying a system field with pong stubs). */
  foldSystemIntoUser?: boolean;
  extraHeaders?: Record<string, string>;
  extraBody?: Record<string, unknown>;
}

export type ThinkingSignatureCheckStatus =
  | "verified_strict"
  | "ignored_by_proxy"
  | "forged_uuid_signature"
  | "control_rejected"
  | "no_thinking_block"
  | "unsupported_protocol"
  | "error";

export interface ThinkingSignatureCheckResult {
  status: ThinkingSignatureCheckStatus;
  responseId: string | null;
  signatureKind: ThinkingSignatureKind;
  signatureLen: number;
  thinkingTokens: number | null;
  /** HTTP status of the unmodified control turn replaying the original thinking block + signature. */
  controlHttpStatus?: number | null;
  tamperHttpStatus: number | null;
  tamperDetail: string | null;
  elapsedMs: number;
}

export type CrossSignatureCheckStatus =
  | "cryptographically_verified"
  | "rejected_by_verifier"
  | "verifier_not_strict"
  | "no_thinking_block"
  | "error";

export interface CrossSignatureCheckResult {
  status: CrossSignatureCheckStatus;
  sourceResponseId: string | null;
  sourceSignatureKind: ThinkingSignatureKind;
  sourceSignatureLen: number;
  originalHttpStatus: number | null;
  tamperedHttpStatus: number | null;
  detail: string;
  elapsedMs: number;
}

export interface CollectorProgress {
  completed: number;
  total: number;
  valid: number;
  invalid: number;
  failed: number;
  latestSample?: ProbeSample;
  elapsedMs: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
}

export interface CollectOptions {
  target: CollectorTarget;
  preset?: ProbePreset;
  transport?: TransportMode;
  relayEndpoint?: string;
  customFetch?: typeof fetch;
  tasks?: string[];
  languages?: ProbeLang[];
  repsT1?: number;
  repsT0?: number;
  repStart?: number;
  concurrency?: number;
  timeoutMs?: number;
  maxRetries?: number;
  seed?: number;
  /** Anti-evasion prompt camouflage mode (defaults to "none" for canonical prompts.json). */
  camouflage?: CamouflageMode;
  /** Optional random per-request pacing jitter in milliseconds to break burst-pattern detectors. */
  jitterMs?: number;
  signal?: AbortSignal;
  onSample?: (sample: ProbeSample, progress: CollectorProgress) => void;
  onError?: (error: Error, trialKey: string) => void;
  promptsBattery?: PromptsBatteryData;
}

export interface CollectResult {
  samples: ProbeSample[];
  protocolUsed: NormalizedProtocol;
  /** Set when `protocol: "auto"` probed Anthropic Messages first and fell back to OpenAI Chat Completions. */
  protocolFallbackFrom?: NormalizedProtocol;
  totalCalls: number;
  validCount: number;
  invalidCount: number;
  failedCount: number;
  aborted: boolean;
  elapsedMs: number;
  usageSummary: {
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
}

export type VerdictLevel = "match" | "suspicious" | "mismatch" | "unknown";
export type CompareVerdictLevel = "same_model" | "drifted" | "different_model" | "insufficient_data";

export type AttributionMode = "quick" | "stealth" | "standard" | "deep";
export type AttributionGateReason =
  | "mode_cutoff"
  | "small_n_rescue"
  | "geometry_rescue"
  | "below_cutoff"
  | "excess_dispersion";

export interface AttributionGateResult {
  policy: "abg-core";
  mode: AttributionMode;
  modeCutoff: number;
  passed: boolean;
  reason: AttributionGateReason;
  refMedianN: number | null;
  top1ScoreU: number | null;
  gap12: number | null;
  excessDispersion: number | null;
}

export interface CandidateMatch {
  modelId: string;
  displayName: string;
  displayNameZh?: string;
  sourceLabel?: Partial<Record<Locale, string>>;
  description?: Partial<Record<Locale, string>>;
  vendor: string;
  family: string;
  sublineage: string;
  signatureSwatches: string[];
  sharedCells: number;
  /** Number of shared cells whose individual D4a cell ratio falls within the per-cell match cutoff (<= 1.0). */
  alignedCells?: number;
  matchScore: number; // 0-100
  metrics: CellDistanceMetrics;
  sameFamilyAsClaimed: boolean;
  sameModelVariantAsClaimed?: boolean;
  /** Reference profile used when scoring this candidate ("cot_low" when CoT-aware routing selected cotCells). */
  reasoningProfile?: "standard" | "cot_low";
  /** Present when this candidate is a subagent-enrolled wrapper cluster. */
  agentEnrollment?: AgentEnrollmentMeta;
}

export interface AnomalyItem {
  code:
    | "unrequested_reasoning_traces"
    | "hidden_token_overhead"
    | "injected_system_prompt"
    | "input_token_variance"
    | "mixed_upstream_telemetry"
    | "response_caching_suspect"
    | "low_entropy_replay_suspect"
    | "t0_non_determinism"
    | "low_validity_rate"
    | "reported_model_mismatch"
    | "awq_deployment_label"
    | "cross_gateway_surface_drift"
    | "probe_interception_pong"
    | "non_canonical_anthropic_id"
    | "forged_thinking_signature"
    | "thinking_signature_size_anomaly"
    | "leaked_control_tag"
    | "impossible_token_arithmetic"
    | "constant_pegged_output_tokens";
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  count?: number;
  share?: number;
}

export interface Stage2Recommendation {
  preset: ProbePreset;
  mode: "independent" | "append";
  calls: number;
}

export interface RareColorHit {
  hex: string;
  queryCount: number;
  refCount: number;
  libraryModelCount: number;
  cells: string[];
}

export interface RareColorEvidence {
  modelId: string;
  librarySize: number;
  hits: RareColorHit[];
}

export type ScoringMode = "endpoint" | "subagent_self_audit";

export type CompositeScoreAdjustmentCategory =
  | "confidence"
  | "channel_purity"
  | "integrity_cap"
  | "dual_track";

export interface CompositeScoreAdjustment {
  code: string;
  category: CompositeScoreAdjustmentCategory;
  /** Signed delta applied to score (negative for deductions, positive for bonuses, 0 when cap-only). */
  delta: number;
  /** Hard ceiling applied (if any), e.g., 55 for mixed routing or 58 for unattributed blind run. */
  cap?: number;
  label: string;
}

type PermutationSupport = { withinZ: number; crossZ: number; normZ: number };
type SpreadSupport = PermutationSupport & { spread: number; repeat: number; target: number };
type RandomSupport = SpreadSupport & { gap: number; contrast: number };
type RecurrenceSupport = RandomSupport & {
  /** Geometric mean of within-group recurrence, excluding self-pairs. */
  recurrence: number;
  /** Average half squared distance between empirical color frequencies. */
  difference: number;
};
type PairedSupport = RecurrenceSupport & {
  languageGap: number;
  formatGap: number;
  formatSpread: number;
};
type StructuredSupport = PermutationSupport & {
  langDotZ: number;
  fmtConsistZ: number;
  langConsistZ: number;
  dispZ: number;
  structNormZ: number;
};
type OmnibusSupport = {
  omnibusP: number;
  truncScore: number;
  minComponentP: number;
  permutations: number;
};
type GroupedOmnibusSupport = {
  method: "exact-histogram" | "mc-stratified";
  seed: number | null;
  permutations: number;
  pNumerator: string;
  pDenominator: string;
  omnibusP: number;
  truncScore: number;
  groupP: [number, number, number];
};
type SparseHingeSupport = {
  method: "exact-histogram" | "mc-stratified";
  seed: number | null;
  permutations: number;
  pNumerator: string;
  pDenominator: string;
  omnibusP: number;
  statScore: number;
  withinZ: number;
  crossZ: number;
  dispZ: number;
  dispRandZ: number;
  pairNormZ: number;
};

export type StandardScoreEvidence = {
  /** Out of 20 task-language cells, each with at least two valid colors per side. */
  pairedCells: number;
  meanExcess: number;
  /** Limit on color and confidence combined, before channel deductions. */
  ceiling: number;
  reason: "coverage" | "color" | "exact";
} & (
  | { version: "standard60-v1" }
  | { version: "standard60-v3" | "standard60-v4"; target: number }
  | ({ version: "standard60-v5" } & PermutationSupport)
  | ({ version: "standard60-v6" } & SpreadSupport)
  | ({ version: "standard60-v7" } & RandomSupport)
  | ({ version: "standard60-v8" } & RecurrenceSupport)
  | ({ version: "standard60-v9" } & PairedSupport)
  | ({ version: "standard60-v10"; hexMismatch: number } & PairedSupport)
  | ({ version: "standard60-v11" } & StructuredSupport)
  | ({ version: "standard60-v12" } & OmnibusSupport)
  | ({ version: "standard60-v13" } & GroupedOmnibusSupport)
  | ({ version: "standard60-v14" } & SparseHingeSupport)
  | ({ version: "standard60-v15" } & SparseHingeSupport)
  | ({ version: "standard60-v16" } & SparseHingeSupport)
);

export interface CompositeScoreBreakdown {
  /** Absent in legacy reports, non-standard schedules and non-match verdicts. */
  standardScore?: StandardScoreEvidence;
  scoringMode: ScoringMode;
  /** True when API channel/signature/token telemetry signals are excluded (e.g. subagent self-audit). */
  channelSignalsExcluded: boolean;
  /** Scale-invariant fused color fingerprint score (0-100; tau -> 75, 1.35*tau -> 59). */
  baseColorScore: number;
  /** Primary 1:1 color score component on the 0-100 composite scale, if applicable. */
  primaryColorScore: number | null;
  /** Multi-scale hybrid color score component on the 0-100 composite scale, if applicable. */
  hybridColorScore: number | null;
  /** Raw sum of channel-purity deductions before the pool cap (always >= 0). */
  channelPenaltyRaw: number;
  /** Effective channel-purity deduction after applying the pool cap (0..channelPenaltyCap). */
  channelPenaltyApplied: number;
  /** Maximum total deduction allowed from the channel-purity pool (15 in endpoint mode, 0 in subagent_self_audit). */
  channelPenaltyCap: number;
  /** Ordered list of confidence bonuses, channel-purity deductions, and integrity caps applied. */
  adjustments: CompositeScoreAdjustment[];
  /** Effective upper cap that constrained the final score, if any. */
  effectiveCap: number | null;
  /** Final composite match score (0-100), matching `VerificationReport.matchScore`. */
  finalScore: number;
}

export interface VerificationReport {
  locale: Locale;
  /** Version tag of the reference library used to compute this report. */
  libraryVersion?: string;
  verdict: VerdictLevel;
  /** Composite match score (0-100) incorporating color fingerprint, statistical confidence, integrity caps, and (in endpoint mode) capped channel-purity deductions. */
  matchScore: number; // 0-100
  /** Legacy pure single-metric color score (distanceToMatchScore, tau -> 68) preserved for auditability. */
  rawColorMatchScore?: number;
  /** Transparent breakdown explaining how `matchScore` was composed from the color base score and adjustments/caps. */
  scoreBreakdown?: CompositeScoreBreakdown;
  headline: string;
  summary: string;
  claimedModelInput: string;
  claimedModelResolved: CandidateMatch | null;
  /** Request model ID ↔ claimed model binding (present when the caller supplied a request model ID). */
  modelBinding?: import("./modelBinding.js").ModelBinding;
  topCandidate: CandidateMatch | null;
  topCandidates: CandidateMatch[];
  /** True when verification halted because too few valid colors or qualified prompt groups were collected. */
  insufficientData?: boolean;
  /** True when the claimed baseline exists in the library but lacks enough repeated overlapping cells to score reliably. */
  insufficientReference?: boolean;
  /** True when a single-round Stealth match was capped at tentative (`suspicious`) because the implicit reference is too sparse (refMedianN <= 2). */
  tentativeMatch?: boolean;
  /** True when the closest confirmed substitute belongs to the same model family (direction-neutral). */
  sameFamilySubstitution?: boolean;
  /** @deprecated Legacy alias of `sameFamilySubstitution` (does not imply tier direction). */
  sameFamilyDowngrade: boolean;
  sameModelVariant?: boolean;
  recommendStage2: boolean;
  /** Exact next-stage verification plan derived from the current run's probe geometry (when `recommendStage2` is true). */
  recommendedStage2?: Stage2Recommendation;
  /** Whether a Stage-2 run scored an independent fresh confirmation batch or appended onto Stage 1. */
  stage2Mode?: "independent" | "append";
  attributionMetric?: "energy_hybrid";
  attributionConfirmed?: boolean;
  attributionGate?: AttributionGateResult;
  /** Baseline profile selected for this verification based on observed query CoT rate. */
  reasoningProfileUsed?: "standard" | "cot_low";
  /** Fraction (0-1) of valid query samples exhibiting reasoning traces or reasoning/thinking tokens. */
  observedCotRate?: number;
  stageUsed: "stage1" | "stage2" | "custom";
  thresholdUsed: {
    protocol: string;
    metric: "u_reg_clipped" | "energy_reg";
    tauMid: number;
    tauU0?: number;
  };
  permutationPValue: number | null;
  queryStats: {
    /** Total planned probe calls (including failed HTTP/network requests). */
    plannedCalls?: number;
    /** Number of failed HTTP/network calls that returned no usable response. */
    failedCalls?: number;
    /** Number of completed responses received (valid + invalid/unparseable). */
    completedResponses?: number;
    totalResponses: number;
    validResponses: number;
    validityRate: number;
    activeCells: number;
    /** Number of prompt groups meeting the minimum repetition depth for scoring. */
    qualifiedCells?: number;
    requiredMinCells?: number;
    requiredMinValidResponses?: number;
    medianHexEntropyBits: number | null;
    medianVoxelEntropyBits: number | null;
    medianLatencyMs: number | null;
    signatureSwatches: string[];
    reportedModels: string[];
  };
  anomalies: AnomalyItem[];
  /** Display-only corroborating evidence when overall distribution aligns and query hits high-frequency rare colors of that model. Zero impact on verdict or score. */
  rareColorEvidence?: RareColorEvidence;
  /** Neutral advisory when the Top-1 nearest neighbor is a subagent-enrolled wrapper cluster. */
  nearestAgentBaselineNotice?: NearestAgentBaselineNotice;
}

export interface CompareSamplingStats {
  plannedCallsA: number;
  completedResponsesA: number;
  validResponsesA: number;
  failedCallsA: number;
  plannedCallsB: number;
  completedResponsesB: number;
  validResponsesB: number;
  failedCallsB: number;
  sharedCells: number;
  qualifiedSharedCells: number;
}

export interface CompareReport {
  locale: Locale;
  compareMode?: CompareMode;
  verdict: CompareVerdictLevel;
  /** Cross-provider screening outside the bilingual S2 20×6 reference design. */
  lowBudgetScreening?: boolean;
  similarityScore: number; // 0-100
  /** Legacy pure single-metric similarity score (distanceToMatchScore, tau -> 68) preserved for auditability. */
  rawSimilarityScore?: number;
  headline: string;
  summary: string;
  sharedCells: number;
  metrics: CellDistanceMetrics;
  permutationPValue: number | null;
  thresholdTauMid: number;
  thresholdDriftMax?: number;
  thresholdMetric?: "u_reg_clipped" | "energy_reg" | "hybrid";
  samplingStats?: CompareSamplingStats;
  anomalies: AnomalyItem[];
}
