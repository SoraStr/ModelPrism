# `modelprism` — 独立通用 SDK（内嵌参考库）

[English](./README.md) | [ModelPrism 官网](https://modelprism.ink) | [主仓库](https://github.com/SoraStr/ModelPrism)

**ModelPrism（棱镜 / HuePrint）** 独立零依赖 TypeScript/JavaScript SDK，直接**内嵌 v2.0.0 全量参考指纹库（226 套基线）**、题库与校准阈值。

支持 **Node.js 18+**、**浏览器**、**Cloudflare Workers**、**Deno**、**Bun**（同时输出 ESM + CommonJS + 完整 `.d.ts` 类型声明，零 `node:*` 依赖、零外部运行时包）。

## 核心特性

- **开箱即用、离线内嵌参考库（`v2.0.0`，226 个模型）**：采用 gzip 压缩打包进 SDK（约 361 KiB），首次调用时通过 Web 标准 `DecompressionStream("gzip")` 懒解压并缓存，无需读取本地文件或联网下载数据文件。
- **内置最佳实践默认参数**：默认走 `preset: "standard"`（60 题中英双语）与 `standard60-v16` 统一 1:1 / Top-K 评分口径，避免误踩旧版 30 题纯英文或历史打分公式坑。
- **支持远程热更新与自定义基线**：可随时调用 `updateLibraryFromUrl()` 拉取最新 `reference-library.json`（或 `.json.gz`）覆盖内嵌库，或通过 `addCustomBaselines()` 并入私有基线。
- **支持自带请求层离线评分**：如果你的网关/评测框架自己发请求，只需用 `buildJobs()` 取题、再用 `scoreSamples()` 传入原始回答文本即可完成全套离线评分。
- **完整取证能力**：支持 OpenAI Chat / OpenAI Responses / Anthropic Messages / Cloudflare Workers AI、Claude 协议自动回退、Anthropic 1-bit 思考签名验签、签名 Protobuf `f` 值解码以及 15 题盲复核。

## 快速上手

### 1. 一行代码检测在线接口

```ts
import { auditEndpoint } from "modelprism";

const { report, usageSummary } = await auditEndpoint({
  baseUrl: "https://api.openai.com/v1",
  apiKey: process.env.OPENAI_API_KEY,
  model: "gpt-6.3-astra",
  locale: "zh-CN",
  // 默认 preset: "standard"（60 题中英双语）与 standard60-v16
  // verifySignature: "auto", // 可选：自动执行 Anthropic 1-bit 验签
  // confirm: "auto",         // 可选：通过或可疑时自动追加 15 题盲复核
});

console.log(report.verdict, report.matchScore, report.headline);
console.log("Top-3:", report.topCandidates.slice(0, 3).map((c) => [c.modelId, c.matchScore]));
console.log("Token 消耗:", usageSummary);
```

### 2. 自带请求层 / 离线评分

```ts
import { createModelPrism, scoreSamples } from "modelprism";

const prism = createModelPrism({ locale: "zh-CN" });
const jobs = prism.buildJobs(); // 默认生成 60 题标准双语探针

// 用你自己的 HTTP 客户端跑完 jobs 后直接离线打分：
const report = await scoreSamples({
  claimedModel: "gpt-6.3-astra",
  samples: rawAnswers, // 支持完整 ProbeSample[] 或精简 { taskId, lang, rep, rawText }[]
});
```

### 3. 复用客户端 + 远程刷新库 / 合并私有基线

```ts
import { createModelPrism, samplesToReferenceModel } from "modelprism";

const prism = createModelPrism({ locale: "zh-CN", concurrency: 8 });

// 查看内嵌库里的全部模型
const models = await prism.listModels();
console.log(`内嵌库包含 ${models.length} 套基线`);

// 可选：从远端拉取最新版指纹库覆盖内嵌库（支持 .json 和 .json.gz）
await prism.updateLibraryFromUrl("https://modelprism.ink/data/reference-library.json");

// 可选：合并私有自建基线
const customRef = samplesToReferenceModel(mySamples, {
  id: "acme/private-v1",
  displayName: "Acme 私有模型",
});
await prism.addCustomBaselines([customRef]);
```

### 4. 双端 A/B 一致性对比

```ts
import { compareTwoEndpoints } from "modelprism";

const { report } = await compareTwoEndpoints({
  endpointA: { baseUrl: "https://api.anthropic.com", apiKey: keyA, model: "claude-opus-5-5" },
  endpointB: { baseUrl: "https://relay.example/v1", apiKey: keyB, model: "claude-opus-5-5" },
  compareMode: "cross_provider", // 或 "same_gateway"
  preset: "deep", // 跨供应商对比推荐 20×6（每侧 120 题）
});

console.log(report.verdict, report.similarityScore, report.headline);
```

## 导出子路径

| 导入路径 | 内容说明 |
| :--- | :--- |
| `modelprism` | 高层客户端（`createModelPrism`、`auditEndpoint`、`compareTwoEndpoints`、`scoreSamples`、`listLibraryModels`）+ 内嵌数据加载器 + 全部非废弃核心 API |
| `modelprism/data` | `EMBEDDED_LIBRARY_META`、`loadEmbeddedLibrary`、`loadEmbeddedPrompts`、`loadEmbeddedThresholds`、`fetchReferenceLibrary` |
| `modelprism/core` | 底层采集器、颜色解析器、RGB100 统计度量、反探测、`standard60-v16` 与签名 Protobuf 解码原语 |

## 本地同步与构建（主仓库内）

```bash
# 从主仓库 src/core/ 和 public/data/ 同步最新核心引擎与内嵌库
npm --prefix sdk run sync

# 类型检查 + 打包 ESM / CJS / .d.ts 到 sdk/dist/ + 运行全部 SDK 测试
npm --prefix sdk run verify
```

## 开源协议

- SDK 代码与脚本：**MIT License**
- 内嵌参考指纹库、题库、阈值与文档：**CC BY 4.0**
