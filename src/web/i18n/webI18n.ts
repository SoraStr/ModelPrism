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
    moreOptions: string;
    protocolLabel: string;
    modeLabel: string;
    refModelLabel: string;
    refAutoOption: string;
    accountIdLabel: string;
    accountIdPlaceholder: string;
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
    similarityScoreLabel: string;
    stage2Btn: (extraCalls: number) => string;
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
    deepTitle: string;
  };
  library: {
    heroTitle: (countLabel: string) => string;
    heroDesc: string;
    searchPlaceholder: string;
    enrollBtn: string;
    allVendors: string;
    otherVendors: string;
    myBaselines: string;
    stealthOnly: string;
    sortLabel: string;
    sortName: string;
    sortCells: string;
    sortPoints: string;
    cellsUnit: string;
    pointsUnit: string;
    customBadge: string;
    canaryBadge: string;
    emptyState: string;
    inspectorTitle: string;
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
    aboutCredit: string;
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
    scoreStandardLabel: string;
    scoreStealthLabel: string;
    statusLabels: {
      verified_match: string;
      base_match_with_prompt_offset: string;
      suspected_anti_probe: string;
      mismatch_confirmed: string;
      mismatch_unattributed: string;
      blind_completed: string;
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
  brandSubtitle: "改良自影色舞 HuePrint 色彩指纹方法的模型验真工具",
  uiMode: {
    switcherLabel: "界面模式",
    easy: "简易模式",
    expert: "专业模式",
  },
  tabs: {
    check: "验真",
    compare: "对比",
    library: "指纹库",
  },
  langToggle: "中 / EN",
  settingsTitle: "设置",
  check: {
    heroTitle: "检验接口背后的真实模型",
    heroDesc: "通过 RGB 色彩分布采样识别模型身份，检测跨模型替换、同家族降级与网关漂移。",
    demoLabel: "示例",
    demoPills: {
      match: "一致 GPT-4o",
      swap: "替换 Claude → DeepSeek",
      downgrade: "降级 Sonnet → Haiku",
      drift: "漂移 GPT-4.1",
    },
    providers: {
      openai: "OpenAI",
      anthropic: "Anthropic",
      openrouter: "OpenRouter",
      deepseek: "DeepSeek",
      custom: "自定义",
    },
    transportLabel: "请求通道",
    transportRelay: "边缘中转（免跨域）",
    transportDirect: "浏览器直连",
    transportRelayHint: "经无状态边缘节点内存转发，零日志、不存储密钥",
    transportDirectHint: "浏览器直接请求目标接口（需支持 CORS 或本地网络授权），密钥不经本站",
    baseUrlLabel: "Base URL",
    baseUrlHint: "OpenAI / Anthropic / 兼容中转接口",
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
    apiKeyLabel: "API Key",
    apiKeyHint: "仅驻留页面内存，从不落盘",
    apiKeyPlaceholder: "sk-...",
    showKey: "显示密钥",
    hideKey: "隐藏密钥",
    modelLabel: "模型 ID",
    modelHint: (countLabel) => `输入接口 model 参数，自动匹配 ${countLabel} 个参考基线`,
    modelPlaceholder: "例如 gpt-6.2-astra、gw-gpt-6-astra 或 claude-sonnet-5",
    claimedLabel: "声称模型",
    rebindAuto: "↺ 重新自动绑定",
    blindOption: "未收录（盲测）",
    matchedLibraryBadge: "已收录",
    blindTestBadge: "未收录  将进行全库盲比",
    stealthMissingWarn: (modelId) =>
      `提示：${modelId} 暂无隐蔽（Stealth CSS/JSON）基线，当前模式无法做 1:1 校验，建议切换为快速 / 标准 / 深度模式。`,
    moreOptions: "高级：接口协议",
    protocolLabel: "接口协议",
    modeLabel: "采样强度",
    refModelLabel: "对比参考基线",
    refAutoOption: "自动（按声称模型）",
    accountIdLabel: "Cloudflare Account ID",
    accountIdPlaceholder: "仅 Cloudflare 协议需要",
    modes: {
      quick: "快速 30 次（英文核心）",
      standard: "标准 60 次（中英双语）",
      deep: "深度 120 次（四语全量）",
      stealth: "隐蔽 32 次（CSS/JSON）",
    },
    startBtn: "开始验真",
    stopBtn: "中止采样",
    validationUrl: "请填写有效的接口地址（需以 http:// 或 https:// 开头）。",
    validationModel: "请填写要检测的模型 ID。",
  },
  probing: {
    running: "正在采样…",
    completed: "采样完成",
    progressLabel: "进度",
    validRate: "有效解析",
    avgLatency: "平均耗时",
    estTokens: "Token 用量",
    expandSwatches: "展开色块明细",
    collapseSwatches: "收起色块",
    acqRecovered: "已回收",
    acqInvalid: "无效",
    acqInFlight: "发送中",
    acqPending: "排队中",
  },
  results: {
    matchScoreLabel: "匹配度",
    similarityScoreLabel: "相似度",
    stage2Btn: (extraCalls) => `深度复核 (+${extraCalls}次)`,
    saveBaselineBtn: "保存为我的基准",
    savedBaselineDone: "已存入我的基准",
    saveBaselineOverwriteConfirm: (id) =>
      `将把本次采样存入当前浏览器自定义基线「${id}」（如与内置模型同名将覆盖当前浏览器的基线）。可修改自定义 ID：`,
    exportBtn: "导出报告",
    subtabs: {
      overview: "结论与对照",
      colorSpace: "3D 色彩空间",
      insights: "原始采样与指标",
    },
    overlayLabel: "空间叠加对象",
    overlayClaimed: (id) => `声称基线 ${id}`,
    overlayTop1: (id) => `最近候选 ${id}`,
    dnaTitle: "色彩 DNA 对照",
    dnaSubtitle:
      "每行一条探针。条带宽度对应该颜色在参考分布中出现的频次，实测接口每个样本占一格。点击任意一行可在 3D 空间单独查看。",
    dnaProbeCol: "探针",
    dnaRefCol: "声称参考",
    dnaQueryCol: "实测接口",
    dnaClosenessCol: "能量距离",
    closenessMatch: "吻合",
    closenessNear: "微偏",
    closenessFar: "偏离",
    cubeTitle: "3D RGB100 空间",
    cubeSubtitle: "拖拽或方向键旋转视角，悬停点位查看坐标",
    cubeAllProbes: "全部探针",
    cubeResetView: "重置视角",
    cubePresets: {
      iso: "等轴",
      rg: "RG",
      bg: "BG",
      rb: "RB",
    },
    cubeLegendRef: "声称参考",
    cubeLegendQuery: "实测接口",
    cubeLegendDrift: "质心漂移",
    cubeDragHint: "拖拽旋转  方向键微调  悬停读值",
    gaugeTitle: "距离阈值标尺",
    gaugeSubtitle: "距离越小越接近基线；竖线 τ 为论文冻结判定阈值",
    gaugeLeftHint: "0.00 接近基线",
    gaugeRightHint: (maxVal) => `${maxVal}+ 显著偏离`,
    gaugeCutoff: "阈值 τ",
    gaugeSafe: "一致",
    gaugeBorderline: "临界",
    gaugeMismatch: "偏离",
    rankingTitle: "最近邻 Top-5",
    rankingSubtitle: (countLabel) =>
      `与内置 ${countLabel} 个参考模型按 energy_hybrid 距离排序（点击任一行查看指纹详情）`,
    rankingClickHint: "点击查看指纹详情",
    tagClaimed: "声称",
    tagClosest: "最近",
    tagTentative: "待复核",
    tagSameFamily: "同家族",
    tagSameModelVariant: "同模型变体",
    tagQuantTwin: "量化同源",
    techSummary: "详细指标与原始采样 (RGB100)",
    permPValue: "置换检验 p 值",
    permPNote: "提示：跨网关路由即使同一模型也可能呈现偏小 p 值；同网关场景下对混流路由敏感。",
    tableHeaders: {
      side: "端点",
      probe: "探针",
      format: "格式",
      temp: "温度",
      valid: "解析结果",
      hex: "颜色",
      latency: "耗时",
      status: "状态",
    },
    noSamples: "暂无样本数据",
    belowTau: "低于阈值 τ",
    nearTau: "接近阈值 τ",
    aboveTau: "高于阈值 τ",
    partialWarn: (valid, total) => `有效回答 ${valid} / ${total}，低于 80%，建议深度复核`,
  },
  compare: {
    heroTitle: "双接口对照",
    heroDesc: "并发采样两个接口，对比二者在 RGB100 空间中的分布一致性。",
    sideALabel: "接口 A 参考基准",
    sideBLabel: "接口 B 待测接口",
    swapSides: "互换 A / B",
    startBtn: "开始对照",
    stopBtn: "停止对照",
    sideAProgress: "接口 A 采样",
    sideBProgress: "接口 B 采样",
    dnaTitle: "接口 A / B 色彩条带对照",
    dnaSubtitle: "按探针对比两个接口的颜色分布（基于能量距离判定）",
    cubeSubtitle: "叠加对比接口 A（◎ 圆点）与接口 B（◆ 菱形）在 RGB100 空间的重合度",
    permLabel: "双端置换检验 p 值",
    samplingTitle: "采样设置",
    deepTitle: "深度检视",
  },
  library: {
    heroTitle: (countLabel) => `参考指纹库（${countLabel} 模型）`,
    heroDesc: "浏览内置主流模型的代表色带与探针分布，或录入自定义接口基线。",
    searchPlaceholder: "搜索模型名、别名或家族，如 gpt-6.2 / grok / minimax / deepseek...",
    enrollBtn: "+ 录入新基准",
    allVendors: "全部",
    otherVendors: "其他厂商",
    myBaselines: "我的基准",
    stealthOnly: "仅含隐蔽基线",
    sortLabel: "排序",
    sortName: "按名称",
    sortCells: "按单元数",
    sortPoints: "按样本点数",
    cellsUnit: "单元",
    pointsUnit: "样本点",
    customBadge: "自定义",
    canaryBadge: "含隐蔽金丝雀",
    emptyState: "没有找到匹配的模型指纹。",
    inspectorTitle: "模型指纹详情",
    inspectorSwatches: "代表色带",
    inspectorProbes: "探针颜色分布",
    inspectorStandardTab: "标准探针",
    inspectorStealthTab: "隐蔽探针 (CSS/JSON)",
    inspectorVerifyBtn: "用此模型去验真",
    inspectorDelete: "删除自定义基准",
    inspectorDeleteConfirm: "确认永久删除？",
    inspectorDeleteCancel: "取消",
    enrollTitle: "录入新自定义基准",
    enrollDesc: "执行一轮完整色彩采样，将指纹保存到当前浏览器的本地存储（不含 API Key）。",
    enrollIdLabel: "基准 ID (唯一标识)",
    enrollDisplayNameLabel: "显示名称",
    enrollVendorLabel: "厂商 / 分类",
    enrollFamilyLabel: "模型家族",
    enrollSubmitBtn: "开始采样并保存",
    legendSwatches: "6 个色块是该模型的签名色",
    legendCounts: "单元数 / 样本点数",
    resetFilters: "清除筛选",
    enrollIdInvalid: "请填写基准 ID",
  },
  settings: {
    appearanceLabel: "外观主题",
    appearanceSystem: "跟随系统",
    appearanceLight: "浅色",
    appearanceDark: "深色",
    languageLabel: "界面语言",
    concurrencyLabel: "默认并发请求数",
    concurrencyHint: "同时发送的探针请求数（1–12，推荐 6）",
    privacyTitle: "公开版隐私与本地数据",
    privacyDesc:
      "API Key 仅驻留当前标签页内存，不写入 localStorage、Cookie 或任何服务器日志。「边缘中转」仅做无状态内存转发；「浏览器直连」不经过本站边缘节点。全量统计检验与 3D 空间计算均在浏览器本地完成。",
    customBaselinesLabel: (count) => `当前浏览器自定义基线：${count} 个`,
    clearBaselinesBtn: "清空自定义基线",
    clearBaselinesConfirm: "确认清空当前浏览器保存的全部自定义基线？",
    cliHint: "如需在本地终端或内网环境离线运行 CLI / TUI：",
    aboutTitle: "关于影色舞 HuePrint",
    aboutAuthor: "工具及论文作者: Kirarin (kirarin@kirarin.dev)",
    aboutDoi: "影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930",
    aboutLicense: "本工具采用 MIT 协议。",
    aboutVersion: `当前版本: v${APP_VERSION}`,
    aboutOriginRepo: "原仓库：SoraStr/HuePrintWeb",
    aboutCredit: "ModelTrace 制作组在此感谢该方法原作者 Kirarin。",
    closeBtn: "完成",
    aboutProductName: "棱镜 ModelPrism",
    labelsLabel: "色值标签",
    labelsHint: "色块下方的 #RRGGBB 文字",
    labelsHover: "悬停显示",
    labelsAlways: "始终显示",
    densityLabel: "信息密度",
    densityComfy: "舒适",
    densityCompact: "紧凑",
    colorbarLabel: "顶部色条",
    colorbarHint: "页面顶端显示本次实测颜色",
    colorbarOn: "开",
    colorbarOff: "关",
  },
  easy: {
    hero: {
      eyebrow: "改良自影色舞 HuePrint 色彩指纹方法",
      title: ["你所用的模型是它", "「自己」", "吗？"],
      sub: "棱镜向接口发送几十道“你最喜欢什么颜色”的小问题，把回答折射成色彩光谱，再与内置的模型指纹逐一比对。偷换、降级、混流，一照便知。",
      factKey: "API Key 只留在本页内存",
      factLocal: "比对计算全在浏览器本地",
      factLibrary: (countLabel) => `${countLabel} 个模型的色彩指纹`,
    },
    steps: {
      target: "你想检测什么",
      suspicions: "哪些地方可疑",
      models: "提供了哪些模型",
      run: "开始检测",
    },
    navBack: "返回上一步",
    navNext: "下一步",
    step1Title: "你想检测什么？",
    step1Subtitle: "选择当前接口的来源或用途，系统会自动匹配合适的连接与默认策略。",
    scenarios: {
      third_party_relay: {
        title: "第三方中转站 / 聚合 API",
        desc: "适用于商业中转站、OneAPI / NewAPI / Sub2API、订阅号池与各类聚合接口。",
      },
      official_cloud: {
        title: "官方或云厂商 API",
        desc: "适用于 OpenAI、Anthropic、OpenRouter、DeepSeek、Cloudflare 等官方与云平台端点。",
      },
      compare_two: {
        title: "对比两个接口",
        desc: "适用于官方 vs 中转、同一中转站不同渠道分组，或模型版本更新前后比对。",
      },
    },
    demoEntryLabel: "没有 Key？直接回放离线演示案例（看个乐呵）",
    demoEntryHint: "使用本地内置的示例数据回放真实检测效果，不发送网络请求。",
    step2Title: "你认为它有哪些地方可疑？",
    step2Subtitle: "可多选你感受到的异常现象，系统会按需自动编排常规或双轮隐蔽对比方案。",
    step2CompareSubtitle: "可多选对比疑点，决定两侧接口的探测深度与是否交叉隐蔽核验。",
    step2MinOneHint: "请至少选择一项可疑点或对比目标后再继续。",
    singleSuspicions: {
      cheap_swap: {
        title: "价格异常便宜或体感变傻",
        desc: "怀疑将高价主力模型偷换或降级为更廉价的型号。",
        note: "注：色彩指纹仅检测底层模型权重是否被替换，无法检测同一模型调低“思考预算 / reasoning_effort”导致的降智。",
      },
      mixed_routing: {
        title: "时好时坏、回答水准飘忽",
        desc: "怀疑同一模型背后挂了多个号池混流掺水，或按请求粘性切池。",
      },
      prompt_injection: {
        title: "回复风格怪异，或输入 Token 莫名多出几千",
        desc: "怀疑接口前置注入固定系统提示词干扰，或对测试题做特殊路由（反侦察）。",
      },
      cache_replay: {
        title: "响应快得反常或答案死板重复",
        desc: "怀疑网关开启了响应缓存、低熵重放或温度被锁死。",
      },
      billing_overhead: {
        title: "输出很短但 Token 账单虚高",
        desc: "怀疑接口暗藏隐藏思考链或计费开销异常。",
      },
      unsure: {
        title: "说不清哪里怪，先全面摸个底",
        desc: "不指定单一症状，自动采用中英双语标准采样与多维度异常体检。",
      },
    },
    compareSuspicions: {
      different_weights: {
        title: "怀疑两端底层不是同一个模型",
        desc: "用核心颜色偏好几何对比两端模型权重是否一致。",
      },
      silent_drift: {
        title: "怀疑近期悄悄更新、漂移或换了网关",
        desc: "加量使用中英双语探针捕捉中等程度的行为与格式漂移。",
      },
      stealth_evasion: {
        title: "怀疑一侧存在前置提示词或反侦察策略",
        desc: "在隐蔽 CSS / JSON 语境下追加交叉对照，剥离系统指令干扰。",
      },
    },
    step3Title: "它提供了哪些模型？",
    step3Subtitle: "填写接口地址与 Key 并一键拉取模型列表（失败也可手动添加），最多勾选 6 个主力模型顺序体检。",
    step3CompareSubtitle: "填写接口 A 与接口 B 的地址、密钥和对应模型名称（可各自拉取模型下拉选择）。",
    fetchModelsBtn: "拉取模型列表",
    fetchingModels: "正在拉取…",
    fetchFailedTitle: "未能自动拉取 /v1/models（可能已关闭或鉴权受限），可直接手动添加或点选常见模型：",
    onlyLibraryToggle: "只看指纹库已收录",
    pickTop3Btn: "帮我挑 3 个主力模型",
    searchModelsPlaceholder: "搜索模型 ID（如 gpt-6.2、claude、deepseek）…",
    manualAddLabel: "手动添加模型 ID（支持逗号或换行一次粘贴多个）",
    manualAddPlaceholder: "例如 gpt-6-luna, claude-opus-5.5, deepseek-v3.2",
    manualAddBtn: "添加到检测清单",
    fallbackPillsLabel: "常见主力模型快选：",
    selectedModelsCount: (count, max) => `已选 ${count} / ${max} 个模型`,
    maxModelsWarning: (max) => `单次顺检上限为 ${max} 个模型，超出请分批测验以免触发站点限流。`,
    upgradeDeepToggle: "升级深度四语核验（120 次）",
    upgradeDeepHint: "单模型可选：四语全量分布，适合疑难细微差异复查。",
    tierLibraryStealth: "已收录 / 支持隐蔽",
    tierLibraryStandard: "已收录 / 仅常规",
    tierBlind: "未收录 / 仅盲测",
    stealthSkippedBadge: "该模型暂无隐蔽基线，将跳过隐蔽轮并联动注入遥测",
    budgetSummary: (models, calls) => `已选 ${models} 个模型，预计共发送 ${calls} 次探测请求`,
    budgetSelectPrompt: "请先从列表中勾选或手动添加至少 1 个模型。",
    startCheckBtn: "开始检测",
    compareSideATitle: "接口 A（参照方）",
    compareSideBTitle: "接口 B（待比对方）",
    compareFetchDropdown: "从拉取清单选择",
    compareSameModelHint: "若接口 B 模型留空，将自动沿用接口 A 的模型名称。",
    presetLabels: {
      quick: "快速",
      standard: "标准",
      deep: "深度",
      stealth: "隐蔽",
      stage2: "复核",
      stealth_stage2: "隐蔽复核",
      standard_stage2: "标准复核",
      deep_stage2: "深度复核",
    },
    compareBudgetSummary: (rounds, calls) => `${rounds}，预计共发送 ${calls} 次探测请求`,
    compareNeedUrl: "请先填写接口地址，再拉取模型列表。",
    compareStartBlocked: (needAUrl, needAModel, needBUrl) => {
      const missing = [
        needAUrl && "接口 A 地址",
        needAModel && "接口 A 模型",
        needBUrl && "接口 B 地址",
      ].filter(Boolean);
      return `开始检测前还需填写：${missing.join("、")}。`;
    },
    emptyFieldTag: "未填写",
    step4Title: "站点巡检与体检报告",
    runningQueueProgress: (current, total, modelId, roundLabel) =>
      `正在检测第 ${current} / ${total} 个模型：${modelId}（${roundLabel}）`,
    runningCompareProgress: (roundLabel) => `正在并发对比两个接口（${roundLabel}）`,
    roundStandardLabel: "常规色板轮",
    roundStealthLabel: "隐蔽探针轮",
    abortBtn: "停止剩余检测",
    abortedNotice: "已手动停止剩余队列，以下保留已完成的模型体检结果。",
    abortedEmptyNotice: "已手动停止，本次尚未完成任何模型。可返回上一步重新开始检测。",
    reportTitle: "站点体检总单",
    checklistTitle: "你的疑点核验清单",
    accessNotesTitle: "接入特征与客观提示",
    modelsSectionTitle: "逐模型明细结果",
    expandEvidenceBtn: "显示 TOP-5",
    collapseEvidenceBtn: "收起 TOP-5",
    openInExpertBtn: "在专业模式中深度查看",
    openStandardInExpertBtn: "专业模式查看常规轮",
    openStealthInExpertBtn: "专业模式查看隐蔽轮",
    retryModelBtn: "重试此模型",
    exportSiteJsonBtn: "导出完整体检 JSON",
    restartBtn: "重新配置检测",
    scoreStandardLabel: "常规分",
    scoreStealthLabel: "隐蔽分",
    statusLabels: {
      verified_match: "验证一致",
      base_match_with_prompt_offset: "底座一致（受前置提示词干扰）",
      suspected_anti_probe: "疑似反侦察",
      mismatch_confirmed: "模型不符",
      mismatch_unattributed: "异常且未归因",
      blind_completed: "盲测完成",
      failed: "探测失败",
    },
    checkingClearLabel: "检测中：暂未发现异常",
    checkStatusLabels: {
      clear: "未发现异常",
      signal: "存在迹象",
      confirmed: "实锤检出",
      note: "能力说明",
      inconclusive: "无法判断",
    },
    coverIndexLabel: "逐模型结果索引",
    sigClaimed: "声称基线",
    sigMeasured: "本次实测",
    sigClosest: "最近候选",
    sigThisRun: "本次运行",
  },
  common: {
    close: "关闭",
    loading: "加载中…",
    errorPrefix: "请求出错：",
    selectSearchPlaceholder: "搜索选项…",
    selectNoMatch: "没有匹配的选项",
    aborted: "已手动停止当前检测。",
    colophon: "棱镜 ModelPrism 是影色舞 HuePrint 色彩指纹方法的第三方公开部署版，开源 MIT 协议。",
  },
};

const EN_US: WebStrings = {
  brandSubtitle: "Model verification tool improved from the HuePrint color fingerprint method",
  uiMode: {
    switcherLabel: "Mode",
    easy: "Easy",
    expert: "Expert",
  },
  tabs: {
    check: "Verify",
    compare: "Compare",
    library: "Library",
  },
  langToggle: "中 / EN",
  settingsTitle: "Settings",
  check: {
    heroTitle: "Verify what's behind your API",
    heroDesc:
      "Black-box identity verification via RGB100 color geometry — detect model swaps, tier downgrades, and gateway drift in 30 calls.",
    demoLabel: "Samples",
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
      custom: "Custom / Proxy",
    },
    transportLabel: "Transport",
    transportRelay: "Edge Relay (No CORS)",
    transportDirect: "Browser Direct",
    transportRelayHint: "Stateless Cloudflare Worker memory pass-through; zero logs or storage",
    transportDirectHint:
      "Browser calls target API directly (requires CORS or Local Network Access); key never touches our edge",
    baseUrlLabel: "Base URL",
    baseUrlHint: "OpenAI / Anthropic / Proxy endpoints",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    apiKeyLabel: "API Key",
    apiKeyHint: "Held in tab memory only; never stored or logged",
    apiKeyPlaceholder: "sk-...",
    showKey: "Show key",
    hideKey: "Hide key",
    modelLabel: "Model ID",
    modelHint: (countLabel) =>
      `Literal endpoint model parameter, auto-bound to ${countLabel} baselines`,
    modelPlaceholder: "e.g. gpt-6.2-astra, gw-gpt-6-astra, or claude-sonnet-5",
    claimedLabel: "Claimed Model",
    rebindAuto: "↺ Auto-bind",
    blindOption: "Unlisted (Blind Attribution)",
    matchedLibraryBadge: "Matched baseline",
    blindTestBadge: "Custom model (full-library match)",
    stealthMissingWarn: (modelId) =>
      `Heads-up: ${modelId} has no Stealth (CSS/JSON) baseline yet. Switch to Quick/Standard/Deep for 1:1 verification.`,
    moreOptions: "More options (Protocol)",
    protocolLabel: "Protocol",
    modeLabel: "Probe Mode",
    refModelLabel: "Reference Baseline",
    refAutoOption: "Auto-match claimed model (recommended)",
    accountIdLabel: "Cloudflare Account ID",
    accountIdPlaceholder: "Required for Cloudflare REST",
    modes: {
      quick: "Quick 30 calls (EN core)",
      standard: "Standard 60 calls (EN+ZH)",
      deep: "Deep 120 calls (4 languages)",
      stealth: "Stealth 32 calls (CSS/JSON)",
    },
    startBtn: "Verify Model",
    stopBtn: "Stop Probe",
    validationUrl: "Enter a valid http:// or https:// Base URL.",
    validationModel: "Enter the request Model ID.",
  },
  probing: {
    running: "Sampling probes…",
    completed: "Sampling complete",
    progressLabel: "Progress",
    validRate: "Valid Rate",
    avgLatency: "Avg Latency",
    estTokens: "Tokens",
    expandSwatches: "Show swatches",
    collapseSwatches: "Collapse swatches",
    acqRecovered: "Recovered",
    acqInvalid: "Invalid",
    acqInFlight: "Sending",
    acqPending: "Queued",
  },
  results: {
    matchScoreLabel: "Match Score",
    similarityScoreLabel: "Similarity",
    stage2Btn: (extraCalls) => `Deep Confirm (+${extraCalls} calls)`,
    saveBaselineBtn: "Save as My Baseline",
    savedBaselineDone: "Saved to Baselines",
    saveBaselineOverwriteConfirm: (id) =>
      `Save these samples in this browser as custom baseline "${id}" (matching a built-in ID overrides it locally). Edit baseline ID:`,
    exportBtn: "Export Report",
    subtabs: {
      overview: "Summary & Strip",
      colorSpace: "3D Color Space",
      insights: "Raw Samples & Metrics",
    },
    overlayLabel: "Compare overlay",
    overlayClaimed: (id) => `Claimed ${id}`,
    overlayTop1: (id) => `Top-1 ${id}`,
    dnaTitle: "Color Strip Comparison",
    dnaSubtitle:
      "Side-by-side probe color distributions (scored via regularized energy distance). Click a row to filter the 3D RGB cube.",
    dnaProbeCol: "Probe",
    dnaRefCol: "Reference",
    dnaQueryCol: "Endpoint",
    dnaClosenessCol: "Closeness",
    closenessMatch: "Aligned",
    closenessNear: "Slight Shift",
    closenessFar: "Divergent",
    cubeTitle: "3D RGB100 Color Point Cloud",
    cubeSubtitle: "Drag or use arrow keys to orbit; hover points for exact RGB100 coordinates",
    cubeAllProbes: "All Probes",
    cubeResetView: "Reset view",
    cubePresets: {
      iso: "3D Iso",
      rg: "R–G Plane",
      bg: "B–G Plane",
      rb: "R–B Plane",
    },
    cubeLegendRef: "◎ Reference cloud / centroid",
    cubeLegendQuery: "◆ Endpoint cloud / centroid",
    cubeLegendDrift: "┄ Centroid drift vector",
    cubeDragHint: "Drag or arrow keys to orbit, hover point for coords",
    gaugeTitle: "Distance Threshold Gauge",
    gaugeSubtitle:
      "Lower distance indicates closer alignment; vertical tick τ marks the frozen decision cutoff",
    gaugeLeftHint: "0.00 Aligned",
    gaugeRightHint: (maxVal) => `${maxVal}+ Divergent`,
    gaugeCutoff: "Cutoff τ",
    gaugeSafe: "Match",
    gaugeBorderline: "Borderline",
    gaugeMismatch: "Divergent",
    rankingTitle: "Top-5 Closest Models",
    rankingSubtitle: (countLabel) =>
      `Closest matches across ${countLabel} reference baselines (click to inspect)`,
    rankingClickHint: "Click to inspect baseline",
    tagClaimed: "Claimed",
    tagClosest: "Closest",
    tagTentative: "Tentative",
    tagSameFamily: "Same Family",
    tagSameModelVariant: "Same-Model Variant",
    tagQuantTwin: "Quant twin",
    techSummary: "Metrics & Raw Samples (RGB100)",
    permPValue: "Permutation p-value",
    permPNote:
      "Note: Cross-gateway routing can produce small p-values even for identical models; most sensitive under same-gateway A/B checks.",
    tableHeaders: {
      side: "Side",
      probe: "Probe",
      format: "Format",
      temp: "Temp",
      valid: "Parsed",
      hex: "Color",
      latency: "Latency",
      status: "Status",
    },
    noSamples: "No samples recorded yet",
    belowTau: "Below τ",
    nearTau: "Near τ",
    aboveTau: "Above τ",
    partialWarn: (valid, total) =>
      `Only ${valid} of ${total} responses parsed — below 80%, a deeper re-check is recommended`,
  },
  compare: {
    heroTitle: "Endpoint Comparison",
    heroDesc:
      "Probe two endpoints concurrently and overlay their color distributions in [0, 100]³ RGB space.",
    sideALabel: "Endpoint A Reference",
    sideBLabel: "Endpoint B Candidate",
    swapSides: "Swap A ⇄ B",
    startBtn: "Start Comparison",
    stopBtn: "Stop",
    sideAProgress: "Endpoint A",
    sideBProgress: "Endpoint B",
    dnaTitle: "Endpoint A / B Color Strip Comparison",
    dnaSubtitle: "Compare probe color distributions between both endpoints (regularized energy distance)",
    cubeSubtitle: "Overlaid RGB100 point clouds for Endpoint A (◎ circles) and Endpoint B (◆ diamonds)",
    permLabel: "Two-sample permutation p-value",
    samplingTitle: "Sampling Setup",
    deepTitle: "Deep Inspection",
  },
  library: {
    heroTitle: (countLabel) => `Fingerprint Library (${countLabel} Models)`,
    heroDesc:
      "Browse signature swatches and probe distributions across built-in models, or enroll a custom baseline.",
    searchPlaceholder: "Search model ID, alias, or family (e.g. gpt-6.2, grok, minimax, deepseek)...",
    enrollBtn: "+ Enroll Baseline",
    allVendors: "All",
    otherVendors: "Other",
    myBaselines: "My Baselines",
    stealthOnly: "Stealth Canary only",
    sortLabel: "Sort",
    sortName: "Name",
    sortCells: "Cells",
    sortPoints: "Samples",
    cellsUnit: "cells",
    pointsUnit: "pts",
    customBadge: "Custom",
    canaryBadge: "Stealth Canary",
    emptyState: "No matching fingerprints found.",
    inspectorTitle: "Fingerprint Inspector",
    inspectorSwatches: "Signature Swatches",
    inspectorProbes: "Per-Probe Color Distribution",
    inspectorStandardTab: "Standard Probes",
    inspectorStealthTab: "Stealth Probes (CSS/JSON)",
    inspectorVerifyBtn: "Verify this model",
    inspectorDelete: "Delete Custom Baseline",
    inspectorDeleteConfirm: "Confirm delete?",
    inspectorDeleteCancel: "Cancel",
    enrollTitle: "Enroll New Baseline",
    enrollDesc:
      "Run a full probe sweep against your endpoint and store its fingerprint in this browser's localStorage (no API keys stored).",
    enrollIdLabel: "Baseline ID",
    enrollDisplayNameLabel: "Display Name",
    enrollVendorLabel: "Vendor",
    enrollFamilyLabel: "Model Family",
    enrollSubmitBtn: "Sample & Save Baseline",
    legendSwatches: "6 swatches are the model's signature colors",
    legendCounts: "cells / sample points",
    resetFilters: "Clear filters",
    enrollIdInvalid: "Enter a baseline ID",
  },
  settings: {
    appearanceLabel: "Appearance",
    appearanceSystem: "System",
    appearanceLight: "Light",
    appearanceDark: "Dark",
    languageLabel: "Language",
    concurrencyLabel: "Default Concurrency",
    concurrencyHint: "Parallel probe calls (1–12, recommended 6)",
    privacyTitle: "Public Edition Privacy & Local Data",
    privacyDesc:
      "API keys stay in tab memory only — never written to localStorage, cookies, or server logs. Edge Relay performs stateless memory pass-through; Browser Direct never touches our edge. All permutation statistics and 3D geometry run locally in your browser.",
    customBaselinesLabel: (count) => `Custom baselines in this browser: ${count}`,
    clearBaselinesBtn: "Clear Custom Baselines",
    clearBaselinesConfirm: "Clear all custom baselines stored in this browser?",
    cliHint: "For local terminal or private intranet CLI / TUI audits:",
    aboutTitle: "About HuePrint",
    aboutAuthor: "Tool & Paper Author: Kirarin (kirarin@kirarin.dev)",
    aboutDoi: "HuePrint Preprint DOI: 10.5281/zenodo.24340930",
    aboutLicense: "Licensed under the MIT License.",
    aboutVersion: `Version: v${APP_VERSION}`,
    aboutOriginRepo: "Original repo: SoraStr/HuePrintWeb",
    aboutCredit: "The ModelTrace team thanks Kirarin, the original author of this method.",
    closeBtn: "Done",
    aboutProductName: "ModelPrism",
    labelsLabel: "Hex Labels",
    labelsHint: "The #RRGGBB text under swatches",
    labelsHover: "Hover",
    labelsAlways: "Always",
    densityLabel: "Information Density",
    densityComfy: "Comfy",
    densityCompact: "Compact",
    colorbarLabel: "Top Color Bar",
    colorbarHint: "Show this run's measured colors at the top of the page",
    colorbarOn: "On",
    colorbarOff: "Off",
  },
  easy: {
    hero: {
      eyebrow: "Improved from the HuePrint color fingerprint method",
      title: ["Is the model you're using really", "“itself”", "?"],
      sub: "ModelPrism sends the endpoint dozens of tiny “what's your favorite color?” probes, refracts the answers into a color spectrum and compares it with the built-in model fingerprints. Swaps, downgrades and mixed routing show up at a glance.",
      factKey: "Your API key stays on this page only",
      factLocal: "All comparison runs locally in your browser",
      factLibrary: (countLabel) => `Color fingerprints of ${countLabel} models`,
    },
    steps: {
      target: "Target",
      suspicions: "Suspicions",
      models: "Models",
      run: "Run Check",
    },
    navBack: "Back",
    navNext: "Continue",
    step1Title: "What would you like to check?",
    step1Subtitle: "Pick your endpoint type or goal so ModelPrism selects sensible connection and probe defaults.",
    scenarios: {
      third_party_relay: {
        title: "Third-Party Relay / Aggregator API",
        desc: "Commercial relays, OneAPI / NewAPI / Sub2API gateways, shared pools, or proxy routers.",
      },
      official_cloud: {
        title: "Official or Cloud Provider API",
        desc: "OpenAI, Anthropic, OpenRouter, DeepSeek, Cloudflare, or your own deployment.",
      },
      compare_two: {
        title: "Compare Two Endpoints",
        desc: "Check whether Official vs. Relay, Group A vs. Group B, or Pre/Post update serve the same model.",
      },
    },
    demoEntryLabel: "No API key? Replay offline demo cases (just for fun)",
    demoEntryHint: "Replays built-in example data locally with zero external API calls.",
    step2Title: "What feels suspicious about this endpoint?",
    step2Subtitle: "Select all that apply so ModelPrism plans standard and Stealth cross-checks automatically.",
    step2CompareSubtitle: "Select the concerns behind your A/B comparison to pick depth and Stealth pairing.",
    step2MinOneHint: "Select at least one suspicion or check goal to continue.",
    singleSuspicions: {
      cheap_swap: {
        title: "Suspiciously cheap or feels downgraded",
        desc: "Suspect a flagship model was swapped or downgraded to a cheaper weight tier.",
        note: "Note: Color fingerprinting detects underlying model weight substitution, not reduced thinking budget / reasoning_effort throttling on the same model.",
      },
      mixed_routing: {
        title: "Inconsistent quality across replies",
        desc: "Suspect multiple upstream pools are mixed randomly or via sticky prompt routing.",
      },
      prompt_injection: {
        title: "Odd response style or thousands of extra input tokens",
        desc: "Suspect prepended hidden system prompts skewing behavior, or anti-probe routing on obvious tests.",
      },
      cache_replay: {
        title: "Unnaturally fast or repetitive answers",
        desc: "Suspect response caching, replay, or locked sampling distributions.",
      },
      billing_overhead: {
        title: "Short text output but inflated output tokens",
        desc: "Suspect hidden reasoning overhead or abnormal token billing.",
      },
      unsure: {
        title: "Not sure what is wrong, run a general screen",
        desc: "Bilingual Standard baseline sweep combined with multi-signal anomaly telemetry.",
      },
    },
    compareSuspicions: {
      different_weights: {
        title: "Suspect different underlying model weights",
        desc: "Compare core 3D color distributions across both endpoints.",
      },
      silent_drift: {
        title: "Suspect silent checkpoint drift or gateway shift",
        desc: "Use bilingual 60-call sampling per side to catch moderate drift.",
      },
      stealth_evasion: {
        title: "Suspect prepended prompts or anti-probe routing on one side",
        desc: "Cross-check in implicit CSS/JSON Stealth contexts to strip system-prompt bias.",
      },
    },
    step3Title: "Which models does it expose?",
    step3Subtitle: "Enter Base URL + API Key to fetch /v1/models (or add manually), then select up to 6 models.",
    step3CompareSubtitle: "Enter Endpoint A and Endpoint B credentials and models (with optional model list lookup).",
    fetchModelsBtn: "Fetch Model List",
    fetchingModels: "Fetching…",
    fetchFailedTitle: "Could not fetch /v1/models automatically (endpoint disabled or auth error). Add model IDs manually or pick common models below:",
    onlyLibraryToggle: "Library matches only",
    pickTop3Btn: "Pick 3 flagship models",
    searchModelsPlaceholder: "Filter model IDs (e.g. gpt-6.2, claude, deepseek)…",
    manualAddLabel: "Add model ID(s) manually (comma or newline separated)",
    manualAddPlaceholder: "e.g. gpt-6-luna, claude-opus-5.5, deepseek-v3.2",
    manualAddBtn: "Add to Check Queue",
    fallbackPillsLabel: "Quick add common models:",
    selectedModelsCount: (count, max) => `Selected ${count} / ${max} models`,
    maxModelsWarning: (max) => `Batch limit is ${max} models per run to protect against gateway rate limits.`,
    upgradeDeepToggle: "Upgrade to Deep 4-language check (120 calls)",
    upgradeDeepHint: "Available when probing a single model for subtle cross-lingual shifts.",
    tierLibraryStealth: "In Library / Stealth Ready",
    tierLibraryStandard: "In Library / Standard Only",
    tierBlind: "Unlisted / Blind Check",
    stealthSkippedBadge: "No Stealth baseline for this model; using Standard + injection telemetry",
    budgetSummary: (models, calls) => `Selected ${models} model(s), ~${calls} total calls planned`,
    budgetSelectPrompt: "Select or add at least 1 model from the list first.",
    startCheckBtn: "Start Check",
    compareSideATitle: "Endpoint A (Reference)",
    compareSideBTitle: "Endpoint B (Candidate)",
    compareFetchDropdown: "Pick from fetched list",
    compareSameModelHint: "If Endpoint B model is left empty, it mirrors Endpoint A's model ID.",
    presetLabels: {
      quick: "Quick",
      standard: "Standard",
      deep: "Deep",
      stealth: "Stealth",
      stage2: "Stage-2",
      stealth_stage2: "Stealth Stage-2",
      standard_stage2: "Standard Stage-2",
      deep_stage2: "Deep Stage-2",
    },
    compareBudgetSummary: (rounds, calls) => `${rounds}, ~${calls} total calls planned`,
    compareNeedUrl: "Enter the endpoint URL first to fetch its model list.",
    compareStartBlocked: (needAUrl, needAModel, needBUrl) => {
      const missing = [
        needAUrl && "Endpoint A URL",
        needAModel && "Endpoint A model",
        needBUrl && "Endpoint B URL",
      ].filter(Boolean);
      return `Fill in before starting: ${missing.join(", ")}.`;
    },
    emptyFieldTag: "Not set",
    step4Title: "Site Sweep & Health Report",
    runningQueueProgress: (current, total, modelId, roundLabel) =>
      `Probing model ${current} / ${total}: ${modelId} (${roundLabel})`,
    runningCompareProgress: (roundLabel) => `Comparing Endpoint A & B (${roundLabel})`,
    roundStandardLabel: "Standard Sweep",
    roundStealthLabel: "Stealth Sweep",
    abortBtn: "Stop Remaining Checks",
    abortedNotice: "Remaining queue stopped by user. Completed model results are preserved below.",
    abortedEmptyNotice: "Stopped by user before any model finished. Go back one step to start again.",
    reportTitle: "Site Health Summary",
    checklistTitle: "Your Suspicion Checklist",
    accessNotesTitle: "Observed Access Characteristics",
    modelsSectionTitle: "Per-Model Findings",
    expandEvidenceBtn: "Show TOP-5",
    collapseEvidenceBtn: "Hide TOP-5",
    openInExpertBtn: "Inspect in Expert Mode",
    openStandardInExpertBtn: "Open Standard in Expert Mode",
    openStealthInExpertBtn: "Open Stealth in Expert Mode",
    retryModelBtn: "Retry Model",
    exportSiteJsonBtn: "Export Full Report JSON",
    restartBtn: "New Check",
    scoreStandardLabel: "Standard",
    scoreStealthLabel: "Stealth",
    statusLabels: {
      verified_match: "Verified Match",
      base_match_with_prompt_offset: "Base Match (System Prompt Offset)",
      suspected_anti_probe: "Suspected Anti-Probe Routing",
      mismatch_confirmed: "Mismatch Detected",
      mismatch_unattributed: "Abnormal / Unattributed",
      blind_completed: "Blind Screen Done",
      failed: "Check Failed",
    },
    checkingClearLabel: "Checking: No anomaly so far",
    checkStatusLabels: {
      clear: "No Anomaly",
      signal: "Signal Noted",
      confirmed: "Confirmed",
      note: "Scope Note",
      inconclusive: "Inconclusive",
    },
    coverIndexLabel: "Per-model result index",
    sigClaimed: "Claimed baseline",
    sigMeasured: "Measured",
    sigClosest: "Nearest candidate",
    sigThisRun: "this run",
  },
  common: {
    close: "Close",
    loading: "Loading…",
    errorPrefix: "Error: ",
    selectSearchPlaceholder: "Search options…",
    selectNoMatch: "No matching options",
    aborted: "Detection stopped by user.",
    colophon:
      "ModelPrism is a third-party public deployment of the HuePrint color fingerprint method. Open source, MIT License.",
  },
};

export function getWebStrings(locale: Locale): WebStrings {
  return locale === "zh-CN" ? ZH_CN : EN_US;
}
