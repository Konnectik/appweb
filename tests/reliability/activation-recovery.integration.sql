-- Run against a reset local database. All synthetic data is rolled back.
begin;

create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.create_activation_segment_atomic(uuid,uuid,uuid,uuid,text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.create_activation_segment_atomic(uuid,uuid,uuid,uuid,text,text,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.create_activation_segment_atomic(uuid,uuid,uuid,uuid,text,text,text)', 'EXECUTE'),
  'only service_role may create activation segments'
);

set local session_replication_role = replica;
insert into public.providers(id, user_id, business_name)
values ('71000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000002', 'Activation test');
insert into public.access_points(id, provider_id, zone_label, location, latitude, longitude, status, router_ip)
values ('72000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001',
        'Test AP', 'Synthetic', 4, 9, 'offline', '10.99.0.250');
insert into public.user_bundles(id, user_id, total_minutes, status)
values ('74000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000001', 60, 'active');

create temporary table first_activation as
select public.create_activation_segment_atomic(
  '73000000-0000-0000-0000-000000000001',
  '74000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001', null, null, 'test-network-user'
) result;

select pg_temp.assert_true(
  (select status = 'error' and network_status = 'pending' and scheduled_end is null and time_used_minutes = 0
   from public.session_segments where activation_id = '75000000-0000-0000-0000-000000000001'),
  'an unconfirmed activation must not start paid time'
);

select public.create_activation_segment_atomic(
  '73000000-0000-0000-0000-000000000001',
  '74000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001', null, null, 'test-network-user'
);
select pg_temp.assert_true(
  (select count(*) = 1 from public.session_segments where bundle_id = '74000000-0000-0000-0000-000000000001'),
  'replaying one activation id must not create another segment'
);

create temporary table competing_activation as
select public.create_activation_segment_atomic(
  '73000000-0000-0000-0000-000000000001',
  '74000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000002', null, null, 'other-network-user'
) result;
select pg_temp.assert_true(
  (select result->>'outcome' = 'active_conflict' from competing_activation)
  and (select count(*) = 1 from public.session_segments where bundle_id = '74000000-0000-0000-0000-000000000001'),
  'a different activation id for the same right must not create a second segment'
);

update public.session_segments set
  status = 'active', network_status = 'verified',
  started_at = now() - interval '5 minutes', scheduled_end = now() - interval '1 minute'
where activation_id = '75000000-0000-0000-0000-000000000001';

create temporary table first_claim as select * from public.claim_network_reconciliation(50);
create temporary table concurrent_claim as select * from public.claim_network_reconciliation(50);
select pg_temp.assert_true(
  (select count(*) = 1 from first_claim)
  and (select count(*) = 0 from concurrent_claim)
  and (select status = 'expired' and network_status = 'revocation_in_progress' and network_attempts = 1
       from public.session_segments where activation_id = '75000000-0000-0000-0000-000000000001'),
  'expiry must close DB state and only one worker may claim revocation'
);

rollback;
