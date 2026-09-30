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
