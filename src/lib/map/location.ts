/**
 * Work out where the "my location" marker goes.
 *
 * Source 'default':  the fixed point from the settings.
 * Source 'detector': the detector's reported position (from its heartbeat),
 *                    falling back to the default point until the detector has
 *                    reported a usable position.
 */

export type LocationSource = 'default' | 'detector';

export interface LocationConfig {
  source: LocationSource;
  default: { lat: number; lng: number };
}

export interface MyLocation {
  lat: number;
  lng: number;
  /** Where the point actually came from (may differ from the chosen source). */
  from: 'default' | 'detector';
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * A detector without a GPS fix commonly reports 0,0 ("null island"). That is
 * never a real position for this system, so treat it as "no position yet".
 */
function detectorHasFix(heartbeat: { lat?: unknown; lng?: unknown } | null | undefined): boolean {
  if (!heartbeat) return false;
  const { lat, lng } = heartbeat;
  if (!isValidLatLng(lat, lng)) return false;
  return !(lat === 0 && lng === 0);
}

export function resolveMyLocation(
  location: LocationConfig,
  heartbeat: { lat?: unknown; lng?: unknown } | null | undefined
): MyLocation {
  if (location.source === 'detector' && detectorHasFix(heartbeat)) {
    return { lat: heartbeat!.lat as number, lng: heartbeat!.lng as number, from: 'detector' };
  }
  return { lat: location.default.lat, lng: location.default.lng, from: 'default' };
}
