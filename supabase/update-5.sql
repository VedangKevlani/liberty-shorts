-- Liberty Shorts, update 5: smaller shelf videos, and renaming shelves and subjects.
-- Run once, after update-4.sql (SQL Editor > New query > paste > Run). Safe to run again.
--
-- Smaller videos: a GitHub job (.github/workflows/shrink.yml, every 30 minutes) re-encodes each shelf video that
-- hasn't been shrunk yet with x264 (about 60% smaller, looks the same), uploads the new file, switches the video to
-- it, then deletes the old copy. It signs in as a "robot" account that can do only that:
--   - list videos not yet shrunk, and mark one as done
--   - upload an MP4 into videos/, and switch a video to a file that is really there
--   - delete an MP4 in videos/ that no video uses any more
-- It can't add, change or remove shelves, subjects, requests, accounts, or any file a video is using.
-- Setting it up: see README, "Smaller videos".

-- ================================================================ which videos are already shrunk
alter table videos add column if not exists optimized boolean not null default false;

-- ================================================================ the robot role
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('pending', 'teacher', 'super', 'removed', 'robot'));

create or replace function is_robot() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'robot', false);
$$;
revoke execute on function is_robot() from public;
grant execute on function is_robot() to authenticated;

/** Videos still to shrink, oldest first. */
create or replace function videos_to_shrink() returns table (id uuid, file text, bytes int, seconds int)
language sql stable security definer set search_path = public as $$
  select v.id, v.file, v.bytes, v.seconds from videos v
  where is_robot() and not v.optimized and v.file is not null order by v.created_at limit 50;
$$;
revoke execute on function videos_to_shrink() from public, anon;
grant execute on function videos_to_shrink() to authenticated;

/** Switch a video to its smaller file (which must already be uploaded). Returns the old file's path. */
create or replace function swap_video_file(vid uuid, new_file text, new_bytes int) returns text
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if not is_robot() then raise exception 'Only the video robot can do this.'; end if;
  if new_file !~ '^videos/[a-z0-9-]+\.mp4$' then raise exception 'Not a video path: %', new_file; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'shelf' and name = new_file) then
    raise exception 'The new file isn''t uploaded: %', new_file; end if;
  if new_bytes is null or new_bytes < 1 or new_bytes > 52428800 then raise exception 'Bad size.'; end if;
  select file into old from videos where id = vid for update;
  if not found then raise exception 'That video isn''t there any more.'; end if;
  update videos set file = new_file, bytes = new_bytes, optimized = true where id = vid;
  return old;
end $$;
revoke execute on function swap_video_file(uuid, text, int) from public, anon;
grant execute on function swap_video_file(uuid, text, int) to authenticated;

/** A video that didn't get smaller (or can't be read): leave its file, and don't try again. */
create or replace function mark_video_optimized(vid uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_robot() then raise exception 'Only the video robot can do this.'; end if;
  update videos set optimized = true where id = vid;
end $$;
revoke execute on function mark_video_optimized(uuid) from public, anon;
grant execute on function mark_video_optimized(uuid) to authenticated;

-- the robot's files: add MP4s to videos/, and delete MP4s in videos/ that no video uses (hidden videos included,
-- so the check runs with full sight of the table)
create or replace function video_file_in_use(path text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from videos where file = path or thumb = path);
$$;
revoke execute on function video_file_in_use(text) from public, anon;
grant execute on function video_file_in_use(text) to authenticated;

-- a teacher removing a video deletes its files after the video row is gone; a shrunk file belongs to the robot, so
-- teachers may delete any shelf file that no video uses (it can only be left over)
drop policy if exists "teachers remove unused files" on storage.objects;
create policy "teachers remove unused files" on storage.objects for delete to authenticated
  using (is_teacher() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$')
         and not public.video_file_in_use(name));

drop policy if exists "robot adds videos" on storage.objects;
create policy "robot adds videos" on storage.objects for insert to authenticated
  with check (is_robot() and bucket_id = 'shelf' and name ~ '^videos/[a-z0-9-]+\.mp4$');
drop policy if exists "robot removes unused videos" on storage.objects;
create policy "robot removes unused videos" on storage.objects for delete to authenticated
  using (is_robot() and bucket_id = 'shelf' and name ~ '^videos/[a-z0-9-]+\.mp4$'
         and not public.video_file_in_use(name));

-- ================================================================ renaming shelves and subjects
-- who may: the site owner, or the teacher who made the shelf (for a subject, the teacher who made the subject or its shelf)
create or replace function rename_shelf(sid text, new_name text, new_description text) returns void
language plpgsql security definer set search_path = public as $$
declare s shelves;
begin
  select * into s from shelves where id = sid;
  if not found then raise exception 'That shelf isn''t there any more.'; end if;
  if not (is_super() or (is_teacher() and s.created_by = auth.uid())) then
    raise exception 'Only the teacher who made this shelf, or the site owner, can rename it.'; end if;
  if char_length(trim(new_name)) not between 2 and 60 then raise exception 'A shelf name needs 2 to 60 characters.'; end if;
  if char_length(coalesce(new_description, '')) > 200 then raise exception 'Keep the description to 200 characters.'; end if;
  update shelves set name = trim(new_name), description = nullif(trim(coalesce(new_description, '')), '') where id = sid;
end $$;
revoke execute on function rename_shelf(text, text, text) from public, anon;
grant execute on function rename_shelf(text, text, text) to authenticated;

create or replace function rename_subject(subid uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
declare su subjects; sh shelves;
begin
  select * into su from subjects where id = subid;
  if not found then raise exception 'That subject isn''t there any more.'; end if;
  select * into sh from shelves where id = su.shelf_id;
  if not (is_super() or (is_teacher() and (su.created_by = auth.uid() or sh.created_by = auth.uid()))) then
    raise exception 'Only the teacher who made this subject or its shelf, or the site owner, can rename it.'; end if;
  if char_length(trim(new_name)) not between 2 and 60 then raise exception 'A subject name needs 2 to 60 characters.'; end if;
  if exists (select 1 from subjects where shelf_id = su.shelf_id and id <> subid and lower(name) = lower(trim(new_name))) then
    raise exception 'That subject is already on this shelf.'; end if;
  update subjects set name = trim(new_name) where id = subid;
end $$;
revoke execute on function rename_subject(uuid, text) from public, anon;
grant execute on function rename_subject(uuid, text) to authenticated;
