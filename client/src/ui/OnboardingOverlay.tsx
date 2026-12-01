import { useEffect, useRef } from 'react';

const STEPS = [
  { hand: 'Right hand', motion: 'move left / right', does: 'Crossfade between deck A and deck B' },
  { hand: 'Left hand', motion: 'move up / down', does: 'Volume: raise for louder' },
  { hand: 'Left hand', motion: 'pinch thumb to index', does: 'Filter: pinch closed to muffle, open to clear' },
  { hand: 'Left hand', motion: 'make a fist / open your palm', does: 'Pause / play deck A' },
  { hand: 'Right hand', motion: 'make a fist / open your palm', does: 'Pause / play deck B' },
];

interface Props {
  onDismiss: () => void;
}

/** First-visit explanation of the gesture controls (PBI-13). */
export function OnboardingOverlay({ onDismiss }: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    buttonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDismiss]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-neutral-900/50 px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-lg">
        <h2 id="onboarding-title" className="mb-1 text-lg font-semibold">
          How to mix with your hands
        </h2>
        <p className="mb-4 text-sm text-neutral-600">
          Start the camera, hold both hands up, and the music follows them.
        </p>
        <ul className="mb-6 flex flex-col gap-3">
          {STEPS.map((step) => (
            <li key={step.does} className="rounded-md border border-neutral-200 p-3">
              <p className="text-sm font-medium">
                {step.hand}: {step.motion}
              </p>
              <p className="text-sm text-neutral-600">{step.does}</p>
            </li>
          ))}
        </ul>
        <button
          ref={buttonRef}
          type="button"
          onClick={onDismiss}
          className="w-full rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
