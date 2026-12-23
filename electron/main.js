// electron/main.js
import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import path from 'path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'url';
import detector from './detector_client.cjs';
import { initDb, insertDroneRecord, purgeOlderThan, closeDb, queryRecordsPage } from './db.js';

const { DetectorClient } = detector;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.argv.includes('--dev');

/** Retained across the application lifetime. */
const RETENTION_CHECK_MS = 24 * 60 * 60 * 1000; // 24 hours
let retentionTimer = null;

// Defaults shown in the UI; the user can change them before pressing "Connect".
const DEFAULT_HOST = process.env.DETECTOR_HOST || '127.0.0.1';
const DEFAULT_PORT = Number(process.env.DETECTOR_PORT) || 5555;

/** @type {InstanceType<typeof DetectorClient> | null} */
let detectorClient = null;

/** Send an event to every open renderer window. */
function broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
}

function detectorStatus() {
    return {
        state: detectorClient?.state ?? 'stopped',
        host: detectorClient?.host ?? DEFAULT_HOST,
        port: detectorClient?.port ?? DEFAULT_PORT,
        stats: detectorClient?.stats ?? null
    };
}

/** Absolute path to the persisted UI config file. */
function configPath() {
    return path.join(app.getPath('userData'), 'config.json');
}

/** Absolute path to the SQLite database. */
function dbPath() {
    return path.join(app.getPath('userData'), 'drones.db');
}

/** Read the current config so we can get retentionMonths. */
async function readConfigFile() {
    try {
        const raw = await fs.readFile(configPath(), 'utf8');
        return JSON.parse(raw);
    } catch {
        return {};
    }
}

/** Run the retention purge once, if configured. */
async function runRetentionCleanup() {
    const cfg = await readConfigFile();
    const months = cfg?.recording?.retentionMonths;
    if (months == null || months <= 0) return;

    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    const cutoffStr = cutoff.toISOString();

    try {
        const deleted = purgeOlderThan(cutoffStr);
        if (deleted > 0) {
            console.log(`[db] retention purge: deleted ${deleted} rows older than ${cutoffStr}`);
        }
    } catch (err) {
        console.error('[db] retention purge error:', err);
    }
}

function startRetentionTimer() {
    if (retentionTimer) clearInterval(retentionTimer);
    retentionTimer = setInterval(runRetentionCleanup, RETENTION_CHECK_MS);
}

/** Stop and discard the current client (if any). */
function disposeDetector() {
    if (!detectorClient) return;
    detectorClient.stop();
    detectorClient.removeAllListeners();
    detectorClient = null;
}

/** Create a client, forward all of its events to the renderer, and start it. */
function startDetector(host, port) {
    disposeDetector();

    const client = new DetectorClient({ host, port });
    detectorClient = client;

    client.on('state', (state) => broadcast('detector:state', state));
    client.on('malformed', (data, meta) => {
        console.warn('[detector] malformed frame:', data.reason, meta);
        broadcast('detector:malformed', { data, meta });
    });
    client.on('connect', () => broadcast('detector:connect', null));
    client.on('disconnect', (info) => broadcast('detector:disconnect', info));
    client.on('reconnecting', (info) => broadcast('detector:reconnecting', info));
    client.on('heartbeat', (data, meta) => broadcast('detector:heartbeat', { data, meta }));
    client.on('drone', (data, meta) => broadcast('detector:drone', { data, meta }));
    client.on('unknown', (data, meta) => broadcast('detector:unknown', { data, meta }));
    client.on('error', (err) => broadcast('detector:error', { message: err.message }));

    client.start();
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1024,
        height: 768,
        minWidth: 640,
        minHeight: 600,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    if (isDev) {
        win.loadURL('http://localhost:5173');
    } else {
        win.loadFile(path.join(__dirname, '../dist/index.html'));
    }
}

app.whenReady().then(() => {
    // Hide the File/Edit/View/Window/Help menu bar on Linux and Windows.
    // Kept in --dev (DevTools shortcuts) and on macOS (the system menu bar is
    // needed there for Cmd+Q, copy/paste, etc.).
    if (!isDev && process.platform !== 'darwin') {
        Menu.setApplicationMenu(null);
    }

    // ── Database ──
    const dbOk = initDb(dbPath());
    if (dbOk) {
        console.log('[db] opened', dbPath());
        runRetentionCleanup().then(() => startRetentionTimer());
    } else {
        console.warn('[db] recording is disabled because the database could not be opened');
    }

    // ── IPC ──
    ipcMain.handle('detector-start', (_event, opts) => {
        const host = typeof opts?.host === 'string' ? opts.host.trim() : '';
        const port = Number(opts?.port);

        if (!host) return { ok: false, error: 'Host is required', ...detectorStatus() };
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            return { ok: false, error: 'Port must be between 1 and 65535', ...detectorStatus() };
        }

        startDetector(host, port);
        return { ok: true, ...detectorStatus() };
    });

    ipcMain.handle('detector-stop', () => {
        disposeDetector();
        broadcast('detector:state', 'stopped');
        return { ok: true, ...detectorStatus() };
    });

    ipcMain.handle('detector-status', () => detectorStatus());

    ipcMain.handle('ping-device', () => ({
        status: detectorClient?.connected ? 'active' : 'disconnected',
        ...detectorStatus()
    }));

    ipcMain.handle('config-load', async () => {
        try {
            const raw = await fs.readFile(configPath(), 'utf8');
            return JSON.parse(raw);
        } catch (err) {
            if (err?.code === 'ENOENT') return null;
            console.error('[config] failed to load:', err);
            return null;
        }
    });

    ipcMain.handle('config-save', async (_event, config) => {
        try {
            await fs.writeFile(configPath(), JSON.stringify(config, null, 2), 'utf8');
            // Trigger retention cleanup after save so a lowered retention
            // period takes effect immediately.
            runRetentionCleanup().catch(() => {});
            return { ok: true, path: configPath() };
        } catch (err) {
            console.error('[config] failed to save:', err);
            return { ok: false, error: err?.message ?? 'Failed to save config' };
        }
    });

    // Fire‑and‑forget drone recording (non‑blocking, no return value).
    ipcMain.on('drone-record', (_event, record) => {
        // `uid` is the raw device field — can be genuinely null/blank.
        const uid = (typeof record?.uid === 'string' && record.uid.trim())
            ? record.uid.trim()
            : null;
        // `key` is the renderer's resolved tracking identifier (uid, else
        // targetId, else a sentinel); re-derive defensively if missing.
        const key = (typeof record?.key === 'string' && record.key.trim())
            ? record.key.trim()
            : (uid ?? (Number.isFinite(record?.targetId) ? String(Math.round(record.targetId)) : '__no_uid__'));

        const detected_at = new Date().toISOString();
        const id = insertDroneRecord({
            uid,
            key,
            targetId: Number.isFinite(record?.targetId) ? Math.round(record.targetId) : undefined,
            name: typeof record?.name === 'string' ? record.name : undefined,
            latitude: Number.isFinite(record?.latitude) ? record.latitude : undefined,
            longitude: Number.isFinite(record?.longitude) ? record.longitude : undefined,
            altitude: Number.isFinite(record?.altitude) ? Math.round(record.altitude) : undefined,
            heading: Number.isFinite(record?.heading) ? Math.round(record.heading) : undefined,
            distance: Number.isFinite(record?.distance) ? Math.round(record.distance) : undefined,
            signalStrength: Number.isFinite(record?.signalStrength) ? record.signalStrength : undefined,
            frequency: Number.isFinite(record?.frequency) ? record.frequency : undefined,
            detected_at
        });
        if (id === -1) console.warn('[db] failed to record drone', key);
    });

    // ── Record page queries (paginated) ──
    ipcMain.handle('records-query', (_event, opts) => {
        const page = Number.isFinite(opts?.page) ? Math.round(opts.page) : 1;
        const pageSize = Number.isFinite(opts?.pageSize) ? Math.round(opts.pageSize) : 100;
        return queryRecordsPage(page, pageSize);
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('before-quit', () => {
    disposeDetector();
    if (retentionTimer) clearInterval(retentionTimer);
    closeDb();
});

app.on('window-all-closed', () => {
    app.quit();
});
