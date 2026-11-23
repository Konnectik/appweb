// Captive-portal login for a K-Zone session.
//
// The relay creates one RouterOS Hotspot user per activation whose password is
// its username (infrastructure/konnectik-relay/operation-core.mjs, addUser).
// The account only carries that session's paid uptime limit, so showing it to
// its owner discloses nothing beyond what they bought.

// DNS name of the Hotspot server profile on the routers (RouterOS
// /ip hotspot profile dns-name). Override per deployment if it differs.
export const HOTSPOT_LOGIN_HOST = process.env.NEXT_PUBLIC_HOTSPOT_LOGIN_HOST || "konnectik.wifi"

// Statuses for which start-segment confirmed the account on the router.
const READY_NETWORK_STATUSES = new Set(["applied", "verified"])

export interface HotspotCredentials {
  username: string
  password: string
  loginUrl: string
}

export function hotspotCredentials(
  networkUsername: string | null | undefined,
  networkStatus: string | null | undefined,
): HotspotCredentials | null {
  if (!networkUsername || !networkStatus || !READY_NETWORK_STATUSES.has(networkStatus)) return null
  const password = networkUsername
  // RouterOS accepts a GET login with http-pap enabled on the Hotspot profile.
  const query = new URLSearchParams({ username: networkUsername, password })
  return {
    username: networkUsername,
    password,
    loginUrl: `http://${HOTSPOT_LOGIN_HOST}/login?${query.toString()}`,
  }
}
