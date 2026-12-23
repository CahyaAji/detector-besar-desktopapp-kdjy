/**
 * Per-drone "bearing wedge": a pie-slice polygon centered exactly on each
 * currently-tracked drone's detector-reported `heading` (bearing from the
 * detector, 0 = north — NOT the drone's own direction of travel), out to a
 * fixed radius (the same one used by the coverage circle). The wedge's
 * angular width is user-configurable (Settings, 5°–180°).
 *
 * One wedge per drone in `detector.drones` — a wedge disappears the instant
 * its drone does (no decay/afterglow), since it's simply absent from the
 * next collection, same lifecycle as the Targets list.
 */
import { destinationPoint } from './circle';

export const MIN_WEDGE_WIDTH_DEG = 5;
export const MAX_WEDGE_WIDTH_DEG = 180;
const ARC_STEPS = 6; // points sampled along the wedge's outer arc

type Props = { key: string };

export interface WedgeFeature {
  type: 'Feature';
  properties: Props;
  geometry: { type: 'Polygon'; coordinates: [number, number][][] };
}

export interface WedgeCollection {
  type: 'FeatureCollection';
  features: WedgeFeature[];
}

/** Pie-slice ring centered on `headingDeg`, spanning `widthDeg`, out to `radiusMeters`. */
function wedgeRing(
  lat: number,
  lng: number,
  radiusMeters: number,
  headingDeg: number,
  widthDeg: number
): [number, number][] {
  const start = headingDeg - widthDeg / 2;
  const ring: [number, number][] = [[lng, lat]];
  for (let i = 0; i <= ARC_STEPS; i++) {
    const bearing = start + (widthDeg * i) / ARC_STEPS;
    ring.push(destinationPoint(lat, lng, bearing, radiusMeters));
  }
  ring.push([lng, lat]); // close the pie slice back at the center
  return ring;
}

/** One wedge per drone with a finite `heading`, pointing at its exact bearing. */
export function droneBearingWedgeGeoJSON(
  myLat: number,
  myLng: number,
  radiusMeters: number,
  widthDeg: number,
  drones: Record<string, any>
): WedgeCollection {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  // Defensive clamp — Settings already validates this, but a stale/edited
  // config.json shouldn't be able to produce a degenerate or full-circle wedge.
  const width = Math.min(MAX_WEDGE_WIDTH_DEG, Math.max(MIN_WEDGE_WIDTH_DEG, Number(widthDeg) || MIN_WEDGE_WIDTH_DEG));

  const features: WedgeFeature[] = [];
  for (const [key, drone] of Object.entries(drones)) {
    const heading = Number(drone.heading);
    if (!Number.isFinite(heading)) continue;
    features.push({
      type: 'Feature',
      properties: { key },
      geometry: { type: 'Polygon', coordinates: [wedgeRing(myLat, myLng, radiusMeters, heading, width)] }
    });
  }

  return { type: 'FeatureCollection', features };
}

