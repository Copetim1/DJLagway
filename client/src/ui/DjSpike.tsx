import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchMe,
  fetchSettings,
  fetchTracks,
  fetchTrackAudio,
  postMixSession,
  updateSettings,
  uploadRecording,
  type Track,
  type UserSettings,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { AudioEngine } from '../audio/engine';
import { MixRecorder, canRecord, isWorthKeeping, recordingFileName } from '../audio/recorder';
import { sortTracks } from '../library/tracks';
import { EFFECTS, isEffect, type Effect } from '../audio/effects';
import type { Deck, DeckInfo } from '../audio/deck';
import { DEFAULT_CONTROL_STATE, type ControlState } from '../control/types';
import { MixSessionTracker } from '../control/mixSession';
import { applyRoleLimits } from '../control/limits';
import { HandTracker } from '../tracking/handTracker';
import {
  DEFAULT_MAPPING,
  PoseSwitch,
  handPoses,
  type DeckAction,
  mapHands,
  mergeControl,
  type HandSample,
  type MappingOptions,
} from '../tracking/mapping';
import { BEGINNER_ONE_EURO, OneEuroFilter, smoothingToOneEuro } from '../tracking/oneEuro';
import {
  EMPTY_CALIBRATION,
  isCalibrated,
  updateCalibration,
  visibleHands,
  type CalibrationState,
} from '../tracking/calibration';
import { HandPresence, type HandWarnings } from '../tracking/handPresence';
import { CalibrationChecklist } from './CalibrationChecklist';
import { CameraView } from './CameraView';
import { DeckPanel } from './DeckPanel';
import { OnboardingOverlay } from './OnboardingOverlay';
import { hasDismissedOnboarding, rememberOnboardingDismissed } from './onboarding';
import { MixControls, TrackingSettings } from './ManualControls';

type DeckId = 'A' | 'B';

const EMPTY_DECK: DeckInfo = {
  name: '',
  duration: 0,
  position: 0,
  playing: false,
  loaded: false,
};

/**
 * How a session ends. `live`: the user is still here (a deck changed track).
 * `unmount`: leaving /mix within the app, so the page is still alive and the recording
 * can upload. `pagehide`: the tab is going away; only a small keepalive POST can make it.
 */
type FlushMode = 'live' | 'unmount' | 'pagehide';

type TrackingPatch = Partial<Pick<UserSettings, 'swapHands' | 'mirrored' | 'smoothing'>>;

/** Wait this long after the last tracking-settings change before saving. */
const SETTINGS_SAVE_DEBOUNCE_MS = 600;

function runDeckAction(deck: Deck, action: DeckAction): void {
  if (action === 'play') deck.play();
  else deck.pause();
}

const NO_WARNINGS: HandWarnings = { right: false, left: false };

/** UI refresh rate. Display is decoupled from the control path on purpose. */
const UI_TICK_MS = 50;

export default function DjSpike() {
  const { token, markActive } = useAuth();

  const engineRef = useRef<AudioEngine | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  /**
   * Authoritative control state lives in a ref, not React state.
   *
   * The gesture path writes here and calls engine.apply() synchronously inside the
   * frame callback. Routing control through setState would put a React render —
   * scheduling, reconciliation, commit — between the camera and the audio graph,
   * which is exactly the latency this spike exists to measure. React only ever
   * reads a throttled copy for display.
   */
  const controlRef = useRef<ControlState>({ ...DEFAULT_CONTROL_STATE });
  const mappingRef = useRef<MappingOptions>({ ...DEFAULT_MAPPING });
  const handsRef = useRef<HandSample[]>([]);
  /**
   * True only while gestures drive audio: camera on AND calibration passed. The
   * frame callback reads this; manual sliders are locked out while it is set.
   */
  const gesturesActiveRef = useRef(false);
  const calibrationRef = useRef<CalibrationState>(EMPTY_CALIBRATION);
  const presenceRef = useRef(new HandPresence(0));
  // Fist pauses / open palm plays: left hand = deck A, right hand = deck B.
  const poseSwitchRef = useRef({ A: new PoseSwitch(), B: new PoseSwitch() });

  // Journal logging. Which track id each deck actually holds (set once loaded),
  // and the session bookkeeping itself. tokenRef lets the unmount/pagehide
  // handlers post without re-subscribing every time the token changes.
  const loadedIdsRef = useRef<Record<DeckId, string | null>>({ A: null, B: null });
  const sessionRef = useRef(new MixSessionTracker());
  const tokenRef = useRef(token);
  // Mix recording (T3). The recorder exists once the engine does, if the browser can
  // record. recordOnRef mirrors the toggle for the UI tick; it stays off until
  // /settings says otherwise, so a saved "off" is never ignored.
  const recorderRef = useRef<MixRecorder | null>(null);
  const recordOnRef = useRef(false);
  const [recordOn, setRecordOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSupported] = useState(canRecord);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // One filter per parameter: they move independently and must not share state.
  const filtersRef = useRef({
    crossfade: new OneEuroFilter(),
    volume: new OneEuroFilter(),
    cutoff: new OneEuroFilter(),
  });

  const [control, setControl] = useState<ControlState>({ ...DEFAULT_CONTROL_STATE });
  const [mapping, setMapping] = useState<MappingOptions>({ ...DEFAULT_MAPPING });
  /** The stored 0..1 smoothing setting (Experienced only; see smoothingToOneEuro). */
  const [smoothing, setSmoothing] = useState(0.5);
  const [hands, setHands] = useState<HandSample[]>([]);
  const [deckA, setDeckA] = useState<DeckInfo>(EMPTY_DECK);
  const [deckB, setDeckB] = useState<DeckInfo>(EMPTY_DECK);
  const [cameraOn, setCameraOn] = useState(false);
  const [gesturesActive, setGesturesActive] = useState(false);
  const [calibration, setCalibration] = useState<CalibrationState>(EMPTY_CALIBRATION);
  const [handWarnings, setHandWarnings] = useState<HandWarnings>(NO_WARNINGS);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [tracksError, setTracksError] = useState(false);
  const [selected, setSelected] = useState<Record<DeckId, string>>({ A: '', B: '' });
  const [loadingDeck, setLoadingDeck] = useState<Record<DeckId, boolean>>({ A: false, B: false });

  // Effect picker (Experienced only).
  const [isExperienced, setIsExperienced] = useState(false);
  /**
   * Read by pushControl on every update. Starts false, so Beginner limits apply
   * until /auth/me says otherwise: the safe default.
   */
  const isExperiencedRef = useRef(false);
  const [effect, setEffect] = useState<Effect>('lowpass');
  /** Mirrors `effect` so a lazily created engine starts on the right one. */
  const effectRef = useRef<Effect>('lowpass');

  // Beginner onboarding (PBI-13).
  const [userId, setUserId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  const engine = (): AudioEngine => {
    if (!engineRef.current) {
      engineRef.current = new AudioEngine();
      engineRef.current.setEffect(effectRef.current);
      if (canRecord()) recorderRef.current = new MixRecorder(engineRef.current.recordStream);
    }
    return engineRef.current;
  };

  /**
   * End the current mix session, if any, and post it to the journal. Its recording
   * goes up afterwards, since the upload needs the new session's id.
   */
  const flushSession = useCallback((mode: FlushMode = 'live') => {
    // Stop first, whatever happens next, so a new session starts a new recording.
    const recorded = recorderRef.current?.stop() ?? Promise.resolve(null);
    const payload = sessionRef.current.end(effectRef.current, Date.now());
    const t = tokenRef.current;
    if (!payload || !t) return;
    postMixSession(t, payload, { keepalive: mode !== 'live' })
      .then(async (session) => {
        // A closing tab can't upload megabytes. The session itself is still logged.
        if (mode === 'pagehide') return;
        const mix = await recorded;
        if (!isWorthKeeping(mix)) return;
        try {
          await uploadRecording(t, {
            file: mix.blob,
            fileName: recordingFileName(mix.mimeType),
            mixSessionId: session.id,
            duration: mix.durationMs / 1000,
          });
          setStatus('Mix recording saved to your journal.');
        } catch (error) {
          console.error('Could not save mix recording', error);
          setStatus(`Could not save the mix recording: ${error instanceof Error ? error.message : error}`);
        }
      })
      .catch((error) => {
        console.error('Could not save mix session', error);
      });
  }, []);

  const selectEffect = useCallback((next: Effect) => {
    effectRef.current = next;
    setEffect(next);
    engineRef.current?.setEffect(next);
  }, []);

  // Keep refs in step with the state the UI edits.
  useEffect(() => {
    mappingRef.current = mapping;
  }, [mapping]);

  // Beginners get fixed, heavier smoothing; Experienced users choose their own.
  useEffect(() => {
    const options = isExperienced ? smoothingToOneEuro(smoothing) : BEGINNER_ONE_EURO;
    const f = filtersRef.current;
    f.crossfade.setOptions(options);
    f.volume.setOptions(options);
    f.cutoff.setOptions(options);
  }, [isExperienced, smoothing]);

  /**
   * The single point where control reaches audio, from either producer. Role
   * limits apply here, after mapping and smoothing, so gestures and sliders are
   * held to the same Beginner safety range.
   */
  const pushControl = useCallback((next: ControlState) => {
    const limited = applyRoleLimits(next, isExperiencedRef.current ? 'Experienced' : 'Beginner');
    controlRef.current = limited;
    engineRef.current?.apply(limited);
  }, []);

  const onManualControl = useCallback(
    (partial: Partial<ControlState>) => {
      if (gesturesActiveRef.current) return;
      pushControl({ ...controlRef.current, ...partial });
    },
    [pushControl],
  );

  // Throttled UI sync. Reads refs; never drives audio.
  useEffect(() => {
    const id = window.setInterval(() => {
      setControl({ ...controlRef.current });
      setHands(handsRef.current);
      // Same object until something new ticks, so these rarely re-render.
      setCalibration(calibrationRef.current);
      setGesturesActive(gesturesActiveRef.current);
      // Hand-lost warnings only mean something once gestures are in charge.
      const warnings = gesturesActiveRef.current
        ? presenceRef.current.warnings(performance.now())
        : NO_WARNINGS;
      setHandWarnings((prev) =>
        prev.right === warnings.right && prev.left === warnings.left ? prev : warnings,
      );
      const e = engineRef.current;
      if (e) {
        const a = e.deckA.info;
        const b = e.deckB.info;
        setDeckA(a);
        setDeckB(b);
        const decks = {
          trackAId: loadedIdsRef.current.A,
          trackBId: loadedIdsRef.current.B,
          playing: a.playing || b.playing,
        };
        // Both decks stopped (paused or ran out): the mix, and its recording, end
        // here. Playing again starts a new session.
        if (sessionRef.current.stopped(decks)) flushSession();
        sessionRef.current.observe(decks, Date.now());
        // Recording starts with the session (and mid-session, if switched on).
        const recorder = recorderRef.current;
        if (recorder && recordOnRef.current && sessionRef.current.active && !recorder.recording) {
          recorder.start();
        }
        setRecording(recorder?.recording ?? false);
      }
      if (handsRef.current.length > 0 || e?.deckA.info.playing || e?.deckB.info.playing) {
        markActive();
      }
    }, UI_TICK_MS);
    return () => window.clearInterval(id);
  }, [markActive, flushSession]);

  const startGestures = useCallback(async () => {
    setBusy(true);
    setStatus('');
    try {
      await engine().resume();

      const tracker = new HandTracker();
      await tracker.init();
      trackerRef.current = tracker;

      const video = videoRef.current;
      if (!video) throw new Error('Video element not mounted');

      await tracker.start(video, ({ hands: detected }) => {
        handsRef.current = detected;

        // Calibration gate: until every checklist item has been seen once, the
        // camera only watches. Audio stays on whatever the sliders last set.
        if (!gesturesActiveRef.current) {
          calibrationRef.current = updateCalibration(calibrationRef.current, detected, mappingRef.current);
          if (!isCalibrated(calibrationRef.current)) return;
          gesturesActiveRef.current = true;
          presenceRef.current.reset(performance.now());
          poseSwitchRef.current.A.reset();
          poseSwitchRef.current.B.reset();
        }

        const now = performance.now();
        presenceRef.current.record(visibleHands(detected, mappingRef.current), now);

        // Transport straight on the decks, like control: no React in the path.
        // play()/pause() are no-ops when already in that state.
        const poses = handPoses(detected, mappingRef.current);
        const e = engineRef.current;
        const actionA = poseSwitchRef.current.A.update(poses.left, now);
        const actionB = poseSwitchRef.current.B.update(poses.right, now);
        if (e && actionA) runDeckAction(e.deckA, actionA);
        if (e && actionB) runDeckAction(e.deckB, actionB);

        const raw = mapHands(detected, mappingRef.current);
        const f = filtersRef.current;

        // Smooth only what this frame actually observed. Filtering a held-over
        // value would feed the filter its own output and drift.
        const smoothed: Partial<ControlState> = {};
        if (raw.crossfade !== undefined) smoothed.crossfade = f.crossfade.filter(raw.crossfade, now);
        if (raw.volume !== undefined) smoothed.volume = f.volume.filter(raw.volume, now);
        if (raw.cutoff !== undefined) smoothed.cutoff = f.cutoff.filter(raw.cutoff, now);

        pushControl(mergeControl(controlRef.current, smoothed));
      });

      setCameraOn(true);
    } catch (error) {
      console.error(error);
      setStatus(error instanceof Error ? error.message : 'Failed to start gestures');
    } finally {
      setBusy(false);
    }
  }, [pushControl]);

  const stopGestures = useCallback(() => {
    trackerRef.current?.close();
    trackerRef.current = null;
    gesturesActiveRef.current = false;
    setGesturesActive(false);
    setCameraOn(false);
    calibrationRef.current = EMPTY_CALIBRATION;
    setCalibration(EMPTY_CALIBRATION);
    poseSwitchRef.current.A.reset();
    poseSwitchRef.current.B.reset();
    handsRef.current = [];
    setHands([]);
    const f = filtersRef.current;
    f.crossfade.reset();
    f.volume.reset();
    f.cutoff.reset();
    setStatus('');
  }, []);

  // Load the user's role + saved effect once.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all([fetchMe(token), fetchSettings(token).catch(() => null)])
      .then(([me, settings]) => {
        if (cancelled) return;
        const experienced = me.role === 'Experienced';
        isExperiencedRef.current = experienced;
        setIsExperienced(experienced);
        // Re-limit whatever is current, in case the role just changed.
        pushControl(controlRef.current);
        setUserId(me.id);
        if (!experienced && !hasDismissedOnboarding(me.id)) setShowOnboarding(true);
        // Beginners are lowpass-only (the server enforces this too), so a saved
        // preference from an earlier Experienced stint must not leak through.
        // Tracking settings are Experienced-only too: Beginners keep the defaults.
        if (experienced && settings) {
          setMapping((prev) => ({ ...prev, swapHands: settings.swapHands, mirrored: settings.mirrored }));
          setSmoothing(settings.smoothing);
        }
        // Recording is for every role. A 1.0 backend doesn't send it: default on.
        const record = settings?.recordSessions ?? true;
        recordOnRef.current = record;
        setRecordOn(record);
        const saved = settings?.preferredEffect;
        selectEffect(experienced && isEffect(saved) ? saved : 'lowpass');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, selectEffect, pushControl]);

  const changeEffect = useCallback(
    async (next: Effect) => {
      if (!token) return;
      selectEffect(next);
      try {
        await updateSettings(token, { preferredEffect: next });
      } catch (error) {
        setStatus(error instanceof Error ? error.message : 'Could not save effect');
      }
    },
    [token, selectEffect],
  );

  /** The Record toggle. Off also discards the recording in progress. */
  const changeRecordOn = useCallback((on: boolean) => {
    recordOnRef.current = on;
    setRecordOn(on);
    if (!on) void recorderRef.current?.stop();
    const t = tokenRef.current;
    if (!t) return;
    updateSettings(t, { recordSessions: on }).catch((error) => {
      setStatus(error instanceof Error ? error.message : 'Could not save the recording setting');
    });
  }, []);

  // Debounced PUT /settings for the tracking panel. Edits accumulate into one
  // patch, so dragging the smoothing slider sends one request, not dozens.
  const pendingSettingsRef = useRef<TrackingPatch>({});
  const settingsTimerRef = useRef<number | undefined>(undefined);

  const saveTrackingSettings = useCallback((keepalive = false) => {
    window.clearTimeout(settingsTimerRef.current);
    settingsTimerRef.current = undefined;
    const patch = pendingSettingsRef.current;
    pendingSettingsRef.current = {};
    const t = tokenRef.current;
    if (!t || Object.keys(patch).length === 0) return;
    updateSettings(t, patch, { keepalive }).catch((error) => {
      setStatus(error instanceof Error ? error.message : 'Could not save settings');
    });
  }, []);

  const queueTrackingSettings = useCallback(
    (patch: TrackingPatch) => {
      if (!isExperiencedRef.current) return; // the server would 403 anyway
      pendingSettingsRef.current = { ...pendingSettingsRef.current, ...patch };
      window.clearTimeout(settingsTimerRef.current);
      settingsTimerRef.current = window.setTimeout(saveTrackingSettings, SETTINGS_SAVE_DEBOUNCE_MS);
    },
    [saveTrackingSettings],
  );

  const onMapping = useCallback(
    (next: Partial<MappingOptions>) => {
      setMapping((prev) => ({ ...prev, ...next }));
      const patch: TrackingPatch = {};
      if (next.swapHands !== undefined) patch.swapHands = next.swapHands;
      if (next.mirrored !== undefined) patch.mirrored = next.mirrored;
      queueTrackingSettings(patch);
    },
    [queueTrackingSettings],
  );

  const onSmoothing = useCallback(
    (next: number) => {
      setSmoothing(next);
      queueTrackingSettings({ smoothing: next });
    },
    [queueTrackingSettings],
  );

  // Don't drop an edit made just before leaving the page or the mix screen.
  useEffect(() => {
    const onPageHide = () => saveTrackingSettings(true);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      saveTrackingSettings(true);
    };
  }, [saveTrackingSettings]);

  const dismissOnboarding = useCallback(() => {
    setShowOnboarding(false);
    if (userId) rememberOnboardingDismissed(userId);
  }, [userId]);

  // Load tracks (starter + the user's uploads). Retry until the backend answers,
  // so starting it after the client still works.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = () => {
      fetchTracks(token)
        .then((list) => {
          if (cancelled) return;
          setTracks(sortTracks(list));
          setTracksError(false);
        })
        .catch(() => {
          if (cancelled) return;
          setTracksError(true);
          timer = window.setTimeout(load, 3000);
        });
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [token]);

  const loadTrack = useCallback(async (which: DeckId, track: Track) => {
    const e = engine();
    await e.resume();
    // Re-apply on first load: a fresh graph sits at default gains until told
    // otherwise, which would ignore wherever the crossfader already is.
    e.apply(controlRef.current);
    // A different track on either deck ends the mix that was running.
    const previousId = loadedIdsRef.current[which];
    if (previousId !== track.id) {
      flushSession();
      loadedIdsRef.current[which] = null;
    }
    setSelected((prev) => ({ ...prev, [which]: track.id }));
    setLoadingDeck((prev) => ({ ...prev, [which]: true }));
    try {
      const bytes = await fetchTrackAudio(track);
      // Starts the new track from the beginning, and keeps the deck playing if
      // it was playing (see Deck.load).
      const installed = await (which === 'A' ? e.deckA : e.deckB).load(bytes, track.title);
      if (installed) loadedIdsRef.current[which] = track.id;
      setStatus('');
    } catch (error) {
      console.error(error);
      setStatus(`Could not load ${track.title}.`);
      // The deck still holds the previous track, so show that, not the failed pick.
      loadedIdsRef.current[which] = previousId;
      setSelected((prev) => ({ ...prev, [which]: previousId ?? '' }));
    } finally {
      setLoadingDeck((prev) => ({ ...prev, [which]: false }));
    }
  }, [flushSession]);

  const toggleDeck = useCallback(async (which: DeckId) => {
    const e = engine();
    await e.resume();
    (which === 'A' ? e.deckA : e.deckB).toggle();
  }, []);

  // Closing the tab or navigating off the site. keepalive lets the POST outlive
  // the page. pagehide (not unload) also fires for bfcache and on mobile.
  useEffect(() => {
    const onPageHide = () => flushSession('pagehide');
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [flushSession]);

  useEffect(() => {
    return () => {
      // Leaving /mix within the app. Before closing the engine, so the recorder
      // stops while its stream is still alive.
      flushSession('unmount');
      trackerRef.current?.close();
      void engineRef.current?.close();
    };
  }, [flushSession]);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">Mix</h1>
          {recording && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"
            >
              <span className="size-2 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
              Recording
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label
            className="flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium has-[:disabled]:opacity-50"
            title={
              recordingSupported
                ? 'Record each mix and save it to your journal. Turning this off discards the recording in progress.'
                : "This browser can't record audio."
            }
          >
            <input
              type="checkbox"
              checked={recordOn && recordingSupported}
              disabled={!recordingSupported}
              onChange={(e) => changeRecordOn(e.target.checked)}
              className="size-4 accent-red-600"
            />
            Record mixes
          </label>
          <button
            type="button"
            onClick={() => setShowOnboarding(true)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50"
          >
            Show controls
          </button>
          <button
            type="button"
            onClick={cameraOn ? stopGestures : startGestures}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
          >
            {busy ? 'Starting…' : cameraOn ? 'Stop camera' : 'Start camera'}
          </button>
        </div>
      </header>

      {showOnboarding && <OnboardingOverlay onDismiss={dismissOnboarding} />}

      {tracksError && (
        <p className="mb-4 text-sm text-red-700">
          Can't reach the backend, so no tracks are available. Start it with{' '}
          <code>npm run dev</code> in the repo root. This page will pick it up automatically.
        </p>
      )}
      {status && <p className="mb-4 text-sm text-neutral-600">{status}</p>}

      {isExperienced && (
        <div className="mb-6 flex items-center gap-3 rounded-lg border border-neutral-200 p-4">
          <label htmlFor="effect" className="text-sm font-medium">
            Effect
          </label>
          <select
            id="effect"
            value={effect}
            onChange={(e) => void changeEffect(e.target.value as Effect)}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm"
          >
            {EFFECTS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          <span className="text-sm text-neutral-500">Saved to your settings.</span>
        </div>
      )}

      {cameraOn && !isCalibrated(calibration) && (
        // Skipping turns the camera off: sliders take over and nothing else is
        // watching the hands.
        <CalibrationChecklist state={calibration} onSkip={stopGestures} />
      )}

      <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
        {/* Warnings overlay the preview so they never shift the layout. */}
        <div className="relative">
          <CameraView
            videoRef={videoRef}
            hands={hands}
            mirrored={mapping.mirrored}
            active={cameraOn}
          />
          <div role="status" className="pointer-events-none absolute inset-x-3 top-3 flex flex-col gap-1">
            {handWarnings.left && (
              <p className="rounded-md bg-amber-100/95 px-3 py-1.5 text-sm font-medium text-amber-900">
                Can't see your left hand
              </p>
            )}
            {handWarnings.right && (
              <p className="rounded-md bg-amber-100/95 px-3 py-1.5 text-sm font-medium text-amber-900">
                Can't see your right hand
              </p>
            )}
          </div>
        </div>
        <MixControls control={control} onControl={onManualControl} gesturesActive={gesturesActive} effect={effect} />
      </div>

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        {(['A', 'B'] as const).map((which) => (
          <DeckPanel
            key={which}
            label={which}
            info={which === 'A' ? deckA : deckB}
            tracks={tracks}
            unavailable={tracksError}
            selectedId={selected[which]}
            otherDeckId={selected[which === 'A' ? 'B' : 'A']}
            loading={loadingDeck[which]}
            onSelect={(track) => void loadTrack(which, track)}
            onToggle={() => void toggleDeck(which)}
          />
        ))}
      </div>

      <p className="mt-6 text-sm text-neutral-500">
        Right hand left/right: crossfade. Left hand up/down: volume. Left thumb-to-index pinch:
        effect. Fist pauses, open palm plays: left hand for deck A, right hand for deck B.
      </p>

      {isExperienced && (
        <details className="mt-6 border-t border-neutral-200 pt-4">
          <summary className="cursor-pointer text-sm font-medium">Hand tracking settings</summary>
          <div className="mt-4 max-w-md">
            <TrackingSettings
              mapping={mapping}
              onMapping={onMapping}
              smoothing={smoothing}
              onSmoothing={onSmoothing}
            />
          </div>
        </details>
      )}
    </main>
  );
}
