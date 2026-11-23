# Konnectik relay hardening proposal

This directory is a versioned proposal for the service currently executed from
`/opt/konnectik-relay/index.js`. It is **not** deployed automatically.

Apply `0001-idempotent-network-operations.patch` only after copying the exact VPS
source into a repository and reviewing the patch against its recorded SHA-256
(`c7f3828c9835399d144ecfd25dddd814c715a6eb3960c2cb36b50504b281b774`).
`0002a-read-only-health-standalone.patch` is the production AP-health patch. It
applies directly to the audited relay and does not change add-user/remove-user.
The older `0002-read-only-router-health.patch` is only for a future stack where
`0001` has already been validated on CHR.
Apply `0003-authoritative-health-heartbeat.patch` only after migration 000300 is
active: it replaces the relay's independent `access_points`/`ap_health_log`
writes with the single transactional `record_ap_health` RPC.
For the current production relay, use `0003a-authoritative-health-standalone.patch`
after `0002a`; it has the same health-only scope and no dependency on `0001`.

Contract:

- every mutating request carries `operation_id`;
- results are persisted before being returned and are replayable;
- `add-user` reads the RouterOS user back after PUT;
- `remove-user` is idempotent and verifies both the user and active session are absent;
- `configuration_applied=true` is not evidence that a terminal authenticated or
  that Internet access works;
- `POST /router/health` performs read-only RouterOS resource and Hotspot-profile
  reads. It creates no user and reports API readiness separately from WireGuard;
- transient failures return a retryable response and retain their operation state.

The patch uses a JSON operation store only as a first deployable step. A durable
database-backed store is the structural target; the JSON file must live on a
persistent, root-writable filesystem and be protected like the relay secrets.

## Per-AP RouterOS credentials (`0005`)

Before `0005`, every RouterOS REST call used the single
`ROUTER_DEFAULT_USER`/`ROUTER_DEFAULT_PASSWORD` pair, and the provisioning script
created no RouterOS user. A router reset or rebuilt from scratch therefore
answered `401 Unauthorized` while WireGuard was healthy.

Now `provision-router` generates one random password per AP, stores it only as
AES-GCM ciphertext in `router_credentials` (service-role table, AAD bound to the
AP id), and appends an idempotent `/user` block to the one-time command: a
`konnectik-relay` group (`read,write,api,rest-api`) and a `konnectik-relay` user
restricted to `10.99.0.1/32`. APs whose command was already delivered are
switched explicitly with `{"ap_id": "...", "action": "rotate_router_credentials"}`
(dashboard: *Issue router API credentials*), which returns only the `/user` block.

The relay resolves credentials per call with `router-auth.mjs`: per-AP credential
if one is stored for that `router_ip`, otherwise the legacy pair. A stored
credential that cannot be decrypted fails loudly; it never falls back.

Deployment order:

1. Generate the key once: `openssl rand -base64 32`. Set it as Supabase secret
   `ROUTER_CREDENTIALS_KEK` and as `ROUTER_CREDENTIALS_KEK=` in
   `/opt/konnectik-relay/.env`. Same value on both sides.
2. Apply migration `20261123000100_router_credentials_and_intervention_resolution.sql`.
3. On the VPS: back up `index.js`, copy `router-auth.mjs` next to it, then
   `patch --dry-run index.js < 0005-per-ap-router-credentials.patch` and apply.
4. Manual edit of `mikrotikCall` (its body is not versioned here): resolve the
   credentials for the router being called and use them instead of the
   constants, and drop the cache on 401 so a rotation is picked up at once:

   ```js
   // first line of mikrotikCall, <ip> = its router address parameter
   const auth = await routerAuth.resolve(<ip>);
   // wherever the Basic header is built:
   //   `${DEFAULT_USER}:${DEFAULT_PASS}`  ->  `${auth.username}:${auth.password}`
   // just before the existing `throw new Error(\`Mikrotik ${method} ${path} → ...`)`:
   if (res.status === 401) routerAuth.invalidate(<ip>);
   ```

   Afterwards `grep -n "DEFAULT_USER\|DEFAULT_PASS" index.js` must show them only
   in their declarations and in the `createRouterAuthResolver` defaults.
5. `node --check index.js && systemctl restart konnectik-relay`, then check
   `journalctl -u konnectik-relay -n 50` (no `[router-auth]` warning).
6. Deploy `provision-router` and `reconcile-router-provisioning`.
7. For each existing router: dashboard → AP → *Issue router API credentials*,
   paste the block in the router terminal. The next heartbeat must report
   `router_api_ok=true`.

Rollback: restore the `index.js` backup and restart. The legacy pair still works
for routers that have it; rows in `router_credentials` are inert without `0005`.
