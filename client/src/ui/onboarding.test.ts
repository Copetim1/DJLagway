import { describe, expect, it } from 'vitest';
import { hasDismissedOnboarding, onboardingKey, rememberOnboardingDismissed } from './onboarding';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const throwingStore = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

describe('onboarding dismissal', () => {
  it('is remembered per user', () => {
    const store = memoryStore();
    expect(hasDismissedOnboarding('u1', store)).toBe(false);
    rememberOnboardingDismissed('u1', store);
    expect(hasDismissedOnboarding('u1', store)).toBe(true);
    expect(hasDismissedOnboarding('u2', store)).toBe(false);
  });

  it('uses a key that includes the user id', () => {
    expect(onboardingKey('abc')).toContain('abc');
  });

  it('survives storage that throws', () => {
    expect(() => rememberOnboardingDismissed('u1', throwingStore)).not.toThrow();
    expect(hasDismissedOnboarding('u1', throwingStore)).toBe(false);
  });

  it('survives missing storage', () => {
    expect(hasDismissedOnboarding('u1', null)).toBe(false);
    expect(() => rememberOnboardingDismissed('u1', null)).not.toThrow();
  });
});
