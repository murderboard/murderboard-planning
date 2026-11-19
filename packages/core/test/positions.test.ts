import { describe, expect, it } from 'vitest';
import { POSITION_STEP, positionBetween } from '../src/positions';

describe('positionBetween', () => {
  it('starts a list at one step', () => {
    expect(positionBetween()).toBe(POSITION_STEP);
  });

  it('appends after the last item and prepends before the first', () => {
    expect(positionBetween(2048)).toBe(2048 + POSITION_STEP);
    expect(positionBetween(undefined, 1024)).toBe(1024 - POSITION_STEP);
  });

  it('takes the midpoint between neighbours', () => {
    expect(positionBetween(1000, 2000)).toBe(1500);
  });

  it('can keep splitting the same gap many times without colliding', () => {
    let lo = 1024;
    const hi = 2048;
    for (let i = 0; i < 40; i++) {
      const mid = positionBetween(lo, hi);
      expect(mid).toBeGreaterThan(lo);
      expect(mid).toBeLessThan(hi);
      lo = mid;
    }
  });

  it('rejects neighbours that are out of order', () => {
    expect(() => positionBetween(2, 1)).toThrow();
    expect(() => positionBetween(1, 1)).toThrow();
  });
});
