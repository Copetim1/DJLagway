import { LM, pinchAperture, roleOf, type HandSample, type MappingOptions } from './mapping';

/**
 * Calibration checklist (PBI-11/12). Pure, so it can be tested with synthetic hands.
 *
 * Before gestures take over the audio, the performer shows the camera each thing
 * the mapping depends on, once. That catches the common failures (one hand out
 * of frame, hands swapped, pinch never registering) before they turn into a
 * confusing mix.
 *
 * "Right" and "left" here mean the roles (crossfade / volume+filter) after
 * swapHands, which is what the performer experiences as their right and left.
 */

/** Pinch aperture (normalized 0..1) that counts as a deliberate pinch. */
export const CALIBRATION_PINCH_THRESHOLD = 0.3;

export interface CalibrationState {
  right: boolean;
  left: boolean;
  pinch: boolean;
}

export const EMPTY_CALIBRATION: CalibrationState = { right: false, left: false, pinch: false };

export interface VisibleHands {
  right: boolean;
  left: boolean;
}

/** Which roles have a usable hand in this frame. */
export function visibleHands(hands: HandSample[], opts: MappingOptions): VisibleHands {
  const out: VisibleHands = { right: false, left: false };
  for (const hand of hands) {
    if (hand.landmarks.length <= LM.MIDDLE_MCP) continue;
    if (roleOf(hand, opts) === 'crossfade') out.right = true;
    else out.left = true;
  }
  return out;
}

/**
 * Fold one frame into the checklist. Items only ever go from false to true.
 * Returns `prev` unchanged (same object) when nothing new was seen, so React
 * state built from it does not re-render on every tick.
 */
export function updateCalibration(
  prev: CalibrationState,
  hands: HandSample[],
  opts: MappingOptions,
): CalibrationState {
  if (isCalibrated(prev)) return prev;

  let right = prev.right;
  let left = prev.left;
  let pinch = prev.pinch;

  for (const hand of hands) {
    if (hand.landmarks.length <= LM.MIDDLE_MCP) continue;
    if (roleOf(hand, opts) === 'crossfade') {
      right = true;
    } else {
      left = true;
      if (pinchAperture(hand.landmarks, opts) < CALIBRATION_PINCH_THRESHOLD) pinch = true;
    }
  }

  if (right === prev.right && left === prev.left && pinch === prev.pinch) return prev;
  return { right, left, pinch };
}

export const isCalibrated = (s: CalibrationState): boolean => s.right && s.left && s.pinch;
