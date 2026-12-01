import type { Effect } from '../audio/effects';

/**
 * Mix session bookkeeping for the journal (PBI-20). Pure: no timers, no fetch,
 * the caller supplies the clock, so the rules below can be unit-tested.
 *
 * A session starts the first time audio plays while both decks hold a track, and
 * ends when the caller says so: both decks stop playing (see `stopped`), a deck
 * gets a different track, the mix screen unmounts, or the tab closes. Sessions shorter than MIN_SESSION_MS are dropped
 * as noise: someone clicking play to preview a track is not a mix.
 */

export const MIN_SESSION_MS = 10_000;

export interface DeckSnapshot {
  /** Id of the track loaded on each deck, or null while empty or loading. */
  trackAId: string | null;
  trackBId: string | null;
  /** True if either deck is currently playing. */
  playing: boolean;
}

export interface MixSessionPayload {
  trackAId: string;
  trackBId: string;
  effectUsed: Effect;
  startedAt: string;
  endedAt: string;
}

interface OpenSession {
  trackAId: string;
  trackBId: string;
  startedAt: number;
}

export class MixSessionTracker {
  private open: OpenSession | null = null;

  get active(): boolean {
    return this.open !== null;
  }

  /** Call regularly (the UI tick). Starts a session when the conditions are first met. */
  observe(decks: DeckSnapshot, now: number): void {
    if (this.open) return;
    if (!decks.trackAId || !decks.trackBId || !decks.playing) return;
    this.open = { trackAId: decks.trackAId, trackBId: decks.trackBId, startedAt: now };
  }

  /**
   * True when a session is open but neither deck is playing any more (both paused,
   * or both songs ran out). The caller then ends the session, which also ends its
   * recording; pressing play again starts a new one.
   */
  stopped(decks: DeckSnapshot): boolean {
    return this.open !== null && !decks.playing;
  }

  /**
   * Close the current session. Returns the payload to post, or null when there is
   * nothing worth posting. The session is cleared either way, so a second call
   * (say, pagehide followed by unmount) can never produce a duplicate.
   */
  end(effect: Effect, now: number): MixSessionPayload | null {
    const session = this.open;
    this.open = null;
    if (!session || now - session.startedAt < MIN_SESSION_MS) return null;
    return {
      trackAId: session.trackAId,
      trackBId: session.trackBId,
      effectUsed: effect,
      startedAt: new Date(session.startedAt).toISOString(),
      endedAt: new Date(now).toISOString(),
    };
  }
}
