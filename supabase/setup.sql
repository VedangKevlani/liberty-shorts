-- Liberty Shorts: the whole database, in one file.
--
-- Run it in the Supabase SQL Editor (New query > paste all of it > Run):
--   - in a new project, once, to set everything up;
--   - in the existing project, whenever this file changes. It is safe to run again: it only adds what's missing and
--     brings every rule and function up to date. Nothing on the shelves is deleted.
-- It replaces the old setup.sql + lock.sql + accounts.sql + update-2.sql ... update-8.sql (in git history).
-- After a first run, see the README for the steps done by hand (your owner account, email alerts, the robot).
--
-- What's here
--   shelves, subjects, videos  Anyone can read what isn't hidden. Only approved teachers add (and only their own).
--                              Hide anything unsuitable in Table Editor by ticking "hidden".
--   requests                   Anyone can ask for a video (topic + the class teacher they pick: nothing about the
--                              student). Only signed-in teachers can read them.
--   accounts                   Teachers ask on the site; the site owner ("super") approves them on the admin page.
--                              Roles: pending, teacher, super, removed, robot (the video shrinker, README).
--   events                     One row per view or download of a shelf video: which video, phone or computer, and
--                              the class teacher if one was picked (or the teacher's account if signed in).
--   feedback                   "Did this help?" after the quick check: which video, yes or no. Nothing about who.
--   alerts                     Emails to the site owner through Resend (at most 20 an hour, 90 a day).
--   free limits                Uploads stop before the free 1 GB is full; emails before downloads or the database
--                              reach their free limits (README, "Staying free").

create extension if not exists pgcrypto with schema extensions;   -- temporary passwords
create extension if not exists pg_net with schema extensions;     -- sending the alert emails

-- ================================================================ tables
create table if not exists shelves (
  id          text primary key check (id ~ '^[a-z0-9-]{2,48}$'),
  name        text not null check (char_length(name) between 2 and 60),
  description text check (char_length(description) <= 200),
  sort        int not null default 100,
  hidden      boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists subjects (
  id         uuid primary key default gen_random_uuid(),
  shelf_id   text not null references shelves(id) on delete cascade,
  name       text not null check (char_length(name) between 2 and 60),
  sort       int not null default 100,
  hidden     boolean not null default false,
  created_at timestamptz not null default now(),
  unique (shelf_id, name)
);

create table if not exists videos (
  id         uuid primary key default gen_random_uuid(),
  shelf_id   text not null references shelves(id) on delete cascade,
  subject_id uuid not null references subjects(id) on delete cascade,
  title      text not null check (char_length(title) between 2 and 80),
  topic      text check (char_length(topic) <= 120),
  file       text not null check (file ~ '^videos/[a-z0-9-]+\.mp4$'),
  thumb      text check (thumb ~ '^thumbs/[a-z0-9-]+\.jpg$'),
  seconds    int check (seconds between 1 and 600),
  bytes      int check (bytes between 1 and 52428800),
  hidden     boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists videos_subject on videos (subject_id, created_at desc);

create table if not exists requests (
  id         uuid primary key default gen_random_uuid(),
  shelf_id   text not null references shelves(id) on delete cascade,
  subject_id uuid references subjects(id) on delete cascade,
  topic      text not null check (char_length(topic) between 3 and 80),
  votes      int not null default 1 check (votes >= 1),
  status     text not null default 'open',
  video_id   uuid references videos(id) on delete set null,
  hidden     boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists requests_shelf on requests (shelf_id, status);

-- the first teachers list (before accounts on the site). Still read: an email on it counts as a teacher.
create table if not exists teachers (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

create table if not exists profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  name        text not null default '' check (char_length(name) <= 60),
  classes     text not null default '' check (char_length(classes) <= 120),
  role        text not null default 'pending',
  created_at  timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null
);
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('pending', 'teacher', 'super', 'removed', 'robot'));

create table if not exists alerts (
  id         bigint generated always as identity primary key,
  kind       text not null,
  subject    text not null,
  body       text not null,
  emailed    boolean not null default false,
  seen       boolean not null default false,
  created_at timestamptz not null default now()
);
alter table alerts add column if not exists request_id bigint;   -- the pg_net request, to look up Resend's answer

create table if not exists alert_settings (
  id      int primary key default 1 check (id = 1),
  send_to text,                                           -- the site owner's email (README)
  sender  text not null default 'Liberty Shorts <onboarding@resend.dev>',
  site    text not null default 'https://vedangkevlani.github.io/liberty-shorts/'
);

create table if not exists help_requests (
  id          uuid primary key default gen_random_uuid(),
  email       text not null check (char_length(email) between 3 and 120),
  name        text not null check (char_length(name) between 2 and 60),
  problem     text not null check (problem in ('forgot', 'waiting', 'other')),
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists events (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('view', 'download')),
  video_id      uuid not null references videos(id) on delete cascade,
  user_id       uuid default auth.uid() references auth.users(id) on delete set null,
  class_teacher text check (char_length(class_teacher) <= 60),
  device        text check (device in ('phone', 'computer')),
  created_at    timestamptz not null default now()
);
create index if not exists events_video on events (video_id, kind);

-- "Did this help?" at the end of the quick check. Only the video and the answer: nothing about who answered.
create table if not exists feedback (
  id         bigint generated always as identity primary key,
  video_id   uuid not null references videos(id) on delete cascade,
  helped     boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists feedback_video on feedback (video_id);

create table if not exists usage_limits (
  id            int primary key default 1 check (id = 1),
  storage_bytes bigint not null default 1073741824,    -- 1 GB
  egress_bytes  bigint not null default 5368709120,    -- 5 GB a month
  db_bytes      bigint not null default 524288000      -- 500 MB
);
create table if not exists usage_alerts (
  kind  text not null,
  month text not null,
  primary key (kind, month)
);

-- ---------------------------------------------------------------- columns added since the first version
alter table shelves  add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
alter table subjects add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
alter table videos   add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
alter table videos   add column if not exists optimized boolean not null default false;   -- shrunk by the robot
alter table videos   add column if not exists lesson text check (lesson ~ '^lessons/[a-z0-9-]+\.json$');
alter table videos   add column if not exists grade int check (grade between 1 and 13);    -- for the shelf's grade filter

alter table requests add column if not exists class_teacher    text check (char_length(class_teacher) between 2 and 60);
alter table requests add column if not exists class_teacher_id uuid references profiles(id) on delete set null;
alter table requests add column if not exists handled_by       uuid references auth.users(id) on delete set null;
alter table requests add column if not exists handled_at       timestamptz;
alter table requests drop constraint if exists requests_status_check;
alter table requests add constraint requests_status_check check (status in ('open', 'done', 'declined'));

-- ================================================================ who is asking
/** The signed-in person's role: pending, teacher, super, removed, robot; or null for visitors. An email on the old
    teachers list without a profile counts as a teacher. */
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from profiles where id = auth.uid()),
    case when exists (select 1 from teachers where email = lower(coalesce(auth.jwt() ->> 'email', ''))) then 'teacher' end);
$$;
create or replace function is_teacher() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('teacher', 'super'), false);
$$;
create or replace function is_super() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'super', false);
$$;
create or replace function is_robot() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'robot', false);
$$;
revoke execute on function my_role(), is_teacher(), is_super(), is_robot() from public;
grant execute on function my_role(), is_teacher(), is_super() to anon, authenticated;
grant execute on function is_robot() to authenticated;

-- ================================================================ email alerts to the site owner
/** The Resend key from the Vault ("resend_api_key", or any secret that looks like a Resend key), or null. */
create or replace function resend_key() returns text language plpgsql stable security definer set search_path = public as $$
declare k text;
begin
  select trim(decrypted_secret) into k from vault.decrypted_secrets
  where name = 'resend_api_key' or trim(decrypted_secret) like 're\_%'
  order by (name = 'resend_api_key') desc, created_at desc limit 1;
  return nullif(k, '');
exception when others then return null;
end $$;
revoke all on function resend_key() from public, anon, authenticated;

/** Log an alert and email it (at most 20 an hour and 90 a day: Resend's free plan is 100 a day, 3,000 a month).
    Never fails: an alert must not stop what caused it. */
create or replace function notify_owner(kind text, subject text, body text) returns void
language plpgsql security definer set search_path = public as $$
declare aid bigint; k text; cfg alert_settings; rid bigint;
begin
  insert into alerts (kind, subject, body) values (kind, subject, body) returning id into aid;
  begin
    select * into cfg from alert_settings where id = 1;
    k := resend_key();
    if k is null or nullif(trim(cfg.send_to), '') is null then return; end if;
    if (select count(*) from alerts where emailed and created_at > now() - interval '1 hour') >= 20 then return; end if;
    if (select count(*) from alerts where emailed and created_at > now() - interval '1 day') >= 90 then return; end if;
    select net.http_post(
      url     := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
      body    := jsonb_build_object('from', cfg.sender, 'to', jsonb_build_array(trim(cfg.send_to)),
                   'subject', 'Liberty Shorts: ' || subject,
                   'text', body || E'\n\nOpen the admin page: ' || cfg.site || '#/admin')) into rid;
    update alerts set emailed = true, request_id = rid where id = aid;
  exception when others then
    raise warning 'Liberty Shorts alert email not sent: %', sqlerrm;
  end;
end $$;
revoke all on function notify_owner(text, text, text) from public, anon, authenticated;

-- ================================================================ accounts
-- a new account (made on the site, or in the dashboard): a pending profile, and an alert
create or replace function on_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare
  listed boolean := exists (select 1 from teachers where email = lower(coalesce(new.email, '')));
  nm text := left(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), 60);
  cl text := left(trim(coalesce(new.raw_user_meta_data ->> 'classes', '')), 120);
begin
  insert into profiles (id, email, name, classes, role, approved_at)
  values (new.id, lower(coalesce(new.email, '')), nm, cl, case when listed then 'teacher' else 'pending' end, case when listed then now() end)
  on conflict (id) do nothing;
  if not listed then
    perform notify_owner('account', format('%s is asking for a teacher account', coalesce(nullif(nm, ''), new.email)),
      format(E'Name: %s\nEmail: %s\nTeaches: %s\n\nApprove or decline it on the admin page. Check with the teacher first that the email is really theirs.',
        coalesce(nullif(nm, ''), '(not given)'), new.email, coalesce(nullif(cl, ''), '(not given)')));
  end if;
  return new;
end $$;
drop trigger if exists on_new_user on auth.users;
create trigger on_new_user after insert on auth.users for each row execute function on_new_user();

/** The signed-in person's own account, for the Profile page. */
create or replace function my_profile() returns jsonb language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'id', auth.uid(), 'email', coalesce(p.email, lower(auth.jwt() ->> 'email')), 'name', coalesce(p.name, ''),
    'classes', coalesce(p.classes, ''), 'role', my_role(), 'created_at', coalesce(p.created_at, u.created_at),
    'approved_at', p.approved_at, 'last_sign_in_at', u.last_sign_in_at) end
  from (select 1) one left join profiles p on p.id = auth.uid() left join auth.users u on u.id = auth.uid();
$$;
grant execute on function my_profile() to authenticated;

/** Change your own name and classes (not your role). */
create or replace function update_my_profile(new_name text, new_classes text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(trim(new_name)) < 2 then raise exception 'Type your name.'; end if;
  update profiles set name = left(trim(new_name), 60), classes = left(trim(coalesce(new_classes, '')), 120) where id = auth.uid();
end $$;
revoke execute on function update_my_profile(text, text) from public, anon;
grant execute on function update_my_profile(text, text) to authenticated;

/** Teachers students can pick as their class teacher (names only). */
create or replace function class_teachers() returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select id, name from profiles where role in ('teacher', 'super') and char_length(name) >= 2 order by name;
$$;
grant execute on function class_teachers() to anon, authenticated;

-- ================================================================ shelves and subjects
create or replace function alert_new_shelf() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not is_super() then
    perform notify_owner('shelf', format('New shelf: %s', new.name),
      format(E'%s made a new shelf, "%s".%s', coalesce((select name from profiles where id = new.created_by), 'A teacher'), new.name,
        case when coalesce(new.description, '') <> '' then E'\nWhat''s on it: ' || new.description else '' end));
  end if;
  return new;
end $$;
drop trigger if exists alert_new_shelf on shelves;
create trigger alert_new_shelf after insert on shelves for each row execute function alert_new_shelf();

-- renaming: the site owner, or the teacher who made the shelf (for a subject: who made the subject or its shelf)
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

-- ================================================================ videos
/** A teacher removes a video they added: deletes the row (its view counts go with it; a request it fulfilled stays
    "made") and returns its file paths, which the page deletes through the Storage API. */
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

/** The grade a video is for (the shelf's grade filter), or null for none. The teacher who added it, or the site owner. */
create or replace function set_video_grade(vid uuid, new_grade int) returns void language plpgsql security definer set search_path = public as $$
declare v videos;
begin
  select * into v from videos where id = vid;
  if not found then raise exception 'That video isn''t there any more.'; end if;
  if not (is_super() or (is_teacher() and v.created_by = auth.uid())) then
    raise exception 'Only the teacher who added this video, or the site owner, can change its grade.'; end if;
  if new_grade is not null and new_grade not between 1 and 13 then raise exception 'Pick a grade from 1 to 13.'; end if;
  update videos set grade = new_grade where id = vid;
end $$;
revoke execute on function set_video_grade(uuid, int) from public, anon;
grant execute on function set_video_grade(uuid, int) to authenticated;

/** For the line under a teacher's own videos on the shelf: views and "Did this help?" answers per video. A teacher
    sees their own videos; the site owner sees every video. */
create or replace function my_video_stats() returns table (video_id uuid, views bigint, helped bigint, not_helped bigint)
language sql stable security definer set search_path = public as $$
  select v.id,
    (select count(*) from events e where e.video_id = v.id and e.kind = 'view'),
    (select count(*) from feedback f where f.video_id = v.id and f.helped),
    (select count(*) from feedback f where f.video_id = v.id and not f.helped)
  from videos v where is_teacher() and (v.created_by = auth.uid() or is_super());
$$;
revoke execute on function my_video_stats() from public, anon;
grant execute on function my_video_stats() to authenticated;

/** Is a shelf file used by any video (hidden ones too)? */
create or replace function video_file_in_use(path text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from videos where file = path or thumb = path or lesson = path);
$$;
revoke execute on function video_file_in_use(text) from public, anon;
grant execute on function video_file_in_use(text) to authenticated;

-- ---------------------------------------------------------------- the video shrinker (robot account, README)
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

/** Every file a video uses (hidden videos too), for the shrinker's tidy-up. */
create or replace function shelf_files_in_use() returns table (path text) language sql stable security definer set search_path = public as $$
  select file from videos where is_robot() and file is not null
  union select thumb from videos where is_robot() and thumb is not null
  union select lesson from videos where is_robot() and lesson is not null;
$$;
revoke execute on function shelf_files_in_use() from public, anon;
grant execute on function shelf_files_in_use() to authenticated;

-- ================================================================ requests
-- "Me too" votes went with the public list
drop function if exists vote_request(uuid);

-- a lot of requests at once is someone playing: at most 200 an hour across the whole site
create or replace function limit_requests() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from requests where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Lots of people are asking right now. Try again in a little while.';
  end if;
  return new;
end $$;
drop trigger if exists limit_requests on requests;
create trigger limit_requests before insert on requests for each row execute function limit_requests();

/** All requests, with shelf, subject and teacher names, for the Requests page (teachers only; empty for anyone else). */
create or replace function teacher_requests() returns table (
  id uuid, topic text, shelf_id text, shelf text, subject_id uuid, subject text,
  class_teacher text, mine boolean, status text, handled_by text, handled_at timestamptz, video_id uuid, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.topic, r.shelf_id, sh.name, r.subject_id, su.name, r.class_teacher,
         coalesce(r.class_teacher_id = auth.uid(), false), r.status, hp.name, r.handled_at, r.video_id, r.created_at
  from requests r join shelves sh on sh.id = r.shelf_id left join subjects su on su.id = r.subject_id
       left join profiles hp on hp.id = r.handled_by
  where is_teacher() and not r.hidden
  order by r.created_at desc limit 2000;
$$;
grant execute on function teacher_requests() to authenticated;

create or replace function alert_request(r requests, what text) returns void language plpgsql security definer set search_path = public as $$
begin
  if is_super() then return; end if;   -- the site owner isn't told about their own changes
  perform notify_owner('request', format('%s %s a request', coalesce((select name from profiles where id = auth.uid()), 'A teacher'), what),
    format(E'Request: %s\nClass: %s\nNow: %s', r.topic, coalesce(r.class_teacher, '(not given)'), r.status));
end $$;
revoke all on function alert_request(requests, text) from public, anon, authenticated;

/** A teacher marks a request done, declined, or open again. */
create or replace function set_request_status(rid uuid, new_status text) returns void
language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  if not is_teacher() then raise exception 'Only teachers can do this.'; end if;
  if new_status not in ('open', 'done', 'declined') then raise exception 'Unknown status.'; end if;
  update requests set status = new_status,
    handled_by = case when new_status = 'open' then null else auth.uid() end,
    handled_at = case when new_status = 'open' then null else now() end
  where id = rid returning * into r;
  if not found then raise exception 'That request isn''t there any more.'; end if;
  perform alert_request(r, case new_status when 'done' then 'marked as made' when 'declined' then 'declined' else 'reopened' end);
end $$;
revoke execute on function set_request_status(uuid, text) from public, anon;
grant execute on function set_request_status(uuid, text) to authenticated;

/** A video made for a request was put on the shelf: the request is done. */
create or replace function fulfil_request(rid uuid, vid uuid) returns void language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  if not is_teacher() then return; end if;
  update requests q set status = 'done', video_id = vid, handled_by = auth.uid(), handled_at = now()
  where q.id = rid and q.status = 'open' and exists (select 1 from videos v where v.id = vid and v.shelf_id = q.shelf_id)
  returning * into r;
  if found then perform alert_request(r, 'made the video for'); end if;
end $$;
revoke execute on function fulfil_request(uuid, uuid) from public, anon;
grant execute on function fulfil_request(uuid, uuid) to authenticated;

/** A teacher deletes a request for good (the site owner gets an alert, as for the other request changes). */
create or replace function delete_request(rid uuid) returns void language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  if not is_teacher() then raise exception 'Only teachers can do this.'; end if;
  delete from requests where id = rid returning * into r;
  if not found then raise exception 'That request isn''t there any more.'; end if;
  perform alert_request(r, 'deleted');
end $$;
revoke execute on function delete_request(uuid) from public, anon;
grant execute on function delete_request(uuid) to authenticated;

-- ================================================================ sign-in problems
create or replace function alert_help() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from help_requests where created_at > now() - interval '1 hour') >= 15 then
    raise exception 'Lots of people are asking for help right now. Try again in a little while.';
  end if;
  perform notify_owner('help', format('%s can''t sign in', new.name),
    format(E'Name: %s\nEmail: %s\nProblem: %s%s\n\nOn the admin page you can give them a temporary password.',
      new.name, new.email,
      case new.problem when 'forgot' then 'forgot their password' when 'waiting' then 'their account is still waiting for approval' else 'something else' end,
      case when coalesce(new.details, '') <> '' then E'\nDetails: ' || new.details else '' end));
  return new;
end $$;
drop trigger if exists alert_help on help_requests;
create trigger alert_help before insert on help_requests for each row execute function alert_help();

-- ================================================================ "Did this help?"
-- at most 300 answers an hour across the whole site (more is someone playing); the page doesn't mind a refusal
create or replace function limit_feedback() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from feedback where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Lots of answers right now. Thanks anyway!';
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists limit_feedback on feedback;
create trigger limit_feedback before insert on feedback for each row execute function limit_feedback();

-- ================================================================ free limits (Supabase: 1 GB storage, 5 GB downloads
-- a month, 500 MB database). Checked every 30 minutes by the shrink job and whenever the admin page opens; each
-- warning is emailed once a month. If the free limits change: update usage_limits set storage_bytes = ..., ...;

/** Bytes in file storage (every bucket counts towards the 1 GB). */
create or replace function storage_bytes() returns bigint language sql stable security definer set search_path = public, storage as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint from storage.objects;
$$;
revoke all on function storage_bytes() from public, anon, authenticated;

/** Room for one more upload: storage is more than 60 MB (the largest video, 50 MB, plus its other files) under the limit. */
create or replace function shelf_has_room() returns boolean language sql stable security definer set search_path = public as $$
  select storage_bytes() < (select storage_bytes from usage_limits where id = 1) - 62914560;
$$;
revoke all on function shelf_has_room() from public, anon;
grant execute on function shelf_has_room() to authenticated;

/** Storage used and its limit, for the studio's check before uploading (teachers). */
create or replace function shelf_room() returns jsonb language sql stable security definer set search_path = public as $$
  select case when is_teacher() then jsonb_build_object('used', storage_bytes(), 'limit', l.storage_bytes, 'margin', 62914560) end
  from usage_limits l where l.id = 1;
$$;
revoke all on function shelf_room() from public, anon;
grant execute on function shelf_room() to authenticated;

/** Storage, this month's estimated downloads and database size, each with its limit (site owner and robot). */
create or replace function usage_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l usage_limits; month_start timestamptz := date_trunc('month', now());
begin
  if not (is_super() or is_robot()) then raise exception 'Only the site owner can see this.'; end if;
  select * into l from usage_limits where id = 1;
  return jsonb_build_object(
    'storage', storage_bytes(), 'storage_limit', l.storage_bytes,
    -- every view and download this month, counted as the whole video file, plus the page's small reads (a rough 2%).
    -- The page counts a video once per device every 6 hours, as a browser keeps the file that long anyway.
    'egress', (select coalesce(sum(v.bytes), 0) * 1.02 from events e join videos v on v.id = e.video_id where e.created_at >= month_start)::bigint,
    'egress_limit', l.egress_bytes,
    'views', (select count(*) from events where created_at >= month_start),
    'db', pg_database_size(current_database()), 'db_limit', l.db_bytes,
    'videos', (select count(*) from videos),
    'avg_video', (select coalesce(avg(bytes), 0)::bigint from videos where not hidden),
    'month_start', month_start);
end $$;
revoke all on function usage_status() from public, anon;
grant execute on function usage_status() to authenticated;

/** Email the site owner (once a month for each) when a free limit is getting close. Returns usage_status(). */
create or replace function usage_check() returns jsonb language plpgsql security definer set search_path = public as $$
declare u jsonb := usage_status(); m text := to_char(now(), 'YYYY-MM');
  mb constant numeric := 1048576;
  level text;
begin
  -- storage
  if (u ->> 'storage')::numeric >= 0.8 * (u ->> 'storage_limit')::numeric
     and not exists (select 1 from usage_alerts where kind = 'storage' and month = m) then
    insert into usage_alerts values ('storage', m);
    perform notify_owner('usage', 'Shelf storage is 80% full', format(
      E'The shelf''s files use %s MB of the free %s MB.\nNew uploads stop at %s MB, so the free plan is never exceeded. To make room, remove videos nobody needs (Remove, under the video on the shelf); their files are deleted within a few hours.',
      round((u ->> 'storage')::numeric / mb), round((u ->> 'storage_limit')::numeric / mb), round(((u ->> 'storage_limit')::numeric - 62914560) / mb)));
  end if;
  -- downloads this month (an estimate)
  for level in select unnest(array['egress60', 'egress85']) loop
    if (u ->> 'egress')::numeric >= (case level when 'egress60' then 0.6 else 0.85 end) * (u ->> 'egress_limit')::numeric
       and not exists (select 1 from usage_alerts where kind = level and month = m) then
      insert into usage_alerts values (level, m);
      perform notify_owner('usage', format('Video downloads this month: about %s%% of the free allowance',
          case level when 'egress60' then 60 else 85 end), format(
        E'Videos watched and downloaded this month add up to about %s MB of the free %s MB a month (%s views and downloads; counted generously, as if every video were watched in full and nothing came from the cache).\nIf it reaches the limit, Supabase may slow or pause the shelf until next month. Nothing is charged on the free plan.',
        round((u ->> 'egress')::numeric / mb), round((u ->> 'egress_limit')::numeric / mb), u ->> 'views'));
    end if;
  end loop;
  -- database
  if (u ->> 'db')::numeric >= 0.8 * (u ->> 'db_limit')::numeric
     and not exists (select 1 from usage_alerts where kind = 'db' and month = m) then
    insert into usage_alerts values ('db', m);
    perform notify_owner('usage', 'The database is 80% full', format(
      E'The database uses %s MB of the free %s MB. Most of it is likely view counts (the events table); old rows can be deleted in the SQL Editor, for example: delete from events where created_at < now() - interval ''1 year'';',
      round((u ->> 'db')::numeric / mb), round((u ->> 'db_limit')::numeric / mb)));
  end if;
  return u;
end $$;
revoke all on function usage_check() from public, anon;
grant execute on function usage_check() to authenticated;

-- ================================================================ the admin page (site owner only)
create or replace function admin_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can see this.'; end if;
  return jsonb_build_object(
    'alerts', (select coalesce(jsonb_agg(a), '[]') from (select id, kind, subject, body, emailed, seen, created_at from alerts order by id desc limit 60) a),
    'email_ready', (select send_to is not null from alert_settings where id = 1) and resend_key() is not null,
    'help', (select coalesce(jsonb_agg(h), '[]') from (
      select h.*, exists (select 1 from profiles p where p.email = lower(h.email)) as has_account
      from help_requests h where status = 'open' order by created_at) h),
    'teachers', (select coalesce(jsonb_agg(t), '[]') from (
      select p.id, p.name, p.email, p.role, p.classes, p.created_at, p.approved_at, u.last_sign_in_at,
        (select count(*) from shelves s where s.created_by = p.id) as shelves,
        (select count(*) from subjects s where s.created_by = p.id) as subjects,
        (select count(*) from videos v where v.created_by = p.id) as videos,
        (select count(*) from requests r where r.handled_by = p.id) as handled,
        (select count(*) from requests r where r.class_teacher_id = p.id) as class_requests,
        (select count(*) from events e join videos v on v.id = e.video_id where v.created_by = p.id and e.kind = 'view') as video_views,
        (select count(*) from events e join videos v on v.id = e.video_id where v.created_by = p.id and e.kind = 'download') as video_downloads,
        (select count(*) from events e where e.user_id = p.id and e.kind = 'view') as own_views,
        (select count(*) from events e where e.user_id = p.id and e.kind = 'download') as own_downloads
      from profiles p left join auth.users u on u.id = p.id
      order by case p.role when 'pending' then 0 when 'super' then 1 when 'teacher' then 2 else 3 end, p.created_at) t),
    -- students' activity by class (no student is identified: only the class teacher they picked)
    'classes', (select coalesce(jsonb_agg(c), '[]') from (
      select coalesce(t, '') as class_teacher,
        count(*) filter (where k = 'request') as requests, count(*) filter (where k = 'view') as views,
        count(*) filter (where k = 'download') as downloads,
        count(*) filter (where k in ('view', 'download') and dev = 'phone') as on_phones, max(at) as last_active
      from (select initcap(class_teacher) as t, 'request' as k, null::text as dev, created_at as at from requests where not hidden
            union all
            select initcap(class_teacher), kind, device, created_at from events where user_id is null) x
      group by coalesce(t, '') order by count(*) desc) c),
    'videos', (select coalesce(jsonb_agg(v), '[]') from (
      select v.id, v.title, sh.name as shelf, su.name as subject, p.name as made_by, v.created_at, v.grade,
        (select count(*) from events e where e.video_id = v.id and e.kind = 'view') as views,
        (select count(*) from events e where e.video_id = v.id and e.kind = 'download') as downloads,
        (select count(*) from feedback f where f.video_id = v.id and f.helped) as helped,
        (select count(*) from feedback f where f.video_id = v.id and not f.helped) as not_helped
      from videos v join shelves sh on sh.id = v.shelf_id join subjects su on su.id = v.subject_id
           left join profiles p on p.id = v.created_by
      where not v.hidden order by v.created_at desc limit 500) v),
    'totals', jsonb_build_object(
      'views', (select count(*) from events where kind = 'view'),
      'downloads', (select count(*) from events where kind = 'download'),
      'helped', (select count(*) from feedback where helped),
      'answers', (select count(*) from feedback),
      'open_requests', (select count(*) from requests where status = 'open' and not hidden),
      'requests', (select count(*) from requests where not hidden),
      'videos', (select count(*) from videos where not hidden),
      'shelves', (select count(*) from shelves where not hidden),
      'teachers', (select count(*) from profiles where role in ('teacher', 'super')),
      'pending', (select count(*) from profiles where role = 'pending'))
  );
end $$;

create or replace function admin_set_role(target uuid, new_role text) returns void language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  if new_role not in ('teacher', 'removed') then raise exception 'Roles here are teacher or removed.'; end if;
  select * into p from profiles where id = target;
  if not found then raise exception 'That account isn''t there any more.'; end if;
  if p.role = 'super' then raise exception 'The site owner''s account can''t be changed here.'; end if;
  update profiles set role = new_role,
    approved_at = case when new_role = 'teacher' then now() else approved_at end,
    approved_by = case when new_role = 'teacher' then auth.uid() else approved_by end
  where id = target;
  if new_role = 'removed' then delete from teachers where email = p.email; end if;
end $$;

/** Give someone a temporary password (they change it on their Profile page after signing in). */
create or replace function admin_set_password(target_email text, temp_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  if char_length(temp_password) < 8 then raise exception 'The password needs at least 8 characters.'; end if;
  update auth.users set encrypted_password = extensions.crypt(temp_password, extensions.gen_salt('bf')), updated_at = now()
  where email = lower(trim(target_email));
  if not found then raise exception 'There''s no account with that email.'; end if;
end $$;

create or replace function admin_resolve_help(hid uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  update help_requests set status = 'resolved', resolved_at = now() where id = hid;
end $$;

create or replace function admin_alerts_seen() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  update alerts set seen = true where not seen;
end $$;

/** Is each part of email set up, and what did Resend say to the last few emails? */
create or replace function admin_email_status() returns jsonb language plpgsql security definer set search_path = public as $$
declare key_names text := ''; to_addr text; replies jsonb := '[]';
begin
  if not is_super() then raise exception 'Only the site owner can see this.'; end if;
  select nullif(trim(send_to), '') into to_addr from alert_settings where id = 1;
  begin
    select coalesce(string_agg(name, ', '), '') into key_names from vault.secrets;
  exception when others then key_names := 'Vault could not be read: ' || sqlerrm;
  end;
  begin
    select coalesce(jsonb_agg(x order by x.at desc), '[]') into replies from (
      select a.subject, a.created_at as at, r.status_code, left(coalesce(r.content::text, r.error_msg, ''), 300) as reply
      from alerts a left join net._http_response r on r.id = a.request_id
      where a.request_id is not null order by a.created_at desc limit 5) x;
  exception when others then replies := '[]';
  end;
  return jsonb_build_object('send_to', to_addr is not null, 'key', resend_key() is not null, 'secret_names', key_names,
    'pg_net', exists (select 1 from pg_extension where extname = 'pg_net'), 'replies', replies);
end $$;

/** Send a test alert now. */
create or replace function admin_test_email() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  perform notify_owner('test', 'Test alert', 'If you can read this, email alerts work.');
end $$;

revoke execute on function admin_overview(), admin_set_role(uuid, text), admin_set_password(text, text),
  admin_resolve_help(uuid), admin_alerts_seen(), admin_email_status(), admin_test_email() from public, anon;
grant execute on function admin_overview(), admin_set_role(uuid, text), admin_set_password(text, text),
  admin_resolve_help(uuid), admin_alerts_seen(), admin_email_status(), admin_test_email() to authenticated;

-- ================================================================ row-level security: who may read and add what
-- (the public key is in the page, so assume anyone can call the API directly)
alter table shelves        enable row level security;
alter table subjects       enable row level security;
alter table videos         enable row level security;
alter table requests       enable row level security;
alter table teachers       enable row level security;   -- no policies: never readable through the API
alter table profiles       enable row level security;
alter table alerts         enable row level security;   -- no policies: the admin functions read it
alter table alert_settings enable row level security;   -- no policies
alter table help_requests  enable row level security;
alter table events         enable row level security;
alter table feedback       enable row level security;
alter table usage_limits   enable row level security;   -- no policies
alter table usage_alerts   enable row level security;   -- no policies

-- reading: everything not hidden, except requests (teachers only) and your own profile
drop policy if exists "read shown" on shelves;   create policy "read shown" on shelves  for select using (not hidden);
drop policy if exists "read shown" on subjects;  create policy "read shown" on subjects for select using (not hidden);
drop policy if exists "read shown" on videos;    create policy "read shown" on videos   for select using (not hidden);
drop policy if exists "read shown" on requests;
drop policy if exists "teachers read" on requests;
create policy "teachers read" on requests for select to authenticated using (is_teacher());
drop policy if exists "read own" on profiles;
create policy "read own" on profiles for select to authenticated using (id = auth.uid());

-- adding: approved teachers add shelves, subjects and videos, as themselves
drop policy if exists "add" on shelves;   drop policy if exists "teachers add" on shelves;
create policy "teachers add" on shelves  for insert to authenticated with check (is_teacher() and not hidden and sort = 100 and created_by = auth.uid());
drop policy if exists "add" on subjects;  drop policy if exists "teachers add" on subjects;
create policy "teachers add" on subjects for insert to authenticated with check (is_teacher() and not hidden and sort = 100 and created_by = auth.uid());
drop policy if exists "add" on videos;    drop policy if exists "teachers add" on videos;
create policy "teachers add" on videos   for insert to authenticated with check (is_teacher() and not hidden and created_by = auth.uid());

-- anyone: ask for a video, report a sign-in problem, count a view, say if a video helped
drop policy if exists "add" on requests;  drop policy if exists "students ask" on requests;
create policy "students ask" on requests for insert to anon, authenticated with check (
  not hidden and votes = 1 and status = 'open' and video_id is null and handled_by is null and handled_at is null
  and class_teacher is not null);
drop policy if exists "ask for help" on help_requests;
create policy "ask for help" on help_requests for insert to anon, authenticated with check (status = 'open' and resolved_at is null);
drop policy if exists "count" on events;
create policy "count" on events for insert to anon, authenticated with check (user_id is null or user_id = auth.uid());
drop policy if exists "say if it helped" on feedback;
create policy "say if it helped" on feedback for insert to anon, authenticated with check (true);

-- ================================================================ file storage: one public bucket, "shelf"
-- videos/<name>.mp4, thumbs/<name>.jpg, lessons/<name>.json; 50 MB a file
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shelf', 'shelf', true, 52428800, array['video/mp4', 'image/jpeg', 'application/json'])
on conflict (id) do update set public = true, file_size_limit = 52428800, allowed_mime_types = array['video/mp4', 'image/jpeg', 'application/json'];

-- Storage only lets an account delete a file it can see. The bucket is public anyway, so this reveals nothing new.
drop policy if exists "signed-in see shelf files" on storage.objects;
create policy "signed-in see shelf files" on storage.objects for select to authenticated using (bucket_id = 'shelf');

-- teachers upload, until storage is nearly full (the robot's shrinking only frees space, so it isn't stopped)
drop policy if exists "shelf add files" on storage.objects;
drop policy if exists "teachers add files" on storage.objects;
create policy "teachers add files" on storage.objects for insert to authenticated
  with check (is_teacher() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$'
              or name ~ '^lessons/[a-z0-9-]+\.json$') and public.shelf_has_room());

-- deleting: your own uploads; and any shelf file no video uses (it can only be left over: a shrunk video's original,
-- or the files of a removed video)
drop policy if exists "teachers remove own files" on storage.objects;
create policy "teachers remove own files" on storage.objects for delete to authenticated
  using (bucket_id = 'shelf' and owner = auth.uid());
drop policy if exists "teachers remove unused files" on storage.objects;
create policy "teachers remove unused files" on storage.objects for delete to authenticated
  using (is_teacher() and bucket_id = 'shelf'
         and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$' or name ~ '^lessons/[a-z0-9-]+\.json$')
         and not public.video_file_in_use(name));

-- the robot: adds shrunk MP4s, and tidies up files no video uses
drop policy if exists "robot adds videos" on storage.objects;
create policy "robot adds videos" on storage.objects for insert to authenticated
  with check (is_robot() and bucket_id = 'shelf' and name ~ '^videos/[a-z0-9-]+\.mp4$');
drop policy if exists "robot removes unused videos" on storage.objects;
create policy "robot removes unused videos" on storage.objects for delete to authenticated
  using (is_robot() and bucket_id = 'shelf'
         and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$' or name ~ '^lessons/[a-z0-9-]+\.json$')
         and not public.video_file_in_use(name));

-- ================================================================ starting data
insert into alert_settings (id) values (1) on conflict (id) do nothing;
insert into usage_limits (id) values (1) on conflict (id) do nothing;

insert into shelves (id, name, description, sort) values
  ('pep', 'PEP', 'Short video lessons for the Primary Exit Profile, grades 4 to 6.', 1)
on conflict (id) do nothing;
insert into subjects (shelf_id, name, sort) values
  ('pep', 'Mathematics', 10), ('pep', 'Science', 20), ('pep', 'Social Studies', 30), ('pep', 'Language Arts', 40)
on conflict (shelf_id, name) do nothing;

-- accounts made before the accounts part existed
insert into profiles (id, email, name, role, created_at, approved_at)
select u.id, lower(u.email), coalesce(u.raw_user_meta_data ->> 'name', split_part(u.email, '@', 1)),
       case when t.email is not null then 'teacher' else 'pending' end, u.created_at, case when t.email is not null then now() end
from auth.users u left join teachers t on t.email = lower(u.email)
on conflict (id) do nothing;

-- videos from before accounts belong to the site owner (who can then remove them)
update videos set created_by = (select id from profiles where role = 'super' order by created_at limit 1)
where created_by is null and exists (select 1 from profiles where role = 'super');

-- videos without a grade, made for a PEP topic (public/pep.json): that topic's grade
update videos v set grade = p.grade
from (values
  (4, 'Place value: knowing the value of a number'), (4, 'Sets and how to sort them'), (4, 'Fractions in real life'),
  (4, 'Measuring length: choosing the right unit'), (4, 'Measuring mass'), (4, 'Lines and angles'),
  (4, 'Comparing geometric shapes'), (4, 'Collecting and showing data in bar graphs'), (4, 'Multiplying and dividing large numbers'),
  (4, 'Adding and subtracting fractions'), (4, 'Improper fractions and mixed numbers'), (4, 'Length and area: what is the difference?'),
  (4, 'Number patterns'), (4, 'Using letters for unknown numbers'), (4, 'Finding the mean'), (4, 'Properties of prisms'),
  (6, 'Set symbols and Venn diagrams'), (6, 'Prime numbers and factors'), (6, 'Multiplying and dividing fractions'),
  (6, 'Multiplying mixed numbers'), (6, 'Ratio'), (6, 'Perimeter, area and volume formulae'), (6, 'Symmetry in plane shapes'),
  (6, 'Properties of solid shapes'), (6, 'Measuring and drawing angles'), (6, 'The Cartesian plane'),
  (6, 'Solving simple equations'), (6, 'Money: budgeting and discounts'), (6, 'Probability'),
  (4, 'What are living things?'), (4, 'What plants and animals need'), (4, 'External features of plants and animals'),
  (4, 'The sense organs'), (4, 'Caring for your sense organs'), (4, 'Solids, liquids and gases'), (4, 'Water: why life needs it'),
  (4, 'Making water safe to drink'), (4, 'Properties and uses of air'), (4, 'Air pollution'), (5, 'Forces and simple machines'),
  (5, 'Levers'), (6, 'Caring for the environment'), (6, 'How light behaves'), (6, 'How sound behaves'),
  (6, 'Properties of common materials'), (6, 'Reversible and irreversible changes'), (6, 'Body systems and how they work'),
  (6, 'Mixtures and separating them'), (6, 'A balanced diet'), (6, 'Using medicines and drugs safely'),
  (4, 'The Taíno: Jamaica''s first people'), (4, 'Cultural practices of Jamaica''s ethnic groups'), (4, 'People who helped shape Jamaica'),
  (4, 'Reading maps and Jamaica''s physical features'), (4, 'Jamaica''s parishes and counties'),
  (4, 'Community government and my responsibilities'), (4, 'How weather affects what we do'),
  (4, 'Why Earth is special in the Solar System'), (4, 'Why plants are important to people'), (4, 'Keeping my community clean'),
  (6, 'Preserving Caribbean culture'), (6, 'Jamaica''s road to independence'), (6, 'Mountains and people'), (6, 'Continents and oceans'),
  (6, 'How national decisions are made'), (6, 'What controls climate'), (6, 'Earth''s movements: day, night and seasons'),
  (6, 'Human activities and the atmosphere'), (6, 'Caribbean cooperation (CARICOM)'),
  (4, 'Writing with the RAFT plan'), (6, 'Making inferences when you read'), (6, 'Summarising what you hear or read'),
  (6, 'Persuasive techniques'), (6, 'Standard Jamaican English and Jamaican Creole: code-switching')
) as p(grade, title)
where v.grade is null and v.shelf_id = 'pep' and (lower(trim(v.topic)) = lower(p.title) or lower(trim(v.title)) = lower(p.title));
