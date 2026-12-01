# 影色舞 HuePrint Web — 公开无状态 WebUI 版

[English](./README.md) · [CLI / TUI 本地工具仓库](https://github.com/SoraStr/HuePrintTool)

**HuePrint Web（影色舞公开版）** 是基于色彩偏好的大模型一致性黑盒检测工具 **HuePrint** 的无状态在线 Web 版本。结合 **RGB100 色彩空间几何**、正则化无偏能量距离（`u_reg_clipped` / `energy_hybrid`）、999 次分层置换检验与隐蔽 CSS/JSON 金丝雀探针，只需 30 次轻量采样即可识别模型偷换、同家族降级与网关路由漂移。

专为 **Cloudflare Workers Paid** 设计（`Static Assets` 边缘静态托管 + 无状态 `/api/probe` 内存转发 + 原生边缘限流器）。

---

## 架构设计与零信任隐私承诺

1. **100% 浏览器本地统计算法**：
   - 内置 200 模型参考指纹库（`/data/reference-library.json`）、留出集演示样本（`/data/demo-scenarios.json`）、RGB100 能量距离矩阵、999 次置换检验与交互式 3D 色彩点云渲染**全部在用户浏览器本地执行**。
2. **双请求通道自由切换**（界面一键切换）：
   - **边缘中转（免跨域，默认）**：单条探针经同源 Cloudflare Worker（`POST /api/probe`）做纯内存转发，解决 OpenAI、DeepSeek 及各类自建中转站未配置浏览器 CORS 的问题。已关闭 Workers 观测日志（`observability.enabled = false`），**零日志、零数据库、不落盘**。
   - **浏览器直连**：由浏览器直接 `fetch` 目标接口，API Key 全程不经过本站边缘节点。支持已开启 CORS 的平台（OpenRouter、Anthropic 直连头等），并兼容 W3C 本地网络访问规范（`targetAddressSpace`），可直接检测本机或局域网内的 `Ollama` / `vLLM` / `LM Studio`（如 `http://127.0.0.1:11434/v1`）。
3. **仅存于当前浏览器的自定义基线**：
   - 录入或保存的自定义模型基线仅将色彩分布写入当前浏览器的 `localStorage`（`hueprint-public-baselines-v1`），不含任何密钥，支持在设置面板一键清空。API Key 仅驻留当前标签页内存，关闭即销毁。

---

## 边缘中转安全加固（`worker/probeHandler.ts`）

- **SSRF 与重定向逐跳校验**：拦截回环地址、RFC1918 私网、CGNAT（`100.64.0.0/10`）、云厂商元数据地址（`169.254.169.254`、`100.100.100.200`、`fd00:ec2::254`、`metadata.google.internal`）、IPv6 私网/链路本地/NAT64、十进制/十六进制/八进制 IP 混淆、内网域名后缀及数据库端口；采用手动重定向跟随（最多 3 跳），逐跳复核目标安全性并在跨域名或协议降级时自动剥离鉴权头。
- **跨站盗刷防护**：同时校验 Fetch Metadata（`Sec-Fetch-Site` 拒绝 `cross-site` 与 `same-site`）及标准同源 `Origin`（拒绝 `"null"` 不透明源与外部站点），防止第三方网页盗用本站边缘中转接口。
- **Cloudflare Workers Paid 原生边缘限流**：绑定 `PROBE_RATE_LIMITER`（单 IP 每 60 秒上限 `240` 次探针转发，满足单次 120 探针深度验真或 2×60 双端标准对比，同时阻断恶意刷量），内置单实例内存限流兜底。
- **严格大小限制与密钥脱敏**：限制单次请求体 ≤ 64 KiB、上游响应 ≤ 512 KiB、超时 45 秒；白名单过滤转发请求头（绝不转发浏览器 `Cookie`），并对异常响应全面执行密钥脱敏。

---

## 本地开发与调试

需要 **Node.js >= 20**。

```bash
npm install

# 启动 Vite 开发服务器（已内置本地 /api/probe 边缘中转中间件，双模式均可直接联调）
npm run dev

# 类型检查与安全/功能自动化测试
npm run typecheck
npm test

# 构建前端静态产物并在本地 Wrangler Worker 运行时中预览
npm run preview:worker
```

---

## 部署到 Cloudflare Workers Paid

### 方式一：命令行一键部署（推荐）

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` 会自动完成前端静态打包（输出至 `./dist`），并根据 [`wrangler.jsonc`](./wrangler.jsonc) 将静态资源、`worker/index.ts` 与 `PROBE_RATE_LIMITER` 原生限流绑定一键发布至你的 Cloudflare Workers Paid 账号。

### 方式二：Cloudflare Git 自动构建部署

1. 将本目录推送至你的 GitHub / GitLab 仓库（如 `HuePrintWeb`）。
2. 打开 **Cloudflare 控制台 → Workers & Pages → 创建 → 导入仓库**：
   - **构建命令（Build command）**：`npm run build`
   - **部署命令（Deploy command）**：`npx wrangler deploy`
3. 部署完成后可在 **设置 → 域和路由** 中绑定自定义域名。

---

## 本地命令行版（CLI / TUI）

如果需要在内网离线环境、CI/CD 流水线或终端交互式界面中使用完整版工具，可直接运行：

```bash
npx --allow-git=all github:SoraStr/HuePrintTool
```

---

## 署名与开源许可

- **论文与方法学**：*HuePrint: Black-Box LLM Identity Verification via Color-Preference Geometry*（作者：**Xiguan He**、**Siqi Li**）。
- **软件工程实现**：Copyright (c) 2026 **Kirarin**，基于 [MIT License](./LICENSE) 开源。
