import { describe, expect, it } from 'vitest';
import {
  ECHO_MAX_FEEDBACK,
  EFFECTS,
  HIGHPASS_CLOSED_HZ,
  HIGHPASS_OPEN_HZ,
  echoParams,
  effectPathGains,
  effectReadout,
  highpassToHz,
  isEffect,
} from './effects';

describe('highpassToHz', () => {
  it('is open (transparent) at 1 and heavily filtered at 0', () => {
    expect(highpassToHz(1)).toBeCloseTo(HIGHPASS_OPEN_HZ);
    expect(highpassToHz(0)).toBeCloseTo(HIGHPASS_CLOSED_HZ);
  });

  it('is log-scaled: the midpoint is the geometric mean', () => {
    expect(highpassToHz(0.5)).toBeCloseTo(Math.sqrt(HIGHPASS_OPEN_HZ * HIGHPASS_CLOSED_HZ));
  });

  it('falls monotonically as the hand opens', () => {
    let prev = Infinity;
    for (let t = 0; t <= 1; t += 0.1) {
      const hz = highpassToHz(t);
      expect(hz).toBeLessThan(prev);
      prev = hz;
    }
  });

  it('clamps out-of-range input', () => {
    expect(highpassToHz(-1)).toBeCloseTo(HIGHPASS_CLOSED_HZ);
    expect(highpassToHz(2)).toBeCloseTo(HIGHPASS_OPEN_HZ);
  });
});

describe('echoParams', () => {
  it('is fully dry at 1', () => {
    expect(echoParams(1)).toEqual({ dry: 1, wet: 0, feedback: 0 });
  });

  it('is strongest at 0', () => {
    const p = echoParams(0);
    expect(p.wet).toBeGreaterThan(0);
    expect(p.feedback).toBe(ECHO_MAX_FEEDBACK);
    expect(p.dry).toBeLessThan(1);
    expect(p.dry).toBeGreaterThan(0);
  });

  it('never lets feedback reach 1, even for out-of-range input', () => {
    expect(ECHO_MAX_FEEDBACK).toBeLessThan(1);
    for (const v of [-10, -1, 0, 0.5, 1, 10]) {
      expect(echoParams(v).feedback).toBeLessThan(1);
      expect(echoParams(v).feedback).toBeGreaterThanOrEqual(0);
    }
  });

  it('gets wetter as the hand closes', () => {
    expect(echoParams(0.2).wet).toBeGreaterThan(echoParams(0.8).wet);
  });
});

describe('effectPathGains', () => {
  it('opens exactly one path', () => {
    for (const effect of EFFECTS) {
      const gains = effectPathGains(effect);
      expect(gains[effect]).toBe(1);
      expect(Object.values(gains).reduce((a, b) => a + b, 0)).toBe(1);
    }
  });
});

describe('isEffect', () => {
  it('accepts the three effects only', () => {
    expect(isEffect('lowpass')).toBe(true);
    expect(isEffect('highpass')).toBe(true);
    expect(isEffect('echo')).toBe(true);
    expect(isEffect('reverb')).toBe(false);
    expect(isEffect(undefined)).toBe(false);
  });
});

describe('effectReadout', () => {
  it('describes each effect in its own terms', () => {
    expect(effectReadout('lowpass', 1)).toBe('18000 Hz');
    expect(effectReadout('highpass', 1)).toBe('20 Hz');
    expect(effectReadout('echo', 1)).toBe('0% echo');
    expect(effectReadout('echo', 0)).toBe('100% echo');
  });
});
