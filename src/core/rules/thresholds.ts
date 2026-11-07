// Fit cut-offs (SPEC section 6), chosen on the Rules page by one Strictness switch. A posting
// that passed every gate is Apply from `apply`, Maybe from `maybe`, else Skip.
import type { Strictness } from './schema';

export const STRICTNESS: Record<Strictness, { apply: number; maybe: number }> = {
  relaxed: { apply: 50, maybe: 30 },
  normal: { apply: 60, maybe: 35 },
  strict: { apply: 70, maybe: 45 },
};
