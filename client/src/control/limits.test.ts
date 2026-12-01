import { describe, expect, it } from 'vitest';
import { BEGINNER_LIMITS, applyRoleLimits } from './limits';

describe('applyRoleLimits', () => {
  it('leaves Experienced control untouched', () => {
    const state = { crossfade: 0, volume: 0, cutoff: 0 };
    expect(applyRoleLimits(state, 'Experienced')).toBe(state);
  });

  it('clamps Beginner volume into 0.2..0.9', () => {
    expect(applyRoleLimits({ crossfade: 0.5, volume: 0, cutoff: 1 }, 'Beginner').volume).toBe(0.2);
    expect(applyRoleLimits({ crossfade: 0.5, volume: 1, cutoff: 1 }, 'Beginner').volume).toBe(0.9);
    expect(applyRoleLimits({ crossfade: 0.5, volume: 0.5, cutoff: 1 }, 'Beginner').volume).toBe(0.5);
  });

  it('keeps the Beginner cutoff at or above 0.2', () => {
    expect(applyRoleLimits({ crossfade: 0.5, volume: 0.5, cutoff: 0 }, 'Beginner').cutoff).toBe(
      BEGINNER_LIMITS.cutoffMin,
    );
    expect(applyRoleLimits({ crossfade: 0.5, volume: 0.5, cutoff: 0.7 }, 'Beginner').cutoff).toBe(0.7);
    expect(applyRoleLimits({ crossfade: 0.5, volume: 0.5, cutoff: 1 }, 'Beginner').cutoff).toBe(1);
  });

  it('never limits the crossfader', () => {
    expect(applyRoleLimits({ crossfade: 0, volume: 0.5, cutoff: 1 }, 'Beginner').crossfade).toBe(0);
    expect(applyRoleLimits({ crossfade: 1, volume: 0.5, cutoff: 1 }, 'Beginner').crossfade).toBe(1);
  });
});
