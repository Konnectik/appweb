import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { mapNetwalletStatus, validateCallbackToken } from '../_shared/netwallet-callback.mjs';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version'
};
Deno.serve(async (req)=>{
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: corsHeaders
    });
  }
  try {
    const body = await req.json();
    const { Status, TransactionId, OrderID } = body;
    if (!TransactionId || typeof TransactionId !== 'string') {
      return new Response(JSON.stringify({
        error: 'TransactionId is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (!Status || typeof Status !== 'string') {
      return new Response(JSON.stringify({
        error: 'Status is required'
      }), {
        status: 400,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const adminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    const { data: tx, error: txError } = await adminClient.from('wallet_transactions').select('id, reference').or(`aggregator_ref.eq.${TransactionId}${typeof OrderID === 'string' ? `,reference.eq.${OrderID}` : ''}`).eq('type', 'recharge').maybeSingle();
    if (txError || !tx) {
      return new Response(JSON.stringify({
        error: 'Transaction not found or already processed',
        idempotent: true
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    const callbackToken = req.headers.get('X-CallbackToken');
    // Target contract: unsigned callbacks are never authoritative. Deployment
    // remains blocked until Netwallet confirms this header in production.
    if (!callbackToken || !await validateCallbackToken(callbackToken, tx.reference, Deno.env.get('NETWALLET_SECONDARY_KEY'))) {
      return new Response(JSON.stringify({ error: 'Missing or invalid callback token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const internalStatus = mapNetwalletStatus(Status);
    if (internalStatus === 'pending') {
      return new Response(JSON.stringify({
        received: true
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    if (internalStatus === 'confirmed') {
      const { data: result, error: creditError } = await adminClient.rpc('confirm_recharge_atomic', {
        p_aggregator_ref: TransactionId,
        p_reference: typeof OrderID === 'string' ? OrderID : tx.reference
      });
      if (creditError) throw creditError;
      console.log('[recharge-webhook] confirmation processed', {
        transactionId: tx.id,
        outcome: result?.outcome
      });
      return new Response(JSON.stringify({
        received: true,
        idempotent: result?.outcome === 'already_confirmed'
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json'
        }
      });
    }
    await adminClient.from('wallet_transactions').update({
      status: 'failed'
    }).eq('id', tx.id).eq('status', 'pending');
    return new Response(JSON.stringify({
      received: true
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
