-- Run after 20260930000300_authoritative_ap_availability.sql. Synthetic rows roll back.
begin;
-- All identifiers are synthetic and the surrounding harness always rolls back.
create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)', 'EXECUTE'),
  'anon must not execute record_ap_health'
);
select pg_temp.assert_true(
  not has_function_privilege('authenticated', 'public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)', 'EXECUTE'),
  'authenticated must not execute record_ap_health'
);
select pg_temp.assert_true(
  has_function_privilege('service_role', 'public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)', 'EXECUTE'),
  'service_role must execute record_ap_health'
);

set local session_replication_role = replica;
insert into public.providers (id, user_id, business_name)
values ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'Synthetic provider');
insert into public.access_points
  (id, provider_id, zone_label, location, latitude, longitude,
   propagation_radius_m, router_ip, status, tunnel_status)
values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'AP online', 'Synthetic', 4.05, 9.70, 100, '10.0.0.1', 'offline', 'pending'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'AP stale', 'Synthetic', 4.05, 9.70, 100, '10.0.0.2', 'offline', 'pending'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'AP maintenance', 'Synthetic', 4.05, 9.70, 100, '10.0.0.3', 'maintenance', 'pending');
set local session_replication_role = origin;

select public.record_ap_health(
  '20000000-0000-0000-0000-000000000001', now() - interval '30 seconds', true, true, 12, null, 'integration-test'
);
select public.record_ap_health(
  '20000000-0000-0000-0000-000000000002', now() - interval '181 seconds', true, true, 15, null, 'integration-test'
);
select public.record_ap_health(
  '20000000-0000-0000-0000-000000000003', now() - interval '30 seconds', true, true, 10, null, 'integration-test'
);

select pg_temp.assert_true(
  (select availability_status = 'online' and status = 'online' and router_api_ok and hotspot_ok
   from public.access_points where id = '20000000-0000-0000-0000-000000000001'),
  'fresh tunnel + RouterOS + Hotspot must be online'
);
select pg_temp.assert_true(
  (select availability_status = 'offline' and status = 'offline'
   from public.access_points where id = '20000000-0000-0000-0000-000000000002'),
  'stale tunnel must be offline'
);
select pg_temp.assert_true(
  (select availability_status = 'maintenance' and status = 'maintenance'
   from public.access_points where id = '20000000-0000-0000-0000-000000000003'),
  'maintenance must override healthy telemetry'
);
select pg_temp.assert_true(
  (select count(*) = 3 from public.ap_health_log where source = 'integration-test'),
  'one evidence row must be persisted per observation'
);
select pg_temp.assert_true(
  (select count(*) = 3 from public.list_access_points_catalog()
   where id::text like '20000000-%'),
  'catalog must include non-online APs'
);

-- A relay restart reports no in-memory handshake. The last persisted evidence
-- must survive, while the AP remains non-online because live router checks fail.
create temporary table saved_tunnel_evidence as
select tunnel_last_seen from public.access_points
where id = '20000000-0000-0000-0000-000000000001';
select public.record_ap_health(
  '20000000-0000-0000-0000-000000000001', null, false, false, null,
  'No WireGuard handshake after relay restart', 'integration-test-restart'
);
select pg_temp.assert_true(
  (select ap.tunnel_last_seen = saved.tunnel_last_seen
     and ap.availability_status = 'offline'
   from public.access_points ap cross join saved_tunnel_evidence saved
   where ap.id = '20000000-0000-0000-0000-000000000001'),
  'relay restart must preserve last evidence without leaving AP online'
);
rollback;
