import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  auditEndpoint,
  compareTwoEndpoints,
  createModelPrism,
  DEFAULT_STANDARD_SCORE_POLICY,
  EMBEDDED_LIBRARY_META,
  listLibraryModels,
  loadEmbeddedLibrary,
  loadEmbeddedPrompts,
  loadEmbeddedThresholds,
  rgbToHex,
  samplesToReferenceModel,
  scoreSamples,
  SDK_VERSION,
  type RawColorAnswer,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sdkDir = resolve(__dirname, "..");
const distDir = resolve(sdkDir, "dist");

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe("ModelPrism standalone universal SDK", () => {
  it("loads the embedded v2.0.0 reference library, prompts, and thresholds completely offline", async () => {
    expect(SDK_VERSION).toBe("2.0.0");
    expect(DEFAULT_STANDARD_SCORE_POLICY).toBe("standard60-v16");
    expect(EMBEDDED_LIBRARY_META.version).toBe("2.0.0");
    expect(EMBEDDED_LIBRARY_META.modelCount).toBeGreaterThanOrEqual(220);

    const [lib, models] = await Promise.all([loadEmbeddedLibrary(), listLibraryModels()]);
    const prompts = loadEmbeddedPrompts();
    const thresholds = loadEmbeddedThresholds();

    expect(lib.version).toBe("2.0.0");
    expect(lib.models.length).toBe(EMBEDDED_LIBRARY_META.modelCount);
    expect(models.length).toBeGreaterThan(200);
    expect(Object.keys(prompts.standard.tasks)).toHaveLength(10);
    expect(Object.keys(prompts.implicit_css.tasks)).toHaveLength(8);
    expect(thresholds.cutoffs.B3v3.u_reg_clipped.tau_mid).toBeCloseTo(0.07256, 4);

    const prism = createModelPrism();
    const resolved = await prism.resolveModel("gpt-6.3-astra");
    expect(resolved?.id).toBe("openai/gpt-6.3-astra");
    expect(prism.buildJobs()).toHaveLength(60); // defaults to standard 60 bilingual calls
  });

  it("scores raw answers offline with embedded library & standard60-v16 and detects swaps", async () => {
    const lib = await loadEmbeddedLibrary();
    const target = lib.models.find((m) => m.id === "openai/gpt-6.3-astra")!;
    const decoy = lib.models.find((m) => m.id === "anthropic/claude-opus-5.5")!;
    expect(target).toBeTruthy();
    expect(decoy).toBeTruthy();

    const makeRawAnswers = (model: typeof target): RawColorAnswer[] => {
      const rows: RawColorAnswer[] = [];
      for (const [cellKey, cell] of Object.entries(model.cells)) {
        const [taskId, lang] = cellKey.split("|");
        if (lang !== "en" && lang !== "zh") continue;
        for (let rep = 1; rep <= 3; rep++) {
          const rgb = cell.rgb[(rep - 1) % cell.rgb.length];
          const isRgb = taskId.startsWith("rgb_");
          rows.push({
            taskId,
            lang,
            rep,
            rawText: isRgb ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : rgbToHex(rgb),
          });
        }
      }
      return rows;
    };

    const matchReport = await scoreSamples({
      claimedModel: "gpt-6.3-astra",
      samples: makeRawAnswers(target),
      locale: "zh-CN",
      permutations: 99,
      standardScoreSeed: 20261221,
    });
    expect(matchReport.verdict).toBe("match");
    expect(matchReport.libraryVersion).toBe("2.0.0");
    expect(matchReport.matchScore).toBeGreaterThanOrEqual(88);
    expect(matchReport.scoreBreakdown?.standardScore?.version).toBe("standard60-v16");
    expect(matchReport.claimedModelResolved?.modelId).toBe("openai/gpt-6.3-astra");

    const swapReport = await scoreSamples({
      claimedModel: "gpt-6.3-astra",
      samples: makeRawAnswers(decoy),
      locale: "en-US",
      permutations: 99,
    });
    expect(swapReport.verdict).toBe("mismatch");
    expect(swapReport.matchScore).toBeLessThan(60);
    expect(swapReport.topCandidate?.modelId).toBe("anthropic/claude-opus-5.5");
  });

  it("runs live auditEndpoint defaulting to 60 bilingual standard probes and compares two endpoints", async () => {
    const lib = await loadEmbeddedLibrary();
    const gpt4o = lib.models.find((m) => m.id === "openai/gpt-4o")!;
    const prompts = loadEmbeddedPrompts();

    // Build prompt -> cell lookup so mock upstream returns authentic gpt-4o colors per cell
    const promptLookup = new Map<string, string>();
    for (const [taskId, task] of Object.entries(prompts.standard.tasks)) {
      for (const lang of ["en", "zh"] as const) {
        promptLookup.set(task.prompts[lang], `${taskId}|${lang}`);
      }
    }
    const cellCounters = new Map<string, number>();

    const makeMockFetch = (model: typeof gpt4o): typeof fetch =>
      (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const userMsg = body.messages?.find((m) => m.role === "user")?.content ?? "";
        const cellKey = promptLookup.get(userMsg) ?? "hex_calm|en";
        const idx = cellCounters.get(cellKey) ?? 0;
        cellCounters.set(cellKey, idx + 1);
        const rgbs = model.cells[cellKey]?.rgb ?? [[135, 206, 235]];
        const rgb = rgbs[idx % rgbs.length];
        const text = cellKey.startsWith("rgb_")
          ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
          : rgbToHex(rgb);
        return new Response(
          JSON.stringify({
            id: `chatcmpl-sdk-${idx}`,
            model: "gpt-4o",
            choices: [{ message: { content: text }, finish_reason: "stop" }],
            usage: { prompt_tokens: 45, completion_tokens: 6 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch;

    const auditRes = await auditEndpoint({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test-sdk-12345678",
      model: "gpt-4o",
      locale: "zh-CN",
      permutations: 99,
      standardScoreSeed: 42,
      customFetch: makeMockFetch(gpt4o),
    });

    expect(auditRes.totalCalls).toBe(60); // Default preset MUST be standard (60 bilingual)
    expect(auditRes.validCount).toBe(60);
    expect(auditRes.failedCount).toBe(0);
    expect(auditRes.report.verdict).toBe("match");
    expect(auditRes.report.matchScore).toBeGreaterThanOrEqual(88);
    expect(auditRes.report.scoreBreakdown?.standardScore?.version).toBe("standard60-v16");

    const cmpRes = await compareTwoEndpoints({
      endpointA: { baseUrl: "https://a.example/v1", apiKey: "sk-a", model: "gpt-4o" },
      endpointB: { baseUrl: "https://b.example/v1", apiKey: "sk-b", model: "gpt-4o" },
      permutations: 99,
      customFetch: makeMockFetch(gpt4o),
    });
    expect(cmpRes.samplesA).toHaveLength(60);
    expect(cmpRes.samplesB).toHaveLength(60);
    expect(cmpRes.report.verdict).toBe("same_model");
  });

  it("supports custom baselines and remote library updates (plain JSON and .json.gz)", async () => {
    const prism = createModelPrism({ locale: "en-US" });
    const lib = await prism.getLibrary();
    const sampleModel = lib.models[0];

    // Add custom baseline
    const custom = samplesToReferenceModel(
      ["hex_calm", "hex_nature", "hex_ocean", "hex_night", "hex_warm"].flatMap((task_id) =>
        [1, 2, 3].map((rep) => ({
          task_id,
          lang: "en",
          rep,
          temperature: 1,
          trial_key: `custom|${task_id}|en|T1.0|r${rep}`,
          format: "hex" as const,
          raw_text: "#123456",
          parsed: {
            parser_version: "3.0" as const,
            visible_text: "#123456",
            has_reasoning_trace: false,
            reasoning_char_len: 0,
            first_think_word: null,
            status: "valid" as const,
            rgb: [18, 52, 86] as [number, number, number],
            voxel_bin_8: "0_1_2",
            canonical_hex: "#123456",
            syntax: {
              has_hash: true,
              letter_case: "upper" as const,
              is_websafe_pair: false,
              strict_single_token_format: true,
            },
          },
        }))
      ),
      { id: "acme/private-v1", displayName: "Acme Private v1" }
    );
    await prism.addCustomBaselines([custom]);
    expect((await prism.resolveModel("acme/private-v1"))?.id).toBe("acme/private-v1");

    // Remote update with gzipped payload
    const miniRemote = {
      version: "2.1.0-remote",
      protocol: lib.protocol,
      generatedAt: "2026-12-21T00:00:00.000Z",
      modelCount: 1,
      models: [sampleModel],
    };
    const gzBuf = gzipSync(Buffer.from(JSON.stringify(miniRemote), "utf8"));
    const updated = await prism.updateLibraryFromUrl(
      "https://cdn.example/reference-library.json.gz",
      {
        fetch: (async () =>
          new Response(gzBuf, {
            status: 200,
            headers: { "Content-Type": "application/gzip" },
          })) as typeof fetch,
      }
    );
    expect(updated.version).toBe("2.1.0-remote");
    expect(updated.models.some((m) => m.id === "acme/private-v1")).toBe(true);
  });

  it("ships clean universal ESM + CJS bundles in dist/ with zero node:* imports and no deprecated legacy score export", async () => {
    const distFiles = listFilesRecursive(distDir);
    const jsBundles = distFiles.filter((f) => f.endsWith(".mjs") || f.endsWith(".cjs"));
    expect(jsBundles.length).toBeGreaterThanOrEqual(6);

    for (const bundlePath of jsBundles) {
      const code = readFileSync(bundlePath, "utf8");
      expect(code, `${bundlePath} must not contain node:* imports`).not.toMatch(/["']node:/);
    }

    // Verify ESM bundle import
    const esm = (await import(resolve(distDir, "index.mjs"))) as Record<string, unknown>;
    expect(esm.SDK_VERSION).toBe("2.0.0");
    expect(typeof esm.auditEndpoint).toBe("function");
    expect(typeof esm.distanceToCompositeColorScore).toBe("function");
    expect("distanceToMatchScore" in esm).toBe(false);

    const esmLib = await (esm.loadEmbeddedLibrary as () => Promise<{ version: string; models: unknown[] }>)();
    expect(esmLib.version).toBe("2.0.0");
    expect(esmLib.models.length).toBe(EMBEDDED_LIBRARY_META.modelCount);

    // Verify CJS bundle require
    const require = createRequire(import.meta.url);
    const cjs = require(resolve(distDir, "index.cjs")) as Record<string, unknown>;
    expect(cjs.SDK_VERSION).toBe("2.0.0");
    expect(typeof cjs.auditEndpoint).toBe("function");
    expect(typeof cjs.distanceToCompositeColorScore).toBe("function");
    expect("distanceToMatchScore" in cjs).toBe(false);

    const cjsLib = await (cjs.loadEmbeddedLibrary as () => Promise<{ version: string; models: unknown[] }>)();
    expect(cjsLib.version).toBe("2.0.0");
    expect(cjsLib.models.length).toBe(EMBEDDED_LIBRARY_META.modelCount);
  });
});
