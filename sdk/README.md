# `modelprism` — Standalone Universal SDK

[简体中文](./README-ZH.md) | [ModelPrism Web](https://modelprism.ink) | [Main Repository](https://github.com/SoraStr/ModelPrism)

Zero-dependency TypeScript/JavaScript SDK for **ModelPrism (HuePrint)** LLM identity verification, A/B endpoint comparison, and forensics — with the **v2.0.0 reference library (226 baselines)**, prompt battery, and calibrated statistical thresholds **embedded directly inside the package**.

Runs identically in **Node.js 18+**, **Browsers**, **Cloudflare Workers**, **Deno**, and **Bun** (ESM + CommonJS + full `.d.ts` types, zero `node:*` imports).

## Key Features

- **Embedded Offline Library (`v2.0.0`, 226 models)**: Gzip-compressed inside the bundle (~361 KiB) and lazily decompressed on first use via Web Standard `DecompressionStream("gzip")`. No extra asset downloads or filesystem paths required.
- **Safe Defaults Built In**: Defaults to `preset: "standard"` (60 bilingual probes) and `standard60-v16` unified 1:1 / Top-K scoring — preventing accidental 30-call English-only screening or legacy score mismatches.
- **Optional Remote / Custom Library Override**: Refresh baselines from any URL (`reference-library.json` or `.json.gz`) or merge private custom baselines at runtime.
- **Bring-Your-Own-Transport Scoring**: Call `scoreSamples()` offline with raw model replies (`{ taskId, lang, rep, rawText }`) if your gateway or harness already manages API calls.
- **Full Forensics Toolkit**: Multi-protocol collection (OpenAI Chat, OpenAI Responses, Anthropic Messages, Cloudflare Workers AI), Claude Anthropic-first auto fallback, 1-bit thinking signature check, Protobuf signature `f`-value decoder, and 15-call blind confirmation.

## Quick Start

### 1. One-Liner Live Endpoint Audit

```ts
import { auditEndpoint } from "modelprism";

const { report, usageSummary } = await auditEndpoint({
  baseUrl: "https://api.openai.com/v1",
  apiKey: process.env.OPENAI_API_KEY,
  model: "gpt-6.3-astra",
  locale: "en-US", // or "zh-CN"
  // preset defaults to "standard" (60 bilingual probes)
  // verifySignature: "auto", // optional Anthropic 1-bit signature check
  // confirm: "auto",         // optional 15-call blind confirmation
});

console.log(report.verdict, report.matchScore, report.headline);
console.log("Top-3:", report.topCandidates.slice(0, 3).map((c) => [c.modelId, c.matchScore]));
console.log("Tokens:", usageSummary);
```

### 2. Offline / Bring-Your-Own-Transport Scoring

```ts
import { createModelPrism, scoreSamples } from "modelprism";

const prism = createModelPrism({ locale: "zh-CN" });
const jobs = prism.buildJobs(); // 60 bilingual standard probe jobs

// Execute jobs with your own HTTP client, then score offline:
const report = await scoreSamples({
  claimedModel: "gpt-6.3-astra",
  samples: rawAnswers, // ProbeSample[] or { taskId, lang, rep, rawText }[]
});
```

### 3. Reusable Client + Remote Update / Custom Baselines

```ts
import { createModelPrism, samplesToReferenceModel } from "modelprism";

const prism = createModelPrism({ locale: "zh-CN", concurrency: 8 });

// Inspect embedded library
const models = await prism.listModels();
console.log(`Loaded ${models.length} baselines`);

// Optionally pull the latest published library from remote URL (.json or .json.gz)
await prism.updateLibraryFromUrl("https://modelprism.ink/data/reference-library.json");

// Or merge a custom baseline
const customRef = samplesToReferenceModel(mySamples, {
  id: "acme/my-private-model",
  displayName: "Acme Private Model",
});
await prism.addCustomBaselines([customRef]);
```

### 4. A/B Endpoint Comparison

```ts
import { compareTwoEndpoints } from "modelprism";

const { report } = await compareTwoEndpoints({
  endpointA: { baseUrl: "https://api.anthropic.com", apiKey: keyA, model: "claude-opus-5-5" },
  endpointB: { baseUrl: "https://relay.example/v1", apiKey: keyB, model: "claude-opus-5-5" },
  compareMode: "cross_provider", // or "same_gateway"
  preset: "deep", // 20x6 = 120 calls/side for calibrated cross-provider checks
});

console.log(report.verdict, report.similarityScore, report.headline);
```

## Entry Points

| Import Path | Contents |
| :--- | :--- |
| `modelprism` | High-level client (`createModelPrism`, `auditEndpoint`, `compareTwoEndpoints`, `scoreSamples`, `listLibraryModels`) + embedded data loaders + full non-deprecated core exports |
| `modelprism/data` | `EMBEDDED_LIBRARY_META`, `loadEmbeddedLibrary`, `loadEmbeddedPrompts`, `loadEmbeddedThresholds`, `fetchReferenceLibrary` |
| `modelprism/core` | Low-level verification, collection, parser, metrics, anti-evasion, confirmation, and signature Protobuf primitives |

## Local Development (Inside Monorepo)

```bash
# Sync latest core engine & embedded v2.0.0 library from parent repo
npm --prefix sdk run sync

# Typecheck, build ESM + CJS + .d.ts into sdk/dist/, and run SDK tests
npm --prefix sdk run verify
```

## License

- SDK code & scripts: **MIT License**
- Embedded reference library, prompt battery, thresholds, and docs: **CC BY 4.0**
