import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const queries = read('../../lib/supabase/queries.ts');
const migration = read('../../supabase/migrations/20261123000400_realtime_user_tables.sql');

test('every table the app subscribes to is published for realtime', () => {
  const subscribed = [...queries.matchAll(/table: "([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(subscribed.length >= 6);
  const alreadyPublished = ['access_points', 'profiles'];
  for (const table of subscribed) {
    if (alreadyPublished.includes(table)) continue;
    assert.match(migration, new RegExp(`'${table}'`), `${table} must be added to supabase_realtime`);
  }
});

test('realtime catches up after a dropped socket and covers bundles and K-Zones', () => {
  assert.match(queries, /if \(status === "SUBSCRIBED"\) invalidate\(\)/);
  assert.match(queries, /\{ table: "user_bundles", filter:/);
  assert.match(queries, /\[\{ table: "access_points" \}\]/);
  // A session change also moves the bundle's remaining time.
  assert.match(queries, /\[\["session-segments", user\?\.id\], \["user-bundles", user\?\.id\]\]/);
});

test('returning to the app refreshes, and the map follows the position', () => {
  assert.match(read('../../components/providers.tsx'), /refetchOnWindowFocus: true/);
  const map = read('../../components/screens/map-screen.tsx');
  assert.match(map, /navigator\.geolocation\.watchPosition\(/);
  assert.match(map, /navigator\.geolocation\.clearWatch\(watchId\)/);
});
