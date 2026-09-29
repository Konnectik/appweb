# Konnectik relay hardening proposal

This directory is a versioned proposal for the service currently executed from
`/opt/konnectik-relay/index.js`. It is **not** deployed automatically.

Apply `0001-idempotent-network-operations.patch` only after copying the exact VPS
source into a repository and reviewing the patch against its recorded SHA-256
(`c7f3828c9835399d144ecfd25dddd814c715a6eb3960c2cb36b50504b281b774`).

Contract:

- every mutating request carries `operation_id`;
- results are persisted before being returned and are replayable;
- `add-user` reads the RouterOS user back after PUT;
- `remove-user` is idempotent and verifies both the user and active session are absent;
- `configuration_applied=true` is not evidence that a terminal authenticated or
  that Internet access works;
- transient failures return a retryable response and retain their operation state.

The patch uses a JSON operation store only as a first deployable step. A durable
database-backed store is the structural target; the JSON file must live on a
persistent, root-writable filesystem and be protected like the relay secrets.
