import { describe, expect, it } from 'vitest';
import {
  MIN_RECORDING_MS,
  MixRecorder,
  isWorthKeeping,
  pickMimeType,
  recordingFileName,
  type RecorderLike,
} from './recorder';

class FakeRecorder implements RecorderLike {
  state: RecorderLike['state'] = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  timeslice: number | undefined;
  readonly mimeType: string;
  readonly options: MediaRecorderOptions;

  constructor(mimeType: string, options: MediaRecorderOptions) {
    this.mimeType = mimeType;
    this.options = options;
  }

  start(timeslice?: number) {
    this.state = 'recording';
    this.timeslice = timeslice;
  }

  /** What the browser does every timeslice. */
  emit(text: string) {
    this.ondataavailable?.({ data: new Blob([text]) });
  }

  /** Like the browser: a final chunk, then stop, both asynchronous. */
  stop() {
    this.state = 'inactive';
    queueMicrotask(() => {
      this.emit('|end');
      this.onstop?.();
    });
  }
}

function setup() {
  let clock = 0;
  const made: FakeRecorder[] = [];
  const recorder = new MixRecorder({} as MediaStream, {
    mimeType: 'audio/webm;codecs=opus',
    now: () => clock,
    create: (_stream, options) => {
      const r = new FakeRecorder(options.mimeType ?? '', options);
      made.push(r);
      return r;
    },
  });
  return { recorder, made, advance: (ms: number) => (clock += ms) };
}

describe('MixRecorder', () => {
  it('records chunks into one blob with the elapsed duration', async () => {
    const { recorder, made, advance } = setup();
    recorder.start();
    expect(recorder.recording).toBe(true);
    expect(made[0].options).toMatchObject({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 128_000 });
    expect(made[0].timeslice).toBe(1000);

    made[0].emit('abc');
    advance(12_000);
    const mix = await recorder.stop();

    expect(recorder.recording).toBe(false);
    expect(mix?.durationMs).toBe(12_000);
    expect(mix?.mimeType).toBe('audio/webm;codecs=opus');
    expect(await mix?.blob.text()).toBe('abc|end');
  });

  it('ignores start while already recording', () => {
    const { recorder, made } = setup();
    recorder.start();
    recorder.start();
    expect(made).toHaveLength(1);
  });

  it('returns null when stopped without recording', async () => {
    const { recorder } = setup();
    expect(await recorder.stop()).toBeNull();
  });

  it('can start the next recording before the last one has finished', async () => {
    const { recorder, made } = setup();
    recorder.start();
    made[0].emit('first');
    const first = recorder.stop();
    recorder.start();
    made[1].emit('second');
    expect(await (await first)?.blob.text()).toBe('first|end');
    expect(await (await recorder.stop())?.blob.text()).toBe('second|end');
  });

  it('returns null when the recorder errors', async () => {
    const { recorder, made } = setup();
    recorder.start();
    made[0].stop = function () {
      this.onerror?.();
    };
    expect(await recorder.stop()).toBeNull();
  });
});

describe('isWorthKeeping', () => {
  const mix = (durationMs: number, text = 'x') => ({ blob: new Blob([text]), durationMs, mimeType: 'audio/webm' });

  it(`drops recordings under ${MIN_RECORDING_MS / 1000} seconds, or empty ones`, () => {
    expect(isWorthKeeping(mix(MIN_RECORDING_MS - 1))).toBe(false);
    expect(isWorthKeeping(mix(MIN_RECORDING_MS))).toBe(true);
    expect(isWorthKeeping(mix(60_000, ''))).toBe(false);
    expect(isWorthKeeping(null)).toBe(false);
  });
});

describe('pickMimeType / recordingFileName', () => {
  it('prefers WebM Opus, and falls back to what the browser supports', () => {
    expect(pickMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickMimeType(() => false)).toBeUndefined();
  });

  it('names the file after its format', () => {
    expect(recordingFileName('audio/webm;codecs=opus')).toBe('mix.webm');
    expect(recordingFileName('audio/ogg;codecs=opus')).toBe('mix.ogg');
    expect(recordingFileName('audio/mp4')).toBe('mix.m4a');
  });
});
