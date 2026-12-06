# 协议、HTTP 端点与请求头

ModelPrism 支持主流大模型推理协议与多种网络拓扑，并提供独立的传输通道切换与安全边界控制。

## 支持的接口协议

| 协议选项 | 说明 |
| :--- | :--- |
| `auto`（默认） | 自动路由协议；针对 Claude 系模型时，**优先试探 Anthropic Messages（`/v1/messages`）**，目标网关不支持时自动无感回退 OpenAI Chat Completions |
| OpenAI Chat Completions | 标准 `/v1/chat/completions` 接口 |
| OpenAI Responses | `/v1/responses` 接口（支持推理参数配置） |
| Anthropic Messages | 原生 `/v1/messages` 接口，支持提取 `thinking` 块及 1-bit 思考签名完整性校验 |
| Cloudflare Workers AI / AI Gateway | 支持填写入口账号 ID 与对应路由格式 |

::: info Claude 1-bit 思考签名校验
对于返回了思考块签名的 Claude 接口，ModelPrism 单端自检执行 **3 次调用协议**：先获取思考签名，再发送**未篡改原样签名对照组**（须返回 `HTTP 200`，过滤不支持多轮历史思考块的网关），最后翻转 1 bit 回传验证服务端是否严格拒收（`HTTP 400`）。单端自检无法排除中转自签自验；若需验证与官方同源，请配合双端交叉互验。同时自动识别伪造 UUID 签名、非 Base58 `msg_01` 编号与零思考超大签名。
:::

## 双请求通道

1. **边缘中转（Edge Relay，默认）**：
   - 请求经由同源 Cloudflare Worker（`POST /api/probe` 与 `POST /api/models`）纯内存转发，解决绝大多数上游接口未开放浏览器 CORS 的问题。
   - **支持明文 HTTP 公网接口**：Worker 通过原生 TCP Socket（`cloudflare:sockets`，实现位于 `worker/socketHttp.ts`）直接连接公网 HTTP 域名、原始 IP 与自定义端口，避免 HTTPS 页面下的 Mixed Content 拦截。
2. **浏览器直连（Browser Direct）**：
   - 浏览器直接向目标端点发起 `fetch()`，API Key 全程不经过本站 Worker。
   - 适用于已开放 CORS 的平台（如 OpenRouter、支持直连头的 Anthropic）以及本机 / 局域网服务（`Ollama`、`vLLM`、`LM Studio` 等，兼容 W3C Local Network Access）。

## 自定义 HTTP 请求头

在验真、双端对比（A/B 两侧独立配置）、简易模式与自定义基线录入中，均可通过键值行编辑器传入自定义请求头：

- 支持在名称输入框中**直接粘贴多行 `Key: Value` 文本或 JSON 对象**，自动拆分为多行键值。
- 边缘中转层（`worker/probeHandler.ts`）会在转发前过滤高危请求头（如 `Cookie`、`Host`、`Forwarded`、`CF-*` 等），并在跨域名或跨协议重定向时剥离鉴权头与自定义敏感头。
- 在页面提示中，若检测到在「边缘中转」模式下填写了本地/内网地址，或在内网 `https://` 页面下使用「浏览器直连」访问公网明文 `http://` 地址，界面会给出直接的一键切换链接。
