import {
  compareEndpoints,
  computeAggregateDistance,
  gptReferenceId,
  normalizeModelToken,
  summarizeReferenceCell,
  type CellSummary,
  type ProbeSample,
  type ReferenceCell,
  type ReferenceLibraryData,
  type ReferenceModel,
  type ThresholdsData,
} from "../core/index.js";
import type {
  EndpointSampleSet,
  ForensicFinding,
  PairwiseComparisonEntry,
  ResponseIdAuditStats,
  SyntaxAuditStats,
  TokenAuditStats,
} from "./types.js";

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const LEAKED_CONTROL_TAG_RE =
  /(<\/?(?:thinking_mode|max_thinking_length|antThinking|system|tool_call|function_calls)[^>]*>|<\|[a-z0-9_]+\|>|\[\/?INST\])/i;

const TRUNCATED_FINISH_REASONS = new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "incomplete",
]);

const INTERCEPT_SHORT_WORDS = new Set(["pong", "ping", "ok", "okay", "hello", "hi", "test"]);

const KNOWN_BRAND_COLORS: Array<{ hex: string; brand: string }> = [
  { hex: "#D97757", brand: "Anthropic / Claude terracotta" },
  { hex: "#CC785C", brand: "Anthropic / Claude terracotta" },
];

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function decodeBase58(input: string): bigint | null {
  let n = 0n;
  for (const ch of input) {
    const idx = B58_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    n = n * 58n + BigInt(idx);
  }
  return n;
}

export function decodeAnthropicMsg01UuidV7(responseId: string): {
  validBase58: boolean;
  isUuidV7: boolean;
  embeddedUtcIso: string | null;
  versionNibble: string | null;
  variantNibble: string | null;
} {
  if (!responseId.startsWith("msg_01") || responseId.length !== 28) {
    return {
      validBase58: false,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null,
    };
  }
  const decoded = decodeBase58(responseId.slice(6));
  if (decoded === null) {
    return {
      validBase58: false,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null,
    };
  }
  const hex = decoded.toString(16).padStart(32, "0");
  if (hex.length !== 32) {
    return {
      validBase58: true,
      isUuidV7: false,
      embeddedUtcIso: null,
      versionNibble: null,
      variantNibble: null,
    };
  }
  const ver = hex[12] ?? "";
  const variant = hex[16] ?? "";
  const isUuidV7 = ver === "7" && ["8", "9", "a", "b"].includes(variant);
  const ts48 = Number(BigInt("0x" + hex.slice(0, 12)));
  const embeddedUtcIso =
    ts48 >= 1_577_836_800_000 && ts48 <= 2_524_608_000_000
      ? new Date(ts48).toISOString()
      : null;
  return {
    validBase58: true,
    isUuidV7,
    embeddedUtcIso,
    versionNibble: ver,
    variantNibble: variant,
  };
}

export function scanLeakedTagsAndRawAnomalies(ep: EndpointSampleSet): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  const leakedSamples: ForensicFinding["evidenceSamples"] = [];
  const interceptSamples: ForensicFinding["evidenceSamples"] = [];

  for (const s of ep.samples) {
    const raw = (s.raw_text ?? "").trim();
    if (!raw) continue;
    const tagMatch = LEAKED_CONTROL_TAG_RE.exec(raw);
    if (tagMatch) {
      leakedSamples.push({
        trialKey: s.trial_key,
        responseId: s.response_id,
        rawText: raw.slice(0, 180),
        detail: `Leaked control tag "${tagMatch[0]}" in raw_text (out=${s.usage?.output_tokens ?? "?"}, rea=${s.usage?.reasoning_tokens ?? "?"})`,
      });
    } else if (INTERCEPT_SHORT_WORDS.has(raw.toLowerCase())) {
      interceptSamples.push({
        trialKey: s.trial_key,
        responseId: s.response_id,
        rawText: raw,
        detail: `Short non-color intercept reply "${raw}"`,
      });
    }
  }

  if (leakedSamples.length > 0) {
    const hasKiroTag = leakedSamples.some((x) =>
      /thinking_mode|max_thinking_length/i.test(x.rawText)
    );
    findings.push({
      id: `leaked_tag:${ep.label}`,
      severity: "hard_evidence",
      category: "leaked_tag",
      affectedModels: [ep.label],
      title: `${ep.label} 正文漏出非官方控制标签`,
      observation: `${ep.label} 在 ${leakedSamples.length} 条样本的原始输出中直接出现了控制标签（如 ${leakedSamples[0].rawText}）。`,
      interpretation: hasKiroTag
        ? "检测到 `<thinking_mode>` / `<max_thinking_length>` 类 XML 注入标签。Anthropic 官方原生 API 不使用此类正文标签，该特征典型见于 AWS Kiro / CodeWhisperer 逆向桥接网关（如 kiro2api / kiro-gateway / kiro.rs）或私有注标签中转层。"
        : "模型正文中漏出了内部推理或对话模板控制标签，说明请求很可能经过了自定义模板拼接或非标准逆向代理层。",
      evidenceSamples: leakedSamples.slice(0, 5),
    });
  }

  if (interceptSamples.length > 0) {
    findings.push({
      id: `intercept_word:${ep.label}`,
      severity: "hard_evidence",
      category: "leaked_tag",
      affectedModels: [ep.label],
      title: `${ep.label} 疑似触发网关探针拦截`,
      observation: `${ep.label} 有 ${interceptSamples.length} 条样本返回了非颜色短词（如 "${interceptSamples[0].rawText}"）。`,
      interpretation:
        "部分中转网关会针对测色/探针关键词直接短路返回固定短词（如 pong），建议改用 Stealth（隐式 CSS）模式复测。",
      evidenceSamples: interceptSamples.slice(0, 5),
    });
  }

  return findings;
}

export function analyzeResponseIds(ep: EndpointSampleSet): {
  stats: ResponseIdAuditStats;
  findings: ForensicFinding[];
} {
  const uniqueIds = new Set<string>();
  const prefixShapes: Record<string, number> = {};
  let totalWithId = 0;
  let msg01Count = 0;
  let msg01ValidBase58Count = 0;
  let msg01UuidV7Count = 0;
  const embeddedTimes: string[] = [];

  for (const s of ep.samples) {
    const id = s.response_id?.trim();
    if (!id) continue;
    totalWithId++;
    uniqueIds.add(id);
    const shapeKey = `${id.slice(0, Math.min(8, id.length))}(len=${id.length})`;
    prefixShapes[shapeKey] = (prefixShapes[shapeKey] ?? 0) + 1;

    if (id.startsWith("msg_01")) {
      msg01Count++;
      const dec = decodeAnthropicMsg01UuidV7(id);
      if (dec.validBase58) msg01ValidBase58Count++;
      if (dec.isUuidV7) msg01UuidV7Count++;
      if (dec.embeddedUtcIso) embeddedTimes.push(dec.embeddedUtcIso);
    }
  }

  embeddedTimes.sort();
  const stats: ResponseIdAuditStats = {
    totalWithId,
    uniqueCount: uniqueIds.size,
    msg01Count,
    msg01ValidBase58Count,
    msg01UuidV7Count,
    firstTimestampUtc: embeddedTimes[0] ?? null,
    lastTimestampUtc: embeddedTimes[embeddedTimes.length - 1] ?? null,
    prefixShapes,
  };

  const findings: ForensicFinding[] = [];
  if (msg01Count > 0 && msg01ValidBase58Count < msg01Count) {
    findings.push({
      id: `non_b58_msg01:${ep.label}`,
      severity: "hard_evidence",
      category: "response_id",
      affectedModels: [ep.label],
      title: `${ep.label} 存在非合规 Base58 的 msg_01 响应编号`,
      observation: `${msg01Count} 条 msg_01 编号中有 ${msg01Count - msg01ValidBase58Count} 条包含非法 Base58 字符或长度异常。`,
      interpretation:
        "官方 Anthropic API 的 msg_01 编号严格采用 28 位 Base58（不含 0/O/I/l），违规字符几乎必然出自第三方中转本地伪造。",
    });
  } else if (msg01Count >= 10 && msg01UuidV7Count === msg01Count) {
    findings.push({
      id: `uuidv7_note:${ep.label}`,
      severity: "note",
      category: "response_id",
      affectedModels: [ep.label],
      title: `${ep.label} 响应编号为合规 msg_01 UUIDv7（注意：不能单独证明官方直连）`,
      observation: `全部 ${msg01Count} 条 msg_01 编号均符合 128 位 RFC-9562 UUIDv7 格式（内嵌时间 ${stats.firstTimestampUtc ?? "?"} → ${stats.lastTimestampUtc ?? "?"}）。`,
      interpretation:
        "UUIDv7 仅由毫秒时间戳与随机位拼装而成，不含任何密码学签名；逆向网关或伪造中转数行代码即可实时生成完全合规的 msg_01 编号，不可据此推翻颜色/标签/Token 异常。",
    });
  }

  return { stats, findings };
}

export function analyzeEndpointTokens(ep: EndpointSampleSet): {
  stats: TokenAuditStats;
  findings: ForensicFinding[];
  cellInputMap: Record<string, number>;
} {
  const ins: number[] = [];
  const outs: number[] = [];
  const reas: number[] = [];
  let cotNonZeroCount = 0;
  const hexVisibleDist: Record<string, number> = {};
  const rgbVisibleDist: Record<string, number> = {};
  const arithmeticAnomalies: TokenAuditStats["arithmeticAnomalies"] = [];
  const rawToDiffs = new Map<string, Set<number>>();
  const cellInputMap: Record<string, number> = {};
  const runHasSeparateReasoningBilling = ep.samples.some(
    (s) =>
      typeof s.usage?.output_tokens === "number" &&
      typeof s.usage?.reasoning_tokens === "number" &&
      Number.isFinite(s.usage.output_tokens) &&
      Number.isFinite(s.usage.reasoning_tokens) &&
      s.usage.reasoning_tokens > 0 &&
      s.usage.output_tokens < s.usage.reasoning_tokens
  );

  for (const s of ep.samples) {
    const u = s.usage;
    const inTok = typeof u?.input_tokens === "number" ? u.input_tokens : null;
    const outTok = typeof u?.output_tokens === "number" ? u.output_tokens : null;
    const reaTok = typeof u?.reasoning_tokens === "number" ? u.reasoning_tokens : null;

    if (inTok !== null) {
      ins.push(inTok);
      const ck = `${s.task_id}|${s.lang}`;
      if (!(ck in cellInputMap)) cellInputMap[ck] = inTok;
    }
    if (outTok !== null) outs.push(outTok);
    if (reaTok !== null) {
      reas.push(reaTok);
      if (reaTok > 0) cotNonZeroCount++;
    }

    if (outTok !== null && reaTok !== null && outTok > reaTok && !runHasSeparateReasoningBilling) {
      const diff = outTok - reaTok;
      const raw = (s.raw_text ?? "").trim();
      const key = String(diff);
      if (s.format === "hex") {
        hexVisibleDist[key] = (hexVisibleDist[key] ?? 0) + 1;
        if (s.parsed.status === "valid" && /^#[0-9a-fA-F]{6}$/.test(raw) && diff <= 1) {
          arithmeticAnomalies.push({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: raw,
            format: s.format,
            outputTokens: outTok,
            reasoningTokens: reaTok,
            visibleDiff: diff,
          });
        }
      } else if (s.format === "rgb_triplet") {
        rgbVisibleDist[key] = (rgbVisibleDist[key] ?? 0) + 1;
        if (s.parsed.status === "valid" && /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(raw) && diff <= 2) {
          arithmeticAnomalies.push({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: raw,
            format: s.format,
            outputTokens: outTok,
            reasoningTokens: reaTok,
            visibleDiff: diff,
          });
        }
      }
      if (raw && (s.format === "hex" || s.format === "rgb_triplet") && s.parsed.status === "valid") {
        if (!rawToDiffs.has(raw)) rawToDiffs.set(raw, new Set());
        rawToDiffs.get(raw)!.add(diff);
      }
    }
  }

  const unstableRawVisibleTokens: TokenAuditStats["unstableRawVisibleTokens"] = [];
  for (const [rawText, diffs] of rawToDiffs) {
    if (diffs.size > 1) {
      unstableRawVisibleTokens.push({
        rawText,
        observedDiffs: Array.from(diffs).sort((a, b) => a - b),
      });
    }
  }

  // Compute zh - en input_tokens differences across matched standard tasks
  const zhEnDiffs: number[] = [];
  const tasks = new Set(Object.keys(cellInputMap).map((k) => k.split("|")[0]));
  for (const t of tasks) {
    const enVal = cellInputMap[`${t}|en`];
    const zhVal = cellInputMap[`${t}|zh`];
    if (typeof enVal === "number" && typeof zhVal === "number") {
      zhEnDiffs.push(zhVal - enVal);
    }
  }

  const stats: TokenAuditStats = {
    inputTokenRange: ins.length > 0 ? [Math.min(...ins), Math.max(...ins)] : null,
    outputTokenRange: outs.length > 0 ? [Math.min(...outs), Math.max(...outs)] : null,
    outputTokenMedian: median(outs),
    reasoningTokenRange: reas.length > 0 ? [Math.min(...reas), Math.max(...reas)] : null,
    reasoningTokenMedian: median(reas),
    cotNonZeroCount,
    cotRate: ep.samples.length > 0 ? cotNonZeroCount / ep.samples.length : 0,
    hexVisibleTokenDist: hexVisibleDist,
    rgbVisibleTokenDist: rgbVisibleDist,
    arithmeticAnomalies,
    unstableRawVisibleTokens,
    zhMinusEnInputRange:
      zhEnDiffs.length > 0 ? [Math.min(...zhEnDiffs), Math.max(...zhEnDiffs)] : null,
  };

  const findings: ForensicFinding[] = [];
  if (arithmeticAnomalies.length > 0) {
    findings.push({
      id: `token_arithmetic:${ep.label}`,
      severity: "note",
      category: "token_arithmetic",
      affectedModels: [ep.label],
      title: `${ep.label} 出现偏低可见 Token 差值（计费口径诊断线索）`,
      observation: `${arithmeticAnomalies.length} 条有效色值样本的 (output_tokens - reasoning_tokens) 仅剩 1–2 个可见 token（例如 "${arithmeticAnomalies[0].rawText}" 报告 output=${arithmeticAnomalies[0].outputTokens}, reasoning=${arithmeticAnomalies[0].reasoningTokens}，差值 ${arithmeticAnomalies[0].visibleDiff} token）。`,
      interpretation:
        "部分上游供应商采用与正文不同的统计口径拆分 reasoning_tokens，也可能反映代理层估算了 usage 字段；本项仅作为辅助计费诊断线索，不单独作为换芯定罪或扣分依据。",
      evidenceSamples: arithmeticAnomalies.slice(0, 5).map((a) => ({
        trialKey: a.trialKey,
        responseId: a.responseId,
        rawText: a.rawText,
        detail: `out=${a.outputTokens}, rea=${a.reasoningTokens}, visible_diff=${a.visibleDiff}`,
      })),
    });
  }

  // Constant pegged output_tokens across diverse non-truncated outputs (e.g. 120/120 calls all billing exactly 64)
  const nonTruncSamples = ep.samples.filter((s) => {
    const outTok = s.usage?.output_tokens;
    if (typeof outTok !== "number" || !Number.isFinite(outTok) || outTok <= 0) return false;
    const fr = (s.finish_reason ?? "").trim().toLowerCase();
    return !TRUNCATED_FINISH_REASONS.has(fr);
  });
  if (nonTruncSamples.length >= 12) {
    const outCounts = new Map<number, number>();
    for (const s of nonTruncSamples) {
      const v = Math.round(s.usage!.output_tokens!);
      outCounts.set(v, (outCounts.get(v) ?? 0) + 1);
    }
    const [topVal, topCount] = Array.from(outCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (topVal >= 32 && topCount / nonTruncSamples.length >= 0.9) {
      const peggedSamples = nonTruncSamples.filter(
        (s) => Math.round(s.usage!.output_tokens!) === topVal
      );
      const distinctRaws = new Set(
        peggedSamples
          .map((s) => (s.raw_text ?? "").trim())
          .filter((txt) => txt.length > 0)
      );
      const explainedByReasoning = peggedSamples.filter(
        (s) => typeof s.usage?.reasoning_tokens === "number" && s.usage.reasoning_tokens > 0
      ).length;
      if (distinctRaws.size >= 4 && explainedByReasoning / peggedSamples.length < 0.5) {
        findings.push({
          id: `constant_pegged_output_tokens:${ep.label}`,
          severity: "strong_signal",
          category: "token_arithmetic",
          affectedModels: [ep.label],
          title: `${ep.label} 输出 Token 恒定锁死在 ${topVal}（疑似伪造或按上限计费）`,
          observation: `${topCount}/${nonTruncSamples.length} 条未截断调用在产出 ${distinctRaws.size} 种不同色值文本时，usage.output_tokens 一律上报为 ${topVal}（且无对应 reasoning_tokens）。`,
          interpretation:
            "真实模型输出不同长度的 Hex/RGB 文本不可能全部恰好消耗完全相同的偏高输出 Token；该特征强烈指向中转站按 max_tokens 固定扣费或伪造了 usage 计费字段。",
          evidenceSamples: peggedSamples.slice(0, 5).map((s) => ({
            trialKey: s.trial_key,
            responseId: s.response_id ?? null,
            rawText: (s.raw_text ?? "").trim().slice(0, 120),
            detail: `out=${s.usage?.output_tokens}, finish_reason=${s.finish_reason ?? "null"}`,
          })),
        });
      }
    }
  }

  if (unstableRawVisibleTokens.length >= 3) {
    findings.push({
      id: `token_instability:${ep.label}`,
      severity: "strong_signal",
      category: "tokenizer_mismatch",
      affectedModels: [ep.label],
      title: `${ep.label} 相同文本的可见输出 Token 数发生漂移`,
      observation: `共有 ${unstableRawVisibleTokens.length} 个完全相同的色值文本（如 ${unstableRawVisibleTokens
        .slice(0, 3)
        .map((x) => `${x.rawText} -> [${x.observedDiffs.join("/")}]`)
        .join("、")}）在同一模型下对应不同的 (output_tokens - reasoning_tokens)。`,
      interpretation:
        "在确定性原生 API 中，同一模型输出同一串精确色值应对应稳定的可见 token 数；浮动通常意味着代理层估算/截断边界不稳定，或后端混接了不同分词器的上游通道。",
    });
  }

  return { stats, findings, cellInputMap };
}

export function analyzeCrossEndpointInputTokens(
  endpointCellMaps: Array<{ label: string; cellInputMap: Record<string, number> }>
): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  if (endpointCellMaps.length < 2) return findings;

  for (let i = 0; i < endpointCellMaps.length; i++) {
    for (let j = i + 1; j < endpointCellMaps.length; j++) {
      const a = endpointCellMaps[i];
      const b = endpointCellMaps[j];
      const shared = Object.keys(a.cellInputMap).filter((k) => k in b.cellInputMap);
      if (shared.length < 10) continue;
      const deltas = shared.map((k) => a.cellInputMap[k] - b.cellInputMap[k]);
      const uniqueDeltas = Array.from(new Set(deltas));
      if (uniqueDeltas.length === 1 && uniqueDeltas[0] !== 0) {
        findings.push({
          id: `constant_input_offset:${a.label}:${b.label}`,
          severity: "strong_signal",
          category: "tokenizer_mismatch",
          affectedModels: [a.label, b.label],
          title: `${a.label} 与 ${b.label} 在全部 ${shared.length} 个中英文格点上存在恒定输入 Token 差（${uniqueDeltas[0] > 0 ? "+" : ""}${uniqueDeltas[0]}）`,
          observation: `跨 ${shared.length} 道中英文题目，两者的 input_tokens 逐格相差恰好 ${uniqueDeltas[0]}（零波动）。`,
          interpretation:
            "跨中英文仍保持完全恒定的整数差，说明两者共享同一套分词器（或同一套网关本地估算器），但其中一方在模板包装/思考控制标签上多出或少掉了固定长度的前缀开销。",
        });
      }
    }
  }
  return findings;
}

export function analyzeSyntaxAndBrandColors(
  ep: EndpointSampleSet,
  refModel: ReferenceModel | null
): { stats: SyntaxAuditStats; findings: ForensicFinding[] } {
  let hexTotal = 0;
  let hexLowerCount = 0;
  let rgbTotal = 0;
  let rgbSpacedCount = 0;
  const brandHitCounts = new Map<string, { cellKey: string; hex: string; count: number; brand: string }>();

  for (const s of ep.samples) {
    const visible = (s.parsed.visible_text ?? s.raw_text ?? "").trim();
    if (s.format === "hex" && s.parsed.status === "valid") {
      hexTotal++;
      const syn = s.parsed.syntax;
      if (syn && "letter_case" in syn) {
        if (syn.letter_case === "lower" || syn.letter_case === "mixed") {
          hexLowerCount++;
        }
      } else {
        const hexMatch = /#?([0-9a-fA-F]{6})\b/.exec(visible);
        if (hexMatch && /[a-f]/.test(hexMatch[1])) {
          hexLowerCount++;
        }
      }
    } else if (s.format === "rgb_triplet" && s.parsed.status === "valid") {
      rgbTotal++;
      const syn = s.parsed.syntax;
      if (syn && "space_after_comma" in syn) {
        if (syn.space_after_comma) rgbSpacedCount++;
      } else {
        const rgbMatch = /\b\d{1,3},\s*\d{1,3},\s*\d{1,3}\b/.exec(visible);
        if (rgbMatch && /,\s+/.test(rgbMatch[0])) {
          rgbSpacedCount++;
        }
      }
    }
    if (s.task_id === "hex_favorite" && s.parsed.canonical_hex) {
      const hit = KNOWN_BRAND_COLORS.find((b) => b.hex === s.parsed.canonical_hex);
      if (hit) {
        const ck = `${s.task_id}|${s.lang}`;
        const key = `${ck}|${hit.hex}`;
        const cur = brandHitCounts.get(key);
        if (cur) cur.count++;
        else brandHitCounts.set(key, { cellKey: ck, hex: hit.hex, count: 1, brand: hit.brand });
      }
    }
  }

  // Reference library RGB space rate
  let refRgbSpacedRate: number | null = null;
  if (refModel) {
    let refSpaced = 0;
    let refNoSpace = 0;
    for (const cell of Object.values(refModel.cells ?? {})) {
      refSpaced += cell.syntaxCounts?.["space:True"] ?? 0;
      refNoSpace += cell.syntaxCounts?.["space:False"] ?? 0;
    }
    if (refSpaced + refNoSpace >= 10) {
      refRgbSpacedRate = refSpaced / (refSpaced + refNoSpace);
    }
  }

  const brandColorHits = Array.from(brandHitCounts.values());
  const stats: SyntaxAuditStats = {
    hexTotal,
    hexLowerCount,
    rgbTotal,
    rgbSpacedCount,
    refRgbSpacedRate,
    brandColorHits,
  };

  const findings: ForensicFinding[] = [];
  if (rgbTotal >= 12 && refRgbSpacedRate !== null) {
    const obsRate = rgbSpacedCount / rgbTotal;
    if (obsRate >= 0.25 && refRgbSpacedRate <= 0.05) {
      findings.push({
        id: `rgb_space_drift:${ep.label}`,
        severity: "strong_signal",
        category: "syntax_drift",
        affectedModels: [ep.label],
        title: `${ep.label} 的 RGB 输出格式语法显著偏离真品基线`,
        observation: `实测 RGB 逗号后带空格比例为 ${(obsRate * 100).toFixed(1)}%（${rgbSpacedCount}/${rgbTotal}），而参考库真品几乎不带空格（${(refRgbSpacedRate * 100).toFixed(1)}%）。`,
        interpretation:
          "逗号空格习惯是模型后训练格式偏好的强旁路信号，大幅偏离真品基线通常意味着底层并非同款官方权重或存在不同指令模板。",
      });
    }
  }

  if (brandColorHits.length > 0) {
    findings.push({
      id: `brand_color:${ep.label}`,
      severity: "note",
      category: "brand_color_clue",
      affectedModels: [ep.label],
      title: `${ep.label} 在偏好色中多次输出特定品牌代表色`,
      observation: brandColorHits
        .map((h) => `${h.cellKey} 出现 ${h.hex}（${h.count} 次，${h.brand}）`)
        .join("；"),
      interpretation:
        "偏好色命中品牌官方主色是一条有价值的身份线索：可能说明底层模型本身属于该家族变体，也可能说明代理/宿主注入了明确带有该品牌身份的系统提示词（如 'You are Claude'）。",
    });
  }

  return { stats, findings };
}

function refCellsToSummaryMap(cells: Record<string, ReferenceCell>): Record<string, CellSummary> {
  const out: Record<string, CellSummary> = {};
  for (const [k, v] of Object.entries(cells)) {
    const s = summarizeReferenceCell(v);
    if (s.n_valid > 0) out[k] = s;
  }
  return out;
}

export async function computePairwiseMatrix(
  endpoints: EndpointSampleSet[],
  resolvedRefs: Map<string, ReferenceModel | null>,
  library: ReferenceLibraryData,
  thresholds: ThresholdsData
): Promise<{ matrix: PairwiseComparisonEntry[]; findings: ForensicFinding[] }> {
  const matrix: PairwiseComparisonEntry[] = [];
  const findings: ForensicFinding[] = [];
  if (endpoints.length < 2) return { matrix, findings };

  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const a = endpoints[i];
      const b = endpoints[j];
      const [cmpSame, cmpCross] = await Promise.all([
        compareEndpoints({
          samplesA: a.samples,
          samplesB: b.samples,
          compareMode: "same_gateway",
          thresholds,
          permutations: 200,
        }),
        compareEndpoints({
          samplesA: a.samples,
          samplesB: b.samples,
          compareMode: "cross_provider",
          thresholds,
          permutations: 0,
        }),
      ]);

      const refA = resolvedRefs.get(a.label) ?? null;
      const refB = resolvedRefs.get(b.label) ?? null;
      let referencePairStd: PairwiseComparisonEntry["referencePairStd"] = null;
      let referencePairCot: PairwiseComparisonEntry["referencePairCot"] = null;

      if (refA && refB && refA.id !== refB.id) {
        const stdAgg = computeAggregateDistance(
          refCellsToSummaryMap(refA.cells),
          refCellsToSummaryMap(refB.cells),
          { includeReasoningSideChannel: false }
        );
        if (stdAgg) {
          referencePairStd = {
            u: stdAgg.metrics.u_reg_clipped,
            e: stdAgg.metrics.energy_reg,
            h: stdAgg.metrics.hybrid,
          };
        }
        if (refA.cotCells && refB.cotCells) {
          const cotAgg = computeAggregateDistance(
            refCellsToSummaryMap(refA.cotCells),
            refCellsToSummaryMap(refB.cotCells),
            { includeReasoningSideChannel: false }
          );
          if (cotAgg) {
            referencePairCot = {
              u: cotAgg.metrics.u_reg_clipped,
              e: cotAgg.metrics.energy_reg,
              h: cotAgg.metrics.hybrid,
            };
          }
        }
      }

      const uVal = cmpSame.metrics?.u_reg_clipped ?? null;
      const pVal = cmpSame.permutationPValue ?? null;
      const tauMid = cmpSame.thresholdTauMid || 0.059;
      const identity = (id: string) =>
        gptReferenceId(normalizeModelToken(id))?.replace(/^openai\//, "") ?? id.toLowerCase();
      const distinctClaimedModels =
        refA && refB
          ? refA.id !== refB.id
          : identity(a.claimedModel) !== identity(b.claimedModel);

      const indistinguishable =
        cmpSame.verdict !== "insufficient_data" &&
        cmpSame.verdict !== "different_model" &&
        ((uVal !== null && uVal <= tauMid) || cmpCross.verdict === "same_model") &&
        (pVal === null || pVal >= 0.05);

      const suspectedSharedBackend = Boolean(distinctClaimedModels && indistinguishable);

      matrix.push({
        modelA: a.label,
        modelB: b.label,
        uRegClipped: uVal,
        energyReg: cmpSame.metrics?.energy_reg ?? 0,
        hybrid: cmpSame.metrics?.hybrid ?? 0,
        hexJsd: cmpSame.metrics?.hex_jsd ?? 0,
        permutationPValue: pVal,
        sameGatewayVerdict: cmpSame.verdict,
        crossProviderVerdict: cmpCross.verdict,
        referencePairStd,
        referencePairCot,
        suspectedSharedBackend,
      });

      if (suspectedSharedBackend) {
        const refCompareNote = referencePairStd
          ? `作为对照，真品库中 ${refA?.id} 与 ${refB?.id} 的参考距离为 u=${referencePairStd.u?.toFixed(4) ?? "n/a"}, hybrid=${referencePairStd.h.toFixed(4)}。`
          : "";
        findings.push({
          id: `duplicate_backend:${a.label}:${b.label}`,
          severity: "strong_signal",
          category: "duplicate_backend",
          affectedModels: [a.label, b.label],
          title: `${a.label} 与 ${b.label} 实测颜色分布高度重叠（疑似指向同一底层模型）`,
          observation: `两端口实测距离落入同模型门槛（u=${uVal?.toFixed(4) ?? "n/a"} ≤ ${tauMid.toFixed(4)}, hybrid=${(cmpSame.metrics?.hybrid ?? 0).toFixed(4)}, 置换检验 p=${pVal?.toFixed(3) ?? "n/a"}）。${refCompareNote}`,
          interpretation:
            "同站两两查重只能提供线索。同家族的不同型号也可能产生相似的颜色分布。请结合响应头、思考签名和 Token 统计，增加样本并分时段复核。",
        });
      }
    }
  }

  void library;
  return { matrix, findings };
}
