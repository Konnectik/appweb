begin;

create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

select pg_temp.assert_true(
  has_table_privilege('authenticated', 'public.router_provisioning_interventions', 'SELECT'),
  'authenticated operators need RLS-filtered read access'
);

select pg_temp.assert_true(
  not has_table_privilege('authenticated', 'public.router_provisioning_interventions', 'INSERT')
  and not has_table_privilege('authenticated', 'public.router_provisioning_interventions', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.router_provisioning_interventions', 'DELETE'),
  'authenticated operators must not mutate interventions'
);

select pg_temp.assert_true(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'router_provisioning_interventions'
      and policyname = 'Admins view router provisioning interventions'
      and cmd = 'SELECT'
  ),
  'admin visibility policy must exist'
);

select pg_temp.assert_true(
  exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'router_provisioning_interventions'
      and policyname = 'Providers view own router provisioning interventions'
      and cmd = 'SELECT'
  ),
  'provider visibility policy must exist'
);

rollback;
