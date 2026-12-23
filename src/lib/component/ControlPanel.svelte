<script lang="ts">
  import { onMount } from 'svelte';
  import { detector, isRunning, droneCount, toggleDetector } from '../store/detector.svelte';
  import { config } from '../store/config.svelte';

  let running = $derived(isRunning());
  let count = $derived(droneCount());
  let filtered = $derived(detector.filteredCount);

  /* ---- alarm ---- */
  let alarmTimer: ReturnType<typeof setInterval> | null = null;

  /** Vanilla beep using the Web Audio API; no external files needed. */
  function beep() {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880; // A5, short and attention-grabbing
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.15);
    } catch {
      // AudioContext is blocked until a user gesture in some browsers; silently ignore.
    }
  }

  /** Start or stop the periodic alarm based on drone count and config. */
  function syncAlarm() {
    const shouldRun = config.alarm.enabled && count > 0;

    if (shouldRun && !alarmTimer) {
      beep();
      alarmTimer = setInterval(beep, Math.max(1, config.alarm.intervalSec) * 1000);
    }
    if (!shouldRun && alarmTimer) {
      clearInterval(alarmTimer);
      alarmTimer = null;
    }
  }

  // React to config changes and drone count changes
  $effect(() => {
    void config.alarm.enabled;
    void config.alarm.intervalSec;
    void count;
    syncAlarm();
  });

  onMount(() => {
    return () => {
      if (alarmTimer) clearInterval(alarmTimer);
    };
  });
</script>

<aside class="control-panel">
  <!-- Connection + Heartbeat -->
  <section class="card">
    <header class="card-head">
      <h2>Connection</h2>
      <span class="pill {detector.state}">
        <span class="dot"></span>
        {detector.state}
      </span>
    </header>

    <button class="btn" class:stop={running} onclick={toggleDetector} disabled={detector.busy}>
      {running ? 'Disconnect' : 'Connect'}
    </button>

    {#if detector.error}
      <p class="alert" role="alert">{detector.error}</p>
    {/if}

    <hr class="sep" />

    {#if detector.heartbeat}
      <div class="stats">
        <div class="stat wide">
          <span class="stat-label">Position</span>
          <span class="stat-value mono">{detector.heartbeat.lat}, {detector.heartbeat.lng}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Azimuth</span>
          <span class="stat-value mono">{detector.heartbeat.azimuth}°</span>
        </div>
        <div class="stat">
          <span class="stat-label">Temp</span>
          <span class="stat-value mono">{detector.heartbeat.temperature ?? '–'}</span>
        </div>
      </div>
    {:else}
      <p class="empty">Waiting for heartbeat…</p>
    {/if}
  </section>

  <!-- Drones -->
  <section class="card grow">
    <header class="card-head">
      <h2>Targets</h2>
      <div class="count-row">
        <span class="count" class:alert-count={count > 0}>{count}</span>
        {#if filtered > 0}
          <span class="filtered" title="Dropped by threshold filters">{filtered} filtered</span>
        {/if}
      </div>
    </header>

    {#if count === 0 && filtered === 0}
      <p class="empty">No targets detected</p>
    {:else}
      <ul class="targets">
        {#each Object.values(detector.drones) as drone (drone.key)}
          <li>
            <div class="target-top">
              <strong>{drone.name || drone.key}</strong>
              <span class="tag">{drone.distance} m</span>
            </div>
            <div class="target-meta mono">
              <span>id: {drone.key}</span>
              <span>{drone.signalStrength ?? '–'} dBm</span>
            </div>
            <div class="target-meta mono">
              <span>Alt(MSL): {drone.alt ?? '–'}m</span>
              <span>{drone.heading}°</span>
            </div>
            <div class="target-stats mono">
              <span>{drone.lat}, {drone.lng}</span>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</aside>

<style>
  .control-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    height: 100%;
    overflow-y: auto;
    background: var(--surface);
  }

  /* ───── Cards ───── */
  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 10px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .card.grow {
    flex: 1;
    min-height: 140px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .sep {
    border: none;
    border-top: 1px solid var(--border);
    margin: 0;
  }

  h2 {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  /* ───── Status pill ───── */
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 0.72rem;
    font-weight: 500;
    text-transform: capitalize;
    color: var(--text-muted);
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--border);
  }
  .pill .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-faint);
  }
  .pill.connected {
    color: var(--ok);
    background: rgba(52, 211, 153, 0.08);
    border-color: rgba(52, 211, 153, 0.25);
  }
  .pill.connected .dot {
    background: var(--ok);
    box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.6);
    animation: pulse 2s infinite;
  }
  .pill.connecting,
  .pill.reconnecting {
    color: var(--warn);
    background: rgba(251, 191, 36, 0.08);
    border-color: rgba(251, 191, 36, 0.25);
  }
  .pill.connecting .dot,
  .pill.reconnecting .dot {
    background: var(--warn);
    animation: blink 1s infinite;
  }

  /* ───── Button ───── */
  .btn {
    padding: 10px 14px;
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
  .btn.stop {
    color: var(--danger);
    background: rgba(248, 113, 113, 0.1);
    border: 1px solid rgba(248, 113, 113, 0.35);
    box-shadow: none;
  }
  .btn.stop:hover:not(:disabled) {
    background: rgba(248, 113, 113, 0.18);
    box-shadow: none;
    filter: none;
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .alert {
    padding: 8px 10px;
    font-size: 0.8rem;
    color: var(--danger);
    background: rgba(248, 113, 113, 0.08);
    border: 1px solid rgba(248, 113, 113, 0.25);
    border-radius: var(--radius-sm);
  }

  /* ───── Device stats ───── */
  .device-name {
    font-size: 1rem;
    font-weight: 600;
  }
  .muted-inline {
    margin-left: 4px;
    font-size: 0.8rem;
    font-weight: 400;
    color: var(--text-faint);
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .stat.wide {
    grid-column: 1 / -1;
  }
  .stat-label {
    font-size: 0.68rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .stat-value {
    font-size: 0.85rem;
  }

  .mono {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  /* ───── Targets ───── */
  .count-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .count {
    min-width: 22px;
    padding: 1px 8px;
    text-align: center;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-muted);
    background: rgba(255, 255, 255, 0.05);
    border-radius: 999px;
  }
  .count.alert-count {
    color: var(--danger);
    background: rgba(248, 113, 113, 0.12);
  }
  .filtered {
    font-size: 0.68rem;
    color: var(--text-faint);
    padding: 1px 6px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--border);
    border-radius: 999px;
  }

  .targets {
    display: flex;
    flex-direction: column;
    gap: 8px;
    list-style: none;
  }
  .targets li {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid var(--danger);
    border-radius: var(--radius-sm);
    transition: border-color 0.15s var(--ease), transform 0.15s var(--ease);
  }
  .targets li:hover {
    border-color: var(--border-strong);
    border-left-color: var(--danger);
    transform: translateX(2px);
  }

  .target-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .target-top strong {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    flex-shrink: 0;
    padding: 1px 8px;
    font-size: 0.72rem;
    font-family: var(--font-mono);
    color: var(--accent-2);
    background: rgba(56, 208, 245, 0.1);
    border-radius: 999px;
  }
  .target-meta {
    display: flex;
    justify-content: space-between;
    font-size: 0.78rem;
    color: var(--text-muted);
  }
  .target-stats {
    display: flex;
    gap: 12px;
    font-size: 0.75rem;
    color: var(--text-faint);
  }

  .empty {
    padding: 14px 0;
    text-align: center;
    font-size: 0.82rem;
    color: var(--text-faint);
  }

  @keyframes pulse {
    0%   { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.55); }
    70%  { box-shadow: 0 0 0 7px rgba(52, 211, 153, 0); }
    100% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0); }
  }
  @keyframes blink {
    50% { opacity: 0.35; }
  }
</style>
