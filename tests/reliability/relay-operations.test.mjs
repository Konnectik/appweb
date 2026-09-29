import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkOperations } from '../../infrastructure/konnectik-relay/operation-core.mjs';

function fakeRouter() {
  const users = new Map(); let puts = 0; let failRead = false;
  return {
    users, get puts() { return puts; }, loseNextRead() { failRead = true; },
    async call(_ip, method, path, body) {
      if (method === 'PUT') { puts++; users.set(body.name, { '.id': `*${puts}`, name: body.name }); return {}; }
      if (failRead && method === 'GET') { failRead = false; throw new Error('response lost'); }
      if (method === 'GET' && path.includes('/user?name=')) { const u = users.get(decodeURIComponent(path.split('=')[1])); return u ? [u] : []; }
      if (method === 'GET') return [];
      if (method === 'DELETE' && path.includes('/user/')) { for (const [name, u] of users) if (path.endsWith(u['.id'])) users.delete(name); return {}; }
      return {};
    }
  };
}
function memoryStore() { const values = new Map(); return { get: (k) => values.get(k), put: (k, v) => values.set(k, v) }; }
const input = { operation_id: 'op-1', router_ip: 'router', username: 'user-1', time_limit: '01:00:00' };

test('two concurrent calls with one activation id perform one PUT', async () => {
  const router = fakeRouter(); const ops = createNetworkOperations({ routerCall: router.call, store: memoryStore() });
  const [a, b] = await Promise.all([ops.addUser(input), ops.addUser(input)]);
  assert.equal(router.puts, 1); assert.equal(a.network_user_id, b.network_user_id); assert.equal(router.users.size, 1);
});

test('PUT success followed by lost response is recovered by read-before-write', async () => {
  const router = fakeRouter(); const store = memoryStore();
  // Model the ambiguous state left by an earlier process: router has the user, durable operation is retryable.
  await router.call('router', 'PUT', '/ip/hotspot/user', { name: 'user-1' });
  await store.put('op-1', { status: 'retryable_error' });
  const result = await createNetworkOperations({ routerCall: router.call, store }).addUser(input);
  assert.equal(result.status, 'applied'); assert.equal(router.puts, 1); assert.equal(router.users.size, 1);
});

test('negative read-back is retryable and creates no second named user', async () => {
  const router = fakeRouter(); const store = memoryStore(); router.loseNextRead();
  const ops = createNetworkOperations({ routerCall: router.call, store });
  await assert.rejects(ops.addUser(input), /response lost/);
  const result = await ops.addUser(input);
  assert.equal(result.status, 'applied'); assert.equal(router.puts, 1); assert.equal(router.users.size, 1);
});

test('concurrent stop is idempotent', async () => {
  const router = fakeRouter(); const ops = createNetworkOperations({ routerCall: router.call, store: memoryStore() });
  await ops.addUser(input);
  const stop = { operation_id: 'stop-1', router_ip: 'router', username: 'user-1' };
  const [a, b] = await Promise.all([ops.removeUser(stop), ops.removeUser(stop)]);
  assert.equal(a.status, 'revoked'); assert.equal(b.status, 'revoked'); assert.equal(router.users.size, 0);
});
