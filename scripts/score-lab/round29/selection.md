# Round 29 — Strictly Dev-Only Architecture Selection (`D0 -> D1 -> D2`)

All architecture and curve selection was executed strictly on dev-only sets (`Gate 1` synthetic, Codex's 19-black-1-cell IID counterexample, synthetic pure-structure/dispersion contrasts, `old15_s6a` [seeds 170–269, 200 folds, 14,200 windows], `old15_rebuilt` [seeds 60–109, 100 folds, 12,300 windows], and dev silent 1/3 mixtures on seeds 170–171 / 60–61). Zero R21 primary, R22, S1/S2, cross-date, or `cotCells` blind data was accessed prior to freezing `round29/frozen.sha256`.

## Stage D0 — Math Correctness, Calibration, MC Stability & Speed
- **Vectorized Pure9 parity vs `v12`**: `max|rawStatFast - rawStatV12| = 5.56e-13` across 36,000 values (10 real pairs × 400 rows × 9 stats); `max|dOmnibusP| = 0.00e+0` on 45/45 pairs.
- **Exact conditional moments** (all 9 stats including `Pool_disp_ex` exact covariance `sum l_a^T C_a l_a + sum kappa_ab^2 V_ab` and `Disp_rand_sq` exact small-side 4th moment): exhaustive enumeration across 70,000 and 352,800 joint allocations verified `maxMeanErr = 2.30e-13`, `maxVarErr = 2.56e-13`.
- **19-black-1-cell (`3v6`, P(red)=1/3) IID counterexample**:
  - `v12` (fixed seed, `B=399`): violated `Pr_{H0}(p <= alpha) <= alpha` on `hex_calm|zh` (`p = 0.0025`, excess `+0.00075`).
  - Exact weighted BigInt histogram enumeration (`prod |A_c| <= 3999`): exact `p = 1/84` on `20/20` cell positions for `A1`, `A2`, and `B1`, with analytical `max(Pr_{H0}(p <= alpha) - alpha) = 0.000000` across all 20 cells × 28 Binomial states.
- **MC stability vs `B=9999` ref (`C2`)**:
  - `Fixed399`: MAE `0.1120`, `P(>=2pt) = 0.60%`, Bnd1 `0.40%`, Flip90 `2.00%`
  - `BC30`: MAE `0.0720`, `P(>=2pt) = 0.00%`, Bnd1 `1.40%` (rejected for boundary-1 instability)
  - `A1 BC480`: MAE `0.0360`, `P(>=2pt) = 0.00%`, Bnd1 `0.00%`, Flip90 `0.20%` (`0/500` pathwise mismatches vs `Fixed 3999`)
  - `B1(1999)`: MAE `0.0467`, `P(>=2pt) = 0.00%`, Bnd1 `1.00%`, Flip90 `0.33%`
  - `B1(3999)`: `P(>=2pt) = 0.00%`, **Bnd1 `0.33%`**, median runtime `20.6 ms` (`3v3 U=120`), `20.4 ms` (`3v20 U=460`), `29.7 ms` (`3v50 U=1060`, **43× faster than `v12 Base1999`**).

## Stage D1 — Pre-Registered Aggregation Comparison (Fixed Curve `C2`, Shared Paired Random Stream)

| Candidate | G1 `m92`/`p>0`/`dDr`/`eDr(all)` | S6 `R90`(Lost/Gain) | S6 `o90`/`f90`/`I90` | S6 `b90`/`p90`/`cov` | Rb `R90`(Lost/Gain) | Rb `o90`/`f90`/`I90` | Rb `b90`/`p90`/`cov` | Dev `Far3` (S6/Rb) | Synth `pure_lang` |
|---|---|---:|---|---|---:|---|---|---:|---:|
| `v5` | 0.413/16.3%/0.182* | 100.0% (0/0) | 202 / 126 (0.89%) | -0.078/+0.188/0.9231 | 100.0% (0/0) | 302 / 183 (1.49%) | +0.604/+0.570/2.0579 | 10 / 26 | — |
| `v12 (B399)` | 0.458/12.2%/0.198/0.174 | 98.67% (59/27) | 194 / 121 (0.85%) | +0.155/+0.090/0.9122 | 98.42% (72/42) | 281 / 180 (1.46%) | +1.256/+1.176/1.9359 | 22 / 66 | 100.0% |
| `A1 (BC480)` | 0.278/14.4%/0.076/0.078 | 99.55% (20/17) | 201 / 125 (0.88%) | -0.058/+0.197/0.9376 | 99.82% (8/34) | 308 / 185 (1.50%) | +0.575/+0.451/2.0704 | 10 / 23 | 44.6% |
| `A2 (BC480)` | 0.278/14.6%/0.078/0.080 | 99.53% (21/17) | 201 / 125 (0.88%) | -0.058/+0.197/0.9376 | 99.85% (7/34) | 308 / 185 (1.50%) | +0.580/+0.454/2.0686 | 10 / 23 | 44.6% |
| **`B1 (1999)`** | **0.274/14.0%/0.096/0.104** | **98.85% (51/35)** | **196 / 121 (0.85%)** | **+0.097/+0.161/0.9049** | **98.99% (46/50)** | **294 / 180 (1.46%)** | **+0.715/+0.763/1.9844** | **22 / 46** | **100.0%** |

**Why `B1` won D1**: `A1` and `A2` capped structural support at `0.5 * H / (1 + H) <= 0.5` against right-skewed `G1`, collapsing both to geometry-only (`v5`-like) tests that underperformed `v5` on `old15_rebuilt` (`f90=185` vs `183`, `cov=2.070` vs `2.058`, `Far3=23` vs `26`) and detected only `44.6%` of `pure_lang_cons`. `B1` was the sole candidate with positive worst-case `min(dI90) = +0.024%` while achieving lower `meanSameDrop` than `v5` on both dev corpora (`0.100 / 0.112` vs `0.106 / 0.119`).

## Stage D2 — Pre-Registered Curves `C1 / C2 / C3` on `B1`

| Curve | G1 `m92`/`p>0`/`dDr`/`eDr(all)` | S6 `R90` | S6 `meanD` | S6 `o90`/`f90`/`b90`/`p90`/`cov` | Rb `R90` | Rb `meanD` | Rb `o90`/`f90`/`b90`/`p90`/`cov` | Dev `Far3` (S6/Rb) | Dev `Nr3` (S6/Rb) |
|---|---|---:|---:|---|---:|---:|---|---:|---:|
| `B1 + C1` | 0.244/14.0%/0.094/0.106 | 98.94% | 0.089 | 196/120/+0.068/+0.146/0.9061 | 99.01% | 0.100 | 299/182/+0.628/+0.630/2.0079 | 20 / 41 | 5 / 17 |
| **`B1 + C2`** | **0.274/14.0%/0.096/0.104** | **98.85%** | **0.100** | **196/121/+0.097/+0.161/0.9049** | **98.99%** | **0.112** | **294/180/+0.715/+0.763/1.9844** | **22 / 46** | **5 / 18** |
| `B1 + C3` | 0.346/14.0%/0.122/0.138 | 98.49% | 0.126 | 195/121/+0.107/+0.175/0.9127 | 98.53% | 0.139 | 283/176/+0.899/+0.986/1.9459 | 24 / 57 | 7 / 22 |

**Final Frozen Selection**: **`B1(3999) + C2`**.
- `B1 + C2` clears every Gate 1 target with wide safety headroom (`m92 = 0.274` vs `0.35` ceiling, vs `C3`'s tight `0.346`), beats `v5` on every Gate 1 metric and on `meanSameDrop` across both dev corpora (`0.100/0.112` vs `0.106/0.119`), keeps `R90 = 98.85% / 98.99%` (`+4` net `same90` on Rebuilt), and upgrades `B` from `1999` to `3999` so boundary-1 MC disagreement drops from `1.00%` to `0.33%` while staying within `20–30 ms` even at `3v50 (U=1060)`.
