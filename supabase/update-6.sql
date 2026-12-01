-- Liberty Shorts, update 6: deleting shelf files works. Run once, after update-5.sql (SQL Editor > New query > paste
-- > Run). Safe to run again.
--
-- Supabase Storage needs permission to SEE a file before it lets anyone delete it. Without that, a delete quietly does
-- nothing: the video shrinker kept the originals, and a teacher's Remove left the video's files behind. The bucket is
-- public (anyone can already download its files), so letting signed-in accounts see its file list reveals nothing new.

drop policy if exists "signed-in see shelf files" on storage.objects;
create policy "signed-in see shelf files" on storage.objects for select to authenticated using (bucket_id = 'shelf');

/** Every file a video uses (hidden videos too), for the shrinker's tidy-up. */
create or replace function shelf_files_in_use() returns table (path text) language sql stable security definer set search_path = public as $$
  select file from videos where is_robot() and file is not null
  union select thumb from videos where is_robot() and thumb is not null;
$$;
revoke execute on function shelf_files_in_use() from public, anon;
grant execute on function shelf_files_in_use() to authenticated;

-- the robot may also tidy up thumbnails no video uses (left behind by Remove)
drop policy if exists "robot removes unused videos" on storage.objects;
create policy "robot removes unused videos" on storage.objects for delete to authenticated
  using (is_robot() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$')
         and not public.video_file_in_use(name));
