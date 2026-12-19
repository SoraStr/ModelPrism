# Round 30 — Dev-Only Selection & Pre-Freeze Engineering Record (`standard60-v14`)

> **Zero-Leakage Statement**: All design, ablation, mathematical repair, and candidate selection were conducted exclusively on synthetic Gate 1 fixtures, historical dev/regression corpora, and `outputs/gate3-20261219/clean/new-dev.jsonl` (the pre-locked 23-model development split). `outputs/gate3-20261219/clean/gate3-locked.jsonl` was NEVER opened, parsed, or evaluated for design or parameter tuning.
> *(Audit transparency note: an early exploratory script `outputs/gate3-20261219/verify-v14-sweetspot.ts` ran a startup SHA-256 loop over `clean/sealed-corpus.sha256` without parsing any JSONL content; per Codex pre-freeze audit, all payload-hashing loops were removed from dev scripts and replaced with metadata-only checks prior to final selection.)*

## 1. Root-Cause Diagnosis of Round 29 (`standard60-v13`) & Mathematical Repairs

1. **Why `v13` failed `blind_cot77`, `builtin open85`, and Gate 1C `Bnd1`**:
   - Dropping `Within_fine` (`zW`) and pushing 9 stats through a 2-stage empirical rank-truncated Fisher (`B1`) introduced empirical CDF boundary jitter (`Bnd1 = 2.00%`) and diluted single-mechanism `Within_fine`/`Cross_all` power on CoT twins.
2. **Codex Pre-Freeze Audit Blocker Caught & Repaired Before Freeze**:
   - The initial $O(1)$-in-$d$ prototype computed `sumDot = 0.5 * (qNorm2 - 2*linTot + pTotNorm2 - sumCellNorm2)`, whose global norm subtraction suffered catastrophic cancellation on near-monochromatic panels, causing an exact `p = 0` error on a synthetic `1/8` fixture and violating conditional superuniformity (`Pr(p <= 1/16) = 117/1296 = 0.0903`).
   - **Repaired Engine**: Replaced global subtraction with **anchored doubly-centered cross-cell kernels** `C_ab`, **orthogonal within-cell residual decomposition** `(L_Q, F_Q)` on `K - 1` via `Math.expm1` (pure non-negative sum-of-squares variances), **centered exact-consistency residuals** retaining monochromatic endpoints, full global `Q <-> R` + lexicographic color canonicalization, identical sorted-tuple evaluation for observed/exact/MC states, dynamic scratch buffers (no 128-element limit), and exact `BigInt` rational `pNumerator / pDenominator`.
   - **Verified on ALL Codex Adversarial Fixtures**:
     - Raw-7 naive parity: `<= 3.73e-14` (`2v2`, `3v3`, `3v12`, `5v2`, monochromatic endpoints).
     - Analytical moment SDs vs exhaustive direct enumeration (14,856 allocations across 3 designs): `<= 6.51e-14`.
     - New `p = 0` cancellation fixture: exact `1/8` in both `Q -> R` and `R -> Q`; across all `4 palettes × 1,296 = 5,184` placements: exact `162` at `1/8`, `1,134` at `1`, `0` other.
     - 19-black + 1-cell `3v6`: exact `1/84` across all 20 positions.
     - `Q <-> R` swap & draw-order reversal: bit-for-bit identical under MC and exact branches.
     - Solo speed (`B = 3999`, 5 warm-up + 31 measured): on-lattice `d3 = 9.89 ms`, `d20 = 12.04 ms`, `d50 = 19.15 ms`; `K = 3888` exact = `1.11 ms`.

## 2. Production-Equivalent Finalist Comparison (Exact R29 `v5` Parity Verified)

Evaluated all 5 pre-specified candidates (`S0_v5only`, `S2_hi21`, `CandA_maxAux`, `CandB_hi24`, `CandC_sat`) on identical pre-generated structural permutation streams across curves `C400`, `C440`, `C4b`, reproducing Round 29 `v5` bit-for-bit on `builtin` (`s90=139, o90=5, o85=19`) and full `historical_cot78` (`1,560w: s90=624, o90=56, o85=278, f>90=28, I90=27, both90=1.1633`):

| Candidate (`C4b`) | `builtin o85` | `cot78 R90%` | `cot78 o90 / o85 / I90` | `cot78 both90` | S6a `far_third` (f92 / act90) | Rebuilt `far_third` (f92 / act90) | `new-dev` 1/3 mix (`506p`, f92 / `delta_v5`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `v5` *(fails Gate 1B: 0.413 / 16.3%)* | 19 | 100.00% | 56 / 278 / 27 | +1.1633 | 1.138 (1.00×) / 69 | 1.369 (1.00×) / 139 | 1.217 (1.00×) / +0.000 |
| `S0_v5only + C4b` | 20 | 100.00% | 58 / 281 / 27 | +1.2041 | 1.141 (1.00×) / 71 | 1.400 (1.02×) / 140 | 1.227 (1.01×) / +0.010 |
| `S2_hi21 + C4b` | 20 | 99.68% | 60 / 279 / 28 | +1.1633 | 2.162 (1.90×) / 47 | 2.527 (1.85×) / 91 | 1.798 (1.48×) / +0.581 |
| `CandA_maxAux + C4b` | 20 | 99.68% | 59 / 279 / 28 | +1.1633 | 2.106 (1.85×) / 48 | 2.466 (1.80×) / 93 | 1.773 (1.46×) / +0.555 |
| **`CandB_hi24 + C4b`** | **20** | **99.68%** | **59 / 278 / 28** | **+1.1837** | **2.070 (1.82×) / 46** | **2.431 (1.78×) / 96** | **1.737 (1.43×) / +0.520** |
| `CandC_sat + C4b` | 20 | 99.68% | 61 / 279 / 30 | +1.0000 | 2.488 (2.19×) / 45 | 2.969 (2.17×) / 75 | 2.128 (1.75×) / +0.998 |

**Key Structural Findings**:
1. **Exact-null vs uncalibrated `v5`**: Even pure `S0_v5only + C4b` (using `v5`'s exact 2-DOF statistic) gives `builtin o85 = 20` and `cot78 o90 = 58` because `v5` over-deducts under the i.i.d. null (`maxMean92 = 0.413`, `maxPos92 = 16.33%`, failing Gate 1B).
2. **Why `CandB_hi24 + C4b` is the clear winner**:
   - Strictly dominates `S2`, `CandA`, and `CandC` on `historical_cot78`: matches `v5` on `o85 = 278` (beating `S0 = 281` and `v13 = 291`), **beats `v5` on `both90Margin = +1.1837 > +1.1633`**, maintains `R90 = 99.68%`, and costs only 1 `o90` window over `S0` across 1,560 windows (`59 vs 58`).
   - Simultaneously delivers `1.82×` S6a / `1.78×` Rebuilt `far_third` power (`act>=90`: `69 -> 46` and `139 -> 96`), `+0.520 pts` clean-adjusted net gain on `new-dev` 506-pair all-donor 1/3 silent mixtures, and `26/26` clean retention on `new-dev` fresh 3v3.
   - 2,400-panel Gate 1C stability (RGB100 + legacy): `MAE = 0.0296`, `>=2pt = 0/2400 (0.00%)`, `Bnd1 = 5/2400 (0.21%)`, `Flip90@92 = 7/2400 (0.29%)`.
3. **Why Gate 1B uses 3,600 trials per cell**: Exact discrete DP proved any `480/4000` first-cut curve has a `25.9%–78.9%` false-failure probability across 25 cells at `600` trials, whereas `3,600` trials keeps the exact same strict ceilings (`maxMean92 <= 0.35`, `maxPos92 <= 15.0%`) with a `0.217%` 25-cell union bound (and runs in ~1 minute thanks to the 2.5× faster repaired engine).
