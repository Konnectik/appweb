import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const provision = readFileSync(new URL('../../supabase/functions/provision-router/index.ts', import.meta.url), 'utf8');
const reconcile = readFileSync(new URL('../../supabase/functions/reconcile-router-provisioning/index.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../supabase/migrations/20260930000600_router_provisioning_state.sql', import.meta.url), 'utf8');

test('ambiguous add-peer response is followed by authoritative read-back', () => {
  assert.match(provision, /catch \(_ambiguousError\)/);
  assert.match(provision, /peer = await callRelay\('\/internal\/peer-status'/);
  assert.match(provision, /if \(peer\.status !== 'exact'\)/);
});

test('private-key delivery is encrypted and claim-once', () => {
  assert.match(provision, /AES-GCM/);
  assert.match(provision, /claim_router_private_key_delivery/);
  assert.match(migration, /delivery_claimed_at is null/);
  assert.match(migration, /revoke all on table public\.router_provisioning_operations from public, anon, authenticated/);
});

test('allocator serializes concurrent IP selection and enforces uniqueness', () => {
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /access_points_tunnel_ip_unique/);
  assert.match(migration, /tunnel_ip_assignments_ap_unique/);
});

test('reconciler is non-destructive and repairs only new authoritative operations', () => {
  assert.doesNotMatch(reconcile, /remove-peer|DELETE.*peer|regenerat/i);
  assert.match(reconcile, /op\?\.encryption_version === 'aes-gcm-v1'/);
  assert.match(reconcile, /peer_missing_authority_ambiguous/);
  assert.match(reconcile, /vps_peer_without_access_point/);
  assert.match(reconcile, /X-Router-Provisioning-Key/);
  assert.doesNotMatch(reconcile, /Authorization.*ROUTER_PROVISIONING_CRON_TOKEN/);
});

