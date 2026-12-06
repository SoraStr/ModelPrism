# 系统架构与安全加固

ModelPrism 在设计上坚持 **“零信任隐私”** 与 **“100% 浏览器本地计算”**：Cloudflare Worker 仅充当可选的纯内存免跨域中转层，全部统计运算与数据资产都在客户端执行。

## 1. 计算与数据零服务端落盘

- **浏览器端核心引擎**：221 模型参考指纹库（`public/data/reference-library.json`）、探针题库（`public/data/prompts.json`）、校准阈值（`public/data/thresholds.json`）、RGB100 距离矩阵、999 次置换检验与 3D 点云画布全部在用户浏览器本地运行。
- **密钥内存生命周期**：API Key 仅驻留 React 标签页内存，不写入 `localStorage`、Cookie 或导出的审计 JSON；本地仅保存用户录入的自定义模型**色彩分布**（键名 `hueprint-public-baselines-v1`）。
- **零日志 Worker 配置（`wrangler.jsonc`）**：
  - `observability.enabled: false`：禁用 Workers 请求与运行日志。
  - 无 KV / D1 / R2 存储绑定：`/api/probe` 与 `/api/models` 全程纯内存流转。

## 2. 边缘中转安全加固（`worker/`）

| 防护层 | 实现模块 | 防护规则 |
| :--- | :--- | :--- |
| **SSRF 与目标地址校验** | `worker/probeHandler.ts` | 拦截回环地址（`127.0.0.0/8`、`::1`）、RFC1918 私网、CGNAT（`100.64.0.0/10`）、云厂商元数据（`169.254.169.254`、`100.100.100.200`、`fd00:ec2::254`、`metadata.google.internal`）、IPv6 链路本地/ULA/NAT64（`64:ff9b::/96`、`64:ff9b:1::/48`）、进制混淆 IP、内网后缀及数据库/缓存端口 |
| **重定向逐跳复核** | `worker/probeHandler.ts` | 显式设置 `redirect: "manual"`，手动跟随最多 **3 跳** 重定向；拒绝 POST 转 GET 的 `303` 重定向；每一跳重新校验 SSRF，任意 Origin 变更（域名、端口或协议变化）时自动剥离鉴权头与自定义敏感头 |
| **跨站盗刷防护** | `worker/probeHandler.ts` / `vite.config.ts` | 校验 `Sec-Fetch-Site`（拒绝 `cross-site` 与 `same-site`）以及严格同源 `Origin`（拒绝 `"null"` 不透明源与外部站点）；Vite 本地开发中转显式校验 `Host` 仅允许 `localhost`/`127.0.0.1`/`[::1]` |
| **原生边缘限流** | `wrangler.jsonc` | 绑定 `PROBE_RATE_LIMITER`，限制单 IP 每 **60 秒**最多 **240 次** 探针调用（IPv6 按 `/64` 前缀分桶限流），并内置单实例内存限流兜底 |
| **载荷与安全响应头** | `worker/index.ts` | 请求体上限 **64 KiB**、上游响应上限 **512 KiB**、超时 **45 秒**；黑名单拦截高危与逐跳头（绝不透传 `Cookie`、`Host`、`Forwarded`、`CF-*` 等）并校验自定义头语法/数量/长度；注入严格 CSP 与异常密钥脱敏 |
| **明文 HTTP TCP Socket** | `worker/socketHttp.ts` | 使用 Cloudflare Workers 原生 `cloudflare:sockets` 支持公网 HTTP 域名、IP 与自定义端口 |
