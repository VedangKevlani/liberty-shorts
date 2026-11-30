-- Liberty Shorts shelves: run this once in a new Supabase project (SQL Editor > New query > paste > Run).
-- Then put the project URL and the "anon public" key in public/shelf-config.json.
--
-- What the public key can do (the site is public, so assume anyone can call these directly):
--   read     shelves, subjects, videos and open requests that are not hidden
--   add      shelves, subjects, videos (with their files) and requests, within the size and length limits below
--   vote     on a request (+1), and mark a request done when a video for it is published
-- It can never edit or delete anything. The teacher removes anything unsuitable in Table Editor by ticking "hidden"
-- (or deleting the row). No personal information is stored: no accounts, names, emails or IP addresses.

create extension if not exists pgcrypto;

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
  status     text not null default 'open' check (status in ('open', 'done')),
  video_id   uuid references videos(id) on delete set null,
  hidden     boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists requests_shelf on requests (shelf_id, status);

-- ---------------------------------------------------------------- row-level security
alter table shelves  enable row level security;
alter table subjects enable row level security;
alter table videos   enable row level security;
alter table requests enable row level security;

drop policy if exists "read shown" on shelves;   create policy "read shown" on shelves  for select using (not hidden);
drop policy if exists "read shown" on subjects;  create policy "read shown" on subjects for select using (not hidden);
drop policy if exists "read shown" on videos;    create policy "read shown" on videos   for select using (not hidden);
drop policy if exists "read shown" on requests;  create policy "read shown" on requests for select using (not hidden);

drop policy if exists "add" on shelves;   create policy "add" on shelves  for insert with check (not hidden and sort = 100);
drop policy if exists "add" on subjects;  create policy "add" on subjects for insert with check (not hidden and sort = 100);
drop policy if exists "add" on videos;    create policy "add" on videos   for insert with check (not hidden);
drop policy if exists "add" on requests;  create policy "add" on requests for insert with check (not hidden and votes = 1 and status = 'open' and video_id is null);

-- voting and fulfilling go through these two functions only (no general update rights)
create or replace function vote_request(rid uuid) returns void language sql security definer set search_path = public as $$
  update requests set votes = votes + 1 where id = rid and status = 'open' and votes < 100000;
$$;
create or replace function fulfil_request(rid uuid, vid uuid) returns void language sql security definer set search_path = public as $$
  update requests r set status = 'done', video_id = vid
  where r.id = rid and r.status = 'open'
    and exists (select 1 from videos v where v.id = vid and v.shelf_id = r.shelf_id);
$$;
grant execute on function vote_request(uuid) to anon;
grant execute on function fulfil_request(uuid, uuid) to anon;

-- ---------------------------------------------------------------- file storage: public bucket, MP4 + JPEG, 50 MB cap
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shelf', 'shelf', true, 52428800, array['video/mp4', 'image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 52428800, allowed_mime_types = array['video/mp4', 'image/jpeg'];

drop policy if exists "shelf add files" on storage.objects;
create policy "shelf add files" on storage.objects for insert to anon
  with check (bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$'));

-- ---------------------------------------------------------------- the PEP shelf and its subjects
insert into shelves (id, name, description, sort) values
  ('pep', 'PEP', 'Short video lessons for the Primary Exit Profile, grades 4 to 6.', 1)
on conflict (id) do nothing;
insert into subjects (shelf_id, name, sort) values
  ('pep', 'Mathematics', 10), ('pep', 'Science', 20), ('pep', 'Social Studies', 30), ('pep', 'Language Arts', 40)
on conflict (shelf_id, name) do nothing;
