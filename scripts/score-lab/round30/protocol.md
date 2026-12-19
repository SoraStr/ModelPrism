# Round 30 — Pre-Registered Evaluation Protocol (`standard60-v14`)

> **Status**: Frozen prior to running Gates 1, 2, or unboxing Gate 3. Verified by `scripts/score-lab/round30/frozen.sha256`.
> **Production default**: Remains `standard60-v5` until **100%** of pre-registered Gate 1A, Gate 1B, Gate 1C, Gate 2, and Gate 3 hard criteria pass and independent post-evaluation audit completes.
> **Two-stage execution discipline**: `scripts/score-lab/round30/run.ts --phase=gates12` executes Gates 1A, 1B, 1C, and 2 WITHOUT opening `outputs/gate3-20261219/clean/gate3-locked.jsonl`. Only if `gates12` passes 100% is `--phase=gate3` authorized to unbox `gate3-locked.jsonl` ONCE.

## 1. Candidate Specification (`standard60-v14` — `CandB_hi24 + C4b`)

`standard60-v14` is a single-stage exact-moment sparse-hinge stratified permutation test combining the 2-DOF `v5` backbone (`Within_fine`, `Cross_all_ms`) with high-threshold steep-slope multi-mechanism auxiliary hinges (`Disp_ms`, `Disp_rand_ms`, and paired `LangDot/LangCons/FmtCons`):

1. **Strict Standard60 Canonical Preparation**:
   - Filters strictly to the 20 canonical `STANDARD_KEYS` (`10 tasks × {en, zh}`), drops non-finite RGB values before counting coverage, normalizes `-0 -> 0`, and requires `>= 2` valid draws per side.
   - Coverage ceiling: `pairedCells < 12 => 79`, `12 <= pairedCells < 16 => 84`, `pairedCells >= 16 => 100`.
   - Global `Q <-> R` canonicalization: orders by total depth `sumQ > sumR`, then per-cell depth vector, then lexicographically sorted RGB multisets per cell; sorts global/local unique colors lexicographically; evaluates observed, exact-histogram, and Monte Carlo draws through identical canonical sorted local-color tuples (exact `Q <-> R` swap & draw-order reversal invariance).
   - Dynamic scratch storage sized to prepared dimensions (no hard-coded 128-element limit).
2. **Zero-Cancellation Exact-Moment Statistics (7 Components)**:
   - **Within-cell orthogonal residual decomposition (`W`, `D`, `DR`)**: shifts `K -> K - 1` using `Math.expm1`, decomposes into orthogonal linear `r_u` and doubly-centered off-diagonal residual `E_{uv}`, computes variances via pure non-negative sums of squares (`V_L`, `V_F`; exact for all `n, m >= 2`, including `N = 4`).
   - **Anchored doubly-centered cross-cell kernels (`X`, `LD`)**: chooses deterministic modal color anchor `0` per cell (lexicographic tie-break), anchors `K'_{uv} = (K_{uv} - K_{u0}) - (K_{0v} - K_{00})`, doubly centers to `C_{ab}`, and sums exact squared Frobenius norms (eliminating catastrophic cancellation).
   - **Centered exact-consistency residuals (`LC`, `FC`)**: evaluates exact-match consistency differences via centered linear `alpha, beta` and quadratic residual `C_ex`, retaining all informative pairs with a monochromatic endpoint.
3. **Single-Stage Sparse-Hinge Scalar Statistic (`CandB_hi24`)**:
   $$T(\pi) = \sqrt{(Z_W^+)^2 + (Z_X^+)^2 + \big(2.50\,(|Z_D| - 2.40)^+\big)^2 + \big(1.35\,(|Z_{DR}| - 2.55)^+\big)^2 + \big(1.80\,(P - 3.00)^+\big)^2}$$
   where $P = \sqrt{(Z_{LD}^+)^2 + Z_{FC}^2 + Z_{LC}^2}$.
4. **Exact Weighted Enumeration & Stratified MC Calibration**:
   - **Exact-Histogram Branch (`prod_c |A_c| <= 3999`)**: enumerates all distinct compressed color histograms weighted by exact `BigInt` multivariate hypergeometric multiplicity (`method = "exact-histogram"`, `seed = null`), asserting `totalWeight === expectedWeight`, `observedFound`, `geWeight >= observedWeight`, `geWeight <= totalWeight`, and reducing `pNumerator / pDenominator` by `BigInt` GCD.
   - **Stratified MC Branch (`B = 3999`, `M = 4000`)**: unbiased rejection sampling (`xoshiro128**` + precomputed `k <= 3` combination tables on canonically sorted pooled arrays; `method = "mc-stratified"`). Live production persists an independent `crypto.getRandomValues` seed in `StandardScoreEvidence` for zero-repermutation replay; research/tests supply observation-independent structural seeds.
5. **Discrete Step Curve `C4b` & Production Contract**:
   - `CUTS_4000 = [480, 300, 180, 108, 60, 28]` (`p <= [0.120, 0.075, 0.045, 0.027, 0.015, 0.007]`, `cap = 6`), evaluated strictly via exact `BigInt` cross-multiplication `4000n * pNum <= BigInt(cut) * pDen`.
   - Ideal continuous null moments: `P(ded >= 1) = 12.0%`, `E[ded] = 0.2890`, `SD[ded] = 0.9421` (25-cell Gate 1B union bound at `3,600` trials = `0.217%`).
   - Production score contract:
     - `capped = ceiling < 100 ? Math.min(before, ceiling - channel) : before`
     - `ded = pairedCells < 16 ? 0 : Math.min(6, ded_nom, Math.max(0, capped + channel - 80))`
     - `finalScore = capped - ded`

---

## 2. Pre-Registered Hard Gates (100% Required for Default Promotion)

All seeds are derived deterministically from pre-registered structural keys (`sha256(MASTER_SEED | suite | structural_id)`), strictly independent of response texts, parsed colors, scores, eligibility filters, or telemetry flags.

### Gate 1A — Mathematical & Contract Invariants (16 Hard Checks)
1. Raw 7-statistic fast vs independent naive parity `< 1e-12` across `2v2 (N=4)`, `3v3`, `3v12`, `5v2`, and monochromatic-endpoint panels.
2. Analytical moment SDs vs exhaustive direct enumeration `< 1e-12` across `Four 2v2`, `Mixed 2v3/3v2`, and `3v4 + three 2v2` designs (14,856 allocations, including monochromatic-endpoint consistency).
3. Complete canonicalization: bit-for-bit identical `pNumerator/pDenominator`, `method`, `deduction`, and `meanExcess` under global `Q <-> R` swap and within-cell draw-order reversal (both MC and exact branches).
4. Coverage boundaries at `11 -> 79`, `12 -> 84`, `15 -> 84 (ded=0)`, `16 -> 100`, `20 -> 100`.
5. Unknown keys excluded and non-finite RGB values filtered prior to coverage counting (`15 standard + 1 unknown|en => pairedCells=15, ceiling=84, ded=0`).
6. Monochromatic panel returns `p = 1/1`, `ded = 0`.
7. Informative monochromatic-endpoint language/format consistency pair produces non-zero `sdLC/sdFC` and exact analytical variance.
8. Oversized input (`20 cells × n = 7`, `140 > 128`) produces finite stats with zero `NaN`.
9. Codex 19-black + 1-cell `3v6` adversarial fixture returns exact `1/84` (`exact-histogram`) across all 20 cell positions, with exact `BigInt` superuniformity `Pr(p <= a) <= a` (zero tolerance).
10. Codex cancellation counterexample returns exact `1/8` in both `Q -> R` and `R -> Q` orientations, AND across all `6^4 = 1,296` placements (offset `111 * 100/255`) yields exact `162` at `1/8`, `1,134` at `1`, `0` other, with exact `BigInt` superuniformity.
11. Exact/MC boundary: `K = 3888` uses `exact-histogram` (`totalWeight === expectedWeight`); `K = 4000` uses `mc-stratified`.
12. Exact `BigInt` rational threshold boundaries for every cut in `C4b` (`cut/4000` vs `(cut+1)/4000`).
13. Exact channel-penalty contract (`95,ch=8,c=100 => 95`; `ded=6 => 89`; `90,ch=8,c=84 => 76`; `72,ch=10,ded=6 => 70`).
14. `applySignatureCheckToReport` zero-repermutation replay idempotence across `verified_strict`, `forged_uuid_signature`, and `ignored_by_proxy` (preserving `95` on identical black fixture).
15. Telemetry invariance: identical RGB panels with paired structural seed produce identical color evidence and deduction.
16. Production `src/core/standardScore.ts` bit-for-bit parity with frozen `scripts/score-lab/round30/candidate.ts`.

### Gate 1B — Null Calibration (Primary 3,600-Trial Bank + 600-Trial E2E, Deterministic Seeds)
Using the 5 existing archetypes × depths `{2, 3, 6, 12, 20}` + missing-cell holes `{2, 4}` (paired query & reference prefixes, exact Round 29 numerical ceilings):
- `selfPenalized = 0/194`, `selfReordered = 0/194`, `unbalancedMaxDrop = 0`
- `iidMaxMean92 <= 0.35`, `iidMaxMean98 <= 0.35`, `iidMaxPos92Pct <= 15.0%`
- `iidDepthDrift92 <= 0.15`, `allDepthEntDrift92 <= 0.15` (checked across all 5 depths), `iidHoleDrift92 <= 0.10`
- `e2eNarrow3v3Same95Ratio >= 90%`, `e2eNarrow3v12Same95Ratio >= 90%` (`600` E2E trials/depth)
- Rare-color `99/1` and `95/5` (`2,000` trials each, tested at all 6 `C4b` cut probabilities, exact one-sided binomial Holm-corrected at FWER `0.05`).
- The original 600-trial/200-E2E `runGate1` bank is also reported as a historical-comparability diagnostic.

### Gate 1C — MC Stability (2,400 Panels) & Contention-Free Solo Timing
- **2,400-panel MC stability** (`1,200` RGB100 + `1,200` legacy-scale panels, `B = 3999` vs independent `B = 9999` reference):
  - `MAE <= 0.08`, `|d - dRef| >= 2 <= 12/2400 (0.50%)`, `Bnd1 <= 24/2400 (1.00%)`, `Flip90@92 <= 24/2400 (1.00%)`, `exactDisagree = 0`.
  - Original 300-panel subset reported separately as diagnostic.
- **Solo contention-free timing** (executed in main process BEFORE spawning any workers; 5 warm-up + 31 measured panels per depth):
  - On-lattice median: `d3 <= 30 ms`, `d20 <= 35 ms`, `d50 <= 50 ms`.
  - Off-lattice (`d3/d20/d50`) and `K = 3888` exact-histogram timing reported as mandatory diagnostics.

### Gate 2 — Historical Regression & Multi-Mechanism Suite
- **Primary blocks**: `s6a_r21` `[670–869]`, `s6a_r22_new` `[870–969]`, `rebuilt_r21` `[330–429]`, `rebuilt_r22_new` `[430–479]`, and full `historical_cot78` (`10 seeds × 2 orientations × 78 identities = 1,560 windows`).
- **Per-block hard safety**: `R90 >= 98.0%`, `wiped = 0`, `wiped10 = 0`, `lostHalf <= 1`, `low <= legacy.low`, `I90_rate - v5_I90_rate <= +0.05%` on S6a/Rebuilt (`<= +0.10%` on 1,560w CoT).
- **Pooled S6a (`r21 + r22_new`) & Pooled Rebuilt (`r21 + r22_new`) hard superiority (independently)**:
  - `open90 <= v5`, `open88 <= v5`, `open85 < v5`, `fullAbove90 <= v5`, `I90 <= v5`, `covOpen < v5`, `both90Margin >= v5`.
- **Full `historical_cot78` (`1,560w`) hard recovery**:
  - `R90 >= 98.0%`, `wiped = 0`, `low <= legacy.low`, `open85 <= v5`, `both90Margin >= v5`, `I90_rate <= v5_I90_rate + 0.10%`, `open90_rate <= v5_open90_rate + 0.25%`.
- **Controls (`S1`, `S2`, `S1_d6`, `S2_d6`, `partial`, `builtin`, `subset39`, `subset123`) & Cross-Date**:
  - `same90 >= 95% * legacy.same90`, `low <= legacy.low`, `subset39/123 open85 <= v5`, `builtin open90 <= v5`, `builtin open85 <= v5 + 1` (exact-null calibration parity with `S0_v5only`), zero additional cross-date wipeouts.
- **Silent mixtures (`far_third` on S6a `870–872` & Rebuilt `430–432`)**:
  - `fixed92 meanDrop >= 1.70 * v5` on BOTH S6a and Rebuilt; actual-score `>= 90` survival `<= v5`; exact per-window bit-for-bit telemetry invariance (`far_third === far_third_telemetry` under shared structural seed).
- **5-seed robustness**: 5 independent structural master seeds; pooled passes and `>= 4/5` individual seeds satisfy `R90 >= 98.0%` and primary safety on `S1` & `rebuilt_r22_new`. Identity-clustered bootstrap 95% CIs (`5,000` draws) reported.

### Gate 3 — Sealed 23-Model Blind Holdout (`outputs/gate3-20261219/clean/gate3-locked.jsonl`)
> **Authorization rule**: Opened ONCE ONLY AFTER Gates 1A, 1B, 1C, and 2 pass 100%.

Fixed populations defined from pre-collection `split-lock.json` & `manifest.json`:
- **`G3-S` (Fresh Standard, Same Channel)**: first 6 planned standard reps of all 23 locked identities across all $\binom{6}{3} = 20$ oriented 3-of-6 query/complement partitions (`460` windows, equal identity weighting, disjoint query/ref libraries).
- **`G3-C` (Fresh CoT, Same Channel)**: `B3a/B3b` 6 reps of all 14 locked CoT identities across all 20 oriented partitions (`280` windows, fresh CoT-only library, equal identity weighting).
- **`G3-M` (Fresh All-Donor 1/3 Silent Mixtures)**: all `23 × 22 × 20 = 10,120` ordered recipient/donor pairs from `G3-S` partitions, replacing 1 balanced draw per cell with donor query draw (preserving canonical `trial_key` & `rep`, zero overlap, silent vs telemetry copies sharing exact RGB and paired structural seed).

#### Hard Gate-3 Promotion Criteria
- **`G3-H0` (Integrity & Evaluability)**: `frozen.sha256` and `sealed-corpus.sha256` verify; zero identity overlap with `new_dev`; zero `B5` backfill contamination; zero query/ref trial-key overlap; `>= 21/23` `G3-S` identities and `>= 12/14` `G3-C` identities valid; active wrong-identity population (`legacy >= 82`) spans `>= 10` distinct source identities (else inconclusive, no promotion).
- **`G3-H1` (Clean Same-Label Protection)**:
  - `G3-S`: `R90 >= 98.0%`, `0` extra wiped identities, `0` extra `lostHalf`, equal-identity mean deduction increase `<= +0.10`, `0` extra low-score cases.
  - `G3-C`: `R90 >= 97.0%`, `0` extra wiped identities, `0` extra `lostHalf`, equal-identity mean deduction increase `<= +0.15`, `0` extra low-score cases.
- **`G3-H2` (Fresh Real Wrong-Identity Non-Inferiority)**:
  - On `G3-S` and `G3-C` separately: query-level `open90 <= v5`, `open85 <= v5`, `I90 <= v5` (strictly `S_ij >= 90 && S_ij > S_ii`; ties reported separately).
  - On pooled equal-identity legacy-active (`legacy >= 82`) wrong claims: mean wrong-identity deduction `>= v5 - 0.02` and mean genuine-vs-impostor margin `>= v5 - 0.02`.
  - Conditional `both90Margin >= v5` hard check applies if `>= 20` legacy-`both90` pairs spanning `>= 5` distinct query identities exist (otherwise descriptive).
- **`G3-H3` (Fresh Silent-Mixture Positive Efficacy — Primary Superiority Gate on `G3-M`)**:
  - All-donor `fixed92` mean deduction: `D_14 >= 1.30 * D_5` AND `D_14 - D_5 >= +0.30` pts.
  - All-donor `fixed92 < 90` crossing rate: `Pr(S_14 < 90) >= 1.25 * Pr(S_5 < 90)`.
  - Far-donor stratum (top-50% farthest donors per recipient by frozen candidate-independent legacy distance): `D_14 >= 1.50 * D_5`.
  - Actual-score survival: `Pr(S_act_14 >= 90) <= Pr(S_act_5 >= 90)`.
  - Clean-adjusted incremental gain $\Delta_i = E_j[(D^{\text{mix}}_{14,ij} - D^{\text{clean}}_{14,i}) - (D^{\text{mix}}_{5,ij} - D^{\text{clean}}_{5,i})]$:
    - $\bar\Delta \ge +0.25$ pts;
    - `>= 65%` (`>= 15/23`) recipient identities have $\Delta_i > 0$;
    - Two-way identity bootstrap (`2,000` draws resampling recipients & donors jointly with shared roles) one-sided 95% lower bound `> 0`;
    - Every leave-one-recipient-out mean $\bar\Delta_{-i} > 0$.
- **`G3-H4` (Telemetry, Schedule & Production Parity)**:
  - Exact bit-for-bit color-evidence equality between silent and telemetry mixture copies;
  - Bit-for-bit `standardScore.ts` vs `candidate.ts` parity and replay idempotence;
  - Zero `standard60` activation on excluded schedules (non-unit temperature `0.7 / 1.2` perturbations, Implicit CSS/Stealth).

#### Mandatory Structured Gate-3 Diagnostics (Published in Full, Non-Veto)
1. Anthropic Official Direct (`A1`) vs frozen official library;
2. Anthropic Direct (`A1`) vs fresh OpenRouter (`B1`) on the 3 shared locked identities;
3. Fresh OpenRouter Standard (`B1/B2`) vs frozen official library (including resolved depth & provider drift);
4. Fresh CoT (`B3/A2`) vs frozen official library (recording selected `standard`/`cot_low` profile & actual effort);
5. `A2` Direct CoT (2 identities);
6. Named locked twin families (`GPT-6.2/6.3 Astra`, `Claude Fable 5.1/5.2`, `Sonar/Sonar Pro`, `GLM 5.3/5.4`, `Qwen 3.8-2.4T/4-Max/3.7-Max`) stratified by legacy score (`<=80, 81, 82-84, 85-89, 90-95, >=96`);
7. `B4a` cross-provider quantization (`deepseek-v3.2`, `qwen3.8-27b`, `glm-5.3` across bf16/fp8/fp4/int4);
8. `B4b` real-world perturbations (preserving actual temperature/schedule metadata + separate RGB-only counterfactual);
9. Perplexity (`sonar / sonar-pro`, `reasoningBody: null`) + reps `7–9` vs `1–6`;
10. `B2` extra reps `7–12` replication block (10 identities);
11. Implicit CSS / Stealth schedule exclusion verification.

## 3. Strict Promotion Rule
Promote `DEFAULT_STANDARD_SCORE_POLICY` from `"standard60-v5"` to `"standard60-v14"` **ONLY IF** `Gate 1A && Gate 1B && Gate 1C && Gate 2 && G3-H0 && G3-H1 && G3-H2 && G3-H3 && G3-H4` ALL pass AND post-evaluation audit finds zero blockers. Otherwise keep `"standard60-v5"` default and ship `"standard60-v14"` opt-in.
