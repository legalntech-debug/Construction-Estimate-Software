-- =====================================================================================================
-- supabase_case_inputs.sql  — remembers the INPUT-FORM choices of a case (e.g. remaining-work items per floor,
-- extension floor modes) so a reopened case shows exactly what the user selected. Run once (safe to repeat).
-- =====================================================================================================
create table if not exists public.case_input_snapshots (
  ref_no     text primary key,
  user_id    uuid not null,
  service    text,
  payload    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.case_input_snapshots enable row level security;

drop policy if exists cis_select on public.case_input_snapshots;
create policy cis_select on public.case_input_snapshots for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.profiles p where p.id::text = auth.uid()::text and lower(coalesce(p.role,'')) = 'admin'));
drop policy if exists cis_insert on public.case_input_snapshots;
create policy cis_insert on public.case_input_snapshots for insert to authenticated with check (user_id = auth.uid());
drop policy if exists cis_update on public.case_input_snapshots;
create policy cis_update on public.case_input_snapshots for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on public.case_input_snapshots to authenticated;
notify pgrst, 'reload schema';
