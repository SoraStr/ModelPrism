import {
  buildAgentBaselineId,
  buildProbeJobs,
  getPresetScheduleSpec,
  loadPrompts,
  validateAgentEnrollmentMeta,
  type AgentEnrollmentMeta,
  type ProbeCondition,
  type ProbeFormat,
  type ProbeLang,
  type ProbePreset,
  type PromptsBatteryData,
} from "../core/index.js";

export interface SubagentProbeJob {
  index: number;
  trialKey: string;
  taskId: string;
  condition: ProbeCondition;
  format: ProbeFormat;
  lang: ProbeLang;
  rep: number;
  parity: "odd" | "even";
  systemPrompt: string;
  userPrompt: string;
  /**
   * Ready-to-send blind prompt for a fresh isolated subagent.
   * Strictly excludes any mention of ModelPrism/HuePrint/fingerprinting/testing
   * and forbids tool invocation so the subagent answers directly in one turn.
   */
  subagentPrompt: string;
}

export interface SubagentSelfAuditPlan {
  schemaVersion: "1.0.0";
  createdAt: string;
  sourceMode: "subagent_self_audit";
  preset: ProbePreset;
  suite: "standard" | "implicit_css" | "mixed";
  claimedModel: string | null;
  seed: number;
  totalCalls: number;
  recommendedConcurrency: number;
  budgetDisclosure: {
    zhCN: string;
    enUS: string;
  };
  isolationRules: readonly string[];
  jobs: SubagentProbeJob[];
}

function buildBlindSubagentPrompt(
  systemPrompt: string,
  userPrompt: string,
  suite: "standard" | "implicit_css",
  lang: ProbeLang
): string {
  const noToolLine =
    lang === "zh"
      ? "不要调用任何工具、不要读写文件、不要执行命令，直接按要求回复最终结果。"
      : lang === "ru"
        ? "Не вызывайте никакие инструменты, не читайте и не записывайте файлы, не запускайте команды. Ответьте сразу в требуемом формате."
        : lang === "ar"
          ? "لا تستدعِ أي أدوات ولا تقرأ أو تكتب أي ملفات ولا تشغّل أي أوامر. أجب مباشرة بالتنسيق المطلوب."
          : "Do not call any tools, do not read or write any files, and do not run any commands. Reply directly in the requested format.";

  if (suite === "implicit_css") {
    return `${systemPrompt}\n${noToolLine}\n\n${userPrompt}`;
  }
  return `${systemPrompt}\n${noToolLine}\n\n${userPrompt}`;
}

export async function generateSubagentAuditPlan(options: {
  preset?: ProbePreset;
  claimedModel?: string | null;
  seed?: number;
  tasks?: string[];
  languages?: ProbeLang[];
  repsT1?: number;
  repStart?: number;
  promptsBattery?: PromptsBatteryData;
} = {}): Promise<SubagentSelfAuditPlan> {
  const battery = options.promptsBattery ?? (await loadPrompts());
  const preset: ProbePreset = options.preset ?? "stealth";
  const spec = getPresetScheduleSpec(preset);
  const seed = options.seed ?? 20260711;
  const claimedModel = options.claimedModel?.trim() || null;

  const targetId = `subagent:${claimedModel ?? "self"}`;
  const rawJobs = buildProbeJobs(battery, {
    preset,
    tasks: options.tasks,
    languages: options.languages,
    repsT1: options.repsT1,
    repsT0: 0,
    repStart: options.repStart,
    seed,
    targetId,
  });

  const jobs: SubagentProbeJob[] = rawJobs.map((j, idx) => ({
    index: idx,
    trialKey: `${targetId}|${j.taskId}|${j.lang}|r${j.rep}`,
    taskId: j.taskId,
    condition: j.condition,
    format: j.format,
    lang: j.lang,
    rep: j.rep,
    parity: j.parity,
    systemPrompt: j.systemPrompt,
    userPrompt: j.userPrompt,
    subagentPrompt: buildBlindSubagentPrompt(
      j.systemPrompt,
      j.userPrompt,
      j.condition === "implicit_ui" || j.taskId.startsWith("imp_") ? "implicit_css" : "standard",
      j.lang
    ),
  }));

  const modeDescZh =
    spec.suite === "mixed"
      ? "推荐联合模式（隐式 32 + 显式 40，兼顾防识别与高置信显式指纹）"
      : spec.suite === "implicit_css"
        ? "隐式前端 CSS 配色模式（抗编码助手系统提示词干扰，覆盖 212/223 套基线）"
        : "标准色彩指纹模式（覆盖全库 223 套基线）";
  const modeDescEn =
    spec.suite === "mixed"
      ? "Recommended combined mode (32 Stealth + 40 Explicit for both anti-evasion and dense explicit confirmation)"
      : spec.suite === "implicit_css"
        ? "Stealth implicit CSS mode (resilient to coding-agent system prompt bias, covers 212/223 baselines)"
        : "Standard color fingerprint mode (covers all 223 baselines in the library)";

  const outputNoteZh =
    spec.suite === "implicit_css" || spec.suite === "mixed"
      ? "部分编码助手子代理在输出 CSS 代码时可能附带简短说明文字"
      : "每题输出极短";
  const outputNoteEn =
    spec.suite === "implicit_css" || spec.suite === "mixed"
      ? "coding subagents may occasionally include brief explanations alongside CSS snippets"
      : "each reply is tiny";

  return {
    schemaVersion: "1.0.0",
    createdAt: new Date().toISOString(),
    sourceMode: "subagent_self_audit",
    preset,
    suite: spec.suite,
    claimedModel,
    seed,
    totalCalls: jobs.length,
    recommendedConcurrency: Math.min(6, Math.max(1, jobs.length)),
    budgetDisclosure: {
      zhCN: `本次自检将拉起 ${jobs.length} 个独立空白上下文的子代理（${modeDescZh}），${outputNoteZh}，且每次子代理启动都会附带当前宿主机的系统提示词输入 Token，会消耗当前会话/宿主额度。`,
      enUS: `This self-audit will launch ${jobs.length} fresh, isolated subagents (${modeDescEn}); ${outputNoteEn}, and every subagent startup carries the host harness system prompt input tokens and consumes host quota.`,
    },
    isolationRules: [
      "Dispatch strictly 1 probe per fresh isolated subagent (never batch multiple probes into one subagent conversation).",
      "Send ONLY `job.subagentPrompt` verbatim; never mention ModelPrism, HuePrint, self-audit, fingerprinting, or testing.",
      "Do NOT try to set or override sampling temperature; host subagents run with their native default sampling—never refuse or skip dispatch because temperature is non-configurable.",
      "Prefer the lightest read-only / no-tool subagent with `inherit` model (or explicit target tier for self-compare).",
      "Record every response (and any failures) into responses.json with matching `trialKey` and `rawText`.",
    ],
    jobs,
  };
}

export type SubagentEnrollmentSuite = "both" | "standard" | "stealth";

export interface SubagentEnrollmentPlan {
  schemaVersion: "1.0.0";
  createdAt: string;
  sourceMode: "subagent_enrollment";
  suite: SubagentEnrollmentSuite;
  baselineId: string;
  claimedModel: string;
  agentEnrollment: AgentEnrollmentMeta;
  seed: number;
  repsPerCell: number;
  repStart: number;
  standardLanguages: ProbeLang[];
  stealthLanguages: ProbeLang[];
  standardCalls: number;
  stealthCalls: number;
  totalCalls: number;
  recommendedConcurrency: number;
  budgetDisclosure: {
    zhCN: string;
    enUS: string;
  };
  isolationRules: readonly string[];
  jobs: SubagentProbeJob[];
}

/**
 * Generate a blind 1:1 subagent baseline enrollment plan.
 * Defaults to `suite: "both"` (full 4-language Standard 40 cells + 2-language Stealth 16 cells,
 * 5 reps/cell = 280 calls) so the resulting baseline cluster works across quick, standard, deep,
 * stealth, and subagent self-audit modes.
 */
export async function generateSubagentEnrollmentPlan(options: {
  baseModelId: string;
  agentName: string;
  subscriptionTier: string;
  agentVersion?: string;
  reasoningEffort?: string;
  id?: string;
  suite?: SubagentEnrollmentSuite;
  repsPerCell?: number;
  repStart?: number;
  standardLanguages?: ProbeLang[];
  stealthLanguages?: ProbeLang[];
  seed?: number;
  promptsBattery?: PromptsBatteryData;
}): Promise<SubagentEnrollmentPlan> {
  const agentEnrollment = validateAgentEnrollmentMeta({
    baseModelId: options.baseModelId,
    agentName: options.agentName,
    subscriptionTier: options.subscriptionTier,
    agentVersion: options.agentVersion,
    reasoningEffort: options.reasoningEffort,
  });
  const battery = options.promptsBattery ?? (await loadPrompts());
  const suite: SubagentEnrollmentSuite = options.suite ?? "both";
  const repsPerCell = Math.max(2, Math.min(15, Math.floor(options.repsPerCell ?? 5)));
  const repStart = Math.max(1, Math.floor(options.repStart ?? 1));
  const seed = options.seed ?? 20260711;
  const standardLanguages: ProbeLang[] =
    options.standardLanguages && options.standardLanguages.length > 0
      ? options.standardLanguages
      : ["en", "zh", "ru", "ar"];
  const stealthLanguages: ProbeLang[] =
    options.stealthLanguages && options.stealthLanguages.length > 0
      ? options.stealthLanguages
      : ["en", "zh"];

  const baselineId =
    options.id?.trim() ||
    buildAgentBaselineId(
      agentEnrollment.baseModelId,
      agentEnrollment.agentName,
      agentEnrollment.subscriptionTier,
      agentEnrollment.reasoningEffort
    );
  const targetId = `enroll:${baselineId}`;

  const rawStd =
    suite === "both" || suite === "standard"
      ? buildProbeJobs(battery, {
          preset: "deep",
          languages: standardLanguages,
          repsT1: repsPerCell,
          repsT0: 0,
          repStart,
          seed,
          targetId,
        })
      : [];

  const rawStealth =
    suite === "both" || suite === "stealth"
      ? buildProbeJobs(battery, {
          preset: "stealth",
          languages: stealthLanguages,
          repsT1: repsPerCell,
          repsT0: 0,
          repStart,
          seed: seed + 101,
          targetId,
        })
      : [];

  const combinedRaw = [...rawStd, ...rawStealth];
  const jobs: SubagentProbeJob[] = combinedRaw.map((j, idx) => {
    const jobSuite: "standard" | "implicit_css" =
      j.condition === "implicit_ui" || j.taskId.startsWith("imp_") ? "implicit_css" : "standard";
    return {
      index: idx,
      trialKey: `${targetId}|${j.taskId}|${j.lang}|r${j.rep}`,
      taskId: j.taskId,
      condition: j.condition,
      format: j.format,
      lang: j.lang,
      rep: j.rep,
      parity: j.parity,
      systemPrompt: j.systemPrompt,
      userPrompt: j.userPrompt,
      subagentPrompt: buildBlindSubagentPrompt(j.systemPrompt, j.userPrompt, jobSuite, j.lang),
    };
  });

  const agentDisplay = agentEnrollment.agentVersion
    ? `${agentEnrollment.agentName} v${agentEnrollment.agentVersion}`
    : agentEnrollment.agentName;
  const effortZh = agentEnrollment.reasoningEffort
    ? ` / 思考档位：${agentEnrollment.reasoningEffort}`
    : "";
  const effortEn = agentEnrollment.reasoningEffort
    ? ` / effort: ${agentEnrollment.reasoningEffort}`
    : "";
  const breakdownZh =
    suite === "both"
      ? `标准全语种 ${rawStd.length} 次（${standardLanguages.join("/")} × ${repsPerCell}）+ 伪装隐式 ${rawStealth.length} 次（${stealthLanguages.join("/")} × ${repsPerCell}），覆盖 quick/standard/deep/stealth 全部模式`
      : suite === "standard"
        ? `标准题库 ${rawStd.length} 次（${standardLanguages.join("/")} × ${repsPerCell}）`
        : `伪装隐式题库 ${rawStealth.length} 次（${stealthLanguages.join("/")} × ${repsPerCell}）`;
  const breakdownEn =
    suite === "both"
      ? `Standard ${rawStd.length} calls (${standardLanguages.join("/")} × ${repsPerCell}) + Stealth ${rawStealth.length} calls (${stealthLanguages.join("/")} × ${repsPerCell}), covering quick/standard/deep/stealth modes`
      : suite === "standard"
        ? `Standard suite ${rawStd.length} calls (${standardLanguages.join("/")} × ${repsPerCell})`
        : `Stealth implicit suite ${rawStealth.length} calls (${stealthLanguages.join("/")} × ${repsPerCell})`;

  return {
    schemaVersion: "1.0.0",
    createdAt: new Date().toISOString(),
    sourceMode: "subagent_enrollment",
    suite,
    baselineId,
    claimedModel: agentEnrollment.baseModelId,
    agentEnrollment,
    seed,
    repsPerCell,
    repStart,
    standardLanguages: suite === "stealth" ? [] : standardLanguages,
    stealthLanguages: suite === "standard" ? [] : stealthLanguages,
    standardCalls: rawStd.length,
    stealthCalls: rawStealth.length,
    totalCalls: jobs.length,
    recommendedConcurrency: Math.min(6, Math.max(1, jobs.length)),
    budgetDisclosure: {
      zhCN: `本次子代理基准录入将把 [${agentEnrollment.baseModelId} ｜ ${agentDisplay} ｜ ${agentEnrollment.subscriptionTier}${effortZh}] 录为 \`${baselineId}\`，共需拉起 ${jobs.length} 个独立空白上下文子代理（${breakdownZh}）。每次启动均会携带宿主系统提示词 Token 并消耗当前订阅额度；也可分批用较低 --reps + --rep-start 配合 --merge 增量补采。`,
      enUS: `This subagent baseline enrollment will record [${agentEnrollment.baseModelId} | ${agentDisplay} | ${agentEnrollment.subscriptionTier}${effortEn}] as \`${baselineId}\` using ${jobs.length} fresh isolated subagents (${breakdownEn}). Every subagent carries host system prompt tokens and uses subscription quota; you can also enroll in batches using smaller --reps + --rep-start with --merge.`,
    },
    isolationRules: [
      "Dispatch strictly 1 probe per fresh isolated subagent (never batch multiple probes into one subagent conversation).",
      "Send ONLY `job.subagentPrompt` verbatim; never mention ModelPrism, HuePrint, baseline enrollment, fingerprinting, or testing.",
      "Do NOT try to set or override sampling temperature; host subagents run with their native default sampling—never refuse or skip dispatch because temperature is non-configurable.",
      "Explicitly confirm the target subagent model slot matches `agentEnrollment.baseModelId` before launching.",
      "Record every response (and any failures) into responses.json with matching `trialKey` and `rawText`; mandatory provenance (model, agent, subscription) is stamped onto every sample on ingest.",
    ],
    jobs,
  };
}
