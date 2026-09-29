import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { revocationFailureState } from '../_shared/network-reconciliation.mjs';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' }
});

async function callRelay(action, payload) {
  const url = Deno.env.get('MIKROTIK_RELAY_URL');
  const apiKey = Deno.env.get('MIKROTIK_RELAY_API_KEY');
  if (!url || !apiKey) throw new Error('Mikrotik relay not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${url}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify(payload), signal: controller.signal
    });
    if (!response.ok) throw new Error(`relay ${response.status}: ${await response.text()}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}

Deno.serve(async (req) => {
  const expected = Deno.env.get('RECONCILE_NETWORK_KEY');
  if (!expected || req.headers.get('X-Reconcile-Key') !== expected) return json(401, { error: 'Unauthorized' });
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
  // The RPC expires and claims rows in one transaction. SKIP LOCKED prevents two
  // workers from issuing the same revocation concurrently.
  const { data: pending, error: pendingError } = await admin.rpc('claim_network_reconciliation', { p_limit: 50 });
  if (pendingError) return json(500, { error: pendingError.message });

  let revoked = 0, failed = 0;
  for (const segment of pending || []) {
    const attempts = segment.network_attempts;
    try {
      const { data: ap } = await admin.from('access_points').select('router_ip').eq('id', segment.ap_id).single();
      if (!ap?.router_ip || !segment.mikrotik_user_name) throw new Error('missing router or network user');
      const result = await callRelay('hotspot/remove-user', {
        operation_id: `revoke-${segment.id}`, router_ip: ap.router_ip,
        username: segment.mikrotik_user_name
      });
      if (result.status !== 'revoked' && result.revoked !== true) throw new Error('relay did not confirm revocation');
      await admin.from('session_segments').update({
        network_status: 'revoked', network_revoked_at: new Date().toISOString(),
        network_last_error: null, network_next_retry_at: null, network_attempts: attempts
      }).eq('id', segment.id);
      revoked++;
    } catch (error) {
      const failure = revocationFailureState(attempts, error.message);
      await admin.from('session_segments').update({
        ...failure.update
      }).eq('id', segment.id).eq('network_status', 'revocation_in_progress');
      if (failure.exhausted) {
        await admin.from('network_reconciliation_alerts').upsert({
          segment_id: segment.id, alert_type: 'revocation_exhausted',
          details: 'Automatic network revocation exhausted; manual RouterOS verification and revocation required.'
        }, { onConflict: 'segment_id,alert_type', ignoreDuplicates: true });
      }
      failed++;
    }
  }
  return json(200, { claimed: pending?.length || 0, revoked, failed });
});
