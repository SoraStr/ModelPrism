import fs from "node:fs";
import path from "node:path";
import {
  applySignatureCheckToReport,
  collectProbes,
  computeAggregateDistance,
  crossVerifyThinkingSignature,
  groupSamplesByCell,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  normalizeProtocol,
  redactSecrets,
  redactUrlCredentials,
  resolveStage2Preset,
  verifyEndpoint,
  verifyEndpointThinkingSignature,
  type ApiProtocol,
  type CellSummary,
  type CrossSignatureCheckResult,
  type ProbePreset,
  type ProbeSample,
  type ThinkingSignatureCheckResult,
  type VerificationReport,
} from "../src/core/index.js";

interface ChannelInput {
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol?: ApiProtocol;
  foldSystemIntoUser?: boolean;
}

interface ChannelAuditResult {
  label: string;
  maskedKey: string;
  baseUrl: string;
  model: string;
  protocol: string;
  foldSystemIntoUser: boolean;
  skippedReason?: string;
  samples: ProbeSample[];
  report?: VerificationReport;
  sigCheck?: ThinkingSignatureCheckResult;
  crossSigCheck?: CrossSignatureCheckResult;
}

function maskKey(k: string): string {
  const clean = k.trim();
  if (clean.length <= 12) return "***";
  return `${clean.slice(0, 7)}...${clean.slice(-4)}`;
}

function safeFileSlug(label: string): string {
  const clean = label.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  return clean || "channel";
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[a.slice(2)] = next;
        i++;
      } else {
        out[a.slice(2)] = true;
      }
    }
  }
  return out;
}

function loadChannels(args: Record<string, string | boolean>): ChannelInput[] {
  if (typeof args.config === "string") {
    const raw = JSON.parse(fs.readFileSync(args.config, "utf8")) as ChannelInput[];
    return raw.map((c, idx) => ({
      ...c,
      label: c.label || `K${String(idx + 1).padStart(2, "0")}`,
    }));
  }
  const baseUrl = String(args["base-url"] ?? "").trim();
  const model = String(args.model ?? "").trim();
  const keysFile = String(args["keys-file"] ?? "").trim();
  const protocol = (typeof args.protocol === "string" ? args.protocol : "auto") as ApiProtocol;
  if (!baseUrl || !model || !keysFile) {
    throw new Error(
      "Usage: npm run audit -- --base-url <url> --model <model> --keys-file <file> --out <dir> [--protocol anthropic-messages] [--preset standard] [--stage2-auto] [--sig-check] [--concurrency 4]\n   or: npm run audit -- --config <channels.json> --out <dir>"
    );
  }
  const lines = fs
    .readFileSync(keysFile, "utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"));
  return lines.map((apiKey, idx) => ({
    label: `K${String(idx + 1).padStart(2, "0")}`,
    baseUrl,
    apiKey,
    model,
    protocol,
  }));
}

async function preflightChannel(ch: ChannelInput): Promise<{
  ok: boolean;
  foldSystemIntoUser: boolean;
  reason?: string;
}> {
  const proto = normalizeProtocol(ch.protocol, ch.baseUrl, ch.model);
  const testCall = async (fold: boolean) => {
    const res = await collectProbes({
      target: {
        baseUrl: ch.baseUrl,
        apiKey: ch.apiKey,
        model: ch.model,
        protocol: proto,
        foldSystemIntoUser: fold,
        maxTokens: 256,
      },
      preset: "quick",
      tasks: ["hex_calm"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      maxRetries: 1,
      timeoutMs: 25000,
    });
    return res;
  };

  let lastErr = "";
  const r1 = await testCall(Boolean(ch.foldSystemIntoUser)).catch((e) => {
    lastErr = redactSecrets(String(e), [ch.apiKey]);
    return null;
  });
  if (!r1 || r1.samples.length === 0) {
    return { ok: false, foldSystemIntoUser: Boolean(ch.foldSystemIntoUser), reason: lastErr || "preflight failed" };
  }
  const s1 = r1.samples[0];
  const isPong1 =
    Boolean(s1.response_id && /^msg_ping/i.test(s1.response_id)) ||
    (/^\s*pong\s*$/i.test(s1.raw_text) && (s1.usage?.output_tokens ?? 99) <= 2);
  if (!isPong1) {
    return { ok: true, foldSystemIntoUser: Boolean(ch.foldSystemIntoUser) };
  }

  // Retry once with system folded into user
  const r2 = await testCall(true).catch(() => null);
  const s2 = r2?.samples[0];
  const isPong2 =
    !s2 ||
    Boolean(s2.response_id && /^msg_ping/i.test(s2.response_id)) ||
    (/^\s*pong\s*$/i.test(s2.raw_text) && (s2.usage?.output_tokens ?? 99) <= 2);
  if (!isPong2) {
    return { ok: true, foldSystemIntoUser: true };
  }
  return { ok: false, foldSystemIntoUser: true, reason: "intercepted with msg_ping / pong stub" };
}

function buildClusters(
  labels: string[],
  matrix: Record<string, Record<string, number | null>>,
  cutoff = 0.0726
): string[][] {
  const visited = new Set<string>();
  const clusters: string[][] = [];
  for (const start of labels) {
    if (visited.has(start)) continue;
    const comp: string[] = [];
    const q = [start];
    visited.add(start);
    while (q.length > 0) {
      const cur = q.shift()!;
      comp.push(cur);
      for (const nxt of labels) {
        if (visited.has(nxt)) continue;
        const d = matrix[cur]?.[nxt];
        if (d != null && d <= cutoff) {
          visited.add(nxt);
          q.push(nxt);
        }
      }
    }
    clusters.push(comp);
  }
  return clusters;
}

function renderMarkdownReport(params: {
  results: ChannelAuditResult[];
  matrix: Record<string, Record<string, { u: number | null; e: number | null }>>;
  clusters: string[][];
  model: string;
  preset: string;
  generatedAt: string;
}): string {
  const { results, matrix, clusters, model, preset, generatedAt } = params;
  const lines: string[] = [
    `# Multi-Channel ModelPrism Audit Report (\`${model}\`)`,
    "",
    `- **Generated**: ${generatedAt}`,
    `- **Preset**: \`${preset}\``,
    `- **Channels**: ${results.length} total (${results.filter((r) => r.report).length} audited, ${results.filter((r) => !r.report).length} skipped)`,
    "",
    "## 1. Per-Channel Summary",
    "",
    "| Label | Key | Samples | Verdict | Score | Claimed `uClip` | Profile | Top-1 Candidate | Anomalies | Sig Check |",
    "| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :--- | :--- | :--- |",
  ];

  for (const r of results) {
    if (!r.report) {
      lines.push(
        `| **${r.label}** | \`${r.maskedKey}\` | — | skipped | — | — | — | — | ${r.skippedReason ?? "unavailable"} | — |`
      );
      continue;
    }
    const rep = r.report;
    const cl = rep.claimedModelResolved;
    const top1 = rep.topCandidate;
    const anoms = rep.anomalies.map((a) => `\`${a.code}\``).join(", ") || "none";
    const sigStr = r.sigCheck
      ? `${r.sigCheck.status}${r.crossSigCheck ? ` / x:${r.crossSigCheck.status}` : ""}`
      : "—";
    lines.push(
      `| **${r.label}** | \`${r.maskedKey}\` | ${rep.queryStats.validResponses}/${rep.queryStats.totalResponses}${r.foldSystemIntoUser ? " (folded)" : ""} | \`${rep.verdict}\` | **${rep.matchScore}** | ${cl?.metrics.u_reg_clipped != null ? cl.metrics.u_reg_clipped.toFixed(4) : "—"} | ${rep.reasoningProfileUsed ?? "std"} | ${top1 ? `${top1.modelId} (${top1.matchScore})` : "—"} | ${anoms} | ${sigStr} |`
    );
  }

  const active = results.filter((r) => r.report && r.samples.length > 0);
  if (active.length >= 2) {
    lines.push("", "## 2. Pairwise HuePrint Distance Matrix (`u_reg_clipped / e_reg`)", "");
    lines.push(
      `| Channel | ${active.map((a) => a.label).join(" | ")} |`,
      `| :--- | ${active.map(() => ":---:").join(" | ")} |`
    );
    for (const a of active) {
      const cells = active.map((b) => {
        if (a.label === b.label) return "—";
        const cell = matrix[a.label]?.[b.label];
        if (!cell) return "—";
        if (cell.u != null) return `${cell.u.toFixed(3)} / ${cell.e?.toFixed(2) ?? "-"}`;
        return cell.e != null ? `(${cell.e.toFixed(2)})` : "—";
      });
      lines.push(`| **${a.label}** | ${cells.join(" | ")} |`);
    }

    lines.push("", "## 3. Connected Clusters (`u_reg_clipped <= 0.0726`)", "");
    clusters.forEach((c, idx) => {
      lines.push(`- **Cluster ${idx + 1}**: ${c.map((x) => `\`${x}\``).join(", ")}`);
    });
  }

  lines.push("");
  return lines.join("\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = String(args.out ?? "").trim();
  if (!outDir) {
    throw new Error("Missing required --out <output-directory> argument.");
  }
  const preset = (typeof args.preset === "string" ? args.preset : "standard") as ProbePreset;
  const concurrency = Math.max(1, Math.min(12, Number(args.concurrency ?? 4) || 4));
  const stage2Auto = Boolean(args["stage2-auto"]);
  const doSigCheck = Boolean(args["sig-check"]);

  const channels = loadChannels(args);
  fs.mkdirSync(outDir, { recursive: true });

  const [promptsBattery, library, thresholds] = await Promise.all([
    loadPrompts(),
    loadReferenceLibrary(),
    loadThresholds(),
  ]);

  console.log(`Auditing ${channels.length} channels (preset=${preset}, concurrency=${concurrency})...`);

  const results = await Promise.all(
    channels.map(async (ch): Promise<ChannelAuditResult> => {
      const maskedKey = maskKey(ch.apiKey);
      const safeBaseUrl = redactUrlCredentials(ch.baseUrl);
      const proto = normalizeProtocol(ch.protocol, ch.baseUrl, ch.model);
      const pre = await preflightChannel(ch);
      if (!pre.ok) {
        console.log(`[SKIP] ${ch.label} (${maskedKey}): ${pre.reason}`);
        return {
          label: ch.label,
          maskedKey,
          baseUrl: safeBaseUrl,
          model: ch.model,
          protocol: proto,
          foldSystemIntoUser: pre.foldSystemIntoUser,
          skippedReason: pre.reason,
          samples: [],
        };
      }

      const target = {
        baseUrl: ch.baseUrl,
        apiKey: ch.apiKey,
        model: ch.model,
        protocol: proto,
        foldSystemIntoUser: pre.foldSystemIntoUser,
      };
      const col1 = await collectProbes({
        target,
        preset,
        concurrency,
        promptsBattery,
      });
      let allSamples = col1.samples;
      let plannedCalls = col1.totalCalls;
      let failedCalls = col1.failedCount;
      let report = await verifyEndpoint({
        claimedModel: ch.model,
        samples: allSamples,
        plannedCalls,
        failedCalls,
        locale: "zh-CN",
        library,
        thresholds,
      });

      if (stage2Auto && report.recommendStage2 && report.stageUsed === "stage1") {
        const s2Preset = resolveStage2Preset(preset, allSamples, "independent");
        const s2Mode: "independent" | "append" =
          s2Preset === "stage2_confirm" ? "independent" : "append";
        const col2 = await collectProbes({
          target,
          preset: s2Preset,
          concurrency,
          promptsBattery,
        });
        if (s2Mode === "independent") {
          allSamples = col2.samples;
          plannedCalls = col2.totalCalls;
          failedCalls = col2.failedCount;
        } else {
          allSamples = [...allSamples, ...col2.samples];
          plannedCalls += col2.totalCalls;
          failedCalls += col2.failedCount;
        }
        report = await verifyEndpoint({
          claimedModel: ch.model,
          samples: allSamples,
          plannedCalls,
          failedCalls,
          stage2Mode: s2Mode,
          locale: "zh-CN",
          library,
          thresholds,
          stage: "stage2",
        });
      }

      let sigCheck: ThinkingSignatureCheckResult | undefined;
      if (doSigCheck && (proto === "anthropic-messages" || ch.model.toLowerCase().includes("claude"))) {
        sigCheck = await verifyEndpointThinkingSignature({
          ...target,
          protocol: "anthropic-messages",
        });
        report = applySignatureCheckToReport(report, sigCheck);
      }

      console.log(
        `[DONE] ${ch.label} (${maskedKey}) | valid=${report.queryStats.validResponses}/${report.queryStats.totalResponses} | verdict=${report.verdict} score=${report.matchScore} | top1=${report.topCandidate?.modelId ?? "-"}`
      );
      return {
        label: ch.label,
        maskedKey,
        baseUrl: safeBaseUrl,
        model: ch.model,
        protocol: proto,
        foldSystemIntoUser: pre.foldSystemIntoUser,
        samples: allSamples,
        report,
        sigCheck,
      };
    })
  );

  // Optional cross-signature verification against the first verified_strict channel
  if (doSigCheck) {
    const strictAnchor = results.find((r) => r.sigCheck?.status === "verified_strict");
    if (strictAnchor) {
      const anchorCh = channels.find((c) => c.label === strictAnchor.label)!;
      await Promise.all(
        results
          .filter((r) => r.report && r.label !== strictAnchor.label && r.sigCheck)
          .map(async (r) => {
            const srcCh = channels.find((c) => c.label === r.label)!;
            r.crossSigCheck = await crossVerifyThinkingSignature(
              { baseUrl: srcCh.baseUrl, apiKey: srcCh.apiKey, model: srcCh.model, protocol: "anthropic-messages" },
              { baseUrl: anchorCh.baseUrl, apiKey: anchorCh.apiKey, model: anchorCh.model, protocol: "anthropic-messages" }
            );
          })
      );
    }
  }

  // Build pairwise HuePrint distance matrix
  const active = results.filter((r) => r.report && r.samples.length > 0);
  const cellsByLabel = new Map<string, Record<string, CellSummary>>();
  for (const r of active) {
    cellsByLabel.set(r.label, groupSamplesByCell(r.samples, 1.0));
  }
  const matrix: Record<string, Record<string, { u: number | null; e: number | null }>> = {};
  const uMatrix: Record<string, Record<string, number | null>> = {};
  for (const a of active) {
    matrix[a.label] = {};
    uMatrix[a.label] = {};
    for (const b of active) {
      if (a.label === b.label) continue;
      const d = computeAggregateDistance(cellsByLabel.get(a.label)!, cellsByLabel.get(b.label)!);
      matrix[a.label][b.label] = {
        u: d?.metrics.u_reg_clipped ?? null,
        e: d?.metrics.energy_reg ?? null,
      };
      uMatrix[a.label][b.label] = d?.metrics.u_reg_clipped ?? null;
    }
  }

  const clusters = buildClusters(
    active.map((a) => a.label),
    uMatrix
  );

  const generatedAt = new Date().toISOString();
  const reportMd = renderMarkdownReport({
    results,
    matrix,
    clusters,
    model: channels[0]?.model ?? "unknown",
    preset,
    generatedAt,
  });

  const mdPath = path.join(outDir, "report.md");
  const jsonPath = path.join(outDir, "summary.json");
  fs.writeFileSync(mdPath, reportMd);
  fs.writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        generatedAt,
        preset,
        clusters,
        matrix,
        channels: results.map(({ samples, ...meta }) => ({
          ...meta,
          sampleCount: samples.length,
        })),
      },
      null,
      2
    )
  );
  for (const r of active) {
    fs.writeFileSync(
      path.join(outDir, `${safeFileSlug(r.label)}.json`),
      JSON.stringify(
        {
          label: r.label,
          maskedKey: r.maskedKey,
          model: r.model,
          protocol: r.protocol,
          foldSystemIntoUser: r.foldSystemIntoUser,
          report: r.report,
          sigCheck: r.sigCheck,
          crossSigCheck: r.crossSigCheck,
          samples: r.samples,
        },
        null,
        2
      )
    );
  }
  console.log(`\nReport written to:\n  - ${mdPath}\n  - ${jsonPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
