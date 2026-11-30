<script>
  import { onMount } from 'svelte';
  import ControlPanel from "./lib/component/ControlPanel.svelte";
  import Maps from "./lib/component/Maps.svelte";
  import RecordPage from "./lib/component/RecordPage.svelte";
  import SettingsPage from "./lib/component/SettingsPage.svelte";
  import logoPng from "./assets/ddetector.png";
  import { loadConfig } from "./lib/store/config.svelte";
  import { initDetector } from "./lib/store/detector.svelte";

  let page = $state('dashboard');

  onMount(() => {
    loadConfig().catch((err) => console.error('Failed to load config', err));
    // Subscribe to detector events once for the whole app lifetime.
    return initDetector();
  });
</script>

<main>
  <header class="topbar">
    <div class="brand">
      <img class="logo" src={logoPng} alt="SCM Drone Detector" />
      <div class="titles">
        <h1>SCM Drone Detector</h1>
      </div>
    </div>

    <nav class="nav" aria-label="Pages">
      <button class="nav-btn" class:active={page === 'dashboard'} onclick={() => (page = 'dashboard')}>Dashboard</button>
      <button class="nav-btn" class:active={page === 'record'} onclick={() => (page = 'record')}>Record</button>
      <button class="nav-btn" class:active={page === 'settings'} onclick={() => (page = 'settings')}>Settings</button>
    </nav>
  </header>

  <div class="content">
    {#if page === 'dashboard'}
      <div class="maps area">
        <Maps />
      </div>
      <div class="panel-area">
        <ControlPanel />
      </div>
    {:else if page === 'record'}
      <RecordPage />
    {:else if page === 'settings'}
      <SettingsPage />
    {/if}
  </div>
</main>

<style>
  main {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background:
      radial-gradient(1200px 600px at 10% -10%, rgba(109, 140, 255, 0.08), transparent 60%),
      var(--bg);
    color: var(--text);
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 20px;
    background: rgba(13, 16, 25, 0.7);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .nav {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 999px;
  }

  .nav-btn {
    padding: 6px 14px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.2s var(--ease), color 0.2s var(--ease);
  }

  .nav-btn:hover {
    color: var(--text);
    background: var(--surface-2);
  }

  .nav-btn.active {
    color: #fff;
    background: var(--accent-gradient);
  }

  .logo {
    width: 28px;
    height: 28px;
  }

  .titles {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }

  h1 {
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.01em;
  }

  .content {
    display: flex;
    flex: 1;
    gap: 10px;
    padding: 8px;
    overflow: hidden;
  }

  .maps.area {
    flex: 1;
    position: relative;
    min-width: 0;
    border-radius: var(--radius-lg);
    overflow: hidden;
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
  }

  .panel-area {
    width: 360px;
    max-width: 42vw;
    min-width: 300px;
    border-radius: var(--radius-lg);
    overflow: hidden;
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
  }
</style>
