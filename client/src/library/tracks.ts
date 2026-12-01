import type { Track, TrackSource } from '../api';

/**
 * Where a track came from. Contract 1.1 adds `source`; until the backend sends it,
 * `ownerId` tells starter tracks (null) from the user's own uploads.
 */
export function trackSource(track: Track): TrackSource {
  return track.source ?? (track.ownerId ? 'upload' : 'starter');
}

/** The tag shown on each track, and the heading of its group in the deck dropdowns. */
export const SOURCE_LABEL: Record<TrackSource, string> = {
  upload: 'Uploaded',
  mix: 'Mix',
  starter: 'Starter',
};

/** Group order: the user's own tracks first, then the shared starter library. */
export const SOURCE_ORDER: readonly TrackSource[] = ['upload', 'mix', 'starter'];

/** Only the user's own tracks can be renamed. Starter tracks are read-only. */
export const canRename = (track: Track): boolean => trackSource(track) !== 'starter';

const byTitle = (a: Track, b: Track) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) ||
  a.id.localeCompare(b.id);

/**
 * The library's order, which the deck dropdowns share: grouped by SOURCE_ORDER,
 * then by title A to Z. Returns a new array.
 */
export function sortTracks(tracks: readonly Track[]): Track[] {
  return [...tracks].sort(
    (a, b) => SOURCE_ORDER.indexOf(trackSource(a)) - SOURCE_ORDER.indexOf(trackSource(b)) || byTitle(a, b),
  );
}

/** sortTracks, split into the non-empty groups, in order. */
export function groupTracks(tracks: readonly Track[]): { source: TrackSource; tracks: Track[] }[] {
  const sorted = sortTracks(tracks);
  return SOURCE_ORDER.map((source) => ({
    source,
    tracks: sorted.filter((t) => trackSource(t) === source),
  })).filter((group) => group.tracks.length > 0);
}

export const TITLE_MAX = 200;

/** A rename the server would accept: trimmed, 1 to 200 characters. Null if invalid. */
export function cleanTitle(input: string): string | null {
  const title = input.trim();
  return title.length > 0 && title.length <= TITLE_MAX ? title : null;
}
