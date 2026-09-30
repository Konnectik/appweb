-- SECURITY PRIORITY — public Auth metadata is not authority for role assignment.
-- Promote only after confirming the provider onboarding/admin invitation flow.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.email, '')
  );

  -- Every public signup starts as an end user. Only the existing admin role
  -- policies or a future signed invitation RPC may grant owner/admin.
  insert into public.user_roles (user_id, role) values (new.id, 'user');
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
