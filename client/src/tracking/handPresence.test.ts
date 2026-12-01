import { describe, expect, it } from 'vitest';
import { FOUND_AFTER_MS, HandPresence, LOST_AFTER_MS } from './handPresence';

const both = { right: true, left: true };
const onlyRight = { right: true, left: false };

describe('HandPresence', () => {
  it('does not warn right after starting', () => {
    const p = new HandPresence(0);
    expect(p.warnings(0)).toEqual({ right: false, left: false });
    expect(p.warnings(LOST_AFTER_MS)).toEqual({ right: false, left: false });
  });

  it('warns once a hand has been missing for more than the threshold', () => {
    const p = new HandPresence(0);
    p.record(both, 0);
    p.record(onlyRight, 100);
    p.record(onlyRight, 100 + LOST_AFTER_MS);
    expect(p.warnings(LOST_AFTER_MS)).toEqual({ right: false, left: false });
    expect(p.warnings(LOST_AFTER_MS + 1)).toEqual({ right: false, left: true });
  });

  it('ignores a brief dropout', () => {
    const p = new HandPresence(0);
    p.record(onlyRight, 100);
    p.record(both, 300);
    expect(p.warnings(700)).toEqual({ right: false, left: false });
  });

  it('keeps warning through a one-frame blip back into view', () => {
    const p = new HandPresence(0);
    p.record(onlyRight, 10);
    expect(p.warnings(600).left).toBe(true);
    p.record(both, 610); // seen for a single frame...
    p.record(onlyRight, 643);
    expect(p.warnings(650).left).toBe(true); // ...is not enough to clear
  });

  it('clears after the hand is seen continuously long enough', () => {
    const p = new HandPresence(0);
    p.record(onlyRight, 10);
    expect(p.warnings(600).left).toBe(true);
    p.record(both, 700);
    expect(p.warnings(700 + FOUND_AFTER_MS - 1).left).toBe(true);
    p.record(both, 700 + FOUND_AFTER_MS);
    expect(p.warnings(700 + FOUND_AFTER_MS).left).toBe(false);
  });

  it('tracks each hand independently', () => {
    const p = new HandPresence(0);
    p.record({ right: false, left: false }, 10);
    expect(p.warnings(600)).toEqual({ right: true, left: true });
  });

  it('reset starts the clock again', () => {
    const p = new HandPresence(0);
    p.record({ right: false, left: false }, 10);
    expect(p.warnings(600).right).toBe(true);
    p.reset(1000);
    expect(p.warnings(1000)).toEqual({ right: false, left: false });
  });
});
