// Verdict thresholds (SPEC section 6), chosen on the Rules page by one Strictness switch.
import type { Strictness } from './schema';

export const STRICTNESS: Record<Strictness, { apply: number; maybe: number }> = {
  relaxed: { apply: 55, maybe: 30 },
  /** score >= 65 -> apply; 40..64 -> maybe; below -> skip. A check caps apply at maybe. */
  normal: { apply: 65, maybe: 40 },
  strict: { apply: 75, maybe: 50 },
};
