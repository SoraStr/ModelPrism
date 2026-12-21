import type {
  AnthropicSignatureHeader,
  Locale,
  ProbeSample,
  SamplesSignatureFValueSummary,
  SignatureFValueEntry,
} from "./types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAUDE_MODEL_HINT_RE = /(?:^|[/:_.\s-])claude(?:[-._/\s]|$)/i;

const B64_LOOKUP = new Int16Array(128).fill(-1);
{
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < alphabet.length; i++) {
    B64_LOOKUP[alphabet.charCodeAt(i)] = i;
  }
}

/**
 * Pure JS Base64 decoder safe for both browsers and Node (no Buffer dependency)
 * and tolerant of truncated Base64 prefixes (e.g. 16-char `thinking_signature_prefix`).
 */
export function decodeBase64Flexible(raw: string): Uint8Array | null {
  const clean = raw.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (clean.length < 4) return null;

  // Drop trailing 1 dangling sextet (cannot form a complete byte)
  const usableLen = clean.length % 4 === 1 ? clean.length - 1 : clean.length;
  if (usableLen < 4) return null;

  const fullGroups = Math.floor(usableLen / 4);
  const rem = usableLen % 4;
  const outLen = fullGroups * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
  const out = new Uint8Array(outLen);

  let inIdx = 0;
  let outIdx = 0;
  for (let g = 0; g < fullGroups; g++) {
    const c0 = clean.charCodeAt(inIdx++);
    const c1 = clean.charCodeAt(inIdx++);
    const c2 = clean.charCodeAt(inIdx++);
    const c3 = clean.charCodeAt(inIdx++);
    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    const v2 = B64_LOOKUP[c2];
    const v3 = B64_LOOKUP[c3];
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triple >>> 16) & 0xff;
    out[outIdx++] = (triple >>> 8) & 0xff;
    out[outIdx++] = triple & 0xff;
  }

  if (rem === 2) {
    const c0 = clean.charCodeAt(inIdx++);
    const c1 = clean.charCodeAt(inIdx++);
    if (c0 >= 128 || c1 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    if (v0 < 0 || v1 < 0) return null;
    out[outIdx++] = ((v0 << 2) | (v1 >>> 4)) & 0xff;
  } else if (rem === 3) {
    const c0 = clean.charCodeAt(inIdx++);
    const c1 = clean.charCodeAt(inIdx++);
    const c2 = clean.charCodeAt(inIdx++);
    if (c0 >= 128 || c1 >= 128 || c2 >= 128) return null;
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    const v2 = B64_LOOKUP[c2];
    if (v0 < 0 || v1 < 0 || v2 < 0) return null;
    const pair = (v0 << 12) | (v1 << 6) | v2;
    out[outIdx++] = (pair >>> 10) & 0xff;
    out[outIdx++] = (pair >>> 2) & 0xff;
  }

  return out;
}

interface ProtoField {
  fieldNum: number;
  wireType: number;
  varint?: number;
  bytes?: Uint8Array;
  declaredLen?: number;
  truncated?: boolean;
}

function readVarint(buf: Uint8Array, start: number, end: number): { value: number; next: number } | null {
  let pos = start;
  let value = 0;
  let mult = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= end) return null;
    const b = buf[pos++];
    // Preserve integer precision up to 2^53 safely; larger values saturate smoothly
    if (i < 7) {
      value += (b & 0x7f) * mult;
      mult *= 128;
    } else if (i === 7) {
      value += (b & 0x0f) * mult;
    }
    if ((b & 0x80) === 0) {
      return { value, next: pos };
    }
  }
  return null;
}

function parseProtoFields(
  buf: Uint8Array,
  start: number,
  end: number,
  allowTruncatedLenDelim: boolean
): ProtoField[] {
  const fields: ProtoField[] = [];
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos, end);
    if (!tag) break;
    const fieldNum = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (fieldNum <= 0 || fieldNum > 100000) break;
    pos = tag.next;

    if (wireType === 0) {
      const v = readVarint(buf, pos, end);
      if (!v) break;
      fields.push({ fieldNum, wireType, varint: v.value });
      pos = v.next;
    } else if (wireType === 1) {
      if (pos + 8 > end) break;
      fields.push({ fieldNum, wireType, bytes: buf.subarray(pos, pos + 8), declaredLen: 8, truncated: false });
      pos += 8;
    } else if (wireType === 2) {
      const lenVar = readVarint(buf, pos, end);
      if (!lenVar) break;
      const len = lenVar.value;
      pos = lenVar.next;
      if (len < 0 || len > 10_000_000) break;
      if (pos + len <= end) {
        fields.push({
          fieldNum,
          wireType,
          bytes: buf.subarray(pos, pos + len),
          declaredLen: len,
          truncated: false,
        });
        pos += len;
      } else if (allowTruncatedLenDelim) {
        fields.push({
          fieldNum,
          wireType,
          bytes: buf.subarray(pos, end),
          declaredLen: len,
          truncated: true,
        });
        break;
      } else {
        break;
      }
    } else if (wireType === 5) {
      if (pos + 4 > end) break;
      fields.push({ fieldNum, wireType, bytes: buf.subarray(pos, pos + 4), declaredLen: 4, truncated: false });
      pos += 4;
    } else {
      // Unsupported/malformed wire type (3/4/6/7)
      break;
    }
  }
  return fields;
}

function decodeAsciiUtf8(bytes: Uint8Array | undefined, maxLen = 128): string | null {
  if (!bytes || bytes.length === 0 || bytes.length > maxLen) return null;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c < 0x20 || c > 0x7e) return null;
    out += String.fromCharCode(c);
  }
  return out.trim() || null;
}

/**
 * Decode Anthropic's 3-layer nested Protobuf thinking signature (`outer -> mid -> hdr`)
 * into its plaintext header metadata (`outerVersion`, `f1`, `f2`, `f3`, `modelPlaintext`, `f7`, `blockType`, `hasOuterF4`).
 *
 * Works on both full Base64 signatures AND truncated prefixes (>= 12 chars / 9 bytes).
 */
export function decodeAnthropicSignatureHeader(
  sigOrPrefix: string | null | undefined,
  options?: { fromPrefixOnly?: boolean }
): AnthropicSignatureHeader | null {
  if (!sigOrPrefix) return null;
  const clean = sigOrPrefix.trim();
  if (!clean || UUID_RE.test(clean)) return null;

  const buf = decodeBase64Flexible(clean);
  if (!buf || buf.length < 7) return null;

  // Layer 1: outer envelope
  // Claude 5.2/5.5: [f1=4, f2=mid, (f3=1), (f4=32B)]
  // Claude 5.0:     [f1=2, f2=mid, (f3=1)]
  // Claude 4.x:     [f2=mid, (f3=1)] (first byte 0x12)
  const outerFields = parseProtoFields(buf, 0, buf.length, true);
  if (outerFields.length === 0) return null;
  const firstOuter = outerFields[0];
  if (
    !(firstOuter.fieldNum === 1 && firstOuter.wireType === 0) &&
    !(firstOuter.fieldNum === 2 && firstOuter.wireType === 2)
  ) {
    return null;
  }

  const outerF1Field = outerFields.find((f) => f.fieldNum === 1 && f.wireType === 0);
  const outerVersion = outerF1Field?.varint ?? null;
  if (outerVersion !== null && (outerVersion <= 0 || outerVersion > 16)) {
    return null;
  }

  const outerF2Field = outerFields.find((f) => f.fieldNum === 2 && f.wireType === 2);
  if (!outerF2Field || !outerF2Field.bytes || (outerF2Field.declaredLen ?? 0) < 16) {
    return null;
  }

  const hasOuterF4 = outerFields.some(
    (f) => f.fieldNum === 4 && f.wireType === 2 && !f.truncated && (f.declaredLen ?? 0) > 0
  );

  // Layer 2: mid payload (`outer.f2`)
  const midFields = parseProtoFields(outerF2Field.bytes, 0, outerF2Field.bytes.length, true);
  if (midFields.length === 0) return null;
  const midF1Field = midFields[0];
  if (midF1Field.fieldNum !== 1 || midF1Field.wireType !== 2 || !midF1Field.bytes) {
    return null;
  }
  if ((midF1Field.declaredLen ?? 0) < 4 || (midF1Field.declaredLen ?? 0) > 8192) {
    return null;
  }

  // Layer 3: plaintext metadata header (`mid.f1`)
  const hdrFields = parseProtoFields(midF1Field.bytes, 0, midF1Field.bytes.length, true);
  if (hdrFields.length === 0) return null;

  let f1: number | null = null;
  let f2: number | null = null;
  let f3: number | null = null;
  let modelPlaintext: string | null = null;
  let f7: number | null = null;
  let blockType: string | null = null;

  for (const field of hdrFields) {
    if (field.fieldNum === 1 && field.wireType === 0 && f1 === null) {
      f1 = field.varint ?? null;
    } else if (field.fieldNum === 2 && field.wireType === 0 && f2 === null) {
      f2 = field.varint ?? null;
    } else if (field.fieldNum === 3 && field.wireType === 0 && f3 === null) {
      f3 = field.varint ?? null;
    } else if (field.fieldNum === 6 && field.wireType === 2 && !field.truncated && modelPlaintext === null) {
      const s = decodeAsciiUtf8(field.bytes, 128);
      if (s) modelPlaintext = s;
    } else if (field.fieldNum === 7 && field.wireType === 0 && f7 === null) {
      f7 = field.varint ?? null;
    } else if (field.fieldNum === 8 && field.wireType === 2 && !field.truncated && blockType === null) {
      const s = decodeAsciiUtf8(field.bytes, 48);
      if (s) blockType = s;
    }
  }

  if (f1 === null || f1 <= 0 || f1 > 10000) {
    return null;
  }

  // Extra structural guard for 4.x (no outer.f1) so arbitrary base64 bytes starting with 0x12 don't false-match
  if (outerVersion === null) {
    const looksLike4x =
      f3 === 2 ||
      blockType === "thinking" ||
      (modelPlaintext !== null && /claude/i.test(modelPlaintext)) ||
      ((midF1Field.declaredLen ?? 0) >= 16 && f1 === 36);
    if (!looksLike4x) return null;
  }

  const fromPrefixOnly =
    options?.fromPrefixOnly ?? Boolean(outerF2Field.truncated || midF1Field.truncated);

  return {
    outerVersion,
    f1,
    f2,
    f3,
    modelPlaintext,
    f7,
    blockType,
    hasOuterF4,
    fromPrefixOnly,
  };
}

export function isClaudeModelHint(...values: Array<string | null | undefined>): boolean {
  for (const v of values) {
    if (typeof v === "string" && CLAUDE_MODEL_HINT_RE.test(v.trim())) {
      return true;
    }
  }
  return false;
}

/**
 * Aggregate thinking signature Protobuf f-values across a collection of ProbeSamples.
 * Uses pre-decoded `thinking_signature_proto` when present, and falls back to decoding
 * `thinking_signature_prefix` so legacy exported JSONs also resolve f1/f2/outerVersion.
 */
export function summarizeSamplesSignatureFValues(
  samples: readonly ProbeSample[]
): SamplesSignatureFValueSummary {
  let signedSamples = 0;
  let protoSamples = 0;
  let decodedF1Samples = 0;
  let forgedUuidSamples = 0;
  let unparsedSigSamples = 0;
  let outerF4Count = 0;

  const f1Map = new Map<number, number>();
  const f2Set = new Set<number>();
  const outerVerSet = new Set<number | null>();
  const plaintextSet = new Set<string>();

  for (const sample of samples) {
    const t = sample.anthropic_telemetry;
    if (!t) continue;
    const hasSig =
      t.thinking_signature_len > 0 ||
      Boolean(t.thinking_signature_prefix) ||
      Boolean(t.thinking_signature_proto) ||
      t.thinking_signature_kind !== "none";
    if (!hasSig) continue;

    signedSamples += 1;

    if (t.thinking_signature_kind === "fake_uuid") {
      forgedUuidSamples += 1;
      continue;
    }

    const proto =
      t.thinking_signature_proto ??
      (t.thinking_signature_prefix
        ? decodeAnthropicSignatureHeader(t.thinking_signature_prefix, { fromPrefixOnly: true })
        : null);

    if (proto) {
      protoSamples += 1;
      outerVerSet.add(proto.outerVersion);
      if (proto.f1 !== null) {
        decodedF1Samples += 1;
        f1Map.set(proto.f1, (f1Map.get(proto.f1) ?? 0) + 1);
      }
      if (proto.f2 !== null) {
        f2Set.add(proto.f2);
      }
      if (proto.modelPlaintext) {
        plaintextSet.add(proto.modelPlaintext);
      }
      if (proto.hasOuterF4) {
        outerF4Count += 1;
      }
    } else {
      unparsedSigSamples += 1;
    }
  }

  const f1Entries: SignatureFValueEntry[] = Array.from(f1Map.entries())
    .map(([f1, count]) => ({ f1, count }))
    .sort((a, b) => b.count - a.count || a.f1 - b.f1);

  const f2Values = Array.from(f2Set).sort((a, b) => a - b);
  const outerVersions = Array.from(outerVerSet).sort((a, b) => (b ?? -1) - (a ?? -1));
  const plaintextModels = Array.from(plaintextSet).sort();

  const hasOfficialF1 = f1Entries.some((e) => e.f1 === 36);
  const hasNonOfficialF1 = f1Entries.some((e) => e.f1 !== 36);
  const hasVertexF2 = f2Values.includes(2);

  return {
    totalSamples: samples.length,
    signedSamples,
    protoSamples,
    decodedF1Samples,
    forgedUuidSamples,
    unparsedSigSamples,
    f1Entries,
    f2Values,
    outerVersions,
    plaintextModels,
    outerF4Count,
    hasAnySignature: signedSamples > 0,
    hasOfficialF1,
    hasNonOfficialF1,
    hasVertexF2,
  };
}

export function formatOuterVersionLabel(ver: number | null, locale: Locale): string {
  const zh = locale === "zh-CN";
  if (ver === 4) return zh ? "outer v4 (CAQS / 5.2+)" : "outer v4 (CAQS / 5.2+)";
  if (ver === 2) return zh ? "outer v2 (CAIS / 5.0)" : "outer v2 (CAIS / 5.0)";
  if (ver === null) return zh ? "4.x 格式 (E...)" : "4.x format (E...)";
  return `outer v${ver}`;
}

export interface FormattedSignatureFValueView {
  tone: "info" | "warn" | "error";
  headline: string;
  detail: string;
  compactText: string;
}

export function formatSignatureFValueSummary(
  summary: SamplesSignatureFValueSummary,
  locale: Locale
): FormattedSignatureFValueView {
  const zh = locale === "zh-CN";

  if (!summary.hasAnySignature) {
    return {
      tone: "info",
      headline: zh ? "未捕获思考签名" : "No Thinking Signatures Captured",
      detail: zh
        ? "该接口签名被剥离，无法执行。"
        : "Thinking signatures were stripped by this endpoint; cannot run.",
      compactText: zh ? "无思考签名（签名被剥离或未启用思考）" : "No thinking signatures (stripped or thinking disabled)",
    };
  }

  const f1ListStr = summary.f1Entries.map((e) => `f1=${e.f1} (${e.count})`).join(zh ? "、" : ", ");
  const metaParts: string[] = [];

  if (summary.outerVersions.length > 0) {
    metaParts.push(
      summary.outerVersions.map((v) => formatOuterVersionLabel(v, locale)).join(zh ? " / " : " / ")
    );
  }
  if (summary.hasVertexF2) {
    metaParts.push(zh ? "f2=2（Google Vertex 托管）" : "f2=2 (Google Vertex)");
  } else if (summary.f2Values.length > 0) {
    metaParts.push(`f2=${summary.f2Values.join("/")}`);
  }
  if (summary.plaintextModels.length > 0) {
    metaParts.push(
      zh
        ? `头内明文模型 ${summary.plaintextModels.join("、")}`
        : `plaintext model ${summary.plaintextModels.join(", ")}`
    );
  }
  if (summary.outerF4Count > 0) {
    metaParts.push(zh ? `含 outer.f4 (${summary.outerF4Count} 条)` : `outer.f4 (${summary.outerF4Count})`);
  }
  if (summary.forgedUuidSamples > 0) {
    metaParts.push(
      zh ? `伪造 UUID 签名 ${summary.forgedUuidSamples} 条` : `${summary.forgedUuidSamples} forged UUID`
    );
  }
  if (summary.unparsedSigSamples > 0) {
    metaParts.push(
      zh
        ? `未能解析 Protobuf 的签名 ${summary.unparsedSigSamples} 条`
        : `${summary.unparsedSigSamples} non-Protobuf`
    );
  }

  const metaSuffix = metaParts.length > 0 ? (zh ? `（${metaParts.join("；")}）` : ` (${metaParts.join("; ")})`) : "";

  if (summary.forgedUuidSamples > 0 && summary.decodedF1Samples === 0) {
    const headline = zh
      ? `检出伪造 UUID 签名（${summary.forgedUuidSamples}/${summary.totalSamples} 条）`
      : `Forged UUID Signatures Detected (${summary.forgedUuidSamples}/${summary.totalSamples})`;
    const detail = zh
      ? `共捕获 ${summary.signedSamples}/${summary.totalSamples} 条思考签名，其中 ${summary.forgedUuidSamples} 条为合成 UUID 格式，并非 Anthropic Protobuf 签名，无法解出 f1 字段。`
      : `Captured ${summary.signedSamples}/${summary.totalSamples} thinking signatures; ${summary.forgedUuidSamples} are synthetic UUIDs rather than native Anthropic Protobuf signatures.`;
    return {
      tone: "error",
      headline,
      detail,
      compactText: zh ? `伪造 UUID 签名 (${summary.forgedUuidSamples})` : `forged UUID (${summary.forgedUuidSamples})`,
    };
  }

  if (summary.decodedF1Samples === 0) {
    const headline = zh
      ? `未解出 Protobuf f1（共 ${summary.signedSamples} 条非标准签名）`
      : `Protobuf f1 Unavailable (${summary.signedSamples} non-standard signatures)`;
    const detail = zh
      ? `本次采样捕获 ${summary.signedSamples}/${summary.totalSamples} 条思考签名，但不符合 Anthropic Protobuf 三层头结构，未能解析出 f1 字段。`
      : `Captured ${summary.signedSamples}/${summary.totalSamples} thinking signatures, but none matched Anthropic's 3-layer Protobuf header structure.`;
    return {
      tone: "warn",
      headline,
      detail,
      compactText: zh ? `非 Protobuf 签名 (${summary.signedSamples})` : `non-Protobuf (${summary.signedSamples})`,
    };
  }

  const nonOfficialVals = summary.f1Entries.filter((e) => e.f1 !== 36).map((e) => `f1=${e.f1}`);

  let tone: "info" | "warn" | "error" = "info";
  let interpretation: string;
  if (summary.forgedUuidSamples > 0) {
    tone = "error";
    interpretation = zh
      ? `同时检出 ${summary.forgedUuidSamples} 条伪造 UUID 签名与 Protobuf 签名（${f1ListStr}），存在明显的渠道伪造或混流特征。`
      : `Mixed forged UUID signatures (${summary.forgedUuidSamples}) alongside Protobuf signatures (${f1ListStr}), indicating forged or mixed relay routing.`;
  } else if (summary.hasNonOfficialF1 && summary.hasOfficialF1) {
    tone = "warn";
    interpretation = zh
      ? `同时出现标准签发环 f1=36 与非标准签发环 ${nonOfficialVals.join("、")}，提示上游存在多通道混流；Anthropic 官方直连与 Vertex 实测恒为 f1=36。`
      : `Both standard ring f1=36 and non-standard ${nonOfficialVals.join(", ")} appeared in one run, suggesting mixed upstream channels (official API and Vertex consistently emit f1=36).`;
  } else if (summary.hasNonOfficialF1) {
    tone = "warn";
    interpretation = zh
      ? `检出非标准签发环 ${nonOfficialVals.join("、")}；Anthropic 官方 API 直连与 Vertex 实测恒为 f1=36，f1=18/19/20 常见于异构签发环或未知权重通道，请结合色板指纹核对。`
      : `Observed non-standard signing ring ${nonOfficialVals.join(", ")}. Official Anthropic API and Vertex consistently emit f1=36, whereas f1=18/19/20 typically indicate a heterogeneous signing ring or alternate weight pool.`;
  } else {
    tone = summary.unparsedSigSamples > 0 ? "warn" : "info";
    interpretation = summary.hasVertexF2
      ? zh
        ? "全部已解析签名均为 f1=36 且带 f2=2，符合 Google Vertex 托管 Claude 的标准签发头特征。"
        : "All decoded signatures carry f1=36 with f2=2, consistent with Google Vertex hosted Claude signing headers."
      : zh
        ? "全部已解析签名均为 f1=36，符合 Anthropic 官方 API 标准签发环特征。"
        : "All decoded signatures carry f1=36, consistent with Anthropic official API signing headers.";
  }

  const headline = zh
    ? `Protobuf 签名头解析：${f1ListStr}`
    : `Protobuf Signature Header: ${f1ListStr}`;
  const detail = zh
    ? `共捕获 ${summary.signedSamples}/${summary.totalSamples} 条思考签名，解出 ${f1ListStr}${metaSuffix}。${interpretation}`
    : `Captured ${summary.signedSamples}/${summary.totalSamples} thinking signatures: ${f1ListStr}${metaSuffix}. ${interpretation}`;

  const compactParts = [f1ListStr];
  if (summary.hasVertexF2) compactParts.push("f2=2 Vertex");
  if (summary.plaintextModels.length > 0) compactParts.push(`f6=${summary.plaintextModels.join("/")}`);
  if (summary.forgedUuidSamples > 0) compactParts.push(zh ? `伪造UUID:${summary.forgedUuidSamples}` : `UUID:${summary.forgedUuidSamples}`);

  return {
    tone,
    headline,
    detail,
    compactText: compactParts.join(" / "),
  };
}
