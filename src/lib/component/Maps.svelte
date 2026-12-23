<script lang="ts">
  import { onMount } from 'svelte';
  import { Map, Marker, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
  import type { GeoJSONSource } from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  // `?url` makes Vite serve the worker as a real JS file in dev and emit it as
  // a hashed asset in the build. MapLibre's default lookup (a sibling of its
  // own bundle) does not exist in either case, so the URL must be given.
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
  import { config as appConfig, configStatus, saveConfig } from '../store/config.svelte';
  import { resolveStyleUrl } from '../map/style';
  import { resolveMyLocation } from '../map/location';
  import { coverageGeoJSON } from '../map/circle';
  import { droneBearingWedgeGeoJSON } from '../map/wedges';
  import { detector } from '../store/detector.svelte';
  import droneSvgUrl from '../../assets/drone-marker.svg';

  setWorkerUrl(workerUrl);

  type MapChoice = 'satellite' | 'normal' | 'offline';

  const CHOICES: { id: MapChoice; label: string }[] = [
    { id: 'satellite', label: 'Satellite' },
    { id: 'normal', label: 'Normal' },
    { id: 'offline', label: 'Offline' }
  ];

  /** The single choice shown on the switcher, derived from the saved config. */
  let choice = $derived<MapChoice>(
    appConfig.map.mode === 'offline'
      ? 'offline'
      : appConfig.map.online.style === 'streets'
        ? 'normal'
        : 'satellite'
  );

  /** Apply a choice, restyle the map (via the $effect below) and persist it. */
  async function pick(next: MapChoice) {
    if (next === choice) return;
    if (next === 'offline') {
      appConfig.map.mode = 'offline';
    } else {
      appConfig.map.mode = 'online';
      appConfig.map.online.style = next === 'normal' ? 'streets' : 'hybrid';
    }
    try {
      await saveConfig();
    } catch (err) {
      console.error('[map] failed to save map choice', err);
    }
  }

  let container: HTMLDivElement;
  let map: Map | null = null;
  let myMarker: Marker | null = null;
  /** Live drone markers, keyed by uid. */
  let droneMarkers: Record<string, Marker> = {};
  let mapError = $state('');

  /** Where "my location" currently is (default point, or the detector's position). */
  function currentMyLocation() {
    return resolveMyLocation(appConfig.location, detector.heartbeat);
  }

  /** The only thing that moves the map to the user: the "My location" button. */
  function centerOnMyLocation() {
    if (!map) return;
    const loc = currentMyLocation();
    map.flyTo({ center: [loc.lng, loc.lat], zoom: Math.max(map.getZoom(), 14) });
  }

  // Primitive values, so effects below only rerun when the position really
  // changes, not on every heartbeat.
  let myLat = $derived(currentMyLocation().lat);
  let myLng = $derived(currentMyLocation().lng);

  const COVERAGE_SOURCE = 'coverage';
  const DRONE_WEDGE_SOURCE = 'drone-bearing-wedges';

  /**
   * Draw (or update) the detection-coverage circle around "my location".
   * Switching Satellite / Normal / Offline replaces the whole style, which
   * deletes custom sources and layers, so this also runs on every `style.load`.
   */
  function syncCoverage() {
    if (!map) return;
    const data = coverageGeoJSON(
      myLat,
      myLng,
      appConfig.coverage.radiusMeters,
      appConfig.coverage.enabled
    );
    try {
      const source = map.getSource(COVERAGE_SOURCE) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
      } else {
        map.addSource(COVERAGE_SOURCE, { type: 'geojson', data });
      }
      ensureCoverageLayers();
    } catch {
      // The style is still loading; the `style.load` handler tries again.
    }
  }

  /**
   * The font to use for the ring labels. The labels must use a font the
   * current style's glyph server really has, so reuse one the style already
   * uses for its own labels. Fallback is a common OpenMapTiles font.
   */
  function styleLabelFont(): string[] {
    const layers = map?.getStyle()?.layers ?? [];
    for (const layer of layers) {
      const font = (layer as { layout?: Record<string, unknown> }).layout?.['text-font'];
      if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) {
        return font as string[];
      }
    }
    return ['Open Sans Regular'];
  }

  const LABEL_BG_IMAGE = 'coverage-label-bg';

  /**
   * Rounded dark box with a blue edge, used as the background of the ring
   * labels (MapLibre has no text background, so the box is an icon stretched
   * to fit the text). Drawn at 2x for sharpness; the corners stay fixed and
   * only the middle stretches.
   */
  function addLabelBackground() {
    if (!map || map.hasImage(LABEL_BG_IMAGE)) return;
    const size = 40; // device pixels, shown at pixelRatio 2 => 20 css px
    const radius = 10;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.beginPath();
    ctx.roundRect(1, 1, size - 2, size - 2, radius);
    ctx.fillStyle = 'rgba(13, 16, 25, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(66, 133, 244, 0.9)';
    ctx.stroke();
    map.addImage(LABEL_BG_IMAGE, ctx.getImageData(0, 0, size, size), {
      pixelRatio: 2,
      stretchX: [[radius, size - radius]],
      stretchY: [[radius, size - radius]],
      content: [radius, radius, size - radius, size - radius]
    });
  }

  /** Add whichever coverage layers are missing (each is added at most once). */
  function ensureCoverageLayers() {
    if (!map) return;

    // The coverage circle itself: translucent fill and a thin outline.
    if (!map.getLayer('coverage-fill')) {
      map.addLayer({
        id: 'coverage-fill',
        type: 'fill',
        source: COVERAGE_SOURCE,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#4285f4', 'fill-opacity': 0.22 }
      });
    }
    if (!map.getLayer('coverage-line')) {
      map.addLayer({
        id: 'coverage-line',
        type: 'line',
        source: COVERAGE_SOURCE,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'line-color': '#4285f4', 'line-width': 1.5, 'line-opacity': 0.95 }
      });
    }

    // Range rings: a thin line every 1 km (wider only for very large radii).
    if (!map.getLayer('coverage-rings')) {
      map.addLayer({
        id: 'coverage-rings',
        type: 'line',
        source: COVERAGE_SOURCE,
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': '#4285f4', 'line-width': 2, 'line-opacity': 0.7 }
      });
    }

    // Distance labels ("1 km", "2 km" ...) on each ring, due north. Text needs
    // the style to define glyphs; without them, skip the labels rather than
    // make the map report an error.
    if (!map.getLayer('coverage-labels') && map.getStyle()?.glyphs) {
      addLabelBackground();
      map.addLayer({
        id: 'coverage-labels',
        type: 'symbol',
        source: COVERAGE_SOURCE,
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': styleLabelFont(),
          'text-size': 12,
          'text-anchor': 'center',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          // The dark box behind the text, fitted to it and centered on the ring.
          'icon-image': LABEL_BG_IMAGE,
          'icon-text-fit': 'both',
          'icon-text-fit-padding': [1, 5, 1, 5],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true
        },
        paint: {
          'text-color': '#ffffff'
        }
      });
    }
  }

  /** Add the drone bearing-wedge layers if missing (style switches wipe them). */
  function ensureDroneWedgeLayer() {
    if (!map) return;
    if (!map.getLayer('drone-bearing-wedges')) {
      map.addLayer({
        id: 'drone-bearing-wedges',
        type: 'fill',
        source: DRONE_WEDGE_SOURCE,
        paint: {
          'fill-color': '#f87171',
          'fill-opacity': 0.55
        }
      });
    }
    // A solid outline makes the wedge read as a bold, clearly-bounded shape
    // rather than just a soft tint.
    if (!map.getLayer('drone-bearing-wedges-outline')) {
      map.addLayer({
        id: 'drone-bearing-wedges-outline',
        type: 'line',
        source: DRONE_WEDGE_SOURCE,
        paint: {
          'line-color': '#f87171',
          'line-width': 2.5,
          'line-opacity': 1
        }
      });
    }
  }

  /**
   * Draw (or update) each currently-tracked drone's bearing wedge: a narrow
   * pie slice around "my location", centered exactly on that drone's
   * detector-reported `heading`. A wedge disappears the instant its drone
   * leaves `detector.drones` — same lifecycle as the Targets list. Also
   * re-added on every `style.load`, same as the coverage circle.
   */
  function syncDroneWedges() {
    if (!map) return;
    const data = droneBearingWedgeGeoJSON(
      myLat,
      myLng,
      appConfig.coverage.radiusMeters,
      appConfig.coverage.bearingWedgeDeg,
      detector.drones
    );
    try {
      const source = map.getSource(DRONE_WEDGE_SOURCE) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
      } else {
        map.addSource(DRONE_WEDGE_SOURCE, { type: 'geojson', data });
      }
      ensureDroneWedgeLayer();
    } catch {
      // The style is still loading; the `style.load` handler tries again.
    }
  }

  // Persist view state across component re-mounts (e.g. page switches).
  // Seeded from the configured "my location" so the very first render centers
  // on the user's default point rather than a hardcoded fallback.
  let lastCenter: { lng: number; lat: number } = (() => {
    const loc = currentMyLocation();
    return { lng: loc.lng, lat: loc.lat };
  })();
  let lastZoom = 12;

  // The persisted config loads asynchronously (an IPC round-trip), and this
  // component's `onMount` can run before that finishes, so `lastCenter` above
  // may have been seeded from the built-in placeholder rather than the real
  // saved default. If so, snap to the real point once config loads (handled
  // by the $effect below), unless the user has already moved the view.
  let needsCenterCorrection = !configStatus.loaded;
  let userMoved = false;

  onMount(() => {
    map = new Map({
      container,
      center: [lastCenter.lng, lastCenter.lat],
      zoom: lastZoom,
      style: { version: 8, sources: {}, layers: [] } // empty until style is resolved
    });

    map.addControl(new NavigationControl(), 'top-left');
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-right');

    // A new style (map-type switch) wipes custom layers: put the coverage
    // circle and drone bearing wedges back.
    map.on('style.load', () => {
      syncCoverage();
      syncDroneWedges();
    });

    // These only fire from real pointer/wheel/keyboard input, never from
    // `jumpTo`/`flyTo`/`setCenter`, so they reliably mark "the user has taken
    // over the view" and stop the one-time config-load correction below.
    map.on('dragstart', () => { userMoved = true; });
    map.on('zoomstart', () => { userMoved = true; });
    map.on('rotatestart', () => { userMoved = true; });
    map.on('pitchstart', () => { userMoved = true; });

    // Track view changes for persistence across page switches
    map.on('moveend', () => {
      if (!map) return;
      const c = map.getCenter();
      lastCenter = { lng: c.lng, lat: c.lat };
      lastZoom = map.getZoom();
    });

    // Show error overlay when the map itself fails
    map.on('error', (e: any) => {
      // DIAGNOSTIC: log exactly which request failed and why.
      const err = e?.error;
      const canonical = e?.tile?.tileID?.canonical;
      console.error('[map] error', {
        message: err?.message,
        name: err?.name,
        status: err?.status,
        url: err?.url,
        sourceId: e?.sourceId,
        tile: canonical ? `${canonical.z}/${canonical.x}/${canonical.y}` : undefined
      });
      mapError = 'Map failed to load (check API key or network)';
    });

    return () => {
      myMarker?.remove();
      myMarker = null;
      for (const m of Object.values(droneMarkers)) m.remove();
      droneMarkers = {};
      map?.remove();
      map = null;
    };
  });

  // Keep the blue "my location" marker in sync with the source and the detector.
  // It only moves the marker, never the map view.
  $effect(() => {
    const loc = currentMyLocation();
    if (!map) return;

    if (!myMarker) {
      const el = document.createElement('div');
      el.className = 'my-location-dot';
      el.setAttribute('aria-label', 'My location');
      myMarker = new Marker({ element: el, anchor: 'center' }).setLngLat([loc.lng, loc.lat]).addTo(map);
    } else {
      myMarker.setLngLat([loc.lng, loc.lat]);
    }
  });

  // One-time correction: if the map was created before `loadConfig()`
  // finished, re-center on the real configured location as soon as it's
  // available, as long as the user hasn't already taken over the view.
  $effect(() => {
    const loaded = configStatus.loaded;
    if (!map || !needsCenterCorrection || !loaded) return;
    needsCenterCorrection = false;
    if (userMoved) return;
    const loc = currentMyLocation();
    map.jumpTo({ center: [loc.lng, loc.lat] });
    lastCenter = { lng: loc.lng, lat: loc.lat };
  });

  /** Only show drone markers at non‑zero coordinates. */
  function hasValidPosition(drone: any): boolean {
    const lat = parseFloat(drone.lat);
    const lng = parseFloat(drone.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    return !(lat === 0 && lng === 0);
  }

  /** Build the DOM element for a drone marker (SVG + red ring + label). */
  function buildDroneMarkerEl(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'drone-marker-wrap';

    const dot = document.createElement('div');
    dot.className = 'drone-marker-dot';

    const img = document.createElement('img');
    img.src = droneSvgUrl;
    img.alt = 'Drone';
    img.className = 'drone-marker-icon';

    const label = document.createElement('span');
    label.className = 'drone-marker-label';

    wrap.appendChild(dot);
    wrap.appendChild(img);
    wrap.appendChild(label);

    return wrap;
  }

  /** Add, move or remove drone markers to match the current drone set. */
  function syncDroneMarkers() {
    if (!map) return;

    const drones = detector.drones;
    const seen = new Set<string>();

    for (const [key, drone] of Object.entries(drones)) {
      seen.add(key);
      if (!hasValidPosition(drone)) continue;

      const lat = parseFloat(drone.lat);
      const lng = parseFloat(drone.lng);

      let marker = droneMarkers[key];
      if (!marker) {
        const el = buildDroneMarkerEl();
        marker = new Marker({ element: el, anchor: 'bottom' })
          .setLngLat([lng, lat])
          .addTo(map);
        droneMarkers[key] = marker;
      } else {
        marker.setLngLat([lng, lat]);
      }

      const labelEl = marker.getElement().querySelector('.drone-marker-label') as HTMLElement | null;
      if (labelEl) {
        const dist = drone.distance != null ? `${drone.distance} m` : '';
        // `drone.uid` (the raw device field) can be blank; `drone.key` is
        // always set, so it's the reliable fallback when there's no name.
        labelEl.textContent = [drone.name || drone.key, dist].filter(Boolean).join(' · ');
      }
    }

    for (const [key, marker] of Object.entries(droneMarkers)) {
      if (!seen.has(key)) {
        marker.remove();
        delete droneMarkers[key];
      }
    }
  }

  // Keep drone markers in sync with the detector store
  $effect(() => {
    void detector.drones;
    syncDroneMarkers();
  });

  // Keep each drone's bearing wedge in sync: which drones have one (and at
  // what exact heading) depends on `detector.drones`; the wedge itself
  // follows "my location", the coverage radius, and the configured width.
  $effect(() => {
    void detector.drones;
    void myLat;
    void myLng;
    void appConfig.coverage.radiusMeters;
    void appConfig.coverage.bearingWedgeDeg;
    syncDroneWedges();
  });

  // Redraw the coverage circle when its position, radius or visibility changes.
  $effect(() => {
    void myLat;
    void myLng;
    void appConfig.coverage.enabled;
    void appConfig.coverage.radiusMeters;
    syncCoverage();
  });

  // When the config changes, resolve and apply the style.
  $effect(() => {
    const styleUrl = resolveStyleUrl(appConfig.map);
    if (!map) return;

    if (!styleUrl) {
      mapError =
        appConfig.map.mode === 'offline'
          ? 'Set the offline style URL in Settings'
          : 'Set your MapTiler API key in Settings';
      return;
    }

    mapError = '';
    try {
      map.setStyle(styleUrl, { diff: false });
    } catch {
      // setStyle throws when the style URL is invalid
    }
  });
</script>

<div class="map-wrap">
  <div bind:this={container} class="map-container"></div>

  {#if mapError}
    <div class="map-overlay">
      <p>{mapError}</p>
    </div>
  {/if}

  <!-- Floating map-type switcher, in front of the map and the error overlay -->
  <div class="map-switcher" role="group" aria-label="Map type">
    {#each CHOICES as c (c.id)}
      <button type="button" class="switch-btn" class:active={choice === c.id} onclick={() => pick(c.id)}>
        {c.label}
      </button>
    {/each}
  </div>

  <button type="button" class="my-location-btn" onclick={centerOnMyLocation}
          title="My location" aria-label="Center map on my location">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.5" />
      <circle cx="12" cy="12" r="8" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  </button>
</div>

<style>
  .map-wrap {
    position: relative;
    width: 100%;
    height: 100%;
  }

  .map-container {
    width: 100%;
    height: 100%;
  }

  .map-overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgba(7, 9, 16, 0.85);
    pointer-events: none; /* clicks pass through to the map */
  }

  .map-switcher {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 5; /* above MapLibre controls and the error overlay */
    display: flex;
    gap: 2px;
    padding: 3px;
    background: rgba(13, 16, 25, 0.85);
    backdrop-filter: blur(8px);
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    box-shadow: var(--shadow);
  }

  .switch-btn {
    padding: 5px 12px;
    font: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text-muted);
    background: transparent;
    border: none;
    border-radius: 999px;
    cursor: pointer;
    transition: background 0.15s var(--ease), color 0.15s var(--ease);
  }
  .switch-btn:hover:not(.active) {
    color: var(--text);
    background: rgba(255, 255, 255, 0.06);
  }
  .switch-btn.active {
    color: #fff;
    background: var(--accent-gradient);
  }

  /* "My location" button, under the map-type switcher */
  .my-location-btn {
    position: absolute;
    top: 52px;
    right: 10px;
    z-index: 5;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    color: var(--text-muted);
    background: rgba(13, 16, 25, 0.85);
    backdrop-filter: blur(8px);
    border: 1px solid var(--border-strong);
    border-radius: 50%;
    box-shadow: var(--shadow);
    cursor: pointer;
    transition: color 0.15s var(--ease), background 0.15s var(--ease);
  }
  .my-location-btn:hover {
    color: #fff;
    background: rgba(13, 16, 25, 1);
  }

  /* The blue dot is a MapLibre marker created in script, outside this
     component's scoped styles, so it needs :global. Do not set `transform`
     here: MapLibre positions the marker with it. */
  /* Drone marker: SVG icon with a red pulsing ring behind it */
  :global(.drone-marker-wrap) {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 52px; /* match the ring size */
  }

  :global(.drone-marker-dot) {
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 52px;
    height: 52px;
    border: 3px solid rgba(248, 113, 113, 0.7);
    border-radius: 50%;
    animation: drone-pulse 2s infinite;
    pointer-events: none;
  }

  @keyframes drone-pulse {
    0%   { box-shadow: 0 0 0 0 rgba(248, 113, 113, 0.45); }
    70%  { box-shadow: 0 0 0 14px rgba(248, 113, 113, 0); }
    100% { box-shadow: 0 0 0 0 rgba(248, 113, 113, 0); }
  }

  :global(.drone-marker-icon) {
    position: relative;
    z-index: 1;
    width: 36px;
    height: 36px;
    pointer-events: none;
  }

  :global(.drone-marker-label) {
    margin-top: 1px;
    padding: 1px 6px;
    font-size: 0.65rem;
    font-family: var(--font-mono);
    color: #fff;
    background: rgba(13, 16, 25, 0.85);
    border: 1px solid rgba(248, 113, 113, 0.3);
    border-radius: 999px;
    white-space: nowrap;
    pointer-events: none;
  }

  :global(.my-location-dot) {
    width: 16px;
    height: 16px;
    background: #4285f4;
    border: 2px solid #fff;
    border-radius: 50%;
    box-shadow:
      0 0 0 8px rgba(66, 133, 244, 0.25),
      0 1px 4px rgba(0, 0, 0, 0.5);
    pointer-events: none;
  }

  .map-overlay p {
    padding: 12px 20px;
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
</style>
