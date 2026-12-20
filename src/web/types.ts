import type {
  AgentEnrollmentMeta,
  ApiProtocol,
  CompareReport,
  Locale,
  NormalizedProtocol,
  ProbePreset,
  ProbeSample,
  ReferenceModel,
  VerificationReport,
} from "../core/types.js";

export type UiMode = "easy" | "expert";
export type AppTab = "check" | "library";
export type DetectMode = "single" | "compare";
export type ThemePreference = "system" | "light" | "dark";
export type LabelsPreference = "hover" | "always";
export type DensityPreference = "comfy" | "compact";
export type ColorbarPreference = "on" | "off";

export interface LibraryModelSummary {
  id: string;
  displayName: string;
  displayNameZh?: string;
  aliases: string[];
  vendor: string;
  family: string;
  sublineage: string;
  isSingleton: boolean;
  sources: string[];
  sourceLabel?: Partial<Record<Locale, string>>;
  description?: Partial<Record<Locale, string>>;
  signatureSwatches: string[];
  /** Canonical full-spectrum hex sequence (favorite -> random -> warm -> calm -> ocean/night -> nature) for silky ribbon rendering. */
  spectrumRibbon?: string[];
  cellCount: number;
  hasImplicitCanary?: boolean;
  implicitCellCount?: number;
  hasCotProfile?: boolean;
  cotCellCount?: number;
  totalPoints?: number;
  agentEnrollment?: AgentEnrollmentMeta;
  releasedAt?: string;
  isCustom?: boolean;
}

export interface DemoScenarioSummary {
  id: string;
  kind: "match" | "swap" | "downgrade" | "drift";
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  claimedModel: string;
  actualModel: string;
  sourceCohort: string;
  expectedVerdict: string;
  expectedTop1: string;
}

export interface UsageSummary {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export type PointCloudMap = Record<string, [number, number, number][]>;

/** Counts client requests including retries. Token estimates only cover returned samples. */
export interface AuditRoundUsage extends UsageSummary {
  phase: "stage1" | "stage2" | "confirmation";
  planned: number;
  requests: number;
  responses: number;
  valid: number;
  cancelled: boolean;
}

export interface AuditResultPayload {
  rounds?: AuditRoundUsage[];
  report: VerificationReport;
  samples: ProbeSample[];
  /** Preserved Stage-1 samples when Stage 2 ran as an independent confirmation batch. */
  stage1Samples?: ProbeSample[];
  referencePointsByCell: PointCloudMap;
  queryPointsByCell: PointCloudMap;
  cellDistancesByCell?: Record<string, number>;
  topCandidatePointsByCell?: PointCloudMap;
  topCandidateCellDistancesByCell?: Record<string, number>;
  targetModelId?: string | null;
  usageSummary?: UsageSummary;
  protocolUsed?: NormalizedProtocol;
}

export interface CompareResultPayload {
  report: CompareReport;
  samplesA: ProbeSample[];
  samplesB: ProbeSample[];
  pointsAByCell: PointCloudMap;
  pointsBByCell: PointCloudMap;
  cellDistancesByCell?: Record<string, number>;
  usageA?: UsageSummary;
  usageB?: UsageSummary;
  protocolUsedA?: NormalizedProtocol;
  protocolUsedB?: NormalizedProtocol;
}

export interface EnrollResultPayload {
  savedModel: ReferenceModel;
  samples?: ProbeSample[];
  usageSummary?: UsageSummary;
}

export interface StreamStartEvent {
  total?: number;
  totalSamples?: number;
  totalPerSide?: number;
  protocol?: string;
  scenarioId?: string;
  claimedModel?: string;
  stage?: number;
}

export interface StreamProgressSnapshot {
  completed?: number;
  total?: number;
  valid?: number;
  invalid?: number;
  failed?: number;
  elapsedMs?: number;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
}

export interface StreamSampleEvent {
  sample: ProbeSample;
  completed?: number;
  total?: number;
  valid?: number;
  invalid?: number;
  failed?: number;
  elapsedMs?: number;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
  progress?: StreamProgressSnapshot;
  side?: "A" | "B";
}

export interface EndpointDraft {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol: ApiProtocol;
  accountId: string;
  preset: ProbePreset;
  refModelId: string;
}
