// electron/preload.cjs
// Preload scripts run in a sandboxed context and must be CommonJS (no ESM `import`).
// The preload only bridges IPC; the TCP client itself lives in the main process.
const { contextBridge, ipcRenderer } = require('electron');

const DETECTOR_EVENTS = [
    'state',
    'malformed',
    'connect',
    'disconnect',
    'reconnecting',
    'heartbeat',
    'drone',
    'unknown',
    'error'
];

contextBridge.exposeInMainWorld('hardwareAPI', {
    pingDevice: () => ipcRenderer.invoke('ping-device'),

    /** Connect to the detector. Resolves with { ok, error?, state, host, port, stats }. */
    connectDetector: (host, port) => ipcRenderer.invoke('detector-start', { host, port }),
    /** Disconnect from the detector and stop auto-reconnecting. */
    disconnectDetector: () => ipcRenderer.invoke('detector-stop'),
    /** Current state / host / port / stats without changing anything. */
    getDetectorStatus: () => ipcRenderer.invoke('detector-status'),

    /** Load the persisted UI config from config.json. */
    loadConfig: () => ipcRenderer.invoke('config-load'),
    /** Persist the UI config to config.json. */
    saveConfig: (config) => ipcRenderer.invoke('config-save', config),

    /**
     * Subscribe to a detector event. Returns an unsubscribe function.
     * @param {string} event one of DETECTOR_EVENTS
     * @param {(payload: any) => void} callback
     */
    onDetector: (event, callback) => {
        if (!DETECTOR_EVENTS.includes(event)) {
            throw new Error(`Unknown detector event: ${event}`);
        }
        const channel = `detector:${event}`;
        const listener = (_e, payload) => callback(payload);
        ipcRenderer.on(channel, listener);
        return () => ipcRenderer.removeListener(channel, listener);
    },

    /**
     * Record a filtered drone sighting into the SQLite database.
     * Fire‑and‑forget — the renderer does not wait for a result.
     * @param {{ uid?: string | null; key: string; targetId?: number; name?: string; latitude?: number; longitude?: number; altitude?: number; heading?: number; distance?: number; signalStrength?: number; frequency?: number }} record
     */
    recordDrone: (record) => ipcRenderer.send('drone-record', record),

    /** Paginated drone records from SQLite. Pass { page, pageSize }. Returns { rows, total }. */
    queryRecords: (opts) => ipcRenderer.invoke('records-query', opts)
});
