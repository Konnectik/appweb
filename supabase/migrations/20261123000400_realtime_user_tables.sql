-- The PWA subscribes to changes on the user's own sessions, bundles, wallet
-- transactions, notifications and gift credits, but none of these tables was
-- in the supabase_realtime publication: no event was ever delivered, and the
-- app only caught up on a manual reload (session end, pause, usage, credit).
--
-- Realtime postgres_changes applies each table's RLS to every subscriber, so a
-- user only receives their own rows (all five tables have user_id = auth.uid()
-- SELECT policies).

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'publication supabase_realtime is missing';
  end if;
  foreach t in array array['session_segments', 'user_bundles', 'wallet_transactions', 'notifications', 'gift_credits']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
