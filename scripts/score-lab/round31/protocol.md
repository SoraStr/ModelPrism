# Round 31 — Pre-Registered Evaluation Protocol (`standard60-v15`)

> **Status**: Frozen prior to running Gates 1, 2, or unboxing Gate 3. Verified by `scripts/score-lab/round31/frozen.sha256` (including historical R21/R22 cache digests).
> **Production default**: Remains `standard60-v5` until **100%** of pre-registered Gate 1A, Gate 1B, Gate 1C, Gate 2, and Gate 3 hard criteria pass and independent post-evaluation audit completes.
> **Two-stage execution discipline**: `scripts/score-lab/round31/run.ts --phase=gates12` executes Gates 1A, 1B, 1C, and 2 WITHOUT touching `outputs/gate3-20261219/clean/gate3-locked.jsonl`. Only if `gates12` passes 100% is `--phase=gate3` authorized (enforced in BOTH parent and every Gate-3 worker + atomic one-shot lock `gate3_unboxed.lock`).

## 1. Candidate Specification (`standard60-v15` — `CandB_hi24 + C500`)

`standard60-v15` retains the exact Round 30 zero-cancellation single-stage exact-moment sparse-hinge statistic (`CandB_hi24`) completely unchanged and changes **ONLY** the first deduction threshold from `480` to `500` (`0.120 -> 0.125`), plus two Codex Round 30 audit refinements (exact BigInt bit-shift double conversion preventing 15-digit zero underflow in `omnibusP`, and canonical sorted-histogram `meanExcess` on `<16` incomplete-coverage panels):

- **Statistic (`CandB_hi24`, unchanged)**:
  $$T(\pi) = \sqrt{(Z_W^+)^2 + (Z_X^+)^2 + \big(2.50\,(|Z_D| - 2.40)^+\big)^2 + \big(1.35\,(|Z_{DR}| - 2.55)^+\big)^2 + \big(1.80\,(P - 3.00)^+\big)^2}$$
  where $P = \sqrt{(Z_{LD}^+)^2 + Z_{FC}^2 + Z_{LC}^2}$.
- **Exact Weighted Histogram & Stratified MC**: `exact-histogram` (`seed = null`, BigInt GCD reduced rational) when $\prod_c |\mathcal A_c| \le 3999$; unbiased stratified MC (`B = 3999`, `M = 4000`) otherwise.
- **Discrete Step Curve `C500`**:
  `CUTS_4000 = [500, 300, 180, 108, 60, 28]` (`p <= [0.125, 0.075, 0.045, 0.027, 0.015, 0.007]`, `cap = 6`, 80-pt floor).
  Ideal continuous null moments: `P(ded >= 1) = 12.5%`, `E[ded] = 0.2940`, `SD[ded] = 0.9432` (3,600-trial 25-cell Gate 1B union bound = `0.689%`).

## 2. Pre-Registered Hard Gates (All Executed Inside Frozen `round31/run.ts`)

### Gate 1A — Complete Mathematical & Contract Invariants (16 Hard Checks)
1. Independent naive vs fast raw-7 parity (`< 1e-12`) across `2v2 (N=4)`, `3v3`, `3v12`, `5v2`, and monochromatic-endpoint panels.
2. Analytical moment SDs vs exhaustive direct enumeration (`14,856` allocations across `Four 2v2`, `Mixed 2v3/3v2`, and `3v4 + three 2v2`, `< 1e-12`).
3. Global `Q <-> R` swap & within-cell draw-order reversal bit-for-bit full-evidence parity (MC + exact + incomplete 15-cell `<16` `meanExcess`).
4. Coverage boundaries (`11 -> 79`, `12 -> 84`, `15 -> 84`, `16 -> 100`, `20 -> 100`).
5. Unknown keys excluded & non-finite RGB filtered prior to coverage (`15 std + 1 unknown + NaN/Inf => paired=15, ceiling=84, ded=0`).
6. Monochromatic panel returns `p = 1/1`, `ded = 0`.
7. Monochromatic-endpoint `LC/FC` consistency retains non-zero signal (`pairNormZ > 0`).
8. Oversized input (`20 cells × n = 7`, `140 > 128`) produces finite stats (zero `NaN`).
9. Codex 19-black + 1-cell `3v6` returns exact `1/84` across all 20 positions + exact `BigInt` superuniformity.
10. Codex cancellation fixture: ALL 4 adversarial palettes (`40`, `111*100/255`, `20`, `80`) × `1,296` placements (`5,184` placements) yield exact `162` at `1/8`, `1,134` at `1`, `0` other, both orientations exact `1/8`.
11. Exact/MC cutoff boundary: `K = 3999` (`3 * 31 * 43`) uses `exact-histogram`; `K = 4000` (`4 * 4 * 5 * 5 * 10`) uses `mc-stratified`.
12. Tiny exact rational `omnibusP` non-underflow (`p = 1 / 7054897279731663673376 > 0`).
13. Exact `BigInt` rational boundaries for every cut in `C500 = [500, 300, 180, 108, 60, 28]`.
14. Exact 4-case channel-penalty contract (`95,8,100=>95`, `95,8,100,ded=6=>89`, `90,8,84=>76`, `72,10,100,ded=6=>70`).
15. Live `applySignatureCheckToReport` zero-repermutation replay idempotence (`ignored_by_proxy -> 95`).
16. Bit-for-bit full-evidence parity between production `src/core/standardScore.ts` and frozen `scripts/score-lab/round31/candidate.ts`.

### Gate 1B — Null Calibration (3,600-Trial Primary + 600-Trial E2E + Rare-Color Sequential Holm)
- `selfPenalized = 0/194`, `selfReordered = 0/194`, `unbalancedMaxDrop = 0`
- `iidMaxMean92 <= 0.35`, `iidMaxMean98 <= 0.35`, `iidMaxPos92Pct <= 15.0%`
- `iidDepthDrift92 <= 0.15`, `allDepthEntDrift92 <= 0.15`, `iidHoleDrift92 <= 0.10`
- `e2eNarrow3v3Same95Ratio >= 90%`, `e2eNarrow3v12Same95Ratio >= 90%` (`600` E2E trials/depth)
- Rare-color `99/1` & `95/5` (`2,000` trials each across all 6 `C500` cuts, true sequential Holm-Bonferroni at FWER `0.05`).
- 600-trial `runGate1` bank reported separately with explicit `depth3EntDrift92` column.

### Gate 1C — MC Stability (2,400 Panels) & Solo Contention-Free Timing
- `MAE <= 0.08`, `>=2pt <= 12/2400`, `Bnd1 <= 24/2400 (1.0%)`, `Flip90@92 <= 24/2400 (1.0%)`, `exactDisagree = 0`.
- Solo on-lattice median (5 warm-up + 31 measured, BEFORE spawning workers): `d3 <= 30 ms`, `d20 <= 35 ms`, `d50 <= 50 ms` (off-lattice & `K=3888` reported as diagnostics).

### Gate 2 — Historical Regression & Multi-Mechanism Suite
- Per-block hard safety (`s6a_r21`, `s6a_r22_new`, `rebuilt_r21`, `rebuilt_r22_new`): `R90 >= 98.0%`, `wiped = 0`, `wiped10 = 0`, `lostHalf <= 1`, `low <= legacy.low`, `I90_rate - v5_I90_rate <= +0.05%`.
- Pooled S6a & Pooled Rebuilt (independently): `open90 <= v5`, `open88 <= v5`, `open85 < v5`, `fullAbove90 <= v5`, `I90 <= v5`, `covOpen < v5`, `both90Margin >= v5`.
- Full `historical_cot78` (`1,560w`): `R90 >= 98.0%`, `wiped = 0`, `low <= legacy.low`, `open85 <= v5`, `both90Margin >= v5`, `I90_rate <= v5_I90_rate + 0.10%`, `open90_rate <= v5_open90_rate + 0.25%`.
- Controls: `same90 >= 95% * legacy`, `low <= legacy.low`, **strict `builtin open85 <= v5`**, `builtin open90 <= v5`, `subset39/123 open85 <= v5`, zero extra cross-date wipeouts.
- Silent mixtures (`far_third` S6a & Rebuilt): `fixed92 meanDrop >= 1.70 * v5`, actual `>=90 <= v5`, **complete `StandardScoreEvidence` JSON deep-equality** between `far_third` and `far_third_telemetry` under shared structural seed.
- 5-seed robustness (`>= 4/5` seeds satisfy `R90 >= 98.0%` on BOTH `S1` and `rebuilt_r22_new`) + **5,000-draw identity-clustered Gate-2 bootstrap 95% CIs** (`bootstrap_ci.csv`).

### Gate 3 — Sealed 23-Model Blind Holdout (`outputs/gate3-20261219/clean/gate3-locked.jsonl`)
> **Strict Authorization**: Opened ONCE ONLY AFTER `gates12_verdict.json` records `allPassed === true`, verified in BOTH parent and every Gate-3 worker + persistent `gate3_unboxed.lock`.

- **`G3-H0`**: `frozen.sha256` & `sealed-corpus.sha256` pass; 0 `new_dev` overlap; 0 `B5` backfill contamination; `>= 21/23` `G3-S` (`460w`) & `>= 12/14` `G3-C` (`280w`) valid; active impostor population (`legacy >= 82`) spans `>= 10` source identities.
- **`G3-H1`**: `G3-S` (`R90 >= 98%`, `0` extra wipe/`lostHalf`/low, mean ded inc `<= +0.10`) & `G3-C` (`R90 >= 97%`, `0` extra wipe/`lostHalf`/low, mean ded inc `<= +0.15`).
- **`G3-H2`**: Separate `G3-S` & `G3-C` query-level `open90 <= v5`, `open85 <= v5`, `I90 <= v5`; pooled equal-identity active wrong ded `>= v5 - 0.02`, active margin `>= v5 - 0.02`; conditional `both90Margin >= v5` if `>= 20` pairs across `>= 5` query ids.
- **`G3-H3` (`G3-M`, `23 × 22 × 20 = 10,120` all-donor 1/3 silent mixtures)**: all-donor `D_15 >= 1.30 * D_5` & `D_15 - D_5 >= +0.30`; all-donor `<90` crossing `>= 1.25 * v5`; far-donor top-50% `D_15 >= 1.50 * D_5`; actual `>=90` survival `<= v5`; clean-adjusted gain $\bar\Delta \ge +0.25$, `>= 65%` positive recipients, two-way identity bootstrap 95% lower bound `> 0`, every leave-one-recipient-out mean `> 0`.
- **`G3-H4`**: Full `StandardScoreEvidence` deep-equality telemetry check across ALL 23 recipients; bit-for-bit prod vs candidate full-evidence parity; replay idempotence; zero `standard60` activation on non-unit temperature (`0.7/1.2`) and Implicit CSS/Stealth schedules.
- All 11 structured diagnostics published in full (`gate3_diagnostics.csv`), including non-unit temperature RGB counterfactual using `groupSamplesByCell(win, temp)`.

## 3. Strict Promotion Rule
Promote `DEFAULT_STANDARD_SCORE_POLICY` from `"standard60-v5"` to `"standard60-v15"` **ONLY IF** 100% of Gates 1A, 1B, 1C, 2, and `G3-H0..G3-H4` pass AND Codex post-evaluation audit finds zero blockers.
