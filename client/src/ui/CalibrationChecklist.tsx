import type { CalibrationState } from '../tracking/calibration';

const ITEMS: { key: keyof CalibrationState; label: string; hint: string }[] = [
  { key: 'right', label: 'Right hand detected', hint: 'Hold your right hand up in view.' },
  { key: 'left', label: 'Left hand detected', hint: 'Hold your left hand up in view.' },
  { key: 'pinch', label: 'Pinch detected', hint: 'Touch your left thumb to your index finger.' },
];

interface Props {
  state: CalibrationState;
  onSkip: () => void;
}

/** Shown while the camera is on and calibration has not passed (PBI-11/12). */
export function CalibrationChecklist({ state, onSkip }: Props) {
  return (
    <section
      className="mb-6 rounded-lg border border-neutral-200 p-4"
      aria-live="polite"
      aria-label="Calibration"
    >
      <h2 className="mb-1 font-medium">Calibrate</h2>
      <p className="mb-3 text-sm text-neutral-600">
        Your hands take over the mix once all three are ticked.
      </p>
      <ul className="mb-4 flex flex-col gap-2">
        {ITEMS.map(({ key, label, hint }) => {
          const done = state[key];
          return (
            <li key={key} className="flex items-start gap-2 text-sm">
              <span
                aria-hidden
                className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border text-[10px] leading-none ${
                  done ? 'border-green-700 bg-green-700 text-white' : 'border-neutral-400'
                }`}
              >
                {done ? '✓' : ''}
              </span>
              <span>
                <span className={done ? 'font-medium' : ''}>{label}</span>
                <span className="sr-only">{done ? ' (done)' : ' (waiting)'}</span>
                {!done && <span className="block text-neutral-500">{hint}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={onSkip}
        className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50"
      >
        Skip, use sliders
      </button>
    </section>
  );
}
