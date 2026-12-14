import { describe, expect, it } from "vitest";
import {
  analyzeDirectionalSteering,
  applyPromptCamouflage,
  buildProbeJobs,
  collectProbes,
  detectSplitChannels,
  evaluateCamouflageInvariance,
  getCamouflagedTaskIds,
  loadPrompts,
  loadReferenceLibrary,
  loadThresholds,
  parseColorResponse,
  type CamouflageMode,
  type ProbeSample,
} from "../src/core/index.js";

const HEX_LEAK_RE = /(?<![0-9a-zA-Z#])#?[0-9a-fA-F]{6}(?![0-9a-zA-Z])/;
const RGBA_LEAK_RE = /\brgba?\s*\(/i;

function makeSampleFromRgb(params: {
  taskId: string;
  lang: string;
  rep: number;
  rgb: [number, number, number];
  hasThinking?: boolean;
  responseId?: string;
  camouflageVariant?: string;
}): ProbeSample {
  const [r, g, b] = params.rgb;
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return {
    trial_key: `t|${params.taskId}|${params.lang}|T1.0|r${params.rep}`,
    task_id: params.taskId,
    format: params.taskId.startsWith("rgb_") ? "rgb_triplet" : "hex",
    lang: params.lang,
    rep: params.rep,
    response_id: params.responseId ?? "msg_011ChrDAjMFDsfEprCHM65P6",
    usage: {
      input_tokens: 90,
      output_tokens: params.hasThinking ? 24 : 6,
      reasoning_tokens: params.hasThinking ? 18 : 0,
    },
    anthropic_telemetry: {
      has_thinking_block: Boolean(params.hasThinking),
      thinking_signature_kind: params.hasThinking ? "anthropic_proto" : "none",
      thinking_signature_len: params.hasThinking ? 900 : 0,
    },
    raw_text: hex,
    ...(params.camouflageVariant ? { camouflage_variant: params.camouflageVariant } : {}),
    parsed: {
      parser_version: "3.0",
      visible_text: hex,
      has_reasoning_trace: false,
      reasoning_char_len: 0,
      first_think_word: null,
      status: "valid",
      rgb: params.rgb,
      voxel_bin_8: `${Math.floor(r / 32)}_${Math.floor(g / 32)}_${Math.floor(b / 32)}`,
      canonical_hex: hex,
      syntax: {
        has_hash: true,
        letter_case: "upper",
        is_websafe_pair: false,
        strict_single_token_format: true,
      },
    },
  };
}

describe("Anti-evasion procedural prompt camouflage & diagnostics", () => {
  it("covers all 18 standard + implicit_css tasks without static system boilerplate or hex/rgba leaks", async () => {
    const battery = await loadPrompts();
    const covered = new Set(getCamouflagedTaskIds());
    for (const id of Object.keys(battery.standard.tasks)) {
      expect(covered.has(id)).toBe(true);
    }
    for (const id of Object.keys(battery.implicit_css.tasks)) {
      expect(covered.has(id)).toBe(true);
    }

    const modes: CamouflageMode[] = ["paraphrase", "code_todo", "multiturn", "mixed"];
    for (const preset of ["standard", "stealth"] as const) {
      for (const mode of modes) {
        const jobs = buildProbeJobs(battery, {
          preset,
          languages: ["en", "zh"],
          repsT1: 4,
          seed: 20261209,
          camouflage: mode,
        });
        expect(jobs.length).toBeGreaterThan(0);

        for (const job of jobs) {
          const isCanonicalMixed = mode === "mixed" && job.rep % 2 === 1;
          if (isCanonicalMixed) {
            expect(job.camouflageVariant).toBe("canonical");
            expect(job.systemPrompt.length).toBeGreaterThan(0);
            continue;
          }
          // Static telltale boilerplate must be completely stripped
          expect(job.systemPrompt).not.toContain("direct-response assistant");
          expect(job.systemPrompt).not.toContain("frontend UI engineer configuring web stylesheets");
          if (preset === "stealth" || (mode === "code_todo" && job.format === "hex")) {
            expect(job.systemPrompt).toBe("");
          }
          expect(job.userPrompt).not.toContain("direct-response assistant");
          expect(job.userPrompt).not.toContain("frontend UI engineer configuring web stylesheets");
          // Wrappers must NEVER leak accidental 6-digit hex codes or rgba() triples
          const userNoPlaceholders = job.userPrompt.replace(/#RRGGBB|#xxxxxx|#\.\.\./gi, "");
          expect(HEX_LEAK_RE.test(userNoPlaceholders)).toBe(false);
          expect(RGBA_LEAK_RE.test(userNoPlaceholders)).toBe(false);

          if (mode === "multiturn") {
            expect(job.historyMessages?.length).toBe(2);
            expect(job.historyMessages?.[0].role).toBe("user");
            expect(job.historyMessages?.[1].role).toBe("assistant");
            for (const m of job.historyMessages ?? []) {
              expect(HEX_LEAK_RE.test(m.content)).toBe(false);
              expect(RGBA_LEAK_RE.test(m.content)).toBe(false);
            }
          }
        }
      }
    }
  });

  it("produces diverse surface forms across repetitions and parses wrapped code responses cleanly", async () => {
    const battery = await loadPrompts();
    const seen = new Set<string>();
    for (let rep = 1; rep <= 8; rep++) {
      const out = applyPromptCamouflage({
        mode: "code_todo",
        taskId: "imp_brand_primary",
        format: "hex",
        lang: "en",
        rep,
        trialKey: `t|imp_brand_primary|en|T1.0|r${rep}`,
        seed: 42,
        canonicalSystemPrompt: battery.implicit_css.systemPrompts.hex.en,
        canonicalUserPrompt: battery.implicit_css.tasks.imp_brand_primary.prompts.en,
      });
      seen.add(out.userPrompt);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);

    // Parser must extract the generated hex cleanly even if the model echoes the full :root block
    const wrappedReply = [
      "```css",
      ":root {",
      "  --font-sans: system-ui, -apple-system, sans-serif;",
      "  --radius-md: 8px;",
      "  --space-md: 16px;",
      "  --app-primary: #4F6BED;",
      "}",
      "```",
    ].join("\n");
    const parsed = parseColorResponse(wrappedReply, "hex");
    expect(parsed.status).toBe("valid");
    expect(parsed.canonical_hex).toBe("#4F6BED");
  });

  it("sends multi-turn messages, omits empty system, and uses 1024 max_tokens when camouflaged while preserving canonical defaults", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = (async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedBodies.push(parsedBody);
      return new Response(
        JSON.stringify({
          id: "msg_011ChrDAjMFDsfEprCHM65P6",
          type: "message",
          role: "assistant",
          model: "claude-fable-5-2",
          content: [{ type: "text", text: "--app-primary: #4F46E5;" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 92, output_tokens: 14 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const camRes = await collectProbes({
      target: {
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-test-1234567890",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
      },
      preset: "stealth",
      tasks: ["imp_brand_primary"],
      languages: ["en"],
      repsT1: 2,
      repsT0: 0,
      concurrency: 1,
      camouflage: "multiturn",
      customFetch: mockFetch,
    });

    expect(camRes.validCount).toBe(2);
    expect(camRes.samples[0].camouflage_variant).toMatch(/^multiturn:/);
    expect(capturedBodies.length).toBe(2);
    for (const body of capturedBodies) {
      expect(body.system).toBeUndefined();
      expect(body.max_tokens).toBe(1024);
      const msgs = body.messages as Array<{ role: string; content: string }>;
      expect(msgs.length).toBe(3);
      expect(msgs[0].role).toBe("user");
      expect(msgs[1].role).toBe("assistant");
      expect(msgs[2].role).toBe("user");
    }

    // Verify canonical mode ("none") remains 100% backward compatible
    capturedBodies.length = 0;
    const canRes = await collectProbes({
      target: {
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-ant-test-1234567890",
        model: "claude-fable-5-2",
        protocol: "anthropic-messages",
      },
      preset: "stealth",
      tasks: ["imp_brand_primary"],
      languages: ["en"],
      repsT1: 1,
      repsT0: 0,
      concurrency: 1,
      customFetch: mockFetch,
    });
    expect(canRes.validCount).toBe(1);
    expect(canRes.samples[0].camouflage_variant).toBeUndefined();
    expect(capturedBodies[0].max_tokens).toBe(128);
    expect(typeof capturedBodies[0].system).toBe("string");
    expect((capturedBodies[0].messages as unknown[]).length).toBe(1);
  });

  it("detects selective probe routing, directional steering, and canonical-vs-camouflaged invariance", async () => {
    const library = await loadReferenceLibrary();
    const thresholds = await loadThresholds();
    const fable = library.models.find((m) => m.id === "anthropic/claude-fable-5.2")!;
    const ds = library.models.find((m) => m.id === "deepseek/deepseek-v4.1-flash-1017")!;
    expect(fable).toBeTruthy();
    expect(ds).toBeTruthy();

    // Build synthetic selective-routing batch:
    // NO_THINK subgroup mirrors true claude-fable-5.2; THINK subgroup mirrors deepseek-v4.1-flash-1017
    const stdCells = Object.keys(fable.cells)
      .filter((k) => k.endsWith("|en") || k.endsWith("|zh"))
      .filter((k) => ds.cells[k]?.rgb?.length && fable.cells[k]?.rgb?.length)
      .slice(0, 10);

    const mixedBatch: ProbeSample[] = [];
    const steeredBatch: ProbeSample[] = [];
    for (const cell of stdCells) {
      const [taskId, lang] = cell.split("|");
      const faRgbs = fable.cells[cell].rgb;
      const dsRgbs = (ds.cotCells?.[cell] ?? ds.cells[cell]).rgb;
      for (let rep = 1; rep <= 3; rep++) {
        mixedBatch.push(
          makeSampleFromRgb({
            taskId,
            lang,
            rep,
            rgb: faRgbs[(rep - 1) % faRgbs.length],
            hasThinking: false,
            responseId: "msg_011ChrDAjMFDsfEprCHM65P6",
            camouflageVariant: "canonical",
          })
        );
        mixedBatch.push(
          makeSampleFromRgb({
            taskId,
            lang,
            rep: rep + 3,
            rgb: dsRgbs[(rep - 1) % dsRgbs.length],
            hasThinking: true,
            responseId: "msg_011ChrDA0OIlInvalidB58xx",
            camouflageVariant: "paraphrase:p0",
          })
        );

        // Steered sample pulled 60% from DS toward Fable
        const sRgb = dsRgbs[(rep - 1) % dsRgbs.length];
        const fRgb = faRgbs[(rep - 1) % faRgbs.length];
        const pulled: [number, number, number] = [
          Math.round(sRgb[0] + 0.6 * (fRgb[0] - sRgb[0])),
          Math.round(sRgb[1] + 0.6 * (fRgb[1] - sRgb[1])),
          Math.round(sRgb[2] + 0.6 * (fRgb[2] - sRgb[2])),
        ];
        steeredBatch.push(
          makeSampleFromRgb({ taskId, lang, rep, rgb: pulled, hasThinking: true })
        );
      }
    }

    const split = detectSplitChannels(
      mixedBatch,
      "anthropic/claude-fable-5.2",
      library,
      thresholds
    );
    expect(split.selectiveProbeRoutingDetected).toBe(true);
    expect(split.surfaceRiftDetected).toBe(true);

    const steer = analyzeDirectionalSteering(
      steeredBatch,
      "anthropic/claude-fable-5.2",
      "deepseek/deepseek-v4.1-flash-1017",
      library
    );
    expect(steer).not.toBeNull();
    expect(steer!.directionalSteeringSuspected).toBe(true);
    expect(steer!.meanCosine!).toBeGreaterThan(0.8);

    // Self-consistency invariance check: identical distribution passes invariance
    const canOnly = mixedBatch.filter((s) => s.camouflage_variant === "canonical");
    const invPass = evaluateCamouflageInvariance(
      canOnly,
      canOnly,
      "anthropic/claude-fable-5.2",
      library,
      thresholds
    );
    expect(invPass.status).toBe("invariant_pass");
  });
});
