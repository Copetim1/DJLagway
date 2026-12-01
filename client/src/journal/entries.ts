import type { MixSession, MixSessionTrack, Track } from '../api';

/** "Title — Artist", with "(deleted)" when the track has since been deleted. */
export function trackLabel(track: MixSessionTrack | null | undefined): string {
  if (!track) return 'Unknown track';
  const label = `${track.title} — ${track.artist}`;
  return track.deleted ? `${label} (deleted)` : label;
}

/** The entry's recording, or null. A 1.0 backend never sends one. */
export const recordingOf = (session: MixSession): Track | null => session.recording ?? null;

/** Mark an entry's recording as added to the library, returning a new list. */
export function markInLibrary(sessions: readonly MixSession[], sessionId: string): MixSession[] {
  return sessions.map((s) =>
    s.id === sessionId && s.recording ? { ...s, recording: { ...s.recording, inLibrary: true } } : s,
  );
}

/** The confirmation text for deleting an entry: louder when a recording goes with it. */
export function deleteWarning(session: MixSession): string {
  const recording = recordingOf(session);
  if (!recording) return 'Delete this journal entry? This can’t be undone.';
  return recording.inLibrary
    ? 'Delete this journal entry? Its recording will be permanently deleted too, including from your library. This can’t be undone.'
    : 'Delete this journal entry? Its recording will be permanently deleted too. This can’t be undone.';
}
