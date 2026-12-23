/**
 * Single source of truth for everything coming from the detector.
 *
 * Filtering pipeline (applied in order in the drone event handler):
 * 1. Threshold drop — discard if signalStrength < minSignalStrength OR
 *    confidence < minConfidence. Increments `filteredCount`.
 * 2. Persistence check — only promote a filtered target to `drones` after
 *    `persistenceHits` sightings within `persistenceWindowSec` seconds.
 * 3. Recording — when recording is enabled, every promoted drone sighting
 *    is forwarded to SQLite (via `window.hardwareAPI.recordDrone`), throttled
 *    to at most one write per `key` every `recording.intervalSec` seconds.
 * 4. Stale sweep — a 1 s timer removes drones unseen for `staleTimeoutSec`
 *    and prunes expired candidate entries.
 */
import { config } from './config.svelte';

type CandidateTimestamps = number[];

export const detector = $state({
  state: 'stopped' as DetectorState,
  error: '',
  busy: false,
  heartbeat: null as any,
  drones: {} as Record<string, any>,
  filteredCount: 0
});

/* ---------- derived helpers ---------- */
export function isRunning() {
  return detector.state !== 'stopped';
}

export function droneCount() {
  return Object.keys(detector.drones).length;
}

/* ---------- connect / disconnect ---------- */
export async function connectDetector() {
  detector.busy = true;
  detector.error = '';
  try {
    clearTracking();

    const result = await window.hardwareAPI.connectDetector(
      config.detector.host,
      Number(config.detector.port)
    );
    if (!result.ok && result.error) detector.error = result.error;
    detector.state = result.state;
  } finally {
    detector.busy = false;
  }
}

export async function disconnectDetector() {
  detector.busy = true;
  detector.error = '';
  try {
    const result = await window.hardwareAPI.disconnectDetector();
    if (!result.ok && result.error) detector.error = result.error;
    detector.state = result.state;
    clearTracking();
  } finally {
    detector.busy = false;
  }
}

export function toggleDetector() {
  return isRunning() ? disconnectDetector() : connectDetector();
}

/* ---------- filtering & recording internals ---------- */

let candidates: Record<string, CandidateTimestamps> = {};
let droneLastSeen: Record<string, number> = {};
/** UID → last write timestamp (ms) for recording throttle. */
let lastRecorded: Record<string, number> = {};
let sweepTimer: ReturnType<typeof setInterval> | null = null;

function clearTracking() {
  candidates = {};
  droneLastSeen = {};
  lastRecorded = {};
  detector.drones = {};
  detector.filteredCount = 0;
}

/** Called for every drone frame. */
function ingestDrone(data: any) {
  // Some frames have an empty or missing uid but usually have targetId. `key`
  // is the resolved identifier used for tracking/dedup everywhere below; the
  // raw `data.uid` field (which may be blank) is kept as-is on the drone.
  const key: string = (data.uid && typeof data.uid === 'string' && data.uid.trim())
    ? data.uid.trim()
    : (data.targetId != null ? String(data.targetId) : '__no_uid__');

  const now = Date.now();
  const f = config.filters;

  // 1. Threshold drop
  if (
    (data.signalStrength != null && data.signalStrength < f.minSignalStrength) ||
    (data.confidence != null && data.confidence < f.minConfidence)
  ) {
    detector.filteredCount++;
    return;
  }

  // 2. Persistence check
  if (f.persistenceHits > 1) {
    if (!candidates[key]) candidates[key] = [];
    const times = candidates[key];
    while (times.length && times[0] < now - f.persistenceWindowSec * 1000) {
      times.shift();
    }
    times.push(now);
    if (times.length < f.persistenceHits) return;
    delete candidates[key];
  }

  // 3. Store / refresh in the drone list
  const enriched = { ...data, key, _lastSeen: now };
  detector.drones = { ...detector.drones, [key]: enriched };
  droneLastSeen[key] = now;

  // 4. Recording
  tryRecord(key, data, now);
}

/** Throttled SQLite recording. */
function tryRecord(key: string, drone: any, now: number) {
  const r = config.recording;
  if (!r.enabled) return;

  const last = lastRecorded[key];
  if (last != null && now - last < r.intervalSec * 1000) return;

  lastRecorded[key] = now;

  window.hardwareAPI.recordDrone({
    // Raw device field — may be blank/undefined; kept as-is so the DB (and
    // the Records table) can show a genuine blank instead of a fallback.
    uid: drone.uid,
    // Resolved tracking identifier (uid, else targetId, else a sentinel) —
    // always set, used for grouping/lookups.
    key,
    name: drone.name,
    latitude: drone.lat,
    longitude: drone.lng,
    altitude: drone.alt,
    heading: drone.heading,
    distance: drone.distance,
    signalStrength: drone.signalStrength,
    frequency: drone.frequency,
    targetId: drone.targetId ?? undefined
  });
}

/** 1 s sweep: remove stale drones, prune expired candidates. */
function sweep() {
  const now = Date.now();
  const staleMs = config.filters.staleTimeoutSec * 1000;
  const persistMs = config.filters.persistenceWindowSec * 1000;

  // Stale drones
  let dirty = false;
  const nextDrones: Record<string, any> = {};
  for (const [key, d] of Object.entries(detector.drones)) {
    const last = droneLastSeen[key] ?? (d._lastSeen as number) ?? 0;
    if (now - last >= staleMs) {
      dirty = true;
      delete droneLastSeen[key];
      delete lastRecorded[key]; // clean up throttle entry
    } else {
      nextDrones[key] = d;
    }
  }
  if (dirty) detector.drones = nextDrones;

  // Expired candidates
  for (const key of Object.keys(candidates)) {
    const times = candidates[key];
    while (times.length && times[0] < now - persistMs) {
      times.shift();
    }
    if (times.length === 0) delete candidates[key];
  }
}

/* ---------- init / dispose ---------- */

let initialized = false;
let unsubscribeList: Array<() => void> = [];

export function initDetector() {
  if (initialized) return disposeDetector;
  initialized = true;

  window.hardwareAPI.getDetectorStatus().then((status) => {
    detector.state = status.state;
  });

  unsubscribeList = [
    window.hardwareAPI.onDetector('state', (s: DetectorState) => {
      detector.state = s;
      if (s === 'stopped') clearTracking();
    }),
    window.hardwareAPI.onDetector('error', ({ message }) => (detector.error = message)),
    window.hardwareAPI.onDetector('connect', () => {
      detector.error = '';
      clearTracking();
    }),
    window.hardwareAPI.onDetector('heartbeat', ({ data }) => (detector.heartbeat = data)),
    window.hardwareAPI.onDetector('drone', ({ data }) => ingestDrone(data))
  ];

  sweepTimer = setInterval(sweep, 1000);
  return disposeDetector;
}

export function disposeDetector() {
  unsubscribeList.forEach((off) => off());
  unsubscribeList = [];
  initialized = false;
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
  clearTracking();
}
