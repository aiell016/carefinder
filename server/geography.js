import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const zipAreas = JSON.parse(gunzipSync(readFileSync(new URL('./data/zip-areas.json.gz', import.meta.url))))
export const metersPerMile = 1609.344

export function zipLocation(zip) {
  const coordinates = zipAreas[zip?.slice(0, 5)]
  return Array.isArray(coordinates) ? { longitude: coordinates[0], latitude: coordinates[1] } : null
}

export function geoPoint(location) {
  if (!Number.isFinite(location?.longitude) || !Number.isFinite(location?.latitude)) return null
  return { type: 'Point', coordinates: [location.longitude, location.latitude] }
}
