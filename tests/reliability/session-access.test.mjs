import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hotspotCredentials, HOTSPOT_LOGIN_HOST } from '../../lib/hotspot.ts';

const operationCore = readFileSync(new URL('../../infrastructure/konnectik-relay/operation-core.mjs', import.meta.url), 'utf8');
const appState = readFileSync(new URL('../../hooks/use-app-state.ts', import.meta.url), 'utf8');
const leaflet = readFileSync(new URL('../../components/map/leaflet-map.tsx', import.meta.url), 'utf8');

test('captive-portal credentials appear only once the router account is confirmed', () => {
  assert.equal(hotspotCredentials('k-651e7cfc-6edd9442', 'pending'), null);
  assert.equal(hotspotCredentials('k-651e7cfc-6edd9442', 'retryable_error'), null);
  assert.equal(hotspotCredentials(null, 'verified'), null);
  const creds = hotspotCredentials('k-651e7cfc-6edd9442', 'verified');
  assert.equal(creds.username, 'k-651e7cfc-6edd9442');
  assert.equal(creds.password, 'k-651e7cfc-6edd9442');
  assert.equal(creds.loginUrl, `http://${HOTSPOT_LOGIN_HOST}/login?username=k-651e7cfc-6edd9442&password=k-651e7cfc-6edd9442`);
  assert.ok(hotspotCredentials('k-1', 'applied'));
});

test('displayed password matches what the relay sets on the router', () => {
  assert.match(operationCore, /name: username, password: username/);
});

test('expired bundles are never offered as active', () => {
  assert.match(appState, /rawStatus === "active" && expiresAt && expiresAt\.getTime\(\) <= Date\.now\(\) \? "expired"/);
});

test('map centers on the first GPS fix and recenters only on request', () => {
  assert.match(leaflet, /function UserCentering/);
  assert.match(leaflet, /!centeredOnce\.current && !userMoved\.current/);
  assert.doesNotMatch(leaflet, /FlyToOnChange|useMemo\(\(\) => \(recenterTrigger/);
});

test('remaining minutes in the app follow the start-segment rule', async () => {
  const { computeBundleRemainingMinutes } = await import('../../lib/mock-data.ts');
  const bundle = { id: 'b1', total_minutes: 60 };
  const segments = [
    { bundle_id: 'b1', status: 'ended', time_used_minutes: 18 },
    { bundle_id: 'b1', status: 'expired', time_used_minutes: 5 },
    { bundle_id: 'other', status: 'ended', time_used_minutes: 30 },
  ];
  assert.equal(computeBundleRemainingMinutes(bundle, segments), 37);
  assert.equal(computeBundleRemainingMinutes(bundle, [{ bundle_id: 'b1', status: 'ended', time_used_minutes: 90 }]), 0);
  const startSegment = readFileSync(new URL('../../supabase/functions/start-segment/index.ts', import.meta.url), 'utf8');
  assert.match(startSegment, /select\('time_used_minutes'\)\.eq\('bundle_id', bundle_id\)/);
});

test('disconnect replies before revoking the Wi-Fi access that carries the reply', () => {
  const endSegment = readFileSync(new URL('../../supabase/functions/end-segment/index.ts', import.meta.url), 'utf8');
  const schedule = endSegment.indexOf('if (pendingRevocation) runAfterResponse(pendingRevocation());');
  const reply = endSegment.indexOf("message: 'Session ended successfully'");
  assert.ok(schedule > 0 && schedule < reply, 'revocation is scheduled, not awaited, before the reply');
  assert.match(endSegment, /runtime\.waitUntil\(task\)/);
  assert.match(endSegment, /setTimeout\(resolve, REVOCATION_HEAD_START_MS\)/);
  // Durable fallback: the closed row stays claimable by reconcile-network.
  assert.match(endSegment, /network_status: segment\.mikrotik_user_name \? 'revocation_pending'/);
  // Close path, error path (access must not stay open) and the metered pause.
  assert.equal(endSegment.split('runAfterResponse(pendingRevocation())').length - 1, 3);
});

test('a lost reply is retried instead of crashing on a missing Response', () => {
  const wrapper = readFileSync(new URL('../../lib/supabase/edge-functions.ts', import.meta.url), 'utf8');
  assert.match(wrapper, /error instanceof FunctionsFetchError\) throw new NetworkUnreachableError/);
  assert.match(wrapper, /typeof response\.clone === "function"/);
  assert.match(appState, /e instanceof NetworkUnreachableError && attempt < retryDelaysMs\.length/);
});
