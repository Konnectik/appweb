-- Durable, resumable WireGuard provisioning state.
-- This migration deliberately does not infer router_ip from tunnel_ip and does
-- not delete or mutate any existing WireGuard peer.

alter table public.access_points
  add column if not exists provisioning_operation_id uuid,
  add column if not exists provisioning_state text not null default 'not_started',
  add column if not exists configuration_prepared_at timestamptz,
  add column if not exists peer_applied_at timestamptz,
  add column if not exists handshake_observed_at timestamptz,
  add column if not exists routeros_reachable_at timestamptz,
  add column if not exists hotspot_verified_at timestamptz,
  add column if not exists provisioning_last_error text;

alter table public.access_points
  drop constraint if exists access_points_provisioning_state_check;
alter table public.access_points
  add constraint access_points_provisioning_state_check check (
    provisioning_state in (
      'not_started', 'configuration_prepared', 'peer_applied_on_vps',
      'handshake_observed', 'routeros_reachable', 'hotspot_verified',
      'needs_intervention'
    )
  );

-- Refuse future concurrent reuse. Existing data was audited before deployment;
-- these indexes intentionally fail instead of silently merging financial or
-- network configuration if historical duplicates are introduced meanwhile.
create unique index if not exists access_points_tunnel_ip_unique
  on public.access_points (tunnel_ip) where tunnel_ip is not null;
create unique index if not exists access_points_wg_public_key_unique
  on public.access_points (wg_public_key) where wg_public_key is not null;
create unique index if not exists tunnel_ip_assignments_ap_unique
  on public.tunnel_ip_assignments (ap_id) where ap_id is not null;

create table if not exists public.router_provisioning_operations (
  id uuid primary key default gen_random_uuid(),
  ap_id uuid not null unique references public.access_points(id) on delete cascade,
  tunnel_ip text not null unique,
  public_key text unique,
  private_key_ciphertext text,
  encryption_version text,
  state text not null default 'configuration_prepared' check (state in (
    'configuration_prepared', 'peer_applied_on_vps', 'handshake_observed',
    'routeros_reachable', 'hotspot_verified', 'needs_intervention'
  )),
  delivery_claimed_at timestamptz,
  peer_applied_at timestamptz,
  handshake_observed_at timestamptz,
  routeros_reachable_at timestamptz,
  hotspot_verified_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.router_provisioning_operations enable row level security;
revoke all on table public.router_provisioning_operations from public, anon, authenticated;
grant all on table public.router_provisioning_operations to service_role;

create table if not exists public.router_provisioning_interventions (
  id bigint generated always as identity primary key,
  ap_id uuid references public.access_points(id) on delete cascade,
  tunnel_ip text,
  public_key_fingerprint text,
  reason text not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'resolved', 'ignored')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique nulls not distinct (ap_id, tunnel_ip, public_key_fingerprint, reason)
);

alter table public.router_provisioning_interventions enable row level security;
revoke all on table public.router_provisioning_interventions from public, anon, authenticated;
grant all on table public.router_provisioning_interventions to service_role;

-- Backfill only durable metadata. Existing private-key-shaped values are not
-- copied into the new ciphertext column and are considered already delivered.
insert into public.router_provisioning_operations(
  ap_id, tunnel_ip, public_key, encryption_version, delivery_claimed_at, state
)
select id, tunnel_ip, wg_public_key, 'legacy_unverified_storage', now(), 'configuration_prepared'
from public.access_points
where tunnel_ip is not null and wg_public_key is not null
on conflict (ap_id) do nothing;

update public.access_points ap set
  provisioning_operation_id = op.id,
  provisioning_state = 'configuration_prepared',
  configuration_prepared_at = coalesce(ap.configuration_prepared_at, op.created_at)
from public.router_provisioning_operations op
where op.ap_id = ap.id;

create or replace function public.prepare_router_provisioning(p_ap_id uuid)
returns table(operation_id uuid, tunnel_ip text, public_key text, state text,
              delivery_claimed_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ap public.access_points%rowtype;
  v_op public.router_provisioning_operations%rowtype;
  v_ip text;
begin
  -- One allocator globally: two APs can never select the same free address.
  perform pg_advisory_xact_lock(hashtext('konnectik.router_provisioning.ip_pool'));
  select * into v_ap from public.access_points where id = p_ap_id for update;
  if not found then raise exception 'access point not found' using errcode = 'P0002'; end if;

  select * into v_op from public.router_provisioning_operations where ap_id = p_ap_id;
  if not found then
    v_ip := v_ap.tunnel_ip;
    if v_ip is null then
      select '10.99.0.' || n::text into v_ip
      from generate_series(2, 254) n
      where not exists (
        select 1 from public.tunnel_ip_assignments a where a.ip = '10.99.0.' || n::text
      )
      order by n limit 1;
      if v_ip is null then raise exception 'no tunnel IP available' using errcode = 'P0001'; end if;
      insert into public.tunnel_ip_assignments(ip, ap_id) values (v_ip, p_ap_id);
      update public.access_points set tunnel_ip = v_ip where id = p_ap_id;
    else
      insert into public.tunnel_ip_assignments(ip, ap_id) values (v_ip, p_ap_id)
      on conflict (ip) do update set ap_id = excluded.ap_id
      where public.tunnel_ip_assignments.ap_id is null;
      if not exists (select 1 from public.tunnel_ip_assignments where ip = v_ip and ap_id = p_ap_id) then
        raise exception 'tunnel IP belongs to another AP' using errcode = '23505';
      end if;
    end if;

    insert into public.router_provisioning_operations(
      ap_id, tunnel_ip, public_key, state, delivery_claimed_at, created_at, updated_at
    ) values (
      p_ap_id, v_ip, v_ap.wg_public_key, 'configuration_prepared',
      case when v_ap.wg_private_key_encrypted is not null then now() else null end,
      now(), now()
    ) returning * into v_op;
    update public.access_points set
      provisioning_operation_id = v_op.id,
      provisioning_state = 'configuration_prepared',
      configuration_prepared_at = coalesce(configuration_prepared_at, now())
    where id = p_ap_id;
  end if;

  return query select v_op.id, v_op.tunnel_ip, v_op.public_key, v_op.state,
                      v_op.delivery_claimed_at;
end;
$$;

create or replace function public.store_router_provisioning_keypair(
  p_operation_id uuid, p_public_key text, p_private_key_ciphertext text,
  p_encryption_version text
)
returns public.router_provisioning_operations
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_op public.router_provisioning_operations%rowtype;
begin
  select * into v_op from public.router_provisioning_operations
  where id = p_operation_id for update;
  if not found then raise exception 'operation not found' using errcode = 'P0002'; end if;
  if v_op.public_key is null then
    update public.router_provisioning_operations set
      public_key = p_public_key,
      private_key_ciphertext = p_private_key_ciphertext,
      encryption_version = p_encryption_version,
      updated_at = now()
    where id = p_operation_id returning * into v_op;
    update public.access_points set wg_public_key = p_public_key
    where id = v_op.ap_id;
  elsif v_op.public_key <> p_public_key then
    raise exception 'keypair already established' using errcode = '23505';
  end if;
  return v_op;
end;
$$;

create or replace function public.record_router_provisioning_state(
  p_operation_id uuid, p_state text, p_error text default null
)
returns public.router_provisioning_operations
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_op public.router_provisioning_operations%rowtype;
begin
  if p_state not in ('configuration_prepared','peer_applied_on_vps','handshake_observed',
                     'routeros_reachable','hotspot_verified','needs_intervention') then
    raise exception 'invalid provisioning state' using errcode = '22023';
  end if;
  update public.router_provisioning_operations set
    state = p_state,
    peer_applied_at = case when p_state in ('peer_applied_on_vps','handshake_observed','routeros_reachable','hotspot_verified') then coalesce(peer_applied_at,now()) else peer_applied_at end,
    handshake_observed_at = case when p_state in ('handshake_observed','routeros_reachable','hotspot_verified') then coalesce(handshake_observed_at,now()) else handshake_observed_at end,
    routeros_reachable_at = case when p_state in ('routeros_reachable','hotspot_verified') then coalesce(routeros_reachable_at,now()) else routeros_reachable_at end,
    hotspot_verified_at = case when p_state = 'hotspot_verified' then coalesce(hotspot_verified_at,now()) else hotspot_verified_at end,
    attempt_count = attempt_count + 1,
    last_error = p_error,
    updated_at = now()
  where id = p_operation_id returning * into v_op;
  if not found then raise exception 'operation not found' using errcode = 'P0002'; end if;

  update public.access_points set
    provisioning_operation_id = v_op.id,
    provisioning_state = v_op.state,
    peer_applied_at = v_op.peer_applied_at,
    handshake_observed_at = v_op.handshake_observed_at,
    routeros_reachable_at = v_op.routeros_reachable_at,
    hotspot_verified_at = v_op.hotspot_verified_at,
    provisioning_last_error = v_op.last_error
  where id = v_op.ap_id;
  return v_op;
end;
$$;

create or replace function public.claim_router_private_key_delivery(p_operation_id uuid)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ciphertext text;
begin
  update public.router_provisioning_operations set delivery_claimed_at = now(), updated_at = now()
  where id = p_operation_id and delivery_claimed_at is null
  returning private_key_ciphertext into v_ciphertext;
  return v_ciphertext;
end;
$$;

revoke all on function public.prepare_router_provisioning(uuid) from public, anon, authenticated;
revoke all on function public.store_router_provisioning_keypair(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.record_router_provisioning_state(uuid,text,text) from public, anon, authenticated;
revoke all on function public.claim_router_private_key_delivery(uuid) from public, anon, authenticated;
grant execute on function public.prepare_router_provisioning(uuid) to service_role;
grant execute on function public.store_router_provisioning_keypair(uuid,text,text,text) to service_role;
grant execute on function public.record_router_provisioning_state(uuid,text,text) to service_role;
grant execute on function public.claim_router_private_key_delivery(uuid) to service_role;
