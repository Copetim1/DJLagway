import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAPPING,
  LM,
  POSE_HOLD_MS,
  PoseSwitch,
  detectPose,
  fingerCurls,
  handPoses,
  mapHands,
  mergeControl,
  normalize,
  pinchAperture,
  toScreenX,
  type HandSample,
  type MappingOptions,
  type Point,
} from './mapping';
import { DEFAULT_CONTROL_STATE } from '../control/types';

/** A hand at a given wrist position with a controllable pinch aperture. */
function makeHand(
  handedness: 'Left' | 'Right',
  wrist: Point,
  pinchRatio = 1,
): HandSample {
  const landmarks: Point[] = Array.from({ length: 21 }, () => ({ ...wrist }));
  landmarks[LM.WRIST] = { ...wrist };
  // Hand span of 0.1 in y; thumb/index separated by pinchRatio * span.
  landmarks[LM.MIDDLE_MCP] = { x: wrist.x, y: wrist.y - 0.1 };
  landmarks[LM.THUMB_TIP] = { x: wrist.x, y: wrist.y };
  landmarks[LM.INDEX_TIP] = { x: wrist.x + pinchRatio * 0.1, y: wrist.y };
  return { landmarks, handedness };
}

describe('normalize', () => {
  it('rescales and clamps', () => {
    expect(normalize(5, 0, 10)).toBe(0.5);
    expect(normalize(-1, 0, 10)).toBe(0);
    expect(normalize(99, 0, 10)).toBe(1);
  });

  it('returns 0 for a degenerate range instead of dividing by zero', () => {
    expect(normalize(5, 3, 3)).toBe(0);
  });
});

describe('toScreenX', () => {
  it('flips only when mirrored', () => {
    expect(toScreenX(0.2, true)).toBeCloseTo(0.8);
    expect(toScreenX(0.2, false)).toBeCloseTo(0.2);
  });
});

describe('pinchAperture', () => {
  it('is invariant to hand scale', () => {
    // Same gesture, different distance from camera. If this ever fails, the
    // effect will drift as the performer moves toward or away from the lens.
    const near = makeHand('Left', { x: 0.5, y: 0.5 }, 0.8);
    const far: HandSample = {
      ...near,
      landmarks: near.landmarks.map((p) => ({ x: p.x * 0.4, y: p.y * 0.4 })),
    };
    expect(pinchAperture(far.landmarks, DEFAULT_MAPPING)).toBeCloseTo(
      pinchAperture(near.landmarks, DEFAULT_MAPPING),
      10,
    );
  });

  it('runs closed to open across the configured band', () => {
    const opts: MappingOptions = { ...DEFAULT_MAPPING, pinchMin: 0.25, pinchMax: 1.1 };
    expect(pinchAperture(makeHand('Left', { x: 0.5, y: 0.5 }, 0.1).landmarks, opts)).toBe(0);
    expect(pinchAperture(makeHand('Left', { x: 0.5, y: 0.5 }, 2).landmarks, opts)).toBe(1);
    const mid = pinchAperture(makeHand('Left', { x: 0.5, y: 0.5 }, 0.675).landmarks, opts);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });

  it('survives a zero-span hand without returning NaN', () => {
    const degenerate = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    expect(pinchAperture(degenerate, DEFAULT_MAPPING)).toBe(1);
  });
});

describe('mapHands', () => {
  it('maps right-hand x to crossfade in screen space when mirrored', () => {
    // Physical right hand held out to the performer's right lands at LOW raw x;
    // mirrored display puts it on the right of screen, so crossfade must be HIGH.
    // Raw 0.4 -> screen 0.6 -> 0.7 across the 0.25..0.75 band.
    const out = mapHands([makeHand('Right', { x: 0.4, y: 0.5 })], DEFAULT_MAPPING);
    expect(out.crossfade).toBeCloseTo(0.7);
  });

  it('does not flip x when the preview is not mirrored', () => {
    const out = mapHands([makeHand('Right', { x: 0.4, y: 0.5 })], {
      ...DEFAULT_MAPPING,
      mirrored: false,
    });
    expect(out.crossfade).toBeCloseTo(0.3);
  });

  it('spreads the full crossfade across the middle half of the screen', () => {
    const at = (screenX: number) =>
      mapHands([makeHand('Right', { x: screenX, y: 0.5 })], { ...DEFAULT_MAPPING, mirrored: false })
        .crossfade;
    expect(at(0.25)).toBeCloseTo(0);
    expect(at(0.5)).toBeCloseTo(0.5);
    expect(at(0.75)).toBeCloseTo(1);
    // Beyond the band it clamps rather than overshooting.
    expect(at(0.05)).toBe(0);
    expect(at(0.95)).toBe(1);
  });

  it('honours a custom crossfade band', () => {
    const out = mapHands([makeHand('Right', { x: 0.3, y: 0.5 })], {
      ...DEFAULT_MAPPING,
      mirrored: false,
      crossfadeMin: 0,
      crossfadeMax: 1,
    });
    expect(out.crossfade).toBeCloseTo(0.3);
  });

  it('inverts y for volume so a raised hand is louder', () => {
    const high = mapHands([makeHand('Left', { x: 0.5, y: 0.1 })], DEFAULT_MAPPING);
    const low = mapHands([makeHand('Left', { x: 0.5, y: 0.9 })], DEFAULT_MAPPING);
    expect(high.volume).toBeCloseTo(0.9);
    expect(low.volume).toBeCloseTo(0.1);
    expect(high.volume!).toBeGreaterThan(low.volume!);
  });

  it('omits parameters for hands that are not visible', () => {
    // The held-value contract: a hand leaving frame must not zero its parameter,
    // or stepping out of shot silences the mix.
    const rightOnly = mapHands([makeHand('Right', { x: 0.3, y: 0.5 })], DEFAULT_MAPPING);
    expect(rightOnly.crossfade).toBeDefined();
    expect(rightOnly.volume).toBeUndefined();
    expect(rightOnly.cutoff).toBeUndefined();
    expect(mapHands([], DEFAULT_MAPPING)).toEqual({});
  });

  it('exchanges roles when swapHands is set', () => {
    const hand = makeHand('Right', { x: 0.3, y: 0.5 });
    const swapped = mapHands([hand], { ...DEFAULT_MAPPING, swapHands: true });
    expect(swapped.crossfade).toBeUndefined();
    expect(swapped.volume).toBeDefined();
    expect(swapped.cutoff).toBeDefined();
  });

  it('drives all three parameters from two hands', () => {
    const out = mapHands(
      [makeHand('Right', { x: 0.4, y: 0.5 }), makeHand('Left', { x: 0.8, y: 0.3 }, 0.5)],
      DEFAULT_MAPPING,
    );
    expect(out.crossfade).toBeCloseTo(0.7);
    expect(out.volume).toBeCloseTo(0.7);
    expect(out.cutoff).toBeDefined();
  });

  it('ignores a malformed hand rather than reading past the array', () => {
    const stub: HandSample = { landmarks: [{ x: 0.5, y: 0.5 }], handedness: 'Left' };
    expect(mapHands([stub], DEFAULT_MAPPING)).toEqual({});
  });
});

describe('mergeControl', () => {
  it('holds previous values for absent keys', () => {
    const merged = mergeControl(DEFAULT_CONTROL_STATE, { crossfade: 0.2 });
    expect(merged.crossfade).toBe(0.2);
    expect(merged.volume).toBe(DEFAULT_CONTROL_STATE.volume);
    expect(merged.cutoff).toBe(DEFAULT_CONTROL_STATE.cutoff);
  });

  it('accepts a legitimate zero instead of treating it as missing', () => {
    // `?? ` not `||` — a hand at the far left really does mean crossfade 0.
    const merged = mergeControl(DEFAULT_CONTROL_STATE, { crossfade: 0, volume: 0 });
    expect(merged.crossfade).toBe(0);
    expect(merged.volume).toBe(0);
  });
});

// ---- Fist / open palm --------------------------------------------------------

const TIP_PIP = [
  [LM.INDEX_TIP, LM.INDEX_PIP],
  [LM.MIDDLE_TIP, LM.MIDDLE_PIP],
  [LM.RING_TIP, LM.RING_PIP],
  [LM.PINKY_TIP, LM.PINKY_PIP],
] as const;

/**
 * A hand pointing up with real finger geometry. Span (wrist to middle knuckle)
 * is 0.1; each middle joint sits 1.3 spans from the wrist, and each fingertip
 * sits `tipSpans[i]` spans from the wrist. ~1.9 is an open finger, ~0.9 is one
 * curled into the palm.
 */
function poseHand(
  handedness: 'Left' | 'Right',
  tipSpans: [number, number, number, number],
  wrist: Point = { x: 0.5, y: 0.8 },
  scale = 1,
): HandSample {
  const span = 0.1 * scale;
  const landmarks: Point[] = Array.from({ length: 21 }, () => ({ ...wrist }));
  landmarks[LM.MIDDLE_MCP] = { x: wrist.x, y: wrist.y - span };
  TIP_PIP.forEach(([tip, pip], i) => {
    const x = wrist.x + (i - 1.5) * 0.02 * scale;
    landmarks[pip] = { x, y: wrist.y - 1.3 * span };
    landmarks[tip] = { x, y: wrist.y - tipSpans[i] * span };
  });
  // Thumb tip well away from the index, so this is not a pinch.
  landmarks[LM.THUMB_TIP] = { x: wrist.x - 0.08 * scale, y: wrist.y - 0.5 * span };
  return { landmarks, handedness };
}

const OPEN: [number, number, number, number] = [1.9, 2.0, 1.9, 1.7];
const FIST: [number, number, number, number] = [0.9, 0.9, 0.9, 0.8];

describe('detectPose', () => {
  it('recognises an open palm', () => {
    expect(detectPose(poseHand('Left', OPEN).landmarks)).toBe('open');
  });

  it('recognises a fist', () => {
    expect(detectPose(poseHand('Left', FIST).landmarks)).toBe('fist');
  });

  it('still sees a fist when one finger is misread as extended', () => {
    expect(detectPose(poseHand('Left', [0.9, 0.9, 0.9, 1.9]).landmarks)).toBe('fist');
  });

  it('calls a half-closed hand unknown, not a fist or open palm', () => {
    expect(detectPose(poseHand('Left', [1.4, 1.4, 1.2, 1.2]).landmarks)).toBe('unknown');
    expect(detectPose(poseHand('Left', [0.9, 0.9, 1.9, 1.9]).landmarks)).toBe('unknown');
  });

  it('does not read a thumb-to-index pinch as a fist', () => {
    const pinch = poseHand('Left', [1.0, 1.9, 1.9, 1.7]);
    pinch.landmarks[LM.THUMB_TIP] = { ...pinch.landmarks[LM.INDEX_TIP] };
    expect(detectPose(pinch.landmarks)).not.toBe('fist');
  });

  it('is invariant to hand scale', () => {
    const near = poseHand('Left', FIST, { x: 0.5, y: 0.8 }, 1);
    const far = poseHand('Left', FIST, { x: 0.5, y: 0.8 }, 0.4);
    expect(fingerCurls(far.landmarks)!.map((c) => c.toFixed(6))).toEqual(
      fingerCurls(near.landmarks)!.map((c) => c.toFixed(6)),
    );
    expect(detectPose(far.landmarks)).toBe('fist');
  });

  it('returns unknown for a truncated or degenerate hand', () => {
    expect(detectPose([{ x: 0, y: 0 }])).toBe('unknown');
    expect(detectPose(Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 })))).toBe('unknown');
  });
});

describe('handPoses', () => {
  it('reports each role, left = deck A, right = deck B', () => {
    const poses = handPoses([poseHand('Left', FIST), poseHand('Right', OPEN)], DEFAULT_MAPPING);
    expect(poses).toEqual({ left: 'fist', right: 'open' });
  });

  it('is null for a hand that is not visible', () => {
    expect(handPoses([poseHand('Right', OPEN)], DEFAULT_MAPPING)).toEqual({ left: null, right: 'open' });
  });

  it('follows swapHands', () => {
    const poses = handPoses([poseHand('Right', FIST)], { ...DEFAULT_MAPPING, swapHands: true });
    expect(poses).toEqual({ left: 'fist', right: null });
  });
});

describe('PoseSwitch', () => {
  /** Feed one pose every 33ms (30 fps) from `from` to `to`, collecting actions. */
  function hold(sw: PoseSwitch, pose: 'fist' | 'open' | 'unknown' | null, from: number, to: number) {
    const actions: string[] = [];
    for (let t = from; t <= to; t += 33) {
      const a = sw.update(pose, t);
      if (a) actions.push(a);
    }
    return actions;
  }

  it('remembers the first pose without acting on it', () => {
    const sw = new PoseSwitch();
    expect(hold(sw, 'open', 0, 1000)).toEqual([]);
  });

  it('pauses on a switch to fist and plays on a switch back to open', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    expect(hold(sw, 'fist', 600, 1200)).toEqual(['pause']);
    expect(hold(sw, 'open', 1300, 1900)).toEqual(['play']);
  });

  it('fires once per switch, not on every frame of a held pose', () => {
    const sw = new PoseSwitch();
    hold(sw, 'fist', 0, 500);
    expect(hold(sw, 'open', 600, 5000)).toEqual(['play']);
  });

  it('waits for the new pose to hold for POSE_HOLD_MS', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    expect(sw.update('fist', 1000)).toBeNull();
    expect(sw.update('fist', 1000 + POSE_HOLD_MS - 1)).toBeNull();
    expect(sw.update('fist', 1000 + POSE_HOLD_MS)).toBe('pause');
  });

  it('ignores a pose that flickers for less than the hold time', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    expect(hold(sw, 'fist', 533, 650)).toEqual([]);
    expect(hold(sw, 'open', 683, 1500)).toEqual([]);
  });

  it('restarts the hold timer when the pose is interrupted', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    sw.update('fist', 600);
    sw.update('unknown', 700);
    expect(sw.update('fist', 810)).toBeNull(); // 210ms since 600, but interrupted
    expect(sw.update('fist', 810 + POSE_HOLD_MS)).toBe('pause');
  });

  it('never acts on unknown or a missing hand, and keeps the last pose', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    expect(hold(sw, 'unknown', 533, 2000)).toEqual([]);
    expect(hold(sw, null, 2033, 3000)).toEqual([]);
    // Coming back open is not a switch; coming back as a fist is.
    expect(hold(sw, 'open', 3033, 3500)).toEqual([]);
    expect(hold(sw, 'fist', 3533, 4000)).toEqual(['pause']);
  });

  it('forgets everything on reset', () => {
    const sw = new PoseSwitch();
    hold(sw, 'open', 0, 500);
    sw.reset();
    expect(hold(sw, 'fist', 600, 1200)).toEqual([]);
  });
});

describe('mapHands with a left fist', () => {
  it('holds volume and cutoff while the left hand is a fist', () => {
    const out = mapHands([poseHand('Left', FIST)], DEFAULT_MAPPING);
    expect(out.volume).toBeUndefined();
    expect(out.cutoff).toBeUndefined();
  });

  it('still drives volume and cutoff from an open left hand', () => {
    const out = mapHands([poseHand('Left', OPEN)], DEFAULT_MAPPING);
    expect(out.volume).toBeDefined();
    expect(out.cutoff).toBeDefined();
  });

  it('keeps crossfading while the right hand is a fist', () => {
    const out = mapHands([poseHand('Right', FIST, { x: 0.5, y: 0.8 })], DEFAULT_MAPPING);
    expect(out.crossfade).toBeCloseTo(0.5);
  });

  it('a held left fist leaves the mix where it was', () => {
    const before = { crossfade: 0.3, volume: 0.6, cutoff: 0.8 };
    const merged = mergeControl(before, mapHands([poseHand('Left', FIST)], DEFAULT_MAPPING));
    expect(merged).toEqual(before);
  });
});
