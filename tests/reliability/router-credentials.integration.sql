-- Run after 20261123000100_router_credentials_and_intervention_resolution.sql.
-- Synthetic rows roll back.
begin;
create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  not has_table_privilege('authenticated', 'public.router_credentials', 'SELECT')
  and not has_table_privilege('anon', 'public.router_credentials', 'SELECT')
  and not has_function_privilege('authenticated', 'public.router_credentials_for_ip(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.rotate_router_credentials(uuid,text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.sync_router_provisioning_interventions(jsonb)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.router_credentials_for_ip(text)', 'EXECUTE'),
  'credentials and sync are service_role only'
);

set local session_replication_role = replica;
insert into public.providers(id, user_id, business_name)
values ('63000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000002', 'Credentials test');
insert into public.access_points(id, provider_id, zone_label, location, latitude, longitude, status, router_ip, tunnel_ip)
values
  ('64000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000001', 'AP A', 'Synthetic', 4, 9, 'offline', '10.99.0.201', '10.99.0.201'),
  ('64000000-0000-0000-0000-000000000002', '63000000-0000-0000-0000-000000000001', 'AP B', 'Synthetic', 4, 9, 'offline', '10.99.0.202', '10.99.0.202'),
  ('64000000-0000-0000-0000-000000000003', '63000000-0000-0000-0000-000000000001', 'AP C', 'Synthetic', 4, 9, 'offline', '10.99.0.202', '10.99.0.203');
set local session_replication_role = origin;

-- First writer wins.
select public.ensure_router_credentials('64000000-0000-0000-0000-000000000001', 'konnectik-relay', 'aes-gcm-v1:first:x', 'aes-gcm-v1');
select public.ensure_router_credentials('64000000-0000-0000-0000-000000000001', 'konnectik-relay', 'aes-gcm-v1:second:x', 'aes-gcm-v1');
select pg_temp.assert_true(
  (select password_ciphertext = 'aes-gcm-v1:first:x' and generation = 1
   from public.router_credentials where ap_id = '64000000-0000-0000-0000-000000000001'),
  'concurrent ensure must converge on the first credential'
);

-- Rotation replaces and bumps the generation.
select public.rotate_router_credentials('64000000-0000-0000-0000-000000000001', 'konnectik-relay', 'aes-gcm-v1:rotated:x', 'aes-gcm-v1');
select pg_temp.assert_true(
  (select password_ciphertext = 'aes-gcm-v1:rotated:x' and generation = 2 and rotated_at is not null
   from public.router_credentials where ap_id = '64000000-0000-0000-0000-000000000001'),
  'rotation must replace the credential'
);

-- Lookup by address: one row, none, or refusal when shared.
select pg_temp.assert_true(
  (select count(*) = 1 and bool_and(ap_id = '64000000-0000-0000-0000-000000000001')
   from public.router_credentials_for_ip('10.99.0.201')),
  'address with credential returns exactly that AP'
);
select pg_temp.assert_true(
  (select count(*) = 0 from public.router_credentials_for_ip('10.99.0.250')),
  'unknown address returns no credential (legacy pair)'
);
do $$ begin
  perform * from public.router_credentials_for_ip('10.99.0.202');
  raise exception 'assertion failed: shared router_ip must be refused';
exception when cardinality_violation then null;
end $$;

-- Intervention sync.
insert into public.router_provisioning_interventions(ap_id, tunnel_ip, public_key_fingerprint, reason, status)
values
  ('64000000-0000-0000-0000-000000000001', '10.99.0.201', 'fpA', 'router_ip_unverified', 'open'),
  ('64000000-0000-0000-0000-000000000002', '10.99.0.202', 'fpB', 'router_ip_unverified', 'open'),
  (null, '10.99.0.99', 'fpX', 'vps_peer_without_access_point', 'resolved'),
  (null, '10.99.0.98', null, 'unowned_ip_reservation', 'ignored');

create temporary table sync1 as
select * from public.sync_router_provisioning_interventions(jsonb_build_array(
  jsonb_build_object('ap_id', '64000000-0000-0000-0000-000000000002', 'tunnel_ip', '10.99.0.202',
                     'public_key_fingerprint', 'fpB', 'reason', 'router_ip_unverified'),
  jsonb_build_object('ap_id', null, 'tunnel_ip', '10.99.0.99',
                     'public_key_fingerprint', 'fpX', 'reason', 'vps_peer_without_access_point')
));
select pg_temp.assert_true((select resolved = 1 and reopened = 1 from sync1), 'one resolved, one reopened');
select pg_temp.assert_true(
  (select status = 'resolved' and resolved_at is not null and resolution = 'condition_cleared'
   from public.router_provisioning_interventions where public_key_fingerprint = 'fpA'),
  'cleared condition is resolved'
);
select pg_temp.assert_true(
  (select status = 'open' from public.router_provisioning_interventions where public_key_fingerprint = 'fpB'),
  'still-observed condition stays open'
);
select pg_temp.assert_true(
  (select status = 'open' and resolved_at is null
   from public.router_provisioning_interventions where public_key_fingerprint = 'fpX'),
  'recurring condition (null ap_id) is reopened'
);
select pg_temp.assert_true(
  (select status = 'ignored' from public.router_provisioning_interventions where tunnel_ip = '10.99.0.98'),
  'operator-ignored rows are never touched'
);

-- Replay is a no-op.
select pg_temp.assert_true(
  (select resolved = 0 and reopened = 0 from public.sync_router_provisioning_interventions(jsonb_build_array(
    jsonb_build_object('ap_id', '64000000-0000-0000-0000-000000000002', 'tunnel_ip', '10.99.0.202',
                       'public_key_fingerprint', 'fpB', 'reason', 'router_ip_unverified'),
    jsonb_build_object('ap_id', null, 'tunnel_ip', '10.99.0.99',
                       'public_key_fingerprint', 'fpX', 'reason', 'vps_peer_without_access_point')))),
  'replaying the same observation changes nothing'
);

do $$ begin
  perform public.sync_router_provisioning_interventions('{}'::jsonb);
  raise exception 'assertion failed: non-array must be refused';
exception when invalid_parameter_value then null;
end $$;
do $$ begin
  perform public.sync_router_provisioning_interventions('[{"tunnel_ip":"10.99.0.1"}]'::jsonb);
  raise exception 'assertion failed: reasonless observation must be refused';
exception when invalid_parameter_value then null;
end $$;

rollback;
