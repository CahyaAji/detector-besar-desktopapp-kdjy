/**
 * Resolve a MapLibre style URL from the application configuration.
 *
 * Online:  MapTiler, in one of two looks (requires an API key):
 *            - 'hybrid'  satellite imagery with labels
 *            - 'streets' normal OpenStreetMap-style map
 * Offline: a user-supplied style URL served by a local Go tile server.
 *
 * Returns `null` when the mode is 'online' but no API key is set, or when
 * the mode is 'offline' but no styleUrl is configured, so the Maps component
 * shows a placeholder instead of an error.
 */

export type MapMode = 'online' | 'offline';
export type OnlineStyle = 'hybrid' | 'streets';

export interface MapConfig {
  mode: MapMode;
  online: { apiKey: string; style: OnlineStyle };
  offline: { styleUrl: string };
}

/** MapTiler map IDs for each online look. */
const MAPTILER_MAP_ID: Record<OnlineStyle, string> = {
  hybrid: 'hybrid',
  streets: 'openstreetmap'
};

export function resolveStyleUrl(cfg: MapConfig): string | null {
  if (cfg.mode === 'online') {
    const key = (cfg.online?.apiKey || '').trim();
    if (!key) return null;
    const id = MAPTILER_MAP_ID[cfg.online?.style] ?? MAPTILER_MAP_ID.hybrid;
    return `https://api.maptiler.com/maps/${id}/style.json?key=${encodeURIComponent(key)}`;
  }

  // offline
  const url = (cfg.offline?.styleUrl || '').trim();
  return url || null;
}
