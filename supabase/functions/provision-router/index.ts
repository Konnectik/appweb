// @ts-nocheck -- Deno Edge Function; checked by the Supabase toolchain.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildRouterCredentialCommand, decryptRouterSecret, issueRouterCredential,
} from '../_shared/router-credentials.mjs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

function buildCommand(privateKey: string, vpsPublicKey: string, assignedIp: string, credentialCommand: string) {
  const relayHost = Deno.env.get('MIKROTIK_RELAY_WG_ENDPOINT') || 'relay.konnectik.cm';
  return `/interface wireguard add \\
  name="konnectik-vpn" \\
  private-key="${privateKey}"

/interface wireguard peers add \\
  interface="konnectik-vpn" \\
  public-key="${vpsPublicKey}" \\
  endpoint-address="${relayHost}" \\
  endpoint-port=51820 \\
  allowed-address=10.99.0.1/32 \\
  persistent-keepalive=25s

/ip address add \\
  address="${assignedIp}/24" \\
  interface="konnectik-vpn"

/ip service set www \\
  disabled=no port=80 \\
  address=10.99.0.0/24

/ip firewall filter add \\
  chain=input src-address=10.99.0.0/24 \\
  action=accept place-before=0 \\
  comment="Allow Konnectik relay"

${credentialCommand}`;
}

async function callRelay(path: string, payload: Record<string, unknown>, timeoutMs = 8000) {
  const url = Deno.env.get('MIKROTIK_RELAY_URL');
  const apiKey = Deno.env.get('MIKROTIK_RELAY_API_KEY');
  if (!url || !apiKey) throw new Error('Mikrotik relay not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify(payload), signal: controller.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Relay ${res.status}: ${body?.error || 'request failed'}`);
    return body;
  } finally { clearTimeout(timer); }
}

function decodeKey(value: string) {
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new Error('WG_PROVISIONING_KEK must be 32 bytes in base64');
  return bytes;
}
function encode(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function encryptPrivateKey(privateKey: string) {
  const configured = Deno.env.get('WG_PROVISIONING_KEK');
  if (!configured) throw new Error('WG_PROVISIONING_KEK not configured');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', decodeKey(configured), 'AES-GCM', false, ['encrypt']);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(privateKey)));
  return `aes-gcm-v1:${encode(iv)}:${encode(encrypted)}`;
}
async function decryptPrivateKey(ciphertext: string) {
  const configured = Deno.env.get('WG_PROVISIONING_KEK');
  if (!configured) throw new Error('WG_PROVISIONING_KEK not configured');
  const [version, iv64, data64] = ciphertext.split(':');
  if (version !== 'aes-gcm-v1' || !iv64 || !data64) throw new Error('unsupported private-key ciphertext');
  const key = await crypto.subtle.importKey('raw', decodeKey(configured), 'AES-GCM', false, ['decrypt']);
  const iv = Uint8Array.from(atob(iv64), (c) => c.charCodeAt(0));
  const data = Uint8Array.from(atob(data64), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json(401, { error: 'Missing authorization' });
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json(401, { error: 'Unauthorized' });
    const body = await req.json().catch(() => ({}));
    const apId = body?.ap_id;
    if (!apId || typeof apId !== 'string') return json(400, { error: 'ap_id is required' });

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: ap, error: apError } = await admin.from('access_points')
      .select('id, provider_id, providers(user_id)').eq('id', apId).single();
    if (apError || !ap) return json(404, { error: 'Access point not found' });
    const { data: isAdmin } = await admin.rpc('has_role', { _user_id: user.id, _role: 'admin' });
    if (!isAdmin && ap.providers?.user_id !== user.id) return json(403, { error: 'Forbidden' });

    const credentialsKek = Deno.env.get('ROUTER_CREDENTIALS_KEK');

    if (body?.action === 'rotate_router_credentials') {
      // Explicit operator action: replaces the relay's RouterOS password for
      // this AP. The command is the only place the clear password appears.
      const issued = await issueRouterCredential(credentialsKek, apId);
      const { data: rotated, error: rotateError } = await admin.rpc('rotate_router_credentials', {
        p_ap_id: apId, p_username: issued.username,
        p_password_ciphertext: issued.password_ciphertext, p_encryption_version: issued.encryption_version,
      });
      if (rotateError) throw rotateError;
      return json(200, {
        ap_id: apId, action: 'rotate_router_credentials',
        router_credentials_generation: rotated?.generation ?? null,
        command: buildRouterCredentialCommand({ username: issued.username, password: issued.password }),
        command_delivery: 'delivered_once',
      });
    }
    if (body?.action !== undefined) return json(400, { error: 'unsupported action' });

    const { data: preparedRows, error: prepareError } = await admin.rpc('prepare_router_provisioning', { p_ap_id: apId });
    if (prepareError) throw prepareError;
    let operation = preparedRows?.[0];
    if (!operation) throw new Error('provisioning operation was not prepared');

    if (!operation.public_key) {
      const pair = await callRelay('/internal/generate-keypair', { operation_id: operation.operation_id });
      if (!pair?.public_key || !pair?.private_key) throw new Error('Relay returned invalid keypair');
      const ciphertext = await encryptPrivateKey(pair.private_key);
      const { error: keyError } = await admin.rpc('store_router_provisioning_keypair', {
        p_operation_id: operation.operation_id,
        p_public_key: pair.public_key,
        p_private_key_ciphertext: ciphertext,
        p_encryption_version: 'aes-gcm-v1',
      });
      if (keyError && keyError.code !== '23505') throw keyError;
    }
    const { data: current, error: currentError } = await admin.from('router_provisioning_operations')
      .select('*').eq('id', operation.operation_id).single();
    if (currentError) throw currentError;
    operation = { ...operation, ...current };

    const peerRequest = { operation_id: operation.operation_id, public_key: operation.public_key, assigned_ip: operation.tunnel_ip };
    let peer = await callRelay('/internal/peer-status', peerRequest);
    if (peer.status === 'conflict') {
      await admin.rpc('record_router_provisioning_state', {
        p_operation_id: operation.operation_id, p_state: 'needs_intervention',
        p_error: peer.reason || 'WireGuard peer conflict',
      });
      return json(409, { operation_id: operation.operation_id, state: 'needs_intervention', error: 'WireGuard configuration conflict' });
    }
    if (peer.status === 'missing') {
      try { await callRelay('/internal/add-peer', peerRequest); } catch (_ambiguousError) {
        // Lost response is ambiguous. The read-back below is authoritative.
      }
      peer = await callRelay('/internal/peer-status', peerRequest);
    }
    if (peer.status !== 'exact') {
      await admin.rpc('record_router_provisioning_state', {
        p_operation_id: operation.operation_id, p_state: 'configuration_prepared',
        p_error: 'VPS peer is not confirmed',
      });
      return json(503, { operation_id: operation.operation_id, state: 'configuration_prepared', error: 'VPS peer is not confirmed; retry is safe' });
    }

    const resultingState = peer.handshake_observed ? 'handshake_observed' : 'peer_applied_on_vps';
    await admin.rpc('record_router_provisioning_state', {
      p_operation_id: operation.operation_id, p_state: resultingState, p_error: null,
    });
    const vpsPublicKey = Deno.env.get('VPS_WG_PUBLIC_KEY');
    if (!vpsPublicKey) throw new Error('VPS_WG_PUBLIC_KEY not configured');
    // RouterOS credentials travel in the same one-time command as the private
    // key. They are ensured before the claim so a missing key or a storage
    // error never burns the single delivery. An AP whose command was already
    // delivered gets no implicit credential: the relay would start using a
    // password its router does not have. Those use the explicit rotation.
    let credentialCommand: string | null = null;
    if (!operation.delivery_claimed_at) {
      const issued = await issueRouterCredential(credentialsKek, apId);
      const { data: stored, error: credentialError } = await admin.rpc('ensure_router_credentials', {
        p_ap_id: apId, p_username: issued.username,
        p_password_ciphertext: issued.password_ciphertext, p_encryption_version: issued.encryption_version,
      });
      if (credentialError) throw credentialError;
      if (!stored?.password_ciphertext) throw new Error('router credentials were not stored');
      credentialCommand = buildRouterCredentialCommand({
        username: stored.username,
        password: await decryptRouterSecret(stored.password_ciphertext, credentialsKek, apId),
      });
    }
    const { data: claimedCiphertext, error: claimError } = await admin.rpc('claim_router_private_key_delivery', {
      p_operation_id: operation.operation_id,
    });
    if (claimError) throw claimError;
    const command = claimedCiphertext && credentialCommand
      ? buildCommand(await decryptPrivateKey(claimedCiphertext), vpsPublicKey, operation.tunnel_ip, credentialCommand)
      : undefined;
    return json(200, {
      operation_id: operation.operation_id, tunnel_ip: operation.tunnel_ip,
      state: resultingState, peer_confirmed: true,
      handshake_observed: Boolean(peer.handshake_observed), command,
      command_delivery: command ? 'delivered_once' : 'already_delivered',
      router_credentials: command ? 'included' : 'use_rotation',
    });
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Unexpected error' });
  }
});
