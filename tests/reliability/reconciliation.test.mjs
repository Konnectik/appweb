import test from 'node:test';
import assert from 'node:assert/strict';
import { revocationFailureState } from '../../supabase/functions/_shared/network-reconciliation.mjs';

test('temporary revocation failure remains retryable', () => {
  const result = revocationFailureState(1, 'router unavailable', 0);
  assert.equal(result.exhausted, false);
  assert.equal(result.update.network_status, 'revocation_error');
  assert.ok(result.update.network_next_retry_at);
});

test('eighth revocation failure is exhausted and requires an alert', () => {
  const result = revocationFailureState(8, 'router unavailable', 0);
  assert.equal(result.exhausted, true);
  assert.equal(result.update.network_status, 'revocation_exhausted');
  assert.equal(result.update.network_next_retry_at, null);
});
