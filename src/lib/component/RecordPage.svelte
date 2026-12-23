<script lang="ts">
  import { onMount } from 'svelte';

  type DroneRow = Record<string, any>;

  let rows = $state<DroneRow[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let error = $state('');

  let page = $state(1);
  let pageSize = $state(100);
  let totalPages = $derived(Math.max(1, Math.ceil(total / pageSize)));

  async function fetchPage(p: number) {
    loading = true;
    error = '';
    try {
      const result = await window.hardwareAPI.queryRecords({ page: p, pageSize });
      rows = result.rows;
      total = result.total;
      page = p;
    } catch (err: any) {
      error = err?.message ?? 'Failed to load records';
      rows = [];
      total = 0;
    } finally {
      loading = false;
    }
  }

  function refresh() {
    fetchPage(1);
  }

  function goTo(p: number) {
    if (p < 1 || p > totalPages || p === page) return;
    fetchPage(p);
  }

  onMount(() => {
    fetchPage(1);
  });

  /** Convert ISO UTC to local time for display. */
  function formatTime(iso: string): string {
    if (!iso) return '–';
    try { return new Date(iso).toLocaleString(); } catch { return iso; }
  }

  function formatCell(val: any): string {
    if (val == null) return '–';
    if (typeof val === 'number') {
      if (Math.abs(val) < 1 && val !== 0) return val.toFixed(6);
      if (Number.isInteger(val)) return val.toString();
      return val.toFixed(2);
    }
    return String(val);
  }

  /** Render an array of page number buttons near the current page. */
  function pageNumbers(): number[] {
    const pages: number[] = [];
    const TP = totalPages;
    const start = Math.max(1, page - 2);
    const end = Math.min(TP, page + 2);
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  }
</script>

<section class="record-page">
  <div class="toolbar">
    <div class="toolbar-left">
      <h2>Drone Records</h2>
      <span class="count">{total} total</span>
    </div>
    <div class="toolbar-right">
      <label class="limit-field">
        <span>Per page</span>
        <input type="number" bind:value={pageSize} min="10" max="500" step="10"
               onchange={() => refresh()} />
      </label>
      <button class="btn" onclick={refresh} disabled={loading}>
        {loading ? 'Loading…' : 'Refresh'}
      </button>
    </div>
  </div>

  {#if error}
    <p class="alert" role="alert">{error}</p>
  {/if}

  <div class="table-wrap">
    {#if loading && rows.length === 0}
      <p class="empty">Loading…</p>
    {:else if total === 0}
      <p class="empty">No records yet. Connect to a detector with recording enabled.</p>
    {:else}
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>UID</th>
            <th>Key</th>
            <th>Target ID</th>
            <th>Name</th>
            <th>Lat</th>
            <th>Lng</th>
            <th>Alt (MSL)</th>
            <th>Hdg</th>
            <th>Dist</th>
            <th>Sig (dBm)</th>
            <th>Freq</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.id)}
            <tr>
              <td class="time">{formatTime(row.detected_at)}</td>
              <td class="mono" title={row.uid}>{row.uid ?? '–'}</td>
              <td class="mono" title={row.key}>{row.key ?? '–'}</td>
              <td class="num">{formatCell(row.target_id)}</td>
              <td>{row.name ?? '–'}</td>
              <td class="num">{formatCell(row.latitude)}</td>
              <td class="num">{formatCell(row.longitude)}</td>
              <td class="num">{formatCell(row.altitude)}</td>
              <td class="num">{formatCell(row.heading)}</td>
              <td class="num">{formatCell(row.distance)}</td>
              <td class="num">{formatCell(row.signal_strength)}</td>
              <td class="num">{formatCell(row.frequency)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>

  {#if totalPages > 1}
    <nav class="pager" aria-label="Record pages">
      <button class="pager-btn" disabled={page <= 1} onclick={() => goTo(1)} title="First">&laquo;</button>
      <button class="pager-btn" disabled={page <= 1} onclick={() => goTo(page - 1)} title="Previous">&lsaquo;</button>

      {#each pageNumbers() as p}
        <button class="pager-btn" class:active={p === page} onclick={() => goTo(p)}>{p}</button>
      {/each}

      <button class="pager-btn" disabled={page >= totalPages} onclick={() => goTo(page + 1)} title="Next">&rsaquo;</button>
      <button class="pager-btn" disabled={page >= totalPages} onclick={() => goTo(totalPages)} title="Last">&raquo;</button>
    </nav>
  {/if}
</section>

<style>
  .record-page {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    overflow: hidden;
    padding: 16px;
    gap: 12px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
  }

  .toolbar-left {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  h2 {
    font-size: 0.85rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--text);
  }

  .count {
    font-size: 0.72rem;
    color: var(--text-faint);
  }

  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .limit-field {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.72rem;
    color: var(--text-muted);
  }
  .limit-field input {
    width: 52px;
    padding: 4px 6px;
    font: inherit;
    font-family: var(--font-mono);
    font-size: 0.78rem;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    outline: none;
    text-align: center;
  }
  .limit-field input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-glow);
  }

  .btn {
    padding: 6px 14px;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    color: #fff;
    background: var(--accent-gradient);
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
    box-shadow: 0 4px 16px var(--accent-glow);
    transition: transform 0.12s var(--ease), filter 0.15s var(--ease);
  }
  .btn:hover:not(:disabled) {
    filter: brightness(1.1);
  }
  .btn:active:not(:disabled) {
    transform: translateY(1px);
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .alert {
    padding: 8px 12px;
    font-size: 0.8rem;
    color: var(--danger);
    background: rgba(248, 113, 113, 0.08);
    border: 1px solid rgba(248, 113, 113, 0.25);
    border-radius: var(--radius-sm);
    flex-shrink: 0;
  }

  .table-wrap {
    flex: 1;
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow);
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 8px 10px;
    text-align: left;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  td {
    padding: 7px 10px;
    font-size: 0.78rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.03);
    white-space: nowrap;
  }
  tr:last-child td {
    border-bottom: none;
  }
  tr:hover td {
    background: rgba(255, 255, 255, 0.02);
  }

  .time {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 0.76rem;
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .num {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .empty {
    padding: 32px;
    text-align: center;
    font-size: 0.85rem;
    color: var(--text-faint);
  }

  /* ── Pager ── */
  .pager {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    flex-shrink: 0;
    padding: 6px 0;
  }

  .pager-btn {
    min-width: 32px;
    padding: 4px 8px;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: background 0.15s var(--ease), color 0.15s var(--ease);
  }
  .pager-btn:hover:not(:disabled) {
    color: var(--text);
    background: var(--surface-2);
  }
  .pager-btn.active {
    color: #fff;
    background: var(--accent-gradient);
    border-color: transparent;
  }
  .pager-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
</style>
