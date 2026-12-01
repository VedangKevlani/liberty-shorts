-- Liberty Shorts, update 7: each video's lesson is saved beside it. Run once, after update-6.sql (SQL Editor > New
-- query > paste > Run). Safe to run again.
--
-- When a teacher adds a video to a shelf, a small lessons/<name>.json (a few KB) is uploaded with it: the key words
-- and their meanings, the steps, the closing question and answer, every sentence with its time in the video, and the
-- form it was made from. The shelf uses it for the quick check after each video, and the teacher who made the video
-- can reopen it in the studio ("Edit") to fix a typo instead of typing the lesson again.
-- It holds only the lesson's own words (all safety-checked), never anything about students.
-- Videos added before this update have no lesson file; they play as before, without a quick check.

-- the bucket also takes JSON files
update storage.buckets set allowed_mime_types = array['video/mp4', 'image/jpeg', 'application/json'] where id = 'shelf';

alter table videos add column if not exists lesson text check (lesson ~ '^lessons/[a-z0-9-]+\.json$');

-- teachers upload lesson files as well as videos and thumbnails
drop policy if exists "teachers add files" on storage.objects;
create policy "teachers add files" on storage.objects for insert to authenticated
  with check (is_teacher() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$'
              or name ~ '^lessons/[a-z0-9-]+\.json$'));

-- a lesson file counts as in use while its video is there
create or replace function video_file_in_use(path text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from videos where file = path or thumb = path or lesson = path);
$$;
revoke execute on function video_file_in_use(text) from public, anon;
grant execute on function video_file_in_use(text) to authenticated;

create or replace function shelf_files_in_use() returns table (path text) language sql stable security definer set search_path = public as $$
  select file from videos where is_robot() and file is not null
  union select thumb from videos where is_robot() and thumb is not null
  union select lesson from videos where is_robot() and lesson is not null;
$$;
revoke execute on function shelf_files_in_use() from public, anon;
grant execute on function shelf_files_in_use() to authenticated;

-- unused lesson files can be deleted the same way as unused videos and thumbnails
drop policy if exists "teachers remove unused files" on storage.objects;
create policy "teachers remove unused files" on storage.objects for delete to authenticated
  using (is_teacher() and bucket_id = 'shelf'
         and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$' or name ~ '^lessons/[a-z0-9-]+\.json$')
         and not public.video_file_in_use(name));
drop policy if exists "robot removes unused videos" on storage.objects;
create policy "robot removes unused videos" on storage.objects for delete to authenticated
  using (is_robot() and bucket_id = 'shelf'
         and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$' or name ~ '^lessons/[a-z0-9-]+\.json$')
         and not public.video_file_in_use(name));

-- removing a video hands back its lesson file too, for the page to delete with the others
create or replace function remove_video(vid uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v videos;
begin
  select * into v from videos where id = vid;
  if not found then raise exception 'That video isn''t there any more.'; end if;
  if v.created_by is null or v.created_by <> auth.uid() then raise exception 'Only the teacher who added a video can remove it.'; end if;
  delete from videos where id = vid;
  return jsonb_build_object('file', v.file, 'thumb', v.thumb, 'lesson', v.lesson);
end $$;
revoke execute on function remove_video(uuid) from public, anon;
grant execute on function remove_video(uuid) to authenticated;
