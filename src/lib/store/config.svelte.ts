/**
 * Shared, reactive application configuration.
 *
 * The values are persisted to `config.json` by the Electron main process via
 * the `window.hardwareAPI.loadConfig` / `window.hardwareAPI.saveConfig` IPC
 * bridge (see electron/preload.cjs and electron/main.js).
 */
export const config = $state({
  detector: {
    host: '127.0.0.1',
    port: 5555
  },
  filters: {
    minSignalStrength: -120,
    minConfidence: 0,
    staleTimeoutSec: 15,
    persistenceHits: 1,
    persistenceWindowSec: 5
  },
  recording: {
    enabled: true,
    intervalSec: 5,
    retentionMonths: 6
  },
  map: {
    mode: 'offline' as 'online' | 'offline',
    online: {
      apiKey: '',
      // 'hybrid' = satellite imagery with labels, 'streets' = OpenStreetMap-style
      style: 'hybrid' as 'hybrid' | 'streets'
    },
    offline: {
      styleUrl: 'http://localhost:3001/style/openmaptiles.json'
    }
  },
  /** "My location" marker on the map. */
  location: {
    /** 'default' = the fixed point below, 'detector' = the detector's reported position. */
    source: 'default' as 'default' | 'detector',
    /** Used directly for 'default', and as the fallback for 'detector'. */
    default: { lat: -6.2, lng: 106.8 }
  },
  /** Transparent detection-coverage circle drawn around "my location". */
  coverage: {
    enabled: true,
    radiusMeters: 2000,
    /** Angular width (degrees) of each drone's bearing wedge, centered on its heading. */
    bearingWedgeDeg: 30
  },
  alarm: {
    enabled: true,
    intervalSec: 2
  }
});

/**
 * Whether `loadConfig()` has finished at least once. Reading `config.*`
 * before this is true may still return built-in placeholders (e.g. the
 * default "my location" point) rather than the persisted values.
 */
export const configStatus = $state({ loaded: false });

/** Load the persisted config and merge it into the reactive store. */
export async function loadConfig() {
  const data = await window.hardwareAPI.loadConfig();
  if (!data) {
    configStatus.loaded = true;
    return;
  }

  if (data.detector) {
    config.detector.host = data.detector.host ?? config.detector.host;
    config.detector.port = data.detector.port ?? config.detector.port;
  }

  if (data.filters) {
    const f = data.filters;
    config.filters.minSignalStrength  = f.minSignalStrength  ?? config.filters.minSignalStrength;
    config.filters.minConfidence      = f.minConfidence      ?? config.filters.minConfidence;
    config.filters.staleTimeoutSec    = f.staleTimeoutSec    ?? config.filters.staleTimeoutSec;
    config.filters.persistenceHits    = f.persistenceHits    ?? config.filters.persistenceHits;
    config.filters.persistenceWindowSec = f.persistenceWindowSec ?? config.filters.persistenceWindowSec;
  }

  if (data.recording) {
    const r = data.recording;
    config.recording.enabled         = r.enabled         ?? config.recording.enabled;
    config.recording.intervalSec     = r.intervalSec     ?? config.recording.intervalSec;
    config.recording.retentionMonths = r.retentionMonths ?? config.recording.retentionMonths;
  }

  if (data.map) {
    config.map.mode = data.map.mode ?? config.map.mode;
    if (data.map.online) {
      config.map.online.apiKey = data.map.online.apiKey ?? config.map.online.apiKey;
      config.map.online.style = data.map.online.style ?? config.map.online.style;
    }
    if (data.map.offline) {
      config.map.offline.styleUrl = data.map.offline.styleUrl ?? config.map.offline.styleUrl;
    }
  }

  if (data.location) {
    config.location.source = data.location.source ?? config.location.source;
    if (data.location.default) {
      config.location.default.lat = data.location.default.lat ?? config.location.default.lat;
      config.location.default.lng = data.location.default.lng ?? config.location.default.lng;
    }
  }

  if (data.coverage) {
    config.coverage.enabled = data.coverage.enabled ?? config.coverage.enabled;
    config.coverage.radiusMeters = data.coverage.radiusMeters ?? config.coverage.radiusMeters;
    config.coverage.bearingWedgeDeg = data.coverage.bearingWedgeDeg ?? config.coverage.bearingWedgeDeg;
  }

  if (data.alarm) {
    config.alarm.enabled = data.alarm.enabled ?? config.alarm.enabled;
    config.alarm.intervalSec = data.alarm.intervalSec ?? config.alarm.intervalSec;
  }

  configStatus.loaded = true;
}

/** Persist the current reactive config to `config.json`. */
export async function saveConfig() {
  return window.hardwareAPI.saveConfig({
    detector: {
      host: config.detector.host,
      port: config.detector.port
    },
    filters: {
      minSignalStrength:  config.filters.minSignalStrength,
      minConfidence:      config.filters.minConfidence,
      staleTimeoutSec:    config.filters.staleTimeoutSec,
      persistenceHits:    config.filters.persistenceHits,
      persistenceWindowSec: config.filters.persistenceWindowSec
    },
    recording: {
      enabled: config.recording.enabled,
      intervalSec: config.recording.intervalSec,
      retentionMonths: config.recording.retentionMonths
    },
    map: {
      mode: config.map.mode,
      online: { apiKey: config.map.online.apiKey, style: config.map.online.style },
      offline: { styleUrl: config.map.offline.styleUrl }
    },
    location: {
      source: config.location.source,
      default: { lat: config.location.default.lat, lng: config.location.default.lng }
    },
    coverage: {
      enabled: config.coverage.enabled,
      radiusMeters: config.coverage.radiusMeters,
      bearingWedgeDeg: config.coverage.bearingWedgeDeg
    },
    alarm: {
      enabled: config.alarm.enabled,
      intervalSec: config.alarm.intervalSec
    }
  });
}
