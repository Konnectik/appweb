-- Operator visibility for the non-destructive provisioning intervention queue.
-- Mutations remain service-role only; admins may see all rows and providers may
-- see only rows attached to their own access points.

grant select on table public.router_provisioning_interventions to authenticated;

drop policy if exists "Admins view router provisioning interventions"
  on public.router_provisioning_interventions;
create policy "Admins view router provisioning interventions"
  on public.router_provisioning_interventions for select to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role));

drop policy if exists "Providers view own router provisioning interventions"
  on public.router_provisioning_interventions;
create policy "Providers view own router provisioning interventions"
  on public.router_provisioning_interventions for select to authenticated
  using (
    ap_id in (
      select ap.id
      from public.access_points ap
      join public.providers p on p.id = ap.provider_id
      where p.user_id = auth.uid()
    )
  );

revoke insert, update, delete, truncate, references, trigger
  on table public.router_provisioning_interventions from authenticated;
