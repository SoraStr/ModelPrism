import { describe, expect, it, vi } from "vitest";
import { finishAudit } from "../src/web/auditFlow.js";
import type { AuditResultPayload } from "../src/web/types.js";

function batch(verdict: AuditResultPayload["report"]["verdict"], second = false) {
  return {
    report: {
      stageUsed: second ? "stage2" : "stage1",
      verdict,
      claimedModelResolved: { modelId: "example" },
      recommendStage2: !second && verdict !== "match",
    },
    samples: [{ trial_key: second ? "fresh" : "initial" }],
  } as AuditResultPayload;
}

function scenario() {
  const final = batch("match", true);
  return {
    initial: batch("suspicious"),
    autoStage2: true,
    autoBlind: true,
    relay: true,
    isCurrent: () => true,
    runStage2: vi.fn(async (): Promise<AuditResultPayload | null> => final),
    confirm: vi.fn(async (_result: AuditResultPayload) => {}),
  };
}

describe("automatic follow-up", () => {
  it.each(["suspicious", "mismatch"] as const)("uses the final batch after %s", async (verdict) => {
    const flow = scenario();
    flow.initial = batch(verdict);
    await finishAudit(flow);
    expect(flow.confirm).toHaveBeenCalledOnce();
    expect(flow.confirm.mock.calls[0][0]).toBe(await flow.runStage2.mock.results[0].value);
  });

  it("does not confirm an old result after failure, cancellation or a final mismatch", async () => {
    for (const final of [null, batch("mismatch", true), batch("match", true)]) {
      const flow = scenario();
      flow.runStage2.mockImplementation(async () => {
        if (final?.report.verdict === "match") flow.isCurrent = () => false;
        return final;
      });
      await finishAudit(flow);
      expect(flow.confirm).not.toHaveBeenCalled();
    }
  });

  it("respects both switches and transport, including a first-round match", async () => {
    for (const flags of [{ autoStage2: false }, { autoBlind: false }, { relay: false }]) {
      const flow = scenario();
      await finishAudit({ ...flow, ...flags, initial: batch("match") });
      expect(flow.confirm).not.toHaveBeenCalled();
      expect(flow.runStage2).not.toHaveBeenCalled();
    }
    const flow = scenario();
    await finishAudit({ ...flow, autoStage2: false });
    expect(flow.runStage2).not.toHaveBeenCalled();
    expect(flow.confirm).not.toHaveBeenCalled();
    await finishAudit({ ...flow, autoBlind: false });
    expect(flow.runStage2).toHaveBeenCalledOnce();
    expect(flow.confirm).not.toHaveBeenCalled();
  });
});
