-- Private storage for database backups sent by "Back up now".
-- Run after setup.sql: SQL Editor > paste > Run. It is safe to run again.
-- Only the shop role can see, upload, download or delete these files.

insert into storage.buckets (id, name, public) values ('pos-backups', 'pos-backups', false)
on conflict (id) do update set public = false;

drop policy if exists pos_backups_shop on storage.objects;
create policy pos_backups_shop on storage.objects for all to authenticated
  using (bucket_id = 'pos-backups' and public.pos_role() = 'shop')
  with check (bucket_id = 'pos-backups' and public.pos_role() = 'shop');
