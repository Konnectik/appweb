import { createHash } from 'node:crypto';

const WG_KEY = /^[A-Za-z0-9+/]{43}=$/;
const TUNNEL_IP = /^10\.99\.0\.(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$/;

export function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

export function parseWgDump(stdout) {
  return String(stdout).trim().split('\n').slice(1).filter(Boolean).map((line) => {
    const [publicKey, , endpoint, allowedIps, latestHandshake, rxBytes, txBytes] = line.split('\t');
    return {
      public_key: publicKey,
      endpoint_present: Boolean(endpoint && endpoint !== '(none)'),
      allowed_ips: allowedIps.split(',').map((item) => item.trim()),
      latest_handshake: Number(latestHandshake || 0),
      rx_bytes: Number(rxBytes || 0),
      tx_bytes: Number(txBytes || 0),
    };
  });
}

export function peerStatus(peers, publicKey, assignedIp, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!WG_KEY.test(publicKey || '')) throw new Error('invalid WireGuard public key');
  if (!TUNNEL_IP.test(assignedIp || '')) throw new Error('assigned_ip must be a usable 10.99.0.0/24 address');
  const cidr = `${assignedIp}/32`;
  const byKey = peers.find((peer) => peer.public_key === publicKey);
  const byIp = peers.find((peer) => peer.allowed_ips.includes(cidr));
  if (byKey && byIp && byKey === byIp) {
    return {
      status: 'exact', public_key_fingerprint: fingerprint(publicKey), assigned_ip: assignedIp,
      handshake_observed: byKey.latest_handshake > 0,
      handshake_fresh: byKey.latest_handshake > 0 && nowSeconds - byKey.latest_handshake <= 180,
    };
  }
  if (!byKey && !byIp) return { status: 'missing', public_key_fingerprint: fingerprint(publicKey), assigned_ip: assignedIp };
  return {
    status: 'conflict', public_key_fingerprint: fingerprint(publicKey), assigned_ip: assignedIp,
    reason: byKey ? 'public_key_has_different_ip' : 'assigned_ip_has_different_public_key',
  };
}

export async function readPeerStatus(exec, publicKey, assignedIp) {
  const { stdout } = await exec('wg show wg0 dump');
  return peerStatus(parseWgDump(stdout), publicKey, assignedIp);
}

export async function ensurePeer(exec, publicKey, assignedIp) {
  const before = await readPeerStatus(exec, publicKey, assignedIp);
  if (before.status === 'exact' || before.status === 'conflict') return before;
  await exec(`wg set wg0 peer "${publicKey}" allowed-ips ${assignedIp}/32`);
  await exec('wg-quick save wg0');
  const after = await readPeerStatus(exec, publicKey, assignedIp);
  if (after.status !== 'exact') throw new Error('WireGuard peer read-back failed');
  return { ...after, created: true };
}

