import type { Diagnostic } from "../round13/candidate.js";

// Evaluate the old visible score with the channel debit restored. Reapply
// that debit in full. Never let a small reference support a near-perfect score.
export function boundedSupport(before: number, channel: number, d: Diagnostic) {
  if (d.paired < 16) return Math.min(before, (d.paired < 12 ? 79 : 84) - channel);
  const target = Math.min(
    110 - 60 * (d.tail + 0.8 * d.fine + 0.2 * d.gap),
    100 - 200 * d.exact,
  );
  if (target >= 100) return before;
  const gap = before + channel - Math.max(80, target);
  return before - Math.min(4, Math.max(0, Math.round(0.8 * gap)));
}
