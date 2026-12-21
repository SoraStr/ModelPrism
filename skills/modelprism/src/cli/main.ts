import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  applySignatureCheckToReport,
  autoBindClaimedModel,
  buildAgentBaselineId,
  buildProbeJobs,
  collectProbes,
  compareEndpoints,
  computeAggregateDistance,
  crossVerifyThinkingSignature,
  distanceToCompositeColorScore,
  groupSamplesByCell,
  isAgentEnrolledModel,
  isClaudeFamilyModel,
  isValidProbePreset,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  resolveReferenceModel,
  resolveStage2Preset,
  samplesToReferenceModel,
  setDataDirOverride,
  shannonEntropyBits,
  summarizeReferenceCell,
  VALID_PROBE_PRESETS,
  validateAgentEnrollmentMeta,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
  type ApiProtocol,
  type CellSummary,
  type CollectorTarget,
  type CompareMode,
  type CrossSignatureCheckResult,
  type Locale,
  type NormalizedProtocol,
  type ProbeLang,
  type ProbePreset,
  type ProbeSample,
  type ReferenceCell,
  type ThinkingSignatureCheckResult,
  type VerificationReport,
} from "../core/index.js";
import {
  deleteCustomBaseline,
  loadCustomBaselines,
  loadMergedReferenceLibrary,
  mergeBaselinesIntoOfficialLibrary,
  saveCustomBaseline,
} from "../baseline/store.js";
import {
  discoverEndpointModels,
  pickRecommendedModels,
} from "../discovery/modelDiscovery.js";
import {
  analyzeAuditForensics,
  detectLegacySummaryOnlyExport,
  extractArchivedSigChecks,
  extractEndpointSampleSets,
  type EndpointSampleSet,
} from "../forensics/index.js";
import {
  renderCompareMarkdownReport,
  renderForensicsMarkdownReport,
} from "../report/markdownReport.js";
import {
  explainComparePlain,
  explainProtocolFallbackPlain,
  explainScoreBreakdownPlain,
  explainSigCheckPlain,
  explainVerdictPlain,
} from "../report/plainLanguage.js";
import {
  generateSubagentAuditPlan,
  generateSubagentEnrollmentPlan,
  type SubagentEnrollmentPlan,
  type SubagentEnrollmentSuite,
  type SubagentSelfAuditPlan,
} from "../selfaudit/planGenerator.js";
import {
  ingestSubagentResponses,
  type ScoreSourceMode,
} from "../selfaudit/responseIngestor.js";
import {
  getBoolFlag,
  getNumberFlag,
  getStringFlag,
  parseCliArgs,
  type ParsedCliArgs,
} from "./args.js";
import {
  collectCliSecrets,
  parseHeaderFlags,
  resolveApiKey,
  safeRedactText,
  safeRedactUrl,
} from "./secrets.js";

const CLI_VERSION = "1.0.0";

const HELP_TEXT = `ModelPrism Skill CLI v${CLI_VERSION} — Standalone HuePrint LLM Identity & Forensics Engine

USAGE:
  node scripts/modelprism.mjs <command> [options]

COMMANDS:
  discover        Discover /models on an endpoint and rank library-bound targets
  check           Verify a single endpoint (quick/standard/deep/stealth + independent Stage-2)
  audit           Batch-audit multiple models on one relay (auto pairwise duplicate check + forensics)
  compare         Compare two endpoints A vs B (same_gateway or S2 cross_provider)
  sig-check       Run Claude 1-bit thinking signature self-check or cross-endpoint verification
  forensics       Run offline deep forensics on check/audit/WebUI-exported JSON files
  plan            Generate blind 1:1 subagent probe plan for zero-key self-audit
  score           Score & analyze responses collected by isolated subagents (offline)
  score-compare   Compare two subagent response sets from the same host harness (offline)
  library         Query built-in + custom reference library (library list | library show)
  baseline        Manage custom & subagent baselines (enroll | subagent-plan | subagent-enroll | merge-library | list | delete)

COMMON OPTIONS:
  --api-key-env <VAR>       Preferred: read API key from env var (default: MODELPRISM_API_KEY)
  --api-key-file <PATH>     Read API key from local file
  --header "Key: Value"     Custom HTTP header (repeatable)
  --protocol <PROTO>        auto (default: Claude tries Anthropic Messages first -> Chat fallback)
  --locale zh-CN|en-US      Report language (default: zh-CN)
  --out <FILE.json>         Save full archival JSON (including raw samples)
  --report-md <FILE.md>     Generate plain-language Markdown forensic report
  --include-samples         Include raw samples[] directly in stdout JSON
  --fail-on-mismatch        Exit with code 2 on mismatch/different_model/forged signature
  --baselines-file <PATH>   Override local custom baselines JSON path
  --data-dir <DIR>          Override offline data/ directory
  --quiet                   Suppress stderr progress output
`;

function logProgress(quiet: boolean, msg: string): void {
  if (!quiet) {
    process.stderr.write(`[modelprism] ${msg}\n`);
  }
}

function writeTextFile(filePath: string, content: string): string {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

function writeJsonOutput(
  payload: unknown,
  secrets: readonly string[],
  outPath?: string,
  fullArchivePayload?: unknown
): { outAbs?: string } {
  let outAbs: string | undefined;
  if (outPath) {
    const rawArchive = JSON.stringify(fullArchivePayload ?? payload, null, 2);
    outAbs = writeTextFile(outPath, safeRedactText(rawArchive, secrets));
  }
  const stdoutText = JSON.stringify(
    outAbs && payload && typeof payload === "object"
      ? { ...(payload as Record<string, unknown>), outPath: outAbs }
      : payload,
    null,
    2
  );
  process.stdout.write(safeRedactText(stdoutText, secrets) + "\n");
  return { outAbs };
}

function parseLocale(args: ParsedCliArgs): Locale {
  const raw = getStringFlag(args, "locale") ?? "zh-CN";
  return raw.toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
}

function parsePreset(raw: string | undefined, fallback: ProbePreset): ProbePreset {
  const clean = (raw ?? fallback).trim();
  if (!isValidProbePreset(clean)) {
    throw new Error(
      `Invalid --preset "${clean}". Valid presets: ${VALID_PROBE_PRESETS.join(", ")}.`
    );
  }
  return clean;
}

function mergeSampleLists(prev: ProbeSample[], next: ProbeSample[]): ProbeSample[] {
  const seen = new Set(prev.map((s) => s.trial_key));
  return [...prev, ...next.filter((s) => !seen.has(s.trial_key))];
}

function isValidLockedProtocol(p: string | undefined): p is NormalizedProtocol {
  return (
    p === "openai-chat" ||
    p === "openai-responses" ||
    p === "anthropic-messages" ||
    p === "cloudflare" ||
    p === "cloudflare-gateway"
  );
}

async function executeCheckCore(options: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  protocol: ApiProtocol;
  preset: ProbePreset;
  claimedModel?: string;
  autoStage2: boolean;
  stage2Mode: "independent" | "append";
  concurrency: number;
  timeoutMs: number;
  locale: Locale;
  extraHeaders?: Record<string, string>;
  foldSystem?: boolean;
  previousSamples?: ProbeSample[];
  previousPlannedCalls?: number;
  previousFailedCalls?: number;
  baselinesFile?: string;
  quiet: boolean;
  signal: AbortSignal;
}) {
  const [promptsBattery, libRes, thresholds] = await Promise.all([
    loadPrompts(),
    loadMergedReferenceLibrary(options.baselinesFile),
    loadThresholds(),
  ]);

  const previousSamples = options.previousSamples ?? [];
  const prevProto = previousSamples[0]?.protocol;
  const effectiveProto: ApiProtocol =
    options.protocol === "auto" &&
    previousSamples.length > 0 &&
    previousSamples[0]?.claimed_model === options.model &&
    isValidLockedProtocol(prevProto)
      ? prevProto
      : options.protocol;

  const target: CollectorTarget = {
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    model: options.model,
    protocol: effectiveProto,
    ...(options.extraHeaders ? { extraHeaders: options.extraHeaders } : {}),
    ...(options.foldSystem ? { foldSystemIntoUser: true } : {}),
  };

  const binding = options.claimedModel
    ? {
        requestModelId: options.model,
        claimedModelId:
          resolveReferenceModel(libRes.library, options.claimedModel)?.id ?? options.claimedModel,
        source: "manual" as const,
        confidence: "high" as const,
        reason: "Explicit --claimed argument",
      }
    : autoBindClaimedModel(libRes.library.models, options.model);

  const effectiveClaimed = binding.claimedModelId ?? options.model;
  const plannedCount = buildProbeJobs(promptsBattery, { preset: options.preset }).length;
  logProgress(
    options.quiet,
    `Starting check on ${options.model} (${options.preset}, ${plannedCount} probes, protocol=${effectiveProto})...`
  );

  let firstError: Error | null = null;
  const collectRes = await collectProbes({
    target,
    preset: options.preset,
    concurrency: options.concurrency,
    timeoutMs: options.timeoutMs,
    promptsBattery,
    transport: "direct",
    signal: options.signal,
    onSample: (_sample, prog) => {
      if (prog.completed === 1 || prog.completed % 10 === 0 || prog.completed === prog.total) {
        logProgress(
          options.quiet,
          `  ${options.model}: ${prog.completed}/${prog.total} (valid=${prog.valid}, failed=${prog.failed})`
        );
      }
    },
    onError: (err) => {
      if (!firstError) firstError = err;
    },
  });

  if (options.signal.aborted) {
    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  }

  if (collectRes.protocolFallbackFrom) {
    logProgress(
      options.quiet,
      `  ${options.model}: ${explainProtocolFallbackPlain(collectRes.protocolUsed, collectRes.protocolFallbackFrom, options.locale)}`
    );
  }

  const isResumeStage2 = previousSamples.length > 0;
  const isIndependentResume = isResumeStage2 && options.stage2Mode === "independent";
  let activeSamples = isResumeStage2
    ? isIndependentResume
      ? collectRes.samples
      : mergeSampleLists(previousSamples, collectRes.samples)
    : collectRes.samples;
  let plannedCalls = isResumeStage2
    ? isIndependentResume
      ? collectRes.totalCalls
      : (options.previousPlannedCalls ?? previousSamples.length) + collectRes.totalCalls
    : collectRes.totalCalls;
  let failedCalls = isResumeStage2
    ? isIndependentResume
      ? collectRes.failedCount
      : (options.previousFailedCalls ?? 0) + collectRes.failedCount
    : collectRes.failedCount;

  let report: VerificationReport = await verifyEndpoint({
    claimedModel: effectiveClaimed,
    modelBinding: binding,
    samples: activeSamples,
    plannedCalls,
    failedCalls,
    ...(isResumeStage2 ? { stage2Mode: options.stage2Mode } : {}),
    locale: options.locale,
    library: libRes.library,
    thresholds,
    stage: isResumeStage2 ? "stage2" : "auto",
  });

  let stage1Report: VerificationReport | undefined;
  let stage1Samples: ProbeSample[] | undefined;

  if (
    options.autoStage2 &&
    !isResumeStage2 &&
    !report.insufficientData &&
    report.recommendStage2 &&
    collectRes.samples.length > 0
  ) {
    const stage2Preset = resolveStage2Preset(
      options.preset,
      collectRes.samples,
      options.stage2Mode
    );
    const stage2Jobs = buildProbeJobs(promptsBattery, { preset: stage2Preset }).length;
    logProgress(
      options.quiet,
      `  ${options.model}: Stage 1 flagged (${report.verdict}, score=${report.matchScore}) -> launching ${options.stage2Mode} Stage-2 confirmation (${stage2Preset}, ${stage2Jobs} probes, locked protocol=${collectRes.protocolUsed})...`
    );

    stage1Report = report;
    stage1Samples = collectRes.samples;

    const stage2Res = await collectProbes({
      target: { ...target, protocol: collectRes.protocolUsed },
      preset: stage2Preset,
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs,
      promptsBattery,
      transport: "direct",
      signal: options.signal,
      onSample: (_sample, prog) => {
        if (prog.completed === 1 || prog.completed % 15 === 0 || prog.completed === prog.total) {
          logProgress(
            options.quiet,
            `  ${options.model} [Stage 2]: ${prog.completed}/${prog.total} (valid=${prog.valid}, failed=${prog.failed})`
          );
        }
      },
      onError: (err) => {
        if (!firstError) firstError = err;
      },
    });

    if (options.signal.aborted) {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    }

    const isIndep = options.stage2Mode === "independent";
    activeSamples = isIndep
      ? stage2Res.samples
      : mergeSampleLists(collectRes.samples, stage2Res.samples);
    plannedCalls = isIndep ? stage2Res.totalCalls : collectRes.totalCalls + stage2Res.totalCalls;
    failedCalls = isIndep ? stage2Res.failedCount : collectRes.failedCount + stage2Res.failedCount;

    report = await verifyEndpoint({
      claimedModel: effectiveClaimed,
      modelBinding: binding,
      samples: activeSamples,
      plannedCalls,
      failedCalls,
      stage2Mode: options.stage2Mode,
      locale: options.locale,
      library: libRes.library,
      thresholds,
      stage: "stage2",
    });
  }

  return {
    model: options.model,
    claimedModel: effectiveClaimed,
    modelBinding: binding,
    stage: (stage1Report || isResumeStage2 ? "stage2" : "auto") as "stage2" | "auto",
    stage2Mode: stage1Report || isResumeStage2 ? options.stage2Mode : undefined,
    protocolUsed: collectRes.protocolUsed,
    protocolFallbackFrom: collectRes.protocolFallbackFrom,
    samples: activeSamples,
    plannedCalls,
    failedCalls,
    report,
    stage1Report,
    stage1Samples,
    firstError: firstError ? (firstError as Error).message : null,
    library: libRes.library,
    thresholds,
  };
}

async function runCli(argv: readonly string[]): Promise<number> {
  const args = parseCliArgs(argv);
  if (getBoolFlag(args, "version", "v")) {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }
  if (args.command === "help" || getBoolFlag(args, "help", "h")) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const dataDir = getStringFlag(args, "data-dir");
  if (dataDir) setDataDirOverride(dataDir);

  const quiet = getBoolFlag(args, "quiet", "q");
  const locale = parseLocale(args);
  const baselinesFile = getStringFlag(args, "baselines-file");
  const outPath = getStringFlag(args, "out");
  const reportMdPath = getStringFlag(args, "report-md");
  const includeSamples = getBoolFlag(args, "include-samples");
  const failOnMismatch = getBoolFlag(args, "fail-on-mismatch");

  const controller = new AbortController();
  let interrupted = false;
  let activeSecrets: string[] = [];
  const onSig = () => {
    interrupted = true;
    controller.abort();
  };
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);

  try {
    // 1. DISCOVER
    if (args.command === "discover") {
      const baseUrl = getStringFlag(args, "base-url");
      if (!baseUrl) throw new Error("discover requires --base-url <url>");
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const maxPick = Math.max(1, Math.min(20, Math.floor(getNumberFlag(args, 4, "max-pick"))));
      const { library } = await loadMergedReferenceLibrary(baselinesFile);

      logProgress(quiet, `Discovering models from ${safeRedactUrl(baseUrl)}...`);
      const res = await discoverEndpointModels({
        baseUrl,
        apiKey,
        extraHeaders,
        libraryModels: library.models,
        timeoutMs: getNumberFlag(args, 15000, "timeout-ms"),
        signal: controller.signal,
      });
      const recommendedModels = pickRecommendedModels(res.entries, maxPick);
      const payload = {
        ok: true,
        command: "discover",
        baseUrl: safeRedactUrl(baseUrl),
        resolvedUrl: safeRedactUrl(res.resolvedUrl),
        totalFound: res.entries.length,
        boundCount: res.entries.filter((e) => e.tier !== "blind").length,
        recommendedModels,
        models: res.entries,
      };
      writeJsonOutput(payload, secrets, outPath);
      return 0;
    }

    // 2. CHECK (single endpoint)
    if (args.command === "check") {
      const baseUrl = getStringFlag(args, "base-url");
      const model = getStringFlag(args, "model");
      if (!baseUrl || !model) {
        throw new Error("check requires --base-url <url> and --model <id>");
      }
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const protocol = (getStringFlag(args, "protocol") ?? "auto") as ApiProtocol;
      const preset = parsePreset(getStringFlag(args, "preset"), "standard");
      const autoStage2 = getBoolFlag(args, "auto-stage2");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "independent";
      const stage2Mode: "independent" | "append" =
        stage2ModeRaw === "append" ? "append" : "independent";
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1000, Math.floor(getNumberFlag(args, 45000, "timeout-ms")));
      const claimed = getStringFlag(args, "claimed");

      let previousSamples: ProbeSample[] = [];
      let previousPlannedCalls: number | undefined;
      let previousFailedCalls: number | undefined;
      const resumeFrom = getStringFlag(args, "resume-from");
      if (resumeFrom) {
        const prevJson = JSON.parse(readFileSync(resolve(resumeFrom), "utf8"));
        const extracted = extractEndpointSampleSets(prevJson);
        if (extracted.length > 0) {
          previousSamples = extracted[0].samples;
          previousPlannedCalls = extracted[0].plannedCalls;
          previousFailedCalls = extracted[0].failedCalls;
        }
      }

      const res = await executeCheckCore({
        baseUrl,
        apiKey,
        model,
        protocol,
        preset,
        claimedModel: claimed,
        autoStage2,
        stage2Mode,
        concurrency,
        timeoutMs,
        locale,
        extraHeaders,
        foldSystem: getBoolFlag(args, "fold-system"),
        previousSamples,
        previousPlannedCalls,
        previousFailedCalls,
        baselinesFile,
        quiet,
        signal: controller.signal,
      });

      let sigCheck: ThinkingSignatureCheckResult | undefined;
      if (getBoolFlag(args, "with-sig") && res.protocolUsed === "anthropic-messages") {
        logProgress(quiet, `Running Claude 1-bit signature verification on ${model}...`);
        sigCheck = await verifyEndpointThinkingSignature(
          { baseUrl, apiKey, model, protocol: res.protocolUsed, extraHeaders },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
        res.report = applySignatureCheckToReport(res.report, sigCheck);
      }

      const forensics = await analyzeAuditForensics({
        endpoints: [
          {
            label: model,
            claimedModel: res.claimedModel,
            modelBinding: res.modelBinding,
            stage: res.stage,
            stage2Mode: res.stage2Mode,
            samples: res.samples,
            plannedCalls: res.plannedCalls,
            failedCalls: res.failedCalls,
            existingReport: res.report,
          },
        ],
        library: res.library,
        thresholds: res.thresholds,
        locale,
        sourceMode: "live_probe",
        ...(sigCheck ? { sigChecks: { [model]: sigCheck } } : {}),
      });

      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title: `ModelPrism 单模型检测报告：${model}`,
          forensics,
          ...(sigCheck ? { sigChecks: { [model]: sigCheck } } : {}),
          protocolNotes: {
            [model]: { used: res.protocolUsed, fallbackFrom: res.protocolFallbackFrom },
          },
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }

      const summaryPayload = {
        ok: true,
        command: "check",
        baseUrl: safeRedactUrl(baseUrl),
        model,
        claimedModel: res.claimedModel,
        protocolUsed: res.protocolUsed,
        ...(res.protocolFallbackFrom ? { protocolFallbackFrom: res.protocolFallbackFrom } : {}),
        plainSummary: explainVerdictPlain(res.report, locale),
        scoreBreakdownPlain: explainScoreBreakdownPlain(res.report.scoreBreakdown, locale),
        plannedCalls: res.plannedCalls,
        failedCalls: res.failedCalls,
        firstError: res.firstError,
        report: res.report,
        ...(res.stage1Report ? { stage1Report: res.stage1Report } : {}),
        ...(sigCheck ? { sigCheck, sigCheckPlain: explainSigCheckPlain(sigCheck, locale) } : {}),
        forensics: {
          findings: forensics.findings,
          endpoint: forensics.endpoints[0] ?? null,
        },
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        ...(includeSamples ? { samples: res.samples } : {}),
      };

      const fullArchive = {
        ...summaryPayload,
        samples: res.samples,
        ...(res.stage1Samples ? { stage1Samples: res.stage1Samples } : {}),
      };

      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);
      if (
        failOnMismatch &&
        (res.report.verdict === "mismatch" ||
          sigCheck?.status === "ignored_by_proxy" ||
          sigCheck?.status === "forged_uuid_signature")
      ) {
        return 2;
      }
      return 0;
    }

    // 3. AUDIT (multi-model batch site audit + pairwise matrix + forensics + optional sig-check)
    if (args.command === "audit") {
      const baseUrl = getStringFlag(args, "base-url");
      if (!baseUrl) throw new Error("audit requires --base-url <url>");
      const apiKey = resolveApiKey(args);
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      const protocol = (getStringFlag(args, "protocol") ?? "auto") as ApiProtocol;
      const preset = parsePreset(getStringFlag(args, "preset"), "standard");
      const autoStage2 = getBoolFlag(args, "auto-stage2");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "independent";
      const stage2Mode: "independent" | "append" =
        stage2ModeRaw === "append" ? "append" : "independent";
      const withSig = getBoolFlag(args, "with-sig");
      const includeStealth = getBoolFlag(args, "include-stealth");
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1000, Math.floor(getNumberFlag(args, 45000, "timeout-ms")));
      const { library } = await loadMergedReferenceLibrary(baselinesFile);

      const rawModels = getStringFlag(args, "models");
      let modelList: string[] = rawModels
        ? rawModels
            .split(",")
            .map((m) => m.trim())
            .filter(Boolean)
        : [];

      if (modelList.length === 0) {
        const autoPick = Math.max(1, Math.min(8, Math.floor(getNumberFlag(args, 4, "auto-pick"))));
        logProgress(quiet, `No --models given; discovering models (auto-pick=${autoPick})...`);
        const disc = await discoverEndpointModels({
          baseUrl,
          apiKey,
          extraHeaders,
          libraryModels: library.models,
          timeoutMs: Math.min(timeoutMs, 30000),
          signal: controller.signal,
        });
        modelList = pickRecommendedModels(disc.entries, autoPick);
        if (modelList.length === 0) {
          throw new Error("No chat models discovered on endpoint; specify --models m1,m2 explicitly.");
        }
      }

      const endpointsArchive: Array<Record<string, unknown>> = [];
      const endpointSets: EndpointSampleSet[] = [];
      const protocolNotes: Record<string, { used: NormalizedProtocol; fallbackFrom?: NormalizedProtocol }> = {};
      const sigChecks: Record<string, ThinkingSignatureCheckResult> = {};

      for (const m of modelList) {
        const res = await executeCheckCore({
          baseUrl,
          apiKey,
          model: m,
          protocol,
          preset,
          autoStage2,
          stage2Mode,
          concurrency,
          timeoutMs,
          locale,
          extraHeaders,
          foldSystem: getBoolFlag(args, "fold-system"),
          baselinesFile,
          quiet,
          signal: controller.signal,
        });

        let combinedSamples = res.samples;
        let combinedPlanned = res.plannedCalls;
        let combinedFailed = res.failedCalls;
        const didCombineStealth = Boolean(
          includeStealth &&
            preset !== "stealth" &&
            preset !== "stealth_stage2" &&
            preset !== "recommended" &&
            preset !== "recommended_stage2"
        );

        if (didCombineStealth) {
          logProgress(quiet, `  ${m}: running Stealth implicit CSS supplement...`);
          const stealthRes = await executeCheckCore({
            baseUrl,
            apiKey,
            model: m,
            protocol: res.protocolUsed,
            preset: "stealth",
            claimedModel: res.claimedModel,
            autoStage2: false,
            stage2Mode: "append",
            concurrency,
            timeoutMs,
            locale,
            extraHeaders,
            foldSystem: getBoolFlag(args, "fold-system"),
            baselinesFile,
            quiet,
            signal: controller.signal,
          });
          combinedSamples = mergeSampleLists(combinedSamples, stealthRes.samples);
          combinedPlanned += stealthRes.plannedCalls;
          combinedFailed += stealthRes.failedCalls;
        }

        if (withSig && res.protocolUsed === "anthropic-messages") {
          logProgress(quiet, `  ${m}: running Claude 1-bit thinking signature check...`);
          sigChecks[m] = await verifyEndpointThinkingSignature(
            { baseUrl, apiKey, model: m, protocol: res.protocolUsed, extraHeaders },
            { transport: "direct", timeoutMs, signal: controller.signal }
          );
          res.report = applySignatureCheckToReport(res.report, sigChecks[m]);
        }

        protocolNotes[m] = {
          used: res.protocolUsed,
          fallbackFrom: res.protocolFallbackFrom,
        };
        endpointSets.push({
          label: m,
          claimedModel: res.claimedModel,
          modelBinding: res.modelBinding,
          stage: res.stage,
          stage2Mode: res.stage2Mode,
          samples: combinedSamples,
          plannedCalls: combinedPlanned,
          failedCalls: combinedFailed,
          existingReport: didCombineStealth ? undefined : res.report,
        });

        endpointsArchive.push({
          requestModelId: m,
          claimedModel: res.claimedModel,
          protocolUsed: res.protocolUsed,
          ...(res.protocolFallbackFrom ? { protocolFallbackFrom: res.protocolFallbackFrom } : {}),
          plannedCalls: combinedPlanned,
          failedCalls: combinedFailed,
          report: res.report,
          ...(sigChecks[m] ? { sigCheck: sigChecks[m] } : {}),
          samples: combinedSamples,
        });
      }

      logProgress(quiet, `Running cross-model pairwise matrix & deep forensics across ${endpointSets.length} model(s)...`);
      const forensics = await analyzeAuditForensics({
        endpoints: endpointSets,
        library,
        locale,
        sourceMode: "live_probe",
        ...(Object.keys(sigChecks).length > 0 ? { sigChecks } : {}),
      });

      // Keep archived per-endpoint reports in sync with combined Standard+Stealth forensics verdicts
      for (let idx = 0; idx < endpointsArchive.length; idx++) {
        const epVerdict = forensics.endpoints[idx]?.verdict;
        if (epVerdict) {
          endpointsArchive[idx].report = epVerdict;
        }
      }

      const crossSigChecks: Array<{ modelA: string; modelB: string; result: CrossSignatureCheckResult }> = [];
      if (withSig) {
        for (const pair of forensics.pairwiseMatrix) {
          if (
            pair.suspectedSharedBackend &&
            isClaudeFamilyModel(pair.modelA) &&
            isClaudeFamilyModel(pair.modelB) &&
            protocolNotes[pair.modelA]?.used === "anthropic-messages" &&
            protocolNotes[pair.modelB]?.used === "anthropic-messages"
          ) {
            logProgress(
              quiet,
              `Cross-verifying Claude thinking signature between suspected duplicate pair ${pair.modelA} -> ${pair.modelB}...`
            );
            const crossRes = await crossVerifyThinkingSignature(
              { baseUrl, apiKey, model: pair.modelA, protocol: "anthropic-messages", extraHeaders },
              { baseUrl, apiKey, model: pair.modelB, protocol: "anthropic-messages", extraHeaders },
              { transport: "direct", timeoutMs, signal: controller.signal }
            );
            crossSigChecks.push({ modelA: pair.modelA, modelB: pair.modelB, result: crossRes });
          }
        }
      }

      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title: `ModelPrism 站点全链路审计报告 (${safeRedactUrl(baseUrl)})`,
          forensics,
          sigChecks,
          crossSigChecks,
          protocolNotes,
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }

      const summaryPayload = {
        ok: true,
        command: "audit",
        baseUrl: safeRedactUrl(baseUrl),
        auditedModels: modelList,
        protocolNotes,
        forensics,
        ...(Object.keys(sigChecks).length > 0 ? { sigChecks } : {}),
        ...(crossSigChecks.length > 0 ? { crossSigChecks } : {}),
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        ...(includeSamples ? { endpoints: endpointsArchive } : {}),
      };

      const fullArchive = {
        ...summaryPayload,
        endpoints: endpointsArchive,
      };
      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);

      const hasFailure =
        forensics.findings.some((f) => f.severity === "hard_evidence") ||
        forensics.endpoints.some((e) => e.verdict.verdict === "mismatch");
      return failOnMismatch && hasFailure ? 2 : 0;
    }

    // 4. COMPARE (live A vs B)
    if (args.command === "compare") {
      const baseUrlA = getStringFlag(args, "base-url-a");
      const modelA = getStringFlag(args, "model-a");
      const baseUrlB = getStringFlag(args, "base-url-b") ?? baseUrlA;
      const modelB = getStringFlag(args, "model-b");
      if (!baseUrlA || !modelA || !baseUrlB || !modelB) {
        throw new Error("compare requires --base-url-a, --model-a, --model-b (and --base-url-b if different)");
      }
      const sameOrigin = baseUrlB.trim() === baseUrlA.trim();
      const apiKeyA = resolveApiKey(args, {
        envFlag: "api-key-env-a",
        fileFlag: "api-key-file-a",
        directFlag: "api-key-a",
        defaultEnvVars: ["MODELPRISM_API_KEY_A", "MODELPRISM_API_KEY"],
      });
      const apiKeyB = resolveApiKey(args, {
        envFlag: "api-key-env-b",
        fileFlag: "api-key-file-b",
        directFlag: "api-key-b",
        defaultEnvVars: sameOrigin
          ? ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"]
          : ["MODELPRISM_API_KEY_B"],
      });
      const headersA = parseHeaderFlags(args.multiFlags["header-a"] ?? args.multiFlags.header);
      const headersB = parseHeaderFlags(
        args.multiFlags["header-b"] ?? (sameOrigin ? args.multiFlags.header : undefined)
      );
      const secrets = collectCliSecrets([apiKeyA, apiKeyB], [headersA, headersB]);
      activeSecrets = secrets;
      const foldSystem = getBoolFlag(args, "fold-system");
      const protoA = (getStringFlag(args, "protocol-a", "protocol") ?? "auto") as ApiProtocol;
      const protoB = (getStringFlag(args, "protocol-b", "protocol") ?? "auto") as ApiProtocol;
      const preset = parsePreset(getStringFlag(args, "preset"), "standard");
      const compareModeRaw = getStringFlag(args, "mode") ?? "same_gateway";
      const compareMode: CompareMode =
        compareModeRaw === "cross_provider" ? "cross_provider" : "same_gateway";
      const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
      const timeoutMs = Math.max(1000, Math.floor(getNumberFlag(args, 45000, "timeout-ms")));
      const labelA = getStringFlag(args, "label-a") ?? modelA;
      const labelB = getStringFlag(args, "label-b") ?? modelB;

      const [promptsBattery, thresholds] = await Promise.all([loadPrompts(), loadThresholds()]);
      const crossDeepOverrides =
        compareMode === "cross_provider" && preset === "deep"
          ? { languages: ["en", "zh"] as ("en" | "zh")[], repsT1: 6 }
          : {};
      logProgress(
        quiet,
        `Comparing A=${labelA} vs B=${labelB} (${preset}${compareMode === "cross_provider" && preset === "deep" ? " 20x6" : ""}, mode=${compareMode})...`
      );

      const [resA, resB] = await Promise.all([
        collectProbes({
          target: {
            baseUrl: baseUrlA,
            apiKey: apiKeyA,
            model: modelA,
            protocol: protoA,
            extraHeaders: headersA,
            ...(foldSystem ? { foldSystemIntoUser: true } : {}),
          },
          preset,
          ...crossDeepOverrides,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal,
        }),
        collectProbes({
          target: {
            baseUrl: baseUrlB,
            apiKey: apiKeyB,
            model: modelB,
            protocol: protoB,
            extraHeaders: headersB,
            ...(foldSystem ? { foldSystemIntoUser: true } : {}),
          },
          preset,
          ...crossDeepOverrides,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal,
        }),
      ]);

      const report = await compareEndpoints({
        samplesA: resA.samples,
        samplesB: resB.samples,
        plannedCallsA: resA.totalCalls,
        failedCallsA: resA.failedCount,
        plannedCallsB: resB.totalCalls,
        failedCallsB: resB.failedCount,
        compareMode,
        locale,
        thresholds,
        permutations: 200,
      });

      let crossSig: CrossSignatureCheckResult | null = null;
      if (getBoolFlag(args, "with-cross-sig")) {
        logProgress(quiet, `Running Claude cross-endpoint signature verification...`);
        crossSig = await crossVerifyThinkingSignature(
          { baseUrl: baseUrlA, apiKey: apiKeyA, model: modelA, protocol: resA.protocolUsed, extraHeaders: headersA },
          { baseUrl: baseUrlB, apiKey: apiKeyB, model: modelB, protocol: resB.protocolUsed, extraHeaders: headersB },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
      }

      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderCompareMarkdownReport({
          report,
          labelA,
          labelB,
          crossSig,
          sourceMode: "live_probe",
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, safeRedactText(md, secrets));
      }

      const summaryPayload = {
        ok: true,
        command: "compare",
        labelA,
        labelB,
        protocolUsedA: resA.protocolUsed,
        protocolUsedB: resB.protocolUsed,
        compareMode,
        plainSummary: explainComparePlain(report, locale),
        report,
        ...(crossSig ? { crossSig, crossSigPlain: explainSigCheckPlain(crossSig, locale) } : {}),
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        ...(includeSamples ? { samplesA: resA.samples, samplesB: resB.samples } : {}),
      };
      const fullArchive = { ...summaryPayload, samplesA: resA.samples, samplesB: resB.samples };
      writeJsonOutput(summaryPayload, secrets, outPath, fullArchive);

      if (
        failOnMismatch &&
        (report.verdict === "different_model" ||
          crossSig?.status === "rejected_by_verifier" ||
          crossSig?.status === "verifier_not_strict")
      ) {
        return 2;
      }
      return 0;
    }

    // 5. SIG-CHECK (Claude 1-bit self or cross signature verification)
    if (args.command === "sig-check") {
      const baseUrl = getStringFlag(args, "base-url");
      const model = getStringFlag(args, "model");
      if (!baseUrl || !model) {
        throw new Error("sig-check requires --base-url <url> and --model <id>");
      }
      const apiKey = resolveApiKey(args, {
        envFlag: "api-key-env",
        fileFlag: "api-key-file",
        directFlag: "api-key",
        defaultEnvVars: ["MODELPRISM_API_KEY_A", "MODELPRISM_API_KEY"],
      });
      const extraHeaders = parseHeaderFlags(args.multiFlags.header);
      const timeoutMs = Math.max(2000, Math.floor(getNumberFlag(args, 45000, "timeout-ms")));
      const peerBaseUrl = getStringFlag(args, "peer-base-url");
      const peerModel = getStringFlag(args, "peer-model");

      if (peerBaseUrl || peerModel) {
        const samePeerOrigin = !peerBaseUrl || peerBaseUrl.trim() === baseUrl.trim();
        const peerKey = resolveApiKey(args, {
          envFlag: "peer-api-key-env",
          fileFlag: "peer-api-key-file",
          directFlag: "peer-api-key",
          defaultEnvVars: samePeerOrigin
            ? ["MODELPRISM_API_KEY_B", "MODELPRISM_API_KEY"]
            : ["MODELPRISM_API_KEY_B"],
        });
        const peerHeaders = parseHeaderFlags(
          args.multiFlags["header-b"] ?? (samePeerOrigin ? args.multiFlags.header : undefined)
        );
        const resolvedPeerKey = peerKey ?? (samePeerOrigin ? apiKey : undefined);
        const secrets = collectCliSecrets([apiKey, resolvedPeerKey], [extraHeaders, peerHeaders]);
        activeSecrets = secrets;
        logProgress(quiet, `Running cross-endpoint 1-bit signature check...`);
        const res = await crossVerifyThinkingSignature(
          { baseUrl, apiKey, model, protocol: "anthropic-messages", extraHeaders },
          {
            baseUrl: peerBaseUrl ?? baseUrl,
            apiKey: resolvedPeerKey,
            model: peerModel ?? model,
            protocol: "anthropic-messages",
            extraHeaders: peerHeaders,
          },
          { transport: "direct", timeoutMs, signal: controller.signal }
        );
        const payload = {
          ok: true,
          command: "sig-check",
          mode: "cross",
          plainSummary: explainSigCheckPlain(res, locale),
          result: res,
        };
        writeJsonOutput(payload, secrets, outPath);
        if (failOnMismatch && (res.status === "verifier_not_strict" || res.status === "rejected_by_verifier")) {
          return 2;
        }
        return 0;
      }

      const secrets = collectCliSecrets([apiKey], [extraHeaders]);
      activeSecrets = secrets;
      logProgress(quiet, `Running 1-bit thinking signature self-check on ${model}...`);
      const res = await verifyEndpointThinkingSignature(
        { baseUrl, apiKey, model, protocol: "anthropic-messages", extraHeaders },
        { transport: "direct", timeoutMs, signal: controller.signal }
      );
      const payload = {
        ok: true,
        command: "sig-check",
        mode: "self",
        model,
        plainSummary: explainSigCheckPlain(res, locale),
        result: res,
      };
      writeJsonOutput(payload, secrets, outPath);
      if (failOnMismatch && (res.status === "ignored_by_proxy" || res.status === "forged_uuid_signature")) {
        return 2;
      }
      return 0;
    }

    // 6. FORENSICS (offline deep analysis of check/audit/WebUI JSON)
    if (args.command === "forensics") {
      const inputPath = getStringFlag(args, "input");
      if (!inputPath) throw new Error("forensics requires --input <file.json>");
      const rawJson = JSON.parse(readFileSync(resolve(inputPath), "utf8"));
      const endpoints = extractEndpointSampleSets(rawJson);
      if (endpoints.length === 0) {
        const legacy = detectLegacySummaryOnlyExport(rawJson);
        if (legacy) {
          throw new Error(
            `Legacy summary-only Easy Mode export detected (${legacy.outcomeCount} outcome(s): ${legacy.models.join(", ") || "unknown"}), which omits raw per-call samples[]. Re-export from ModelPrism >= v1.4 to run offline deep forensics.`
          );
        }
        throw new Error(`No recognizable ProbeSample sets found in "${inputPath}".`);
      }
      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      logProgress(quiet, `Running offline deep forensics on ${endpoints.length} endpoint(s) from ${inputPath}...`);
      const importedSourceMode =
        rawJson && typeof rawJson === "object" && rawJson.sourceMode === "subagent_self_audit"
          ? ("subagent_self_audit" as const)
          : ("offline_import" as const);
      const importedHarness =
        rawJson && typeof rawJson === "object" && typeof rawJson.harness === "string"
          ? rawJson.harness
          : null;
      const archivedSigChecks = extractArchivedSigChecks(rawJson, endpoints);
      const hasArchivedSigChecks = Object.keys(archivedSigChecks).length > 0;
      const forensics = await analyzeAuditForensics({
        endpoints,
        library,
        locale,
        sourceMode: importedSourceMode,
        harness: importedHarness,
        ...(hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {}),
      });

      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          forensics,
          ...(hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {}),
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }

      const payload = {
        ok: true,
        command: "forensics",
        inputPath: resolve(inputPath),
        ...(hasArchivedSigChecks ? { sigChecks: archivedSigChecks } : {}),
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        forensics,
      };
      writeJsonOutput(payload, [], outPath);
      const hasFailure =
        forensics.findings.some((f) => f.severity === "hard_evidence") ||
        forensics.endpoints.some((e) => e.verdict.verdict === "mismatch");
      return failOnMismatch && hasFailure ? 2 : 0;
    }

    // 7. PLAN (generate blind 1:1 Subagent self-audit schedule)
    if (args.command === "plan") {
      const preset = parsePreset(getStringFlag(args, "preset"), "stealth");
      const claimed = getStringFlag(args, "claimed");
      const seed = Math.floor(getNumberFlag(args, 20260711, "seed"));
      const plan = await generateSubagentAuditPlan({
        preset,
        claimedModel: claimed,
        seed,
      });
      writeJsonOutput({ ok: true, command: "plan", ...plan }, [], outPath, plan);
      return 0;
    }

    // 8. SCORE (offline score for subagent self-audit or external responses)
    if (args.command === "score") {
      const inputPath = getStringFlag(args, "input");
      if (!inputPath) throw new Error("score requires --input <responses.json>");
      const planPath = getStringFlag(args, "plan");
      const plan: SubagentSelfAuditPlan | null = planPath
        ? (JSON.parse(readFileSync(resolve(planPath), "utf8")) as SubagentSelfAuditPlan)
        : null;
      const rawResponses = JSON.parse(readFileSync(resolve(inputPath), "utf8"));
      const sourceModeRaw = getStringFlag(args, "source-mode") ?? "subagent_self_audit";
      const sourceMode: ScoreSourceMode =
        sourceModeRaw === "external_samples" ? "external_samples" : "subagent_self_audit";
      const harness = getStringFlag(args, "harness") ?? null;
      const claimedArg = getStringFlag(args, "claimed") ?? plan?.claimedModel ?? undefined;

      const ingested = ingestSubagentResponses({
        rawInput: rawResponses,
        plan,
        claimedModel: claimedArg,
        sourceMode,
        harness,
      });

      const { library } = await loadMergedReferenceLibrary(baselinesFile);
      const thresholds = await loadThresholds();

      let samples = ingested.samples;
      let plannedCalls = ingested.plannedCalls;
      let failedCalls = ingested.failedCalls;
      const prevPath = getStringFlag(args, "previous");
      const stage2ModeRaw = getStringFlag(args, "stage2-mode") ?? "append";
      const stage2Mode: "independent" | "append" =
        stage2ModeRaw === "independent" ? "independent" : "append";
      if (prevPath) {
        const prevExtracted = extractEndpointSampleSets(
          JSON.parse(readFileSync(resolve(prevPath), "utf8"))
        );
        if (prevExtracted.length > 0 && stage2Mode === "append") {
          samples = mergeSampleLists(prevExtracted[0].samples, samples);
          plannedCalls += prevExtracted[0].plannedCalls ?? prevExtracted[0].samples.length;
          failedCalls += prevExtracted[0].failedCalls ?? 0;
        }
      }

      const rawClaimed = claimedArg ?? (samples[0]?.claimed_model !== "self" ? samples[0]?.claimed_model : undefined);
      const claimedModel = rawClaimed?.trim() ?? "";
      const isBlindRun = claimedModel.length === 0;
      const displayLabel = isBlindRun
        ? sourceMode === "subagent_self_audit"
          ? "blind-self"
          : "blind-target"
        : claimedModel;
      const forensics = await analyzeAuditForensics({
        endpoints: [
          {
            label: displayLabel,
            claimedModel,
            samples,
            plannedCalls,
            failedCalls,
          },
        ],
        library,
        thresholds,
        locale,
        sourceMode,
        harness,
      });

      const epSummary = forensics.endpoints[0];
      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderForensicsMarkdownReport({
          title:
            sourceMode === "subagent_self_audit"
              ? isBlindRun
                ? "ModelPrism 宿主机 Subagent 盲测自检报告"
                : `ModelPrism 宿主机 Subagent 自检报告（标称：${claimedModel}）`
              : isBlindRun
                ? "ModelPrism 离线盲测评分报告"
                : `ModelPrism 离线评分报告（${claimedModel}）`,
          forensics,
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }

      const summaryPayload = {
        ok: true,
        command: "score",
        sourceMode,
        harness,
        claimedModel: isBlindRun ? null : claimedModel,
        plannedCalls,
        failedCalls,
        missingTrialKeysCount: ingested.missingTrialKeys.length,
        plainSummary: epSummary ? explainVerdictPlain(epSummary.verdict, locale) : "",
        scoreBreakdownPlain: epSummary
          ? explainScoreBreakdownPlain(epSummary.verdict.scoreBreakdown, locale)
          : null,
        nearestAgentBaselineNotice: epSummary?.verdict.nearestAgentBaselineNotice ?? null,
        caveat: ingested.caveat,
        report: epSummary?.verdict ?? null,
        forensics: {
          findings: forensics.findings,
          endpoint: epSummary ?? null,
        },
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        ...(includeSamples ? { samples } : {}),
      };
      const fullArchive = { ...summaryPayload, samples };
      writeJsonOutput(summaryPayload, [], outPath, fullArchive);
      return failOnMismatch && epSummary?.verdict.verdict === "mismatch" ? 2 : 0;
    }

    // 9. SCORE-COMPARE (offline A vs B compare for two subagent response sets)
    if (args.command === "score-compare") {
      const inputA = getStringFlag(args, "input-a");
      const inputB = getStringFlag(args, "input-b");
      if (!inputA || !inputB) {
        throw new Error("score-compare requires --input-a <a.json> and --input-b <b.json>");
      }
      const planA = getStringFlag(args, "plan-a")
        ? (JSON.parse(readFileSync(resolve(getStringFlag(args, "plan-a")!), "utf8")) as SubagentSelfAuditPlan)
        : null;
      const planB = getStringFlag(args, "plan-b")
        ? (JSON.parse(readFileSync(resolve(getStringFlag(args, "plan-b")!), "utf8")) as SubagentSelfAuditPlan)
        : planA;
      const labelA = getStringFlag(args, "label-a") ?? "tier-A";
      const labelB = getStringFlag(args, "label-b") ?? "tier-B";
      const compareModeRaw = getStringFlag(args, "mode") ?? "same_gateway";
      const compareMode: CompareMode =
        compareModeRaw === "cross_provider" ? "cross_provider" : "same_gateway";

      const ingA = ingestSubagentResponses({
        rawInput: JSON.parse(readFileSync(resolve(inputA), "utf8")),
        plan: planA,
        claimedModel: labelA,
        sourceMode: "subagent_self_audit",
      });
      const ingB = ingestSubagentResponses({
        rawInput: JSON.parse(readFileSync(resolve(inputB), "utf8")),
        plan: planB,
        claimedModel: labelB,
        sourceMode: "subagent_self_audit",
      });
      const thresholds = await loadThresholds();
      const report = await compareEndpoints({
        samplesA: ingA.samples,
        samplesB: ingB.samples,
        plannedCallsA: ingA.plannedCalls,
        failedCallsA: ingA.failedCalls,
        plannedCallsB: ingB.plannedCalls,
        failedCallsB: ingB.failedCalls,
        compareMode,
        locale,
        thresholds,
        permutations: 200,
      });

      let reportMdAbs: string | undefined;
      if (reportMdPath) {
        const md = renderCompareMarkdownReport({
          report,
          labelA,
          labelB,
          sourceMode: "subagent_self_audit",
          locale,
        });
        reportMdAbs = writeTextFile(reportMdPath, md);
      }

      const summaryPayload = {
        ok: true,
        command: "score-compare",
        sourceMode: "subagent_self_audit",
        labelA,
        labelB,
        compareMode,
        plainSummary: explainComparePlain(report, locale),
        report,
        ...(reportMdAbs ? { reportMdPath: reportMdAbs } : {}),
        ...(includeSamples ? { samplesA: ingA.samples, samplesB: ingB.samples } : {}),
      };
      const fullArchive = { ...summaryPayload, samplesA: ingA.samples, samplesB: ingB.samples };
      writeJsonOutput(summaryPayload, [], outPath, fullArchive);
      return failOnMismatch && report.verdict === "different_model" ? 2 : 0;
    }

    // 10. LIBRARY (list | show)
    if (args.command === "library") {
      const sub = args.subcommand ?? "list";
      const { library, customCount } = await loadMergedReferenceLibrary(baselinesFile);
      if (sub === "show") {
        const id = getStringFlag(args, "id") ?? args.positionals[2];
        if (!id) throw new Error("library show requires --id <modelId>");
        const found = resolveReferenceModel(library, id);
        if (!found) throw new Error(`Model not found in reference library: ${id}`);
        const swatchExclusivity: Record<string, { modelCount: number; librarySize: number }> = {};
        for (const hex of found.signatureSwatches ?? []) {
          const upper = hex.toUpperCase();
          let count = 0;
          for (const m of library.models) {
            if ((m.signatureSwatches ?? []).some((s) => s.toUpperCase() === upper)) count++;
          }
          swatchExclusivity[upper] = { modelCount: count, librarySize: library.models.length };
        }
        writeJsonOutput(
          {
            ok: true,
            command: "library show",
            model: {
              id: found.id,
              displayName: found.displayName,
              vendor: found.vendor,
              family: found.family,
              sublineage: found.sublineage,
              aliases: found.aliases,
              isCustom: Boolean(found.isCustom),
              ...(found.agentEnrollment ? { agentEnrollment: found.agentEnrollment } : {}),
              cellCount: Object.keys(found.cells ?? {}).length,
              hasCotBaseline: Boolean(found.cotCells && Object.keys(found.cotCells).length > 0),
              hasImplicitCanary: Boolean(
                found.implicitCells && Object.keys(found.implicitCells).length > 0
              ),
              signatureSwatches: found.signatureSwatches,
              swatchExclusivity,
            },
          },
          []
        );
        return 0;
      }

      const q = (getStringFlag(args, "query") ?? "").toLowerCase();
      const vendor = (getStringFlag(args, "vendor") ?? "").toLowerCase();
      const filtered = library.models.filter((m) => {
        if (vendor && m.vendor.toLowerCase() !== vendor) return false;
        if (q) {
          const hay = `${m.id} ${m.displayName} ${(m.aliases ?? []).join(" ")}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });
      writeJsonOutput(
        {
          ok: true,
          command: "library list",
          total: filtered.length,
          customCount,
          models: filtered.map((m) => ({
            id: m.id,
            displayName: m.displayName,
            vendor: m.vendor,
            family: m.family,
            isCustom: Boolean(m.isCustom),
            ...(m.agentEnrollment ? { agentEnrollment: m.agentEnrollment } : {}),
            hasCotBaseline: Boolean(m.cotCells && Object.keys(m.cotCells).length > 0),
            hasImplicitCanary: Boolean(
              m.implicitCells && Object.keys(m.implicitCells).length > 0
            ),
          })),
        },
        []
      );
      return 0;
    }

    // 11. BASELINE (enroll | subagent-plan | subagent-enroll | merge-library | list | delete)
    if (args.command === "baseline") {
      const sub = args.subcommand ?? "list";
      if (sub === "list") {
        const list = loadCustomBaselines(baselinesFile);
        writeJsonOutput(
          {
            ok: true,
            command: "baseline list",
            total: list.length,
            models: list.map((m) => ({
              id: m.id,
              displayName: m.displayName,
              vendor: m.vendor,
              family: m.family,
              cellCount: Object.keys(m.cells ?? {}).length,
              implicitCellCount: Object.keys(m.implicitCells ?? {}).length,
              ...(m.agentEnrollment ? { agentEnrollment: m.agentEnrollment } : {}),
            })),
          },
          []
        );
        return 0;
      }

      if (sub === "delete") {
        const id = getStringFlag(args, "id") ?? args.positionals[2];
        if (!id) throw new Error("baseline delete requires --id <modelId>");
        const res = deleteCustomBaseline(id, baselinesFile);
        writeJsonOutput({ ok: true, command: "baseline delete", ...res }, []);
        return 0;
      }

      if (sub === "subagent-plan") {
        const baseModelId = getStringFlag(args, "model");
        const agentName = getStringFlag(args, "agent");
        const subscriptionTier = getStringFlag(args, "subscription");
        if (!baseModelId || !agentName || !subscriptionTier) {
          throw new Error(
            "baseline subagent-plan requires --model <modelId>, --agent <agentName>, and --subscription <tier>."
          );
        }
        const rawSuite = (getStringFlag(args, "suite") ?? "both").trim().toLowerCase();
        const suite: SubagentEnrollmentSuite =
          rawSuite === "standard" || rawSuite === "stealth" || rawSuite === "both"
            ? rawSuite
            : (() => {
                throw new Error(
                  `Invalid --suite "${rawSuite}". Expected one of: both, standard, stealth.`
                );
              })();
        const parseLangList = (raw: string | undefined): ProbeLang[] | undefined => {
          if (!raw) return undefined;
          const valid = new Set<ProbeLang>(["en", "zh", "ru", "ar"]);
          const list = raw
            .split(",")
            .map((s) => s.trim().toLowerCase() as ProbeLang)
            .filter((s) => valid.has(s));
          return list.length > 0 ? Array.from(new Set(list)) : undefined;
        };
        const repsPerCell = Math.floor(getNumberFlag(args, 5, "reps"));
        const repStart = Math.floor(getNumberFlag(args, 1, "rep-start"));
        const seed = Math.floor(getNumberFlag(args, 20260711, "seed"));
        const plan = await generateSubagentEnrollmentPlan({
          baseModelId,
          agentName,
          subscriptionTier,
          agentVersion: getStringFlag(args, "agent-version"),
          reasoningEffort: getStringFlag(args, "reasoning-effort"),
          id: getStringFlag(args, "id"),
          suite,
          repsPerCell,
          repStart,
          standardLanguages: parseLangList(getStringFlag(args, "std-langs")),
          stealthLanguages: parseLangList(getStringFlag(args, "stealth-langs")),
          seed,
        });
        writeJsonOutput({ ok: true, command: "baseline subagent-plan", ...plan }, [], outPath, plan);
        return 0;
      }

      if (sub === "subagent-enroll") {
        const inputPath = getStringFlag(args, "input");
        if (!inputPath) {
          throw new Error("baseline subagent-enroll requires --input <responses.json>");
        }
        const planPath = getStringFlag(args, "plan");
        const plan: SubagentEnrollmentPlan | null = planPath
          ? (JSON.parse(readFileSync(resolve(planPath), "utf8")) as SubagentEnrollmentPlan)
          : null;

        const cliModel = getStringFlag(args, "model");
        const cliAgent = getStringFlag(args, "agent");
        const cliSub = getStringFlag(args, "subscription");
        const cliVersion = getStringFlag(args, "agent-version");
        const cliEffort = getStringFlag(args, "reasoning-effort");

        if (plan?.agentEnrollment) {
          if (cliModel && cliModel.trim().toLowerCase() !== plan.agentEnrollment.baseModelId.toLowerCase()) {
            throw new Error(
              `--model "${cliModel}" conflicts with plan model "${plan.agentEnrollment.baseModelId}".`
            );
          }
          if (cliAgent && cliAgent.trim().toLowerCase() !== plan.agentEnrollment.agentName.toLowerCase()) {
            throw new Error(
              `--agent "${cliAgent}" conflicts with plan agent "${plan.agentEnrollment.agentName}".`
            );
          }
          if (
            cliSub &&
            cliSub.trim().toLowerCase() !== plan.agentEnrollment.subscriptionTier.toLowerCase()
          ) {
            throw new Error(
              `--subscription "${cliSub}" conflicts with plan subscription "${plan.agentEnrollment.subscriptionTier}".`
            );
          }
        }

        const agentEnrollment = validateAgentEnrollmentMeta({
          baseModelId: cliModel ?? plan?.agentEnrollment?.baseModelId,
          agentName: cliAgent ?? plan?.agentEnrollment?.agentName,
          subscriptionTier: cliSub ?? plan?.agentEnrollment?.subscriptionTier,
          agentVersion: cliVersion ?? plan?.agentEnrollment?.agentVersion,
          reasoningEffort: cliEffort ?? plan?.agentEnrollment?.reasoningEffort,
        });

        const rawResponses = JSON.parse(readFileSync(resolve(inputPath), "utf8"));
        const ingested = ingestSubagentResponses({
          rawInput: rawResponses,
          plan,
          claimedModel: agentEnrollment.baseModelId,
          sourceMode: "subagent_self_audit",
          harness: agentEnrollment.agentName,
          agentEnrollment,
          requireAgentEnrollment: true,
        });

        const builtInLib = await loadReferenceLibrary();
        const thresholds = await loadThresholds();
        const bareMatch = resolveReferenceModel(
          {
            ...builtInLib,
            models: builtInLib.models.filter((m) => !isAgentEnrolledModel(m)),
          },
          agentEnrollment.baseModelId
        );

        const canonicalBaseId = bareMatch?.id ?? agentEnrollment.baseModelId;
        const normalizedEnrollment = validateAgentEnrollmentMeta({
          ...agentEnrollment,
          baseModelId: canonicalBaseId,
        });
        const stampedSamples = ingested.samples.map((s) => ({
          ...s,
          claimed_model: canonicalBaseId,
          agent_enrollment: normalizedEnrollment,
        }));

        const baselineId =
          getStringFlag(args, "id")?.trim() ||
          plan?.baselineId ||
          buildAgentBaselineId(
            normalizedEnrollment.baseModelId,
            normalizedEnrollment.agentName,
            normalizedEnrollment.subscriptionTier,
            normalizedEnrollment.reasoningEffort
          );

        const agentDisplayTag = normalizedEnrollment.agentVersion
          ? `${normalizedEnrollment.agentName} v${normalizedEnrollment.agentVersion}`
          : normalizedEnrollment.agentName;
        const defaultDisplayName = `${bareMatch?.displayName ?? canonicalBaseId} [${agentDisplayTag} / ${normalizedEnrollment.subscriptionTier}]`;

        const refModel = samplesToReferenceModel(stampedSamples, {
          id: baselineId,
          displayName: getStringFlag(args, "display-name") ?? defaultDisplayName,
          vendor: getStringFlag(args, "vendor") ?? bareMatch?.vendor,
          family: getStringFlag(args, "family") ?? bareMatch?.family,
          sublineage: bareMatch?.sublineage ?? canonicalBaseId,
          aliases: [],
          isCustom: true,
          agentEnrollment: normalizedEnrollment,
        });

        const allBaselineCells = [
          ...Object.values(refModel.cells ?? {}),
          ...Object.values(refModel.implicitCells ?? {}),
        ];
        const validCells = allBaselineCells.filter((c) => c.rgb.length > 0).length;
        const qualifiedCells = allBaselineCells.filter((c) => c.rgb.length >= 2).length;
        const totalValidSamples = allBaselineCells.reduce((sum, c) => sum + c.rgb.length, 0);
        if (validCells < 4 || qualifiedCells < 3 || totalValidSamples < 8) {
          throw new Error(
            `Subagent enrollment aborted: collected only ${validCells} valid prompt group(s), ${qualifiedCells} with >= 2 repeats, and ${totalValidSamples} valid color(s) (need at least 4 groups, 3 groups with >= 2 repeats, and 8 valid colors).`
          );
        }

        // Anti-poisoning sanity gate: check zero-entropy random-cell collapse & bare-API alignment.
        const queryCells = groupSamplesByCell(stampedSamples, 1.0);
        const randomKeys = Object.keys(queryCells).filter(
          (k) => (k.startsWith("hex_random|") || k.startsWith("rgb_random|")) && queryCells[k].n_valid >= 2
        );
        const zeroEntropyRandom = randomKeys.filter(
          (k) => shannonEntropyBits(queryCells[k].hex_counts) < 1e-6
        );
        const zeroEntropyWarning =
          randomKeys.length >= 4 && zeroEntropyRandom.length === randomKeys.length
            ? `All ${randomKeys.length} random-color cells had zero entropy (identical hexes across repeats), suggesting possible subagent context reuse or cached replies.`
            : null;

        const summarizeCells = (cellMap: Record<string, ReferenceCell>): Record<string, CellSummary> => {
          const out: Record<string, CellSummary> = {};
          for (const [k, v] of Object.entries(cellMap)) {
            const s = summarizeReferenceCell(v);
            if (s.n_valid > 0) out[k] = s;
          }
          return out;
        };

        let sanityCheck: {
          bareApiModelId: string | null;
          bareApiMatchScore: number | null;
          bareApiHybridReg: number | null;
          bareApiManifold: number | null;
          closestBareApiModelId: string | null;
          closestBareApiMatchScore: number | null;
          zeroEntropyWarning: string | null;
          mislabeledWarning: string | null;
        } = {
          bareApiModelId: bareMatch?.id ?? null,
          bareApiMatchScore: null,
          bareApiHybridReg: null,
          bareApiManifold: null,
          closestBareApiModelId: null,
          closestBareApiMatchScore: null,
          zeroEntropyWarning,
          mislabeledWarning: null,
        };

        if (bareMatch) {
          const tauEnergy = thresholds.cutoffs.B3v3.energy_reg.tau_mid;
          const bareCombined = summarizeCells({
            ...(bareMatch.cells ?? {}),
            ...(bareMatch.implicitCells ?? {}),
          });
          const bareAgg = computeAggregateDistance(bareCombined, queryCells, {
            includeReasoningSideChannel: false,
          });
          if (bareAgg && bareAgg.sharedCells.length >= 4) {
            sanityCheck.bareApiMatchScore = distanceToCompositeColorScore(
              bareAgg.metrics.energy_reg,
              tauEnergy
            );
            sanityCheck.bareApiHybridReg = Number(bareAgg.metrics.hybrid_reg.toFixed(4));
            sanityCheck.bareApiManifold = Number(bareAgg.metrics.robust_manifold.toFixed(4));

            let bestBare: { id: string; family: string; hybridReg: number; energyReg: number } | null = null;
            for (const m of builtInLib.models) {
              if (isAgentEnrolledModel(m)) continue;
              const mSum = summarizeCells({ ...(m.cells ?? {}), ...(m.implicitCells ?? {}) });
              const agg = computeAggregateDistance(mSum, queryCells, {
                includeReasoningSideChannel: false,
              });
              if (!agg || agg.sharedCells.length < 4) continue;
              if (!bestBare || agg.metrics.hybrid_reg < bestBare.hybridReg) {
                bestBare = {
                  id: m.id,
                  family: m.family,
                  hybridReg: agg.metrics.hybrid_reg,
                  energyReg: agg.metrics.energy_reg,
                };
              }
            }
            if (bestBare) {
              sanityCheck.closestBareApiModelId = bestBare.id;
              sanityCheck.closestBareApiMatchScore = distanceToCompositeColorScore(
                bestBare.energyReg,
                tauEnergy
              );
              if (
                bareAgg.metrics.robust_manifold > 0.32 &&
                bestBare.family !== bareMatch.family &&
                bareAgg.metrics.hybrid_reg - bestBare.hybridReg >= 0.15
              ) {
                sanityCheck.mislabeledWarning =
                  `Enrolled samples diverge strongly from bare-API "${bareMatch.id}" (hybrid_reg=${bareAgg.metrics.hybrid_reg.toFixed(3)}, manifold=${bareAgg.metrics.robust_manifold.toFixed(3)}) and align much closer to "${bestBare.id}" (family ${bestBare.family}, hybrid_reg=${bestBare.hybridReg.toFixed(3)}). Double-check that the subagent model slot truly matched "${bareMatch.id}", or re-run with --force to override.`;
              }
            }
          }
        }

        const force = getBoolFlag(args, "force");
        if (sanityCheck.mislabeledWarning && !force) {
          throw new Error(`Sanity check blocked enrollment: ${sanityCheck.mislabeledWarning}`);
        }

        const saved = saveCustomBaseline(refModel, {
          baselinesFile,
          merge: getBoolFlag(args, "merge"),
        });

        const exportEntryPath = getStringFlag(args, "export-entry");
        let exportEntryAbs: string | undefined;
        if (exportEntryPath) {
          const { isCustom: _drop, ...officialReady } = saved.savedModel;
          exportEntryAbs = writeTextFile(exportEntryPath, JSON.stringify(officialReady, null, 2));
        }

        const summaryPayload = {
          ok: true,
          command: "baseline subagent-enroll",
          id: saved.savedModel.id,
          displayName: saved.savedModel.displayName,
          agentEnrollment: saved.savedModel.agentEnrollment,
          validCount: stampedSamples.filter((s) => s.parsed.status === "valid").length,
          totalSamples: stampedSamples.length,
          cellCount: Object.keys(saved.savedModel.cells).length,
          implicitCellCount: Object.keys(saved.savedModel.implicitCells ?? {}).length,
          sanityCheck,
          filePath: saved.filePath,
          totalCustom: saved.totalCustom,
          ...(exportEntryAbs ? { exportEntryPath: exportEntryAbs } : {}),
        };
        const fullArchive = {
          ...summaryPayload,
          savedModel: saved.savedModel,
          samples: stampedSamples,
        };
        writeJsonOutput(summaryPayload, [], outPath, fullArchive);
        return 0;
      }

      if (sub === "merge-library") {
        const target = getStringFlag(args, "target");
        if (!target) {
          throw new Error(
            "baseline merge-library requires --target <path/to/public/data/reference-library.json>"
          );
        }
        const rawIds = getStringFlag(args, "id");
        const ids = rawIds
          ? rawIds
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        const res = mergeBaselinesIntoOfficialLibrary({
          targetLibraryPath: target,
          baselinesFile,
          ids,
          syncSkillGzPath: getStringFlag(args, "sync-skill-gz"),
          dryRun: getBoolFlag(args, "dry-run"),
        });
        writeJsonOutput({ ok: true, command: "baseline merge-library", ...res }, [], outPath);
        return 0;
      }

      if (sub === "enroll") {
        const baseUrl = getStringFlag(args, "base-url");
        const model = getStringFlag(args, "model");
        const id = getStringFlag(args, "id");
        if (!baseUrl || !model || !id) {
          throw new Error("baseline enroll requires --base-url <url>, --model <id>, and --id <customId>");
        }
        const apiKey = resolveApiKey(args);
        const extraHeaders = parseHeaderFlags(args.multiFlags.header);
        const secrets = collectCliSecrets([apiKey], [extraHeaders]);
        activeSecrets = secrets;
        const protocol = (getStringFlag(args, "protocol") ?? "auto") as ApiProtocol;
        const preset = parsePreset(getStringFlag(args, "preset"), "standard");
        const foldSystem = getBoolFlag(args, "fold-system");
        const concurrency = Math.max(1, Math.min(24, Math.floor(getNumberFlag(args, 6, "concurrency"))));
        const timeoutMs = Math.max(1000, Math.floor(getNumberFlag(args, 45000, "timeout-ms")));
        const promptsBattery = await loadPrompts();

        logProgress(quiet, `Enrolling custom baseline "${id}" from ${model} (${preset})...`);
        const collectRes = await collectProbes({
          target: {
            baseUrl,
            apiKey,
            model,
            protocol,
            extraHeaders,
            ...(foldSystem ? { foldSystemIntoUser: true } : {}),
          },
          preset,
          concurrency,
          timeoutMs,
          promptsBattery,
          transport: "direct",
          signal: controller.signal,
        });

        const refModel = samplesToReferenceModel(collectRes.samples, {
          id,
          displayName: getStringFlag(args, "display-name") ?? id,
          vendor: getStringFlag(args, "vendor") ?? "custom",
          family: getStringFlag(args, "family") ?? "custom",
          aliases: [model],
          isCustom: true,
        });

        const allBaselineCells = [
          ...Object.values(refModel.cells ?? {}),
          ...Object.values(refModel.implicitCells ?? {}),
        ];
        const validCells = allBaselineCells.filter((c) => c.rgb.length > 0).length;
        const qualifiedCells = allBaselineCells.filter((c) => c.rgb.length >= 2).length;
        const totalValidSamples = allBaselineCells.reduce((sum, c) => sum + c.rgb.length, 0);
        if (validCells < 4 || qualifiedCells < 3 || totalValidSamples < 8) {
          throw new Error(
            `Enrollment aborted: collected only ${validCells} valid prompt group(s), ${qualifiedCells} with >= 2 repeats, and ${totalValidSamples} valid color(s) (need at least 4 groups, 3 groups with >= 2 repeats, and 8 valid colors).`
          );
        }

        const saved = saveCustomBaseline(refModel, {
          baselinesFile,
          merge: getBoolFlag(args, "merge"),
        });
        writeJsonOutput(
          {
            ok: true,
            command: "baseline enroll",
            id: saved.savedModel.id,
            protocolUsed: collectRes.protocolUsed,
            validCount: collectRes.validCount,
            totalCalls: collectRes.totalCalls,
            cellCount: Object.keys(saved.savedModel.cells).length,
            implicitCellCount: Object.keys(saved.savedModel.implicitCells ?? {}).length,
            filePath: saved.filePath,
            totalCustom: saved.totalCustom,
          },
          secrets,
          outPath
        );
        return 0;
      }

      throw new Error(
        `Unknown baseline subcommand "${sub}". Expected enroll, subagent-plan, subagent-enroll, merge-library, list, or delete.`
      );
    }

    throw new Error(`Unknown command "${args.command}". Run with --help for usage.`);
  } catch (err) {
    if (interrupted || (err instanceof Error && err.name === "AbortError")) {
      process.stderr.write("[modelprism] Interrupted by signal.\n");
      return 130;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const msg = safeRedactText(rawMsg, activeSecrets);
    process.stderr.write(`[modelprism] Error: ${msg}\n`);
    process.stdout.write(JSON.stringify({ ok: false, error: msg }) + "\n");
    return 1;
  } finally {
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
  }
}

runCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
