export const HEALTH_FRESHNESS_MS = 180_000;
export const LOCATION_MAX_AGE_MS = 60_000;
export const LOCATION_MAX_ACCURACY_M = 100;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const radius = 6_371_000;
  const toRad = (degrees) => degrees * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(value));
}

function ageMs(value, nowMs) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? nowMs - timestamp : Number.POSITIVE_INFINITY;
}

export function checkAvailability(ap, nowMs = Date.now()) {
  const administrativeStatus = ap.status;
  const calculatedStatus = ap.availability_status ?? 'unknown';

  if (administrativeStatus === 'maintenance' || calculatedStatus === 'maintenance') {
    return { ok: false, code: 'AP_MAINTENANCE', message: 'Cette K-Zone est en maintenance.' };
  }
  if (calculatedStatus === 'offline') {
    return { ok: false, code: 'AP_OFFLINE', message: 'Cette K-Zone est actuellement hors ligne.' };
  }
  if (calculatedStatus !== 'online' || !ap.availability_checked_at) {
    return { ok: false, code: 'AP_HEALTH_UNKNOWN', message: 'La disponibilité de cette K-Zone n’est pas encore vérifiée.' };
  }
  if (ageMs(ap.availability_checked_at, nowMs) < 0
      || ageMs(ap.availability_checked_at, nowMs) > HEALTH_FRESHNESS_MS) {
    return { ok: false, code: 'AP_HEALTH_STALE', message: 'La dernière vérification de cette K-Zone est trop ancienne.' };
  }
  if (ap.router_api_ok !== true) {
    return { ok: false, code: 'ROUTER_API_UNAVAILABLE', message: 'Le routeur de cette K-Zone ne répond pas.' };
  }
  if (ap.hotspot_ok !== true) {
    return { ok: false, code: 'HOTSPOT_UNAVAILABLE', message: 'Le portail Wi-Fi de cette K-Zone n’est pas prêt.' };
  }
  if (!ap.tunnel_last_seen || ageMs(ap.tunnel_last_seen, nowMs) < 0
      || ageMs(ap.tunnel_last_seen, nowMs) > HEALTH_FRESHNESS_MS) {
    return { ok: false, code: 'TUNNEL_STALE', message: 'Le tunnel réseau de cette K-Zone n’est pas récent.' };
  }
  return { ok: true, code: 'AP_ONLINE', message: 'K-Zone vérifiée disponible.' };
}

export function checkProximity(ap, location, nowMs = Date.now()) {
  if (!location || !finite(location.latitude) || !finite(location.longitude)) {
    return { ok: false, code: 'LOCATION_REQUIRED', message: 'Activez la localisation pour vérifier votre proximité.' };
  }
  if (location.latitude < -90 || location.latitude > 90
      || location.longitude < -180 || location.longitude > 180) {
    return { ok: false, code: 'LOCATION_INVALID', message: 'La position reçue est invalide.' };
  }
  if (!finite(location.accuracy_m) || location.accuracy_m < 0
      || location.accuracy_m > LOCATION_MAX_ACCURACY_M) {
    return { ok: false, code: 'LOCATION_INACCURATE', message: 'La position est trop imprécise pour activer ce forfait.' };
  }
  const capturedAtMs = Date.parse(location.captured_at);
  const locationAgeMs = nowMs - capturedAtMs;
  if (!Number.isFinite(capturedAtMs) || locationAgeMs < 0 || locationAgeMs > LOCATION_MAX_AGE_MS) {
    return { ok: false, code: 'LOCATION_STALE', message: 'La position est trop ancienne. Actualisez-la puis réessayez.' };
  }
  if (!finite(ap.latitude) || !finite(ap.longitude)
      || !finite(ap.propagation_radius_m) || ap.propagation_radius_m <= 0) {
    return { ok: false, code: 'AP_LOCATION_UNKNOWN', message: 'La zone de couverture de cette K-Zone n’est pas configurée.' };
  }

  const distanceM = haversineMeters(location.latitude, location.longitude, ap.latitude, ap.longitude);
  // Conservative rule: the full GPS uncertainty circle must overlap the configured
  // coverage without crossing its edge. GPS proximity is never presented as SSID reception.
  if (distanceM + location.accuracy_m > ap.propagation_radius_m) {
    const code = distanceM > ap.propagation_radius_m ? 'OUT_OF_RANGE' : 'PROXIMITY_UNCERTAIN';
    return {
      ok: false,
      code,
      message: code === 'OUT_OF_RANGE'
        ? 'Vous êtes hors de la zone de couverture configurée.'
        : 'Votre position est trop incertaine près de la limite de couverture.',
      distance_m: Math.round(distanceM),
      radius_m: ap.propagation_radius_m,
      accuracy_m: location.accuracy_m,
    };
  }
  return {
    ok: true,
    code: 'PROXIMITY_VERIFIED',
    message: 'Proximité GPS vérifiée. Cela ne garantit pas la réception du SSID.',
    distance_m: Math.round(distanceM),
    radius_m: ap.propagation_radius_m,
    accuracy_m: location.accuracy_m,
  };
}

export function deriveAvailabilityObservation(observation, now = new Date()) {
  if (observation.maintenance === true) {
    return { status: 'maintenance', reason: 'administrative maintenance' };
  }
  if (observation.tunnel_recent !== true) {
    return { status: observation.tunnel_recent === false ? 'offline' : 'unknown', reason: 'WireGuard tunnel is not recent' };
  }
  if (observation.router_api_ok !== true) {
    return { status: observation.router_api_ok === false ? 'offline' : 'unknown', reason: 'RouterOS API check failed' };
  }
  if (observation.hotspot_ok !== true) {
    return { status: observation.hotspot_ok === false ? 'offline' : 'unknown', reason: 'RouterOS Hotspot check failed' };
  }
  return { status: 'online', reason: 'fresh tunnel, RouterOS API and Hotspot checks passed', checked_at: now.toISOString() };
}
