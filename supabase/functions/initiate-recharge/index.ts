import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { authenticatePaymentRequest, authFailureResponse } from '../_shared/payment-auth.mjs';
import { classifyCollectionResponse } from '../_shared/netwallet-response.mjs';
import { normalizeCameroonPhone, detectCameroonOperator } from '../_shared/cameroon-mobile-money.mjs';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version'
};
const TOKEN_TIMEOUT_MS = 10_000;
const PAYMENT_TIMEOUT_MS = 20_000;
let cachedToken = null;
let tokenExpiresAt = 0;
async function fetchJsonWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let body = null;
    try { body = await response.json(); } catch (error) {
      if (controller.signal.aborted) throw error;
    }
    return { ok: response.ok, status: response.status, body };
  } finally{
    clearTimeout(timer);
  }
}
async function getNetwalletToken() {
  if (cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  const baseUrl = Deno.env.get('NETWALLET_BASE_URL') || 'https://netwalletpay.com';
  const t0 = Date.now();
  const res = await fetchJsonWithTimeout(`${baseUrl}/api/v1/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      primary_key: Deno.env.get('NETWALLET_PRIMARY_KEY'),
      email: Deno.env.get('NETWALLET_EMAIL'),
      grant_type: 'primary_key'
    })
  }, TOKEN_TIMEOUT_MS);
  console.log(`[initiate-recharge] token ${res.status} in ${Date.now() - t0}ms`);
  if (!res.ok) {
    throw new Error(`Netwallet token error ${res.status}`);
  }
  const json = res.body;
  if (typeof json?.access_token !== 'string' || !json.access_token.trim()) throw new Error('Invalid Netwallet token response');
  cachedToken = json.access_token;
  const ttl = Number(json.expires_in);
  tokenExpiresAt = Date.now() + (Number.isFinite(ttl) ? Math.max(0, ttl - 60) : 0) * 1000;
  return cachedToken;
}
function mapProvider(method) {
  switch(method){
    case 'momo':
      return {
        MethodType: 'MOMO',
        MethodProvider: 'mtn_cm'
      };
    case 'om':
      return {
        MethodType: 'ORANGE_MONEY',
        MethodProvider: 'orange_cm'
      };
    default:
      return {
        MethodType: 'MOMO',
        MethodProvider: 'mtn_cm'
      };
  }
}
async function computeHash(parts) {
  const input = parts.join('_');
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map((b)=>b.toString(16).padStart(2, '0')).join('');
}
Deno.serve(async (req)=>{
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: corsHeaders
    });
  }
  try {
    const auth = await authenticatePaymentRequest(req, createClient, (key) => Deno.env.get(key));
    if (!auth.user) return authFailureResponse(auth, corsHeaders, 'initiate-recharge');
    const user = auth.user;
    const userId = user.id;
    const { amount_xaf, payment_method, phone_number } = await req.json();
    if (!Number.isSafeInteger(amount_xaf) || amount_xaf < 100 || !Number.isSafeInteger(amount_xaf + Math.ceil(amount_xaf * 0.05))) {
      return new Response(JSON.stringify({
        error: 'amount_xaf must be at least 100'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (!payment_method || ![
      'momo',
      'om'
    ].includes(payment_method)) {
      return new Response(JSON.stringify({
        error: 'Invalid payment_method (momo, om)'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const normalizedPhone = normalizeCameroonPhone(phone_number);
    const operator = detectCameroonOperator(normalizedPhone);
    if (!normalizedPhone || !operator) {
      return Response.json({ error: 'Numéro Mobile Money camerounais invalide.', code: 'RECHARGE_PHONE_INVALID' }, { status: 400, headers: corsHeaders });
    }
    const expectedOperator = payment_method === 'momo' ? 'mtn' : 'orange';
    if (operator !== expectedOperator) {
      console.warn('[initiate-recharge] operator mismatch', { selected: expectedOperator, detected: operator });
      return Response.json({ error: 'Le numéro ne correspond pas à l’opérateur sélectionné.', code: 'RECHARGE_OPERATOR_MISMATCH' }, { status: 400, headers: corsHeaders });
    }
    if (['NETWALLET_PRIMARY_KEY', 'NETWALLET_EMAIL', 'NETWALLET_SECONDARY_KEY'].some((key) => !Deno.env.get(key)?.trim())) {
      console.error('[initiate-recharge] Netwallet configuration incomplete');
      return Response.json({ error: 'Service de paiement indisponible', code: 'RECHARGE_NOT_SUBMITTED' }, { status: 503, headers: corsHeaders });
    }
    const adminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    const commission = Math.ceil(amount_xaf * 0.05);
    const total_to_charge = amount_xaf + commission;
    const netwallet_fee = Math.ceil(amount_xaf * 0.02);
    const konnectik_profit = commission - netwallet_fee;
    const orderId = `RCH${Date.now()}${crypto.randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const { MethodType, MethodProvider } = mapProvider(payment_method);
    const secondaryKey = Deno.env.get('NETWALLET_SECONDARY_KEY');
    const hash = await computeHash([
      'COLLECTION',
      'MOBILE_MONEY',
      MethodProvider,
      orderId,
      secondaryKey
    ]);
    const baseUrl = Deno.env.get('NETWALLET_BASE_URL') || 'https://netwalletpay.com';
    const callbackUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/recharge-webhook`;
    console.log('[initiate-recharge] start', {
      amount_xaf,
      payment_method,
      orderId,
      operator
    });
    // Persist the command before contacting the provider. A timeout after the
    // provider accepted the request must remain reconcilable, not disappear.
    const { data: tx, error: txError } = await adminClient.from('wallet_transactions').insert({
      user_id: userId,
      type: 'recharge',
      amount_xaf: total_to_charge,
      fee_xaf: commission,
      net_xaf: amount_xaf,
      reference: orderId,
      status: 'pending',
      provider_request_status: 'created',
      provider_updated_at: new Date().toISOString()
    }).select('id, reference').single();
    if (txError) throw txError;

    const resultResponse = (status, payload) => Response.json({
      transaction_id: tx.id, reference: tx.reference, ...payload
    }, { status, headers: corsHeaders });
    const unknown = async (reason, providerCode = null) => {
      // Never make an ambiguous provider response terminal: a signed callback
      // may still credit this pending transaction. Do not overwrite confirmation.
      const { error } = await adminClient.from('wallet_transactions').update({
        provider_request_status: 'unknown',
        provider_error: reason,
        provider_updated_at: new Date().toISOString()
      }).eq('id', tx.id).eq('status', 'pending');
      if (error) console.error('[initiate-recharge] unknown persistence failed', { orderId, code: error.code });
      return resultResponse(502, {
        error: providerCode === '5000' ? 'Le prestataire de paiement est momentanément indisponible. Vérifiez votre historique avant de réessayer.' : 'Statut du paiement indéterminé. Vérifiez votre historique avant de réessayer.',
        code: providerCode === '5000' ? 'RECHARGE_PROVIDER_UNAVAILABLE' : 'RECHARGE_OUTCOME_UNKNOWN',
        ...(providerCode ? { provider_code: providerCode } : {})
      });
    };
    const link = (accepted, aggregatorRef, error) => adminClient.rpc('link_recharge_provider_response', {
      p_transaction_id: tx.id, p_aggregator_ref: aggregatorRef,
      p_accepted: accepted, p_error: error
    });
    let nwToken;
    try {
      nwToken = await getNetwalletToken();
    } catch (error) {
      console.warn('[initiate-recharge] token request failed', { orderId, name: error?.name });
      const { error: linkError } = await link(false, null, 'token_request_failed');
      if (linkError) return await unknown('token_state_persistence_failed');
      return resultResponse(503, { error: 'Service de paiement indisponible', code: 'RECHARGE_NOT_SUBMITTED' });
    }
    const t1 = Date.now();
    let nwRes;
    try {
      nwRes = await fetchJsonWithTimeout(`${baseUrl}/api/v1/global/collection/request-payment`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${nwToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          CurrencyCode: 'XAF', OrderID: orderId, Amount: total_to_charge,
          Method: 'MOBILE_MONEY', MethodType, CountryCode: 'CM', MethodProvider,
          PhoneNumber: normalizedPhone, Description: `Konnectik wallet recharge ${orderId}`,
          CallbackUrl: callbackUrl, Hash: hash
        })
      }, PAYMENT_TIMEOUT_MS);
    } catch (error) {
      console.warn('[initiate-recharge] request-payment transport error', { orderId, name: error?.name });
      return await unknown('request_outcome_unknown');
    }
    const provider = classifyCollectionResponse(nwRes.ok, nwRes.status, nwRes.body);
    console.log('[initiate-recharge] request-payment', {
      orderId, httpStatus: nwRes.status, ms: Date.now() - t1,
      nwStatusCode: provider.status, errorCode: provider.errorCode, outcome: provider.outcome
    });
    if (nwRes.status === 401 || nwRes.status === 403) {
      // Do not resend a payment with a new token. Invalidate only for future
      // requests; the current payment must be reconciled.
      cachedToken = null;
      tokenExpiresAt = 0;
    }
    if (provider.outcome === 'unknown' && [provider.status, provider.errorCode].includes('5000')) return await unknown('5000', '5000');
    if (provider.outcome === 'unknown') return await unknown(['provider_response_unknown', nwRes.status, provider.status, provider.errorCode].filter(Boolean).join(':'));
    if (provider.outcome === 'rejected') {
      const { data: linked, error: linkError } = await link(false, null, provider.rejectionCode);
      if (linkError || !linked) return await unknown('provider_link_failed');
      if (linked.already_confirmed) return resultResponse(200, { status: 'confirmed', message: 'Recharge confirmed before provider response' });
      if (provider.rejectionCode === '4005') return resultResponse(400, { error: 'Le prestataire a refusé ce numéro Mobile Money. Vérifiez le numéro et l’opérateur.', code: 'RECHARGE_PHONE_INVALID', provider_code: '4005' });
      return resultResponse(502, { error: 'Le prestataire a refusé la demande de paiement.', code: 'RECHARGE_REJECTED', provider_code: provider.rejectionCode });
    }
    const aggregatorRef = provider.aggregatorRef;
    const { data: linked, error: linkError } = await link(true, aggregatorRef, null);
    if (linkError || !linked) return await unknown('provider_link_failed');
    return new Response(JSON.stringify({
      transaction_id: tx.id,
      reference: tx.reference,
      aggregator_ref: aggregatorRef,
      status: linked.status,
      amount_xaf,
      total_charged_xaf: total_to_charge,
      fee_xaf: commission,
      konnectik_profit_xaf: konnectik_profit,
      message: 'Recharge initiated — awaiting payment confirmation'
    }), {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  } catch (err) {
    console.error('[initiate-recharge] FATAL', { code: err?.code, name: err?.name });
    return new Response(JSON.stringify({
      error: 'Statut du paiement à vérifier', code: 'RECHARGE_OUTCOME_UNKNOWN'
    }), {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });
  }
});
