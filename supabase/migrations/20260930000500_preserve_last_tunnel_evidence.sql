-- Preserve the last known handshake across relay/VPS restarts. A missing
-- in-memory WireGuard timestamp is absence of new evidence, not proof that no
-- handshake ever occurred. Stale preserved evidence remains non-online.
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
  v_effective_last_seen timestamptz;
begin
  select * into v_ap from public.access_points where id = p_ap_id for update;
  if not found then raise exception 'access point not found'; end if;

  v_effective_last_seen := coalesce(p_tunnel_last_seen, v_ap.tunnel_last_seen);
  v_tunnel_recent := v_effective_last_seen is not null
    and v_effective_last_seen >= now() - interval '180 seconds'
    and v_effective_last_seen <= now() + interval '5 seconds';

  if v_ap.status = 'maintenance' then
    v_status := 'maintenance';
    v_reason := 'administrative maintenance';
  elsif not v_tunnel_recent then
    v_status := case when v_effective_last_seen is null then 'unknown' else 'offline' end;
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
      tunnel_last_seen = v_effective_last_seen,
      tunnel_status = case when v_tunnel_recent then 'connected' else 'disconnected' end,
      status = case when v_status = 'online' then 'online'::public.ap_status
                    when v_status = 'maintenance' then 'maintenance'::public.ap_status
                    else 'offline'::public.ap_status end
  where id = p_ap_id;

  return jsonb_build_object('ap_id', p_ap_id, 'availability_status', v_status,
    'checked_at', now(), 'last_tunnel_evidence_at', v_effective_last_seen,
    'reason', v_reason);
end $$;

revoke all on function public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)
  from public, anon, authenticated;
grant execute on function public.record_ap_health(uuid,timestamptz,boolean,boolean,integer,text,text)
  to service_role;
