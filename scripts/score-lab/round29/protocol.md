# Round 29 — Pre-Registered Evaluation Protocol (`standard60-v13`)

> **Status**: Frozen prior to running Gate 2 or Local Blind Holdout. Verified by `scripts/score-lab/round29/frozen.sha256`.
> **Production default**: Remains `standard60-v5` until all pre-registered promotion criteria pass and are approved.

## 1. Candidate Specification (`standard60-v13` — `B1(3999) + C2`)

`standard60-v13` is an exact-null, 3-group hierarchical stratified permutation omnibus over the 9 pure-RGB equal-weight statistics (`Pure9`), designed to resolve all four Round 28 (`v12`) issues (fixed-seed IID counterexample, `B=399` boundary instability, `[0.1025, 0.12)` rounding dead zone, and cross-group correlated triple-counting across dispersion/reuse):

1. **Strict Standard60 Cell Preparation (`prepareStandardPairs`)**:
   - Filters strictly to the 20 canonical `STANDARD_KEYS` (`10 tasks × {en, zh}`), requiring finite RGB100 values and `>= 2` draws on both query and reference sides. Normalizes `-0` to `0`.
   - Coverage ceiling matches production semantics: `pairedCells < 12 => 79`, `12 <= pairedCells < 16 => 84`, `pairedCells >= 16 => 100`.
   - Canonicalizes `Q <-> R` by complete depth vector first (`sumQ > sumR`, then per-cell length), and only on equal per-cell depth vectors by lexicographic sorted RGB values for exact symmetry and draw-order invariance.
2. **Exact-Moment Normalized Pure9 Components Grouped into 3 Families**:
   - **G1 (Geometry)**: `Cross_all_ms` (+), `Pool_all_ms` (+), `Pool_hex_ex` (+).
   - **G2 (Structure)**: `Cross_lang_ms` (+), `|LangCons_ex|`, `|FmtCons_ex|`.
   - **G3 (Dispersion & Reuse)**: `|Disp_ms|`, `RandEnergy_pos = (R - r)_+` where `R = sum_{c in rand: v_c > 0} d_c^2 / v_c` (with exact conditional dispersion variance `v_c` via finite-population orthogonal decomposition and exact mean `r`), `|Pool_disp_ex|`.
   - Non-positive values of one-sided statistics (`Cross_all_ms`, `Pool_all_ms`, `Pool_hex_ex`, `Cross_lang_ms`, `R - r`) are clamped to `0` (`p = 1`) symmetrically across all permutations.
3. **Hierarchical 2-Stage 3-Group Rank-Truncated Fisher (`B1`)**:
   - Stage 1 (within-group): compute empirical upper-tail component p-values `p_{bj}` across all `M = B + 1` rows (or exact BigInt hypergeometric weights under exact enumeration), form within-group truncated Fisher `F_{bg} = sum_{j in g} phi_0.15(p_{bj})` where `phi_0.15(p) = max(0, log(0.15 / p))`, and re-rank `F_{bg}` to exact calibrated group p-values `r_{bg}` (`g in {1, 2, 3}`).
   - Stage 2 (between-group): combine calibrated group p-values as
     `T_b = phi_0.15(r_{b1}) + max(phi_0.15(r_{b2}), phi_0.15(r_{b3}))`,
     preventing G2/G3 co-firing (`LangCons_ex` + `Disp_ms` + `Pool_disp_ex`) from double-counting against G1 while preserving full power on pure structural or dispersion shifts.
   - Final omnibus p-value `p = P(T >= T_obs)` (exact BigInt rational `pNumerator / pDenominator`).
4. **Exactness & Calibration**:
   - **Small-space Exact Enumeration**: Whenever `prod_c |A_c| <= 3999` (after compressing monochromatic cells where `|A_c| = 1`), enumerates every distinct joint color-count histogram state weighted by exact `BigInt` multivariate hypergeometric multiplicity (`method = "exact-histogram"`, `seed = null`).
   - **Large-space Stratified Monte Carlo (`B = 3999`, `M = 4000`)**: Independent stratified uniform subset sampling per cell via unbiased rejection sampling (`xoshiro128**` + precomputed `k <= 3` combination tables). Live production uses an independent random 32-bit seed from `crypto.getRandomValues` persisted inside `StandardScoreEvidence` (never hashed from inputs); research/tests may supply an explicit `seed` for reproducibility. `applySignatureCheckToReport` reuses persisted `StandardScoreEvidence` with zero re-permutation.
5. **Dead-Zone-Free Discrete Step Curve `C2` & Production Score Contract**:
   - Exact rational step thresholds aligned on the `1/4000` grid (cap = 6, zero dead zone):
     `CUTS_4000 = [480, 240, 120, 60, 30, 10]` (`p <= [0.1200, 0.0600, 0.0300, 0.0150, 0.0075, 0.0025]`).
   - Evaluated via exact `BigInt` cross-multiplication: `ded_nom = sum_k 1{4000n * pNum <= BigInt(k) * pDen}`.
   - Ideal continuous null moments: `P(ded >= 1) = 12.0%`, `E[ded] = 0.2350`, `SD[ded] = 0.7712`.
   - Production score contract:
     - `capped = ceiling < 100 ? Math.min(before, ceiling - channel) : before`
     - `ded = pairedCells < 16 ? 0 : Math.min(ded_nom, Math.max(0, capped + channel - 80))`
     - `finalScore = capped - ded`

## 2. Pre-Registered Evaluation Suites & Pass Criteria

All checks use exact unrounded numeric or integer cross-multiplication comparisons.

### Gate 1A — Mathematical & Contract Invariants (100% hard pass)
1. Raw 9-stat vectorized vs naive parity `< 1e-11` across real samples.
2. Exact `p = 1/84` across **all 20 cell positions** of Codex's 19-black-1-cell (`3v6`, 3 red + 6 black) IID counterexample, and exact analytical `max(Pr_{H0}(p <= alpha) - alpha) <= 0`.
3. Non-standard key filtering (`15 standard + 1 unknown|en => pairedCells=15, ceiling=84, ded=0`).
4. Exact channel-penalty contract (`legacy=95,ch=8,c=100 => 95`; `ded=6 => 89`; `90,ch=8,c=84 => 76`; `72,ch=10,ded=6 => 70`).
5. `applySignatureCheckToReport` zero-repermutation replay idempotence across `verified_strict`, `forged_uuid_signature`, and `ignored_by_proxy`.
6. Production `standardScore.ts` bit-for-bit parity with frozen `round29/candidate.ts`.

### Gate 1B — Null Calibration (`gate1.ts` + Upgraded Checks)
- Official `runGate1(["standard60-v5", "standard60-v11", "standard60-v12", "standard60-v13"], { iidTrials: 600, e2eTrials: 200 })`:
  - `selfPenalized = 0`, `selfReordered = 0`, `unbalancedMaxDrop = 0`
  - `iidMaxMean92 <= 0.35`, `iidMaxPos92Pct <= 15.0%`, `iidMaxMean98 <= 0.35`
  - `iidDepthDrift92 <= 0.15`, `iidEntropyDrift92 <= 0.15`, `iidHoleDrift92 <= 0.10`
  - `e2eNarrow3v3 >= 90%`, `e2eNarrow3v12 >= 90%`
- Upgraded Gate 1B checks: all-depth max entropy drift `<= 0.15`, rare-color (`99/1`, `95/5`) 2,000-trial null calibration (`Pr(p <= alpha)` one-sided Holm-corrected check).

### Gate 1C — MC Stability & Performance
- Stability vs `B=9999` reference (300 panels): `MAE <= 0.08`, `P(|d - dRef| >= 2) <= 0.5%`, `Bnd1Disagree <= 1.0%`.
- Median runtime: `d3 (U=120) <= 30 ms`, `d20 (U=460) <= 35 ms`, `d50 (U=1060) <= 50 ms`.

### Gate 2 — Historical Regression & Multi-Mechanism Suite
- Primary blocks (`s6a_r21` [670–869], `rebuilt_r21` [330–429], `s6a_r22_new` [870–969], `rebuilt_r22_new` [430–479]) + 6 seed intervals + live E2E parity + 5-master-seed robustness check on `S1` & `R22`:
  - True per-window intersection retention `R90 >= 98.0%` (`100 * kept >= 98 * v5_same90`)
  - `wiped = 0`, `wiped10 = 0`, `lostHalf <= 1`, `low <= legacy.low`
  - `open90 < v5`, `open88 < v5`, `open85 < v5`, `fullAbove90 < v5`, `I90 <= v5`, `covOpen < v5`, `both90Margin > v5`
  - Plus identity-clustered bootstrap 95% CI on `I90`, `both90Margin`, and `R90`.
- Controls (`S1`, `S2`, `S1_d6`, `S2_d6`, `partial`, `builtin`, `subset39`, `subset123`): `low <= legacy`, `same90 >= 95% * legacy` (and `open85 <= v5` on `builtin`, `subset39`, `subset123`).
- Cross-date `October -> November` (`CF/OR × d3/d6`), multi-depth `2/3/6/9/12`, `fixed92` acid test, and Round 26B/27 silent mixtures (`far_third`, `near_third`, `far_language`, `near_language`, `far_third_telemetry`).

### Local Blind Holdout (Zero Overlap with R1–R28; Offline Non-Telemetry)
> Explicitly distinguished from future live-API telemetry Gate 3: evaluates genuine unseen Dec-2026 captures never touched in R1–R28.
1. **77 Untouched Dec-2026 `cotCells` Models (`min >= 6` across all 20 canonical `en`/`zh` cells)**: 10 seeds = 20 bidirectional 3v3 folds (1,540 blind windows) via live `verifyEndpoint` (CoT-vs-CoT reference library):
   - `R90 >= 98.0%`, `wiped = 0`, `low <= legacy`, `open90 <= v5`, `open85 <= v5`, `fullAbove90 <= v5`, `I90 <= v5`, `covOpen <= v5`, `both90Margin >= v5`.
2. **22 Pure-New `min >= 3, < 6` Open-Set Negative Models** scored against `rebuilt` (123): `open90 <= v5`, `open85 <= v5`.
3. **6 Untouched `m.cells[6:9]` Tail Models** scored against `m.cells[0:6]`: `same90 >= v5` (no false drop on untouched extra draws).

## 3. Strict Default-Promotion Rule
Promote `DEFAULT_STANDARD_SCORE_POLICY` from `"standard60-v5"` to `"standard60-v13"` **ONLY IF 100% of pre-registered Gate 1A, Gate 1B, Gate 1C, Gate 2, and Local Blind Holdout checks pass** (and after independent review). Otherwise keep `"standard60-v5"` as default and ship `"standard60-v13"` opt-in.
