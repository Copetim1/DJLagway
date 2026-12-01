import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { deleteMixSession, fetchMixSessions, updateTrack, type MixSession } from '../api';
import { deleteWarning, markInLibrary, recordingOf, trackLabel } from '../journal/entries';

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Session length from started/ended timestamps, as m:ss. Blank if not computable. */
function formatSessionDuration(session: MixSession): string {
  if (!session.endedAt) return '—';
  const start = new Date(session.startedAt).getTime();
  const end = new Date(session.endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return '—';
  const secs = Math.round((end - start) / 1000);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

const SECONDARY_BUTTON =
  'rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-neutral-50';

/**
 * Play / pause only: no progress bar or seeking. The <audio> element has no controls,
 * so it renders nothing; the button drives it and follows its play/pause events.
 */
function RecordingPlayer({ src, title }: { src: string; title: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  }

  return (
    <>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        onPlay={(e) => {
          // One recording at a time: starting this one pauses any other.
          for (const other of document.querySelectorAll('audio')) {
            if (other !== e.currentTarget) other.pause();
          }
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-pressed={playing}
        aria-label={`${playing ? 'Pause' : 'Play'} recording: ${title}`}
        className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700"
      >
        <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
        {playing ? 'Pause' : 'Play recording'}
      </button>
    </>
  );
}

export function Journal() {
  const { token } = useAuth();
  const [sessions, setSessions] = useState<MixSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  /** Id of the entry whose delete confirmation is open, if any. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    fetchMixSessions(token)
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load mix history');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  /** Apply a change straight away; put the old list back if the server says no. */
  async function optimistic(next: MixSession[], request: () => Promise<unknown>, failure: string) {
    const previous = sessions;
    setActionError('');
    setSessions(next);
    try {
      await request();
    } catch (err) {
      setSessions(previous);
      setActionError(err instanceof Error ? err.message : failure);
    }
  }

  async function addToLibrary(session: MixSession) {
    const recording = recordingOf(session);
    if (!token || !recording) return;
    await optimistic(
      markInLibrary(sessions, session.id),
      () => updateTrack(token, recording.id, { inLibrary: true }),
      'Failed to add to library',
    );
  }

  async function deleteEntry(session: MixSession) {
    if (!token) return;
    setConfirmingId(null);
    await optimistic(
      sessions.filter((s) => s.id !== session.id),
      () => deleteMixSession(token, session.id),
      'Failed to delete journal entry',
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-semibold">Journal</h1>

      {actionError && <p className="mb-4 text-sm text-red-700">{actionError}</p>}

      {loading ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : sessions.length === 0 ? (
        <p className="text-sm text-neutral-500">No mix sessions logged yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sessions.map((session) => {
            const recording = recordingOf(session);
            const confirming = confirmingId === session.id;
            return (
              <li key={session.id} className="rounded-lg border border-neutral-200 p-4">
                <div className="mb-2 flex items-baseline justify-between gap-4">
                  <span className="text-sm text-neutral-500">{formatDate(session.startedAt)}</span>
                  <span className="tnum text-sm text-neutral-500">{formatSessionDuration(session)}</span>
                </div>
                <p className="font-medium">{trackLabel(session.trackA)}</p>
                <p className="font-medium">{trackLabel(session.trackB)}</p>
                {session.effectUsed && (
                  <span className="mt-2 inline-block rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                    {session.effectUsed}
                  </span>
                )}

                {confirming ? (
                  <div
                    role="alertdialog"
                    aria-label="Delete journal entry"
                    className="mt-3 flex flex-col gap-3 rounded-md border border-red-200 bg-red-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <p className="text-sm text-red-900">{deleteWarning(session)}</p>
                    <div className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => setConfirmingId(null)} autoFocus className={SECONDARY_BUTTON}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteEntry(session)}
                        className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {recording && <RecordingPlayer src={recording.fileUrl} title={recording.title} />}
                    <span className="flex-1" />
                    {recording &&
                      (recording.inLibrary ? (
                        <span className="inline-flex items-center rounded-md bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800">
                          In library
                        </span>
                      ) : (
                        <button type="button" onClick={() => void addToLibrary(session)} className={SECONDARY_BUTTON}>
                          Add to library
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={() => setConfirmingId(session.id)}
                      className={`${SECONDARY_BUTTON} text-red-700 hover:bg-red-50`}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
