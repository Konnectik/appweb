#!/usr/bin/env bash
set -euo pipefail

container="${SUPABASE_DB_CONTAINER:-supabase_db_konnectik-audit-ephemeral}"
psql_cmd=(docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc)

assert_sql() {
  local sql="$1" expected="$2" label="$3" actual
  actual="$("${psql_cmd[@]}" "$sql")"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: $label (expected=$expected actual=$actual)" >&2
    exit 1
  fi
}

# Concurrent credits on distinct transactions for one wallet.
"${psql_cmd[@]}" "delete from public.wallet_transactions where reference in ('RCHCON1','RCHCON2'); update public.profiles set wallet_balance_xaf=100 where id='10000000-0000-0000-0000-000000000002'; insert into public.wallet_transactions(user_id,type,amount_xaf,net_xaf,reference,aggregator_ref,status) values ('10000000-0000-0000-0000-000000000002','recharge',10,10,'RCHCON1','AGGCON1','pending'),('10000000-0000-0000-0000-000000000002','recharge',20,20,'RCHCON2','AGGCON2','pending');" >/dev/null
"${psql_cmd[@]}" "select public.confirm_recharge_atomic('AGGCON1','RCHCON1');" >/tmp/konnectik-credit-1.out & p1=$!
"${psql_cmd[@]}" "select public.confirm_recharge_atomic('AGGCON2','RCHCON2');" >/tmp/konnectik-credit-2.out & p2=$!
wait "$p1"; wait "$p2"
assert_sql "select wallet_balance_xaf from public.profiles where id='10000000-0000-0000-0000-000000000002'" "130" "concurrent credits"

# Different keys with funds for one purchase: one succeeds, one must fail.
"${psql_cmd[@]}" "delete from public.user_bundles where user_id='10000000-0000-0000-0000-000000000002'; delete from public.wallet_transactions where user_id='10000000-0000-0000-0000-000000000002' and type='debit'; update public.profiles set wallet_balance_xaf=100 where id='10000000-0000-0000-0000-000000000002';" >/dev/null
set +e
"${psql_cmd[@]}" "select public.purchase_bundle_atomic('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','purchase-concurrent-a','BUYCONA',now()+interval '30 days');" >/tmp/konnectik-buy-a.out 2>&1 & p1=$!
"${psql_cmd[@]}" "select public.purchase_bundle_atomic('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','purchase-concurrent-b','BUYCONB',now()+interval '30 days');" >/tmp/konnectik-buy-b.out 2>&1 & p2=$!
wait "$p1"; s1=$?; wait "$p2"; s2=$?
set -e
if [[ $((s1 + s2)) -eq 0 || $s1 -ne 0 && $s2 -ne 0 ]]; then echo "FAIL: exactly one concurrent purchase must succeed" >&2; exit 1; fi
assert_sql "select wallet_balance_xaf from public.profiles where id='10000000-0000-0000-0000-000000000002'" "20" "concurrent purchase balance"
assert_sql "select count(*) from public.user_bundles where idempotency_key in ('purchase-concurrent-a','purchase-concurrent-b')" "1" "concurrent entitlements"
assert_sql "select count(*) from public.wallet_transactions where reference in ('BUYCONA','BUYCONB')" "1" "concurrent debits"

# DB constraints protect same activation and different activation IDs on one active right.
bundle_id="$("${psql_cmd[@]}" "select id from public.user_bundles where idempotency_key in ('purchase-concurrent-a','purchase-concurrent-b') limit 1")"
"${psql_cmd[@]}" "delete from public.session_segments where bundle_id='$bundle_id'; insert into public.session_segments(bundle_id,user_id,status,activation_id,network_status) values ('$bundle_id','10000000-0000-0000-0000-000000000002','active','40000000-0000-0000-0000-000000000001','pending');" >/dev/null
if "${psql_cmd[@]}" "insert into public.session_segments(bundle_id,user_id,status,activation_id,network_status) values ('$bundle_id','10000000-0000-0000-0000-000000000002','active','40000000-0000-0000-0000-000000000002','pending');" >/tmp/konnectik-activation-duplicate.out 2>&1; then
  echo "FAIL: second active segment was accepted" >&2; exit 1
fi
assert_sql "select count(*) from public.session_segments where bundle_id='$bundle_id' and status='active'" "1" "active segment uniqueness"

# Atomic activation RPC: same command replays; a different command cannot create
# another segment for the same right.
"${psql_cmd[@]}" "delete from public.session_segments where bundle_id='$bundle_id';" >/dev/null
"${psql_cmd[@]}" "select public.create_activation_segment_atomic('10000000-0000-0000-0000-000000000002','$bundle_id',null,'40000000-0000-0000-0000-000000000010',null,null,'audit-user');" >/tmp/konnectik-activation-a.out & p1=$!
"${psql_cmd[@]}" "select public.create_activation_segment_atomic('10000000-0000-0000-0000-000000000002','$bundle_id',null,'40000000-0000-0000-0000-000000000010',null,null,'audit-user');" >/tmp/konnectik-activation-b.out & p2=$!
wait "$p1"; wait "$p2"
assert_sql "select count(*) from public.session_segments where bundle_id='$bundle_id'" "1" "same activation RPC replay"
assert_sql "select public.create_activation_segment_atomic('10000000-0000-0000-0000-000000000002','$bundle_id',null,'40000000-0000-0000-0000-000000000011',null,null,'other-user')->>'outcome'" "active_conflict" "different activation conflict"

# One expired segment is claimable by only one concurrent reconciliation worker.
segment_id="$(${psql_cmd[@]} "select id from public.session_segments where bundle_id='$bundle_id' limit 1")"
"${psql_cmd[@]}" "update public.session_segments set scheduled_end=now()-interval '1 minute', started_at=now()-interval '61 minutes', network_status='applied', mikrotik_user_name='audit-user' where id='$segment_id';" >/dev/null
"${psql_cmd[@]}" "select count(*) from public.claim_network_reconciliation(50);" >/tmp/konnectik-claim-a.out & p1=$!
"${psql_cmd[@]}" "select count(*) from public.claim_network_reconciliation(50);" >/tmp/konnectik-claim-b.out & p2=$!
wait "$p1"; wait "$p2"
claims=$(( $(cat /tmp/konnectik-claim-a.out) + $(cat /tmp/konnectik-claim-b.out) ))
if [[ "$claims" -ne 1 ]]; then echo "FAIL: concurrent reconciliation claimed $claims rows" >&2; exit 1; fi
assert_sql "select status::text||':'||network_status||':'||network_attempts from public.session_segments where id='$segment_id'" "expired:revocation_in_progress:1" "expiry and revocation state separation"

echo "concurrency assertions passed"
