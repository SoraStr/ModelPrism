# Round 32 — Pre-Registered Evaluation Protocol (`standard60-v16`)

> **Status**: Frozen prior to running Gates 1, 2, or unboxing Gate 3. Verified by `scripts/score-lab/round32/frozen.sha256` (including all 43 historical R21/R22 cache JSON digests).
> **Precommitted independent seed**: `MASTER_SEED = 20261232` (chosen deterministically by round index prior to any Round 32 run; no seed shopping or replacement).
> **Production default**: Remains `standard60-v5` until **100%** of pre-registered Gate 1A, Gate 1B, Gate 1C, Gate 2, and Gate 3 hard criteria pass and independent post-evaluation audit completes with zero blockers.
> **Two-stage execution discipline**: `scripts/score-lab/round32/run.ts --phase=gates12` executes Gates 1A, 1B, 1C, and 2 WITHOUT touching `outputs/gate3-20261219/clean/gate3-locked.jsonl`. Only if `gates12` passes 100% is `--phase=gate3` authorized, with strict ordering: (1) verify `frozen.sha256` & `gates12_verdict.json` bound to `frozenManifestSha256`, (2) atomically acquire persistent `gate3_unboxed.lock` with unique `runToken`, (3) verify `sealed-corpus.sha256`, (4) authorize Gate-3 workers against that exact `runToken`.

## 1. Candidate Specification (`standard60-v16` — `CandB_hi24 + C500_std + Exact Besag-Clifford B_max=19,999`)

`standard60-v16` preserves the exact zero-cancellation single-stage exact-moment sparse-hinge statistic (`CandB_hi24`) and solves the cross-seed permutation-estimation variance bottleneck identified in Codex's Round 31 post-evaluation audit within the existing latency budget:

- **Statistic (`CandB_hi24`, unchanged)**:
  $$T(\pi) = \sqrt{(Z_W^+)^2 + (Z_X^+)^2 + \big(2.50\,(|Z_D| - 2.40)^+\big)^2 + \big(1.35\,(|Z_{DR}| - 2.55)^+\big)^2 + \big(1.80\,(P - 3.00)^+\big)^2}$$
  where $P = \sqrt{(Z_{LD}^+)^2 + Z_{FC}^2 + Z_{LC}^2}$.
- **Exact Weighted Histogram & Exact Besag–Clifford (1991) Sequential Stratified MC**:
  - Uses `exact-histogram` (`seed = null`, BigInt GCD reduced rational, exact IEEE-754 binary64 round-to-nearest-even `exactBigRatioToDouble`) when $\prod_c |\mathcal A_c| \le 3999$.
  - Otherwise uses flat typed-array zero-allocation stratified MC with **exact Besag–Clifford (1991) sequential stopping** at $h = \lfloor B_{\max}/8 \rfloor + 1 = 2500$ exceedances and $B_{\max} = 19,999$ ($M = 20,000$, **5× lower MC variance** than `B = 3,999`):
    - If $h = 2500$ exceedances are reached at draw $\tau \le 19,999$, stops immediately and returns exact reduced rational $p = 2500 / \tau > 0.125$ (`ded = 0`).
    - Otherwise returns exact reduced rational $p = (G_{19999} + 1) / 20000 \le 0.125$.
    - **Proven invariants**: (i) bit-for-bit identical deductions to unstopped fixed $B = 19,999$ on every cut $\le 0.125$; (ii) exact finite-sample superuniformity $\Pr_{H_0}(p \le \alpha) \le \alpha$ for EVERY $\alpha \in (0, 1]$ under arbitrary discrete nulls with ties; (iii) exact 0-ULP floating-point parity between production's flat fast path and the un-flattened reference `scripts/score-lab/round32/candidate.ts`.
- **Standard-Alpha Step Curve `C500_std`**:
  `V16_CUTS_4000 = [500, 300, 200, 120, 60, 28]` (`p <= [0.125, 0.075, 0.050, 0.030, 0.015, 0.007]`, `cap = 6`, 80-pt floor).
  Ideal continuous null moments: `P(ded >= 1) = 12.5%`, `E[ded] = 0.3020`, `SD[ded] = 0.9648`, discrete-convolution 25-cell 3,600-trial union bound = `4.43%`.

## 2. Pre-Registered Hard Gates (100% Executed Inside Frozen `round32/run.ts`, Exact Unrounded Comparisons)

### Gate 1A — Complete Mathematical & Contract Invariants (All Directly Verified Inside Frozen Runner)
1. Direct raw-7 (`sW, sX, sD, sDR, sLD, sLC, sFC`) & analytical SD parity (`< 1e-12`) against exhaustive enumeration across `Four_2v2`, `Mixed_2v3_3v2`, and `3v4 + three 2v2` (`14,856` allocations) PLUS standalone `2v2`, `3v3`, `3v12`, `5v2`, and monochromatic-endpoint raw-7 parity (`< 1e-12`).
2. Global `Q <-> R` swap & within-cell draw-order reversal bit-for-bit full-evidence parity (MC + exact + incomplete 15-cell `<16` `meanExcess`) + bit-for-bit production flat fast path vs un-flattened reference `round32/candidate.ts` parity.
3. Exact Besag–Clifford stopping equivalence vs unstopped fixed `B = 19,999` across null, borderline, and impostor panels (early-stop yields `p > 0.125` and `ded = 0`; non-stopped yields exact `pNumerator/pDenominator` match).
4. Coverage boundaries (`11 -> 79`, `12 -> 84`, `15 -> 84`, `16 -> 100`, `20 -> 100`) & unknown/non-finite RGB filtering prior to coverage (`15 std + 1 unknown + NaN/Inf => paired=15, ceiling=84, ded=0`).
5. Monochromatic panel returns `p = 1/1, ded = 0`; monochromatic-endpoint retains `pairNormZ > 0`; oversized input (`20 cells × n = 7`, `140 > 128`) produces finite stats (zero `NaN`).
6. Full 84-allocation null enumeration on Codex's 19-black + 1-cell `3v6` fixture (verifying exact `1/84` across all 20 positions AND exact superuniformity across all 84 allocations!).
7. Codex cancellation fixture: ALL 4 adversarial palettes (`40`, `111*100/255`, `20`, `80`) × `1,296` placements (`5,184` placements) yield exact `162` at `1/8`, `1,134` at `1`, `0` other.
8. Exact/MC cutoff boundary (`K = 3999` uses `exact-histogram`, `K = 4000` uses `mc-stratified`) + explicit tiny rational `1 / 7054897279731663673376` (`1.417455081696151e-22`) + exact IEEE-754 binary64 round-to-nearest-even tests (`1/(2^53+1)`, `1/2^1070`, `1/2^1074`, `1/2^1075`, `3/2^1075`).
9. Exact `BigInt` rational boundaries for all 6 cuts of `V16_CUTS_4000 = [500, 300, 200, 120, 60, 28]` tested directly through BOTH production `standardScoreDeduction` AND candidate `nominalDeductionC500Std`.
10. Exact 4-case channel-penalty contract (`95,8,100=>95`, `95,8,100,ded=6=>89`, `90,8,84=>76`, `72,10,100,ded=6=>70`).
11. Live `applySignatureCheckToReport` zero-repermutation replay idempotence on a **non-monochromatic `mc-stratified`** panel (explicitly verifying `method === "mc-stratified"` and unchanged report across `ignored -> verified -> forged -> ignored`).

### Gate 1B — Null Calibration (3,600-Trial Primary + 600-Trial E2E + Rare-Color Sequential Holm)
- Identical thresholds to Round 30/31: `selfPenalized = 0/194`, `selfReordered = 0/194`, `unbalancedMaxDrop = 0`, `iidMaxMean92 <= 0.35`, `iidMaxMean98 <= 0.35`, `iidMaxPos92Pct <= 15.0%`, `iidDepthDrift92 <= 0.15`, `allDepthEntDrift92 <= 0.15`, `iidHoleDrift92 <= 0.10`, `e2eNarrow3v3Same95Ratio >= 90%`, `e2eNarrow3v12Same95Ratio >= 90%`, rare-color `99/1` & `95/5` (`2,000` trials each across all 6 `C500_std` cuts, true sequential Holm-Bonferroni at FWER `0.05`).

### Gate 1C — MC Stability (2,400 Panels) & Solo Contention-Free Timing
- Identical thresholds to Round 30/31: `MAE <= 0.08`, `>=2pt <= 12/2400`, `Bnd1 <= 24/2400 (1.0%)`, `Flip90@92 <= 24/2400 (1.0%)`, `exactDisagree = 0`.
- Solo contention-free null median (5 warm-up + 31 measured, BEFORE spawning workers): `d3 <= 30 ms`, `d20 <= 35 ms`, `d50 <= 50 ms` (off-lattice, `K=3888`, AND worst-case `p=0` full-`19,999` impostor timing reported transparently in `gate1c.csv`).

### Gate 2 — Historical Regression & Multi-Mechanism Suite (All Original Thresholds Unchanged, Exact Unrounded Comparisons)
- Per-block hard safety (`s6a_r21`, `s6a_r22_new`, `rebuilt_r21`, `rebuilt_r22_new`): `R90 >= 98.0%`, `wiped = 0`, `wiped10 = 0`, `lostHalf <= 1`, `low <= legacy.low`, `I90_rate - v5_I90_rate <= +0.05%` (unrounded).
- Pooled S6a & Pooled Rebuilt (independently): `open90 <= v5`, `open88 <= v5`, `open85 < v5`, `fullAbove90 <= v5`, `I90 <= v5`, `covOpen < v5`, `both90Margin >= v5` (unrounded).
- Full `historical_cot78` (`1,560w`): `R90 >= 98.0%`, `wiped = 0`, `low <= legacy.low`, `open85 <= v5`, `both90Margin >= v5` (unrounded), `I90_rate <= v5_I90_rate + 0.10%`, `open90_rate <= v5_open90_rate + 0.25%`.
- Controls: `same90 >= 95% * legacy`, `low <= legacy.low`, strict `builtin open85 <= v5`, `builtin open90 <= v5`, `subset39/123 open85 <= v5`, zero extra cross-date wipeouts.
- Silent mixtures (`far_third` S6a & Rebuilt): `fixed92 meanDrop >= 1.70 * v5`, actual `>=90 <= v5`, complete `StandardScoreEvidence` JSON deep-equality telemetry invariance.
- 5-seed robustness: `>= 4/5` seeds satisfy `R90 >= 98.0%` on BOTH `S1` AND **ALL `4,503` `v5`-positive windows** of `rebuilt_r22_new`!
- 5,000-draw identity-clustered Gate-2 bootstrap 95% CIs (`bootstrap_ci.csv`).

### Gate 3 — Sealed 23-Model Blind Holdout (`outputs/gate3-20261219/clean/gate3-locked.jsonl`)
- **`G3-H0`**: `frozen.sha256`, `gates12_verdict.json` (bound to `frozenManifestSha256`), `gate3_unboxed.lock` (`runToken`), and `sealed-corpus.sha256` pass; 0 `new_dev` overlap; 0 `B5` backfill contamination; `>= 21/23` complete 20-cell `G3-S` (`460w`) & `>= 12/14` complete 20-cell `G3-C` (`280w`); active impostor population (`legacy >= 82`) spans `>= 10` source identities.
- **`G3-H1..G3-H3`**: Identical pre-registered hard thresholds to Round 30/31 (exact unrounded comparisons; hard assertion against missing donor samples in `G3-M`).
- **`G3-H4`**: Full `StandardScoreEvidence` JSON deep-equality telemetry check verified explicitly across all 23 recipients (`telTested >= 23 && telMismatch === 0`); bit-for-bit prod vs candidate parity (`>= 200`); live Gate-3 non-monochromatic MC signature replay idempotence; zero `standard60` activation on non-unit temperature (`0.7/1.2`) and Stealth schedules.
- All 11 structured diagnostics published in full (`gate3_diagnostics.csv`), including non-unit temperature RGB counterfactual using `groupSamplesByCell(win, temp)`.

## 3. Strict Promotion Rule
Promote `DEFAULT_STANDARD_SCORE_POLICY` from `"standard60-v5"` to `"standard60-v16"` **ONLY IF** 100% of Gates 1A, 1B, 1C, 2, and `G3-H0..G3-H4` pass AND independent Codex post-evaluation audit approves with zero blockers.
