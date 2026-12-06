# 快速开始

**ModelPrism（棱镜）** 是基于 HuePrint 方法改进的大语言模型验证工具。

- 如果你想快速排查手中的中转站或聚合 API，请阅读 [简易模式](/guide/easy-mode)。
- 如果你需要查看 3D 点云与逐题色带对照，请继续阅读 [专业模式](/guide/expert-mode)。
- 如果你希望直接在编码助手或终端中自动化执行，请前往 [ModelPrism Skill 概览](/skill/overview)。

## 环境前置条件

- **Node.js ≥ 20**（运行 VitePress 文档构建需 **Node.js ≥ 22**）
- 如需部署线上无状态 Web 服务，需准备 Cloudflare Workers 账号与 Wrangler CLI

## 安装与本地运行

在仓库根目录执行以下命令即可同时启动 Web 应用与内置的本地边缘中转模拟中间件：

```sh
npm install

# 启动 WebUI 开发服务器（默认端口 5173，含本地 /api/probe 与 /api/models 转发）
npm run dev
```

## 运行测试与类型检查

仓库包含完整的核心算法、简易模式和取证回归测试（3 个测试文件共 43 条用例）：

```sh
# TypeScript 类型检查
npm run typecheck

# 运行 Vitest 全量测试
npm test
```

## 部署到 Cloudflare Workers

### 方式一：命令行一键部署

```sh
npx wrangler login
npm run deploy
```

`npm run deploy` 会执行 `vite build` 生成 `./dist` 静态产物，并依据 `wrangler.jsonc` 部署 `worker/index.ts` 与 `PROBE_RATE_LIMITER` 原生边缘限流绑定（单 IP 每 60 秒 240 次请求）。

### 方式二：Cloudflare Git 集成

1. 将仓库推送至 GitHub 或 GitLab。
2. 在 Cloudflare 控制台选择 **Workers & Pages → 创建 → 导入仓库**：
   - **构建命令**：`npm run build`
   - **部署命令**：`npx wrangler deploy`
3. 按需在 **设置 → 域和路由** 绑定自定义域名。
