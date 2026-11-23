import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNetworkOperations, parseRouterOsDuration } from '../../infrastructure/konnectik-relay/operation-core.mjs';
import {
  isSegmentRunning, segmentRemainingSeconds, segmentUsedSeconds, MAX_EXTRAPOLATION_SECONDS,
} from '../../lib/session-time.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

function hotspotRouter({ users = [], active = [], cookies = [] } = {}) {
  const state = { users: [...users], active: [...active], cookies: [...cookies], calls: [] };
  const byQuery = (rows, key, path) => {
    const q = path.split('?')[1];
    if (!q) return rows;
    const [field, value] = q.split('=');
    return rows.filter((r) => r[field === 'name' ? 'name' : field] === decodeURIComponent(value));
  };
  state.call = async (_ip, method, path) => {
    state.calls.push(`${method} ${path}`);
    const table = path.startsWith('/ip/hotspot/active') ? 'active'
      : path.startsWith('/ip/hotspot/cookie') ? 'cookies' : path.startsWith('/ip/hotspot/user') ? 'users' : null;
    if (method === 'GET') return byQuery(state[table], null, path);
    if (method === 'DELETE') {
      const id = path.split('/').pop();
      state[table] = state[table].filter((r) => r['.id'] !== id);
      return {};
    }
    return {};
  };
  return state;
}
const store = () => { const m = new Map(); return { get: (k) => m.get(k), put: (k, v) => m.set(k, v) }; };

test('RouterOS durations parse in both formats', () => {
  assert.equal(parseRouterOsDuration('0s'), 0);
  assert.equal(parseRouterOsDuration('50m14s'), 3014);
  assert.equal(parseRouterOsDuration('1w2d3h4m5s'), 604800 + 2 * 86400 + 3 * 3600 + 4 * 60 + 5);
  assert.equal(parseRouterOsDuration('1d02:03:04'), 86400 + 2 * 3600 + 3 * 60 + 4);
  assert.equal(parseRouterOsDuration('02:03:04'), 7384);
  assert.equal(parseRouterOsDuration('1s250ms'), 1);
  assert.equal(parseRouterOsDuration(undefined), 0);
  assert.throws(() => parseRouterOsDuration('soon'), /unrecognised/);
});

test('usage adds the running session to the stored uptime, Konnectik accounts only', async () => {
  // Observed on the production router: stored uptime stays 0s while logged in.
  const router = hotspotRouter({
    users: [
      { '.id': '*1', name: 'k-651e7cfc-d3d262d0', uptime: '10m0s' },
      { '.id': '*2', name: 'k-651e7cfc-6edd9442', uptime: '18m0s' },
      { '.id': '*3', name: 'test', uptime: '0s' },
    ],
    active: [
      { '.id': '*A', user: 'k-651e7cfc-d3d262d0', uptime: '2m30s' },
      { '.id': '*B', user: 'test', uptime: '50m14s' },
    ],
  });
  const ops = createNetworkOperations({ routerCall: router.call, store: store() });
  const usage = await ops.readHotspotUsage({ router_ip: '10.99.0.14' });
  assert.deepEqual(usage, [
    { name: 'k-651e7cfc-d3d262d0', uptime_seconds: 750, online: true },
    { name: 'k-651e7cfc-6edd9442', uptime_seconds: 1080, online: false },
  ]);
});

test('pause ends the running session and drops MAC cookies but keeps the account', async () => {
  const router = hotspotRouter({
    users: [{ '.id': '*1', name: 'k-651e7cfc-d3d262d0', uptime: '0s' }],
    active: [{ '.id': '*A', user: 'k-651e7cfc-d3d262d0', uptime: '5m' }],
    cookies: [
      { '.id': '*C1', user: 'k-651e7cfc-d3d262d0' }, { '.id': '*C2', user: 'k-651e7cfc-d3d262d0' },
      { '.id': '*C3', user: 'test' },
    ],
  });
  const ops = createNetworkOperations({ routerCall: router.call, store: store() });
  assert.deepEqual(await ops.pauseUser({ router_ip: 'r', username: 'k-651e7cfc-d3d262d0' }), { status: 'paused', paused: true });
  assert.equal(router.active.length, 0);
  assert.deepEqual(router.cookies.map((c) => c.user), ['test']);
  assert.equal(router.users.length, 1, 'the account and its uptime survive a pause');
  // Idempotent.
  assert.equal((await ops.pauseUser({ router_ip: 'r', username: 'k-651e7cfc-d3d262d0' })).paused, true);
});

test('revocation also drops the MAC cookies of the removed account', async () => {
  const router = hotspotRouter({
    users: [{ '.id': '*1', name: 'k-651e7cfc-6edd9442', uptime: '18m' }],
    cookies: [{ '.id': '*C1', user: 'k-651e7cfc-6edd9442' }],
  });
  const ops = createNetworkOperations({ routerCall: router.call, store: store() });
  await ops.removeUser({ operation_id: 'revoke-1', router_ip: 'r', username: 'k-651e7cfc-6edd9442' });
  assert.equal(router.users.length, 0);
  assert.equal(router.cookies.length, 0);
});

test('app countdown runs only while logged in, with bounded extrapolation', () => {
  const now = Date.parse('2026-11-23T17:00:00Z');
  const seen = new Date(now - 20_000);
  const running = { metering: 'router_uptime', allotted_minutes: 42, network_uptime_seconds: 600, network_online: true, network_usage_seen_at: seen };
  assert.equal(isSegmentRunning(running), true);
  assert.equal(segmentRemainingSeconds(running, now), 42 * 60 - 620);
  const paused = { ...running, network_online: false };
  assert.equal(isSegmentRunning(paused), false);
  assert.equal(segmentRemainingSeconds(paused, now), 42 * 60 - 600);
  assert.equal(segmentRemainingSeconds(paused, now + 3_600_000), 42 * 60 - 600, 'paused time never moves');
  const stalled = { ...running, network_usage_seen_at: new Date(now - 3_600_000) };
  assert.equal(segmentUsedSeconds(stalled, now), 600 + MAX_EXTRAPOLATION_SECONDS);
  const spent = { ...running, network_uptime_seconds: 42 * 60 + 30 };
  assert.equal(segmentRemainingSeconds(spent, now), 0);
  // Legacy sessions keep the wall-clock countdown.
  const legacy = { metering: 'wall_clock', started_at: new Date(now - 60_000), scheduled_end: new Date(now + 120_000) };
  assert.equal(isSegmentRunning(legacy), true);
  assert.equal(segmentRemainingSeconds(legacy, now), 120);
});

test('activation meters by router uptime, resumes on the same K-Zone, hands off elsewhere', () => {
  const start = read('../../supabase/functions/start-segment/index.ts');
  assert.match(start, /metering: 'router_uptime', allotted_minutes: remainingMinutes/);
  assert.match(start, /scheduled_end: validityEnd\.toISOString\(\)/);
  assert.match(start, /if \(resumable && open\.ap_id === ap_id\)/);
  assert.match(start, /resumed: true/);
  assert.match(start, /rpc\('close_metered_segment'/);
  // Exhaustion is checked before any activation row is created.
  assert.ok(start.indexOf("error: 'No remaining minutes on this bundle'") < start.indexOf("rpc('create_activation_segment_atomic'"));
  assert.doesNotMatch(start, /scheduledEnd/);
});

test('disconnect pauses a metered session after replying, and settles through SQL', () => {
  const end = read('../../supabase/functions/end-segment/index.ts');
  const pauseBranch = end.indexOf("if (segment.metering === 'router_uptime')");
  const claim = end.indexOf("status: 'ended',");
  assert.ok(pauseBranch > 0 && pauseBranch < claim, 'metered sessions never reach the closing update');
  assert.match(end, /callMikrotikRelay\('hotspot\/pause-user'/);
  assert.match(end, /paused: true/);
  assert.match(end, /rpc\('settle_segment_earnings'/);
  assert.doesNotMatch(end, /from\('provider_wallets'\)/);
});

test('relay patch reports usage each heartbeat and exposes pause', () => {
  const patch = read('../../infrastructure/konnectik-relay/0006-usage-metering.patch');
  assert.match(patch, /\+app\.post\("\/hotspot\/pause-user"/);
  assert.match(patch, /\+\s+const usage = await networkOperations\.readHotspotUsage/);
  assert.match(patch, /\+\s+const \{ error: usageErr \} = await supabase\.rpc\("record_hotspot_usage"/);
  assert.match(patch, /\+\s+if \(routerApiOk && hotspotOk\) \{/);
});
