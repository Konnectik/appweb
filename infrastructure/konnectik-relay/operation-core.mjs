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
          name: username, password: username, profile: 'konnectik-users',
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

  return { addUser, removeUser, checkRouterHealth };
}
