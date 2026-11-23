// @ts-nocheck -- Deno Edge Function; checked by the Supabase toolchain.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

async function fingerprint(value) {
  const bytes = new TextEncoder().encode(value || '');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

async function relay(path, method = 'GET', body) {
  const baseUrl = Deno.env.get('MIKROTIK_RELAY_URL');
  const apiKey = Deno.env.get('MIKROTIK_RELAY_API_KEY');
  if (!baseUrl || !apiKey) throw new Error('relay is not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method, signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`relay ${response.status}: ${payload.error || 'request failed'}`);
    return payload;
  } finally { clearTimeout(timer); }
}

Deno.serve(async (req) => {
  const expected = Deno.env.get('ROUTER_PROVISIONING_CRON_TOKEN');
  if (!expected || req.headers.get('X-Router-Provisioning-Key') !== expected) {
    return json(401, { error: 'unauthorized' });
  }
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
  try {
    const [{ peers }, apResult, operationResult, assignmentResult] = await Promise.all([
      relay('/internal/peers'),
      admin.from('access_points').select('id,tunnel_ip,router_ip,wg_public_key,provisioning_operation_id'),
      admin.from('router_provisioning_operations').select('*'),
      admin.from('tunnel_ip_assignments').select('ip,ap_id'),
    ]);
    for (const result of [apResult, operationResult, assignmentResult]) if (result.error) throw result.error;
    const aps = apResult.data || [];
    const operations = operationResult.data || [];
    const assignments = assignmentResult.data || [];
    const interventions = [];
    // Full key of every condition still true in this run. Sent once the whole
    // pass has completed so that open interventions absent from it can be
    // closed; an aborted run (503) closes nothing.
    const observed = [];
    const repaired = [];
    const confirmed = [];
    const apById = new Map(aps.map((ap) => [ap.id, ap]));
    const opByAp = new Map(operations.map((op) => [op.ap_id, op]));

    const queue = async (ap, reason, peer, details = {}) => {
      const row = {
        ap_id: ap?.id || null,
        tunnel_ip: ap?.tunnel_ip || peer?.allowed_ips?.[0]?.replace('/32', '') || details.tunnel_ip || null,
        public_key_fingerprint: peer?.public_key ? await fingerprint(peer.public_key) : (ap?.wg_public_key ? await fingerprint(ap.wg_public_key) : null),
        reason, details, last_seen_at: new Date().toISOString(),
      };
      const { error: upsertError } = await admin.from('router_provisioning_interventions').upsert(row, {
        onConflict: 'ap_id,tunnel_ip,public_key_fingerprint,reason', ignoreDuplicates: false,
      });
      if (upsertError) throw upsertError;
      observed.push({ ap_id: row.ap_id, tunnel_ip: row.tunnel_ip,
        public_key_fingerprint: row.public_key_fingerprint, reason });
      interventions.push({ ap_id: ap ? await fingerprint(ap.id) : null, reason, tunnel_ip: row.tunnel_ip });
    };

    for (const ap of aps) {
      if (!ap.tunnel_ip || !ap.wg_public_key) {
        await queue(ap, 'database_configuration_incomplete', null);
        continue;
      }
      const cidr = `${ap.tunnel_ip}/32`;
      const byKey = peers.find((peer) => peer.public_key === ap.wg_public_key);
      const byIp = peers.find((peer) => peer.allowed_ips.includes(cidr));
      if (byKey && byIp && byKey === byIp) {
        const op = opByAp.get(ap.id);
        let state = byKey.latest_handshake > 0 ? 'handshake_observed' : 'peer_applied_on_vps';
        const handshakeFresh = byKey.latest_handshake > 0 && Date.now() / 1000 - byKey.latest_handshake <= 180;
        if (handshakeFresh && !ap.router_ip && op?.encryption_version === 'aes-gcm-v1'
            && op.tunnel_ip === ap.tunnel_ip && op.public_key === ap.wg_public_key) {
          const { error: routerIpError } = await admin.from('access_points')
            .update({ router_ip: ap.tunnel_ip }).eq('id', ap.id).is('router_ip', null);
          if (routerIpError) throw routerIpError;
          ap.router_ip = ap.tunnel_ip;
          repaired.push({ ap_id: await fingerprint(ap.id), action: 'router_ip_confirmed_from_new_handshake' });
        }
        if (handshakeFresh && ap.router_ip) {
          const health = await relay('/router/health', 'POST', { router_ip: ap.router_ip });
          if (health.router_api_ok) state = health.hotspot_ok ? 'hotspot_verified' : 'routeros_reachable';
        }
        if (op) await admin.rpc('record_router_provisioning_state', {
          p_operation_id: op.id, p_state: state, p_error: null,
        });
        confirmed.push({ ap_id: await fingerprint(ap.id), tunnel_ip: ap.tunnel_ip,
          handshake_observed: byKey.latest_handshake > 0, handshake_fresh: handshakeFresh, state });
      } else if (!byKey && !byIp) {
        const op = opByAp.get(ap.id);
        // Only a durable operation created by the new flow is authoritative
        // enough to recreate a missing peer automatically.
        if (op?.public_key === ap.wg_public_key && op?.tunnel_ip === ap.tunnel_ip && op?.encryption_version === 'aes-gcm-v1') {
          const request = { operation_id: op.id, public_key: op.public_key, assigned_ip: op.tunnel_ip };
          await relay('/internal/add-peer', 'POST', request);
          const readBack = await relay('/internal/peer-status', 'POST', request);
          if (readBack.status === 'exact') repaired.push({ ap_id: await fingerprint(ap.id), action: 'missing_peer_recreated' });
          else await queue(ap, 'peer_repair_not_confirmed', null, { status: readBack.status });
        } else await queue(ap, 'peer_missing_authority_ambiguous', null);
      } else await queue(ap, 'peer_key_or_ip_conflict', byKey || byIp);

      if (!ap.router_ip) await queue(ap, 'router_ip_unverified', byKey || byIp, { proposed_from_tunnel_ip: ap.tunnel_ip });
    }

    for (const peer of peers) {
      const ip = peer.allowed_ips.find((value) => /^10\.99\.0\.\d+\/32$/.test(value))?.replace('/32', '');
      if (!aps.some((ap) => ap.wg_public_key === peer.public_key && ap.tunnel_ip === ip)) {
        await queue(null, 'vps_peer_without_access_point', peer);
      }
    }
    for (const assignment of assignments) {
      if (assignment.ap_id && !apById.has(assignment.ap_id)) {
        await queue(null, 'assignment_references_missing_access_point', null, { tunnel_ip: assignment.ip });
      } else if (!assignment.ap_id) {
        await queue(null, 'unowned_ip_reservation', null, { tunnel_ip: assignment.ip });
      }
    }
    const { data: syncRows, error: syncError } = await admin.rpc('sync_router_provisioning_interventions', {
      p_observed: observed,
    });
    if (syncError) throw syncError;
    const sync = syncRows?.[0] || { reopened: 0, resolved: 0 };
    return json(200, { confirmed, repaired, interventions,
      interventions_resolved: sync.resolved, interventions_reopened: sync.reopened });
  } catch (error) {
    return json(503, { error: error instanceof Error ? error.message : 'reconciliation failed' });
  }
});
