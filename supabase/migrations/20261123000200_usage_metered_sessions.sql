-- Usage-metered sessions: paid time is consumed only while the device is
-- logged in to the K-Zone Hotspot, as counted by RouterOS itself.
--
-- RouterOS counts a Hotspot user's uptime only while it is logged in, logs it
-- out after the server idle-timeout without traffic or the keepalive-timeout
-- once the device left, and refuses it once limit-uptime is reached. The relay
-- reports that counter every heartbeat; these functions turn it into consumed
-- minutes, close the segment when the allotment is spent, and settle provider
-- earnings on every closing path.
--
-- Segments created before this migration keep metering = 'wall_clock' and the
-- previous behaviour.

alter table public.session_segments
  add column if not exists metering text not null default 'wall_clock',
  add column if not exists allotted_minutes integer,
  add column if not exists network_uptime_seconds integer not null default 0,
  add column if not exists network_online boolean not null default false,
  add column if not exists network_usage_seen_at timestamptz,
  add column if not exists paused_at timestamptz;

alter table public.session_segments drop constraint if exists session_segments_metering_check;
alter table public.session_segments add constraint session_segments_metering_check
  check (metering in ('wall_clock', 'router_uptime'));
alter table public.session_segments drop constraint if exists session_segments_allotted_minutes_check;
alter table public.session_segments add constraint session_segments_allotted_minutes_check
  check (allotted_minutes is null or allotted_minutes > 0);
alter table public.session_segments drop constraint if exists session_segments_uptime_check;
alter table public.session_segments add constraint session_segments_uptime_check
  check (network_uptime_seconds >= 0);

create index if not exists session_segments_metered_active_idx
  on public.session_segments (ap_id)
  where status = 'active' and metering = 'router_uptime';

-- Provider earnings for a closed segment. Same rule as the former end-segment
-- code (price x used/total, 20 % platform fee), now shared by every closing
-- path. Idempotent through the unique segment_id of the ledger.
create or replace function public.settle_segment_earnings(p_segment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_seg public.session_segments%rowtype;
  v_total integer;
  v_price bigint;
  v_provider uuid;
  v_ratio numeric;
  v_gross bigint;
  v_fee bigint;
  v_net bigint;
  v_ledger_id uuid;
begin
  select * into v_seg from public.session_segments where id = p_segment_id;
  if not found or v_seg.status not in ('ended', 'expired') or v_seg.ap_id is null then return; end if;
  select ub.total_minutes, b.price into v_total, v_price
    from public.user_bundles ub join public.bundles b on b.id = ub.plan_id
    where ub.id = v_seg.bundle_id;
  select provider_id into v_provider from public.access_points where id = v_seg.ap_id;
  if v_provider is null or v_price is null then return; end if;
  v_ratio := least(1, greatest(0, coalesce(v_seg.time_used_minutes, 0)::numeric / greatest(coalesce(v_total, 1), 1)));
  v_gross := round(v_price * v_ratio);
  v_fee := round(v_gross * 0.20);
  v_net := v_gross - v_fee;
  insert into public.provider_earnings_ledger
    (segment_id, bundle_id, ap_id, provider_id, time_used_minutes, plan_price_xaf,
     time_ratio, gross_xaf, platform_fee_xaf, net_xaf, allocated_at)
  values (v_seg.id, v_seg.bundle_id, v_seg.ap_id, v_provider, coalesce(v_seg.time_used_minutes, 0),
     v_price, round(v_ratio, 6), v_gross, v_fee, v_net, now())
  on conflict (segment_id) do nothing
  returning id into v_ledger_id;
  if v_ledger_id is not null and v_net <> 0 then
    insert into public.provider_wallets (provider_id, balance_xaf)
    values (v_provider, v_net)
    on conflict (provider_id) do update
      set balance_xaf = public.provider_wallets.balance_xaf + excluded.balance_xaf,
          updated_at = now();
  end if;
end $$;

create or replace function public.refresh_bundle_exhaustion(p_bundle_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.user_bundles ub set status = 'exhausted'
  where ub.id = p_bundle_id and ub.status = 'active'
    and ub.total_minutes <= (select coalesce(sum(s.time_used_minutes), 0)
                             from public.session_segments s where s.bundle_id = ub.id);
end $$;

-- Closes an open metered segment (allotment spent, or the bundle is being
-- activated on another K-Zone). Consumption is the last router-reported uptime.
-- The Hotspot account is revoked by reconcile-network.
create or replace function public.close_metered_segment(p_segment_id uuid, p_reason text)
returns public.session_segments language plpgsql security definer set search_path = public as $$
declare v_seg public.session_segments%rowtype;
begin
  update public.session_segments s set
    status = 'ended', ended_at = now(), network_online = false,
    time_used_minutes = least(coalesce(s.allotted_minutes, 2147483647),
                              ceil(s.network_uptime_seconds / 60.0)::integer),
    network_status = case when s.mikrotik_user_name is null then 'not_requested' else 'revocation_pending' end,
    network_next_retry_at = case when s.mikrotik_user_name is null then null else now() end,
    network_last_error = p_reason
  where s.id = p_segment_id and s.status = 'active' and s.metering = 'router_uptime'
  returning * into v_seg;
  if not found then
    select * into v_seg from public.session_segments where id = p_segment_id;
    return v_seg;
  end if;
  perform public.refresh_bundle_exhaustion(v_seg.bundle_id);
  perform public.settle_segment_earnings(v_seg.id);
  return v_seg;
end $$;

-- Heartbeat input from the relay for one access point:
--   p_usage = [{ "name": "k-…", "uptime_seconds": 754, "online": true }, …]
-- uptime_seconds is RouterOS' stored uptime plus the running session, so it
-- only grows; a lower value (late or reordered report) is ignored.
create or replace function public.record_hotspot_usage(p_ap_id uuid, p_usage jsonb)
returns table(updated integer, closed integer, missing integer)
language plpgsql security definer set search_path = public as $$
declare
  v_seg public.session_segments%rowtype;
  v_entry jsonb;
  v_uptime integer;
  v_online boolean;
  v_updated integer := 0;
  v_closed integer := 0;
  v_missing integer := 0;
begin
  if p_usage is null or jsonb_typeof(p_usage) <> 'array' then
    raise exception 'usage must be a JSON array' using errcode = '22023';
  end if;
  for v_seg in
    select * from public.session_segments
    where ap_id = p_ap_id and status = 'active' and metering = 'router_uptime'
      and network_status in ('applied', 'verified') and mikrotik_user_name is not null
    for update
  loop
    select e.value into v_entry from jsonb_array_elements(p_usage) as e(value)
      where e.value->>'name' = v_seg.mikrotik_user_name limit 1;
    if v_entry is null then
      -- Account absent from the router (reset, manual removal): no access is
      -- possible, so nothing is consumed. Surfaced for operators.
      update public.session_segments set network_online = false, network_usage_seen_at = now(),
        network_last_error = 'hotspot user missing on router'
      where id = v_seg.id;
      v_missing := v_missing + 1;
      continue;
    end if;
    v_uptime := greatest(v_seg.network_uptime_seconds, coalesce((v_entry->>'uptime_seconds')::integer, 0));
    v_online := coalesce((v_entry->>'online')::boolean, false);
    update public.session_segments set
      network_uptime_seconds = v_uptime,
      time_used_minutes = least(coalesce(allotted_minutes, 2147483647), ceil(v_uptime / 60.0)::integer),
      network_online = v_online,
      network_usage_seen_at = now(),
      paused_at = case when v_online then null else paused_at end,
      network_last_error = case when network_last_error = 'hotspot user missing on router' then null else network_last_error end
    where id = v_seg.id;
    v_updated := v_updated + 1;
    if v_seg.allotted_minutes is not null and v_uptime >= v_seg.allotted_minutes * 60 then
      perform public.close_metered_segment(v_seg.id, null);
      v_closed := v_closed + 1;
    end if;
  end loop;
  return query select v_updated, v_closed, v_missing;
end $$;

-- Expiry at scheduled_end now means: wall-clock end for legacy segments, end
-- of the bundle's validity for metered ones (whose consumption is kept as
-- measured). Every expired segment is settled; the expiry path used to skip
-- provider earnings entirely.
create or replace function public.claim_network_reconciliation(p_limit integer default 50)
returns setof public.session_segments language plpgsql security definer set search_path = public as $$
declare v_expired uuid;
begin
  for v_expired in
    update public.session_segments
      set status = 'expired', ended_at = scheduled_end, network_online = false,
          time_used_minutes = case when metering = 'router_uptime'
            then coalesce(time_used_minutes, 0)
            else greatest(0, ceil(extract(epoch from (scheduled_end - started_at)) / 60)::integer) end,
          network_status = case when mikrotik_user_name is null then 'not_requested' else 'revocation_pending' end,
          network_next_retry_at = case when mikrotik_user_name is null then null else now() end
      where status = 'active' and scheduled_end is not null and scheduled_end <= now()
      returning id
  loop
    perform public.settle_segment_earnings(v_expired);
  end loop;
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

revoke all on function public.settle_segment_earnings(uuid) from public, anon, authenticated;
revoke all on function public.refresh_bundle_exhaustion(uuid) from public, anon, authenticated;
revoke all on function public.close_metered_segment(uuid, text) from public, anon, authenticated;
revoke all on function public.record_hotspot_usage(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.claim_network_reconciliation(integer) from public, anon, authenticated;
grant execute on function public.settle_segment_earnings(uuid) to service_role;
grant execute on function public.refresh_bundle_exhaustion(uuid) to service_role;
grant execute on function public.close_metered_segment(uuid, text) to service_role;
grant execute on function public.record_hotspot_usage(uuid, jsonb) to service_role;
grant execute on function public.claim_network_reconciliation(integer) to service_role;
