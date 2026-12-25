/** Space kept free between a popover and the edge it opens towards (its 4 px gap included). */
const EDGE = 12;

/**
 * Which way a popover opens and how tall it may be: below its anchor when it fits there, or when
 * there is no more room above; otherwise above. `bounds` is the visible area it scrolls in.
 */
export function popoverSide(
  height: number,
  anchor: { top: number; bottom: number },
  bounds: { top: number; bottom: number },
): { up: boolean; room: number } {
  const below = bounds.bottom - anchor.bottom - EDGE;
  const above = anchor.top - bounds.top - EDGE;
  const up = height > below && above > below;
  return { up, room: Math.max(0, Math.floor(up ? above : below)) };
}
