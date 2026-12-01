// Requests use relative paths; Vite's dev proxy forwards them to the backend
// (see vite.config.ts, which reads VITE_API_URL).

// Every request and response shape comes from the API contract, contract/openapi.yaml.
// contract.gen.ts is generated from it (`npm run contract:types` at the repo root), so a
// contract change that breaks this client fails `npm run typecheck`. Don't edit the types
// here; change the contract.
import type { components } from './contract.gen';

type Schemas = components['schemas'];

export type Role = Schemas['Role'];
export type Effect = Schemas['Effect'];
export type Track = Schemas['Track'];
export type TrackSource = Schemas['TrackSource'];
export type TrackUpdate = Schemas['TrackUpdate'];

/** Kept as an alias so existing deck code (DeckPanel, DjSpike) still compiles. */
export type StarterTrack = Track;

export type User = Schemas['User'] & Partial<Pick<Schemas['UserWithCreatedAt'], 'createdAt'>>;
export type LoginResponse = Schemas['LoginResponse'];
export type RegisterResponse = Schemas['RegisterResponse'];
export type MixSessionTrack = Schemas['MixSessionTrack'];
export type MixSession = Schemas['MixSessionWithTracks'];
export type NewMixSession = Schemas['MixSessionCreate'];
/** What POST /mix-sessions returns: a session without the track summaries. */
export type LoggedMixSession = Schemas['MixSession'];
export type UserSettings = Schemas['UserSettings'];
export type SettingsUpdate = Schemas['UserSettingsUpdate'];
export type ApiError = Schemas['Error'];

const authHeader = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Pull a human-readable message out of an error response, falling back to the status. */
async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string') return data.error;
  } catch {
    // no JSON body
  }
  return `${fallback} (${res.status})`;
}

// ---- Tracks -------------------------------------------------------------

/** The starter library only. Public, no login needed. */
export async function fetchStarterTracks(): Promise<Track[]> {
  const res = await fetch('/tracks/starter');
  if (!res.ok) throw new Error(`GET /tracks/starter failed: ${res.status}`);
  return res.json();
}

/** Starter library + the logged-in user's own uploads. */
export async function fetchTracks(token: string): Promise<Track[]> {
  const res = await fetch('/tracks', { headers: authHeader(token) });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to load tracks'));
  return res.json();
}

export async function fetchTrackAudio(track: Track): Promise<ArrayBuffer> {
  const res = await fetch(track.fileUrl);
  if (!res.ok) throw new Error(`Audio download failed: ${res.status}`);
  return res.arrayBuffer();
}

export type UploadFields = Omit<Schemas['TrackUploadForm'], 'file'>;

/**
 * Upload a track with progress (POST /tracks in the contract). fetch() can't report
 * upload progress, so this uses XMLHttpRequest.
 */
export function uploadTrack(
  token: string,
  file: File,
  fields: UploadFields = {},
  onProgress?: (fraction: number) => void,
): Promise<Track> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    if (fields.title) form.append('title', fields.title);
    if (fields.artist) form.append('artist', fields.artist);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/tracks');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress(e.loaded / e.total);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Upload succeeded but the response was not valid JSON'));
        }
        return;
      }
      let message = `Upload failed (${xhr.status})`;
      try {
        const data = JSON.parse(xhr.responseText);
        if (data && typeof data.error === 'string') message = data.error;
      } catch {
        // keep the status-based message
      }
      reject(new Error(message));
    };

    xhr.onerror = () => reject(new Error('Could not reach the server during upload'));
    xhr.send(form);
  });
}

/** PATCH /tracks/{id}: rename an upload or mix, or add a mix to / remove it from the library. */
export async function updateTrack(token: string, id: string, patch: TrackUpdate): Promise<Track> {
  const res = await fetch(`/tracks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...authHeader(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to update track'));
  return res.json();
}

export interface RecordingUpload {
  file: Blob;
  /** Sent as the multipart file name; its extension tells the server the format. */
  fileName: string;
  mixSessionId: string;
  /** Whole seconds. MediaRecorder files often carry no duration, so the client sends it. */
  duration: number;
}

/** POST /tracks/recording: attach a mix recording to its journal entry. */
export async function uploadRecording(token: string, upload: RecordingUpload): Promise<Track> {
  const form = new FormData();
  form.append('mixSessionId', upload.mixSessionId);
  form.append('duration', String(Math.max(1, Math.round(upload.duration))));
  form.append('file', upload.file, upload.fileName);
  const res = await fetch('/tracks/recording', { method: 'POST', headers: authHeader(token), body: form });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to save the recording'));
  return res.json();
}

/** DELETE /tracks/{id}. Starter tracks are a 403. */
export async function deleteTrack(token: string, id: string): Promise<void> {
  const res = await fetch(`/tracks/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader(token) });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to delete track'));
}

// ---- Mix sessions -------------------------------------------------------

export async function fetchMixSessions(token: string): Promise<MixSession[]> {
  const res = await fetch('/mix-sessions', { headers: authHeader(token) });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to load mix history'));
  return res.json();
}

/**
 * POST /mix-sessions. Pass keepalive when the page is going away (pagehide):
 * the browser then finishes the request even after the document is gone.
 */
export async function postMixSession(
  token: string,
  session: NewMixSession,
  { keepalive = false }: { keepalive?: boolean } = {},
): Promise<LoggedMixSession> {
  const res = await fetch('/mix-sessions', {
    method: 'POST',
    headers: { ...authHeader(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(session),
    keepalive,
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to save mix session'));
  return res.json();
}

/** DELETE /mix-sessions/{id}. Also deletes the session's recording, permanently. */
export async function deleteMixSession(token: string, id: string): Promise<void> {
  const res = await fetch(`/mix-sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeader(token),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to delete journal entry'));
}

// ---- Auth / profile -----------------------------------------------------

export async function fetchMe(token: string): Promise<User> {
  const res = await fetch('/auth/me', { headers: authHeader(token) });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to load profile'));
  return res.json();
}

/** PATCH /auth/role -> { user, token }. Caller must store the new token. */
export async function switchRole(token: string, role: Role): Promise<{ user: User; token: string }> {
  const res = await fetch('/auth/role', {
    method: 'PATCH',
    headers: { ...authHeader(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to switch role'));
  return res.json();
}

// ---- Settings -----------------------------------------------------------

export async function fetchSettings(token: string): Promise<UserSettings> {
  const res = await fetch('/settings', { headers: authHeader(token) });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to load settings'));
  return res.json();
}

export async function updateSettings(
  token: string,
  patch: SettingsUpdate,
  { keepalive = false }: { keepalive?: boolean } = {},
): Promise<UserSettings> {
  const res = await fetch('/settings', {
    method: 'PUT',
    headers: { ...authHeader(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    keepalive,
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to save settings'));
  return res.json();
}
