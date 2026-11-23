// RouterOS durations: "1w2d3h4m5s", "50m14s", "0s", or legacy "1d02:03:04" / "02:03:04".
export function parseRouterOsDuration(value) {
  if (value === undefined || value === null || value === '') return 0;
  const text = String(value).trim();
  let total = 0;
  let rest = text;
  const clock = rest.match(/(\d+):(\d{2}):(\d{2})$/);
  if (clock) {
    total += Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    rest = rest.slice(0, clock.index);
  }
  const units = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
  const re = /(\d+)(ms|w|d|h|m|s)/g;
  let match;
  let consumed = '';
  while ((match = re.exec(rest)) !== null) {
    consumed += match[0];
    if (match[2] !== 'ms') total += Number(match[1]) * units[match[2]];
  }
  if (consumed !== rest) throw new Error(`unrecognised RouterOS duration: ${text}`);
  return total;
}

// Konnectik Hotspot accounts are named k-<user>-<activation>.
const KONNECTIK_USER = /^k-[0-9a-f]{8}-[0-9a-f]{8}$/;

export function createNetworkOperations({ routerCall, store }) {
  const inFlight = new Map();

  function once(operationId, work) {
    const running = inFlight.get(operationId);
    if (running) return running;
    const promise = work().finally(() => inFlight.delete(operationId));
    inFlight.set(operationId, promise);
    return promise;
  }

  async function addUser(input) {
    const { operation_id: id, router_ip, username, time_limit, mac_address } = input;
    if (!id || !router_ip || !username || !time_limit) throw new Error('operation_id, router_ip, username, time_limit required');
    return once(id, async () => {
      const prior = await store.get(id);
      if (prior?.status === 'applied') return { ...prior, replayed: true };
      // Read before write: a previous PUT may have succeeded even if its response was lost.
      const existing = await routerCall(router_ip, 'GET', `/ip/hotspot/user?name=${encodeURIComponent(username)}`);
      if (!Array.isArray(existing) || existing.length === 0) {
        await routerCall(router_ip, 'PUT', '/ip/hotspot/user', {
          name: username, password: username, profile: 'default',
          'limit-uptime': time_limit, ...(mac_address ? { 'mac-address': mac_address } : {})
        });
      }
      const users = await routerCall(router_ip, 'GET', `/ip/hotspot/user?name=${encodeURIComponent(username)}`);
      if (!Array.isArray(users) || users.length !== 1) throw new Error('RouterOS add-user read-back failed');
      const result = { operation_id: id, status: 'applied', configuration_applied: true,
        network_user_id: users[0]['.id'] || username, internet_access_confirmed: false };
      await store.put(id, result);
      return result;
    }).catch(async (error) => {
      await store.put(id, { operation_id: id, status: 'retryable_error', error: error.message });
      throw error;
    });
  }

  async function removeUser(input) {
    const { operation_id: id, router_ip, username } = input;
    if (!id || !router_ip || !username) throw new Error('operation_id, router_ip, username required');
    return once(id, async () => {
      const prior = await store.get(id);
      if (prior?.status === 'revoked') return { ...prior, replayed: true };
      const active = await routerCall(router_ip, 'GET', `/ip/hotspot/active?user=${encodeURIComponent(username)}`);
      for (const row of active || []) await routerCall(router_ip, 'DELETE', `/ip/hotspot/active/${row['.id']}`);
      const users = await routerCall(router_ip, 'GET', `/ip/hotspot/user?name=${encodeURIComponent(username)}`);
      for (const row of users || []) await routerCall(router_ip, 'DELETE', `/ip/hotspot/user/${row['.id']}`);
      // MAC cookies outlive the user and would keep re-login attempts alive.
      await dropCookies(router_ip, username);
      const remainingUsers = await routerCall(router_ip, 'GET', `/ip/hotspot/user?name=${encodeURIComponent(username)}`);
      const remainingActive = await routerCall(router_ip, 'GET', `/ip/hotspot/active?user=${encodeURIComponent(username)}`);
      if ((remainingUsers || []).length || (remainingActive || []).length) throw new Error('RouterOS revocation read-back failed');
      const result = { operation_id: id, status: 'revoked', revoked: true };
      await store.put(id, result);
      return result;
    }).catch(async (error) => {
      await store.put(id, { operation_id: id, status: 'retryable_error', error: error.message });
      throw error;
    });
  }

  async function dropCookies(router_ip, username) {
    const cookies = await routerCall(router_ip, 'GET', `/ip/hotspot/cookie?user=${encodeURIComponent(username)}`);
    for (const row of cookies || []) await routerCall(router_ip, 'DELETE', `/ip/hotspot/cookie/${row['.id']}`);
  }

  // Pause: end the running Hotspot session and forget the device's MAC cookie
  // so it does not log straight back in; the account and its consumed uptime
  // stay, and the owner resumes by logging in again. Idempotent.
  async function pauseUser(input) {
    const { router_ip, username } = input;
    if (!router_ip || !username) throw new Error('router_ip, username required');
    const active = await routerCall(router_ip, 'GET', `/ip/hotspot/active?user=${encodeURIComponent(username)}`);
    for (const row of active || []) await routerCall(router_ip, 'DELETE', `/ip/hotspot/active/${row['.id']}`);
    await dropCookies(router_ip, username);
    const remainingActive = await routerCall(router_ip, 'GET', `/ip/hotspot/active?user=${encodeURIComponent(username)}`);
    if ((remainingActive || []).length) throw new Error('RouterOS pause read-back failed');
    return { status: 'paused', paused: true };
  }

  // Consumed uptime per Konnectik account. RouterOS adds a session to the
  // user's stored uptime only at logout, so the running session is added here.
  async function readHotspotUsage(input) {
    const { router_ip } = input;
    if (!router_ip) throw new Error('router_ip required');
    const [users, active] = await Promise.all([
      routerCall(router_ip, 'GET', '/ip/hotspot/user'),
      routerCall(router_ip, 'GET', '/ip/hotspot/active'),
    ]);
    const running = new Map();
    for (const row of active || []) {
      if (!KONNECTIK_USER.test(row.user || '')) continue;
      running.set(row.user, (running.get(row.user) || 0) + parseRouterOsDuration(row.uptime));
    }
    return (users || [])
      .filter((row) => KONNECTIK_USER.test(row.name || ''))
      .map((row) => ({
        name: row.name,
        uptime_seconds: parseRouterOsDuration(row.uptime) + (running.get(row.name) || 0),
        online: running.has(row.name),
      }));
  }

  async function checkRouterHealth(input) {
    const { router_ip } = input;
    if (!router_ip) throw new Error('router_ip required');
    const started = Date.now();
    try {
      const resource = await routerCall(router_ip, 'GET', '/system/resource');
      const hotspot = await routerCall(router_ip, 'GET', '/ip/hotspot/profile');
      const routerApiOk = Boolean(resource) && (Array.isArray(resource) ? resource.length > 0 : true);
      const hotspotOk = Array.isArray(hotspot) && hotspot.length > 0;
      return {
        router_api_ok: routerApiOk,
        hotspot_ok: hotspotOk,
        latency_ms: Date.now() - started,
        configuration_applied: false,
        internet_access_confirmed: false,
      };
    } catch (error) {
      return {
        router_api_ok: false,
        hotspot_ok: false,
        latency_ms: Date.now() - started,
        reason: error.message,
        configuration_applied: false,
        internet_access_confirmed: false,
      };
    }
  }

  return { addUser, removeUser, pauseUser, readHotspotUsage, checkRouterHealth };
}
