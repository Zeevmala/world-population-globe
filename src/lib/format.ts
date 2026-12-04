/** Compact human-readable population count (e.g. 1.2M, 340K, 8.0B). */
export function formatPop(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`
  return `${Math.round(n)}`
}

/** Signed degrees with a compass suffix, e.g. "30.14° N". */
export function formatLat(lat: number): string {
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}`
}

export function formatLng(lng: number): string {
  return `${Math.abs(lng).toFixed(2)}° ${lng >= 0 ? 'E' : 'W'}`
}

/** Cell area with sensible precision, e.g. "1,350 km²", "27.5 km²", "0.69 km²". */
export function formatArea(km2: number): string {
  if (!isFinite(km2) || km2 <= 0) return '0 km²'
  if (km2 >= 100) return `${Math.round(km2).toLocaleString('en-US')} km²`
  if (km2 >= 10) return `${km2.toFixed(1)} km²`
  return `${km2.toFixed(2)} km²`
}
