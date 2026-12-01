# Drone Detector System — Electron UI

Desktop application for the SCM drone detection system. Connects to a detector
over TCP, shows live targets on a MapLibre map, records filtered detections to
SQLite, and provides an audible alarm.

## Prerequisites

- **Node.js 24+** (required by Electron 45)
- **npm 10+**

## Quick start (development)

```bash
git clone <repo-url>
cd dblocker-ui-electronjs
npm install
npm run dev
```

Vite starts on [`http://localhost:5173`](http://localhost:5173), then Electron
opens a window loading that URL.

- Edit `.svelte` / `.ts` files → Vite hot-reloads the renderer.
- Edit files in `electron/` (`.js`, `.cjs`) → restart the whole `npm run dev`.

## Build for Ubuntu

```bash
# Prerequisites
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# Clone and install
git clone <repo-url> dblocker-ui-electronjs
cd dblocker-ui-electronjs
npm install

# Production build
npm run dist
```

`npm run dist` runs `vite build` then calls `electron-builder`. The build
configuration is already provided in `package.json`. The top-level
`desktopName` and `linux.syncDesktopName` keep the Linux desktop entry aligned
with Electron's application ID.

```json
{
  "desktopName": "Drone Detector.desktop",
  "build": {
    "appId": "com.scm.dblocker",
    "productName": "Drone Detector",
    "directories": { "output": "release" },
    "linux": {
      "target": ["AppImage", "deb"],
      "category": "Utility",
      "syncDesktopName": true
    }
  }
}
```

Output:
- `release/Drone Detector-1.0.0.AppImage` — portable
- `release/scm-drone-detector_1.0.0_amd64.deb` — installable (`sudo dpkg -i`)

No native modules to rebuild — `maplibre-gl` is pure JS and SQLite
(`node:sqlite`) is built into Node 24.

## File locations (user data)

| What | macOS | Ubuntu |
|---|---|---|
| App settings | `~/Library/Application Support/dblocker-ui-electronjs/config.json` | `~/.config/dblocker-ui-electronjs/config.json` |
| Drone records | `~/Library/Application Support/dblocker-ui-electronjs/drones.db` | `~/.config/dblocker-ui-electronjs/drones.db` |
| Map tile cache | `~/Library/Application Support/dblocker-ui-electronjs/IndexedDB/` | `~/.config/dblocker-ui-electronjs/IndexedDB/` |

## Map modes

| Mode | Description | Needs internet? |
|---|---|---|
| **Offline** | Local Go tile server (`http://localhost:3001`) | No |
| **Satellite** | MapTiler hybrid (satellite + labels) | Yes + API key |
| **Normal** | MapTiler OpenStreetMap-style | Yes + API key |

The app defaults to Offline mode. The map-type switcher is on the Dashboard
(top-right of the map). Set the offline style URL and MapTiler API key in
Settings → Map (press `Ctrl+Shift+M` on the Settings page to reveal).

## Settings pages (visible by default)

- **Detector Connection** — host and port for the TCP detector
- **Recording** — enable/disable, write interval, data retention
- **My Location** — default coordinates or live detector position
- **Detection Coverage** — transparent circle with range rings
- **Alarm** — periodic beep when drones are detected

## Hidden settings (Ctrl+Shift+M on the Settings page)

- **Map** — MapTiler API key and offline style URL
- **Detection Filters** — signal strength, confidence, stale timeout, persistence

## Offline behavior

| Feature | Works offline? |
|---|---|
| Map (Offline mode, Go server on localhost) | ✅ |
| Map (Online Satellite / Normal) | ❌ Error overlay |
| Detector connection (TCP to 127.0.0.1) | ✅ |
| SQLite recording + Record page | ✅ |
| All Settings pages | ✅ |
| Alarm sound (Web Audio API) | ✅ |
| My-location marker | ✅ (falls back to default) |

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Vite + Electron in dev mode |
| `npm run build` | Vite production build only |
| `npm run dist` | Build + package with electron-builder |
| `npm run check` | Type-check Svelte and TypeScript |

## Clear caches

```bash
# Vite pre-bundle + TypeScript + dist
rm -rf node_modules/.vite node_modules/.tmp dist

# Electron cache (macOS / Ubuntu)
rm -rf ~/Library/Caches/electron       # macOS
rm -rf ~/.cache/electron               # Ubuntu

# Map tile cache (inside userData)
# macOS
rm -rf ~/Library/Application\ Support/dblocker-ui-electronjs/IndexedDB/
# Ubuntu
rm -rf ~/.config/dblocker-ui-electronjs/IndexedDB/
```

Your `config.json` and `drones.db` are in the same userData folder — do **not**
delete them unless you want to reset your settings or drone records.

## Tech stack

- **Svelte 5** (UI framework)
- **MapLibre GL 6** (maps)
- **Electron 45** (desktop shell)
- **Vite 8** (bundler)
- **node:sqlite / DatabaseSync** (built-in, no native rebuild)
- **TypeScript 6**
