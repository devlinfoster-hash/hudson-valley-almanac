create policy "admin reads advertise inquiries" on public.advertise_inquiries
  for select to authenticated using (public.is_admin());
create policy "admin updates advertise inquiries" on public.advertise_inquiries
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, update on public.advertise_inquiries to authenticated;