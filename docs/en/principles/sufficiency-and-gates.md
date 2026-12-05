# Sufficiency Gates & Two-Stage Confirmation

ModelPrism treats false-positive protection and thin-sample safety as first-class invariants inside `src/core/verdict.ts`.

## 1. Full 4-Count Sufficiency Gate (`insufficient_data`)

Failed HTTP/network requests count directly in the validity denominator. Thin or failing runs report complete 4-count accounting (`planned`, `responded`, `validColors`, `qualifiedCells`) and halt cleanly at **`insufficient_data`** (surfaced as neutral `inconclusive` in Easy Mode) rather than issuing misleading matches or mismatches.

## 2. Reference-Side Gating & Enrollment Minimums

- **`insufficientReference`**: Sparse custom baselines with insufficient overlapping qualified prompt groups block false `mismatch` verdicts.
- **Enrollment Minimums**: Saving a custom baseline requires `>= 4` valid prompt groups, `>= 3` groups with `>= 2` repeats, and `>= 8` valid colors.

## 3. Independent Stage-2 Confirmation (`stage2_confirm`)

When a 30-call Quick screen crosses threshold, ModelPrism defaults to an **independent 60-call Stage-2** schedule (`stage2_confirm`) that resamples the **same prompts** with fresh, non-overlapping repetition indices and scores only the new batch (`src/core/prompts.ts`), aligning statistical cutoffs (`B10_stage1`, `B10_stage2`, `B3v3`, `B6v6`) strictly to actual scored prompt depth.

For **unlisted / blind-test models**, Easy Mode defaults to **Standard (60 calls, 20 prompts × 3)**: across the S6a 71-model leave-one-out benchmark (142 unseen windows), Standard reduces false candidates passing the attribution gate from 12/142 (Quick) down to 2/142.

## 4. Decoupling Observations from Confirmed Causes

- **Split response IDs / multi-provider load balancing**, **elevated dispersion (`excessDispersion > +0.08`)**, and **input-token shifts** are surfaced as objective signals rather than over-claiming mixed underlying models.
- **`highDispersionUShrinkageRisk`**: Guards against false nearest-neighbor attribution when high query self-dispersion artificially shrinks unbiased U-distances.

::: warning Capability Boundaries
Black-box color geometry cannot reliably distinguish **reasoning-budget tuning (`reasoning_effort`)** or **mild quantization (`bf16` vs `fp8`/`int4`)** on the same underlying weights. Combine with **Anthropic 1-bit signature verification** when auditing Claude endpoints.
:::
