-- Run after 20261123000200_usage_metered_sessions.sql. Synthetic rows roll back.
begin;
create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  not has_function_privilege('authenticated', 'public.record_hotspot_usage(uuid,jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.settle_segment_earnings(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.close_metered_segment(uuid,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.record_hotspot_usage(uuid,jsonb)', 'EXECUTE'),
  'metering functions are service_role only'
);

set local session_replication_role = replica;
insert into public.providers(id, user_id, business_name) values
  ('71000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000009', 'Metering test');
insert into public.access_points(id, provider_id, router_ip) values
  ('72000000-0000-0000-0000-00000000000a', '71000000-0000-0000-0000-000000000001', '10.99.0.201'),
  ('72000000-0000-0000-0000-00000000000b', '71000000-0000-0000-0000-000000000001', '10.99.0.202');
insert into public.bundles(id, price) values ('73000000-0000-0000-0000-000000000001', 600);
insert into public.user_bundles(id, user_id, plan_id, total_minutes, status, expires_at) values
  ('74000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000009', '73000000-0000-0000-0000-000000000001', 60, 'active', now() + interval '30 days'),
  ('74000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-000000000009', '73000000-0000-0000-0000-000000000001', 60, 'active', now() + interval '30 days'),
  ('74000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000009', '73000000-0000-0000-0000-000000000001', 60, 'active', now() + interval '30 days');
-- Bundle 1: metered segment on AP a. Bundle 2: metered, nearly spent.
-- Bundle 3: metered segment whose validity end has passed.
insert into public.session_segments(id, bundle_id, ap_id, user_id, status, started_at, scheduled_end,
  mikrotik_user_name, network_status, metering, allotted_minutes) values
  ('75000000-0000-0000-0000-000000000001', '74000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-00000000000a',
   '71000000-0000-0000-0000-000000000009', 'active', now() - interval '2 hours', now() + interval '30 days',
   'k-71000000-00000001', 'verified', 'router_uptime', 60),
  ('75000000-0000-0000-0000-000000000002', '74000000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-00000000000a',
   '71000000-0000-0000-0000-000000000009', 'active', now() - interval '2 hours', now() + interval '30 days',
   'k-71000000-00000002', 'verified', 'router_uptime', 60),
  ('75000000-0000-0000-0000-000000000003', '74000000-0000-0000-0000-000000000003', '72000000-0000-0000-0000-00000000000b',
   '71000000-0000-0000-0000-000000000009', 'active', now() - interval '31 days', now() - interval '1 minute',
   'k-71000000-00000003', 'verified', 'router_uptime', 60);
set local session_replication_role = origin;

-- 1. Live usage: 12m30s consumed and logged in. Wall clock (2 h) is irrelevant.
create temporary table r1 as select * from public.record_hotspot_usage('72000000-0000-0000-0000-00000000000a',
  '[{"name":"k-71000000-00000001","uptime_seconds":750,"online":true},
    {"name":"k-71000000-00000002","uptime_seconds":3000,"online":false}]'::jsonb);
select pg_temp.assert_true((select updated = 2 and closed = 0 and missing = 0 from r1), 'two segments updated');
select pg_temp.assert_true(
  (select network_uptime_seconds = 750 and time_used_minutes = 13 and network_online and status = 'active'
   from public.session_segments where id = '75000000-0000-0000-0000-000000000001'),
  'consumption follows router uptime, not the wall clock'
);

-- 2. A late, lower report never rolls usage back; logging out freezes it.
select * from public.record_hotspot_usage('72000000-0000-0000-0000-00000000000a',
  '[{"name":"k-71000000-00000001","uptime_seconds":700,"online":false},
    {"name":"k-71000000-00000002","uptime_seconds":3000,"online":false}]'::jsonb);
select pg_temp.assert_true(
  (select network_uptime_seconds = 750 and not network_online
   from public.session_segments where id = '75000000-0000-0000-0000-000000000001'),
  'usage is monotonic and pauses when logged out'
);

-- 3. Allotment spent: the segment closes, revocation is queued, earnings settled.
create temporary table r3 as select * from public.record_hotspot_usage('72000000-0000-0000-0000-00000000000a',
  '[{"name":"k-71000000-00000001","uptime_seconds":750,"online":false},
    {"name":"k-71000000-00000002","uptime_seconds":3600,"online":false}]'::jsonb);
select pg_temp.assert_true((select closed = 1 from r3), 'spent allotment closes the segment');
select pg_temp.assert_true(
  (select status = 'ended' and time_used_minutes = 60 and network_status = 'revocation_pending'
   from public.session_segments where id = '75000000-0000-0000-0000-000000000002'),
  'closed at the allotment, revocation queued'
);
select pg_temp.assert_true(
  (select status = 'exhausted' from public.user_bundles where id = '74000000-0000-0000-0000-000000000002'),
  'bundle exhausted'
);
select pg_temp.assert_true(
  (select gross_xaf = 600 and platform_fee_xaf = 120 and net_xaf = 480
   from public.provider_earnings_ledger where segment_id = '75000000-0000-0000-0000-000000000002'),
  'earnings follow the former end-segment rule (price x ratio, 20 % fee)'
);

-- 4. Hand-off to another K-Zone closes at measured usage (13 min of 60).
select public.close_metered_segment('75000000-0000-0000-0000-000000000001', 'activated on another K-Zone');
select pg_temp.assert_true(
  (select status = 'ended' and time_used_minutes = 13 and network_status = 'revocation_pending'
   from public.session_segments where id = '75000000-0000-0000-0000-000000000001'),
  'hand-off keeps measured consumption'
);
select pg_temp.assert_true(
  (select net_xaf = 104 from public.provider_earnings_ledger where segment_id = '75000000-0000-0000-0000-000000000001'),
  'hand-off settles 13/60 of the price minus fee'
);
select public.settle_segment_earnings('75000000-0000-0000-0000-000000000001');
select pg_temp.assert_true(
  (select balance_xaf = 480 + 104 from public.provider_wallets where provider_id = '71000000-0000-0000-0000-000000000001'),
  'settlement is idempotent: the wallet is credited once per segment'
);

-- 5. Validity end: metered consumption is kept (0 here), and settled.
select count(*) from public.claim_network_reconciliation(50);
select pg_temp.assert_true(
  (select status = 'expired' and time_used_minutes = 0
   from public.session_segments where id = '75000000-0000-0000-0000-000000000003'),
  'validity expiry does not bill the wall clock of a metered segment'
);
select pg_temp.assert_true(
  exists (select 1 from public.provider_earnings_ledger where segment_id = '75000000-0000-0000-0000-000000000003'),
  'expired segments are settled too'
);

-- 6. Account missing on the router: nothing consumed, flagged.
set local session_replication_role = replica;
insert into public.user_bundles(id, user_id, plan_id, total_minutes, status, expires_at) values
  ('74000000-0000-0000-0000-000000000004', '71000000-0000-0000-0000-000000000009', '73000000-0000-0000-0000-000000000001', 60, 'active', now() + interval '30 days');
insert into public.session_segments(id, bundle_id, ap_id, user_id, status, scheduled_end, mikrotik_user_name, network_status, metering, allotted_minutes, network_uptime_seconds)
values ('75000000-0000-0000-0000-000000000004', '74000000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-00000000000b',
  '71000000-0000-0000-0000-000000000009', 'active', now() + interval '30 days', 'k-71000000-00000004', 'verified', 'router_uptime', 60, 120);
set local session_replication_role = origin;
create temporary table r6 as select * from public.record_hotspot_usage('72000000-0000-0000-0000-00000000000b', '[]'::jsonb);
select pg_temp.assert_true((select missing = 1 from r6), 'missing account reported');
select pg_temp.assert_true(
  (select network_uptime_seconds = 120 and not network_online and network_last_error = 'hotspot user missing on router' and status = 'active'
   from public.session_segments where id = '75000000-0000-0000-0000-000000000004'),
  'missing account consumes nothing and stays open'
);

do $$ begin
  perform public.record_hotspot_usage('72000000-0000-0000-0000-00000000000b', '{}'::jsonb);
  raise exception 'assertion failed: non-array usage must be refused';
exception when invalid_parameter_value then null;
end $$;

rollback;
