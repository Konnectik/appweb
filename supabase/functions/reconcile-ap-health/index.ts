// @ts-nocheck -- Deno Edge Function; checked by the Supabase toolchain.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { deriveAvailabilityObservation, HEALTH_FRESHNESS_MS } from '../_shared/ap-eligibility.mjs';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' }
});

async function relayHealth(routerIp) {
  const baseUrl = Deno.env.get('MIKROTIK_RELAY_URL');
  const apiKey = Deno.env.get('MIKROTIK_RELAY_API_KEY');
  if (!baseUrl || !apiKey) throw new Error('relay is not configured');
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 5000);
  const started = Date.now();
  try {
    const response = await fetch(`${baseUrl}/router/health`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({ router_ip: routerIp })
    });
    if (!response.ok) throw new Error(`relay returned ${response.status}`);
    return { ...(await response.json()), latency_ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req)=>{
  const expected = Deno.env.get('AP_HEALTH_CRON_TOKEN');
  if (!expected || req.headers.get('Authorization') !== `Bearer ${expected}`) {
    return json(401, { error: 'unauthorized' });
  }
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: aps, error } = await admin.from('access_points')
    .select('id, router_ip, status, tunnel_last_seen');
  if (error) return json(500, { error: error.message });

  const results = [];
  for (const ap of aps ?? []) {
    let router_api_ok = null;
    let hotspot_ok = null;
    let latency_ms = null;
    let reason = null;
    const tunnelMs = ap.tunnel_last_seen ? Date.parse(ap.tunnel_last_seen) : Number.NaN;
    const tunnel_recent = Number.isFinite(tunnelMs) && Date.now() - tunnelMs >= 0
      && Date.now() - tunnelMs <= HEALTH_FRESHNESS_MS;
    try {
      if (!ap.router_ip) throw new Error('router_ip is not configured');
      const health = await relayHealth(ap.router_ip);
      router_api_ok = health.router_api_ok === true;
      hotspot_ok = health.hotspot_ok === true;
      latency_ms = health.latency_ms;
      reason = health.reason ?? null;
    } catch (healthError) {
      router_api_ok = false;
      hotspot_ok = false;
      reason = healthError.message;
    }
    const derived = deriveAvailabilityObservation({
      maintenance: ap.status === 'maintenance', tunnel_recent, router_api_ok, hotspot_ok
    });
    const { data: persisted, error: persistError } = await admin.rpc('record_ap_health', {
      p_ap_id: ap.id,
      p_tunnel_last_seen: ap.tunnel_last_seen,
      p_router_api_ok: router_api_ok,
      p_hotspot_ok: hotspot_ok,
      p_latency_ms: latency_ms,
      p_reason: reason ?? derived.reason,
      p_source: 'reconcile-ap-health'
    });
    results.push({ ap_id: ap.id, status: derived.status,
      persisted: !persistError, error: persistError?.message ?? null, result: persisted ?? null });
  }
  return json(200, { checked: results.length, results });
});
