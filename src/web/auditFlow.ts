import { shouldAutoTriggerConfirmation } from "../core/confirmation.js";
import type { AuditResultPayload } from "./types.js";

/** Never fall back to a superseded batch when a requested follow-up fails or is cancelled. */
export async function finishAudit(options: {
  initial: AuditResultPayload;
  isCurrent: () => boolean;
  autoStage2: boolean;
  autoBlind: boolean;
  relay: boolean;
  runStage2: () => Promise<AuditResultPayload | null>;
  confirm: (payload: AuditResultPayload) => Promise<void>;
}): Promise<void> {
  if (!options.autoStage2 || !options.isCurrent()) return;
  const { report } = options.initial;
  const final = report.stageUsed === "stage1" && !report.insufficientData && report.recommendStage2
    ? await options.runStage2()
    : options.initial;
  if (final && options.isCurrent() && options.relay && options.autoBlind &&
      shouldAutoTriggerConfirmation(final.report)) {
    await options.confirm(final);
  }
}
