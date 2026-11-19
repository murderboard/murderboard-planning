/**
 * Fractional ordering. Items carry a REAL `position`; inserting between two
 * neighbours takes their midpoint, so reordering never renumbers a whole list.
 */
export const POSITION_STEP = 1024;

/**
 * Position for an item placed between `before` and `after`.
 * Pass undefined for an open end (start or end of the list).
 */
export function positionBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) - POSITION_STEP;
  if (after === undefined) return before + POSITION_STEP;
  if (before >= after) {
    throw new Error(`positionBetween: expected before < after, got ${before} and ${after}`);
  }
  return (before + after) / 2;
}
