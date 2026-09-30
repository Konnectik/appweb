-- Run after 20260930000400_lock_public_owner_signup.sql. Synthetic rows roll back.
begin;
-- Identifiers are synthetic; the harness always rolls back.
create or replace function pg_temp.assert_true(value boolean, message text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception 'assertion failed: %', message; end if;
end $$;

-- An existing owner must survive the trigger replacement.
set local session_replication_role = replica;
insert into auth.users (id, email, raw_user_meta_data)
values ('30000000-0000-0000-0000-000000000010', 'existing-owner@example.invalid', '{}'::jsonb);
insert into public.user_roles (user_id, role)
values ('30000000-0000-0000-0000-000000000010', 'owner');
set local session_replication_role = origin;

-- Browser-controlled metadata must never be an authority.
insert into auth.users (id, email, raw_user_meta_data)
values (
  '30000000-0000-0000-0000-000000000011',
  'hostile-after@example.invalid',
  '{"full_name":"Synthetic","signup_source":"platform","role":"owner"}'::jsonb
);

select pg_temp.assert_true(
  (select role = 'user' from public.user_roles
   where user_id = '30000000-0000-0000-0000-000000000011'),
  'hostile public signup must receive user'
);
select pg_temp.assert_true(
  not exists (select 1 from public.providers
    where user_id = '30000000-0000-0000-0000-000000000011'),
  'hostile public signup must not create a provider'
);
select pg_temp.assert_true(
  (select role = 'owner' from public.user_roles
   where user_id = '30000000-0000-0000-0000-000000000010'),
  'existing owners must be preserved'
);
select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE'),
  'public roles must not execute handle_new_user directly'
);
rollback;
