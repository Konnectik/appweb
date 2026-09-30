-- GATED LOT AP-AVAILABILITY — NEVER PROMOTE before the relay health endpoint,
-- collector, dashboard compatibility and user behavior have passed staging.
-- Applying this migration intentionally turns the three demo-forced APs into
-- `unknown` until a real observation is recorded.

alter table public.access_points
  add column if not exists availability_status text not null default 'unknown',
  add column if not exists availability_checked_at timestamptz,
  add column if not exists availability_reason text,
  add column if not exists router_api_ok boolean,
  add column if not exists hotspot_ok boolean;

alter table public.access_points
  drop constraint if exists access_points_availability_status_check;
alter table public.access_points
  add constraint access_points_availability_status_check
  check (availability_status in ('online', 'offline', 'maintenance', 'unknown'));

alter table public.ap_health_log
  add column if not exists reason text,
  add column if not exists tunnel_recent boolean,
  add column if not exists router_api_ok boolean,
  add column if not exists hotspot_ok boolean,
  add column if not exists source text not null default 'unknown';

-- Remove the trigger that forges online/connected observations. It is removed
-- in the same transaction as the unknown backfill so stale demo state cannot
-- remain authoritative.
drop trigger if exists ap_freeze_demo on public.access_points;
drop function if exists public.freeze_ap_status_for_demo();

update public.access_points
set availability_status = case when status = 'maintenance' then 'maintenance' else 'unknown' end,
    availability_checked_at = null,
    availability_reason = case when status = 'maintenance'
      then 'administrative maintenance'
      else 'awaiting first authoritative health observation' end,
    router_api_ok = null,
    hotspot_ok = null,
    status = case when status = 'maintenance' then 'maintenance'::public.ap_status else 'offline'::public.ap_status end;

-- Only a trusted collector using service_role may record health. It persists
-- evidence and the compatibility status consumed by older clients atomically.
create or replace function public.record_ap_health(
  p_ap_id uuid,
  p_tunnel_last_seen timestamptz,
  p_router_api_ok boolean,
  p_hotspot_ok boolean,
  p_latency_ms integer default null,
  p_reason text default null,
  p_source text default 'relay-health'
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_ap public.access_points%rowtype;
  v_status text;
  v_reason text;
  v_tunnel_recent boolean;
begin
  select * into v_ap from public.access_points where id = p_ap_id for update;
  if not found then raise exception 'access point not found'; end if;

  v_tunnel_recent := p_tunnel_last_seen is not null
    and p_tunnel_last_seen >= now() - interval '180 seconds'
    and p_tunnel_last_seen <= now() + interval '5 seconds';

  -- Legacy status remains the temporary administrative maintenance control for
  -- dashboard compatibility. Setting it back to offline clears maintenance;
  -- the next probe then derives availability from real evidence.
  if v_ap.status = 'maintenance' then
    v_status := 'maintenance';
    v_reason := 'administrative maintenance';
  elsif not v_tunnel_recent then
    v_status := case when p_tunnel_last_seen is null then 'unknown' else 'offline' end;
    v_reason := coalesce(p_reason, 'WireGuard tunnel is not recent');
  elsif p_router_api_ok is not true then
    v_status := case when p_router_api_ok is false then 'offline' else 'unknown' end;
    v_reason := coalesce(p_reason, 'RouterOS API check failed');
  elsif p_hotspot_ok is not true then
    v_status := case when p_hotspot_ok is false then 'offline' else 'unknown' end;
    v_reason := coalesce(p_reason, 'RouterOS Hotspot check failed');
  else
    v_status := 'online';
    v_reason := coalesce(p_reason, 'fresh tunnel, RouterOS API and Hotspot checks passed');
  end if;

  insert into public.ap_health_log
    (ap_id, latency_ms, status, checked_at, reason, tunnel_recent, router_api_ok, hotspot_ok, source)
  values
    (p_ap_id, p_latency_ms,
     case when v_status = 'online' then 'ok'::public.ap_health_status
          when v_status = 'offline' then 'down'::public.ap_health_status
          else 'degraded'::public.ap_health_status end,
     now(), v_reason, v_tunnel_recent, p_router_api_ok, p_hotspot_ok, p_source);

  update public.access_points
  set availability_status = v_status,
      availability_checked_at = now(),
      availability_reason = v_reason,
      router_api_ok = p_router_api_ok,
      hotspot_ok = p_hotspot_ok,
      tunnel_last_seen = p_tunnel_last_seen,
      tunnel_status = case when v_tunnel_recent then 'connected' else 'disconnected' end,
      status = case when v_status = 'online' then 'online'::public.ap_status
                    when v_status = 'maintenance' then 'maintenance'::public.ap_status
                    else 'offline'::public.ap_status end
  where id = p_ap_id;

  return jsonb_build_object('ap_id', p_ap_id, 'availability_status', v_status,
    'checked_at', now(), 'reason', v_reason);
end $$;

revoke all on function public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)
  from public, anon, authenticated;
grant execute on function public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)
  to service_role;

create index if not exists access_points_availability_checked_idx
  on public.access_points (availability_status, availability_checked_at);
create index if not exists ap_health_log_ap_checked_idx
  on public.ap_health_log (ap_id, checked_at desc);

-- The existing table RLS only exposes rows whose legacy status is online.
-- Keep that restrictive policy because access_points also contains router and
-- WireGuard material; expose the map catalogue through a column-safe RPC.
create or replace function public.list_access_points_catalog()
returns table (
  id uuid,
  provider_id uuid,
  zone_label text,
  location text,
  latitude double precision,
  longitude double precision,
  ssid text,
  propagation_radius_m integer,
  status public.ap_status,
  avg_rating numeric,
  availability_status text,
  availability_checked_at timestamptz,
  availability_reason text,
  router_api_ok boolean,
  hotspot_ok boolean,
  tunnel_last_seen timestamptz
)
language sql stable security definer set search_path = public
as $$
  select ap.id, ap.provider_id, ap.zone_label, ap.location, ap.latitude,
    ap.longitude, ap.ssid, ap.propagation_radius_m, ap.status, ap.avg_rating,
    ap.availability_status, ap.availability_checked_at,
    ap.availability_reason, ap.router_api_ok, ap.hotspot_ok,
    ap.tunnel_last_seen
  from public.access_points ap
  order by ap.zone_label;
$$;

revoke all on function public.list_access_points_catalog() from public, anon;
grant execute on function public.list_access_points_catalog() to authenticated;
