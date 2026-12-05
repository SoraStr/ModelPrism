# Expert Darkroom Mode

**Expert Mode** exposes three persistent workspaces from the centered pill navigation bar (preserving form inputs and paid results across tab switches):

- `01` **Check**: Single-endpoint fingerprinting against the 203-model reference library.
- `02` **Compare**: Live A/B endpoint comparison (`same_gateway` vs `cross_provider`).
- `03` **Library**: Browse 203 built-in models and manage browser-local custom baselines.

## Single-Endpoint Check

- **Smart Model Binding (`src/core/modelBinding.ts`)**: Matches exact IDs, known aliases, or normalized names, falling back cleanly to blind attribution for unlisted models.
- **Sampling Presets**:
  - **Quick (30 calls)** with one-click independent **60-call Stage-2 confirmation (`stage2_confirm`)** or cheaper 30-call `append`.
  - **Standard (60 calls)** and **Deep (120 calls)** for tighter confidence bounds.
  - **Stealth**: Implicit frontend CSS/design-token probes that bypass explicit color-prompt filters (`pong` traps) and resist system-prompt bias.
- **Visual Forensics**: Interactive **3D RGB100 Point-Cloud Canvas** (`Iso`, `RG`, `BG`, `RB` presets), collapsible **Color DNA** swatch comparison strips with opaque hover loupe, Top-K candidate cards, and statistical telemetry drawer.

## Dual-Mode A/B Comparison

| Compare Mode | Use Case | Primary Distance |
| :--- | :--- | :--- |
| **`same_gateway`** | Before/after drift or proxy verification on one gateway | `u_reg_clipped` / `energy_reg` + exact Hex JSD |
| **`cross_provider`** | Same model family across distinct cloud providers / quantization stacks | Study S2 calibrated multi-scale `hybrid` distance |

::: tip Cross-Provider Budget Note
Easy Mode automatically upgrades cross-provider comparisons to **Standard (60 calls/side, 20 prompts, 0% FAR on Study S2)**. Runs with `<= 12` shared prompts are flagged as `lowBudgetScreening`.
:::

## Reference Library & Custom Enrollment

- Ships **203 models across 46 vendors** (`192` with Stealth implicit CSS baselines, `123` with dual-profile `cot_low` thinking baselines).
- Custom baseline enrollment saves color distributions only in browser `localStorage` and enforces minimum coverage (`>= 4` valid groups, `>= 3` groups with `>= 2` repeats, `>= 8` valid colors).
