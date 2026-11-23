import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  buildRouterCredentialCommand, decryptRouterSecret as edgeDecrypt, encryptRouterSecret,
  generateRouterPassword, issueRouterCredential, RELAY_ROUTER_USERNAME,
} from '../../supabase/functions/_shared/router-credentials.mjs';
import {
  createRouterAuthResolver, decryptRouterSecret as relayDecrypt,
} from '../../infrastructure/konnectik-relay/router-auth.mjs';

const kek = randomBytes(32).toString('base64');
const apA = '62000000-0000-0000-0000-00000000000a';
const apB = '62000000-0000-0000-0000-00000000000b';

const provision = readFileSync(new URL('../../supabase/functions/provision-router/index.ts', import.meta.url), 'utf8');
const reconcile = readFileSync(new URL('../../supabase/functions/reconcile-router-provisioning/index.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../supabase/migrations/20261123000100_router_credentials_and_intervention_resolution.sql', import.meta.url), 'utf8');
const relayPatch = readFileSync(new URL('../../infrastructure/konnectik-relay/0005-per-ap-router-credentials.patch', import.meta.url), 'utf8');

test('edge-encrypted credential decrypts in the relay, bound to its AP', async () => {
  const ciphertext = await encryptRouterSecret('S3cretPasswordForRouter2026xyz', kek, apA);
  assert.match(ciphertext, /^aes-gcm-v1:[^:]+:[^:]+$/);
  assert.equal(await relayDecrypt(ciphertext, kek, apA), 'S3cretPasswordForRouter2026xyz');
  assert.equal(await edgeDecrypt(ciphertext, kek, apA), 'S3cretPasswordForRouter2026xyz');
  // Ciphertext copied onto another AP must not authenticate.
  await assert.rejects(relayDecrypt(ciphertext, kek, apB));
  await assert.rejects(relayDecrypt(ciphertext, randomBytes(32).toString('base64'), apA));
  await assert.rejects(encryptRouterSecret('x', randomBytes(16).toString('base64'), apA), /32 bytes/);
  await assert.rejects(encryptRouterSecret('x', undefined, apA), /not configured/);
});

test('generated passwords are long, unique and RouterOS-safe', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i += 1) {
    const password = generateRouterPassword();
    assert.match(password, /^[A-Za-z0-9]{32}$/);
    assert.doesNotMatch(password, /[0O1lI]/);
    seen.add(password);
  }
  assert.equal(seen.size, 200);
});

test('RouterOS command is idempotent, single-line per statement and tunnel-restricted', async () => {
  const issued = await issueRouterCredential(kek, apA);
  assert.equal(issued.username, RELAY_ROUTER_USERNAME);
  assert.equal(await relayDecrypt(issued.password_ciphertext, kek, apA), issued.password);
  const command = buildRouterCredentialCommand({ password: issued.password });
  const lines = command.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /\/user group find name="konnectik-relay"/);
  assert.match(lines[1], /policy=read,write,api,rest-api\} on-error=\{.*policy=read,write,api\}/);
  assert.match(lines[2], /= 0\) do=\{\/user add .*\} else=\{\/user set \[find name="konnectik-relay"\]/);
  assert.equal(lines[2].split('address=10.99.0.1/32').length - 1, 2);
  assert.equal(lines[2].split(`password="${issued.password}"`).length - 1, 2);
  assert.doesNotMatch(command, /policy=[^ ]*(full|policy|password|sensitive|ssh|ftp)/);
  assert.throws(() => buildRouterCredentialCommand({ password: 'short' }), /unsafe/);
  assert.throws(() => buildRouterCredentialCommand({ password: `${'a'.repeat(30)}"; /system reset` }), /unsafe/);
});

test('relay resolver prefers per-AP credentials and keeps legacy routers working', async () => {
  const ciphertext = await encryptRouterSecret('PerApPassword2026PerApPassword', kek, apA);
  const rows = { '10.99.0.14': [{ ap_id: apA, username: 'konnectik-relay', password_ciphertext: ciphertext, generation: 2 }] };
  const resolver = createRouterAuthResolver({
    lookup: async (ip) => rows[ip] || [], kek, defaults: { username: 'admin', password: 'legacy' },
  });
  assert.deepEqual(await resolver.resolve('10.99.0.14'),
    { username: 'konnectik-relay', password: 'PerApPassword2026PerApPassword', source: 'per-ap', generation: 2 });
  assert.deepEqual(await resolver.resolve('10.99.0.20'), { username: 'admin', password: 'legacy', source: 'legacy-default' });
});

test('undecryptable or ambiguous credentials fail instead of falling back', async () => {
  const foreign = await encryptRouterSecret('ForeignPassword2026ForeignPass', kek, apB);
  const noFallback = createRouterAuthResolver({
    lookup: async () => [{ ap_id: apA, username: 'konnectik-relay', password_ciphertext: foreign }],
    kek, defaults: { username: 'admin', password: 'legacy' },
  });
  await assert.rejects(noFallback.resolve('10.99.0.14'), (error) => {
    assert.match(error.message, /cannot be decrypted/);
    assert.doesNotMatch(error.message, /aes-gcm-v1:/);
    return true;
  });
  const missingKey = createRouterAuthResolver({
    lookup: async () => [{ ap_id: apB, username: 'konnectik-relay', password_ciphertext: foreign }],
    kek: undefined, defaults: { username: 'admin', password: 'legacy' },
  });
  await assert.rejects(missingKey.resolve('10.99.0.14'), /not configured/);
  const ambiguous = createRouterAuthResolver({ lookup: async () => [{}, {}], kek });
  await assert.rejects(ambiguous.resolve('10.99.0.14'), /ambiguous/);
  const lookupDown = createRouterAuthResolver({ lookup: async () => { throw new Error('rpc down'); }, kek });
  await assert.rejects(lookupDown.resolve('10.99.0.14'), /rpc down/);
});

test('resolver caches, deduplicates concurrent lookups and honours invalidate', async () => {
  let clock = 0;
  let calls = 0;
  const resolver = createRouterAuthResolver({
    lookup: async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return []; },
    kek, defaults: { username: 'admin', password: '' }, ttlMs: 1000, now: () => clock,
  });
  await Promise.all([resolver.resolve('10.99.0.14'), resolver.resolve('10.99.0.14')]);
  assert.equal(calls, 1);
  await resolver.resolve('10.99.0.14');
  assert.equal(calls, 1);
  resolver.invalidate('10.99.0.14');
  await resolver.resolve('10.99.0.14');
  assert.equal(calls, 2);
  clock = 1001;
  await resolver.resolve('10.99.0.14');
  assert.equal(calls, 3);
  // A failed lookup is not cached.
  let fail = true;
  const flaky = createRouterAuthResolver({
    lookup: async () => { if (fail) throw new Error('transient'); return []; }, kek, now: () => clock,
  });
  await assert.rejects(flaky.resolve('10.99.0.14'));
  fail = false;
  assert.equal((await flaky.resolve('10.99.0.14')).source, 'legacy-default');
});

test('provisioning stores credentials before burning the one-time delivery', () => {
  const ensure = provision.indexOf("admin.rpc('ensure_router_credentials'");
  const claim = provision.indexOf("admin.rpc('claim_router_private_key_delivery'");
  assert.ok(ensure > 0 && claim > ensure, 'credentials must be ensured before the claim');
  assert.match(provision, /if \(!operation\.delivery_claimed_at\) \{/);
  assert.match(provision, /claimedCiphertext && credentialCommand/);
  assert.match(provision, /body\?\.action === 'rotate_router_credentials'/);
  assert.match(provision, /admin\.rpc\('rotate_router_credentials'/);
  assert.match(provision, /unsupported action/);
  // Rotation is decided after the owner/admin check.
  assert.ok(provision.indexOf("return json(403, { error: 'Forbidden' })") < provision.indexOf("'rotate_router_credentials'"));
  assert.doesNotMatch(provision, /console\.(log|info|warn|error)\([^)]*password/i);
});

test('credentials are service-role only and lookup refuses shared addresses', () => {
  assert.match(migration, /revoke all on table public\.router_credentials from public, anon, authenticated/);
  for (const fn of ['ensure_router_credentials(uuid,text,text,text)', 'rotate_router_credentials(uuid,text,text,text)', 'router_credentials_for_ip(text)']) {
    assert.match(migration, new RegExp(`revoke all on function public\\.${fn.replace(/[()]/g, '\\$&')} from public, anon, authenticated`));
  }
  assert.match(migration, /router_ip is shared by % access points/);
  assert.match(migration, /on conflict \(ap_id\) do nothing/);
  assert.match(relayPatch, /router_credentials_for_ip/);
});

test('interventions are synced only after a complete reconciliation pass', () => {
  const loopEnd = reconcile.indexOf("await queue(null, 'unowned_ip_reservation'");
  const sync = reconcile.indexOf("admin.rpc('sync_router_provisioning_interventions'");
  assert.ok(loopEnd > 0 && sync > loopEnd);
  assert.ok(sync < reconcile.indexOf('return json(200'));
  assert.match(reconcile, /if \(upsertError\) throw upsertError/);
  assert.match(reconcile, /if \(syncError\) throw syncError/);
  assert.match(migration, /where i\.status = 'resolved'/);
  assert.match(migration, /where i\.status = 'open'\s+and not exists/);
  assert.doesNotMatch(migration, /status = 'ignored'|'ignored'\s*,\s*resolved_at/);
  assert.match(migration, /pg_advisory_xact_lock\(hashtext\('konnectik\.router_provisioning\.interventions'\)\)/);
});
