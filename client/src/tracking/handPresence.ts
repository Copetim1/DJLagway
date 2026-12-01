import type { VisibleHands } from './calibration';

/**
 * "Can't see your left/right hand" warnings (PBI-19), with hysteresis so they
 * don't flicker. Pure: the caller supplies the clock.
 *
 * Tracking drops out for a frame or two all the time, and a hand at the edge of
 * frame can blink in and out for seconds. So a warning appears only after the
 * hand has been missing for LOST_AFTER_MS, and once shown it clears only after
 * the hand has been seen continuously for FOUND_AFTER_MS.
 */

export const LOST_AFTER_MS = 500;
export const FOUND_AFTER_MS = 250;

type Side = keyof VisibleHands;
const SIDES: Side[] = ['right', 'left'];

interface SideState {
  lastSeen: number;
  /** Start of the current unbroken run of sightings, or null while missing. */
  visibleSince: number | null;
  warning: boolean;
}

export type HandWarnings = VisibleHands;

export class HandPresence {
  private sides: Record<Side, SideState>;

  constructor(now: number) {
    this.sides = { right: HandPresence.fresh(now), left: HandPresence.fresh(now) };
  }

  private static fresh(now: number): SideState {
    // Treat both hands as just seen, so starting fresh never warns instantly.
    return { lastSeen: now, visibleSince: now, warning: false };
  }

  reset(now: number): void {
    this.sides = { right: HandPresence.fresh(now), left: HandPresence.fresh(now) };
  }

  /** Call once per tracking frame. */
  record(visible: VisibleHands, now: number): void {
    for (const side of SIDES) {
      const s = this.sides[side];
      if (visible[side]) {
        s.lastSeen = now;
        if (s.visibleSince === null) s.visibleSince = now;
      } else {
        s.visibleSince = null;
      }
    }
  }

  /** Call from the throttled UI tick. Returns which warnings to show. */
  warnings(now: number): HandWarnings {
    for (const side of SIDES) {
      const s = this.sides[side];
      if (s.warning) {
        if (s.visibleSince !== null && now - s.visibleSince >= FOUND_AFTER_MS) s.warning = false;
      } else if (now - s.lastSeen > LOST_AFTER_MS) {
        s.warning = true;
      }
    }
    return { right: this.sides.right.warning, left: this.sides.left.warning };
  }
}
