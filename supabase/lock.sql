-- Liberty Shorts: the teacher lock. Run once, after setup.sql (SQL Editor > New query > paste > Run).
-- Running it again is safe.
--
-- After this, only signed-in teachers on the teachers list can add shelves, subjects and videos, upload video files,
-- or mark a request as made. Everyone (students included) can still watch, ask for a video and press "Me too".
--
-- To add a teacher:
--   1. Authentication > Users > Add user > Create new user: their email and a password, with "Auto Confirm User" ticked.
--   2. Here in the SQL Editor:   insert into teachers (email) values ('their.email@example.com');   (lower case)
-- To remove one: delete their user in Authentication > Users, and  delete from teachers where email = '…';
-- Recommended: Authentication > Sign In / Providers > turn off "Allow new users to sign up". (The teachers list
-- already keeps strangers out, but there's no reason to let anyone make an account.)

create table if not exists teachers (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
-- row-level security on, with no policies: the list can't be read or changed through the public API at all
alter table teachers enable row level security;

-- is the person making this request a signed-in teacher on the list?
create or replace function is_teacher() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from teachers where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke execute on function is_teacher() from public;
grant execute on function is_teacher() to anon, authenticated;

-- ---------------------------------------------------------------- adding things: teachers only
drop policy if exists "add" on shelves;          drop policy if exists "teachers add" on shelves;
create policy "teachers add" on shelves for insert to authenticated with check (is_teacher() and not hidden and sort = 100);

drop policy if exists "add" on subjects;         drop policy if exists "teachers add" on subjects;
create policy "teachers add" on subjects for insert to authenticated with check (is_teacher() and not hidden and sort = 100);

drop policy if exists "add" on videos;           drop policy if exists "teachers add" on videos;
create policy "teachers add" on videos for insert to authenticated with check (is_teacher() and not hidden);

-- requests stay open to everyone (the "add" policy from setup.sql is unchanged), and so does voting

-- marking a request as made: teachers only
create or replace function fulfil_request(rid uuid, vid uuid) returns void language sql security definer set search_path = public as $$
  update requests r set status = 'done', video_id = vid
  where is_teacher() and r.id = rid and r.status = 'open'
    and exists (select 1 from videos v where v.id = vid and v.shelf_id = r.shelf_id);
$$;
revoke execute on function fulfil_request(uuid, uuid) from public, anon;
grant execute on function fulfil_request(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- uploading video files: teachers only
drop policy if exists "shelf add files" on storage.objects;
drop policy if exists "teachers add files" on storage.objects;
create policy "teachers add files" on storage.objects for insert to authenticated
  with check (is_teacher() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$'));
