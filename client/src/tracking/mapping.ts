import { clamp01, type ControlState } from '../control/types';

/**
 * Landmarks -> control parameters. Pure, and deliberately ignorant of MediaPipe.
 *
 * The structural types below mirror the shape of HandLandmarkerResult without
 * importing it, so these functions can be unit-tested in Node without loading a
 * 7MB model and a WASM runtime.
 */

export interface Point {
  x: number;
  y: number;
}

export type Handedness = 'Left' | 'Right';

export interface HandSample {
  /** 21 landmarks in MediaPipe order, normalized to the raw (unmirrored) image. */
  landmarks: Point[];
  /** As reported by the model, in the image's frame of reference. */
  handedness: Handedness;
}

/** MediaPipe hand landmark indices we actually use. */
export const LM = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_PIP: 6,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_TIP: 12,
  RING_PIP: 14,
  RING_TIP: 16,
  PINKY_PIP: 18,
  PINKY_TIP: 20,
} as const;

/** [tip, middle joint (PIP)] for each finger used by pose detection. Thumb excluded. */
const FINGERS: readonly (readonly [number, number])[] = [
  [LM.INDEX_TIP, LM.INDEX_PIP],
  [LM.MIDDLE_TIP, LM.MIDDLE_PIP],
  [LM.RING_TIP, LM.RING_PIP],
  [LM.PINKY_TIP, LM.PINKY_PIP],
];

export interface MappingOptions {
  /**
   * True when the camera preview is displayed mirrored (selfie view).
   *
   * This is the setting that silently inverts the crossfader if it is wrong.
   * The camera sees you face-on, so your physical right hand lands at a LOW x in
   * the raw image. Displaying the video flipped puts it back on the right of the
   * screen, where you expect it. Control has to use that same flipped coordinate,
   * or the on-screen hand and the fader move in opposite directions.
   */
  mirrored: boolean;
  /**
   * Swap which physical hand owns which parameter.
   *
   * MediaPipe's handedness label assumes a particular mirroring convention, and
   * which one it assumes has shifted between releases. Rather than hardcode a
   * guess, this is a toggle: if the hands feel backwards, flip it. Verify against
   * a real webcam before trusting either setting.
   */
  swapHands: boolean;
  /** Normalized pinch distance treated as fully closed. */
  pinchMin: number;
  /** Normalized pinch distance treated as fully open. */
  pinchMax: number;
  /**
   * Screen-space x (after mirroring) where the crossfade reaches deck A alone.
   * Together with crossfadeMax this puts the whole crossfade across the middle
   * of the frame, so a full sweep needs half the arm travel and the hand never
   * has to reach the frame edge, where tracking is least reliable.
   */
  crossfadeMin: number;
  /** Screen-space x where the crossfade reaches deck B alone. */
  crossfadeMax: number;
}

export const DEFAULT_MAPPING: MappingOptions = {
  mirrored: true,
  swapHands: false,
  pinchMin: 0.25,
  pinchMax: 1.1,
  crossfadeMin: 0.25,
  crossfadeMax: 0.75,
};

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Rescale v from [lo,hi] onto [0,1], clamped. Tolerates an inverted range. */
export function normalize(v: number, lo: number, hi: number): number {
  if (hi === lo) return 0;
  return clamp01((v - lo) / (hi - lo));
}

/**
 * Pinch aperture, scale-invariant.
 *
 * Raw thumb-to-index distance shrinks as the performer steps back from the
 * camera, which would make the effect drift with body position. Dividing by the
 * hand's own span (wrist to middle knuckle) cancels that out, so the gesture
 * means the same thing at any distance.
 */
export function pinchAperture(landmarks: Point[], opts: MappingOptions): number {
  const handSpan = distance(landmarks[LM.WRIST], landmarks[LM.MIDDLE_MCP]);
  if (handSpan <= 0) return 1;
  const raw = distance(landmarks[LM.THUMB_TIP], landmarks[LM.INDEX_TIP]) / handSpan;
  return normalize(raw, opts.pinchMin, opts.pinchMax);
}

/** Apply preview mirroring to a raw-image x coordinate. */
export const toScreenX = (x: number, mirrored: boolean): number => (mirrored ? 1 - x : x);

export type HandRole = 'crossfade' | 'volumeAndFilter';

/**
 * Which role a detected hand plays.
 *
 * Right hand: horizontal position drives the crossfader.
 * Left hand: height drives volume, pinch drives the filter.
 */
export function roleOf(hand: HandSample, opts: MappingOptions): HandRole {
  const isRight = hand.handedness === 'Right';
  const effective = opts.swapHands ? !isRight : isRight;
  return effective ? 'crossfade' : 'volumeAndFilter';
}

// ---- Hand pose: fist / open palm ------------------------------------------

export type HandPose = 'fist' | 'open' | 'unknown';

/**
 * A finger counts as curled when its tip is closer to the wrist than its middle
 * joint is. Measured in hand spans, like pinchAperture, so it holds at any
 * distance from the camera.
 */
export const FIST_CURL_MAX = 0;
/** A finger counts as extended when its tip is this many spans beyond its middle joint. */
export const OPEN_EXTEND_MIN = 0.2;
/**
 * Curled fingers needed for a fist. Three of four rather than all four, so one
 * misplaced landmark (usually the pinky) doesn't hide a real fist. A thumb-to-
 * index pinch curls at most the index, so it never reads as a fist.
 */
export const FIST_MIN_CURLED = 3;

/**
 * Per-finger curl in hand spans: tip-to-wrist minus middle-joint-to-wrist.
 * Negative = curled into the palm, clearly positive = extended.
 */
export function fingerCurls(landmarks: Point[]): number[] | null {
  if (landmarks.length <= LM.PINKY_TIP) return null;
  const wrist = landmarks[LM.WRIST];
  const span = distance(wrist, landmarks[LM.MIDDLE_MCP]);
  if (span <= 0) return null;
  return FINGERS.map(
    ([tip, pip]) => (distance(landmarks[tip], wrist) - distance(landmarks[pip], wrist)) / span,
  );
}

/**
 * Classify one frame's hand shape. Anything between a clear fist and a clearly
 * open palm (a relaxed hand, a pinch) is 'unknown', which never triggers
 * anything. That dead zone is what stops a half-closed hand from flapping.
 */
export function detectPose(landmarks: Point[]): HandPose {
  const curls = fingerCurls(landmarks);
  if (!curls) return 'unknown';
  if (curls.filter((c) => c < FIST_CURL_MAX).length >= FIST_MIN_CURLED) return 'fist';
  if (curls.every((c) => c > OPEN_EXTEND_MIN)) return 'open';
  return 'unknown';
}

export interface HandPoses {
  /** Pose of the hand in the left role (volume + filter, controls deck A), or null if not visible. */
  left: HandPose | null;
  /** Pose of the hand in the right role (crossfade, controls deck B), or null if not visible. */
  right: HandPose | null;
}

/** Pose per role this frame. Roles follow swapHands, like everything else. */
export function handPoses(hands: HandSample[], opts: MappingOptions = DEFAULT_MAPPING): HandPoses {
  const out: HandPoses = { left: null, right: null };
  for (const hand of hands) {
    if (hand.landmarks.length <= LM.MIDDLE_MCP) continue;
    const pose = detectPose(hand.landmarks);
    if (roleOf(hand, opts) === 'crossfade') out.right = pose;
    else out.left = pose;
  }
  return out;
}

/** How long a new pose must hold before it counts. */
export const POSE_HOLD_MS = 200;

export type DeckAction = 'play' | 'pause';

/**
 * Turns one hand's per-frame poses into play/pause actions, firing only when the
 * hand switches between fist and open and the new pose has held POSE_HOLD_MS.
 *
 * Holding a pose does nothing after the first switch: the right hand stays open
 * the whole time it crossfades, and must not re-trigger play every frame.
 * 'unknown' and a missing hand (null) neither trigger nor forget the last pose.
 * The first pose seen after a reset is only remembered, never acted on, so
 * raising an open hand doesn't start a deck by surprise.
 */
export class PoseSwitch {
  private committed: 'fist' | 'open' | null = null;
  private candidate: 'fist' | 'open' | null = null;
  private since = 0;

  update(pose: HandPose | null, now: number): DeckAction | null {
    if (pose !== 'fist' && pose !== 'open') {
      this.candidate = null;
      return null;
    }
    if (pose === this.committed) {
      this.candidate = null;
      return null;
    }
    if (pose !== this.candidate) {
      this.candidate = pose;
      this.since = now;
    }
    if (now - this.since < POSE_HOLD_MS) return null;

    const isFirst = this.committed === null;
    this.committed = pose;
    this.candidate = null;
    if (isFirst) return null;
    return pose === 'fist' ? 'pause' : 'play';
  }

  reset(): void {
    this.committed = null;
    this.candidate = null;
  }
}

/**
 * Map the current frame's hands onto whichever parameters they determine.
 *
 * Returns a partial: a hand that is not visible yields no entry for its
 * parameters, so the caller holds the previous value. Snapping an untracked
 * parameter to zero would mean a hand leaving frame silences the mix.
 */
export function mapHands(
  hands: HandSample[],
  opts: MappingOptions = DEFAULT_MAPPING,
): Partial<ControlState> {
  const out: Partial<ControlState> = {};

  for (const hand of hands) {
    if (hand.landmarks.length <= LM.MIDDLE_MCP) continue;
    const wrist = hand.landmarks[LM.WRIST];

    if (roleOf(hand, opts) === 'crossfade') {
      out.crossfade = normalize(toScreenX(wrist.x, opts.mirrored), opts.crossfadeMin, opts.crossfadeMax);
    } else {
      // A left fist pauses deck A. A fist also reads as a closed pinch, so
      // holding the last volume and cutoff keeps the pause from muffling deck B.
      if (detectPose(hand.landmarks) === 'fist') continue;
      // Image y grows downward; a raised hand should mean louder, so invert.
      out.volume = clamp01(1 - wrist.y);
      out.cutoff = pinchAperture(hand.landmarks, opts);
    }
  }

  return out;
}

/** Merge a partial frame result over the previous state. */
export function mergeControl(prev: ControlState, update: Partial<ControlState>): ControlState {
  return {
    crossfade: update.crossfade ?? prev.crossfade,
    volume: update.volume ?? prev.volume,
    cutoff: update.cutoff ?? prev.cutoff,
  };
}
