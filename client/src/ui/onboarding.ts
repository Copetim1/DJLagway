/**
 * Remembers, per user, that the Beginner onboarding overlay was dismissed.
 *
 * localStorage can be missing or throw (private windows, blocked site data), so
 * every access is guarded. Failing open means the overlay shows again, which is
 * harmless; failing by throwing would break the mix screen.
 */

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

export const onboardingKey = (userId: string): string => `djlagway:onboarding-dismissed:${userId}`;

function defaultStore(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function hasDismissedOnboarding(userId: string, store = defaultStore()): boolean {
  try {
    return store?.getItem(onboardingKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function rememberOnboardingDismissed(userId: string, store = defaultStore()): void {
  try {
    store?.setItem(onboardingKey(userId), '1');
  } catch {
    // Not persisted; the overlay will simply show again next visit.
  }
}
