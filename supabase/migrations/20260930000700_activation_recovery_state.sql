-- Durable activation and revocation state. This is the reviewed successor to
-- the never-applied 20260930000200 proposal; production history is not rewritten.

alter table public.session_segments
  add column if not exists activation_id uuid,
  add column if not exists network_status text not null default 'not_requested',
  add column if not exists network_user_id text,
  add column if not exists network_applied_at timestamptz,
  add column if not exists network_revoked_at timestamptz,
  add column if not exists network_last_error text,
  add column if not exists network_attempts integer not null default 0,
  add column if not exists network_next_retry_at timestamptz;

alter table public.session_segments drop constraint if exists session_segments_network_status_check;
alter table public.session_segments add constraint session_segments_network_status_check check (network_status in (
  'not_requested', 'pending', 'applied', 'verified', 'retryable_error',
  'revocation_pending', 'revocation_in_progress', 'revoked',
  'revocation_error', 'revocation_exhausted'
));

create unique index if not exists session_segments_activation_id_unique
  on public.session_segments (activation_id) where activation_id is not null;

do $$
begin
  if exists (
    select 1 from public.session_segments where status = 'active'
    group by bundle_id having count(*) > 1
  ) then
    raise exception 'multiple active segments exist for a bundle; reconcile before deployment';
  end if;
end $$;

create unique index if not exists one_active_segment_per_bundle
  on public.session_segments (bundle_id) where status = 'active';

create unique index if not exists one_open_network_segment_per_bundle
  on public.session_segments (bundle_id)
  where status = 'active' or network_status in ('pending', 'retryable_error', 'applied', 'verified');

create index if not exists session_segments_network_retry_idx
  on public.session_segments (network_status, network_next_retry_at)
  where network_status in ('retryable_error', 'revocation_pending', 'revocation_error');

create table if not exists public.network_reconciliation_alerts (
  id uuid primary key default gen_random_uuid(),
  segment_id uuid not null references public.session_segments(id) on delete cascade,
  alert_type text not null check (alert_type in ('revocation_exhausted')),
  details text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (segment_id, alert_type)
);
alter table public.network_reconciliation_alerts enable row level security;
revoke all on public.network_reconciliation_alerts from public, anon, authenticated;
grant all on public.network_reconciliation_alerts to service_role;

create or replace function public.create_activation_segment_atomic(
  p_user_id uuid, p_bundle_id uuid, p_ap_id uuid, p_activation_id uuid,
  p_mac_address text, p_ios_token text, p_network_username text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_segment public.session_segments%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_bundle_id::text, 0));
  select * into v_segment from public.session_segments where activation_id = p_activation_id;
  if found then
    if v_segment.user_id <> p_user_id or v_segment.bundle_id <> p_bundle_id then
      raise exception 'activation_id belongs to another command';
    end if;
    return jsonb_build_object('outcome', 'replay', 'segment_id', v_segment.id,
      'network_status', v_segment.network_status, 'network_username', v_segment.mikrotik_user_name);
  end if;
  select * into v_segment from public.session_segments
    where bundle_id = p_bundle_id
      and (status = 'active' or network_status in ('pending', 'retryable_error', 'applied', 'verified'))
    order by started_at desc limit 1;
  if found then
    return jsonb_build_object('outcome', 'active_conflict', 'segment_id', v_segment.id);
  end if;
  -- An activation attempt is not a paid session until RouterOS read-back is
  -- confirmed. start-segment changes status/started_at/scheduled_end together.
  insert into public.session_segments
    (bundle_id, ap_id, user_id, mac_address, ios_token, status, started_at,
     scheduled_end, time_used_minutes, mikrotik_user_name, activation_id,
     network_status, network_attempts)
  values (p_bundle_id, p_ap_id, p_user_id, p_mac_address, p_ios_token, 'error', now(),
    null, 0, p_network_username, p_activation_id, 'pending', 0)
  returning * into v_segment;
  return jsonb_build_object('outcome', 'created', 'segment_id', v_segment.id,
    'network_status', v_segment.network_status, 'network_username', v_segment.mikrotik_user_name);
end $$;
revoke all on function public.create_activation_segment_atomic(uuid,uuid,uuid,uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.create_activation_segment_atomic(uuid,uuid,uuid,uuid,text,text,text)
  to service_role;

create or replace function public.claim_network_reconciliation(p_limit integer default 50)
returns setof public.session_segments language plpgsql security definer set search_path = public as $$
begin
  update public.session_segments
    set status = 'expired', ended_at = scheduled_end,
        time_used_minutes = greatest(0, ceil(extract(epoch from (scheduled_end - started_at)) / 60)::integer),
        network_status = case when mikrotik_user_name is null then 'not_requested' else 'revocation_pending' end,
        network_next_retry_at = case when mikrotik_user_name is null then null else now() end
    where status = 'active' and scheduled_end is not null and scheduled_end <= now();
  return query
    with candidates as (
      select id from public.session_segments
      where network_status in ('revocation_pending', 'revocation_error', 'revocation_in_progress')
        and coalesce(network_next_retry_at, now()) <= now() and network_attempts < 8
      order by coalesce(network_next_retry_at, now()), id
      for update skip locked limit greatest(1, least(p_limit, 100))
    )
    update public.session_segments s set network_status = 'revocation_in_progress',
      network_attempts = s.network_attempts + 1,
      network_next_retry_at = now() + interval '5 minutes'
    from candidates c where s.id = c.id returning s.*;
end $$;
revoke all on function public.claim_network_reconciliation(integer) from public, anon, authenticated;
grant execute on function public.claim_network_reconciliation(integer) to service_role;
