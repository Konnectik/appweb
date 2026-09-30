import test from 'node:test';
import assert from 'node:assert/strict';
import { ensurePeer, parseWgDump, peerStatus } from '../../infrastructure/konnectik-relay/peer-provisioning.mjs';

const keyA = `${'A'.repeat(43)}=`;
const keyB = `${'B'.repeat(43)}=`;
const dump = (rows = []) => [
  `server\tprivate\t51820\toff`,
  ...rows.map((r) => `${r.key}\t(none)\t(none)\t${r.ip}/32\t${r.hs || 0}\t${r.rx || 0}\t${r.tx || 0}\toff`),
].join('\n');

test('peer status separates exact, missing, conflict and handshake', () => {
  const peers = parseWgDump(dump([{ key: keyA, ip: '10.99.0.10', hs: 123 }]));
  assert.equal(peerStatus(peers, keyA, '10.99.0.10', 200).status, 'exact');
  assert.equal(peerStatus(peers, keyA, '10.99.0.10', 200).handshake_observed, true);
  assert.equal(peerStatus(peers, keyB, '10.99.0.11').status, 'missing');
  assert.equal(peerStatus(peers, keyA, '10.99.0.11').reason, 'public_key_has_different_ip');
  assert.equal(peerStatus(peers, keyB, '10.99.0.10').reason, 'assigned_ip_has_different_public_key');
});

test('ensurePeer is idempotent and does not write an exact peer', async () => {
  const calls = [];
  const exec = async (command) => {
    calls.push(command);
    return { stdout: dump([{ key: keyA, ip: '10.99.0.10' }]) };
  };
  const result = await ensurePeer(exec, keyA, '10.99.0.10');
  assert.equal(result.status, 'exact');
  assert.deepEqual(calls, ['wg show wg0 dump']);
});

test('ensurePeer creates once and confirms by read-back', async () => {
  let present = false;
  const calls = [];
  const exec = async (command) => {
    calls.push(command);
    if (command.startsWith('wg set ')) present = true;
    return { stdout: command === 'wg show wg0 dump' ? dump(present ? [{ key: keyA, ip: '10.99.0.10' }] : []) : '' };
  };
  const result = await ensurePeer(exec, keyA, '10.99.0.10');
  assert.equal(result.created, true);
  assert.equal(calls.filter((call) => call.startsWith('wg set ')).length, 1);
  await ensurePeer(exec, keyA, '10.99.0.10');
  assert.equal(calls.filter((call) => call.startsWith('wg set ')).length, 1);
});

test('ensurePeer never overwrites a conflicting IP', async () => {
  const calls = [];
  const exec = async (command) => {
    calls.push(command);
    return { stdout: dump([{ key: keyB, ip: '10.99.0.10' }]) };
  };
  assert.equal((await ensurePeer(exec, keyA, '10.99.0.10')).status, 'conflict');
  assert.equal(calls.some((call) => call.startsWith('wg set ')), false);
});

