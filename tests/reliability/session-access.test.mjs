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
