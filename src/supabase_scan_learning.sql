-- =====================================================================================================
-- supabase_scan_learning.sql — "Scanner learns from corrections"
-- Run ONCE in Supabase -> SQL Editor (safe to run again).
--
--   scan_feedback      one row per scan the user CONFIRMED with the consent box ticked:
--                      the field values the scanner proposed vs the values the user finally used.
--                      No document, image, raw text, Aadhaar or PAN is stored.
--   get_scan_learning  returns spelling fixes (wrong word -> right word) that were made at least twice;
--                      the scanner applies them to every later scan.
--   scan_is_admin      used by the admin "Scan accuracy" page.
-- =====================================================================================================
create table if not exists public.scan_feedback (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null,
  created_at    timestamptz not null default now(),
  doc_type      text,
  source        text check (source in ('AI', 'OFFLINE')),
  fields        jsonb not null default '{}'::jsonb,
  changed_count int  not null default 0,
  total_count   int  not null default 0,
  words         jsonb not null default '[]'::jsonb check (jsonb_typeof(words) = 'array' and jsonb_array_length(words) <= 40),
  app_version   text
);
create index if not exists scan_feedback_created_idx on public.scan_feedback (created_at desc);

create or replace function public.scan_is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles p where p.id::text = auth.uid()::text and lower(coalesce(p.role, '')) = 'admin')
       or exists (select 1 from auth.users u where u.id::text = auth.uid()::text and u.email = 'legalntech@gmail.com') $$;

create or replace function public.get_scan_learning()
returns table (wrong text, right text, n bigint, users bigint)
language sql stable security definer set search_path = public as
$$
  select upper(w ->> 0) as wrong, upper(w ->> 1) as right, count(*) as n, count(distinct f.user_id) as users
  from public.scan_feedback f, jsonb_array_elements(f.words) w
  where jsonb_typeof(w) = 'array' and length(w ->> 0) between 3 and 30 and length(w ->> 1) between 3 and 30
  group by 1, 2
  having count(*) >= 2
  order by n desc
  limit 500
$$;

alter table public.scan_feedback enable row level security;
drop policy if exists scan_feedback_insert_own on public.scan_feedback;
create policy scan_feedback_insert_own on public.scan_feedback for insert to authenticated with check (user_id = auth.uid());
drop policy if exists scan_feedback_select_admin on public.scan_feedback;
create policy scan_feedback_select_admin on public.scan_feedback for select to authenticated using (public.scan_is_admin());

revoke all on public.scan_feedback from anon, authenticated;
grant insert on public.scan_feedback to authenticated;
grant select on public.scan_feedback to authenticated;   -- rows are only visible to admins (policy above)
revoke all on function public.get_scan_learning() from public, anon;
revoke all on function public.scan_is_admin()     from public, anon;
grant execute on function public.get_scan_learning() to authenticated;
grant execute on function public.scan_is_admin()     to authenticated;

notify pgrst, 'reload schema';
