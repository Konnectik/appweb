-- Run after 20260930000600_router_provisioning_state.sql. Synthetic rows roll back.
begin;
create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.prepare_router_provisioning(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.prepare_router_provisioning(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.prepare_router_provisioning(uuid)', 'EXECUTE'),
  'only service_role may prepare provisioning'
);

set local session_replication_role = replica;
insert into public.providers(id, user_id, business_name)
values ('61000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000002', 'Provisioning test');
insert into public.access_points(id, provider_id, zone_label, location, latitude, longitude, status)
values
  ('62000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001', 'AP A', 'Synthetic', 4, 9, 'offline'),
  ('62000000-0000-0000-0000-000000000002', '61000000-0000-0000-0000-000000000001', 'AP B', 'Synthetic', 4, 9, 'offline');
set local session_replication_role = origin;

create temporary table first_prepare as
select * from public.prepare_router_provisioning('62000000-0000-0000-0000-000000000001');
create temporary table replay_prepare as
select * from public.prepare_router_provisioning('62000000-0000-0000-0000-000000000001');
create temporary table second_ap_prepare as
select * from public.prepare_router_provisioning('62000000-0000-0000-0000-000000000002');

select pg_temp.assert_true(
  (select f.operation_id = r.operation_id and f.tunnel_ip = r.tunnel_ip
   from first_prepare f cross join replay_prepare r),
  'retry must return the stable operation and IP'
);
select pg_temp.assert_true(
  (select a.tunnel_ip <> b.tunnel_ip from first_prepare a cross join second_ap_prepare b),
  'different APs must receive different IPs'
);
select pg_temp.assert_true(
  (select count(*) = 1 from public.tunnel_ip_assignments
   where ap_id = '62000000-0000-0000-0000-000000000001'),
  'one AP must have exactly one reservation'
);

select public.store_router_provisioning_keypair(
  (select operation_id from first_prepare), repeat('A',43) || '=',
  'aes-gcm-v1:synthetic-iv:synthetic-ciphertext', 'aes-gcm-v1'
);
select pg_temp.assert_true(
  (select wg_public_key = repeat('A',43) || '=' from public.access_points
   where id = '62000000-0000-0000-0000-000000000001'),
  'public key must be mirrored for legacy readers'
);

select pg_temp.assert_true(
  public.claim_router_private_key_delivery((select operation_id from first_prepare)) is not null,
  'first delivery claim returns encrypted material'
);
select pg_temp.assert_true(
  public.claim_router_private_key_delivery((select operation_id from first_prepare)) is null,
  'second delivery claim returns nothing'
);

select public.record_router_provisioning_state(
  (select operation_id from first_prepare), 'peer_applied_on_vps', null
);
select pg_temp.assert_true(
  (select provisioning_state = 'peer_applied_on_vps' and peer_applied_at is not null
   from public.access_points where id = '62000000-0000-0000-0000-000000000001'),
  'peer read-back state must be persisted separately from handshake'
);
select pg_temp.assert_true(
  (select handshake_observed_at is null and routeros_reachable_at is null and hotspot_verified_at is null
   from public.access_points where id = '62000000-0000-0000-0000-000000000001'),
  'later health states must not be inferred from peer presence'
);

rollback;
