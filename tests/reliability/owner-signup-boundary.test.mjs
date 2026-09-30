import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('public signup metadata can no longer grant owner', async () => {
  const sql = await readFile(new URL('../../supabase/migrations/20260930000400_lock_public_owner_signup.sql', import.meta.url), 'utf8');
  assert.match(sql, /values \(new\.id, 'user'\)/i);
  assert.doesNotMatch(sql, /signup_source\s*=\s*'platform'/i);
  assert.doesNotMatch(sql, /values \(new\.id, 'owner'\)/i);
});
