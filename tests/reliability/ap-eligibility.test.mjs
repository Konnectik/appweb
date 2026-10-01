import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  checkAvailability,
  checkProximity,
  deriveAvailabilityObservation,
  HEALTH_FRESHNESS_MS,
} from '../../supabase/functions/_shared/ap-eligibility.mjs';

const now = Date.parse('2026-09-30T10:00:00Z');
const fresh = new Date(now - 30_000).toISOString();
const baseAp = {
  status: 'online', availability_status: 'online', availability_checked_at: fresh,
  tunnel_last_seen: fresh, router_api_ok: true, hotspot_ok: true,
  latitude: 4.05, longitude: 9.70, propagation_radius_m: 150,
};
const near = {
  latitude: 4.0501, longitude: 9.7001, accuracy_m: 10,
  captured_at: new Date(now - 5_000).toISOString(),
};

test('router off, maintenance and unknown/stale health are never online', () => {
  assert.equal(checkAvailability({ ...baseAp, availability_status: 'offline' }, now).code, 'AP_OFFLINE');
  assert.equal(checkAvailability({ ...baseAp, status: 'maintenance' }, now).code, 'AP_MAINTENANCE');
  assert.equal(checkAvailability({ ...baseAp, availability_status: 'unknown' }, now).code, 'AP_HEALTH_UNKNOWN');
  assert.equal(checkAvailability({ ...baseAp, availability_checked_at: new Date(now - HEALTH_FRESHNESS_MS - 1).toISOString() }, now).code, 'AP_HEALTH_STALE');
});

test('recent tunnel alone does not prove RouterOS API or Hotspot readiness', () => {
  assert.equal(checkAvailability({ ...baseAp, router_api_ok: false }, now).code, 'ROUTER_API_UNAVAILABLE');
  assert.equal(checkAvailability({ ...baseAp, hotspot_ok: false }, now).code, 'HOTSPOT_UNAVAILABLE');
  assert.equal(deriveAvailabilityObservation({ tunnel_recent: true, router_api_ok: false, hotspot_ok: true }).status, 'offline');
});

test('GPS refusal, inaccuracy and staleness are distinct refusals', () => {
  assert.equal(checkProximity(baseAp, null, now).code, 'LOCATION_REQUIRED');
  assert.equal(checkProximity(baseAp, { ...near, accuracy_m: 101 }, now).code, 'LOCATION_INACCURATE');
  assert.equal(checkProximity(baseAp, { ...near, captured_at: new Date(now - 60_001).toISOString() }, now).code, 'LOCATION_STALE');
});

test('outside, uncertain edge and nearby positions are classified conservatively', () => {
  assert.equal(checkProximity(baseAp, { ...near, latitude: 4.06 }, now).code, 'OUT_OF_RANGE');
  const edge = { ...near, latitude: 4.0512, accuracy_m: 30 };
  assert.equal(checkProximity(baseAp, edge, now).code, 'PROXIMITY_UNCERTAIN');
  assert.equal(checkProximity(baseAp, near, now).code, 'PROXIMITY_VERIFIED');
});

test('start-segment validates DB health, proximity and live router before creating a segment', async () => {
  const source = await readFile(new URL('../../supabase/functions/start-segment/index.ts', import.meta.url), 'utf8');
  const availability = source.indexOf('checkAvailability(ap)');
  const proximity = source.indexOf('checkProximity(ap');
  const liveRouter = source.indexOf("callMikrotikRelay('router/health'");
  const createSegment = source.indexOf("adminClient.rpc('create_activation_segment_atomic'");
  assert.ok(availability > 0 && proximity > availability && liveRouter > proximity);
  assert.ok(createSegment > liveRouter, 'a refused activation must not create a segment or start paid time');
  assert.doesNotMatch(source, /proximity check skipped/);
});

test('client AP status cannot bypass server-side access_points lookup', async () => {
  const source = await readFile(new URL('../../supabase/functions/start-segment/index.ts', import.meta.url), 'utf8');
  assert.match(source, /from\('access_points'\)\.select/);
  assert.doesNotMatch(source, /client_ap_status|availability_status\s*}\s*=\s*await req\.json/);
});

test('PWA degrades stale availability evidence to unknown', async () => {
  const source = await readFile(new URL('../../hooks/use-app-state.ts', import.meta.url), 'utf8');
  assert.match(source, /AP_HEALTH_FRESHNESS_MS = 180_000/);
  assert.match(source, /age > AP_HEALTH_FRESHNESS_MS/);
  assert.match(source, /status: effectiveAPStatus\(ap\)/);
});
