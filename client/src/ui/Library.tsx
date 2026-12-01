import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { deleteTrack, fetchTracks, updateTrack, uploadTrack, type Track, type TrackSource } from '../api';
import { SOURCE_LABEL, TITLE_MAX, canRename, cleanTitle, sortTracks, trackSource } from '../library/tracks';

// Backend accepts MP3/WAV only (see src/lib/uploads.ts), so match that here.
const ACCEPTED_EXTENSIONS = ['.mp3', '.wav'];

/** Accept anything the browser tags as audio, plus a known audio extension as a fallback. */
function isAudioFile(file: File): boolean {
  if (file.type.startsWith('audio/')) return true;
  const name = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

const formatDuration = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const TAG_STYLE: Record<TrackSource, string> = {
  upload: 'bg-sky-100 text-sky-800',
  mix: 'bg-violet-100 text-violet-800',
  starter: 'bg-neutral-100 text-neutral-600',
};

const SECONDARY_BUTTON =
  'shrink-0 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-neutral-50';

/** Which inline panel is open under a track, if any. */
type Panel = { id: string; kind: 'rename' | 'delete' } | null;

export function Library() {
  const { token } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);

  const [panel, setPanel] = useState<Panel>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError('');
    try {
      setTracks(sortTracks(await fetchTracks(token)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load tracks');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  function onPickFile(selected: File | null) {
    setUploadError('');
    if (selected && !isAudioFile(selected)) {
      setFile(null);
      setUploadError(`"${selected.name}" is not an audio file. Use ${ACCEPTED_EXTENSIONS.join(', ')}.`);
      return;
    }
    setFile(selected);
    if (selected && !title) setTitle(selected.name.replace(/\.[^.]+$/, ''));
  }

  async function handleUpload() {
    if (!token || !file) return;
    setUploadError('');
    setProgress(0);
    try {
      await uploadTrack(token, file, { title: title.trim() || undefined, artist: artist.trim() || undefined }, setProgress);
      // Reset the form and refresh the list.
      setFile(null);
      setTitle('');
      setArtist('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      await load();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setProgress(null);
    }
  }

  /** Apply a change straight away; put the old list back if the server says no. */
  async function optimistic(next: (list: Track[]) => Track[], request: () => Promise<unknown>, failure: string) {
    const previous = tracks;
    setActionError('');
    setTracks((list) => sortTracks(next(list)));
    try {
      await request();
    } catch (err) {
      setTracks(previous);
      setActionError(err instanceof Error ? err.message : failure);
    }
  }

  function startRename(track: Track) {
    setDraftTitle(track.title);
    setPanel({ id: track.id, kind: 'rename' });
  }

  async function saveRename(track: Track) {
    if (!token) return;
    const next = cleanTitle(draftTitle);
    if (!next) return;
    setPanel(null);
    if (next === track.title) return;
    await optimistic(
      (list) => list.map((t) => (t.id === track.id ? { ...t, title: next } : t)),
      () => updateTrack(token, track.id, { title: next }),
      'Failed to rename track',
    );
  }

  async function handleDelete(track: Track) {
    if (!token) return;
    setPanel(null);
    await optimistic(
      (list) => list.filter((t) => t.id !== track.id),
      () => deleteTrack(token, track.id),
      'Failed to delete track',
    );
  }

  async function removeFromLibrary(track: Track) {
    if (!token) return;
    setPanel(null);
    await optimistic(
      (list) => list.filter((t) => t.id !== track.id),
      () => updateTrack(token, track.id, { inLibrary: false }),
      'Failed to remove from library',
    );
  }

  const uploading = progress !== null;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-semibold">Library</h1>

      {/* Upload form */}
      <section className="mb-8 flex flex-col gap-3 rounded-lg border border-neutral-200 p-4">
        <h2 className="font-medium">Upload a track</h2>

        <div className="flex flex-wrap items-center gap-3">
          {/* The native input stays focusable (sr-only) so keyboard and screen-reader users
              get the real file picker; the label is what everyone sees and clicks. */}
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept=".mp3,.wav,audio/mpeg,audio/wav"
            onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
            disabled={uploading}
            className="peer sr-only"
          />
          <label
            htmlFor={fileInputId}
            className="cursor-pointer rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500 active:bg-indigo-700 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
          >
            Choose file
          </label>
          <span className="min-w-0 truncate text-sm text-neutral-600">
            {file ? file.name : 'MP3 or WAV, up to 20 MB'}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block text-neutral-600">Title</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-neutral-600">Artist</span>
            <input
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </label>
        </div>

        {uploadError && <p className="text-sm text-red-700">{uploadError}</p>}

        {uploading && (
          <div className="h-2 w-full overflow-hidden rounded bg-neutral-200">
            <div
              className="h-full bg-neutral-900 transition-[width] duration-150"
              style={{ width: `${Math.round((progress ?? 0) * 100)}%` }}
            />
          </div>
        )}

        <button
          type="button"
          onClick={handleUpload}
          disabled={!file || uploading}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-40"
        >
          {uploading ? `Uploading… ${Math.round((progress ?? 0) * 100)}%` : 'Upload'}
        </button>
      </section>

      {actionError && <p className="mb-4 text-sm text-red-700">{actionError}</p>}

      {/* Track list */}
      {loading ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : loadError ? (
        <p className="text-sm text-red-700">{loadError}</p>
      ) : tracks.length === 0 ? (
        <p className="text-sm text-neutral-500">No tracks yet. Upload one above.</p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
          {tracks.map((track) => {
            const source = trackSource(track);
            const renaming = panel?.id === track.id && panel.kind === 'rename';
            const confirmingDelete = panel?.id === track.id && panel.kind === 'delete';
            const draftValid = cleanTitle(draftTitle) !== null;
            return (
              <li key={track.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    {renaming ? (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveRename(track);
                        }}
                      >
                        <input
                          type="text"
                          aria-label={`New title for ${track.title}`}
                          value={draftTitle}
                          maxLength={TITLE_MAX}
                          autoFocus
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setPanel(null);
                          }}
                          className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1 text-sm font-medium"
                        />
                        <button
                          type="submit"
                          disabled={!draftValid}
                          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-40"
                        >
                          Save
                        </button>
                        <button type="button" onClick={() => setPanel(null)} className={SECONDARY_BUTTON}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <p className="flex items-center gap-2">
                        <span className="truncate font-medium">{track.title}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${TAG_STYLE[source]}`}>
                          {SOURCE_LABEL[source]}
                        </span>
                      </p>
                    )}
                    <p className="truncate text-sm text-neutral-500">
                      {track.artist}
                      {track.duration ? ` · ${formatDuration(track.duration)}` : ''}
                    </p>
                  </div>

                  {!renaming && !confirmingDelete && (
                    <div className="flex shrink-0 flex-wrap justify-end gap-2">
                      {canRename(track) && (
                        <button type="button" onClick={() => startRename(track)} className={SECONDARY_BUTTON}>
                          Rename
                        </button>
                      )}
                      {source === 'upload' && (
                        <button
                          type="button"
                          onClick={() => setPanel({ id: track.id, kind: 'delete' })}
                          className={`${SECONDARY_BUTTON} text-red-700 hover:bg-red-50`}
                        >
                          Delete
                        </button>
                      )}
                      {source === 'mix' && (
                        <button
                          type="button"
                          onClick={() => void removeFromLibrary(track)}
                          title="It stays in your journal, where you can add it back."
                          className={SECONDARY_BUTTON}
                        >
                          Remove from library
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {confirmingDelete && (
                  <div
                    role="alertdialog"
                    aria-label={`Delete ${track.title}`}
                    className="mt-3 flex flex-col gap-3 rounded-md border border-red-200 bg-red-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <p className="text-sm text-red-900">
                      Permanently delete this track? This can't be undone. Journal entries that
                      used it, and their recordings, are deleted too.
                    </p>
                    <div className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => setPanel(null)} autoFocus className={SECONDARY_BUTTON}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(track)}
                        className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800"
                      >
                        Delete
                      </button>
                    </div>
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
