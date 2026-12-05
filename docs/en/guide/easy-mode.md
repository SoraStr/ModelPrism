# Easy Mode Wizard

**Easy Mode** is the default landing workflow of ModelPrism WebUI, structured as a 4-step guided checklist for users auditing third-party relays, official APIs, or A/B endpoints.

## Four-Step Workflow

1. **Choose Scenario**: Third-party relay/aggregator API, official/cloud API, or A/B endpoint comparison.
2. **Select Concerns**: Mark suspected behaviors (model swap, same-family substitution, mixed routing, or prompt injection) to tailor sampling depth and checklist items.
3. **Configure Endpoint & Discover Models**: Enter Base URL, API Key, and optional custom headers (supports pasting multi-line `Key: Value` or JSON). Use one-click `/models` discovery and sweep up to **6 models** at once.
4. **Run & Inspect Report**: Progress tracks live probes and separates **connection/API failures** from **model anomalies**.

::: warning Capability Boundary
Easy Mode explicitly clarifies that **color fingerprinting detects underlying model weight substitution, not reduced reasoning effort (`reasoning_effort`) within the same model**.
:::

## Zero-Key Offline Demos

Expand the offline demo tray on Step 1 to replay **4 held-out scenarios** without entering any API key:

- **Match**: Measured coordinates stay well inside calibrated authentic thresholds.
- **Swap**: Claimed model diverges cleanly and matches a candidate from another family.
- **Same-Family Substitution**: Signals substitution between variants or generations within the same model family.
- **Drift**: Elevated dispersion or cross-channel shift indicators.

## Promote to Expert & Export

- Any model card in the Easy Report can be promoted with one click into **Expert Mode**, carrying all collected samples directly into the 3D cube and Color DNA strip.
- Export full site audits as `hueprint-site-audit-*.json` (keys stripped) for archival or offline `ModelPrism Skill` forensics.
