// Where Strong and Possible start on the score (SPEC section 6), chosen by one switch in the
// advanced rules. The label is always the band the score falls in.
import type { Strictness } from './schema';

export const STRICTNESS: Record<Strictness, { apply: number; maybe: number }> = {
  relaxed: { apply: 60, maybe: 35 },
  normal: { apply: 70, maybe: 45 },
  strict: { apply: 80, maybe: 55 },
};
