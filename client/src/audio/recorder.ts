/**
 * Records the engine's master output (after crossfade, volume and effect) with
 * MediaRecorder. AudioEngine taps its master gain into a MediaStreamAudioDestinationNode;
 * this turns that stream into a file.
 *
 * MediaRecorder and the clock are injected so the start/stop rules can be unit-tested.
 */

/** Recordings shorter than this are dropped rather than uploaded. */
export const MIN_RECORDING_MS = 5_000;

/** Opus at 128 kbps: about 1 MB a minute, well under the server's 100 MB limit. */
export const RECORDING_BITS_PER_SECOND = 128_000;

/** Ask for chunks this often, so a recording survives the page going away mid-mix. */
const TIMESLICE_MS = 1_000;

/** Best first. Chrome and Firefox record WebM/Ogg Opus; Safari records MP4. */
const MIME_PREFERENCE = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];

export function pickMimeType(isTypeSupported: (type: string) => boolean): string | undefined {
  return MIME_PREFERENCE.find((type) => isTypeSupported(type));
}

/** A file name whose extension matches the recording's format, for the upload. */
export function recordingFileName(mimeType: string): string {
  const base = mimeType.split(';')[0].trim();
  const ext = base === 'audio/ogg' ? 'ogg' : base === 'audio/mp4' ? 'm4a' : 'webm';
  return `mix.${ext}`;
}

export interface RecordedMix {
  blob: Blob;
  durationMs: number;
  mimeType: string;
}

export const isWorthKeeping = (mix: RecordedMix | null): mix is RecordedMix =>
  mix !== null && mix.durationMs >= MIN_RECORDING_MS && mix.blob.size > 0;

/** The part of MediaRecorder this uses. */
export interface RecorderLike {
  readonly state: 'inactive' | 'recording' | 'paused';
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export type RecorderFactory = (stream: MediaStream, options: MediaRecorderOptions) => RecorderLike;

export const browserRecorderFactory: RecorderFactory = (stream, options) =>
  new MediaRecorder(stream, options) as unknown as RecorderLike;

/** True when this browser can record at all. */
export const canRecord = (): boolean =>
  typeof MediaRecorder !== 'undefined' && pickMimeType((t) => MediaRecorder.isTypeSupported(t)) !== undefined;

interface Options {
  create?: RecorderFactory;
  now?: () => number;
  /** Defaults to the best type MediaRecorder supports. */
  mimeType?: string;
}

export class MixRecorder {
  private recorder: RecorderLike | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private readonly create: RecorderFactory;
  private readonly now: () => number;
  private readonly mimeType: string | undefined;
  private readonly stream: MediaStream;

  constructor(
    stream: MediaStream,
    { create = browserRecorderFactory, now = () => performance.now(), mimeType }: Options = {},
  ) {
    this.stream = stream;
    this.create = create;
    this.now = now;
    this.mimeType =
      mimeType ??
      (typeof MediaRecorder === 'undefined'
        ? undefined
        : pickMimeType((t) => MediaRecorder.isTypeSupported(t)));
  }

  get recording(): boolean {
    return this.recorder !== null;
  }

  /** Start a new recording. Does nothing if one is already running. */
  start(): void {
    if (this.recorder) return;
    const chunks: Blob[] = [];
    const recorder = this.create(this.stream, {
      ...(this.mimeType ? { mimeType: this.mimeType } : {}),
      audioBitsPerSecond: RECORDING_BITS_PER_SECOND,
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.start(TIMESLICE_MS);
    this.recorder = recorder;
    this.chunks = chunks;
    this.startedAt = this.now();
  }

  /**
   * Stop and hand back what was recorded, or null if nothing was running or nothing
   * came out. Synchronous as far as `recording` is concerned, so start() can begin the
   * next recording straight away; the file itself arrives when MediaRecorder finishes.
   */
  stop(): Promise<RecordedMix | null> {
    const recorder = this.recorder;
    if (!recorder) return Promise.resolve(null);
    this.recorder = null;
    const chunks = this.chunks;
    const durationMs = this.now() - this.startedAt;

    return new Promise((resolve) => {
      const finish = () => {
        if (chunks.length === 0) return resolve(null);
        const mimeType = recorder.mimeType || this.mimeType || 'audio/webm';
        resolve({ blob: new Blob(chunks, { type: mimeType }), durationMs, mimeType });
      };
      // The last dataavailable fires before stop, so every chunk is in by then.
      recorder.onstop = finish;
      recorder.onerror = () => resolve(null);
      if (recorder.state === 'inactive') finish();
      else recorder.stop();
    });
  }
}
