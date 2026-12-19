# Round 33 — Pre-Registered Evaluation Protocol (`standard60-v16`, Zero Code Changes)

> **Status**: Frozen prior to running Gates 1, 2, or unboxing Gate 3. Verified by `scripts/score-lab/round33/frozen.sha256` (68 files including all 43 historical R21/R22 cache JSON digests).
> **Algorithm identity**: Exact, unmodified `standard60-v16` from Round 32 (`src/core/standardScore.ts`, `src/core/types.ts`, `src/core/verdict.ts`, and `skills/modelprism/src/core/*` are byte-identical to Round 32; `round33/candidate.ts` is byte-identical to `round32/candidate.ts`).
> **Precommitted independent seed**: `MASTER_SEED = 20261233` (`ROBUST_SEEDS = [20261233, 20261239, 20261243, 20261245, 20261249]`, chosen deterministically by round index prior to any Round 33 execution).
> **Explicit user-authorized protocol amendment (sole change from Round 32)**: On the 49-pair `historical_cot78` subset (`both90N = 49`, where 40/49 pairs come from two model pairs), align `cot78_both90Margin` with the existing small-sample tolerances (`cot78_I90 <= v5 + 0.10%`, `cot78_open90 <= v5 + 0.25%`, and Gate-3 `G3-H2` `>= v5 - 0.02`) by pre-registering `cot78_both90Margin >= v5 - 0.05`. All other 85 Gate 1+2 checks and EVERY Gate 3 (`G3-H0..G3-H4`) criterion remain 100% unchanged.
> **Two-stage execution discipline**: `--phase=gates12` executes Gates 1A, 1B, 1C, and 2 WITHOUT touching `outputs/gate3-20261219/clean/gate3-locked.jsonl`. Only if `gates12` passes 100% (`86/86`) is `--phase=gate3` authorized via strict ordering: (1) verify `frozen.sha256` & `gates12_verdict.json` bound to `frozenManifestSha256`, (2) atomically acquire persistent `gate3_unboxed.lock` with unique `runToken`, (3) verify `sealed-corpus.sha256`, (4) authorize Gate-3 workers against that exact `runToken`.

## 1. Candidate Specification (`standard60-v16`, Unchanged From Round 32)

- **Statistic (`CandB_hi24`)**:
  $$T(\pi) = \sqrt{(Z_W^+)^2 + (Z_X^+)^2 + \big(2.50\,(|Z_D| - 2.40)^+\big)^2 + \big(1.35\,(|Z_{DR}| - 2.55)^+\big)^2 + \big(1.80\,(P - 3.00)^+\big)^2}$$
- **Exact Weighted Histogram & Exact Besag–Clifford (1991) Sequential Stratified MC**:
  - `exact-histogram` (`seed = null`, BigInt GCD reduced rational, exact IEEE-754 binary64 round-to-nearest-even `exactBigRatioToDouble`) when $\prod_c |\mathcal A_c| \le 3999$.
  - Flat typed-array zero-allocation stratified MC with exact Besag–Clifford stopping at $h = \lfloor B_{\max}/8 \rfloor + 1 = 2500$ exceedances and $B_{\max} = 19,999$ ($M = 20,000$) otherwise.
- **Step Curve (`C500_std`)**: `V16_CUTS_4000 = [500, 300, 200, 120, 60, 28]` (`p <= [0.125, 0.075, 0.050, 0.030, 0.015, 0.007]`, `cap = 6`, 80-pt floor).

## 2. Pre-Registered Hard Gates (86 Stage-1 Checks + Sealed Gate 3 `G3-H0..G3-H4`, Exact Unrounded Comparisons)

- **Gate 1A (11 aggregate checks covering all 16 mathematical & contract invariants)**: Unchanged from Round 32.
- **Gate 1B (12 checks: 3,600-trial primary + 600-trial E2E + rare-color 99/1 & 95/5 sequential Holm)**: Unchanged from Round 32.
- **Gate 1C (8 checks: 2,400-panel `20k vs 40k` MC stability + solo contention-free timing)**: Unchanged from Round 32.
- **Gate 2 (55 checks: historical regression, 5,000-draw identity-clustered bootstrap CIs, 8 controls, 4 cross-date, silent mixtures + full-evidence telemetry invariance, full 4,503-window R22 + S1 5-seed robustness)**:
  - All 54 checks unchanged from Round 32.
  - `cot78_both90Margin_ge_v5_minus_005`: `v16._raw.both90Margin >= v5._raw.both90Margin - 0.05` (exact unrounded comparison on `n = 49` pairs).
- **Gate 3 (Sealed 23-Model Blind Holdout `outputs/gate3-20261219/clean/gate3-locked.jsonl`, ONE-SHOT)**:
  - **`G3-H0`**: `frozen.sha256`, `gates12_verdict.json` (bound to `frozenManifestSha256`), `gate3_unboxed.lock` (`runToken`), and `sealed-corpus.sha256` pass; 0 `new_dev` overlap; 0 `B5` backfill contamination; `>= 21/23` complete 20-cell `G3-S` (`460w`) & `>= 12/14` complete 20-cell `G3-C` (`280w`); active impostor population (`legacy >= 82`) spans `>= 10` source identities; `missingDonorSlots` explicitly tracked and verified `=== 0` across `G3-M` complete mixtures.
  - **`G3-H1`**: `G3-S` (`R90 >= 98%`, `0` extra wipe/`lostHalf`/low, mean ded inc `<= +0.10`) & `G3-C` (`R90 >= 97%`, `0` extra wipe/`lostHalf`/low, mean ded inc `<= +0.15`).
  - **`G3-H2`**: Separate `G3-S` & `G3-C` query-level `open90 <= v5`, `open85 <= v5`, `I90 <= v5`; pooled equal-identity active wrong ded `>= v5 - 0.02`, active margin `>= v5 - 0.02`; conditional `both90Margin >= v5` if `>= 20` pairs across `>= 5` query ids.
  - **`G3-H3` (`G3-M`, `23 × 22 × 20 = 10,120` all-donor 1/3 silent mixtures)**: all-donor `D_16 >= 1.30 * D_5` & `D_16 - D_5 >= +0.30`; all-donor `<90` crossing `>= 1.25 * v5`; far-donor top-50% `D_16 >= 1.50 * D_5`; actual `>=90` survival `<= v5`; clean-adjusted gain $\bar\Delta \ge +0.25$, `>= 65%` positive recipients, two-way identity bootstrap 95% lower bound `> 0`, every leave-one-recipient-out mean `> 0`.
  - **`G3-H4`**: Full `StandardScoreEvidence` JSON deep-equality telemetry check verified explicitly across all 23 recipients (`telTested >= 23 && telMismatch === 0`); bit-for-bit prod vs candidate parity (`>= 200`); live Gate-3 non-monochromatic MC signature replay idempotence; zero `standard60` activation on non-unit temperature (`0.7/1.2`) and Stealth schedules.
  - All 11 structured diagnostics published in full (`gate3_diagnostics.csv`), including non-unit temperature RGB counterfactual using `groupSamplesByCell(win, temp)`.

## 3. Strict Promotion Rule
Promote `DEFAULT_STANDARD_SCORE_POLICY` from `"standard60-v5"` to `"standard60-v16"` **ONLY IF** 100% of Gates 1A, 1B, 1C, 2 (`86/86`), and `G3-H0..G3-H4` pass AND independent Codex (`gpt-6.3-astra xhigh`) post-evaluation audit approves with zero blockers.
