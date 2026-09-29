\set ON_ERROR_STOP on

create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if not coalesce(value, false) then raise exception 'ASSERTION FAILED: %', message; end if;
end $$;

-- Synthetic identities; the auth trigger creates their profiles.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'audit-one@example.invalid', '', now(), '{}',
   '{"full_name":"Audit One"}', now(), now()),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'audit-two@example.invalid', '', now(), '{}',
   '{"full_name":"Audit Two"}', now(), now())
on conflict (id) do nothing;

insert into public.bundles (id, name, duration, duration_unit, price, currency, session_type, is_active)
values ('20000000-0000-0000-0000-000000000001', 'Audit Plan', 1, 'Hours', 80, 'XAF', 'paid', true)
on conflict (id) do update set price = excluded.price;

delete from public.session_segments where user_id::text like '10000000-%';
delete from public.user_bundles where user_id::text like '10000000-%';
delete from public.wallet_transactions where user_id::text like '10000000-%';
update public.profiles set wallet_balance_xaf = 0 where id::text like '10000000-%';

-- Duplicate callback: the second call must be a no-op.
insert into public.wallet_transactions
  (id, user_id, type, amount_xaf, fee_xaf, net_xaf, reference, aggregator_ref, status)
values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   'recharge', 105, 5, 100, 'RCHAUDIT1', 'AGGAUDIT1', 'pending');
select pg_temp.assert_true((public.confirm_recharge_atomic('AGGAUDIT1', 'RCHAUDIT1')->>'outcome') = 'credited',
  'first callback must credit');
select pg_temp.assert_true((public.confirm_recharge_atomic('AGGAUDIT1', 'RCHAUDIT1')->>'outcome') = 'already_confirmed',
  'duplicate callback must be idempotent');
select pg_temp.assert_true((select wallet_balance_xaf = 100 from public.profiles
  where id = '10000000-0000-0000-0000-000000000001'), 'duplicate callback credited more than once');

-- Callback may win the race against request-payment response. Linking the late
-- response must retain confirmed and attach the provider reference.
insert into public.wallet_transactions
  (id, user_id, type, amount_xaf, fee_xaf, net_xaf, reference, status, provider_request_status)
values ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002',
  'recharge', 25, 0, 25, 'RCHCALLBACKFIRST', 'pending', 'created');
select public.confirm_recharge_atomic(null, 'RCHCALLBACKFIRST');
select public.link_recharge_provider_response('30000000-0000-0000-0000-000000000002',
  'AGGCALLBACKFIRST', true, null);
select pg_temp.assert_true((select status = 'confirmed' and provider_request_status = 'confirmed'
  and aggregator_ref = 'AGGCALLBACKFIRST' from public.wallet_transactions
  where id = '30000000-0000-0000-0000-000000000002'), 'late provider response downgraded callback');

-- An explicit reject is terminal for that command, but a new command/reference
-- remains possible and cannot overwrite the rejected financial record.
insert into public.wallet_transactions
  (id, user_id, type, amount_xaf, fee_xaf, net_xaf, reference, status, provider_request_status)
values ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002',
  'recharge', 25, 0, 25, 'RCHREJECT1', 'pending', 'created');
select public.link_recharge_provider_response('30000000-0000-0000-0000-000000000003', null, false, 'fixture_reject');
insert into public.wallet_transactions
  (id, user_id, type, amount_xaf, fee_xaf, net_xaf, reference, status, provider_request_status)
values ('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000002',
  'recharge', 25, 0, 25, 'RCHRETRY2', 'pending', 'created');
select pg_temp.assert_true((select status = 'failed' from public.wallet_transactions where reference='RCHREJECT1')
  and (select status = 'pending' from public.wallet_transactions where reference='RCHRETRY2'),
  'retry did not retain an independent reference/state');

-- A transport timeout is ambiguous, not a financial failure; a later callback
-- must still credit exactly once.
update public.wallet_transactions set provider_request_status = 'unknown',
  provider_error = 'request_outcome_unknown' where reference = 'RCHRETRY2';
select pg_temp.assert_true((select status = 'pending' and provider_request_status = 'unknown'
  from public.wallet_transactions where reference='RCHRETRY2'), 'timeout was made terminal');
select public.confirm_recharge_atomic(null, 'RCHRETRY2');
select pg_temp.assert_true((select status = 'confirmed' and provider_request_status = 'confirmed'
  from public.wallet_transactions where reference='RCHRETRY2'), 'late confirmation after timeout was lost');

-- Same purchase key: exactly one debit and entitlement.
select public.purchase_bundle_atomic('10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001', 'purchase-same-key', 'BUYAUDIT1', now() + interval '30 days');
select public.purchase_bundle_atomic('10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001', 'purchase-same-key', 'BUYAUDIT2', now() + interval '30 days');
select pg_temp.assert_true((select wallet_balance_xaf = 20 from public.profiles
  where id = '10000000-0000-0000-0000-000000000001'), 'same key debited twice');
select pg_temp.assert_true((select count(*) = 1 from public.user_bundles
  where idempotency_key = 'purchase-same-key'), 'same key created multiple rights');
select pg_temp.assert_true((select count(*) = 1 from public.wallet_transactions
  where user_id = '10000000-0000-0000-0000-000000000001' and type = 'debit'),
  'same key created multiple debits');

-- Simulated failure after balance/debit but before entitlement must roll back all effects.
update public.profiles set wallet_balance_xaf = 100
where id = '10000000-0000-0000-0000-000000000002';
create function pg_temp.fail_bundle_insert() returns trigger language plpgsql as $$
begin raise exception 'simulated bundle insert failure'; end $$;
create trigger audit_fail_bundle before insert on public.user_bundles
for each row when (new.idempotency_key = 'purchase-fail-midway') execute function pg_temp.fail_bundle_insert();
do $$
begin
  begin
    perform public.purchase_bundle_atomic('10000000-0000-0000-0000-000000000002',
      '20000000-0000-0000-0000-000000000001', 'purchase-fail-midway', 'BUYAUDITFAIL', now() + interval '30 days');
    raise exception 'expected simulated failure';
  exception when others then
    if sqlerrm = 'expected simulated failure' then raise; end if;
  end;
end $$;
drop trigger audit_fail_bundle on public.user_bundles;
select pg_temp.assert_true((select wallet_balance_xaf = 100 from public.profiles
  where id = '10000000-0000-0000-0000-000000000002'), 'failed purchase changed balance');
select pg_temp.assert_true(not exists(select 1 from public.wallet_transactions where reference = 'BUYAUDITFAIL'),
  'failed purchase left debit');
select pg_temp.assert_true(not exists(select 1 from public.user_bundles where idempotency_key = 'purchase-fail-midway'),
  'failed purchase left entitlement');

select 'sequential integration assertions passed' as result;
