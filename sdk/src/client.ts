import {
  collectProbes,
  isClaudeFamilyModel,
  verifyEndpointThinkingSignature,
} from "./core/collector.js";
import {
  collectBlindConfirmationProbes,
  evaluateConfirmationBimodality,
  selectConfirmationCells,
  shouldAutoTriggerConfirmation,
  type ConfirmationReport,
} from "./core/confirmation.js";
import { PUBLIC_FALLBACK_CONFIRMATION_PACK, type ConfirmationPack } from "./core/confirmationPack.js";
import {
  mergeCustomBaselines,
  mergeGptTiers,
  resolveReferenceModel,
} from "./core/library.js";
import { resolveModelBinding, type ModelBinding } from "./core/modelBinding.js";
import { parseColorResponse } from "./core/parser.js";
import { buildProbeJobs, type ProbeJob } from "./core/prompts.js";
import {
  applySignatureCheckToReport,
  compareEndpoints,
  DEFAULT_STANDARD_SCORE_POLICY,
  verifyEndpoint,
  type StandardScorePolicy,
} from "./core/verdict.js";
import type {
  ApiProtocol,
  CamouflageMode,
  CollectorProgress,
  CollectorTarget,
  CompareMode,
  CompareReport,
  Locale,
  NormalizedProtocol,
  ProbeFormat,
  ProbeLang,
  ProbePreset,
  ProbeSample,
  PromptsBatteryData,
  ReasoningMode,
  ReferenceLibraryData,
  ReferenceModel,
  SampleUsage,
  ScoringMode,
  ThinkingSignatureCheckResult,
  ThresholdsData,
  VerificationReport,
} from "./core/types.js";
import {
  DEFAULT_REMOTE_LIBRARY_URL,
  fetchReferenceLibrary,
  loadEmbeddedLibrary,
  loadEmbeddedPrompts,
  loadEmbeddedThresholds,
  type FetchReferenceLibraryOptions,
} from "./embeddedData.js";

export const SDK_VERSION = "2.0.0";

export interface ModelPrismConfig {
  /** Default report locale (`"en-US"` or `"zh-CN"`). Defaults to `"en-US"`. */
  locale?: Locale;
  /** Optional pre-loaded reference library overriding the embedded v2.0.0 library. */
  library?: ReferenceLibraryData;
  /** Optional custom baselines merged on top of the active library. */
  customBaselines?: readonly ReferenceModel[];
  /** Optional custom thresholds overriding the embedded thresholds. */
  thresholds?: ThresholdsData;
  /** Optional custom prompt battery overriding the embedded prompts. */
  prompts?: PromptsBatteryData;
  /** Default request concurrency (defaults to `6`). */
  concurrency?: number;
  /** Default per-request timeout in ms (defaults to `45000`). */
  timeoutMs?: number;
  /** Default retries per probe (defaults to `3`). */
  maxRetries?: number;
  /** Optional custom `fetch` implementation for all live calls. */
  customFetch?: typeof fetch;
}

export interface ModelSummary {
  id: string;
  displayName: string;
  displayNameZh?: string;
  vendor: string;
  family: string;
  sublineage: string;
  cellCount: number;
  hasImplicitCanary: boolean;
  hasCotProfile: boolean;
  isAgentEnrolled: boolean;
  isCustom: boolean;
  aliases: string[];
}

export interface AuditEndpointOptions {
  /** Base URL of the API endpoint (e.g. `https://api.openai.com/v1` or `https://api.anthropic.com`). */
  baseUrl: string;
  /** API key (optional for local Ollama/vLLM servers). */
  apiKey?: string;
  /** Request model ID sent to the endpoint (e.g. `gpt-6.3-astra`, `claude-opus-5-5`). */
  model: string;
  /** API protocol. Defaults to `"auto"` (Anthropic-first for Claude with OpenAI Chat fallback). */
  protocol?: ApiProtocol;
  /** Optional Cloudflare Workers AI account ID. */
  accountId?: string;
  /** Reasoning effort mode (`"disabled"` default, or `"auto" | "low" | "medium" | "high" | "xhigh" | "max"`). */
  reasoningMode?: ReasoningMode;
  /** Optional explicit max_tokens override. */
  maxTokens?: number;
  /** Optional extra HTTP headers sent with every probe. */
  extraHeaders?: Record<string, string>;
  /** Optional extra JSON body keys merged into every request payload. */
  extraBody?: Record<string, unknown>;
  /** Fold system prompt into user message for gateways that disallow system roles. */
  foldSystemIntoUser?: boolean;
  /** Explicit reference model ID override (auto-resolved from `model` when omitted). */
  claimedModel?: string;
  /** Probe preset. Defaults to `"standard"` (60 bilingual probes). */
  preset?: ProbePreset;
  /** Prompt camouflage mode (defaults to `"none"`). */
  camouflage?: CamouflageMode;
  /** Request concurrency (defaults to client config or `6`). */
  concurrency?: number;
  /** Per-request timeout ms (defaults to client config or `45000`). */
  timeoutMs?: number;
  /** Max retries per probe (defaults to client config or `3`). */
  maxRetries?: number;
  /** Optional jitter between requests in ms. */
  jitterMs?: number;
  /** Report locale (defaults to client config or `"en-US"`). */
  locale?: Locale;
  /** Stratified energy permutation count (defaults to `999`). */
  permutations?: number;
  /** 60-call scoring policy (defaults to `"standard60-v16"`). */
  standardScorePolicy?: StandardScorePolicy;
  /** Optional deterministic RNG seed for standard60-v16 replay/tests. */
  standardScoreSeed?: number;
  /**
   * Optional Anthropic 1-bit thinking signature check:
   * - `false` (default): skip
   * - `true`: run and apply to report
   * - `"auto"`: run automatically when protocol is `anthropic-messages` and model is Claude-family
   */
  verifySignature?: boolean | "auto";
  /**
   * Optional 15-call blind confirmation after Stage 1:
   * - `false` (default): skip
   * - `true`: always run when claimed model is resolved
   * - `"auto"`: run when `shouldAutoTriggerConfirmation(report)` returns true
   */
  confirm?: boolean | "auto";
  /** Confirmation prompt pack used when `confirm` is enabled (defaults to public fallback pack). */
  confirmPack?: ConfirmationPack;
  /** Optional custom `fetch` override for this run. */
  customFetch?: typeof fetch;
  /** Optional abort signal. */
  signal?: AbortSignal;
  /** Streaming progress callback fired after each completed probe. */
  onSample?: (sample: ProbeSample, progress: CollectorProgress) => void;
  /** Non-fatal per-probe error callback. */
  onError?: (error: Error, trialKey: string) => void;
}

export interface AuditEndpointResult {
  report: VerificationReport;
  samples: ProbeSample[];
  totalCalls: number;
  validCount: number;
  invalidCount: number;
  failedCount: number;
  elapsedMs: number;
  protocolUsed: NormalizedProtocol;
  protocolFallbackFrom?: NormalizedProtocol;
  usageSummary: {
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
  signatureCheck?: ThinkingSignatureCheckResult;
  confirmation?: ConfirmationReport;
}

export interface RawColorAnswer {
  taskId: string;
  lang: ProbeLang | string;
  rep?: number;
  rawText: string;
  explicitReasoning?: string;
  format?: ProbeFormat;
  temperature?: number;
  responseId?: string | null;
  reportedModel?: string | null;
  protocol?: string;
  usage?: SampleUsage;
  latencyMs?: number;
  camouflageVariant?: string;
  trialKey?: string;
}

export interface ScoreSamplesOptions {
  /** Claimed model ID or alias (auto-bound against the reference library). */
  claimedModel: string;
  /** Full `ProbeSample[]` or lightweight raw answer records (`RawColorAnswer[]`). */
  samples: readonly (ProbeSample | RawColorAnswer)[];
  /** Optional explicit request model ID if different from `claimedModel`. */
  requestModelId?: string;
  /** Optional pre-computed `ModelBinding`. */
  modelBinding?: ModelBinding;
  /** Total planned calls (defaults to `samples.length + failedCalls`). */
  plannedCalls?: number;
  /** Number of failed HTTP requests that produced no sample. */
  failedCalls?: number;
  /** Report locale (defaults to client config or `"en-US"`). */
  locale?: Locale;
  /** Explicit stage override (`"auto"` default). */
  stage?: "stage1" | "stage2" | "auto";
  /** Stratified energy permutation count (defaults to `999`). */
  permutations?: number;
  /** Top-K nearest models to return (defaults to `10`). */
  topK?: number;
  /** Scoring mode (`"endpoint"` default, or `"subagent_self_audit"`). */
  scoringMode?: ScoringMode;
  /** Optional live Anthropic signature check result. */
  signatureCheck?: ThinkingSignatureCheckResult | null;
  /** 60-call scoring policy (defaults to `"standard60-v16"`). */
  standardScorePolicy?: StandardScorePolicy;
  /** Optional deterministic RNG seed for standard60-v16. */
  standardScoreSeed?: number;
  /** Optional library override for this call only. */
  library?: ReferenceLibraryData;
  /** Optional thresholds override for this call only. */
  thresholds?: ThresholdsData;
}

export interface CompareEndpointSide {
  baseUrl: string;
  apiKey?: string;
  model: string;
  protocol?: ApiProtocol;
  accountId?: string;
  reasoningMode?: ReasoningMode;
  maxTokens?: number;
  extraHeaders?: Record<string, string>;
  extraBody?: Record<string, unknown>;
  foldSystemIntoUser?: boolean;
}

export interface CompareEndpointsOptions {
  endpointA: CompareEndpointSide;
  endpointB: CompareEndpointSide;
  /** `"same_gateway"` (default) or `"cross_provider"`. */
  compareMode?: CompareMode;
  /** Probe preset (defaults to `"standard"`). */
  preset?: ProbePreset;
  /** Request concurrency per side (defaults to client config or `6`). */
  concurrency?: number;
  /** Per-request timeout ms. */
  timeoutMs?: number;
  /** Max retries per probe. */
  maxRetries?: number;
  /** Report locale (defaults to client config or `"en-US"`). */
  locale?: Locale;
  /** Stratified energy permutation count (defaults to `999`). */
  permutations?: number;
  /** Optional custom fetch implementation. */
  customFetch?: typeof fetch;
  /** Optional abort signal. */
  signal?: AbortSignal;
}

export interface CompareEndpointsResult {
  report: CompareReport;
  samplesA: ProbeSample[];
  samplesB: ProbeSample[];
  protocolUsedA: NormalizedProtocol;
  protocolUsedB: NormalizedProtocol;
  usageSummaryA: AuditEndpointResult["usageSummary"];
  usageSummaryB: AuditEndpointResult["usageSummary"];
}

function isProbeSample(item: ProbeSample | RawColorAnswer): item is ProbeSample {
  return (
    typeof (item as ProbeSample).task_id === "string" &&
    typeof (item as ProbeSample).parsed === "object" &&
    (item as ProbeSample).parsed !== null
  );
}

function normalizeSample(
  item: ProbeSample | RawColorAnswer,
  idx: number,
  claimedModel: string
): ProbeSample {
  if (isProbeSample(item)) return item;
  const format: ProbeFormat =
    item.format ?? (item.taskId.startsWith("rgb_") ? "rgb_triplet" : "hex");
  const temperature = item.temperature ?? 1.0;
  const rep = item.rep ?? idx + 1;
  const parsed = parseColorResponse(item.rawText ?? "", format, item.explicitReasoning ?? "");
  return {
    trial_key:
      item.trialKey ??
      `sdk:${claimedModel}|${item.taskId}|${item.lang}|T${temperature.toFixed(1)}|r${rep}`,
    task_id: item.taskId,
    format,
    lang: item.lang,
    temperature,
    rep,
    claimed_model: claimedModel,
    reported_model: item.reportedModel ?? null,
    protocol: item.protocol,
    response_id: item.responseId ?? null,
    latency_ms: item.latencyMs,
    usage: item.usage,
    raw_text: item.rawText ?? "",
    explicit_reasoning: item.explicitReasoning,
    ...(item.camouflageVariant ? { camouflage_variant: item.camouflageVariant } : {}),
    parsed,
  };
}

function toCollectorTarget(side: CompareEndpointSide): CollectorTarget {
  return {
    baseUrl: side.baseUrl,
    apiKey: side.apiKey,
    model: side.model,
    protocol: side.protocol ?? "auto",
    accountId: side.accountId,
    reasoningMode: side.reasoningMode,
    maxTokens: side.maxTokens,
    extraHeaders: side.extraHeaders,
    extraBody: side.extraBody,
    foldSystemIntoUser: side.foldSystemIntoUser,
  };
}

/**
 * Reusable ModelPrism SDK client backed by the embedded v2.0.0 reference library,
 * prompt battery, and calibrated thresholds, with optional runtime library overrides.
 */
export class ModelPrismClient {
  private locale: Locale;
  private customLibrary: ReferenceLibraryData | null;
  private customBaselines: ReferenceModel[];
  private mergedLibraryCache: ReferenceLibraryData | null = null;
  private thresholds: ThresholdsData;
  private prompts: PromptsBatteryData;
  private concurrency: number;
  private timeoutMs: number;
  private maxRetries: number;
  private customFetch?: typeof fetch;

  constructor(config: ModelPrismConfig = {}) {
    this.locale = config.locale ?? "en-US";
    this.customLibrary = config.library ? mergeGptTiers(config.library) : null;
    this.customBaselines = config.customBaselines ? [...config.customBaselines] : [];
    this.thresholds = config.thresholds ?? loadEmbeddedThresholds();
    this.prompts = config.prompts ?? loadEmbeddedPrompts();
    this.concurrency = config.concurrency ?? 6;
    this.timeoutMs = config.timeoutMs ?? 45000;
    this.maxRetries = config.maxRetries ?? 3;
    this.customFetch = config.customFetch;
  }

  /** Returns the active reference library (embedded v2.0.0 by default), merged with GPT tiers & custom baselines. */
  async getLibrary(): Promise<ReferenceLibraryData> {
    if (this.mergedLibraryCache) return this.mergedLibraryCache;
    const base = this.customLibrary ?? mergeGptTiers(await loadEmbeddedLibrary());
    this.mergedLibraryCache =
      this.customBaselines.length > 0
        ? mergeCustomBaselines(base, this.customBaselines)
        : base;
    return this.mergedLibraryCache;
  }

  /** Replace the active reference library in memory (e.g. from local JSON or remote sync). */
  setLibrary(library: ReferenceLibraryData): void {
    this.customLibrary = mergeGptTiers(library);
    this.mergedLibraryCache = null;
  }

  /** Fetch and activate an updated `reference-library.json` (or `.json.gz`) from a remote URL. */
  async updateLibraryFromUrl(
    url = DEFAULT_REMOTE_LIBRARY_URL,
    options: FetchReferenceLibraryOptions = {}
  ): Promise<ReferenceLibraryData> {
    const fetched = await fetchReferenceLibrary(url, {
      ...options,
      fetch: options.fetch ?? this.customFetch,
    });
    this.setLibrary(fetched);
    return this.getLibrary();
  }

  /** Merge additional custom baselines into this client instance. */
  async addCustomBaselines(models: readonly ReferenceModel[]): Promise<ReferenceLibraryData> {
    this.customBaselines = [...this.customBaselines, ...models];
    this.mergedLibraryCache = null;
    return this.getLibrary();
  }

  getPrompts(): PromptsBatteryData {
    return this.prompts;
  }

  getThresholds(): ThresholdsData {
    return this.thresholds;
  }

  /** List metadata summaries of all models in the active reference library. */
  async listModels(): Promise<ModelSummary[]> {
    const lib = await this.getLibrary();
    return lib.models.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      ...(m.displayNameZh ? { displayNameZh: m.displayNameZh } : {}),
      vendor: m.vendor,
      family: m.family,
      sublineage: m.sublineage,
      cellCount: m.cellCount,
      hasImplicitCanary: Boolean(m.implicitCells && Object.keys(m.implicitCells).length > 0),
      hasCotProfile: Boolean(m.cotCells && Object.keys(m.cotCells).length > 0),
      isAgentEnrolled: Boolean(m.agentEnrollment),
      isCustom: Boolean(m.isCustom),
      aliases: [...(m.aliases ?? [])],
    }));
  }

  /** Resolve a canonical model ID or alias against the active library. */
  async resolveModel(query: string): Promise<ReferenceModel | null> {
    const lib = await this.getLibrary();
    return resolveReferenceModel(lib, query);
  }

  /** Generate probe jobs using the embedded prompt battery (defaults to `preset: "standard"`, 60 bilingual calls). */
  buildJobs(
    options: {
      preset?: ProbePreset;
      tasks?: string[];
      languages?: ProbeLang[];
      repsT1?: number;
      repsT0?: number;
      repStart?: number;
      seed?: number;
      targetId?: string;
      camouflage?: CamouflageMode;
    } = {}
  ): ProbeJob[] {
    return buildProbeJobs(this.prompts, {
      preset: "standard",
      ...options,
    });
  }

  /**
   * Score already-collected samples offline against the embedded (or overridden) reference library.
   * Accepts full `ProbeSample[]` or lightweight `RawColorAnswer[]`.
   */
  async verify(options: ScoreSamplesOptions): Promise<VerificationReport> {
    const library = options.library ? mergeGptTiers(options.library) : await this.getLibrary();
    const thresholds = options.thresholds ?? this.thresholds;
    const normalizedSamples = options.samples.map((s, idx) =>
      normalizeSample(s, idx, options.claimedModel)
    );
    const binding =
      options.modelBinding ??
      resolveModelBinding({
        models: library.models,
        requestModelId: options.requestModelId ?? options.claimedModel,
        claimedOverride: options.requestModelId ? options.claimedModel : undefined,
      });
    const effectiveClaimed = binding.claimedModelId ?? options.claimedModel;

    return verifyEndpoint({
      claimedModel: effectiveClaimed,
      modelBinding: binding,
      samples: normalizedSamples,
      plannedCalls: options.plannedCalls ?? normalizedSamples.length + (options.failedCalls ?? 0),
      failedCalls: options.failedCalls ?? 0,
      locale: options.locale ?? this.locale,
      library,
      thresholds,
      stage: options.stage ?? "auto",
      permutations: options.permutations ?? 999,
      topK: options.topK ?? 10,
      scoringMode: options.scoringMode ?? "endpoint",
      signatureCheck: options.signatureCheck ?? null,
      standardScorePolicy: options.standardScorePolicy ?? DEFAULT_STANDARD_SCORE_POLICY,
      ...(options.standardScoreSeed !== undefined
        ? { standardScoreSeed: options.standardScoreSeed }
        : {}),
    });
  }

  /**
   * Run a complete live endpoint audit: probe collection (`standard` 60 bilingual calls by default),
   * `standard60-v16` verification, and optional 1-bit Anthropic signature check / 15-call blind confirmation.
   */
  async audit(options: AuditEndpointOptions): Promise<AuditEndpointResult> {
    const preset: ProbePreset = options.preset ?? "standard";
    const locale: Locale = options.locale ?? this.locale;
    const fetchImpl = options.customFetch ?? this.customFetch;
    const target = toCollectorTarget(options);

    const [library, collectRes] = await Promise.all([
      this.getLibrary(),
      collectProbes({
        target,
        preset,
        camouflage: options.camouflage,
        promptsBattery: this.prompts,
        concurrency: options.concurrency ?? this.concurrency,
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        maxRetries: options.maxRetries ?? this.maxRetries,
        jitterMs: options.jitterMs,
        transport: "direct",
        customFetch: fetchImpl,
        signal: options.signal,
        onSample: options.onSample,
        onError: options.onError,
      }),
    ]);

    const binding = resolveModelBinding({
      models: library.models,
      requestModelId: options.model,
      claimedOverride: options.claimedModel,
    });
    const effectiveClaimed = binding.claimedModelId ?? options.claimedModel ?? options.model;

    let report = await verifyEndpoint({
      claimedModel: effectiveClaimed,
      modelBinding: binding,
      samples: collectRes.samples,
      plannedCalls: collectRes.totalCalls,
      failedCalls: collectRes.failedCount,
      locale,
      library,
      thresholds: this.thresholds,
      stage: "auto",
      permutations: options.permutations ?? 999,
      scoringMode: "endpoint",
      standardScorePolicy: options.standardScorePolicy ?? DEFAULT_STANDARD_SCORE_POLICY,
      ...(options.standardScoreSeed !== undefined
        ? { standardScoreSeed: options.standardScoreSeed }
        : {}),
    });

    let signatureCheck: ThinkingSignatureCheckResult | undefined;
    const shouldVerifySig =
      options.verifySignature === true ||
      (options.verifySignature === "auto" &&
        collectRes.protocolUsed === "anthropic-messages" &&
        isClaudeFamilyModel(options.model));
    if (shouldVerifySig) {
      signatureCheck = await verifyEndpointThinkingSignature(target, {
        transport: "direct",
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        customFetch: fetchImpl,
        signal: options.signal,
      });
      report = applySignatureCheckToReport(report, signatureCheck);
    }

    let confirmation: ConfirmationReport | undefined;
    const shouldConfirm =
      report.claimedModelResolved != null &&
      (options.confirm === true ||
        (options.confirm === "auto" && shouldAutoTriggerConfirmation(report)));
    if (shouldConfirm && report.claimedModelResolved) {
      let plan = selectConfirmationCells(report.claimedModelResolved.modelId, library, {
        suite: "implicit_css",
        cellCount: 5,
        repsPerCell: 3,
        languages: ["en", "zh"],
        preferCot: report.reasoningProfileUsed === "cot_low",
      });
      if (plan.length === 0) {
        plan = selectConfirmationCells(report.claimedModelResolved.modelId, library, {
          suite: "standard",
          cellCount: 5,
          repsPerCell: 3,
          languages: ["en", "zh"],
          preferCot: report.reasoningProfileUsed === "cot_low",
        });
      }
      if (plan.length > 0) {
        const confirmRes = await collectBlindConfirmationProbes({
          target,
          plan,
          localPack: options.confirmPack ?? PUBLIC_FALLBACK_CONFIRMATION_PACK,
          protocolOverride: collectRes.protocolUsed,
          concurrency: Math.min(options.concurrency ?? this.concurrency, 4),
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          customFetch: fetchImpl,
          signal: options.signal,
        });
        confirmation = evaluateConfirmationBimodality({
          mainSamples: collectRes.samples,
          confirmSamples: confirmRes.samples,
          claimedModel: report.claimedModelResolved.modelId,
          library,
          thresholds: this.thresholds,
          selectedPlan: plan,
          preferCot: report.reasoningProfileUsed === "cot_low",
        });
      }
    }

    return {
      report,
      samples: collectRes.samples,
      totalCalls: collectRes.totalCalls,
      validCount: collectRes.validCount,
      invalidCount: collectRes.invalidCount,
      failedCount: collectRes.failedCount,
      elapsedMs: collectRes.elapsedMs,
      protocolUsed: collectRes.protocolUsed,
      ...(collectRes.protocolFallbackFrom
        ? { protocolFallbackFrom: collectRes.protocolFallbackFrom }
        : {}),
      usageSummary: collectRes.usageSummary,
      ...(signatureCheck ? { signatureCheck } : {}),
      ...(confirmation ? { confirmation } : {}),
    };
  }

  /**
   * Run an A/B consistency comparison between two live endpoints (`same_gateway` or `cross_provider`).
   */
  async compare(options: CompareEndpointsOptions): Promise<CompareEndpointsResult> {
    const compareMode: CompareMode = options.compareMode ?? "same_gateway";
    const preset: ProbePreset = options.preset ?? "standard";
    const locale: Locale = options.locale ?? this.locale;
    const fetchImpl = options.customFetch ?? this.customFetch;
    const useCrossDeep20x6 = compareMode === "cross_provider" && preset === "deep";
    const scheduleOverrides = useCrossDeep20x6
      ? { languages: ["en", "zh"] as ProbeLang[], repsT1: 6 }
      : {};

    const [resA, resB] = await Promise.all([
      collectProbes({
        target: toCollectorTarget(options.endpointA),
        preset,
        ...scheduleOverrides,
        promptsBattery: this.prompts,
        concurrency: options.concurrency ?? this.concurrency,
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        maxRetries: options.maxRetries ?? this.maxRetries,
        transport: "direct",
        customFetch: fetchImpl,
        signal: options.signal,
      }),
      collectProbes({
        target: toCollectorTarget(options.endpointB),
        preset,
        ...scheduleOverrides,
        promptsBattery: this.prompts,
        concurrency: options.concurrency ?? this.concurrency,
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        maxRetries: options.maxRetries ?? this.maxRetries,
        transport: "direct",
        customFetch: fetchImpl,
        signal: options.signal,
      }),
    ]);

    const report = await compareEndpoints({
      samplesA: resA.samples,
      samplesB: resB.samples,
      compareMode,
      plannedCallsA: resA.totalCalls,
      failedCallsA: resA.failedCount,
      plannedCallsB: resB.totalCalls,
      failedCallsB: resB.failedCount,
      locale,
      thresholds: this.thresholds,
      permutations: options.permutations ?? 999,
    });

    return {
      report,
      samplesA: resA.samples,
      samplesB: resB.samples,
      protocolUsedA: resA.protocolUsed,
      protocolUsedB: resB.protocolUsed,
      usageSummaryA: resA.usageSummary,
      usageSummaryB: resB.usageSummary,
    };
  }
}

let sharedDefaultClient: ModelPrismClient | null = null;

function getDefaultClient(): ModelPrismClient {
  if (!sharedDefaultClient) {
    sharedDefaultClient = new ModelPrismClient();
  }
  return sharedDefaultClient;
}

/** Create a configured reusable `ModelPrismClient` instance. */
export function createModelPrism(config?: ModelPrismConfig): ModelPrismClient {
  return new ModelPrismClient(config);
}

/** One-liner live endpoint audit using the embedded v2.0.0 library (`preset: "standard"`, `standard60-v16`). */
export async function auditEndpoint(options: AuditEndpointOptions): Promise<AuditEndpointResult> {
  return getDefaultClient().audit(options);
}

/** One-liner A/B comparison between two live endpoints. */
export async function compareTwoEndpoints(
  options: CompareEndpointsOptions
): Promise<CompareEndpointsResult> {
  return getDefaultClient().compare(options);
}

/** One-liner offline scoring for pre-collected samples against the embedded v2.0.0 library. */
export async function scoreSamples(options: ScoreSamplesOptions): Promise<VerificationReport> {
  return getDefaultClient().verify(options);
}

/** List all models included in the embedded v2.0.0 reference library. */
export async function listLibraryModels(): Promise<ModelSummary[]> {
  return getDefaultClient().listModels();
}
