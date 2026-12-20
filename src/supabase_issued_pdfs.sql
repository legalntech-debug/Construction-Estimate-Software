-- Run once in Supabase SQL Editor (safe to repeat).
-- Private bucket that keeps the exact PDF of every issued estimate/plan/certificate for the verification portal.
insert into storage.buckets (id, name, public) values ('issued-pdfs', 'issued-pdfs', false)
on conflict (id) do nothing;

drop policy if exists issued_pdfs_insert on storage.objects;
create policy issued_pdfs_insert on storage.objects for insert to authenticated with check (bucket_id = 'issued-pdfs');
drop policy if exists issued_pdfs_update on storage.objects;
create policy issued_pdfs_update on storage.objects for update to authenticated using (bucket_id = 'issued-pdfs') with check (bucket_id = 'issued-pdfs');
-- the public verification portal (not logged in) must be able to READ for view-only display
drop policy if exists issued_pdfs_read on storage.objects;
create policy issued_pdfs_read on storage.objects for select to anon, authenticated using (bucket_id = 'issued-pdfs');
