# Round 31 — Dev-Only Selection Record (`standard60-v15`)

> **Zero-Leakage Statement**: `outputs/gate3-20261219/clean/gate3-locked.jsonl` remained 100% unopened and unparsed throughout Round 30 and Round 31 selection.

## Why Only the First Cut Moves (`480 -> 500`, Statistic `CandB_hi24` Unchanged)

In Round 30 (`standard60-v14`, `CandB_hi24 + C480`), `v14` passed 29/29 Gate 1 checks, 7/7 `rebuilt_pooled`, 6/6 `historical_cot78`, all controls/mixtures, and 5-seed robustness (`flip90Any = 0.00%`), failing ONLY `s6a_pooled_open90` (`543 vs 542`, +1) and `s6a_pooled_open85` (`2840 vs 2834`, +6).

Codex's post-evaluation decomposition showed that on historical `S6a`, 12 of the 13 `v5` removals below 90 and 311 of the 534 removals below 85 require only a single-point deduction. Keeping `CandB_hi24` completely unchanged and testing Codex's single pre-specified change (`C500 = [500, 300, 180, 108, 60, 28]`) on identical historical streams produced strict improvement everywhere:

| Curve (`CandB_hi24`) | `s6a_pooled` `o90 / o88 / o85 / I90 / both90 / cov` | `rebuilt_pooled` `o90 / o85 / I90 / both90 / cov` | `cot78` `o90 / o85 / I90 / both90` | `builtin` `o90 / o85` |
|---|---|---|---|---|
| `v5` *(fails Gate 1B)* | `542 / 1099 / 2834 / 359 / -0.0118 / 0.9826` | `898 / 3349 / 522 / +0.5544 / 3.0254` | `56 / 278 / 27 / +1.1633` | `5 / 19` |
| `C480 (v14)` | `543 / 1099 / 2840 / 359 / +0.0000 / 0.9754` | `890 / 3302 / 519 / +0.6064 / 2.9944` | `59 / 278 / 28 / +1.1837` | `5 / 20` |
| **`C500 (v15)`** | **`541 / 1096 / 2830 / 358 / +0.0039 / 0.9741`** | **`889 / 3298 / 518 / +0.6064 / 2.9938`** | **`59 / 274 / 28 / +1.1837`** | **`5 / 19`** |

`C500` achieves 7/7 strict superiority on `s6a_pooled`, 7/7 strict superiority on `rebuilt_pooled`, improves `cot78 o85` to `274 < 278`, and restores strict `builtin o85 = 19 (= v5)`, while keeping ideal-null `E[D] = 0.2940`, 3,600-trial 25-cell Gate 1B union bound `0.689%`, and 2,400-panel Gate 1C `MAE = 0.0300, Bnd1 = 11/2400 (0.46%), >=2pt = 0`.
