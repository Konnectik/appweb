# Payment incident — 2026-12-26

## Evidence and limits
Production screenshots show 502 / Payment provider error for initiate-recharge and Unauthorized for free bundle purchase. The source returns 502 after a Netwallet response deemed unsuccessful; purchase-bundle checks Supabase Auth before any financial mutation. The actual deployed versions, Netwallet response, JWT signing configuration and live logs remain unverified. These may be two independent incidents. No credentials, production queries, migrations, or real payments were used in this change.

## Changes
- Explicit bearer validation with Auth, safe diagnostics and separation of 401 from temporary auth failure. PWA refreshes the session and retries only a 401 for these two endpoints, once, with the same body and same user. No retry on network/5xx.
- Netwallet string/numeric 200 accepted only with a nonempty provider reference. Unrecognized/transport/malformed/5xx responses stay pending and carry a correlation reference; only the repository-documented invalid-order code 4007 is classified as definitive rejection, subject to the response checks. Token failure does not submit a collection.
- UI no longer guarantees absence of a debit; no Retry in indeterminate outcome. This does NOT implement cross-tab/device/reload recharge idempotency or an automated reconciliation worker. Never initiate another payment until the earlier uncertain request is reconciled.

## Preflight and rollout (authorized operator)
1. Confirm project ref `ufdzcxycgprgvigyotnk` against dashboard; verify actual deployed code and JWT settings. Download both existing Edge bundles into a private directory outside Git for rollback. Verify existing callback authentication and migration 20260930000100 (including RPCs and columns). Do not change JWT verification, RLS, service-role grants, or webhook.
2. Run from this branch: `node --test tests/reliability/contracts.test.mjs tests/reliability/payment-incident.test.mjs`, then the complete reliability suite, dependency install/build and staging smoke tests. The targeted Node tests use simulated dependencies, not Deno or production services.
3. Deploy in staging with existing gateway JWT settings and the matching PWA. Verify signed-in test user's free bundle, invalid/expired JWT, session refresh, and one stable purchase command; verify no double debit. Use mocked provider or official sandbox only for collection and signed callback tests. No real charge is part of this runbook.
4. For production, release PWA (its actual hosting workflow must be confirmed), and deploy only the two functions from the reviewed revision, retaining existing gateway JWT settings. Example commands if gateway verification is currently enabled:
   ```sh
   npx supabase functions deploy purchase-bundle --project-ref ufdzcxycgprgvigyotnk
   npx supabase functions deploy initiate-recharge --project-ref ufdzcxycgprgvigyotnk
   ```
   Do not use these defaults blindly if live configuration differs; review the settings first. CLI must be authenticated by an authorized operator. Do not deploy recharge-webhook or apply migrations as part of this patch.
5. Read Edge logs for auth rejected and request-payment (orderId, HTTP status, sanitized provider codes, outcome); correlate with Netwallet merchant status and wallet_transactions. Watch for stale clients. Inspect any previously failed transactions at the provider before remediation; never blindly re-credit, delete, or resend them. Verify safe 401 without a session and a designated test account's free trial.
6. Rollback: restore the saved live function bundles and JWT settings, plus the prior PWA deployment; reconcile uncertain financial records forward. No SQL rollback that alters balances.

## Gates
This patch is a candidate mitigation, not a confirmed production fix. Before merging/deploying, verify live auth failure origin, provider contract and existing production versions, build the PWA, and complete staging smoke checks.

## Follow-up: provider error evidence and phone routing
The supplied database extract contains 11 failed 210 XAF attempts (8 code 5000, 3 code 4005), all without aggregator reference, with Orange profile prefixes 691/693/698. The chosen payment method and exact submitted payload in production are not available. Source review confirms the editable recharge phone was discarded and MTN was the default regardless of the profile prefix. The follow-up forwards the entered number, infers and validates the operator on both sides, and reopens the form on definitive failure. Prefix matching follows Netwallet's supported ranges, not account verification. Code 4005 is terminal only for a non-conflicting explicit rejection; 5000 remains pending even if the HTTP transport succeeds. No existing rows are changed. Inspect the provider ledger before reconciling historical failures. The original auth patch is still required for the free bundle incident. Deploy the merged revision, including shared modules, and rebuild the PWA; no new migration is introduced here.
