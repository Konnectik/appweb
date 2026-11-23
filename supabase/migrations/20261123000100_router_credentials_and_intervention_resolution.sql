-- 1. Per-access-point RouterOS credentials for the relay.
--
-- Stored outside access_points on purpose: access_points is readable by every
-- authenticated user when online and writable by its provider, so secrets
-- there would be exposed (ciphertext) and overwritable. This table is
-- service_role only. Only ciphertext is stored; the key never reaches
-- Postgres. The legacy access_points.router_*_encrypted columns stay unused.

create table if not exists public.router_credentials (
  ap_id uuid primary key references public.access_points(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9-]{1,32}$'),
  password_ciphertext text not null check (password_ciphertext like 'aes-gcm-v1:%'),
  encryption_version text not null check (encryption_version = 'aes-gcm-v1'),
  generation integer not null default 1 check (generation >= 1),
  issued_at timestamptz not null default now(),
  rotated_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.router_credentials enable row level security;
revoke all on table public.router_credentials from public, anon, authenticated;
grant all on table public.router_credentials to service_role;

-- First writer wins: concurrent first provisioning calls converge on one
-- credential, so the command delivered once always matches what is stored.
create or replace function public.ensure_router_credentials(
  p_ap_id uuid, p_username text, p_password_ciphertext text, p_encryption_version text
)
returns public.router_credentials
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_row public.router_credentials%rowtype;
begin
  insert into public.router_credentials(ap_id, username, password_ciphertext, encryption_version)
  values (p_ap_id, p_username, p_password_ciphertext, p_encryption_version)
  on conflict (ap_id) do nothing;
  select * into v_row from public.router_credentials where ap_id = p_ap_id;
  return v_row;
end;
$$;

-- Explicit operator rotation. Replaces the stored credential immediately: the
-- relay uses it as soon as its cache expires, so the returned command must be
-- pasted on the router.
create or replace function public.rotate_router_credentials(
  p_ap_id uuid, p_username text, p_password_ciphertext text, p_encryption_version text
)
returns public.router_credentials
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_row public.router_credentials%rowtype;
begin
  if not exists (select 1 from public.access_points where id = p_ap_id) then
    raise exception 'access point not found' using errcode = 'P0002';
  end if;
  insert into public.router_credentials(ap_id, username, password_ciphertext, encryption_version)
  values (p_ap_id, p_username, p_password_ciphertext, p_encryption_version)
  on conflict (ap_id) do update set
    username = excluded.username,
    password_ciphertext = excluded.password_ciphertext,
    encryption_version = excluded.encryption_version,
    generation = public.router_credentials.generation + 1,
    rotated_at = now(),
    updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- Relay lookup by the address it is about to call. An address shared by two
-- access points is refused rather than guessed: credentials must never be
-- sent to a router that belongs to another AP.
create or replace function public.router_credentials_for_ip(p_router_ip text)
returns table(ap_id uuid, username text, password_ciphertext text, encryption_version text, generation integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  select count(*) into v_count from public.access_points ap where ap.router_ip = p_router_ip;
  if v_count > 1 then
    raise exception 'router_ip is shared by % access points', v_count using errcode = '21000';
  end if;
  return query
    select c.ap_id, c.username, c.password_ciphertext, c.encryption_version, c.generation
    from public.access_points ap
    join public.router_credentials c on c.ap_id = ap.id
    where ap.router_ip = p_router_ip;
end;
$$;

revoke all on function public.ensure_router_credentials(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.rotate_router_credentials(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.router_credentials_for_ip(text) from public, anon, authenticated;
grant execute on function public.ensure_router_credentials(uuid,text,text,text) to service_role;
grant execute on function public.rotate_router_credentials(uuid,text,text,text) to service_role;
grant execute on function public.router_credentials_for_ip(text) to service_role;

-- 2. Automatic closure of provisioning interventions whose condition cleared.
--
-- Precondition: the reconciler is the only writer of this table (the
-- provisioning Edge Function records state, never interventions).
--
-- The reconciler evaluates every AP, peer and IP reservation on each run and
-- reports the complete set of conditions it still observes. Open rows absent
-- from that set are resolved; resolved rows observed again are reopened.
-- Rows an operator marked 'ignored' are never touched.

alter table public.router_provisioning_interventions
  add column if not exists resolved_at timestamptz,
  add column if not exists resolution text;

create or replace function public.sync_router_provisioning_interventions(p_observed jsonb)
returns table(reopened integer, resolved integer)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reopened integer;
  v_resolved integer;
begin
  if p_observed is null or jsonb_typeof(p_observed) <> 'array' then
    raise exception 'observed interventions must be a JSON array' using errcode = '22023';
  end if;
  -- One sync at a time: an overlapping run cannot resolve rows the other
  -- just observed.
  perform pg_advisory_xact_lock(hashtext('konnectik.router_provisioning.interventions'));

  if exists (
    select 1 from jsonb_array_elements(p_observed) e
    where jsonb_typeof(e) <> 'object' or coalesce(e->>'reason', '') = ''
  ) then
    raise exception 'observed intervention without reason' using errcode = '22023';
  end if;

  with observed as (
    select o.ap_id, o.tunnel_ip, o.public_key_fingerprint, o.reason
    from jsonb_to_recordset(p_observed)
      as o(ap_id uuid, tunnel_ip text, public_key_fingerprint text, reason text)
  )
  update public.router_provisioning_interventions i set
    status = 'open', resolved_at = null, resolution = null
  where i.status = 'resolved'
    and exists (
      select 1 from observed o
      where o.ap_id is not distinct from i.ap_id
        and o.tunnel_ip is not distinct from i.tunnel_ip
        and o.public_key_fingerprint is not distinct from i.public_key_fingerprint
        and o.reason = i.reason
    );
  get diagnostics v_reopened = row_count;

  with observed as (
    select o.ap_id, o.tunnel_ip, o.public_key_fingerprint, o.reason
    from jsonb_to_recordset(p_observed)
      as o(ap_id uuid, tunnel_ip text, public_key_fingerprint text, reason text)
  )
  update public.router_provisioning_interventions i set
    status = 'resolved', resolved_at = now(), resolution = 'condition_cleared'
  where i.status = 'open'
    and not exists (
      select 1 from observed o
      where o.ap_id is not distinct from i.ap_id
        and o.tunnel_ip is not distinct from i.tunnel_ip
        and o.public_key_fingerprint is not distinct from i.public_key_fingerprint
        and o.reason = i.reason
    );
  get diagnostics v_resolved = row_count;

  return query select v_reopened, v_resolved;
end;
$$;

revoke all on function public.sync_router_provisioning_interventions(jsonb) from public, anon, authenticated;
grant execute on function public.sync_router_provisioning_interventions(jsonb) to service_role;
