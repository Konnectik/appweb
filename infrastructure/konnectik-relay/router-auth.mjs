// Resolves the RouterOS REST credentials for one router address.
//
// Per-AP credentials (table router_credentials, via the service-role RPC
// router_credentials_for_ip) take precedence. An address without a stored
// credential keeps the legacy ROUTER_DEFAULT_USER/PASSWORD pair so routers
// provisioned before this change keep working until they are rotated.
// A stored credential that cannot be decrypted is an error, never a silent
// fallback to the shared pair.
//
// Decryption mirrors supabase/functions/_shared/router-credentials.mjs
// (AES-256-GCM, AAD bound to the AP id). tests/reliability covers both sides.
import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;
const VERSION = 'aes-gcm-v1';

function aad(apId) {
  return new TextEncoder().encode(`konnectik.router-credentials:${apId}`);
}

export async function decryptRouterSecret(ciphertext, kekBase64, apId) {
  if (!kekBase64) throw new Error('ROUTER_CREDENTIALS_KEK not configured');
  const raw = Buffer.from(kekBase64, 'base64');
  if (raw.byteLength !== 32) throw new Error('ROUTER_CREDENTIALS_KEK must be 32 bytes in base64');
  const [version, iv64, data64, extra] = String(ciphertext || '').split(':');
  if (version !== VERSION || !iv64 || !data64 || extra !== undefined) {
    throw new Error('unsupported router credential ciphertext');
  }
  if (!apId) throw new Error('ap_id is required to bind router credentials');
  const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(iv64, 'base64'), additionalData: aad(apId) },
    key, Buffer.from(data64, 'base64'),
  );
  return new TextDecoder().decode(plain);
}

export function createRouterAuthResolver({ lookup, kek, defaults, ttlMs = 60_000, now = Date.now }) {
  if (typeof lookup !== 'function') throw new Error('lookup is required');
  const cache = new Map();
  const pending = new Map();

  async function load(routerIp) {
    const rows = await lookup(routerIp);
    if (!Array.isArray(rows)) throw new Error('router credentials lookup returned no rows array');
    if (rows.length > 1) throw new Error('router credentials lookup is ambiguous');
    if (rows.length === 0) {
      return { username: defaults?.username ?? 'admin', password: defaults?.password ?? '', source: 'legacy-default' };
    }
    const [row] = rows;
    let password;
    try {
      password = await decryptRouterSecret(row.password_ciphertext, kek, row.ap_id);
    } catch (error) {
      // AES-GCM failures carry no useful text; never include ciphertext.
      throw new Error(`router credentials for ${routerIp} cannot be decrypted: ${error.message || 'authentication failed'}`);
    }
    return { username: row.username, password, source: 'per-ap', generation: row.generation ?? null };
  }

  async function resolve(routerIp) {
    if (!routerIp) throw new Error('router_ip required');
    const hit = cache.get(routerIp);
    if (hit && hit.expiresAt > now()) return hit.value;
    // Concurrent calls for one router share a single lookup.
    if (pending.has(routerIp)) return pending.get(routerIp);
    const promise = load(routerIp)
      .then((value) => {
        cache.set(routerIp, { value, expiresAt: now() + ttlMs });
        return value;
      })
      .finally(() => pending.delete(routerIp));
    pending.set(routerIp, promise);
    return promise;
  }

  // Call after a 401 so a freshly rotated credential is picked up at once.
  function invalidate(routerIp) {
    cache.delete(routerIp);
  }

  return { resolve, invalidate };
}
