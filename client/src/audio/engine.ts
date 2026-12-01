import {
  crossfadeGains,
  cutoffToHz,
  PARAM_SMOOTHING_S,
  type ControlState,
} from '../control/types';
import { Deck } from './deck';
import {
  ECHO_DELAY_S,
  echoParams,
  effectPathGains,
  highpassToHz,
  type Effect,
} from './effects';

/**
 * Time constant for crossfading between effect paths, in seconds.
 *
 * Longer than PARAM_SMOOTHING_S on purpose: switching effects swaps whole signal
 * paths, and a 30ms constant (settled within ~150ms) is slow enough that the two
 * paths blend rather than click, but quick enough to feel like a switch.
 */
export const EFFECT_SWITCH_S = 0.03;

/**
 * The audio graph and its single entry point for control.
 *
 *                          /-- lowpass ------------------- lpOut --\
 *   deckA -> gainA -\     /--- highpass ------------------ hpOut ---\
 *                    bus -<                                          >- master -> destination
 *   deckB -> gainB -/     \--- echoDry -----------------\            /
 *                          \-- delay <-> feedback -- echoWet -- echoOut
 *
 * master also feeds `recordTap`, a MediaStream of exactly what the user hears, which
 * MixRecorder turns into the session's recording.
 *
 * One master effect rather than one per deck: the MVP specifies a single effect,
 * and fewer nodes means less to diagnose when latency is the thing under test.
 *
 * All three effect paths run in parallel and all track the control value; only
 * the active path's output gain is open. Switching effects is then just a gain
 * crossfade between paths, which cannot click the way re-wiring nodes would.
 */
export class AudioEngine {
  readonly ctx: AudioContext;
  readonly deckA: Deck;
  readonly deckB: Deck;

  private readonly gainA: GainNode;
  private readonly gainB: GainNode;
  private readonly bus: GainNode;

  private readonly lowpass: BiquadFilterNode;
  private readonly highpass: BiquadFilterNode;
  private readonly echoDry: GainNode;
  private readonly echoDelay: DelayNode;
  private readonly echoFeedback: GainNode;
  private readonly echoWet: GainNode;

  private readonly paths: Record<Effect, GainNode>;
  private readonly master: GainNode;
  private readonly recordTap: MediaStreamAudioDestinationNode;

  private activeEffect: Effect = 'lowpass';

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;

    this.gainA = ctx.createGain();
    this.gainB = ctx.createGain();
    this.bus = ctx.createGain();
    this.gainA.connect(this.bus);
    this.gainB.connect(this.bus);

    // Leave resonance flat. A resonant peak sounds dramatic but adds gain near
    // the cutoff, which would confound loudness comparisons while tuning.
    this.lowpass = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.7, frequency: cutoffToHz(1) });
    this.highpass = new BiquadFilterNode(ctx, { type: 'highpass', Q: 0.7, frequency: highpassToHz(1) });

    const echo = echoParams(1);
    this.echoDry = new GainNode(ctx, { gain: echo.dry });
    this.echoDelay = new DelayNode(ctx, { delayTime: ECHO_DELAY_S, maxDelayTime: 1 });
    this.echoFeedback = new GainNode(ctx, { gain: echo.feedback });
    this.echoWet = new GainNode(ctx, { gain: echo.wet });

    const initial = effectPathGains(this.activeEffect);
    this.paths = {
      lowpass: new GainNode(ctx, { gain: initial.lowpass }),
      highpass: new GainNode(ctx, { gain: initial.highpass }),
      echo: new GainNode(ctx, { gain: initial.echo }),
    };
    this.master = ctx.createGain();

    this.bus.connect(this.lowpass).connect(this.paths.lowpass);
    this.bus.connect(this.highpass).connect(this.paths.highpass);

    this.bus.connect(this.echoDry).connect(this.paths.echo);
    this.bus.connect(this.echoDelay);
    this.echoDelay.connect(this.echoFeedback).connect(this.echoDelay);
    this.echoDelay.connect(this.echoWet).connect(this.paths.echo);

    for (const path of Object.values(this.paths)) path.connect(this.master);
    this.master.connect(ctx.destination);
    this.recordTap = ctx.createMediaStreamDestination();
    this.master.connect(this.recordTap);

    this.deckA = new Deck(ctx, this.gainA);
    this.deckB = new Deck(ctx, this.gainB);
  }

  /**
   * Browsers create an AudioContext in the suspended state and only allow it to
   * start from a user gesture. Without this the app is silent and throws nothing.
   */
  async resume(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /** The master output as a MediaStream, for recording. */
  get recordStream(): MediaStream {
    return this.recordTap.stream;
  }

  get effect(): Effect {
    return this.activeEffect;
  }

  /** Switch the master effect, crossfading path gains so the change cannot click. */
  setEffect(effect: Effect): void {
    if (effect === this.activeEffect) return;
    this.activeEffect = effect;
    const now = this.ctx.currentTime;
    const gains = effectPathGains(effect);
    for (const name of Object.keys(this.paths) as Effect[]) {
      this.paths[name].gain.setTargetAtTime(gains[name], now, EFFECT_SWITCH_S);
    }
  }

  /**
   * The one place control reaches audio. Both the gesture pipeline and the manual
   * sliders call this, which is what keeps the fallback honest.
   */
  apply(state: ControlState): void {
    const now = this.ctx.currentTime;
    const { a, b } = crossfadeGains(state.crossfade);
    const echo = echoParams(state.cutoff);

    // setTargetAtTime, never .value — see PARAM_SMOOTHING_S.
    this.gainA.gain.setTargetAtTime(a, now, PARAM_SMOOTHING_S);
    this.gainB.gain.setTargetAtTime(b, now, PARAM_SMOOTHING_S);
    this.master.gain.setTargetAtTime(state.volume, now, PARAM_SMOOTHING_S);

    // Every path tracks the control value, so whichever one is switched in is
    // already at the right setting and the crossfade is the only change heard.
    this.lowpass.frequency.setTargetAtTime(cutoffToHz(state.cutoff), now, PARAM_SMOOTHING_S);
    this.highpass.frequency.setTargetAtTime(highpassToHz(state.cutoff), now, PARAM_SMOOTHING_S);
    this.echoDry.gain.setTargetAtTime(echo.dry, now, PARAM_SMOOTHING_S);
    this.echoWet.gain.setTargetAtTime(echo.wet, now, PARAM_SMOOTHING_S);
    this.echoFeedback.gain.setTargetAtTime(echo.feedback, now, PARAM_SMOOTHING_S);
  }

  /**
   * Output-side latency in ms, as the browser reports it.
   *
   * baseLatency is the graph's own buffering; outputLatency includes the OS and
   * hardware path. outputLatency is not implemented everywhere, hence the guard.
   */
  get outputLatencyMs(): number {
    const base = this.ctx.baseLatency ?? 0;
    const output = this.ctx.outputLatency ?? 0;
    return (base + output) * 1000;
  }

  async close(): Promise<void> {
    this.deckA.stop();
    this.deckB.stop();
    await this.ctx.close();
  }
}
