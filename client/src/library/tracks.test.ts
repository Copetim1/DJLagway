import { describe, expect, it } from 'vitest';
import type { Track } from '../api';
import { canRename, cleanTitle, groupTracks, sortTracks, trackSource } from './tracks';

const track = (id: string, title: string, extra: Partial<Track> = {}): Track => ({
  id,
  title,
  artist: 'x',
  album: null,
  duration: 60,
  fileUrl: `/f/${id}`,
  artworkUrl: null,
  ownerId: null,
  ...extra,
});

const starter = (id: string, title: string) => track(id, title, { source: 'starter' });
const upload = (id: string, title: string) => track(id, title, { source: 'upload', ownerId: 'u1' });
const mix = (id: string, title: string) => track(id, title, { source: 'mix', ownerId: 'u1' });

describe('trackSource', () => {
  it('uses source when the backend sends it', () => {
    expect(trackSource(mix('m', 'M'))).toBe('mix');
  });

  it('falls back to ownerId for a 1.0 backend', () => {
    expect(trackSource(track('s', 'S'))).toBe('starter');
    expect(trackSource(track('u', 'U', { ownerId: 'u1' }))).toBe('upload');
  });
});

describe('sortTracks', () => {
  it('puts uploads, then mixes, then starter tracks, each A to Z', () => {
    const sorted = sortTracks([
      starter('s2', 'beta'),
      mix('m1', 'Zed'),
      upload('u2', 'Bravo'),
      starter('s1', 'Alpha'),
      upload('u1', 'alpha'),
      mix('m2', 'Echo'),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(['u1', 'u2', 'm2', 'm1', 's1', 's2']);
  });

  it('orders numbers naturally', () => {
    const sorted = sortTracks([starter('a', 'Pt. 10'), starter('b', 'Pt. 2')]);
    expect(sorted.map((t) => t.title)).toEqual(['Pt. 2', 'Pt. 10']);
  });

  it('does not modify its input', () => {
    const input = [starter('b', 'B'), starter('a', 'A')];
    sortTracks(input);
    expect(input.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('groupTracks', () => {
  it('splits sorted tracks into non-empty groups', () => {
    const groups = groupTracks([starter('s', 'S'), upload('u', 'U')]);
    expect(groups.map((g) => [g.source, g.tracks.map((t) => t.id)])).toEqual([
      ['upload', ['u']],
      ['starter', ['s']],
    ]);
  });
});

describe('canRename', () => {
  it('allows uploads and mixes, never starter tracks', () => {
    expect(canRename(upload('u', 'U'))).toBe(true);
    expect(canRename(mix('m', 'M'))).toBe(true);
    expect(canRename(starter('s', 'S'))).toBe(false);
  });
});

describe('cleanTitle', () => {
  it('trims, and rejects empty or over-long titles', () => {
    expect(cleanTitle('  Friday warm-up ')).toBe('Friday warm-up');
    expect(cleanTitle('   ')).toBeNull();
    expect(cleanTitle('x'.repeat(200))).toHaveLength(200);
    expect(cleanTitle('x'.repeat(201))).toBeNull();
  });
});
