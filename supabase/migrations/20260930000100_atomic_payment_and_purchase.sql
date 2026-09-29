-- Lot 1/2: atomic wallet credit and bundle purchase.
-- This migration is intentionally additive; it does not rewrite the cloud snapshot.

alter table public.wallet_transactions
  add column if not exists provider_request_status text,
  add column if not exists provider_error text,
  add column if not exists provider_updated_at timestamptz;

alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_provider_request_status_check;

alter table public.wallet_transactions
  add constraint wallet_transactions_provider_request_status_check
  check (provider_request_status is null or provider_request_status in
    ('created', 'submitted', 'unknown', 'failed', 'confirmed'));

-- Abort safely if historical duplicates must be reconciled before uniqueness can
-- be enforced. Silently choosing one payment would be unsafe.
do $$
begin
  if exists (
    select 1 from public.wallet_transactions
    where aggregator_ref is not null
    group by aggregator_ref having count(*) > 1
  ) then
    raise exception 'duplicate wallet_transactions.aggregator_ref values require reconciliation';
  end if;
end $$;

create unique index if not exists wallet_transactions_aggregator_ref_unique
  on public.wallet_transactions (aggregator_ref)
  where aggregator_ref is not null;

create or replace function public.confirm_recharge_atomic(
  p_aggregator_ref text,
  p_reference text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.wallet_transactions%rowtype;
  v_balance bigint;
begin
  select * into v_tx
  from public.wallet_transactions
  where type = 'recharge'
    and (
      (p_aggregator_ref is not null and aggregator_ref = p_aggregator_ref)
      or (p_reference is not null and reference = p_reference)
    )
  order by created_at
  limit 1
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_tx.status = 'confirmed' then
    select wallet_balance_xaf into v_balance from public.profiles where id = v_tx.user_id;
    return jsonb_build_object('outcome', 'already_confirmed', 'transaction_id', v_tx.id,
      'balance_xaf', v_balance);
  end if;

  if v_tx.status <> 'pending' then
    return jsonb_build_object('outcome', 'terminal', 'transaction_id', v_tx.id,
      'status', v_tx.status);
  end if;

  update public.profiles
  set wallet_balance_xaf = wallet_balance_xaf + v_tx.net_xaf
  where id = v_tx.user_id
  returning wallet_balance_xaf into v_balance;

  if not found then
    raise exception 'profile not found for recharge transaction %', v_tx.id;
  end if;

  update public.wallet_transactions
  set status = 'confirmed', provider_request_status = 'confirmed',
      provider_updated_at = now(), provider_error = null
  where id = v_tx.id;

  return jsonb_build_object('outcome', 'credited', 'transaction_id', v_tx.id,
    'balance_xaf', v_balance, 'credited_xaf', v_tx.net_xaf);
end;
$$;

revoke all on function public.confirm_recharge_atomic(text, text) from public, anon, authenticated;
grant execute on function public.confirm_recharge_atomic(text, text) to service_role;

-- Links a provider response without racing a callback that may already have
-- confirmed the transaction. A late reject can never downgrade a confirmation.
create or replace function public.link_recharge_provider_response(
  p_transaction_id uuid, p_aggregator_ref text, p_accepted boolean, p_error text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tx public.wallet_transactions%rowtype;
begin
  select * into v_tx from public.wallet_transactions where id = p_transaction_id for update;
  if not found or v_tx.type <> 'recharge' then raise exception 'recharge transaction not found'; end if;
  update public.wallet_transactions set
    aggregator_ref = coalesce(p_aggregator_ref, aggregator_ref),
    status = case when status = 'confirmed' then status
                  when p_accepted then status else 'failed'::public.wallet_tx_status end,
    provider_request_status = case when status = 'confirmed' then 'confirmed'
                                   when p_accepted then 'submitted' else 'failed' end,
    provider_error = case when status = 'confirmed' or p_accepted then null else p_error end,
    provider_updated_at = now()
  where id = p_transaction_id
  returning * into v_tx;
  return jsonb_build_object('transaction_id', v_tx.id, 'status', v_tx.status,
    'provider_request_status', v_tx.provider_request_status,
    'already_confirmed', v_tx.status = 'confirmed');
end $$;
revoke all on function public.link_recharge_provider_response(uuid,text,boolean,text)
  from public, anon, authenticated;
grant execute on function public.link_recharge_provider_response(uuid,text,boolean,text) to service_role;

create or replace function public.purchase_bundle_atomic(
  p_user_id uuid,
  p_plan_id uuid,
  p_idempotency_key text,
  p_reference text,
  p_expires_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing uuid;
  v_plan public.bundles%rowtype;
  v_balance bigint;
  v_bundle_id uuid;
  v_total_minutes integer;
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'stable idempotency key is required';
  end if;

  -- Serializes purchases per user and makes balance checks race-safe.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select id into v_existing from public.user_bundles
  where idempotency_key = p_idempotency_key;
  if found then
    select wallet_balance_xaf into v_balance from public.profiles where id = p_user_id;
    return jsonb_build_object('outcome', 'already_purchased', 'bundle_id', v_existing,
      'new_balance_xaf', v_balance);
  end if;

  select * into v_plan from public.bundles where id = p_plan_id and coalesce(is_active, true);
  if not found then raise exception 'plan not found or inactive'; end if;

  select wallet_balance_xaf into v_balance from public.profiles
  where id = p_user_id for update;
  if not found then raise exception 'profile not found'; end if;
  if v_balance < coalesce(v_plan.price, 0) then raise exception 'insufficient wallet balance'; end if;

  v_total_minutes := case lower(coalesce(v_plan.duration_unit, 'minutes'))
    when 'hour' then v_plan.duration * 60 when 'hours' then v_plan.duration * 60
    when 'h' then v_plan.duration * 60
    when 'day' then v_plan.duration * 1440 when 'days' then v_plan.duration * 1440
    when 'd' then v_plan.duration * 1440
    when 'week' then v_plan.duration * 10080 when 'weeks' then v_plan.duration * 10080
    when 'month' then v_plan.duration * 43200 when 'months' then v_plan.duration * 43200
    else v_plan.duration end;

  update public.profiles set wallet_balance_xaf = wallet_balance_xaf - coalesce(v_plan.price, 0)
  where id = p_user_id returning wallet_balance_xaf into v_balance;

  insert into public.wallet_transactions
    (user_id, type, amount_xaf, fee_xaf, net_xaf, reference, status)
  values
    (p_user_id, 'debit', coalesce(v_plan.price, 0), 0, coalesce(v_plan.price, 0),
     p_reference, 'confirmed');

  insert into public.user_bundles
    (user_id, plan_id, session_type, total_minutes, status, expires_at, idempotency_key)
  values
    (p_user_id, p_plan_id, coalesce(v_plan.session_type, 'paid'), v_total_minutes,
     'active', p_expires_at, p_idempotency_key)
  returning id into v_bundle_id;

  return jsonb_build_object('outcome', 'purchased', 'bundle_id', v_bundle_id,
    'new_balance_xaf', v_balance);
end;
$$;

revoke all on function public.purchase_bundle_atomic(uuid, uuid, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.purchase_bundle_atomic(uuid, uuid, text, text, timestamptz)
  to service_role;
