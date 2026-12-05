# Core Engine & Datasets

ModelPrism shares its verification algorithms across the browser WebUI (`src/core/`) and standalone Agent Skill (`skills/modelprism/src/core/`).

## 1. Repository Layout

```text
ModelPrism/
├── docs/                              # VitePress docs site (Spectral Glass theme)
├── public/data/
│   ├── prompts.json                   # Standard & Stealth implicit CSS prompt battery
│   ├── reference-library.json         # 203-model dual-profile fingerprint library
│   ├── thresholds.json                # B10 / B3v3 / B6v6 / S2 calibrated cutoffs
│   └── demo-scenarios.json            # 4 held-out offline replay scenarios
├── src/core/                          # Browser/Node verification & forensics engine
├── src/web/                           # React 19 + Spectral Glass WebUI
├── skills/modelprism/                 # Zero-dependency standalone Agent Skill
├── worker/                            # Cloudflare Worker relay + socketHttp
└── tests/                             # Vitest suite (35 tests across 3 files)
```

## 2. Dataset Summary

| Asset | Details |
| :--- | :--- |
| `reference-library.json` | **203 models across 46 vendors** (`192` with Stealth implicit CSS baselines, `123` with dual-profile `cot_low` baselines) |
| `thresholds.json` | Calibrated `B10_stage1`, `B10_stage2`, `B3v3`, `B6v6`, and Study S2 thresholds |
| `prompts.json` | Explicit color probes (`hex_*`, `rgb_*`) and implicit frontend CSS probes (`imp_*`) |
| `demo-scenarios.json` | Offline replays for `Match`, `Swap`, `Same-Family Substitution`, and `Drift` |
| `tests/fixtures/s2-multiprovider.json` | Locked Study S2 regression set (**18 genuine** cross-provider and **135 impostor** pairs) |
