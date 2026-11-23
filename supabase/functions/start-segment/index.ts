// @ts-nocheck -- Deno Edge Function; checked by the Supabase toolchain.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { checkAvailability, checkProximity } from '../_shared/ap-eligibility.mjs';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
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
  const timer = setTimeout(()=>controller.abort(), 5000);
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
Deno.serve(async (req)=>{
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
    const { bundle_id, ap_id, mac_address, ios_token, user_lat, user_lng, gps_accuracy_m, user_location_at, activation_id } = await req.json();
    if (!bundle_id || typeof bundle_id !== 'string') {
      return new Response(JSON.stringify({
        error: 'bundle_id is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (!ap_id || typeof ap_id !== 'string') {
      return new Response(JSON.stringify({
        error: 'ap_id is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (!activation_id || typeof activation_id !== 'string') {
      return new Response(JSON.stringify({ error: 'activation_id is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const adminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    const { data: priorActivation } = await adminClient.from('session_segments')
      .select('id, user_id, bundle_id, started_at, scheduled_end, mikrotik_user_name, network_status, network_attempts, status')
      .eq('activation_id', activation_id).maybeSingle();
    if (priorActivation && (priorActivation.user_id !== user.id || priorActivation.bundle_id !== bundle_id)) {
      return new Response(JSON.stringify({ error: 'activation_id belongs to another command' }), {
        status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (priorActivation && ['applied', 'verified'].includes(priorActivation.network_status)) {
      return new Response(JSON.stringify({
        segment_id: priorActivation.id,
        started_at: priorActivation.started_at,
        scheduled_end: priorActivation.scheduled_end,
        mikrotik_user_name: priorActivation.mikrotik_user_name,
        network_status: priorActivation.network_status,
        idempotent: true
      }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    // 0. Verify authoritative availability and conservative GPS proximity before
    // creating a segment or starting paid time. Client-supplied status is ignored.
    const { data: ap, error: apError } = await adminClient.from('access_points').select(
      'id, zone_label, latitude, longitude, propagation_radius_m, status, router_ip, tunnel_last_seen, availability_status, availability_checked_at, availability_reason, router_api_ok, hotspot_ok'
    ).eq('id', ap_id).single();
    if (apError || !ap) {
      return new Response(JSON.stringify({
        error: 'Access point not found',
        code: 'AP_NOT_FOUND'
      }), {
        status: 404,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const availability = checkAvailability(ap);
    if (!availability.ok) {
      return new Response(JSON.stringify({ error: availability.message, code: availability.code,
        availability_status: ap.availability_status ?? 'unknown',
        last_checked_at: ap.availability_checked_at, reason: ap.availability_reason }), {
        status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const proximity = checkProximity(ap, {
      latitude: user_lat, longitude: user_lng, accuracy_m: gps_accuracy_m, captured_at: user_location_at
    });
    if (!proximity.ok) {
      return new Response(JSON.stringify({ error: proximity.message, ...proximity }), {
        status: proximity.code === 'OUT_OF_RANGE' ? 403 : 422,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (!ap.router_ip) {
      return new Response(JSON.stringify({ error: 'Le réseau de cette K-Zone n’est pas configuré.', code: 'ROUTER_NOT_CONFIGURED' }), {
        status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    try {
      const liveHealth = await callMikrotikRelay('router/health', { router_ip: ap.router_ip });
      if (liveHealth?.router_api_ok !== true || liveHealth?.hotspot_ok !== true) {
        return new Response(JSON.stringify({
          error: 'Le routeur ou son portail Wi-Fi ne répond pas correctement.', code: 'ROUTER_HEALTH_CHECK_FAILED'
        }), { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
    } catch (healthError) {
      return new Response(JSON.stringify({
        error: 'Impossible de vérifier le routeur pour le moment.', code: 'ROUTER_HEALTH_CHECK_FAILED'
      }), { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    // 1. Validate the bundle belongs to the user and is active
    const { data: bundle, error: bundleError } = await adminClient.from('user_bundles').select('id, user_id, plan_id, total_minutes, status, expires_at').eq('id', bundle_id).eq('user_id', user.id).single();
    if (bundleError || !bundle) {
      return new Response(JSON.stringify({
        error: 'Bundle not found or does not belong to user'
      }), {
        status: 404,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (bundle.status !== 'active') {
      return new Response(JSON.stringify({
        error: `Bundle is ${bundle.status}, cannot start session`
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    // Check expiry
    if (bundle.expires_at && new Date(bundle.expires_at) < new Date()) {
      await adminClient.from('user_bundles').update({
        status: 'expired'
      }).eq('id', bundle_id);
      return new Response(JSON.stringify({
        error: 'Bundle has expired'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    // 3-6. Remaining minutes and atomic activation. A bundle has at most one
    // open segment. With usage metering that segment survives pauses:
    //  - same K-Zone: it is resumed as is (same Wi-Fi account, consumed time kept);
    //  - another K-Zone: it is closed at its last measured usage, then a new
    //    activation is created here with what remains.
    const apRouterIp = ap.router_ip;
    const proposedNetworkUser = `k-${user.id.slice(0, 8)}-${activation_id.slice(0, 8)}`;
    let remainingMinutes = 0;
    let activation = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data: usedRows } = await adminClient.from('session_segments').select('time_used_minutes').eq('bundle_id', bundle_id);
      const usedMinutes = (usedRows || []).reduce((sum, r)=>sum + (r.time_used_minutes || 0), 0);
      remainingMinutes = bundle.total_minutes - usedMinutes;
      if (remainingMinutes <= 0) {
        await adminClient.from('user_bundles').update({ status: 'exhausted' }).eq('id', bundle_id);
        return new Response(JSON.stringify({ error: 'No remaining minutes on this bundle' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }
      const { data: created, error: segmentError } = await adminClient.rpc('create_activation_segment_atomic', {
        p_user_id: user.id, p_bundle_id: bundle_id, p_ap_id: ap_id,
        p_activation_id: activation_id, p_mac_address: mac_address || null,
        p_ios_token: ios_token || null, p_network_username: proposedNetworkUser
      });
      if (segmentError) throw segmentError;
      if (created.outcome !== 'active_conflict') { activation = created; break; }
      const { data: open } = await adminClient.from('session_segments')
        .select('id, ap_id, status, metering, started_at, scheduled_end, allotted_minutes, network_uptime_seconds, network_online, mikrotik_user_name, network_status')
        .eq('id', created.segment_id).single();
      const resumable = open?.status === 'active' && open.metering === 'router_uptime'
        && ['applied', 'verified'].includes(open.network_status);
      if (resumable && open.ap_id === ap_id) {
        return new Response(JSON.stringify({
          segment_id: open.id, started_at: open.started_at, scheduled_end: open.scheduled_end,
          metering: open.metering, allotted_minutes: open.allotted_minutes,
          network_uptime_seconds: open.network_uptime_seconds,
          remaining_minutes: Math.max(0, remainingMinutes),
          mikrotik_user_name: open.mikrotik_user_name, network_status: open.network_status,
          resumed: true, internet_access_confirmed: false,
          message: 'Session resumed'
        }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      if (resumable && attempt === 0) {
        const { error: closeError } = await adminClient.rpc('close_metered_segment', {
          p_segment_id: open.id, p_reason: 'activated on another K-Zone'
        });
        if (closeError) throw closeError;
        continue;
      }
      return new Response(JSON.stringify({ error: 'An active session already exists for this bundle', segment_id: created.segment_id }), {
        status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (!activation) throw new Error('activation could not be created');
    // Paid time is the RouterOS uptime of the account (limit-uptime =
    // remaining). scheduled_end is only the hard stop: the bundle's validity.
    const now = new Date();
    const validityEnd = bundle.expires_at ? new Date(bundle.expires_at) : new Date(now.getTime() + 30 * 86400_000);
    const segment = { id: activation.segment_id, mikrotik_user_name: activation.network_username };
    // 7. Authorize user on Mikrotik router via VPS relay
    if (ap_id && apRouterIp) {
      try {
        const relayResult = await callMikrotikRelay('hotspot/add-user', {
          operation_id: activation_id,
          router_ip: apRouterIp,
          username: segment.mikrotik_user_name,
          time_limit: formatTimeLimit(remainingMinutes),
          mac_address: mac_address || null
        });
        if (relayResult?.status !== 'applied' || relayResult?.configuration_applied !== true) {
          throw new Error('Relay did not confirm RouterOS read-back');
        }
        await adminClient.from('session_segments').update({
          status: 'active', started_at: now.toISOString(), scheduled_end: validityEnd.toISOString(), ended_at: null,
          metering: 'router_uptime', allotted_minutes: remainingMinutes,
          network_uptime_seconds: 0, network_online: false, network_usage_seen_at: null, paused_at: null,
          network_status: 'verified',
          network_user_id: relayResult.network_user_id || segment.mikrotik_user_name,
          network_applied_at: new Date().toISOString(),
          network_last_error: null, network_next_retry_at: null,
          network_attempts: (priorActivation?.network_attempts || 0) + 1
        }).eq('id', segment.id);
      } catch (relayErr) {
        // Ambiguous failure: retain the same active command and network username.
        // A retry with the same activation_id resumes it; no paid time is consumed.
        await adminClient.from('session_segments').update({
          network_status: 'retryable_error',
          network_last_error: relayErr.message,
          network_attempts: (priorActivation?.network_attempts || 0) + 1,
          network_next_retry_at: new Date(Date.now() + 60_000).toISOString()
        }).eq('id', segment.id);
        return new Response(JSON.stringify({
          error: 'Failed to authorize on router',
          detail: relayErr.message,
          segment_id: segment.id
        }), {
          status: 502,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json'
          }
        });
      }
    } else {
      await adminClient.from('session_segments').update({
        network_status: 'retryable_error', network_last_error: 'access point has no router_ip',
        network_attempts: (priorActivation?.network_attempts || 0) + 1,
        network_next_retry_at: new Date(Date.now() + 60_000).toISOString()
      }).eq('id', segment.id);
      return new Response(JSON.stringify({ error: 'Access point network is not configured', segment_id: segment.id }), {
        status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({
      segment_id: segment.id,
      started_at: now.toISOString(),
      scheduled_end: validityEnd.toISOString(),
      metering: 'router_uptime',
      allotted_minutes: remainingMinutes,
      network_uptime_seconds: 0,
      remaining_minutes: remainingMinutes,
      mikrotik_user_name: segment.mikrotik_user_name,
      activation_id,
      network_status: apRouterIp ? 'verified' : 'not_requested',
      internet_access_confirmed: false,
      message: 'Session started successfully'
    }), {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  } catch (err) {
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
