import type {
  ApiProtocol,
  CompareMode,
  CompositeScoreBreakdown,
  ProbePreset,
  TransportMode,
} from "../../core/types.js";
import type { AuditResultPayload, CompareResultPayload } from "../types.js";

export type EasyScenario = "third_party_relay" | "official_cloud" | "compare_two";

export type EasySingleSuspicion =
  | "cheap_swap"
  | "mixed_routing"
  | "prompt_injection"
  | "cache_replay"
  | "billing_overhead"
  | "unsure";

export type EasyCompareSuspicion =
  | "different_weights"
  | "silent_drift"
  | "stealth_evasion";

export type DiscoveredModelTier = "library_stealth" | "library_standard" | "blind";

export interface DiscoveredModelEntry {
  id: string;
  tier: DiscoveredModelTier;
  claimedModelId: string | null;
  vendor: string | null;
  displayName: string | null;
  hasImplicitCanary: boolean;
  matchSource: "exact" | "alias" | "normalized" | "manual" | "blind";
}

export interface EasyModelPlan {
  requestModelId: string;
  claimedModelId: string | null;
  blindOnly: boolean;
  hasImplicitCanary: boolean;
  primaryPreset: ProbePreset;
  includeStealth: boolean;
  autoStage2: boolean;
  stealthSkippedReason?: "missing_baseline" | "unlisted_model";
  estimatedCalls: number;
}

export interface EasyAuditPlan {
  models: EasyModelPlan[];
  totalEstimatedCalls: number;
  anyStealthSkipped: boolean;
}

export interface EasyComparePlan {
  rounds: ProbePreset[];
  callsPerSide: number;
  totalEstimatedCalls: number;
}

export type EasyModelStatus =
  | "verified_match"
  | "base_match_with_prompt_offset"
  | "suspected_anti_probe"
  | "mismatch_confirmed"
  | "mismatch_unattributed"
  | "blind_completed"
  | "insufficient_data"
  | "failed";

export interface EasyModelOutcome {
  requestModelId: string;
  plan: EasyModelPlan;
  status: EasyModelStatus;
  /** Synthesized composite match score (0-100) across Standard + Stealth tracks. */
  compositeScore?: number;
  /** Transparent breakdown explaining how `compositeScore` was derived. */
  scoreBreakdown?: CompositeScoreBreakdown;
  headline: string;
  explanation: string;
  standardResult?: AuditResultPayload;
  stealthResult?: AuditResultPayload;
  jointResult?: AuditResultPayload;
  error?: string;
}

export interface EasyCompareOutcome {
  plan: EasyComparePlan;
  compareMode?: CompareMode;
  standardResult?: CompareResultPayload;
  stealthResult?: CompareResultPayload;
  error?: string;
}

export type SuspicionCheckStatus = "clear" | "signal" | "confirmed" | "note" | "inconclusive";

export interface SuspicionCheckItem {
  id: EasySingleSuspicion | EasyCompareSuspicion;
  title: string;
  status: SuspicionCheckStatus;
  summary: string;
  note?: string;
  affectedModels: string[];
}

export interface NeutralAccessNote {
  code:
    | "injected_system_prompt"
    | "input_token_variance"
    | "reported_model_mismatch"
    | "awq_deployment_label"
    | "cross_gateway_surface_drift"
    | "probe_interception_pong"
    | "non_canonical_anthropic_id"
    | "forged_thinking_signature"
    | "thinking_signature_size_anomaly"
    | "leaked_control_tag"
    | "impossible_token_arithmetic"
    | "constant_pegged_output_tokens"
    | "anthropic_signature_f_values";
  title: string;
  detail: string;
  affectedModels: string[];
}

export interface SuspicionEvaluation {
  checklist: SuspicionCheckItem[];
  accessNotes: NeutralAccessNote[];
}

export interface EasyCompareEndpointInput {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol: ApiProtocol;
  accountId?: string;
  extraHeaders?: Record<string, string>;
}

export interface EasyInjectedAudit {
  token: number;
  payload: AuditResultPayload;
  endpointContext: {
    baseUrl: string;
    apiKey: string;
    requestModelId: string;
    claimedModelId: string;
    protocol: ApiProtocol;
    preset: ProbePreset;
    transport: TransportMode;
    extraHeaders?: Record<string, string>;
    /** Preserved offline demo scenario ID when promoting a zero-key demo replay to Expert Mode. */
    demoId?: string;
  };
}

export interface EasyInjectedCompare {
  token: number;
  payload: CompareResultPayload;
  endpointA: EasyCompareEndpointInput;
  endpointB: EasyCompareEndpointInput;
  preset: ProbePreset;
  compareMode?: CompareMode;
  transport: TransportMode;
}
