import type { Locale, ProbePreset } from "../../core/types.js";
import { APP_VERSION } from "../releaseNotes.js";

export interface WebStrings {
  brandSubtitle: string;
  uiMode: {
    switcherLabel: string;
    easy: string;
    expert: string;
  };
  tabs: {
    check: string;
    compare: string;
    library: string;
  };
  langToggle: string;
  settingsTitle: string;
  check: {
    heroTitle: string;
    heroDesc: string;
    sectionEndpoint: string;
    sectionModel: string;
    sectionSampling: string;
    quickPreset: string;
    demosTitle: string;
    callsUnit: string;
    idleHeadline: string;
    idleSummary: (countLabel: string | null) => string;
    demoLabel: string;
    demoPills: {
      match: string;
      swap: string;
      downgrade: string;
      drift: string;
    };
    providers: {
      openai: string;
      anthropic: string;
      openrouter: string;
      deepseek: string;
      custom: string;
    };
    transportLabel: string;
    transportRelay: string;
    transportDirect: string;
    transportRelayHint: string;
    transportDirectHint: string;
    baseUrlLabel: string;
    baseUrlHint: string;
    baseUrlPlaceholder: string;
    httpLocalNeedsDirect: string;
    httpSwitchToDirect: string;
    httpPublicNeedsRelay: string;
    httpSwitchToRelay: string;
    httpPlaintextNote: string;
    apiKeyLabel: string;
    apiKeyHint: string;
    apiKeyPlaceholder: string;
    showKey: string;
    hideKey: string;
    modelLabel: string;
    modelHint: (countLabel: string) => string;
    modelPlaceholder: string;
    claimedLabel: string;
    rebindAuto: string;
    blindOption: string;
    matchedLibraryBadge: string;
    blindTestBadge: string;
    stealthMissingWarn: (modelId: string) => string;
    deepseekV41FlashVersionWarn: string;
    blindStandardHint: string;
    autoRecheckLabel: string;
    enableThinkingLabel: string;
    foldSystemLabel: string;
    moreOptions: string;
    protocolLabel: string;
    modeLabel: string;
    refModelLabel: string;
    refAutoOption: string;
    accountIdLabel: string;
    accountIdPlaceholder: string;
    customHeadersLabel: string;
    customHeadersAddBtn: string;
    customHeadersClearBtn: string;
    customHeadersNamePlaceholder: string;
    customHeadersValuePlaceholder: string;
    customHeadersRemoveAria: string;
    customHeadersHint: string;
    customHeadersForbiddenWarn: (names: string) => string;
    customHeadersInvalidWarn: (names: string) => string;
    modes: {
      quick: string;
      standard: string;
      deep: string;
      stealth: string;
    };
    startBtn: string;
    stopBtn: string;
    validationUrl: string;
    validationModel: string;
    pongBanner: string;
    pongRetryStealth: string;
    pongRetryFold: string;
    sigPrompt: string;
    sigBtn: string;
    sigStrippedDisabled: string;
    sigChecking: string;
    sigPassed: string;
    sigForged: string;
    sigIgnored: string;
    sigControlRejected: string;
    sigNoBlock: string;
    sigError: string;
  };
  probing: {
    running: string;
    completed: string;
    progressLabel: string;
    validRate: string;
    avgLatency: string;
    estTokens: string;
    expandSwatches: string;
    collapseSwatches: string;
    acqRecovered: string;
    acqInvalid: string;
    acqInFlight: string;
    acqPending: string;
  };
  results: {
    matchScoreLabel: string;
    screeningLabel: string;
    screeningMatch: string;
    referenceMatch: string;
    scoreScope: string;
    routingChangeNotice: string;
    limitedCoverage: string;
    scoreBaseLabel: string;
    similarityScoreLabel: string;
    stage2Btn: (extraCalls: number) => string;
    stage2IndependentBtn: (extraCalls: number) => string;
    stage2AppendBtn: (extraCalls: number) => string;
    stage2DemoAppendBtn: (extraCalls: number) => string;
    stage2DemoIndependentBtn: (extraCalls: number) => string;
    saveBaselineBtn: string;
    savedBaselineDone: string;
    saveBaselineOverwriteConfirm: (id: string) => string;
    exportBtn: string;
    subtabs: {
      overview: string;
      colorSpace: string;
      insights: string;
    };
    overlayLabel: string;
    overlayClaimed: (id: string) => string;
    overlayTop1: (id: string) => string;
    dnaTitle: string;
    dnaSubtitle: string;
    dnaRefCol: string;
    dnaQueryCol: string;
    dnaProbeCol: string;
    dnaClosenessCol: string;
    closenessMatch: string;
    closenessNear: string;
    closenessFar: string;
    cubeTitle: string;
    cubeSubtitle: string;
    cubeAllProbes: string;
    cubeResetView: string;
    cubePresets: {
      iso: string;
      rg: string;
      bg: string;
      rb: string;
    };
    cubeLegendRef: string;
    cubeLegendQuery: string;
    cubeLegendDrift: string;
    cubeDragHint: string;
    gaugeTitle: string;
    gaugeSubtitle: string;
    gaugeLeftHint: string;
    gaugeRightHint: (maxVal: string) => string;
    gaugeCutoff: string;
    gaugeSafe: string;
    gaugeBorderline: string;
    gaugeMismatch: string;
    rankingTitle: string;
    rankingSubtitle: (countLabel: string) => string;
    rankingClickHint: string;
    tagClaimed: string;
    tagClosest: string;
    tagTentative: string;
    tagSameFamily: string;
    tagSameModelVariant: string;
    tagQuantTwin: string;
    tagAgentBaseline: string;
    alignedCellsLabel: (aligned: number, shared: number) => string;
    alignedCellsHint: (aligned: number, shared: number) => string;
    techSummary: string;
    permPValue: string;
    permPNote: string;
    tableHeaders: {
      side: string;
      probe: string;
      format: string;
      temp: string;
      valid: string;
      hex: string;
      latency: string;
      status: string;
    };
    noSamples: string;
    belowTau: string;
    nearTau: string;
    aboveTau: string;
    partialWarn: (valid: number, total: number) => string;
  };
  compare: {
    heroTitle: string;
    heroDesc: string;
    sideALabel: string;
    sideBLabel: string;
    swapSides: string;
    startBtn: string;
    stopBtn: string;
    sideAProgress: string;
    sideBProgress: string;
    dnaTitle: string;
    dnaSubtitle: string;
    cubeSubtitle: string;
    permLabel: string;
    samplingTitle: string;
    compareModeLabel: string;
    compareModeSameGateway: string;
    compareModeSameGatewayHint: string;
    compareModeCrossProvider: string;
    compareModeCrossProviderHint: string;
    deepTitle: string;
    crossSigPrompt: string;
    crossSigBtn: string;
    crossSigChecking: string;
  };
  library: {
    heroTitle: string;
    heroDesc: string;
    searchPlaceholder: string;
    enrollBtn: string;
    allVendors: string;
    otherVendors: string;
    myBaselines: string;
    newModels: string;
    stealthOnly: string;
    sortLabel: string;
    sortName: string;
    sortCells: string;
    sortPoints: string;
    cellsUnit: string;
    pointsUnit: string;
    customBadge: string;
    canaryBadge: string;
    dualThinkingBadge: string;
    emptyState: string;
    inspectorTitle: string;
    inspectorVariantLabel: string;
    inspectorSwatches: string;
    inspectorProbes: string;
    inspectorStandardTab: string;
    inspectorStealthTab: string;
    inspectorVerifyBtn: string;
    inspectorDelete: string;
    inspectorDeleteConfirm: string;
    inspectorDeleteCancel: string;
    enrollTitle: string;
    enrollDesc: string;
    enrollIdLabel: string;
    enrollDisplayNameLabel: string;
    enrollVendorLabel: string;
    enrollFamilyLabel: string;
    enrollSubmitBtn: string;
    legendSwatches: string;
    legendCounts: string;
    resetFilters: string;
    enrollIdInvalid: string;
  };
  settings: {
    appearanceLabel: string;
    appearanceSystem: string;
    appearanceLight: string;
    appearanceDark: string;
    languageLabel: string;
    concurrencyLabel: string;
    concurrencyHint: string;
    privacyTitle: string;
    privacyDesc: string;
    customBaselinesLabel: (count: number) => string;
    clearBaselinesBtn: string;
    clearBaselinesConfirm: string;
    cliHint: string;
    aboutTitle: string;
    aboutAuthor: string;
    aboutDoi: string;
    aboutLicense: string;
    aboutVersion: string;
    aboutOriginRepo: string;
    aboutDocs: string;
    aboutCredit: string;
    aboutCoffeeLabel: string;
    aboutCoffeeAlt: string;
    closeBtn: string;
    aboutProductName: string;
    labelsLabel: string;
    labelsHint: string;
    labelsHover: string;
    labelsAlways: string;
    densityLabel: string;
    densityComfy: string;
    densityCompact: string;
    colorbarLabel: string;
    colorbarHint: string;
    colorbarOn: string;
    colorbarOff: string;
  };
  whatsNew: {
    title: (version: string) => string;
    historyLabel: (versions: string) => string;
    gotIt: string;
    releaseNotesBtn: string;
    closeEsc: string;
    kindLabels: {
      new: string;
      fix: string;
      improve: string;
    };
  };
  easy: {
    hero: {
      eyebrow: string;
      // [0] plain, [1] spectrum-underlined, [2] tail (may be "")
      title: readonly [string, string, string];
      sub: string;
      factKey: string;
      factLocal: string;
      factLibrary: (countLabel: string) => string;
    };
    steps: {
      target: string;
      suspicions: string;
      models: string;
      run: string;
    };
    navBack: string;
    navNext: string;
    step1Title: string;
    step1Subtitle: string;
    scenarios: {
      third_party_relay: { title: string; desc: string };
      official_cloud: { title: string; desc: string };
      compare_two: { title: string; desc: string };
    };
    demoEntryLabel: string;
    demoEntryHint: string;
    step2Title: string;
    step2Subtitle: string;
    step2CompareSubtitle: string;
    step2MinOneHint: string;
    singleSuspicions: {
      cheap_swap: { title: string; desc: string; note: string };
      mixed_routing: { title: string; desc: string };
      prompt_injection: { title: string; desc: string };
      cache_replay: { title: string; desc: string };
      billing_overhead: { title: string; desc: string };
      unsure: { title: string; desc: string };
    };
    compareSuspicions: {
      different_weights: { title: string; desc: string };
      silent_drift: { title: string; desc: string };
      stealth_evasion: { title: string; desc: string };
    };
    step3Title: string;
    step3Subtitle: string;
    step3CompareSubtitle: string;
    fetchModelsBtn: string;
    fetchingModels: string;
    fetchFailedTitle: string;
    onlyLibraryToggle: string;
    pickTop3Btn: string;
    searchModelsPlaceholder: string;
    manualAddLabel: string;
    manualAddPlaceholder: string;
    manualAddBtn: string;
    fallbackPillsLabel: string;
    selectedModelsCount: (count: number, max: number) => string;
    maxModelsWarning: (max: number) => string;
    upgradeDeepToggle: string;
    upgradeDeepHint: string;
    tierLibraryStealth: string;
    tierLibraryStandard: string;
    tierBlind: string;
    stealthSkippedBadge: string;
    budgetSummary: (models: number, calls: number) => string;
    budgetSelectPrompt: string;
    startCheckBtn: string;
    compareSideATitle: string;
    compareSideBTitle: string;
    compareFetchDropdown: string;
    compareSameModelHint: string;
    presetLabels: Record<ProbePreset, string>;
    compareBudgetSummary: (rounds: string, calls: number) => string;
    compareNeedUrl: string;
    compareStartBlocked: (
      needAUrl: boolean,
      needAModel: boolean,
      needBUrl: boolean
    ) => string;
    emptyFieldTag: string;
    step4Title: string;
    runningQueueProgress: (current: number, total: number, modelId: string, roundLabel: string) => string;
    runningCompareProgress: (roundLabel: string) => string;
    roundStandardLabel: string;
    roundStealthLabel: string;
    abortBtn: string;
    abortedNotice: string;
    abortedEmptyNotice: string;
    reportTitle: string;
    checklistTitle: string;
    accessNotesTitle: string;
    modelsSectionTitle: string;
    expandEvidenceBtn: string;
    collapseEvidenceBtn: string;
    openInExpertBtn: string;
    openStandardInExpertBtn: string;
    openStealthInExpertBtn: string;
    retryModelBtn: string;
    exportSiteJsonBtn: string;
    restartBtn: string;
    scoreCompositeLabel: string;
    scoreStandardLabel: string;
    scoreStealthLabel: string;
    statusLabels: {
      verified_match: string;
      base_match_with_prompt_offset: string;
      suspected_anti_probe: string;
      mismatch_confirmed: string;
      mismatch_unattributed: string;
      blind_completed: string;
      insufficient_data: string;
      failed: string;
    };
    checkingClearLabel: string;
    checkStatusLabels: {
      clear: string;
      signal: string;
      confirmed: string;
      note: string;
      inconclusive: string;
    };
    coverIndexLabel: string;
    sigClaimed: string;
    sigMeasured: string;
    sigClosest: string;
    sigThisRun: string;
  };
  common: {
    close: string;
    loading: string;
    errorPrefix: string;
    selectSearchPlaceholder: string;
    selectNoMatch: string;
    aborted: string;
    colophon: string;
  };
}

const ZH_CN: WebStrings = {
  brandSubtitle: "基于色彩偏好的模型检测工具",
  uiMode: {
    switcherLabel: "界面模式",
    easy: "简易模式",
    expert: "专业模式",
  },
  tabs: {
    check: "检测",
    compare: "对比",
    library: "模型库",
  },
  langToggle: "中 / EN",
  settingsTitle: "设置",
  check: {
    heroTitle: "检测接口背后的真实模型",
    heroDesc: "发送色彩选择题并与参考样本比对，识别模型替换、降级与漂移。",
    sectionEndpoint: "接口",
    sectionModel: "模型",
    sectionSampling: "强度",
    quickPreset: "常用接口",
    demosTitle: "体验演示",
    callsUnit: "题",
    idleHeadline: "填写接口信息开始检测，或先点左侧体验演示",
    idleSummary: () =>
      "棱镜会向接口发送轻量色彩测试题，并与模型库参考样本比对，快速判断是否为真实模型。",
    demoLabel: "演示",
    demoPills: {
      match: "一致 GPT-4o",
      swap: "偷换 Claude → DeepSeek",
      downgrade: "降级 Sonnet → Haiku",
      drift: "偏差 GPT-4.1",
    },
    providers: {
      openai: "OpenAI",
      anthropic: "Anthropic",
      openrouter: "OpenRouter",
      deepseek: "DeepSeek",
      custom: "自定义",
    },
    transportLabel: "请求线路",
    transportRelay: "中转请求",
    transportDirect: "本地直连",
    transportRelayHint: "防跨域拦截，仅转发请求、不存密钥",
    transportDirectHint: "浏览器直连目标接口，不经过本站",
    baseUrlLabel: "接口地址",
    baseUrlHint: "支持 http:// 与 https://（OpenAI / Anthropic 或兼容中转地址）",
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
    httpLocalNeedsDirect: "检测到本机或局域网地址，云端中转无法访问。",
    httpSwitchToDirect: "切换为本地直连",
    httpPublicNeedsRelay: "当前页面为 HTTPS，浏览器会拦截公网 HTTP 直连。",
    httpSwitchToRelay: "切换为中转请求",
    httpPlaintextNote: "当前使用明文 HTTP 连接，请确认接口环境可信。",
    apiKeyLabel: "API Key",
    apiKeyHint: "",
    apiKeyPlaceholder: "sk-...",
    showKey: "显示密钥",
    hideKey: "隐藏密钥",
    modelLabel: "模型名称",
    modelHint: (countLabel) => `自动匹配模型库中的 ${countLabel} 个参考样本`,
    modelPlaceholder: "如 gpt-6.2-astra 或 claude-sonnet-5",
    claimedLabel: "对照模型",
    rebindAuto: "恢复自动匹配",
    blindOption: "未收录（全库盲测）",
    matchedLibraryBadge: "已收录",
    blindTestBadge: "未收录，将与全库比对",
    stealthMissingWarn: (modelId) =>
      `${modelId} 暂无伪装参考样本，请改用标准或深度模式。`,
    deepseekV41FlashVersionWarn:
      "注意：DeepSeek V4.1 Flash 有多个日期快照版本（含原版、1017、1214），由于后训练，指纹并不相同，请核对后继续",
    blindStandardHint:
      "未知型号盲测建议使用标准模式（60 题），快速模式误指向其他候选的概率更高。",
    autoRecheckLabel: "拿不准时自动加测",
    enableThinkingLabel: "思考（Adaptive 强制最高档）",
    foldSystemLabel: "换种问法（防接口拦截）",
    moreOptions: "高级选项",
    protocolLabel: "接口协议",
    modeLabel: "测试强度",
    refModelLabel: "对照模型",
    refAutoOption: "自动匹配",
    accountIdLabel: "Cloudflare Account ID",
    accountIdPlaceholder: "仅 Cloudflare 接口需要",
    customHeadersLabel: "自定义请求头",
    customHeadersAddBtn: "+ 添加请求头",
    customHeadersClearBtn: "清空",
    customHeadersNamePlaceholder: "请求头名称",
    customHeadersValuePlaceholder: "值",
    customHeadersRemoveAria: "删除此请求头",
    customHeadersHint: "可选，支持直接粘贴多行 Name: Value 或 JSON；本地直连受浏览器 CORS 限制，自定义 User-Agent 等建议使用中转请求。",
    customHeadersForbiddenWarn: (names) => `以下受保护请求头不会被发送：${names}`,
    customHeadersInvalidWarn: (names) => `请求头名称格式无效（仅支持英文、数字与常见符号）：${names}`,
    modes: {
      quick: "快速（30 题）",
      standard: "标准（60 题）",
      deep: "深度（120 题）",
      stealth: "伪装（32 题）",
    },
    startBtn: "开始检测",
    stopBtn: "停止检测",
    validationUrl: "请输入以 http:// 或 https:// 开头的接口地址。",
    validationModel: "请输入要检测的模型名称。",
    pongBanner: "接口拦截了测试题，可换伪装模式或换种问法重测。",
    pongRetryStealth: "伪装模式重测",
    pongRetryFold: "换种问法重测",
    sigPrompt: "查看本次采样返回的 Claude 思考签名 Protobuf 头部 f 值分布。",
    sigBtn: "Claude 官方签名验证",
    sigStrippedDisabled: "该接口签名被剥离，无法执行。",
    sigChecking: "验证中…",
    sigPassed: "思考签名自检通过：原样签名被接受（200），1-bit 篡改被严格拒收（400）。单端自检无法排除中转自签自验，确认官方同源请用官方端跨端互验。",
    sigForged: "疑似伪造签名：返回的签名格式并非官方生成。",
    sigIgnored: "中转跳过验签：修改签名后接口仍放行，未执行严格校验。",
    sigControlRejected: "对照组未通过：接口连自身原样思考块回传也拒收，不支持多轮思考签名校验。",
    sigNoBlock: "本次未返回思考签名，无法验证。",
    sigError: "签名验证失败：",
  },
  probing: {
    running: "正在检测…",
    completed: "检测完成",
    progressLabel: "进度",
    validRate: "有效率",
    avgLatency: "平均耗时",
    estTokens: "Token 用量",
    expandSwatches: "展开色块",
    collapseSwatches: "收起色块",
    acqRecovered: "已收",
    acqInvalid: "无效",
    acqInFlight: "请求中",
    acqPending: "等待",
  },
  results: {
    matchScoreLabel: "综合匹配度",
    screeningLabel: "初筛",
    screeningMatch: "初筛一致",
    referenceMatch: "与参考相符",
    scoreScope: "相近型号也可能拿到高分",
    routingChangeNotice:
      "回答与参考样本相符，但这次请求的处理方式可能有变化。仅凭这一点无法判断是否换了模型。若回答质量也时好时坏，可以换个时间再测。",
    limitedCoverage: "可比题组有限",
    scoreBaseLabel: "色彩基底",
    similarityScoreLabel: "综合相似度",
    stage2Btn: (extraCalls) => `加测复核 (+${extraCalls} 题)`,
    stage2IndependentBtn: (extraCalls) => `独立复核 (+${extraCalls} 题)`,
    stage2AppendBtn: (extraCalls) => `追加采样 (+${extraCalls} 题)`,
    stage2DemoAppendBtn: (extraCalls) => `回放追加 ${extraCalls} 题`,
    stage2DemoIndependentBtn: (extraCalls) => `回放独立复核 (+${extraCalls} 题)`,
    saveBaselineBtn: "存为我的样本",
    savedBaselineDone: "已存入我的样本",
    saveBaselineOverwriteConfirm: (id) =>
      `将本次结果保存到本浏览器的「我的样本」（名称：${id}，若与内置模型同名将本地覆盖）。可修改名称：`,
    exportBtn: "导出报告",
    subtabs: {
      overview: "结论与对照",
      colorSpace: "3D 色彩空间",
      insights: "原始记录与指标",
    },
    overlayLabel: "叠加对象",
    overlayClaimed: (id) => `对照样本 ${id}`,
    overlayTop1: (id) => `最接近 ${id}`,
    dnaTitle: "逐题颜色对照",
    dnaSubtitle: "点击任一行可在 3D 空间单独查看该题分布。",
    dnaProbeCol: "题目",
    dnaRefCol: "对照样本",
    dnaQueryCol: "本次实测",
    dnaClosenessCol: "能量距离",
    closenessMatch: "吻合",
    closenessNear: "微偏",
    closenessFar: "偏离",
    cubeTitle: "3D 色彩空间",
    cubeSubtitle: "拖拽旋转视角，悬停查看色值",
    cubeAllProbes: "全部题目",
    cubeResetView: "重置视角",
    cubePresets: {
      iso: "立体",
      rg: "RG",
      bg: "BG",
      rb: "RB",
    },
    cubeLegendRef: "对照样本",
    cubeLegendQuery: "本次实测",
    cubeLegendDrift: "偏移方向",
    cubeDragHint: "拖拽或方向键旋转  悬停看色值",
    gaugeTitle: "距离标尺",
    gaugeSubtitle: "数值越小越接近，竖线为判定阈值 τ",
    gaugeLeftHint: "0.00 接近",
    gaugeRightHint: (maxVal) => `${maxVal}+ 偏离`,
    gaugeCutoff: "阈值 τ",
    gaugeSafe: "一致",
    gaugeBorderline: "临界",
    gaugeMismatch: "偏离",
    rankingTitle: "最接近模型 Top-5",
    rankingSubtitle: (countLabel) => `共比对 ${countLabel} 个模型，点击可查看样本详情`,
    rankingClickHint: "点击查看样本详情",
    tagClaimed: "对照",
    tagClosest: "最接近",
    tagTentative: "待复核",
    tagSameFamily: "同系列",
    tagSameModelVariant: "同模型变体",
    tagQuantTwin: "同源量化",
    tagAgentBaseline: "Agent 封装",
    alignedCellsLabel: (aligned, shared) => `${aligned}/${shared} 格贴合`,
    alignedCellsHint: (aligned, shared) =>
      `逐题比对：${shared} 个有效题格中有 ${aligned} 格落在单格贴合阈值内`,
    techSummary: "详细指标与原始记录",
    permPValue: "置换检验 p 值",
    permPNote: "提示：跨中转线路时 p 值可能偏小，同线路对比最敏感。",
    tableHeaders: {
      side: "接口",
      probe: "题目",
      format: "格式",
      temp: "温度",
      valid: "回答",
      hex: "颜色",
      latency: "耗时",
      status: "状态",
    },
    noSamples: "暂无记录",
    belowTau: "低于阈值 τ",
    nearTau: "接近阈值 τ",
    aboveTau: "高于阈值 τ",
    partialWarn: (valid, total) => `有效回答仅 ${valid} / ${total}，建议加测复核`,
  },
  compare: {
    heroTitle: "双接口对比",
    heroDesc: "同时测试两个接口，比较背后是否为同一个模型。",
    sideALabel: "接口 A（参照）",
    sideBLabel: "接口 B（待测）",
    swapSides: "互换 A / B",
    startBtn: "开始对比",
    stopBtn: "停止对比",
    sideAProgress: "接口 A",
    sideBProgress: "接口 B",
    dnaTitle: "接口 A / B 逐题颜色对照",
    dnaSubtitle: "点击任一行可在 3D 空间单独查看。",
    cubeSubtitle: "叠加查看接口 A（圆点）与接口 B（菱形）的色彩分布",
    permLabel: "双端置换检验 p 值",
    samplingTitle: "测试设置",
    compareModeLabel: "对比场景",
    compareModeSameGateway: "同网关前后复查",
    compareModeSameGatewayHint: "同一接入点前后复查或同渠道对比（使用能量距离与精确色号）",
    compareModeCrossProvider: "跨供应商同模型对照",
    compareModeCrossProviderHint: "同一模型在不同供应商或推理栈之间对照（使用 S2 校准的混合距离）",
    deepTitle: "详细视图",
    crossSigPrompt: "可验证两个 Claude 接口是否共用同一套官方签名体系。",
    crossSigBtn: "双端官方签名互验",
    crossSigChecking: "互验中…",
  },
  library: {
    heroTitle: "模型库",
    heroDesc: "查看内置模型的代表颜色与样本详情，或添加你自己的接口样本。",
    searchPlaceholder: "搜索模型名或厂商，如 gpt / claude / deepseek…",
    enrollBtn: "+ 添加样本",
    allVendors: "全部",
    otherVendors: "其他厂商",
    myBaselines: "我的样本",
    newModels: "新上线模型",
    stealthOnly: "仅看支持伪装",
    sortLabel: "排序",
    sortName: "按名称",
    sortCells: "按题组数",
    sortPoints: "按样本量",
    cellsUnit: "题组",
    pointsUnit: "样本",
    customBadge: "我的样本",
    canaryBadge: "支持伪装",
    dualThinkingBadge: "含思考样本",
    emptyState: "没有找到匹配的模型。",
    inspectorTitle: "模型样本详情",
    inspectorVariantLabel: "基准来源",
    inspectorSwatches: "光谱指纹",
    inspectorProbes: "各题颜色分布",
    inspectorStandardTab: "常规样本",
    inspectorStealthTab: "伪装样本",
    inspectorVerifyBtn: "用它去检测",
    inspectorDelete: "删除我的样本",
    inspectorDeleteConfirm: "确认删除？",
    inspectorDeleteCancel: "取消",
    enrollTitle: "添加我的样本",
    enrollDesc: "对指定接口做一轮完整测试，并将结果保存在当前浏览器本地（不保存 API Key）。",
    enrollIdLabel: "样本标识（唯一）",
    enrollDisplayNameLabel: "显示名称",
    enrollVendorLabel: "厂商 / 分类",
    enrollFamilyLabel: "所属系列",
    enrollSubmitBtn: "开始采集并保存",
    legendSwatches: "光谱指纹带",
    legendCounts: "题组数 / 样本量",
    resetFilters: "清除筛选",
    enrollIdInvalid: "请填写样本标识",
  },
  settings: {
    appearanceLabel: "外观主题",
    appearanceSystem: "跟随系统",
    appearanceLight: "浅色",
    appearanceDark: "深色",
    languageLabel: "界面语言",
    concurrencyLabel: "同时请求数",
    concurrencyHint: "1–12，推荐 6",
    privacyTitle: "隐私与本地数据",
    privacyDesc:
      "API Key 只留在当前页面内存，不保存也不写日志。「中转请求」仅无状态转发，「本地直连」不经过本站；所有比对计算都在浏览器本地完成。",
    customBaselinesLabel: (count) => `本浏览器已存样本：${count} 个`,
    clearBaselinesBtn: "清空我的样本",
    clearBaselinesConfirm: "确认清空本浏览器保存的全部样本？",
    cliHint: "如需在命令行离线运行：",
    aboutTitle: "关于影色舞 HuePrint",
    aboutAuthor: "工具及论文作者: 琦拉铃 (kirarin@kirarin.dev)",
    aboutDoi: "影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930",
    aboutLicense: "本工具采用 MIT 协议。",
    aboutVersion: `当前版本: v${APP_VERSION}`,
    aboutOriginRepo: "项目仓库：SoraStr/ModelPrism",
    aboutDocs: "文档站：docs.modelprism.ink",
    aboutCredit: "ModelTrace 制作组在此感谢该方法原作者 Kirarin。",
    aboutCoffeeLabel: "如果觉得好用，给作者买杯咖啡？",
    aboutCoffeeAlt: "琦拉铃的赞赏码",
    closeBtn: "完成",
    aboutProductName: "棱镜 ModelPrism",
    labelsLabel: "色值文字",
    labelsHint: "色块下方的 #RRGGBB 代码",
    labelsHover: "悬停显示",
    labelsAlways: "始终显示",
    densityLabel: "界面间距",
    densityComfy: "舒适",
    densityCompact: "紧凑",
    colorbarLabel: "顶部色条",
    colorbarHint: "在页面顶端展示本次测出的颜色",
    colorbarOn: "开",
    colorbarOff: "关",
  },
  whatsNew: {
    title: (version) => `v${version} 更新内容`,
    historyLabel: (versions) => `查看历史版本（${versions}）`,
    gotIt: "知道了",
    releaseNotesBtn: "更新内容",
    closeEsc: "关闭 (Esc)",
    kindLabels: {
      new: "新增",
      fix: "修复",
      improve: "优化",
    },
  },
  easy: {
    hero: {
      eyebrow: "ModelPrism Skill Preview 已上线，欢迎试用！",
      title: ["你所用的模型是它", "「自己」", "吗？"],
      sub: "棱镜通过几十道轻量色彩选择题，将接口的回答折射成色彩光谱，并与内置参考样本逐一比对，快速识别偷换、降级与混流。",
      factKey: "API Key 仅留在当前页面",
      factLocal: "比对全在浏览器本地完成",
      factLibrary: (countLabel) => `内置 ${countLabel} 个模型参考样本`,
    },
    steps: {
      target: "选场景",
      suspicions: "选疑点",
      models: "选模型",
      run: "看报告",
    },
    navBack: "上一步",
    navNext: "下一步",
    step1Title: "你想检测哪种接口？",
    step1Subtitle: "选择来源，系统会自动匹配合适的连接与测试方式。",
    scenarios: {
      third_party_relay: {
        title: "第三方中转 / 聚合 API",
        desc: "商业中转站、OneAPI / NewAPI / Sub2API 或各类聚合接口。",
      },
      official_cloud: {
        title: "官方或云厂商 API",
        desc: "OpenAI、Anthropic、OpenRouter、DeepSeek 或自建云接口。",
      },
      compare_two: {
        title: "对比两个接口",
        desc: "对比官方与中转、不同渠道分组，或版本更新前后。",
      },
    },
    demoEntryLabel: "没有 Key？先体验演示",
    demoEntryHint: "",
    step2Title: "你遇到了什么问题？",
    step2Subtitle: "可多选，系统会自动安排对应的测试组合。",
    step2CompareSubtitle: "可多选，决定对比的深度与是否加测伪装题。",
    step2MinOneHint: "请至少选择一项。",
    singleSuspicions: {
      cheap_swap: {
        title: "价格异常便宜，或感觉答得不如平时",
        desc: "怀疑高价主力模型被偷换或降级成了便宜模型。",
        note: "注：本检测用于识别底层模型是否被替换，无法测出同一模型被调低“思考预算 / reasoning_effort”档位。",
      },
      mixed_routing: {
        title: "回答质量时好时坏",
        desc: "怀疑接口背后混用了多个不同渠道。",
      },
      prompt_injection: {
        title: "回复风格怪异，或输入 Token 莫名偏高",
        desc: "怀疑接口悄悄加了系统提示词，或专门应付测试题。",
      },
      cache_replay: {
        title: "响应快得反常，或回答死板重复",
        desc: "怀疑接口返回了固定缓存，或锁死了随机性。",
      },
      billing_overhead: {
        title: "输出很短，但 Token 账单偏高",
        desc: "怀疑存在未显示的思考消耗或额外输出开销。",
      },
      unsure: {
        title: "不确定哪里异常，先全面测一下",
        desc: "用标准题库做一次常规全面检测。",
      },
    },
    compareSuspicions: {
      different_weights: {
        title: "怀疑两边不是同一个模型",
        desc: "直接对比两个接口的核心色彩分布。",
      },
      silent_drift: {
        title: "怀疑悄悄换了版本或中转线路",
        desc: "加量测试，捕捉较细微的行为偏差。",
      },
      stealth_evasion: {
        title: "怀疑一侧加了系统提示词或专门应付测试",
        desc: "追加伪装测试，排除提示词干扰。",
      },
    },
    step3Title: "选择要检测的模型",
    step3Subtitle: "填写接口地址和 Key，拉取列表或手动添加（最多 6 个）。",
    step3CompareSubtitle: "填写两个接口的地址、Key 和模型名称。",
    fetchModelsBtn: "拉取模型列表",
    fetchingModels: "拉取中…",
    fetchFailedTitle: "无法自动拉取模型列表，请手动添加或在下方快选：",
    onlyLibraryToggle: "只看模型库已收录",
    pickTop3Btn: "自动挑 3 个主力",
    searchModelsPlaceholder: "搜索模型名…",
    manualAddLabel: "手动添加模型（逗号或换行分隔）",
    manualAddPlaceholder: "如 gpt-6-luna, claude-opus-5.5, deepseek-v3.2",
    manualAddBtn: "添加",
    fallbackPillsLabel: "常见模型快选：",
    selectedModelsCount: (count, max) => `已选 ${count} / ${max}`,
    maxModelsWarning: (max) => `单次最多检测 ${max} 个模型，避免触发接口限流。`,
    upgradeDeepToggle: "升级为深度测试（120 题）",
    upgradeDeepHint: "单模型可选，适合复查细微差异。",
    tierLibraryStealth: "已收录 / 支持伪装",
    tierLibraryStandard: "已收录 / 仅常规",
    tierBlind: "未收录 / 盲测",
    stealthSkippedBadge: "部分模型暂无伪装样本，已自动跳过伪装轮并结合用量检测。",
    budgetSummary: (models, calls) => `已选 ${models} 个模型，预计发送 ${calls} 题`,
    budgetSelectPrompt: "请先选择或添加至少 1 个模型。",
    startCheckBtn: "开始检测",
    compareSideATitle: "接口 A（参照）",
    compareSideBTitle: "接口 B（待测）",
    compareFetchDropdown: "从列表选择",
    compareSameModelHint: "接口 B 模型留空时，默认与接口 A 相同。",
    presetLabels: {
      recommended: "混合实验（隐式32+显式40）",
      recommended_stage2: "混合实验加测",
      quick: "快速",
      standard: "标准",
      deep: "深度",
      stealth: "伪装",
      stage2: "追加采样",
      stage2_confirm: "独立复核",
      stealth_stage2: "伪装加测",
      standard_stage2: "标准加测",
      deep_stage2: "深度加测",
    },
    compareBudgetSummary: (rounds, calls) => `${rounds}，预计共发送 ${calls} 题`,
    compareNeedUrl: "请先填写接口地址。",
    compareStartBlocked: (needAUrl, needAModel, needBUrl) => {
      const missing = [
        needAUrl && "接口 A 地址",
        needAModel && "接口 A 模型",
        needBUrl && "接口 B 地址",
      ].filter(Boolean);
      return `请先填写：${missing.join("、")}。`;
    },
    emptyFieldTag: "必填",
    step4Title: "检测报告",
    runningQueueProgress: (current, total, modelId, roundLabel) =>
      `正在检测 ${current} / ${total}：${modelId}（${roundLabel}）`,
    runningCompareProgress: (roundLabel) => `正在对比两个接口（${roundLabel}）`,
    roundStandardLabel: "常规测试",
    roundStealthLabel: "伪装测试",
    abortBtn: "停止检测",
    abortedNotice: "已停止剩余检测，下方保留已完成的结果。",
    abortedEmptyNotice: "已停止，暂无完成结果。可返回上一步重试。",
    reportTitle: "检测报告",
    checklistTitle: "疑点核对结果",
    accessNotesTitle: "接口附加现象",
    modelsSectionTitle: "各模型详情",
    expandEvidenceBtn: "展开 Top-5",
    collapseEvidenceBtn: "收起 Top-5",
    openInExpertBtn: "在专业模式查看",
    openStandardInExpertBtn: "专业模式看常规",
    openStealthInExpertBtn: "专业模式看伪装",
    retryModelBtn: "重试",
    exportSiteJsonBtn: "导出完整 JSON",
    restartBtn: "重新检测",
    scoreCompositeLabel: "综合",
    scoreStandardLabel: "常规分",
    scoreStealthLabel: "隐蔽分",
    statusLabels: {
      verified_match: "与参考相符",
      base_match_with_prompt_offset: "伪装一致，常规有偏移",
      suspected_anti_probe: "疑似反侦察",
      mismatch_confirmed: "模型不符",
      mismatch_unattributed: "异常且未归因",
      blind_completed: "盲测完成",
      insufficient_data: "样本不足",
      failed: "检测失败",
    },
    checkingClearLabel: "检测中",
    checkStatusLabels: {
      clear: "未发现异常",
      signal: "存在迹象",
      confirmed: "检出异常",
      note: "说明",
      inconclusive: "无法判断",
    },
    coverIndexLabel: "模型结果目录",
    sigClaimed: "对照样本",
    sigMeasured: "本次实测",
    sigClosest: "最接近",
    sigThisRun: "本次结果",
  },
  common: {
    close: "关闭",
    loading: "加载中…",
    errorPrefix: "出错：",
    selectSearchPlaceholder: "搜索…",
    selectNoMatch: "无匹配项",
    aborted: "已停止检测。",
    colophon: "棱镜 ModelPrism 基于影色舞 HuePrint 色彩指纹方法构建，开源 MIT 协议。",
  },
};

const EN_US: WebStrings = {
  brandSubtitle: "Color-fingerprint model verification tool",
  uiMode: {
    switcherLabel: "Mode",
    easy: "Easy",
    expert: "Expert",
  },
  tabs: {
    check: "Check",
    compare: "Compare",
    library: "Library",
  },
  langToggle: "中 / EN",
  settingsTitle: "Settings",
  check: {
    heroTitle: "Check what's behind your API",
    heroDesc: "Send color prompts and compare against built-in references to spot swaps, downgrades, and drift.",
    sectionEndpoint: "Endpoint",
    sectionModel: "Model",
    sectionSampling: "Depth",
    quickPreset: "Presets",
    demosTitle: "Try Demo",
    callsUnit: "calls",
    idleHeadline: "Enter your API details to check, or try an offline demo",
    idleSummary: () =>
      "ModelPrism sends compact color prompts and compares the replies against built-in references.",
    demoLabel: "Demo",
    demoPills: {
      match: "Match GPT-4o",
      swap: "Swap Claude → DeepSeek",
      downgrade: "Downgrade Sonnet → Haiku",
      drift: "Drift GPT-4.1",
    },
    providers: {
      openai: "OpenAI",
      anthropic: "Anthropic",
      openrouter: "OpenRouter",
      deepseek: "DeepSeek",
      custom: "Custom",
    },
    transportLabel: "Route",
    transportRelay: "Relay",
    transportDirect: "Direct",
    transportRelayHint: "Bypasses CORS; stateless pass-through, keys never stored",
    transportDirectHint: "Calls endpoint directly from your browser",
    baseUrlLabel: "API URL",
    baseUrlHint: "Supports http:// and https:// (OpenAI / Anthropic or compatible proxy URL)",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    httpLocalNeedsDirect: "Local or LAN address detected; Edge Relay cannot reach it.",
    httpSwitchToDirect: "Switch to Direct",
    httpPublicNeedsRelay: "HTTPS pages block direct browser requests to public HTTP endpoints.",
    httpSwitchToRelay: "Switch to Relay",
    httpPlaintextNote: "Using unencrypted HTTP. Make sure this endpoint is trusted.",
    apiKeyLabel: "API Key",
    apiKeyHint: "",
    apiKeyPlaceholder: "sk-...",
    showKey: "Show key",
    hideKey: "Hide key",
    modelLabel: "Model",
    modelHint: (countLabel) => `Auto-matched against ${countLabel} built-in references`,
    modelPlaceholder: "e.g. gpt-6.2-astra or claude-sonnet-5",
    claimedLabel: "Compare Against",
    rebindAuto: "Auto-match",
    blindOption: "Unlisted (Full-library match)",
    matchedLibraryBadge: "In library",
    blindTestBadge: "Unlisted, will search full library",
    stealthMissingWarn: (modelId) =>
      `${modelId} has no Stealth reference yet. Switch to Standard or Deep mode.`,
    deepseekV41FlashVersionWarn:
      "Note: DeepSeek V4.1 Flash has multiple dated versions (base, 1017, 1214) with different fingerprints due to post-training. Please verify before continuing.",
    blindStandardHint:
      "Standard mode (60 calls) is recommended for unlisted blind tests; Quick mode has a higher chance of pointing to a wrong candidate.",
    autoRecheckLabel: "Auto re-check when borderline",
    enableThinkingLabel: "Thinking (Adaptive max effort)",
    foldSystemLabel: "Alternate prompt format (bypass interception)",
    moreOptions: "Advanced",
    protocolLabel: "Protocol",
    modeLabel: "Depth",
    refModelLabel: "Compare Against",
    refAutoOption: "Auto-match",
    accountIdLabel: "Cloudflare Account ID",
    accountIdPlaceholder: "Cloudflare only",
    customHeadersLabel: "Custom Headers",
    customHeadersAddBtn: "+ Add Header",
    customHeadersClearBtn: "Clear",
    customHeadersNamePlaceholder: "Header Name",
    customHeadersValuePlaceholder: "Value",
    customHeadersRemoveAria: "Remove header",
    customHeadersHint: "Optional. Paste Name: Value lines or JSON to auto-fill. Browser Direct is limited by CORS; use Edge Relay for custom User-Agent or gateway headers.",
    customHeadersForbiddenWarn: (names) => `Protected headers will be skipped: ${names}`,
    customHeadersInvalidWarn: (names) => `Invalid header name format: ${names}`,
    modes: {
      quick: "Quick (30)",
      standard: "Standard (60)",
      deep: "Deep (120)",
      stealth: "Stealth (32)",
    },
    startBtn: "Start Check",
    stopBtn: "Stop",
    validationUrl: "Enter a valid http:// or https:// API URL.",
    validationModel: "Enter the model name to check.",
    pongBanner: "Endpoint intercepted test prompts. Retry with Stealth mode or an alternate prompt format.",
    pongRetryStealth: "Retry Stealth",
    pongRetryFold: "Alternate Prompt",
    sigPrompt: "Inspect decoded Protobuf header f-values from collected Claude thinking signatures.",
    sigBtn: "Claude Signature Check",
    sigStrippedDisabled: "Thinking signatures were stripped by this endpoint; cannot run.",
    sigChecking: "Checking…",
    sigPassed: "Thinking signature self-check passed: unmodified signature accepted (200) and 1-bit flip rejected (400). Single-endpoint checks cannot rule out self-signed relays; cross-verify against an official endpoint to confirm shared keys.",
    sigForged: "Suspected forged signature: format does not match official Anthropic signing.",
    sigIgnored: "Relay skipped check: tampered signature was still accepted.",
    sigControlRejected: "Control turn rejected: endpoint rejected its own unmodified thinking block and does not support multi-turn thinking signature replay.",
    sigNoBlock: "No thinking signature returned in this probe.",
    sigError: "Signature check failed: ",
  },
  probing: {
    running: "Checking…",
    completed: "Check complete",
    progressLabel: "Progress",
    validRate: "Valid Rate",
    avgLatency: "Avg Latency",
    estTokens: "Tokens",
    expandSwatches: "Show swatches",
    collapseSwatches: "Hide swatches",
    acqRecovered: "OK",
    acqInvalid: "Invalid",
    acqInFlight: "Sending",
    acqPending: "Queued",
  },
  results: {
    matchScoreLabel: "Composite Match",
    screeningLabel: "Screening",
    screeningMatch: "Screening match",
    referenceMatch: "Reference match",
    scoreScope: "Similar models can also score highly",
    routingChangeNotice:
      "Responses match the reference, though request handling may have varied across calls. This alone does not establish a model swap; if output quality also fluctuates, try testing again later.",
    limitedCoverage: "Limited coverage",
    scoreBaseLabel: "Color Base",
    similarityScoreLabel: "Similarity",
    stage2Btn: (extraCalls) => `Re-check (+${extraCalls})`,
    stage2IndependentBtn: (extraCalls) => `Independent Re-check (+${extraCalls})`,
    stage2AppendBtn: (extraCalls) => `Append (+${extraCalls})`,
    stage2DemoAppendBtn: (extraCalls) => `Replay append (+${extraCalls})`,
    stage2DemoIndependentBtn: (extraCalls) => `Replay independent (+${extraCalls})`,
    saveBaselineBtn: "Save as My Reference",
    savedBaselineDone: "Saved to My References",
    saveBaselineOverwriteConfirm: (id) =>
      `Save these samples locally as "${id}" (matching a built-in ID overrides it in this browser). Edit name:`,
    exportBtn: "Export Report",
    subtabs: {
      overview: "Summary",
      colorSpace: "3D Color Space",
      insights: "Raw Samples",
    },
    overlayLabel: "Overlay",
    overlayClaimed: (id) => `Reference ${id}`,
    overlayTop1: (id) => `Closest ${id}`,
    dnaTitle: "Per-Prompt Color Comparison",
    dnaSubtitle: "Click any row to isolate it in the 3D color space.",
    dnaProbeCol: "Prompt",
    dnaRefCol: "Reference",
    dnaQueryCol: "Measured",
    dnaClosenessCol: "Energy Distance",
    closenessMatch: "Match",
    closenessNear: "Near",
    closenessFar: "Far",
    cubeTitle: "3D RGB100 Color Space",
    cubeSubtitle: "Drag to rotate, hover to inspect colors",
    cubeAllProbes: "All Prompts",
    cubeResetView: "Reset view",
    cubePresets: {
      iso: "3D",
      rg: "RG",
      bg: "BG",
      rb: "RB",
    },
    cubeLegendRef: "Reference",
    cubeLegendQuery: "Measured",
    cubeLegendDrift: "Drift",
    cubeDragHint: "Drag or arrow keys to orbit  Hover to inspect",
    gaugeTitle: "Distance Ruler",
    gaugeSubtitle: "Lower is closer; vertical mark is cutoff τ",
    gaugeLeftHint: "0.00 Closer",
    gaugeRightHint: (maxVal) => `${maxVal}+ Farther`,
    gaugeCutoff: "Cutoff τ",
    gaugeSafe: "Match",
    gaugeBorderline: "Borderline",
    gaugeMismatch: "Divergent",
    rankingTitle: "Top-5 Closest Models",
    rankingSubtitle: (countLabel) => `Compared across ${countLabel} models — click to inspect`,
    rankingClickHint: "Click to inspect reference",
    tagClaimed: "Claimed",
    tagClosest: "Closest",
    tagTentative: "Needs Re-check",
    tagSameFamily: "Same Family",
    tagSameModelVariant: "Same-Model Variant",
    tagQuantTwin: "Quant Twin",
    tagAgentBaseline: "Agent Baseline",
    alignedCellsLabel: (aligned, shared) => `${aligned}/${shared} cells`,
    alignedCellsHint: (aligned, shared) =>
      `Per-cell concordance: ${aligned} of ${shared} shared prompt cells fall within the per-cell match threshold`,
    techSummary: "Metrics & Raw Samples",
    permPValue: "Permutation p-value",
    permPNote: "Note: Cross-relay routing can produce small p-values even for the same model.",
    tableHeaders: {
      side: "Side",
      probe: "Prompt",
      format: "Format",
      temp: "Temp",
      valid: "Reply",
      hex: "Color",
      latency: "Latency",
      status: "Status",
    },
    noSamples: "No samples recorded",
    belowTau: "Below τ",
    nearTau: "Near τ",
    aboveTau: "Above τ",
    partialWarn: (valid, total) => `Only ${valid} of ${total} replies parsed — consider running a re-check`,
  },
  compare: {
    heroTitle: "Compare Two Endpoints",
    heroDesc: "Test two endpoints side by side to see whether they serve the same model.",
    sideALabel: "Endpoint A (Reference)",
    sideBLabel: "Endpoint B (Candidate)",
    swapSides: "Swap A / B",
    startBtn: "Start Compare",
    stopBtn: "Stop",
    sideAProgress: "Endpoint A",
    sideBProgress: "Endpoint B",
    dnaTitle: "Endpoint A / B Color Comparison",
    dnaSubtitle: "Click any row to isolate it in the 3D color space.",
    cubeSubtitle: "Compare Endpoint A (circles) vs. Endpoint B (diamonds) in 3D RGB space",
    permLabel: "Two-sample permutation p-value",
    samplingTitle: "Test Setup",
    compareModeLabel: "Comparison Mode",
    compareModeSameGateway: "Same Gateway",
    compareModeSameGatewayHint: "Before/after check on the same gateway or channel (energy distance + exact hex)",
    compareModeCrossProvider: "Cross-Provider",
    compareModeCrossProviderHint: "Same model across different providers or serving stacks (S2-calibrated hybrid distance)",
    deepTitle: "Detailed View",
    crossSigPrompt: "Check whether both Claude endpoints share official signature validation.",
    crossSigBtn: "Cross Signature Check",
    crossSigChecking: "Checking…",
  },
  library: {
    heroTitle: "Model Library",
    heroDesc: "Browse built-in model color references or save your own endpoint.",
    searchPlaceholder: "Search model or vendor, e.g. gpt / claude / deepseek…",
    enrollBtn: "+ Add Reference",
    allVendors: "All",
    otherVendors: "Other",
    myBaselines: "My References",
    newModels: "New Models",
    stealthOnly: "Stealth Ready",
    sortLabel: "Sort",
    sortName: "Name",
    sortCells: "Groups",
    sortPoints: "Samples",
    cellsUnit: "groups",
    pointsUnit: "samples",
    customBadge: "Custom",
    canaryBadge: "Stealth Ready",
    dualThinkingBadge: "Thinking Ref",
    emptyState: "No matching models found.",
    inspectorTitle: "Reference Details",
    inspectorVariantLabel: "Baseline",
    inspectorSwatches: "Spectrum Ribbon",
    inspectorProbes: "Per-Prompt Colors",
    inspectorStandardTab: "Standard",
    inspectorStealthTab: "Stealth",
    inspectorVerifyBtn: "Check this model",
    inspectorDelete: "Delete Reference",
    inspectorDeleteConfirm: "Confirm delete?",
    inspectorDeleteCancel: "Cancel",
    enrollTitle: "Add My Reference",
    enrollDesc: "Run a full color check and save the reference locally in this browser (no API key stored).",
    enrollIdLabel: "Reference ID",
    enrollDisplayNameLabel: "Display Name",
    enrollVendorLabel: "Vendor",
    enrollFamilyLabel: "Family",
    enrollSubmitBtn: "Sample & Save",
    legendSwatches: "Spectrum ribbon",
    legendCounts: "groups / samples",
    resetFilters: "Clear filters",
    enrollIdInvalid: "Enter a reference ID",
  },
  settings: {
    appearanceLabel: "Appearance",
    appearanceSystem: "System",
    appearanceLight: "Light",
    appearanceDark: "Dark",
    languageLabel: "Language",
    concurrencyLabel: "Parallel Requests",
    concurrencyHint: "1–12, recommended 6",
    privacyTitle: "Privacy & Local Data",
    privacyDesc:
      "API keys stay in tab memory only and are never saved or logged. Relay performs stateless forwarding; Direct never touches our server. All comparison math runs locally in your browser.",
    customBaselinesLabel: (count) => `Saved references in this browser: ${count}`,
    clearBaselinesBtn: "Clear My References",
    clearBaselinesConfirm: "Delete all custom references stored in this browser?",
    cliHint: "Run offline from your terminal:",
    aboutTitle: "About HuePrint",
    aboutAuthor: "Tool & Paper Author: Kirarin (kirarin@kirarin.dev)",
    aboutDoi: "HuePrint Preprint DOI: 10.5281/zenodo.24340930",
    aboutLicense: "Licensed under the MIT License.",
    aboutVersion: `Version: v${APP_VERSION}`,
    aboutOriginRepo: "Repository: SoraStr/ModelPrism",
    aboutDocs: "Docs: docs.modelprism.ink",
    aboutCredit: "The ModelTrace team thanks Kirarin, the original author of this method.",
    aboutCoffeeLabel: "Find this useful? Buy the author a coffee?",
    aboutCoffeeAlt: "Kirarin's sponsor QR code",
    closeBtn: "Done",
    aboutProductName: "ModelPrism",
    labelsLabel: "Color Codes",
    labelsHint: "Show #RRGGBB under swatches",
    labelsHover: "On hover",
    labelsAlways: "Always",
    densityLabel: "Spacing",
    densityComfy: "Comfy",
    densityCompact: "Compact",
    colorbarLabel: "Top Color Bar",
    colorbarHint: "Display measured colors across the top bar",
    colorbarOn: "On",
    colorbarOff: "Off",
  },
  whatsNew: {
    title: (version) => `What's New in v${version}`,
    historyLabel: (versions) => `Earlier releases (${versions})`,
    gotIt: "Got it",
    releaseNotesBtn: "What's New",
    closeEsc: "Close (Esc)",
    kindLabels: {
      new: "NEW",
      fix: "FIX",
      improve: "IMPROVED",
    },
  },
  easy: {
    hero: {
      eyebrow: "ModelPrism Skill Preview is live — try it out!",
      title: ["Is the model you're using really", "“itself”", "?"],
      sub: "ModelPrism asks your endpoint dozens of compact color questions, turns the replies into a spectrum, and compares them against built-in references to catch swaps, downgrades, and mixed channels.",
      factKey: "API key stays in this tab only",
      factLocal: "All checks run locally in your browser",
      factLibrary: (countLabel) => `${countLabel} built-in model references`,
    },
    steps: {
      target: "Target",
      suspicions: "Concerns",
      models: "Models",
      run: "Report",
    },
    navBack: "Back",
    navNext: "Continue",
    step1Title: "What are you checking?",
    step1Subtitle: "Choose the source so ModelPrism picks the right defaults.",
    scenarios: {
      third_party_relay: {
        title: "Third-Party Relay / Proxy API",
        desc: "Commercial relays, OneAPI / NewAPI / Sub2API, or aggregator endpoints.",
      },
      official_cloud: {
        title: "Official or Cloud API",
        desc: "OpenAI, Anthropic, OpenRouter, DeepSeek, or your own deployment.",
      },
      compare_two: {
        title: "Compare Two Endpoints",
        desc: "Compare official vs. relay, two channel groups, or before/after an update.",
      },
    },
    demoEntryLabel: "No API key? Try Demo",
    demoEntryHint: "",
    step2Title: "What looks off?",
    step2Subtitle: "Pick one or more concerns to tailor the test plan.",
    step2CompareSubtitle: "Pick what you want to check between the two endpoints.",
    step2MinOneHint: "Select at least one option.",
    singleSuspicions: {
      cheap_swap: {
        title: "Too cheap, or weaker than expected",
        desc: "Suspect a flagship model was swapped or downgraded to a cheaper one.",
        note: "Note: Color checks detect model replacement, not lower thinking budget / reasoning_effort on the same model.",
      },
      mixed_routing: {
        title: "Quality varies from reply to reply",
        desc: "Suspect multiple upstream channels are mixed behind one model name.",
      },
      prompt_injection: {
        title: "Odd style, or extra input tokens",
        desc: "Suspect hidden system prompts or special routing for test questions.",
      },
      cache_replay: {
        title: "Too fast, or overly repetitive answers",
        desc: "Suspect cached replies or locked randomness.",
      },
      billing_overhead: {
        title: "Short answers, but high token billing",
        desc: "Suspect hidden thinking usage or extra billed tokens.",
      },
      unsure: {
        title: "Not sure — run a general check",
        desc: "Run a balanced standard check across all signals.",
      },
    },
    compareSuspicions: {
      different_weights: {
        title: "Suspect different underlying models",
        desc: "Compare core color distributions across both endpoints.",
      },
      silent_drift: {
        title: "Suspect a version change or route shift",
        desc: "Use more prompts to catch subtle differences.",
      },
      stealth_evasion: {
        title: "Suspect hidden system prompts on one side",
        desc: "Add Stealth tests to strip out system-prompt bias.",
      },
    },
    step3Title: "Choose models to check",
    step3Subtitle: "Enter your API URL and key, fetch the list or add up to 6 models manually.",
    step3CompareSubtitle: "Enter the URL, key, and model for both endpoints.",
    fetchModelsBtn: "Fetch Models",
    fetchingModels: "Fetching…",
    fetchFailedTitle: "Could not fetch the model list automatically. Add models manually or pick below:",
    onlyLibraryToggle: "In library only",
    pickTop3Btn: "Pick 3 flagships",
    searchModelsPlaceholder: "Search models…",
    manualAddLabel: "Add models manually (comma or newline separated)",
    manualAddPlaceholder: "e.g. gpt-6-luna, claude-opus-5.5, deepseek-v3.2",
    manualAddBtn: "Add",
    fallbackPillsLabel: "Common models:",
    selectedModelsCount: (count, max) => `Selected ${count} / ${max}`,
    maxModelsWarning: (max) => `Up to ${max} models per run to avoid rate limits.`,
    upgradeDeepToggle: "Upgrade to Deep test (120 calls)",
    upgradeDeepHint: "Optional for a single model when checking subtle shifts.",
    tierLibraryStealth: "In Library / Stealth Ready",
    tierLibraryStandard: "In Library / Standard Only",
    tierBlind: "Unlisted / Blind",
    stealthSkippedBadge: "Some models lack Stealth references; skipped Stealth and using token checks instead.",
    budgetSummary: (models, calls) => `${models} model(s) selected, ~${calls} calls planned`,
    budgetSelectPrompt: "Select or add at least 1 model first.",
    startCheckBtn: "Start Check",
    compareSideATitle: "Endpoint A (Reference)",
    compareSideBTitle: "Endpoint B (Candidate)",
    compareFetchDropdown: "Pick from fetched list",
    compareSameModelHint: "Leave Endpoint B's model blank to use the same name as A.",
    presetLabels: {
      recommended: "Mixed beta (32 Stealth + 40 Explicit)",
      recommended_stage2: "Mixed beta re-check",
      quick: "Quick",
      standard: "Standard",
      deep: "Deep",
      stealth: "Stealth",
      stage2: "Append",
      stage2_confirm: "Independent Re-check",
      stealth_stage2: "Stealth Re-check",
      standard_stage2: "Standard Re-check",
      deep_stage2: "Deep Re-check",
    },
    compareBudgetSummary: (rounds, calls) => `${rounds}, ~${calls} calls planned`,
    compareNeedUrl: "Enter the API URL first.",
    compareStartBlocked: (needAUrl, needAModel, needBUrl) => {
      const missing = [
        needAUrl && "Endpoint A URL",
        needAModel && "Endpoint A model",
        needBUrl && "Endpoint B URL",
      ].filter(Boolean);
      return `Please fill in: ${missing.join(", ")}.`;
    },
    emptyFieldTag: "Required",
    step4Title: "Check Report",
    runningQueueProgress: (current, total, modelId, roundLabel) =>
      `Checking ${current} / ${total}: ${modelId} (${roundLabel})`,
    runningCompareProgress: (roundLabel) => `Comparing Endpoint A & B (${roundLabel})`,
    roundStandardLabel: "Standard",
    roundStealthLabel: "Stealth",
    abortBtn: "Stop",
    abortedNotice: "Stopped remaining checks. Completed results are kept below.",
    abortedEmptyNotice: "Stopped before any model completed. Go back to retry.",
    reportTitle: "Check Report",
    checklistTitle: "Concern Summary",
    accessNotesTitle: "Observed Endpoint Notes",
    modelsSectionTitle: "Per-Model Results",
    expandEvidenceBtn: "Show Top-5",
    collapseEvidenceBtn: "Hide Top-5",
    openInExpertBtn: "Open in Expert Mode",
    openStandardInExpertBtn: "Open Standard in Expert",
    openStealthInExpertBtn: "Open Stealth in Expert",
    retryModelBtn: "Retry",
    exportSiteJsonBtn: "Export Full JSON",
    restartBtn: "New Check",
    scoreCompositeLabel: "Composite",
    scoreStandardLabel: "Standard",
    scoreStealthLabel: "Stealth",
    statusLabels: {
      verified_match: "Matches Reference",
      base_match_with_prompt_offset: "Stealth Match, Standard Drift",
      suspected_anti_probe: "Suspected Anti-Probe Routing",
      mismatch_confirmed: "Mismatch Detected",
      mismatch_unattributed: "Abnormal / Unattributed",
      blind_completed: "Blind Check Done",
      insufficient_data: "Insufficient Data",
      failed: "Check Failed",
    },
    checkingClearLabel: "Checking",
    checkStatusLabels: {
      clear: "No Anomaly",
      signal: "Signal Noted",
      confirmed: "Issue Found",
      note: "Note",
      inconclusive: "Inconclusive",
    },
    coverIndexLabel: "Per-model index",
    sigClaimed: "Reference",
    sigMeasured: "Measured",
    sigClosest: "Closest",
    sigThisRun: "this run",
  },
  common: {
    close: "Close",
    loading: "Loading…",
    errorPrefix: "Error: ",
    selectSearchPlaceholder: "Search…",
    selectNoMatch: "No matches",
    aborted: "Check stopped.",
    colophon: "ModelPrism is built on the HuePrint color fingerprint method. Open source, MIT License.",
  },
};

export function getWebStrings(locale: Locale): WebStrings {
  return locale === "zh-CN" ? ZH_CN : EN_US;
}
