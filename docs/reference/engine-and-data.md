# 核心引擎与数据资产

ModelPrism 的核心算法代码同时服务于浏览器 WebUI（`src/core/`）与独立 CLI / Skill（`skills/modelprism/src/core/`），保证多端计算比特级一致。

## 1. 仓库核心目录速览

```text
ModelPrism/
├── docs/                              # VitePress 文档库（Spectral Glass 主题）
├── public/
│   ├── data/
│   │   ├── prompts.json               # 标准探针与 Stealth 隐蔽 CSS 题库
│   │   ├── reference-library.json     # 203 模型双档参考指纹库
│   │   ├── thresholds.json            # B10 / B3v3 / B6v6 / S2 校准阈值表
│   │   └── demo-scenarios.json        # 4 组免 Key 离线回放演示数据
│   ├── _headers
│   └── theme-init.js
├── src/
│   ├── core/                          # 通用核验与取证核心引擎
│   │   ├── collector.ts               # 多协议采集、Claude 自动回退与 1-bit 验签
│   │   ├── metrics.ts                 # RGB100 能量、U 统计量、混合距离、置换检验
│   │   ├── verdict.ts                 # 充分性门禁、ABG-Core 归因与双端对比判定
│   │   ├── parser.ts                  # 颜色与推理链路解析器（v3）
│   │   ├── prompts.ts                 # 预设采样计划与独立二阶段调度
│   │   ├── modelBinding.ts            # 请求模型 ID 与参考基线智能绑定
│   │   ├── customHeaders.ts           # 自定义请求头解析与脱敏工具
│   │   ├── library.ts                 # 参考库加载与自定义基线构建
│   │   ├── i18n.ts                    # 核心结论中英双语文案
│   │   └── types.ts
│   └── web/                           # React 19 + Spectral Glass 前端界面
│       ├── api.ts                     # 浏览器本地流式检测与自定义基线存储
│       ├── easy/                      # 简易模式模型发现、预算规划与清单评估
│       ├── components/                # 简易向导/报告、专业视图、3D RGB 立方体
│       └── styles/                    # Spectral Glass 浅/深双主题设计令牌
├── skills/modelprism/                 # 自包含零依赖 Agent Skill
├── worker/                            # Cloudflare Worker 边缘中转与 socketHttp
└── tests/                             # Vitest 自动化回归测试套件（35 用例）
```

## 2. 内置数据资产规模

| 数据文件 | 关键统计 |
| :--- | :--- |
| `reference-library.json` | 覆盖 **46 个厂商共 203 个模型**；其中 **192 个**含 Stealth 隐式 CSS 基线，**123 个**含双档 `cot_low` 思考基线 |
| `thresholds.json` | 包含 `B10_stage1`、`B10_stage2`、`B3v3`、`B6v6` 与 Study S2 跨供应商校准阈值 |
| `prompts.json` | 包含标准色彩探针（`hex_*` / `rgb_*`）与 Stealth 隐式 CSS 变量探针（`imp_*`） |
| `demo-scenarios.json` | 提供 `Match`、`Swap`、`Same-Family Substitution`、`Drift` 四组离线回放场景 |
| `tests/fixtures/s2-multiprovider.json` | 锁定 Study S2 的 **18 对同声明模型**与 **135 对异声明模型**作为回归基线 |
