import { clamp01, cutoffToHz } from '../control/types';

/**
 * Effect math. Pure, so the curves can be unit-tested without an AudioContext.
 *
 * Every effect is driven by the same normalized 0..1 value (ControlState.cutoff,
 * the left-hand pinch). The shared contract: 1 (open hand) is effectively
 * transparent, 0 (closed pinch) is the strongest version of the effect.
 */

export type Effect = 'lowpass' | 'highpass' | 'echo';

export const EFFECTS: readonly Effect[] = ['lowpass', 'highpass', 'echo'];

export const isEffect = (value: unknown): value is Effect =>
  typeof value === 'string' && (EFFECTS as readonly string[]).includes(value);

/**
 * Highpass sweep range in Hz.
 *
 * At 1 the corner sits at 20 Hz, below anything a laptop or PA reproduces, so the
 * filter is transparent. At 0 it is high enough to strip everything but the
 * hats and the top of the vocal: the classic "thin" build-up sound.
 */
export const HIGHPASS_OPEN_HZ = 20;
export const HIGHPASS_CLOSED_HZ = 4000;

/**
 * Map 0..1 onto a highpass corner frequency, logarithmically (see cutoffToHz for
 * why log). Inverted relative to the lowpass: closing the hand raises the corner.
 */
export function highpassToHz(cutoff: number): number {
  const t = clamp01(cutoff);
  return HIGHPASS_CLOSED_HZ * Math.pow(HIGHPASS_OPEN_HZ / HIGHPASS_CLOSED_HZ, t);
}

/** Echo repeat time. A dotted eighth at ~120 BPM; sounds musical over most tracks. */
export const ECHO_DELAY_S = 0.375;

/**
 * Feedback ceiling. Must stay below 1: at or above unity each repeat is as loud
 * as the last (or louder) and the loop runs away into a wall of noise.
 */
export const ECHO_MAX_FEEDBACK = 0.6;
/** Wet level at full effect. */
export const ECHO_MAX_WET = 0.6;
/** How far the dry signal ducks at full effect, so the repeats are audible. */
export const ECHO_DRY_DUCK = 0.3;

export interface EchoParams {
  dry: number;
  wet: number;
  feedback: number;
}

/** Wet/dry/feedback for a given control value. 1 = fully dry, 0 = strongest echo. */
export function echoParams(cutoff: number): EchoParams {
  const amount = 1 - clamp01(cutoff);
  return {
    dry: 1 - ECHO_DRY_DUCK * amount,
    wet: ECHO_MAX_WET * amount,
    feedback: ECHO_MAX_FEEDBACK * amount,
  };
}

/** Output gain for each effect path: the active one at unity, the others silent. */
export function effectPathGains(active: Effect): Record<Effect, number> {
  return {
    lowpass: active === 'lowpass' ? 1 : 0,
    highpass: active === 'highpass' ? 1 : 0,
    echo: active === 'echo' ? 1 : 0,
  };
}

/** Human-readable readout of the effect position for the slider label. */
export function effectReadout(effect: Effect, cutoff: number): string {
  switch (effect) {
    case 'lowpass':
      return `${Math.round(cutoffToHz(cutoff))} Hz`;
    case 'highpass':
      return `${Math.round(highpassToHz(cutoff))} Hz`;
    case 'echo':
      return `${Math.round(echoParams(cutoff).wet / ECHO_MAX_WET * 100)}% echo`;
  }
}
