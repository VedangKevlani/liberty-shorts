-- Liberty Shorts: accounts, private requests, usage counts and email alerts.
-- Run once, after setup.sql and lock.sql (SQL Editor > New query > paste > Run). Running it again is safe.
--
-- What it adds:
--   accounts   Teachers ask for an account on the site (name, email, password, the classes they teach). The account
--              is "pending" and can do nothing until the site owner (the "super" account) approves it on the admin
--              page (#/admin). Roles: pending, teacher, super, removed.
--   requests   Students give their name, grade and class teacher with each video request. Requests are no longer
--              public: only signed-in teachers can read them (the Requests page). Anyone can still send one.
--   usage      Every time a shelf video is watched or downloaded, one row in events: which video, and the student's
--              name, grade and class teacher if they told us (or the teacher's account if one is signed in).
--   alerts     A row in alerts, and an email to the site owner, when: a teacher asks for an account, someone reports
--              a sign-in problem, a teacher makes a shelf, or a teacher marks a request made / declined / open again.
--              Email is sent through Resend (resend.com, free), once its key is saved in the Vault (see README).
--
-- Nothing here makes anyone "super": the site owner does that once, by hand, in the SQL Editor (see README).

create extension if not exists pg_net with schema extensions;   -- lets the database send the alert emails
create extension if not exists pgcrypto with schema extensions; -- for setting a temporary password

-- ================================================================ profiles: one per account
create table if not exists profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  name        text not null default '' check (char_length(name) <= 60),
  classes     text not null default '' check (char_length(classes) <= 120),
  role        text not null default 'pending' check (role in ('pending', 'teacher', 'super', 'removed')),
  created_at  timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null
);
alter table profiles enable row level security;
-- each person can read their own row; everything else goes through the functions below
drop policy if exists "read own" on profiles;
create policy "read own" on profiles for select to authenticated using (id = auth.uid());

-- ================================================================ alerts for the site owner
create table if not exists alerts (
  id         bigint generated always as identity primary key,
  kind       text not null,
  subject    text not null,
  body       text not null,
  emailed    boolean not null default false,
  seen       boolean not null default false,
  created_at timestamptz not null default now()
);
alter table alerts enable row level security;          -- no policies: only the admin functions read it

create table if not exists alert_settings (
  id      int primary key default 1 check (id = 1),
  send_to text,                                           -- the site owner's email (set by hand, see README)
  sender  text not null default 'Liberty Shorts <onboarding@resend.dev>',
  site    text not null default 'https://vedangkevlani.github.io/liberty-shorts/'
);
alter table alert_settings enable row level security;  -- no policies
insert into alert_settings (id) values (1) on conflict (id) do nothing;

/** Log an alert and email it to the site owner. Never fails: an alert must not stop what caused it. */
create or replace function notify_owner(kind text, subject text, body text) returns void
language plpgsql security definer set search_path = public as $$
declare aid bigint; k text; cfg alert_settings;
begin
  insert into alerts (kind, subject, body) values (kind, subject, body) returning id into aid;
  begin
    select * into cfg from alert_settings where id = 1;
    select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
    if k is null or cfg.send_to is null then return; end if;
    -- at most 20 emails an hour, so a flood of sign-ups or help requests can't flood the inbox (all still listed on the admin page)
    if (select count(*) from alerts where emailed and created_at > now() - interval '1 hour') >= 20 then return; end if;
    perform net.http_post(
      url     := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
      body    := jsonb_build_object('from', cfg.sender, 'to', jsonb_build_array(cfg.send_to),
                   'subject', 'Liberty Shorts: ' || subject,
                   'text', body || E'\n\nOpen the admin page: ' || cfg.site || '#/admin'));
    update alerts set emailed = true where id = aid;
  exception when others then
    raise warning 'Liberty Shorts alert email not sent: %', sqlerrm;
  end;
end $$;
revoke all on function notify_owner(text, text, text) from public, anon, authenticated;

-- ================================================================ roles
/** The signed-in person's role: pending, teacher, super, removed; or null for visitors. Old teachers-list
    accounts (lock.sql) without a profile count as teachers. */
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
revoke execute on function my_role() from public;
revoke execute on function is_super() from public;
grant execute on function my_role(), is_teacher(), is_super() to anon, authenticated;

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

-- accounts made before this file ran
insert into profiles (id, email, name, role, created_at, approved_at)
select u.id, lower(u.email), coalesce(u.raw_user_meta_data ->> 'name', split_part(u.email, '@', 1)),
       case when t.email is not null then 'teacher' else 'pending' end, u.created_at, case when t.email is not null then now() end
from auth.users u left join teachers t on t.email = lower(u.email)
on conflict (id) do nothing;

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

-- ================================================================ who made what
alter table shelves  add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
alter table subjects add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
alter table videos   add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;

drop policy if exists "teachers add" on shelves;
create policy "teachers add" on shelves for insert to authenticated with check (is_teacher() and not hidden and sort = 100 and created_by = auth.uid());
drop policy if exists "teachers add" on subjects;
create policy "teachers add" on subjects for insert to authenticated with check (is_teacher() and not hidden and sort = 100 and created_by = auth.uid());
drop policy if exists "teachers add" on videos;
create policy "teachers add" on videos for insert to authenticated with check (is_teacher() and not hidden and created_by = auth.uid());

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

-- ================================================================ requests: who asked, and private to teachers
alter table requests add column if not exists student_name     text check (char_length(student_name) between 2 and 40);
alter table requests add column if not exists grade            text check (grade ~ '^([1-9]|1[0-3])$');
alter table requests add column if not exists class_teacher    text check (char_length(class_teacher) between 2 and 60);
alter table requests add column if not exists class_teacher_id uuid references profiles(id) on delete set null;
alter table requests add column if not exists handled_by       uuid references auth.users(id) on delete set null;
alter table requests add column if not exists handled_at       timestamptz;
alter table requests drop constraint if exists requests_status_check;
alter table requests add constraint requests_status_check check (status in ('open', 'done', 'declined'));

drop policy if exists "read shown" on requests;
drop policy if exists "teachers read" on requests;
create policy "teachers read" on requests for select to authenticated using (is_teacher());
drop policy if exists "add" on requests;
drop policy if exists "students ask" on requests;
create policy "students ask" on requests for insert to anon, authenticated with check (
  not hidden and votes = 1 and status = 'open' and video_id is null and handled_by is null and handled_at is null
  and student_name is not null and grade is not null and class_teacher is not null);
-- "Me too" votes are gone with the public list
revoke execute on function vote_request(uuid) from public, anon, authenticated;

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
  id uuid, topic text, shelf_id text, shelf text, subject_id uuid, subject text, student_name text, grade text,
  class_teacher text, mine boolean, status text, handled_by text, handled_at timestamptz, video_id uuid, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.topic, r.shelf_id, sh.name, r.subject_id, su.name, r.student_name, r.grade, r.class_teacher,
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
    format(E'Request: %s\nAsked by: %s, grade %s, %s\nNow: %s',
      r.topic, coalesce(r.student_name, '(no name)'), coalesce(r.grade, '?'), coalesce(r.class_teacher, '(no class teacher)'), r.status));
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

-- ================================================================ sign-in problems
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
alter table help_requests enable row level security;
drop policy if exists "ask for help" on help_requests;
create policy "ask for help" on help_requests for insert to anon, authenticated with check (status = 'open' and resolved_at is null);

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

-- ================================================================ usage: views and downloads
create table if not exists events (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('view', 'download')),
  video_id      uuid not null references videos(id) on delete cascade,
  user_id       uuid default auth.uid() references auth.users(id) on delete set null,
  student_name  text check (char_length(student_name) between 2 and 40),
  grade         text check (grade ~ '^([1-9]|1[0-3])$'),
  class_teacher text check (char_length(class_teacher) <= 60),
  device        text check (device in ('phone', 'computer')),
  created_at    timestamptz not null default now()
);
create index if not exists events_video on events (video_id, kind);
alter table events enable row level security;
drop policy if exists "count" on events;
create policy "count" on events for insert to anon, authenticated with check (user_id is null or user_id = auth.uid());

-- ================================================================ the admin page (super only)
create or replace function admin_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can see this.'; end if;
  return jsonb_build_object(
    'alerts', (select coalesce(jsonb_agg(a), '[]') from (select id, kind, subject, body, emailed, seen, created_at from alerts order by id desc limit 60) a),
    'email_ready', (select send_to is not null from alert_settings where id = 1)
                   and exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key'),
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
    'students', (select coalesce(jsonb_agg(s), '[]') from (
      select name, grade, class_teacher,
        count(*) filter (where k = 'request') as requests, count(*) filter (where k = 'view') as views,
        count(*) filter (where k = 'download') as downloads, max(at) as last_seen
      from (select initcap(student_name) as name, grade, class_teacher, 'request' as k, created_at as at from requests where student_name is not null
            union all
            select initcap(student_name), grade, class_teacher, kind, created_at from events where student_name is not null) x
      group by name, grade, class_teacher order by max(at) desc limit 1000) s),
    'grades', (select coalesce(jsonb_agg(g), '[]') from (
      select coalesce(grade, '') as grade,
        count(distinct lower(name)) filter (where name is not null) as students,
        count(*) filter (where k = 'request') as requests, count(*) filter (where k = 'view') as views,
        count(*) filter (where k = 'download') as downloads
      from (select grade, student_name as name, 'request' as k from requests where student_name is not null
            union all
            select grade, student_name, kind from events where user_id is null) x
      group by coalesce(grade, '') order by nullif(coalesce(grade, ''), '')::int nulls last) g),
    'videos', (select coalesce(jsonb_agg(v), '[]') from (
      select v.id, v.title, sh.name as shelf, su.name as subject, p.name as made_by, v.created_at,
        (select count(*) from events e where e.video_id = v.id and e.kind = 'view') as views,
        (select count(*) from events e where e.video_id = v.id and e.kind = 'download') as downloads
      from videos v join shelves sh on sh.id = v.shelf_id join subjects su on su.id = v.subject_id
           left join profiles p on p.id = v.created_by
      where not v.hidden order by v.created_at desc limit 500) v),
    'totals', jsonb_build_object(
      'views', (select count(*) from events where kind = 'view'),
      'downloads', (select count(*) from events where kind = 'download'),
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

revoke execute on function admin_overview(), admin_set_role(uuid, text), admin_set_password(text, text),
  admin_resolve_help(uuid), admin_alerts_seen() from public, anon;
grant execute on function admin_overview(), admin_set_role(uuid, text), admin_set_password(text, text),
  admin_resolve_help(uuid), admin_alerts_seen() to authenticated;
