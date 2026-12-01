import { describe, expect, it } from 'vitest';
import { Deck } from './deck';

/**
 * Just enough of AudioContext for Deck: a settable clock, buffers that carry a
 * label, and sources that record start/stop. Decodes resolve when the test says.
 */
class FakeSource {
  buffer: { label: string; duration: number } | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  connect() {}
  disconnect() {}
  start(_when: number, offset: number) {
    this.startedAt = offset;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeContext {
  currentTime = 0;
  sources: FakeSource[] = [];
  private pending: ((v: unknown) => void)[] = [];

  createBufferSource() {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }

  /** The "bytes" are just a label; resolve later with finishDecode(). */
  decodeAudioData(bytes: ArrayBuffer) {
    const label = new TextDecoder().decode(bytes);
    return new Promise((resolve) => {
      this.pending.push(() => resolve({ label, duration: 100 }));
    });
  }

  finishDecode(index = 0) {
    this.pending.splice(index, 1)[0](undefined);
  }

  get playing() {
    return this.sources.filter((s) => s.startedAt !== null && !s.stopped);
  }
}

const bytes = (label: string) => new TextEncoder().encode(label).buffer as ArrayBuffer;
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const ctx = new FakeContext();
  const deck = new Deck(ctx as unknown as AudioContext, {} as GainNode);
  return { ctx, deck };
}

async function loadNow(ctx: FakeContext, deck: Deck, label: string) {
  const p = deck.load(bytes(label), label);
  await flush();
  ctx.finishDecode();
  return p;
}

describe('Deck.load', () => {
  it('cues a track at the start without playing it', async () => {
    const { ctx, deck } = setup();
    expect(await loadNow(ctx, deck, 'one')).toBe(true);
    expect(deck.info).toMatchObject({ name: 'one', playing: false, position: 0, loaded: true });
    expect(ctx.playing).toHaveLength(0);
  });

  it('switches a playing deck to the new song, from the beginning', async () => {
    const { ctx, deck } = setup();
    await loadNow(ctx, deck, 'one');
    deck.play();
    ctx.currentTime = 42; // mid-song
    const oldSource = ctx.playing[0];

    await loadNow(ctx, deck, 'two');

    expect(oldSource.stopped).toBe(true);
    expect(ctx.playing).toHaveLength(1);
    expect(ctx.playing[0].buffer?.label).toBe('two');
    expect(ctx.playing[0].startedAt).toBe(0);
    expect(deck.info).toMatchObject({ name: 'two', playing: true, position: 0 });
  });

  it('keeps the old song playing until the new one is decoded', async () => {
    const { ctx, deck } = setup();
    await loadNow(ctx, deck, 'one');
    deck.play();

    const p = deck.load(bytes('two'), 'two');
    await flush();
    expect(ctx.playing[0].buffer?.label).toBe('one');
    expect(deck.info.name).toBe('one');

    ctx.finishDecode();
    await p;
    expect(ctx.playing[0].buffer?.label).toBe('two');
  });

  it('starts a paused deck\'s new song at 0:00, still paused', async () => {
    const { ctx, deck } = setup();
    await loadNow(ctx, deck, 'one');
    deck.play();
    ctx.currentTime = 30;
    deck.pause();
    expect(deck.info.position).toBe(30);

    await loadNow(ctx, deck, 'two');
    expect(deck.info).toMatchObject({ name: 'two', playing: false, position: 0 });
    deck.play();
    expect(ctx.playing[0].startedAt).toBe(0);
  });

  it('ignores a slow decode that a newer load has superseded', async () => {
    const { ctx, deck } = setup();
    const first = deck.load(bytes('slow'), 'slow');
    const second = deck.load(bytes('fast'), 'fast');
    await flush();
    ctx.finishDecode(1); // 'fast' finishes first
    expect(await second).toBe(true);
    ctx.finishDecode(0);
    expect(await first).toBe(false);
    expect(deck.info.name).toBe('fast');
  });

  it('leaves the current song alone when decoding fails', async () => {
    const { ctx, deck } = setup();
    await loadNow(ctx, deck, 'one');
    deck.play();
    ctx.decodeAudioData = () => Promise.reject(new Error('bad file'));
    await expect(deck.load(bytes('broken'), 'broken')).rejects.toThrow('bad file');
    expect(deck.info).toMatchObject({ name: 'one', playing: true });
  });
});
