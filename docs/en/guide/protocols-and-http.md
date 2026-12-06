# Protocols, HTTP Endpoints & Headers

ModelPrism supports all major LLM API protocols, dual transport modes, and structured custom HTTP headers.

## Supported Protocols

| Protocol | Behavior |
| :--- | :--- |
| `auto` (default) | Detects protocol automatically; for Claude-family models, **probes Anthropic Messages (`/v1/messages`) first** and falls back seamlessly to OpenAI Chat Completions if unsupported |
| OpenAI Chat Completions | Standard `/v1/chat/completions` |
| OpenAI Responses | `/v1/responses` |
| Anthropic Messages | Native `/v1/messages` with thinking-block extraction and 1-bit signature checks |
| Cloudflare Workers AI / AI Gateway | Account ID and gateway-aware routing |

::: info Anthropic 1-Bit Signature Integrity Check
When a Claude endpoint returns thinking blocks with signatures, ModelPrism runs a **3-call single-endpoint check**: it fetches a thinking signature, sends an **unmodified control turn** (which must return `HTTP 200` to filter gateways that reject history thinking blocks), and finally replays a 1-bit flipped signature to verify strict rejection (`HTTP 400`). To rule out self-signed relays, use cross-endpoint verification against a trusted official endpoint. It also flags forged UUID signatures, non-Base58 `msg_01` IDs, and oversized zero-think signatures.
:::

## Dual Transport Modes

1. **Edge Relay (default)**: Forwards `POST /api/probe` and `POST /api/models` strictly in-memory through the same-origin Cloudflare Worker to bypass upstream CORS limits. Supports public **plain HTTP** domains, raw IPs, and custom ports via `cloudflare:sockets` (`worker/socketHttp.ts`).
2. **Browser Direct**: Sends `fetch()` directly from the browser so API keys never pass through the Worker edge. Ideal for CORS-enabled APIs (OpenRouter, Anthropic direct-browser header) and `127.0.0.1` / LAN endpoints (`Ollama`, `vLLM`, `LM Studio`).

## Custom HTTP Headers

- Available across Check, Compare (per side), Easy Mode, and Custom Baseline Enrollment.
- Supports pasting multi-line `Key: Value` text or JSON objects directly into the header name input.
- Edge Relay blocks forbidden/hop-by-hop headers (such as `Cookie`, `Host`, `Forwarded`, `CF-*`), validates custom header syntax/count/length, rejects POST-to-GET `303` redirects, and strips auth/custom headers on any origin change across redirects.
