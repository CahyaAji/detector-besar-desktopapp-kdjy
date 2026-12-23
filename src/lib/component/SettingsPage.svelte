<script lang="ts">
  import { onMount } from 'svelte';
  import { config, loadConfig, saveConfig } from '../store/config.svelte';
  import { detector } from '../store/detector.svelte';
  import { isValidLatLng, resolveMyLocation } from '../map/location';

  /* --- connection --- */
  let host = $state(config.detector.host);
  let port = $state(config.detector.port);

  /* --- filters --- */
  let minSignalStrength = $state(config.filters.minSignalStrength);
  let minConfidence = $state(config.filters.minConfidence);
  let staleTimeoutSec = $state(config.filters.staleTimeoutSec);
  let persistenceHits = $state(config.filters.persistenceHits);
  let persistenceWindowSec = $state(config.filters.persistenceWindowSec);

  /* --- recording --- */
  let recordingEnabled = $state(config.recording.enabled);
  let recordingIntervalSec = $state(config.recording.intervalSec);
  let retentionMonths = $state(config.recording.retentionMonths);

  /* --- my location (coordinates kept as text so an empty box is not read as 0) --- */
  let locSource = $state<'default' | 'detector'>(config.location.source);
  let locLat = $state(String(config.location.default.lat));
  let locLng = $state(String(config.location.default.lng));

  /* --- alarm --- */
  let alarmEnabled = $state(config.alarm.enabled);
  let alarmIntervalSec = $state(String(config.alarm.intervalSec));

  /* --- detection coverage (radius kept as text so an empty box is not read as 0) --- */
  let coverageEnabled = $state(config.coverage.enabled);
  let coverageRadius = $state(String(config.coverage.radiusMeters));
  let bearingWedgeDeg = $state(String(config.coverage.bearingWedgeDeg));

  /** What the map marker is using right now (saved settings + live detector position). */
  let activeLocation = $derived(resolveMyLocation(config.location, detector.heartbeat));

  /* --- map (the online/offline and satellite/normal choice lives on the map itself) --- */
  let mapApiKey = $state(config.map.online.apiKey);
  let mapOfflineUrl = $state(config.map.offline.styleUrl);
  let showApiKey = $state(false);

  /** Reveals the hidden cards (Map, Detection Filters); toggled by Ctrl+Shift+M. */
  let showHidden = $state(false);

  let message = $state('');
  let error = $state('');
  let saving = $state(false);

  function onKeydown(e: KeyboardEvent) {
    if (e.ctrlKey && e.shiftKey && e.key === 'M') {
      e.preventDefault();
      showHidden = !showHidden;
    }
  }

  onMount(() => {
    // Load saved config on mount
    (async () => {
      try {
        await loadConfig();
        host = config.detector.host;
        port = config.detector.port;
        minSignalStrength = config.filters.minSignalStrength;
        minConfidence = config.filters.minConfidence;
        staleTimeoutSec = config.filters.staleTimeoutSec;
        persistenceHits = config.filters.persistenceHits;
        persistenceWindowSec = config.filters.persistenceWindowSec;
        recordingEnabled = config.recording.enabled;
        recordingIntervalSec = config.recording.intervalSec;
        retentionMonths = config.recording.retentionMonths;
        mapApiKey = config.map.online.apiKey;
        mapOfflineUrl = config.map.offline.styleUrl;
        locSource = config.location.source;
        locLat = String(config.location.default.lat);
        locLng = String(config.location.default.lng);
        coverageEnabled = config.coverage.enabled;
        coverageRadius = String(config.coverage.radiusMeters);
        bearingWedgeDeg = String(config.coverage.bearingWedgeDeg);
        alarmEnabled = config.alarm.enabled;
        alarmIntervalSec = String(config.alarm.intervalSec);
      } catch (err: any) {
        error = err?.message ?? 'Failed to load settings';
      }
    })();

    // Register the Ctrl+Shift+M shortcut
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });

  async function save() {
    saving = true;
    message = '';
    error = '';
    try {
      // Validate the location first, so a bad value saves nothing at all.
      const latText = locLat.trim();
      const lngText = locLng.trim();
      const lat = latText === '' ? NaN : Number(latText);
      const lng = lngText === '' ? NaN : Number(lngText);
      if (!isValidLatLng(lat, lng)) {
        throw new Error(
          'My location: latitude must be between -90 and 90, and longitude between -180 and 180.'
        );
      }

      const radiusText = coverageRadius.trim();
      const radius = radiusText === '' ? NaN : Number(radiusText);
      if (!Number.isFinite(radius) || radius <= 0 || radius > 500000) {
        throw new Error('Detection coverage: radius must be a number above 0 and at most 500000 meters.');
      }

      const wedgeText = bearingWedgeDeg.trim();
      const wedgeDeg = wedgeText === '' ? NaN : Number(wedgeText);
      if (!Number.isFinite(wedgeDeg) || wedgeDeg < 5 || wedgeDeg > 180) {
        throw new Error('Detection coverage: bearing wedge width must be a number between 5 and 180 degrees.');
      }

      // Clamp & validate filters
      const sig = Number(minSignalStrength);
      const conf = Math.max(0, Math.min(100, Number(minConfidence)));
      const stale = Math.max(1, Number(staleTimeoutSec));
      const hits = Math.max(1, Number(persistenceHits));
      const win = Math.max(1, Number(persistenceWindowSec));

      config.detector.host = host.trim();
      config.detector.port = Number(port);
      config.filters.minSignalStrength = Number.isFinite(sig) ? sig : -120;
      config.filters.minConfidence = conf;
      config.filters.staleTimeoutSec = stale;
      config.filters.persistenceHits = hits;
      config.filters.persistenceWindowSec = win;

      // Sync local state in case of clamping
      minConfidence = conf;
      staleTimeoutSec = stale;
      persistenceHits = hits;
      persistenceWindowSec = win;

      // Recording
      const recInterval = Math.max(1, Number(recordingIntervalSec));
      const recRetention = Math.max(0, Number(retentionMonths));
      config.recording.enabled = !!recordingEnabled;
      config.recording.intervalSec = Number.isFinite(recInterval) ? recInterval : 5;
      config.recording.retentionMonths = Number.isFinite(recRetention) ? recRetention : 6;
      // My location
      config.location.source = locSource;
      config.location.default.lat = lat;
      config.location.default.lng = lng;

      // Detection coverage
      config.coverage.enabled = !!coverageEnabled;
      config.coverage.radiusMeters = radius;
      config.coverage.bearingWedgeDeg = wedgeDeg;

      // Alarm
      const alarmInterval = Math.max(1, Number(alarmIntervalSec));
      config.alarm.enabled = !!alarmEnabled;
      config.alarm.intervalSec = Number.isFinite(alarmInterval) ? alarmInterval : 2;

      // Map
      config.map.online.apiKey = mapApiKey.trim();
      config.map.offline.styleUrl = mapOfflineUrl.trim();

      recordingIntervalSec = config.recording.intervalSec;
      retentionMonths = config.recording.retentionMonths;

      const result = await saveConfig();
      if (!result?.ok) throw new Error(result?.error || 'Save failed');

      message = result.path ? `Saved to ${result.path}` : 'Settings saved';
    } catch (err: any) {
      error = err?.message ?? 'Failed to save settings';
    } finally {
      saving = false;
    }
  }
</script>

<section class="settings-page">
  <div class="settings-stack">
    <!-- Connection -->
    <div class="card">
      <header class="card-head">
        <h2>Detector Connection</h2>
        <span class="hint">Persisted to config.json</span>
      </header>

      <div class="fields two-col">
        <label class="field">
          <span>Host</span>
          <input type="text" bind:value={host} placeholder="192.168.1.10" spellcheck="false" />
        </label>
        <label class="field">
          <span>Port</span>
          <input type="number" bind:value={port} min="1" max="65535" />
        </label>
      </div>
    </div>

    <!-- Recording -->
    <div class="card">
      <header class="card-head">
        <h2>Recording</h2>
        <span class="hint">SQLite</span>
      </header>

      <label class="checkbox-field">
        <input type="checkbox" bind:checked={recordingEnabled} />
        <span>Enabled</span>
      </label>

      <div class="fields two-col">
        <label class="field">
          <span>Write Interval (s)</span>
          <input type="number" bind:value={recordingIntervalSec} min="1" step="1" />
        </label>
        <label class="field">
          <span>Keep Data (months)</span>
          <input type="number" bind:value={retentionMonths} min="0" step="1" />
        </label>
      </div>

      <p class="help">
        Every filtered drone is written to SQLite at most once every
        <em>write interval</em> seconds. Data older than
        <em>keep data</em> months (0 = forever) is purged automatically
        at startup, daily, and when you save settings.
      </p>
    </div>

    <!-- My Location -->
    <div class="card">
      <header class="card-head">
        <h2>My Location</h2>
        <span class="hint">Blue marker on the map</span>
      </header>

      <div class="radio-group">
        <label class="radio">
          <input type="radio" bind:group={locSource} value="default" />
          <span>Default location</span>
        </label>
        <label class="radio">
          <input type="radio" bind:group={locSource} value="detector" />
          <span>From detector</span>
        </label>
      </div>

      <div class="fields even">
        <label class="field">
          <span>Default Latitude</span>
          <input type="text" inputmode="decimal" bind:value={locLat} placeholder="-6.200000" spellcheck="false" />
        </label>
        <label class="field">
          <span>Default Longitude</span>
          <input type="text" inputmode="decimal" bind:value={locLng} placeholder="106.800000" spellcheck="false" />
        </label>
      </div>

      <p class="help">
        On the map now:
        <em>
          {activeLocation.from === 'detector'
            ? 'detector position'
            : locSource === 'detector'
              ? 'default location (the detector has not reported a position yet)'
              : 'default location'}
        </em>
        ({activeLocation.lat.toFixed(6)}, {activeLocation.lng.toFixed(6)}).
        The default location is also the fallback when the source is the
        detector. The map never moves by itself; use the "My location" button
        on the map to center on it.
      </p>
    </div>

    <!-- Alarm -->
    <div class="card">
      <header class="card-head">
        <h2>Alarm</h2>
        <span class="hint">Periodic beep when drones are detected</span>
      </header>

      <label class="checkbox-field">
        <input type="checkbox" bind:checked={alarmEnabled} />
        <span>Enable alarm sound</span>
      </label>

      <label class="field">
        <span>Beep interval (seconds)</span>
        <input type="text" inputmode="decimal" bind:value={alarmIntervalSec} placeholder="2" spellcheck="false" />
      </label>

      <p class="help">
        A short beep sounds at this interval whenever at least one drone is
        detected. It stops as soon as the drone count reaches zero.
      </p>
    </div>

    <!-- Detection Coverage -->
    <div class="card">
      <header class="card-head">
        <h2>Detection Coverage</h2>
        <span class="hint">Transparent circle on the map</span>
      </header>

      <label class="checkbox-field">
        <input type="checkbox" bind:checked={coverageEnabled} />
        <span>Show coverage circle</span>
      </label>

      <label class="field">
        <span>Radius (meters)</span>
        <input type="text" inputmode="decimal" bind:value={coverageRadius} placeholder="2000" spellcheck="false" />
      </label>

      <label class="field">
        <span>Drone Bearing Wedge Width (degrees, 5-180)</span>
        <input type="text" inputmode="decimal" bind:value={bearingWedgeDeg} placeholder="30" spellcheck="false" />
      </label>

      <p class="help">
        The circle is drawn around the blue "my location" marker, so it follows
        the detector position when that is the location source. Each detected
        drone also draws a red wedge centered on its reported bearing; the
        wedge width controls how wide that indicator is.
      </p>
    </div>

    <!-- Map (hidden by default, Ctrl+Shift+M to toggle) -->
    <div class="card hidden-card" class:visible={showHidden}>
      <header class="card-head">
        <h2>Map</h2>
      </header>

      <label class="field">
        <span>MapTiler API Key (online maps)</span>
        <div class="key-row">
          <input type={showApiKey ? 'text' : 'password'} bind:value={mapApiKey}
                 placeholder="Your MapTiler API key" spellcheck="false" />
          <button type="button" class="toggle-btn" onclick={() => (showApiKey = !showApiKey)}>
            {showApiKey ? 'Hide' : 'Show'}
          </button>
        </div>
      </label>

      <label class="field">
        <span>Style URL (offline map)</span>
        <input type="text" bind:value={mapOfflineUrl}
               placeholder="http://localhost:3001/style/openmaptiles.json" spellcheck="false" />
      </label>

      <p class="help">
        Choose Satellite, Normal or Offline with the switcher on the map
        (Dashboard). Satellite and Normal use the MapTiler API key; Offline
        uses the style URL of your local tile server.
      </p>
    </div>

    <!-- Detection Filters (hidden by default, Ctrl+Shift+M to toggle) -->
    <div class="card hidden-card" class:visible={showHidden}>
      <header class="card-head">
        <h2>Detection Filters</h2>
      </header>

      <div class="fields three-col">
        <label class="field">
          <span>Min Signal (dBm)</span>
          <input type="number" bind:value={minSignalStrength} step="1" />
        </label>
        <label class="field">
          <span>Min Confidence (0-100)</span>
          <input type="number" bind:value={minConfidence} min="0" max="100" step="1" />
        </label>
        <label class="field">
          <span>Stale Timeout (s)</span>
          <input type="number" bind:value={staleTimeoutSec} min="1" step="1" />
        </label>
        <label class="field">
          <span>Persistence Hits</span>
          <input type="number" bind:value={persistenceHits} min="1" step="1" />
        </label>
        <label class="field">
          <span>Persistence Window (s)</span>
          <input type="number" bind:value={persistenceWindowSec} min="1" step="1" />
        </label>
      </div>

      <p class="help">
        Targets with signal or confidence below the threshold are discarded.
        A target must be sighted <em>persistence hits</em> times within
        <em>persistence window</em> seconds before it appears. Once visible,
        it vanishes after <em>stale timeout</em> seconds without an update.
      </p>
    </div>

    <button class="btn" onclick={save} disabled={saving}>
      {saving ? 'Saving…' : 'Save Settings'}
    </button>

    {#if message}
      <p class="status ok" role="status">{message}</p>
    {/if}
    {#if error}
      <p class="status err" role="alert">{error}</p>
    {/if}
  </div>
</section>

<style>
  .settings-page {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 32px 16px;
    overflow-y: auto;
  }

  .settings-stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    max-width: 520px;
  }

  /* ───── Cards ───── */
  .card {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow);
  }

  .hidden-card {
    display: none;
  }
  .hidden-card.visible {
    display: flex;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  h2 {
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .hint {
    font-size: 0.72rem;
    color: var(--text-faint);
  }

  /* ───── Fields ───── */
  .fields {
    display: grid;
    gap: 12px;
  }
  .fields.two-col {
    grid-template-columns: 1fr 120px;
  }
  .fields.three-col {
    grid-template-columns: repeat(3, 1fr);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field span {
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .fields.even {
    grid-template-columns: 1fr 1fr;
  }

  .radio-group {
    display: flex;
    gap: 20px;
  }
  .radio {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .radio input[type="radio"] {
    width: 14px;
    height: 14px;
    accent-color: var(--accent);
    cursor: pointer;
  }

  /* ───── Map card extras ───── */
  .key-row {
    display: flex;
    gap: 8px;
  }
  .key-row input {
    flex: 1;
  }
  .toggle-btn {
    padding: 5px 12px;
    font: inherit;
    font-size: 0.75rem;
    color: var(--text-muted);
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s var(--ease);
  }
  .toggle-btn:hover {
    background: var(--surface-3);
  }

  .checkbox-field {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .checkbox-field input[type="checkbox"] {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
    cursor: pointer;
  }

  input {
    width: 100%;
    padding: 9px 10px;
    font: inherit;
    font-family: var(--font-mono);
    font-size: 0.85rem;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    outline: none;
    transition: border-color 0.15s var(--ease), box-shadow 0.15s var(--ease);
  }
  input::placeholder {
    color: var(--text-faint);
  }
  input:hover {
    border-color: rgba(255, 255, 255, 0.22);
  }
  input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-glow);
  }

  .help {
    font-size: 0.75rem;
    line-height: 1.5;
    color: var(--text-faint);
    padding: 10px 12px;
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .help em {
    font-style: normal;
    color: var(--text-muted);
  }

  /* ───── Button ───── */
  .btn {
    padding: 11px 14px;
    font: inherit;
    font-weight: 600;
    color: #fff;
    background: var(--accent-gradient);
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
    box-shadow: 0 4px 16px var(--accent-glow);
    transition: transform 0.12s var(--ease), box-shadow 0.15s var(--ease), filter 0.15s var(--ease);
  }
  .btn:hover:not(:disabled) {
    filter: brightness(1.1);
    box-shadow: 0 6px 22px var(--accent-glow);
  }
  .btn:active:not(:disabled) {
    transform: translateY(1px);
  }
  .btn:focus-visible {
    outline: 2px solid var(--accent-2);
    outline-offset: 2px;
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  /* ───── Messages ───── */
  .status {
    padding: 9px 12px;
    font-size: 0.8rem;
    border-radius: var(--radius-sm);
  }
  .status.ok {
    color: var(--ok);
    background: rgba(52, 211, 153, 0.08);
    border: 1px solid rgba(52, 211, 153, 0.25);
  }
  .status.err {
    color: var(--danger);
    background: rgba(248, 113, 113, 0.08);
    border: 1px solid rgba(248, 113, 113, 0.25);
  }
</style>
