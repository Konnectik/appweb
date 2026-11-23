// Per-access-point RouterOS credentials used by the relay's REST calls.
//
// The password is generated here, stored only as AES-GCM ciphertext bound to
// the access point id (additional authenticated data), and shown in clear
// exactly once, inside the RouterOS command returned to an authorized
// operator. The relay decrypts it with the same ROUTER_CREDENTIALS_KEK.
// Runs unchanged under Deno (Edge Functions) and Node (tests).

export const ROUTER_CREDENTIAL_ENCRYPTION_VERSION = 'aes-gcm-v1';
export const RELAY_ROUTER_USERNAME = 'konnectik-relay';
export const RELAY_ROUTER_GROUP = 'konnectik-relay';
// The relay reaches routers from its WireGuard address only.
export const RELAY_TUNNEL_ADDRESS = '10.99.0.1/32';

// No look-alike characters, nothing RouterOS interprets inside a quoted string.
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const SAFE_PASSWORD = /^[A-Za-z0-9]{24,64}$/;
const SAFE_NAME = /^[A-Za-z0-9-]{1,32}$/;

export function generateRouterPassword(length = 32) {
  if (!Number.isInteger(length) || length < 24 || length > 64) throw new Error('password length must be 24..64');
  // Rejection sampling: no modulo bias.
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  const out = [];
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < limit && out.length < length) out.push(PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]);
    }
  }
  return out.join('');
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
async function importKek(kekBase64, usage) {
  if (!kekBase64) throw new Error('ROUTER_CREDENTIALS_KEK not configured');
  const raw = fromBase64(kekBase64);
  if (raw.byteLength !== 32) throw new Error('ROUTER_CREDENTIALS_KEK must be 32 bytes in base64');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [usage]);
}
function aad(apId) {
  if (!apId) throw new Error('ap_id is required to bind router credentials');
  return new TextEncoder().encode(`konnectik.router-credentials:${apId}`);
}

export async function encryptRouterSecret(plaintext, kekBase64, apId) {
  const key = await importKek(kekBase64, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(apId) }, key, new TextEncoder().encode(plaintext),
  ));
  return `${ROUTER_CREDENTIAL_ENCRYPTION_VERSION}:${toBase64(iv)}:${toBase64(data)}`;
}

export async function decryptRouterSecret(ciphertext, kekBase64, apId) {
  const [version, iv64, data64, extra] = String(ciphertext || '').split(':');
  if (version !== ROUTER_CREDENTIAL_ENCRYPTION_VERSION || !iv64 || !data64 || extra !== undefined) {
    throw new Error('unsupported router credential ciphertext');
  }
  const key = await importKek(kekBase64, 'decrypt');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv64), additionalData: aad(apId) }, key, fromBase64(data64),
  );
  return new TextDecoder().decode(plain);
}

// Idempotent RouterOS script: safe to paste again on a router that already
// has the user (the password is replaced). One statement per line so a
// terminal paste never depends on multi-line block handling. RouterOS builds
// without the `rest-api` policy fall back to the same group without it.
export function buildRouterCredentialCommand({ username = RELAY_ROUTER_USERNAME, password, relayAddress = RELAY_TUNNEL_ADDRESS }) {
  if (!SAFE_NAME.test(username)) throw new Error('unsafe RouterOS username');
  if (!SAFE_PASSWORD.test(password || '')) throw new Error('unsafe RouterOS password');
  if (!/^10\.99\.0\.\d{1,3}\/32$/.test(relayAddress)) throw new Error('unexpected relay address');
  const g = RELAY_ROUTER_GROUP;
  const props = `group="${g}" address=${relayAddress} password="${password}"`;
  return [
    `:if ([:len [/user group find name="${g}"]] = 0) do={/user group add name="${g}" policy=read}`,
    `:do {/user group set [find name="${g}"] policy=read,write,api,rest-api} on-error={/user group set [find name="${g}"] policy=read,write,api}`,
    `:if ([:len [/user find name="${username}"]] = 0) do={/user add name="${username}" ${props}} else={/user set [find name="${username}"] ${props}}`,
  ].join('\n');
}

// Issues a fresh credential: plaintext for the one-time command, ciphertext
// for storage. The caller persists the ciphertext before showing the command.
export async function issueRouterCredential(kekBase64, apId) {
  const password = generateRouterPassword();
  return {
    username: RELAY_ROUTER_USERNAME,
    password,
    password_ciphertext: await encryptRouterSecret(password, kekBase64, apId),
    encryption_version: ROUTER_CREDENTIAL_ENCRYPTION_VERSION,
  };
}
