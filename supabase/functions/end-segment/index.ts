import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
// Platform fee (20 %) lives in settle_segment_earnings (SQL).
function formatTimeLimit(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.floor(minutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
}
async function callMikrotikRelay(action, payload) {
  const url = Deno.env.get('MIKROTIK_RELAY_URL');
  const apiKey = Deno.env.get('MIKROTIK_RELAY_API_KEY');
  if (!url || !apiKey) throw new Error('Mikrotik relay not configured');
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 10_000);
  try {
    const res = await fetch(`${url}/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Relay ${res.status}: ${await res.text()}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}
// Revoking the Hotspot account kicks the phone off the K-Zone Wi-Fi. When the
// request itself travels over that Wi-Fi, revoking before replying cuts the
// connection carrying the response: the session is closed but the app sees a
// network failure. Revocation therefore runs after the response, with a short
// head start for the reply. It stays durable: the row is already marked
// revocation_pending and reconcile-network retries it if this task fails.
const REVOCATION_HEAD_START_MS = 1500;
function runAfterResponse(task) {
  const runtime = globalThis.EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(task);
  else task.catch(()=>{});
}

Deno.serve(async (req)=>{
  let pendingRevocation = null;
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: corsHeaders
    });
  }
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({
        error: 'Missing authorization'
      }), {
        status: 401,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const supabase = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_ANON_KEY'), {
      global: {
        headers: {
          Authorization: authHeader
        }
      }
    });
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({
        error: 'Unauthorized'
      }), {
        status: 401,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const { segment_id } = await req.json();
    if (!segment_id || typeof segment_id !== 'string') {
      return new Response(JSON.stringify({
        error: 'segment_id is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const adminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    // 1. Fetch the active segment (include mikrotik_user_name)
    const { data: segment, error: segError } = await adminClient.from('session_segments').select('id, bundle_id, ap_id, user_id, started_at, scheduled_end, status, time_used_minutes, mikrotik_user_name, metering, allotted_minutes, network_uptime_seconds, network_status').eq('id', segment_id).eq('user_id', user.id).single();
    if (segError || !segment) {
      return new Response(JSON.stringify({
        error: 'Segment not found or does not belong to user'
      }), {
        status: 404,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    // 2. Compute time used (only meaningful if we are actually closing here)
    const now = new Date();
    const startedAt = new Date(segment.started_at);
    const timeUsedMs = now.getTime() - startedAt.getTime();
    const timeUsedMinutes = Math.max(0, Math.round(timeUsedMs / 60000));
    // 2b. Idempotent: if not active anymore, just return what we have.
    // Avoids 400s when the client retries (poor network, double-tap, sw retry).
    if (segment.status !== 'active') {
      console.log('[end-segment] already closed, returning idempotent OK', {
        segment_id,
        status: segment.status
      });
      return new Response(JSON.stringify({
        segment_id: segment.id,
        time_used_minutes: segment.time_used_minutes ?? 0,
        remaining_minutes: 0,
        bundle_status: 'unknown',
        already_ended: true,
        message: `Segment was already ${segment.status}`
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    // 2c. Usage-metered sessions are paused, not closed: the Hotspot session is
    // ended and the MAC cookie dropped, the account and its consumed uptime are
    // kept, and the user resumes by logging in again. Time only runs while
    // logged in, so nothing is billed while paused. The segment closes when the
    // allotment is spent, when the bundle is activated on another K-Zone, or at
    // the end of the bundle's validity.
    if (segment.metering === 'router_uptime') {
      const pausedAt = new Date().toISOString();
      await adminClient.from('session_segments').update({ paused_at: pausedAt, network_online: false })
        .eq('id', segment.id).eq('status', 'active');
      if (segment.ap_id && segment.mikrotik_user_name && ['applied', 'verified'].includes(segment.network_status)) {
        pendingRevocation = async ()=>{
          await new Promise((resolve)=>setTimeout(resolve, REVOCATION_HEAD_START_MS));
          try {
            const { data: apData } = await adminClient.from('access_points').select('router_ip').eq('id', segment.ap_id).single();
            if (!apData?.router_ip) throw new Error('access point has no router_ip');
            const result = await callMikrotikRelay('hotspot/pause-user', {
              router_ip: apData.router_ip, username: segment.mikrotik_user_name
            });
            if (result?.paused !== true) throw new Error('Relay did not confirm the pause');
          } catch (pauseErr) {
            console.error(`[end-segment] pause failed for segment ${segment.id}:`, pauseErr.message);
            await adminClient.from('session_segments').update({ network_last_error: `pause failed: ${pauseErr.message}` })
              .eq('id', segment.id);
          }
        };
        runAfterResponse(pendingRevocation());
        pendingRevocation = null;
      }
      const usedSeconds = segment.network_uptime_seconds || 0;
      return new Response(JSON.stringify({
        segment_id: segment.id,
        paused: true,
        paused_at: pausedAt,
        time_used_minutes: Math.ceil(usedSeconds / 60),
        remaining_minutes: Math.max(0, (segment.allotted_minutes || 0) - Math.ceil(usedSeconds / 60)),
        message: 'Session paused'
      }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    // 3. Claim the close while preserving a separately retryable network state.
    // the segment between our SELECT and now, `claimed` will be empty and we
    // must NOT double-credit the provider ledger downstream.
    const { data: claimed, error: updateError } = await adminClient.from('session_segments').update({
      status: 'ended',
      ended_at: now.toISOString(),
      time_used_minutes: timeUsedMinutes,
      network_status: segment.mikrotik_user_name ? 'revocation_pending' : 'not_requested',
      // Leave the first attempt to this request (after its response); the
      // reconciler only takes over if that attempt did not finish.
      network_next_retry_at: segment.mikrotik_user_name ? new Date(now.getTime() + 60_000).toISOString() : null
    }).eq('id', segment_id).eq('status', 'active').select('id, time_used_minutes');
    if (updateError) throw updateError;
    if (!claimed || claimed.length === 0) {
      // Lost the race — another request closed it already.
      console.log('[end-segment] race lost, returning idempotent OK', {
        segment_id
      });
      return new Response(JSON.stringify({
        segment_id: segment.id,
        time_used_minutes: segment.time_used_minutes ?? 0,
        remaining_minutes: 0,
        bundle_status: 'unknown',
        already_ended: true,
        message: 'Segment was closed concurrently'
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    // 4. DB closure and network revocation are tracked separately so a worker
    // can retry an ambiguous or failed revocation. Scheduled after the response.
    if (segment.ap_id && segment.mikrotik_user_name) pendingRevocation = async ()=>{
      await new Promise((resolve)=>setTimeout(resolve, REVOCATION_HEAD_START_MS));
      try {
        const { data: apData } = await adminClient.from('access_points').select('router_ip').eq('id', segment.ap_id).single();
        if (apData?.router_ip) {
          const revokeResult = await callMikrotikRelay('hotspot/remove-user', {
            operation_id: `revoke-${segment.id}`,
            router_ip: apData.router_ip,
            username: segment.mikrotik_user_name
          });
          if (revokeResult?.status !== 'revoked' || revokeResult?.revoked !== true) {
            throw new Error('Relay did not confirm RouterOS revocation read-back');
          }
          await adminClient.from('session_segments').update({
            network_status: 'revoked', network_revoked_at: new Date().toISOString(),
            network_last_error: null, network_next_retry_at: null
          }).eq('id', segment.id);
        } else {
          throw new Error('access point has no router_ip');
        }
      } catch (relayErr) {
        console.error(`[end-segment] Relay revoke failed for segment ${segment.id}:`, relayErr.message);
        await adminClient.from('session_segments').update({
          network_status: 'revocation_error', network_last_error: relayErr.message,
          network_next_retry_at: new Date(Date.now() + 60_000).toISOString()
        }).eq('id', segment.id);
      }
    };
    // 5. Check if bundle is exhausted
    const { data: allSegments } = await adminClient.from('session_segments').select('time_used_minutes').eq('bundle_id', segment.bundle_id);
    const totalUsed = (allSegments || []).reduce((sum, s)=>sum + (s.time_used_minutes || 0), 0);
    const { data: bundle } = await adminClient.from('user_bundles').select('total_minutes, plan_id').eq('id', segment.bundle_id).single();
    const remainingMinutes = (bundle?.total_minutes || 0) - totalUsed;
    if (remainingMinutes <= 0 && bundle) {
      await adminClient.from('user_bundles').update({
        status: 'exhausted'
      }).eq('id', segment.bundle_id);
    }
    // 6. Provider revenue allocation: shared SQL rule (settle_segment_earnings),
    // also used by expiry, exhaustion and hand-off closures. Idempotent.
    let earningsRecord = null;
    const { error: settleError } = await adminClient.rpc('settle_segment_earnings', { p_segment_id: segment.id });
    if (settleError) throw settleError;
    const { data: earnings } = await adminClient.from('provider_earnings_ledger')
      .select('id, net_xaf').eq('segment_id', segment.id).maybeSingle();
    earningsRecord = earnings;
    if (pendingRevocation) runAfterResponse(pendingRevocation());
    return new Response(JSON.stringify({
      segment_id: segment.id,
      time_used_minutes: timeUsedMinutes,
      remaining_minutes: Math.max(0, remainingMinutes),
      bundle_status: remainingMinutes <= 0 ? 'exhausted' : 'active',
      provider_earnings: earningsRecord ? {
        id: earningsRecord.id,
        net_xaf: earningsRecord.net_xaf
      } : null,
      message: 'Session ended successfully'
    }), {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  } catch (err) {
    // The segment may already be closed; its network access must still go.
    if (pendingRevocation) runAfterResponse(pendingRevocation());
    return new Response(JSON.stringify({
      error: err.message
    }), {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  }
});
