# Progressive reliability rollout

## Invariants

| Domain | Invariant |
|---|---|
| Recharge | One authentic provider confirmation credits one wallet exactly once. |
| Purchase | One stable command debits once and creates exactly one entitlement. |
| Activation | The returned entitlement is activated on a genuinely available AP. |
| Network failure | An ambiguous result remains retryable with the same operation ID. |
| Stop/expiry | Database closure and confirmed network revocation are separately tracked. |

## Deployable lots

1. **Recharge security/accounting.** Apply migration `000100`, then deploy
   `initiate-recharge`, then `recharge-webhook`. Mandatory callback-token rollout
   is blocked until Netwallet confirms the header. Compatibility risk: old webhook
   code cannot use the new RPC; deploy migration first.
2. **Atomic purchase.** With migration `000100` present, deploy `purchase-bundle`,
   after the PWA has begun sending a stable command ID. Do not deploy the strict
   function first: an old client omitting `idempotency_key` would lose purchases.
3. **PWA compatibility phase.** Deploy the new PWA while the old functions are
   still present. Extra `activation_id`/GPS fields are ignored by the old function;
   the purchase key is already optional there. Confirm telemetry shows adoption.
4. **Activation contract.** Reintroduce the blocked activation proposal under a
   new timestamp later than every migration already applied, validate its
   dependencies on `000600`, then install the relay module and
   operation-ID patch, then deploy `start-segment`. Old clients without GPS and
   `activation_id` are incompatible, hence the preceding PWA phase is mandatory.
5. **Network verification.** Promote the versioned relay only after RouterOS
   read-back tests. `configuration_applied` must not be shown as Internet access.
6. **Stop/expiry/reconciliation.** Deploy the reconciliation worker only after the
   relay accepts idempotent revocations. DB may be ended while network state remains
   `revocation_pending`/`revocation_error`.
   Configure a scheduler only after creating `RECONCILE_NETWORK_KEY`; no scheduler
   migration is included because the scheduling mechanism is not yet chosen.
7. **AP truth.** Validate real heartbeat/catalogue behavior, then explicitly promote
   the gated demo-trigger removal from `migration-proposals/`.

## Production inventory and rollback units (preflight 2026-09-29)

| Component | Production before rollout | Prepared target | Dependency / rollback |
|---|---|---|---|
| Database | migration `20260929213430` | `20260930000100`, then a newly timestamped copy of the gated activation proposal | Additive objects remain; roll callers back first |
| `initiate-recharge` | Edge v23 (deployed 2026-09-30) | repository version using provider-response RPC | Requires `000100`; restore saved v22 bundle |
| `recharge-webhook` | Edge v19 (deployed 2026-09-30) | authenticated atomic callback | Official contract verified; restore saved v18 bundle |
| `purchase-bundle` | Edge v17 | atomic purchase RPC | Requires `000100` and adopted PWA key; restore v17 bundle |
| `start-segment` | Edge v14 | atomic activation/retry contract | Requires the newly timestamped activation migration and new relay; restore v14 bundle |
| `end-segment` | Edge v12 | persisted revocation state | Requires the newly timestamped activation migration; restore v12 bundle |
| `reconcile-network` | absent | authenticated scheduled worker | Requires the newly timestamped activation migration, new relay, scheduler and runbook; undeploy caller only |
| PWA | Netlify deployment not yet identifiable from local CLI | stable purchase/activation IDs and GPS | Netlify previous deploy restore; deployment blocked until account/site access |
| VPS relay | SHA-256 `c7f3828c…b774`, systemd service active | versioned patch plus `operation-core.mjs` | File backup + systemd restart to prior file; gated on test MikroTik |

The preflight backup is stored outside the repository and verified by SHA-256. It
contains production data and must never be committed. Database rollback never
deletes or rewrites financial records: restore callers and reconcile forward.

## Business decision

If activation reaches a terminal error, product must choose and persist one policy:
keep the paid entitlement reusable, automatically refund it, or route it to manual
support. The current proposal keeps the entitlement reusable and does not consume
minutes for an `error` segment.

## Rollback and verification

- After each migration, verify constraints/RPC grants before deploying callers.
- After recharge deployment, send only signed fixture callbacks and verify duplicate
  delivery leaves one credit. Do not test with a real payment.
- After purchase deployment, concurrently replay one command and verify one debit and
  one entitlement.
- After activation deployment, use a RouterOS double first; verify response-loss replay.
- Roll back callers before database objects. Additive columns/RPCs may remain safely;
  do not drop them while any deployed caller uses them.
- Never roll back by deleting financial or activation records. Mark and reconcile them.

## Compatibility matrix (verified from current call contracts)

| Client / function / relay | Result | Gate |
|---|---|---|
| Old PWA / new purchase function | Blocked if no `idempotency_key` | PWA first or temporary server fallback |
| New PWA / old purchase and activation functions | Compatible; extra fields ignored | Preferred compatibility phase |
| Old PWA / new activation function | Blocked: GPS and `activation_id` required | Do not promote until PWA adoption is measured |
| New activation function / old relay | Calls complete, but no durable replay/read-back contract | Allowed only as a brief rollback window, not a reliability release |
| Reconciler / old relay | Revocation response is not authoritative for the worker | Relay must precede reconciler |
| New functions / new relay | Contract-compatible | Still requires real RouterOS staging proof |

## Measurable promotion gates

- **Lot recharge:** clean migration on the cloud-schema copy; duplicate callback and
  concurrent-credit tests pass; timeout remains `unknown`; callback-before-response
  remains confirmed. **Blocked externally** until Netwallet's official callback
  authentication and field contract is established.
- **Lot purchase:** concurrent insufficient-balance test yields one debit/right;
  same-key replay yields the same right; injected mid-transaction failure leaves no
  debit/right and unchanged balance.
- **Lot PWA compatibility:** production-version telemetry demonstrates that clients
  send stable purchase and activation IDs plus GPS before the strict function ships.
- **Lot activation/relay:** exact audited relay patch dry-run succeeds; fake RouterOS
  concurrency/response-loss/read-back/stop tests pass; then repeat against a
  non-production RouterOS. A relay HTTP 200 proves configuration read-back only,
  never Internet access.
- **Lot reconciliation:** two workers claim each segment at most once; interrupted
  claims are reclaimable after the five-minute lease; eighth failure creates one
  durable alert. Operations must manually verify/revoke RouterOS and then resolve it.
- **Lot AP truth:** heartbeat and catalogue behavior are observed on deployed
  components before the separate demo-trigger proposal is considered.

## Evidence limits

The local tests establish database atomicity and simulated RouterOS behavior. They do
not establish Netwallet callback authenticity, actual captive-portal login, RADIUS,
or end-to-end Internet reachability. Those remain blocking staging/contract checks.

## Execution log — 2026-09-30

| Lot | Before | After | Evidence / state |
|---|---|---|---|
| Versioning | Git `77ab809` plus local changes | local commit `3aabf22` | No push: `main` may be connected to an unidentified Netlify production site |
| Backup | none recorded for this run | pre/post SQL dumps in `/private/tmp` with SHA-256 | Both dumps restored locally; production data must not enter Git |
| Financial schema | remote migration `20260929213430` | remote migration `20260930000100` | 0 duplicate aggregator refs, negative balances, ledger mismatches or orphan wallet users; 17 transactions, 5 rights, 2 segments retained |
| Edge callers | initiate v22, webhook v18, purchase v17 | initiate v23, webhook v19, purchase v17 | Previous bundles downloaded to `/private/tmp/konnectik-edge-before` for rollback; malformed webhook returns 400 and unauthenticated initiation returns 401 |
| PWA | Netlify version unknown | unchanged | Netlify CLI not authenticated and repository not linked locally |
| Activation schema | absent | unchanged | `20260930000200` deliberately not applied and moved to `supabase/migration-proposals`; it must return under a new later timestamp |
| Relay | SHA-256 `c7f3828c…b774` | unchanged | Active systemd service; no test router gate |
| Reconciler | absent | unchanged | Scheduler and real revocation gate not satisfied |

Production catalogue observation: three APs are marked online/connected, while the
VPS reports eleven WireGuard peers with zero handshake in the last five minutes
(four stale, seven never). This discrepancy blocks removal of the demo-state freeze
until heartbeat semantics and user-visible effects are validated.

Netwallet's official webhook documentation was located after the initial preflight:
`POST`, mandatory `X-CallbackToken`, body fields `Status` and `TransactionId`, and
SHA-256 input `{order id}_{secondary key}`. Delivery retry timing is not documented,
so callback idempotence remains mandatory. The Supabase Edge secret name required
by this contract is present; no secret value is recorded here.

The production PWA at `https://app.konnectik.cm/` serves the same main JavaScript
bundle bytes as the local `d8b587c` build (SHA-256 `f0221f9d…c9aa`). Observable DNS
and HTTP metadata do not identify Netlify: the hostname resolves to a standalone IP
and responds with Apache/Phusion Passenger headers. Consequently, a Netlify deploy
ID and Netlify-native previous deploy remain unverified; Git commit rollback is the
available reproducible rollback unit.

The first deployed compatibility bundle retained command IDs only in React refs.
That survived double-clicks but not a page refresh after an ambiguous response. The
follow-up stores purchase and activation commands in `sessionStorage` before calls
and removes them only after a known success. Clients on the immediately preceding
bundle already send purchase idempotency keys, so the atomic purchase caller remains
compatible during the transition.

### Follow-up deployment — 2026-09-30

| Component | Before | After | Production proof |
|---|---|---|---|
| PWA | commit `d8b587c` | commit `5e5da75` | Public chunk `0te7ta5-f3hy0.js` SHA-256 `a5f9c850…fc35` equals the local build byte-for-byte and contains both session-storage command keys |
| `purchase-bundle` | Edge v17 | Edge v18 | Function ACTIVE; unauthenticated no-debit smoke request rejected with 401 |
| `initiate-recharge` | Edge v22 | Edge v23 | Function ACTIVE; unauthenticated smoke request rejected with 401 |
| `recharge-webhook` | Edge v18 | Edge v19 | Function ACTIVE; malformed empty callback rejected with 400 |

The PWA host remains attributable to Apache/Phusion Passenger rather than Netlify
from DNS and HTTP evidence. No Netlify deploy ID, build log, or native previous
deployment was available; Git commits and exact reproducible bundle hashes are the
verified deployment/rollback units. The public login path rejects invalid technical
credentials correctly. Authenticated catalogue, GPS permission and no-debit purchase
browser tests still require a designated technical test account.

Supabase CLI 2.118.0 exposes deployment/version listing but no remote Edge log
command. Runtime log inspection remains unverified without dashboard/log-API access.
No official Netwallet sandbox callback event was available from the public docs or
current credentials, so exactly-once production credit remains supported by the SQL
concurrency tests but not yet proven with an authentic provider sandbox delivery.

### AP truth and public-signup deployment — 2026-09-30

| Component | Before | After | Production proof / rollback |
|---|---|---|---|
| Public signup | Browser metadata `signup_source=platform` created `owner` plus provider | migration `20260930000400`; every public signup receives `user` | Hostile technical signup received `user`, zero provider rows. Existing owners untouched. Rollback is the previous `handle_new_user`, but reopening this path is prohibited. |
| Relay health endpoint | `/hotspot/health` checked identity only | independent `/router/health` checks RouterOS resource and Hotspot profile, five-second deadline, no mutation | Executed relay SHA-256 `0c1f8ac8…d6c`; backup `/opt/konnectik-relay/index.js.bak-20260930-aphealth`. One configured router checked: API false, Hotspot false, configuration applied zero. |
| AP state | demo trigger forced online/connected | migration `20260930000300`; transactional `record_ap_health`; safe catalogue RPC | After seven heartbeat cycles: 3 `unknown`, 0 legacy online, 0 tunnel connected, reason `No WireGuard handshake`. |
| Relay heartbeat | direct independent AP/log writes | health-only authoritative RPC writer | Executed SHA-256 `043b76b6…ab2`; backup `/opt/konnectik-relay/index.js.bak-20260930-before-authoritative`. |

The health-only relay patches are independent of activation patch `0001`. The
former `000200` proposal, strict `start-segment`, `end-segment` and network reconciliation remain
undeployed pending an isolated CHR test. The backup commands are `install` of the
named backup over `index.js`, `node --check`, then `systemctl restart
konnectik-relay`.

Repository and UI verification completed after the database/relay cutover:

- `appweb` main commit `ddf9e1a`; the production AP/UI chunk is byte-identical
  to the local build (SHA-256 `71a4691b…c55d`) and is served by Apache/Passenger.
- `konnectik-hub` main commit `cb2a202`; CI run `36715029000` passed. The build
  command itself runs the Edge boundary first, so a normal Lovable/Vite publish
  cannot contain the removed shared Edge Functions.
- Authenticated browser verification showed the AP as `Inconnue`, reason `No
  WireGuard handshake`, GPS `Non vérifiée`, and the access action disabled while
  the bundle catalogue remained visible.
- No backup scheduler was enabled: the 30-second VPS heartbeat is authoritative;
  a second writer is deferred until failover ownership and leases are specified.

### Phase 1 AP recovery diagnosis — 2026-09-30

`wg0` started at 09:30:10 UTC after the VPS reboot. UDP/51820 is listening and
allowed by UFW, IPv4 forwarding is enabled, and all three database AP WireGuard
identities match distinct configured peers and allowed tunnel addresses. However,
the interface has received zero packets, the UFW allow rule has matched zero
packets, and a passive 40-second observation saw no UDP traffic. All eleven peers
therefore remain without a post-boot handshake; this does not prove that the
routers are powered off.

The sole pilot candidate with a configured RouterOS address has a remembered peer
endpoint and historical RouterOS latency measurements, but the VPS sends without
receiving a reply. Its provider account/contact exists; RouterOS credentials are
not stored. Router-side or physical access is required to check power/WAN, the
configured VPS endpoint and port, WireGuard public-key pairing, clock and
persistent keepalive. The other two APs also need a RouterOS address before they
can ever pass the API and Hotspot gates.

Migration `20260930000500` preserves the last known handshake across relay
restarts while keeping stale or missing evidence non-online. It was tested on the
ephemeral snapshot and deployed alone; the former activation migration `000200` remains
absent.
