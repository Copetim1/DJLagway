import type { ControlState } from '../control/types';
import { effectReadout, type Effect } from '../audio/effects';
import type { MappingOptions } from '../tracking/mapping';

function Slider({
  label,
  value,
  onChange,
  readout,
  disabled,
  min = 0,
  max = 1,
  step = 0.001,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  readout: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="block">
      <div className="mb-1 flex items-baseline justify-between text-sm">
        <span>{label}</span>
        <span className="tnum text-neutral-500">{readout}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-neutral-900 disabled:opacity-40"
      />
    </label>
  );
}

interface MixProps {
  control: ControlState;
  onControl: (next: Partial<ControlState>) => void;
  /** Sliders go read-only while gestures drive, so the two cannot fight. */
  gesturesActive: boolean;
  /** Which effect the pinch/filter slider currently drives, for its label. */
  effect: Effect;
}

const EFFECT_LABEL: Record<Effect, string> = {
  lowpass: 'Filter (lowpass)',
  highpass: 'Filter (highpass)',
  echo: 'Echo',
};

export function MixControls({ control, onControl, gesturesActive, effect }: MixProps) {
  return (
    <section className="flex flex-col gap-4 self-start rounded-lg border border-neutral-200 p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-medium">Mix</h2>
        <span className="text-sm text-neutral-500">
          {gesturesActive ? 'Controlled by your hands' : 'Manual'}
        </span>
      </div>

      <Slider
        label="Crossfade (A ↔ B)"
        value={control.crossfade}
        onChange={(v) => onControl({ crossfade: v })}
        readout={control.crossfade < 0.5 ? `A ${Math.round((1 - control.crossfade) * 100)}%` : `B ${Math.round(control.crossfade * 100)}%`}
        disabled={gesturesActive}
      />
      <Slider
        label="Volume"
        value={control.volume}
        onChange={(v) => onControl({ volume: v })}
        readout={`${Math.round(control.volume * 100)}%`}
        disabled={gesturesActive}
      />
      <Slider
        label={EFFECT_LABEL[effect]}
        value={control.cutoff}
        onChange={(v) => onControl({ cutoff: v })}
        readout={effectReadout(effect, control.cutoff)}
        disabled={gesturesActive}
      />
    </section>
  );
}

interface SettingsProps {
  mapping: MappingOptions;
  onMapping: (next: Partial<MappingOptions>) => void;
  /** Stored 0..1 setting: 0 = light and responsive, 1 = heavy and steady. */
  smoothing: number;
  onSmoothing: (next: number) => void;
}

const smoothingReadout = (v: number): string =>
  v < 0.34 ? `Responsive (${v.toFixed(2)})` : v > 0.66 ? `Steady (${v.toFixed(2)})` : `Balanced (${v.toFixed(2)})`;

export function TrackingSettings({ mapping, onMapping, smoothing, onSmoothing }: SettingsProps) {
  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={mapping.mirrored}
          onChange={(e) => onMapping({ mirrored: e.target.checked })}
          className="accent-neutral-900"
        />
        Mirror camera
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={mapping.swapHands}
          onChange={(e) => onMapping({ swapHands: e.target.checked })}
          className="accent-neutral-900"
        />
        Swap hands (if the crossfade moves the wrong way)
      </label>

      <Slider
        label="Smoothing"
        value={smoothing}
        onChange={onSmoothing}
        readout={smoothingReadout(smoothing)}
        min={0}
        max={1}
        step={0.01}
      />
      <p className="text-sm text-neutral-500">
        More smoothing steadies a still hand but adds lag. Less keeps fast movement snappy
        but lets jitter through. Changes save automatically.
      </p>
    </div>
  );
}
