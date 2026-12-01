import { describe, expect, it } from 'vitest';
import {
  EMPTY_CALIBRATION,
  isCalibrated,
  updateCalibration,
  visibleHands,
} from './calibration';
import { DEFAULT_MAPPING, LM, type HandSample, type Point } from './mapping';

/** Same synthetic hand as mapping.test.ts: span 0.1, pinch distance = ratio * span. */
function makeHand(handedness: 'Left' | 'Right', pinchRatio = 1): HandSample {
  const wrist = { x: 0.5, y: 0.5 };
  const landmarks: Point[] = Array.from({ length: 21 }, () => ({ ...wrist }));
  landmarks[LM.MIDDLE_MCP] = { x: wrist.x, y: wrist.y - 0.1 };
  landmarks[LM.THUMB_TIP] = { x: wrist.x, y: wrist.y };
  landmarks[LM.INDEX_TIP] = { x: wrist.x + pinchRatio * 0.1, y: wrist.y };
  return { landmarks, handedness };
}

describe('updateCalibration', () => {
  it('ticks each hand as it appears', () => {
    let s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right')], DEFAULT_MAPPING);
    expect(s).toEqual({ right: true, left: false, pinch: false });
    s = updateCalibration(s, [makeHand('Left')], DEFAULT_MAPPING);
    expect(s).toEqual({ right: true, left: true, pinch: false });
  });

  it('only ticks pinch below the threshold', () => {
    // Aperture normalizes (ratio - 0.25) / 0.85; ratio 1 is wide open.
    const open = updateCalibration(EMPTY_CALIBRATION, [makeHand('Left', 1)], DEFAULT_MAPPING);
    expect(open.pinch).toBe(false);
    const closed = updateCalibration(EMPTY_CALIBRATION, [makeHand('Left', 0.25)], DEFAULT_MAPPING);
    expect(closed.pinch).toBe(true);
  });

  it('does not count a right-hand pinch', () => {
    const s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right', 0)], DEFAULT_MAPPING);
    expect(s.pinch).toBe(false);
  });

  it('never unticks an item when a hand leaves', () => {
    const s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right')], DEFAULT_MAPPING);
    expect(updateCalibration(s, [], DEFAULT_MAPPING).right).toBe(true);
  });

  it('returns the same object when nothing changed', () => {
    const s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right')], DEFAULT_MAPPING);
    expect(updateCalibration(s, [makeHand('Right')], DEFAULT_MAPPING)).toBe(s);
  });

  it('respects swapHands', () => {
    const s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right', 0)], {
      ...DEFAULT_MAPPING,
      swapHands: true,
    });
    expect(s).toEqual({ right: false, left: true, pinch: true });
  });

  it('is complete once all three are seen', () => {
    let s = updateCalibration(EMPTY_CALIBRATION, [makeHand('Right')], DEFAULT_MAPPING);
    expect(isCalibrated(s)).toBe(false);
    s = updateCalibration(s, [makeHand('Left', 0.2)], DEFAULT_MAPPING);
    expect(isCalibrated(s)).toBe(true);
  });
});

describe('visibleHands', () => {
  it('reports which roles are in frame', () => {
    expect(visibleHands([], DEFAULT_MAPPING)).toEqual({ right: false, left: false });
    expect(visibleHands([makeHand('Left')], DEFAULT_MAPPING)).toEqual({ right: false, left: true });
    expect(visibleHands([makeHand('Left'), makeHand('Right')], DEFAULT_MAPPING)).toEqual({
      right: true,
      left: true,
    });
  });

  it('ignores truncated landmark lists', () => {
    expect(visibleHands([{ landmarks: [], handedness: 'Right' }], DEFAULT_MAPPING).right).toBe(false);
  });
});
