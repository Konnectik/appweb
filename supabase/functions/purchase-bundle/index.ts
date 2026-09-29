import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg)=>deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const GPS_GRACE_METERS = 50;
const GPS_GRACE_FACTOR = 1.3;
function planTotalMinutes(p) {
  const unit = (p.duration_unit || 'minutes').toLowerCase();
  switch(unit){
    case 'minute':
    case 'minutes':
    case 'min':
      return p.duration;
    case 'hour':
    case 'hours':
    case 'h':
      return p.duration * 60;
    case 'day':
    case 'days':
    case 'd':
      return p.duration * 60 * 24;
    case 'week':
    case 'weeks':
      return p.duration * 60 * 24 * 7;
    case 'month':
    case 'months':
      return p.duration * 60 * 24 * 30;
    default:
      return p.duration;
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
    const { plan_id, idempotency_key, ap_id, user_lat, user_lng, gps_accuracy_m } = await req.json();
    if (!plan_id || typeof plan_id !== 'string') {
      return new Response(JSON.stringify({
        error: 'plan_id is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const adminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    if (ap_id && typeof user_lat === 'number' && typeof user_lng === 'number') {
      const { data: ap } = await adminClient.from('access_points').select('id, zone_label, latitude, longitude, propagation_radius_m').eq('id', ap_id).maybeSingle();
      if (ap && typeof ap.latitude === 'number' && typeof ap.longitude === 'number' && ap.propagation_radius_m) {
        const distance = haversineMeters(user_lat, user_lng, ap.latitude, ap.longitude);
        const maxAllowed = ap.propagation_radius_m * GPS_GRACE_FACTOR + GPS_GRACE_METERS + (typeof gps_accuracy_m === 'number' ? gps_accuracy_m : 0);
        if (distance > maxAllowed) {
          return new Response(JSON.stringify({
            error: `Vous êtes trop loin de ${ap.zone_label} pour acheter ce forfait.`,
            code: 'OUT_OF_RANGE',
            distance_m: Math.round(distance),
            max_allowed_m: Math.round(maxAllowed)
          }), {
            status: 403,
            headers: {
              ...corsHeaders,
              'Content-Type': 'application/json'
            }
          });
        }
      }
    }
    if (!idempotency_key || typeof idempotency_key !== 'string') {
      return new Response(JSON.stringify({ error: 'stable idempotency_key is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const { data: plan, error: planError } = await adminClient.from('bundles').select('*').eq('id', plan_id).single();
    if (planError || !plan) {
      return new Response(JSON.stringify({
        error: 'Plan not found'
      }), {
        status: 404,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const DEFAULT_BUNDLE_TTL_DAYS = 30;
    const reference = `BUY${Date.now()}${crypto.randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const expiresAt = new Date(Date.now() + DEFAULT_BUNDLE_TTL_DAYS * 86400000).toISOString();
    const { data: result, error: purchaseError } = await adminClient.rpc('purchase_bundle_atomic', {
      p_user_id: user.id,
      p_plan_id: plan_id,
      p_idempotency_key: idempotency_key,
      p_reference: reference,
      p_expires_at: expiresAt
    });
    if (purchaseError) throw purchaseError;
    return new Response(JSON.stringify({
      bundle_id: result.bundle_id,
      new_balance_xaf: result.new_balance_xaf,
      message: result.outcome === 'already_purchased' ? 'Already purchased' : 'Bundle purchased successfully'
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
