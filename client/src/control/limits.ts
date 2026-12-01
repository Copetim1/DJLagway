import type { Role } from '../api';
import type { ControlState } from './types';

/**
 * Beginner safety limits. Applied to every control update after mapping and
 * smoothing, from gestures and sliders alike, so a shaky hand can neither
 * silence the mix, blast it, nor bury it under the filter.
 */
export const BEGINNER_LIMITS = {
  volumeMin: 0.2,
  volumeMax: 0.9,
  /** Lowest normalized lowpass position (0.2 is ~460 Hz, still recognisably the track). */
  cutoffMin: 0.2,
} as const;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Return `state` limited for `role`. Experienced users get it back unchanged. */
export function applyRoleLimits(state: ControlState, role: Role): ControlState {
  if (role === 'Experienced') return state;
  return {
    crossfade: state.crossfade,
    volume: clamp(state.volume, BEGINNER_LIMITS.volumeMin, BEGINNER_LIMITS.volumeMax),
    cutoff: clamp(state.cutoff, BEGINNER_LIMITS.cutoffMin, 1),
  };
}
