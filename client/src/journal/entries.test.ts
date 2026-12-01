import { describe, expect, it } from 'vitest';
import type { MixSession, Track } from '../api';
import { deleteWarning, markInLibrary, recordingOf, trackLabel } from './entries';

const recording: Track = {
  id: 'rec',
  title: 'A × B',
  artist: 'me',
  album: null,
  duration: 300,
  fileUrl: '/uploads/rec.webm',
  artworkUrl: null,
  ownerId: 'u1',
  source: 'mix',
  inLibrary: false,
  mixSessionId: 's1',
};

const session = (id: string, extra: Partial<MixSession> = {}): MixSession => ({
  id,
  userId: 'u1',
  trackAId: 'a',
  trackBId: 'b',
  startedAt: '2026-12-01T10:00:00.000Z',
  endedAt: '2026-12-01T10:05:00.000Z',
  effectUsed: 'lowpass',
  trackA: { title: 'A', artist: 'X', artworkUrl: null },
  trackB: { title: 'B', artist: 'Y', artworkUrl: null },
  ...extra,
});

describe('trackLabel', () => {
  it('shows title and artist', () => {
    expect(trackLabel({ title: 'Clarity', artist: 'Mr Smith', artworkUrl: null })).toBe('Clarity — Mr Smith');
  });

  it('marks deleted tracks with their saved title', () => {
    expect(trackLabel({ title: 'Old Demo', artist: 'me', artworkUrl: null, deleted: true })).toBe(
      'Old Demo — me (deleted)',
    );
  });

  it('copes with a missing summary', () => {
    expect(trackLabel(undefined)).toBe('Unknown track');
  });
});

describe('recordingOf', () => {
  it('is null for entries without one, including from a 1.0 backend', () => {
    expect(recordingOf(session('s'))).toBeNull();
    expect(recordingOf(session('s', { recording: null }))).toBeNull();
    expect(recordingOf(session('s', { recording }))?.id).toBe('rec');
  });
});

describe('markInLibrary', () => {
  it('flags only that entry’s recording, without mutating the input', () => {
    const list = [session('s1', { recording }), session('s2')];
    const next = markInLibrary(list, 's1');
    expect(next[0].recording?.inLibrary).toBe(true);
    expect(next[1]).toBe(list[1]);
    expect(list[0].recording?.inLibrary).toBe(false);
  });
});

describe('deleteWarning', () => {
  it('warns that the recording goes too, and the library copy with it', () => {
    expect(deleteWarning(session('s'))).not.toMatch(/recording/);
    expect(deleteWarning(session('s', { recording }))).toMatch(/recording will be permanently deleted/);
    expect(deleteWarning(session('s', { recording: { ...recording, inLibrary: true } }))).toMatch(
      /including from your library/,
    );
  });
});
