import { describe, expect, it } from 'vitest';
import { MIN_SESSION_MS, MixSessionTracker } from './mixSession';

const both = { trackAId: 'a', trackBId: 'b', playing: true };

describe('MixSessionTracker', () => {
  it('does not start until both decks are loaded and audio plays', () => {
    const t = new MixSessionTracker();
    t.observe({ trackAId: 'a', trackBId: null, playing: true }, 0);
    expect(t.active).toBe(false);
    t.observe({ trackAId: 'a', trackBId: 'b', playing: false }, 0);
    expect(t.active).toBe(false);
    t.observe(both, 0);
    expect(t.active).toBe(true);
  });

  it('reports stopped once a running session has nothing playing', () => {
    const t = new MixSessionTracker();
    const silent = { ...both, playing: false };
    expect(t.stopped(silent)).toBe(false); // no session yet
    t.observe(both, 0);
    expect(t.stopped(both)).toBe(false);
    expect(t.stopped(silent)).toBe(true);
    t.end('lowpass', MIN_SESSION_MS);
    expect(t.stopped(silent)).toBe(false);
  });

  it('keeps the first start time while the session runs', () => {
    const t = new MixSessionTracker();
    t.observe(both, 1_000);
    t.observe({ ...both, playing: false }, 5_000);
    t.observe(both, 9_000);
    const payload = t.end('lowpass', 1_000 + MIN_SESSION_MS);
    expect(payload?.startedAt).toBe(new Date(1_000).toISOString());
    expect(payload?.endedAt).toBe(new Date(1_000 + MIN_SESSION_MS).toISOString());
  });

  it('returns the full payload for a session long enough to keep', () => {
    const t = new MixSessionTracker();
    t.observe(both, 0);
    expect(t.end('echo', 60_000)).toEqual({
      trackAId: 'a',
      trackBId: 'b',
      effectUsed: 'echo',
      startedAt: new Date(0).toISOString(),
      endedAt: new Date(60_000).toISOString(),
    });
  });

  it('drops sessions shorter than the minimum', () => {
    const t = new MixSessionTracker();
    t.observe(both, 0);
    expect(t.end('lowpass', MIN_SESSION_MS - 1)).toBeNull();
    expect(t.active).toBe(false);
  });

  it('never yields the same session twice', () => {
    const t = new MixSessionTracker();
    t.observe(both, 0);
    expect(t.end('lowpass', 20_000)).not.toBeNull();
    expect(t.end('lowpass', 30_000)).toBeNull();
  });

  it('returns null when no session is open', () => {
    expect(new MixSessionTracker().end('lowpass', 99_999)).toBeNull();
  });

  it('starts a fresh session after one ends', () => {
    const t = new MixSessionTracker();
    t.observe(both, 0);
    t.end('lowpass', 20_000);
    t.observe({ trackAId: 'c', trackBId: 'b', playing: true }, 25_000);
    expect(t.end('lowpass', 40_000)?.trackAId).toBe('c');
  });
});
