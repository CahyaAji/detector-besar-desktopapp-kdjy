/**
 * Geometry for the detection-coverage circle and its range rings.
 *
 * MapLibre's own `circle` layer is sized in screen pixels, so it would not
 * stay a real-world radius while zooming. Polygons and lines whose vertices
 * sit at a true ground distance from the center do, so everything here is
 * built as GeoJSON in geographic coordinates.
 */

const EARTH_RADIUS_M = 6371008.8; // mean Earth radius (IUGG)

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Range rings are drawn every 1 km, widened only when there would be too many. */
const RING_STEP_M = 1000;
const MAX_RINGS = 20;
const WIDER_STEPS_M = [2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];

/**
 * Point `distanceMeters` from (lat, lng) along bearing `bearingDeg` (0 =
 * north, clockwise), via the spherical destination-point formula.
 * Returns [lng, lat] (GeoJSON coordinate order).
 */
export function destinationPoint(
  lat: number,
  lng: number,
  bearingDeg: number,
  distanceMeters: number
): [number, number] {
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);
  const bearing = toRad(bearingDeg);
  const angular = distanceMeters / EARTH_RADIUS_M;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) +
      Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2)
    );
  // Normalise longitude to [-180, 180].
  const lngDeg = ((toDeg(lng2) + 540) % 360) - 180;
  return [lngDeg, toDeg(lat2)];
}

/**
 * Ring of [lng, lat] points, each `radiusMeters` from the center along a
 * great circle (spherical destination-point formula). The ring is closed:
 * the last point equals the first, as GeoJSON requires. The first point is
 * due north of the center (bearing 0).
 */
export function circleRing(
  lat: number,
  lng: number,
  radiusMeters: number,
  steps = 96
): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const bearingDeg = (360 * i) / steps;
    ring.push(destinationPoint(lat, lng, bearingDeg, radiusMeters));
  }
  ring.push(ring[0]);
  return ring;
}

/**
 * Distances (meters) of the range rings: every 1 km up to the radius. A huge
 * radius would mean hundreds of rings, so beyond MAX_RINGS the spacing widens
 * to the next round step (2, 5, 10, 20 ... km).
 */
export function rangeRingDistances(radiusMeters: number): number[] {
  if (!Number.isFinite(radiusMeters) || radiusMeters < RING_STEP_M) return [];

  let step = RING_STEP_M;
  if (Math.floor(radiusMeters / step) > MAX_RINGS) {
    step = WIDER_STEPS_M.find((s) => Math.floor(radiusMeters / s) <= MAX_RINGS) ?? radiusMeters;
  }

  const distances: number[] = [];
  // Small tolerance so a radius that is an exact multiple keeps its last ring.
  for (let d = step; d <= radiusMeters + 1e-6; d += step) distances.push(d);
  return distances;
}

/** The small slice of GeoJSON used here (assignable to MapLibre's setData). */
type Props = Record<string, string | number>;

export type CoverageFeature =
  | {
      type: 'Feature';
      properties: Props;
      geometry: { type: 'Polygon'; coordinates: [number, number][][] };
    }
  | {
      type: 'Feature';
      properties: Props;
      geometry: { type: 'LineString'; coordinates: [number, number][] };
    }
  | {
      type: 'Feature';
      properties: Props;
      geometry: { type: 'Point'; coordinates: [number, number] };
    };

export interface CoverageCollection {
  type: 'FeatureCollection';
  features: CoverageFeature[];
}

/**
 * Everything the coverage layers draw, in one collection:
 *  - one Polygon: the coverage circle itself (fill and outline),
 *  - a LineString per range ring,
 *  - a Point per ring, due north on the ring, carrying its "N km" label.
 * Empty when disabled or when the radius is not a positive number.
 */
export function coverageGeoJSON(
  lat: number,
  lng: number,
  radiusMeters: number,
  enabled: boolean
): CoverageCollection {
  if (!enabled || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const features: CoverageFeature[] = [
    {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [circleRing(lat, lng, radiusMeters)] }
    }
  ];

  for (const d of rangeRingDistances(radiusMeters)) {
    const ring = circleRing(lat, lng, d);
    features.push({
      type: 'Feature',
      properties: { kind: 'ring' },
      geometry: { type: 'LineString', coordinates: ring }
    });
    features.push({
      type: 'Feature',
      properties: { kind: 'label', label: `${d / 1000} km` },
      geometry: { type: 'Point', coordinates: ring[0] } // due north on the ring
    });
  }

  return { type: 'FeatureCollection', features };
}
