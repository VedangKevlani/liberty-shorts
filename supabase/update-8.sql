-- Liberty Shorts, update 8: stay inside Supabase's and Resend's free limits. Run once, after update-7.sql (SQL Editor
-- > New query > paste > Run). Safe to run again.
--
--   Storage (1 GB free)    Uploads stop while the shelf's files are within 60 MB of the limit (one more video could
--                          go over). The studio says so before uploading, and the site owner is emailed at 80%.
--   Downloads (5 GB free   Every view and download is counted, so this month's traffic can be estimated: each one is
--   a month)               counted as the whole video (an overestimate: part-watched videos and the CDN's cache
--                          are counted in full). The site owner is emailed at 60% and 85%.
--   Database (500 MB)      The site owner is emailed at 80%.
--   Emails (Resend free:   At most 20 an hour and now also 90 a day (90 x 31 = 2,790 a month). Every alert is still
--   100 a day, 3,000 a     listed on the admin page.
--   month)
-- The checks run every 30 minutes from the shrink job (tools/shrink.mjs) and whenever the admin page opens. Each
-- warning is emailed once a month. The admin page shows all three as bars ("Free limits").
-- If Supabase's free limits change, change them here: update usage_limits set storage_bytes = ..., ...;

create table if not exists usage_limits (
  id            int primary key default 1 check (id = 1),
  storage_bytes bigint not null default 1073741824,    -- 1 GB
  egress_bytes  bigint not null default 5368709120,    -- 5 GB a month
  db_bytes      bigint not null default 524288000      -- 500 MB
);
alter table usage_limits enable row level security;   -- no policies: read through the functions below
insert into usage_limits (id) values (1) on conflict (id) do nothing;

create table if not exists usage_alerts (
  kind  text not null,
  month text not null,
  primary key (kind, month)
);
alter table usage_alerts enable row level security;   -- no policies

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

-- teachers' uploads stop when storage is nearly full (the robot's shrinking only ever frees space, so it isn't stopped)
drop policy if exists "teachers add files" on storage.objects;
create policy "teachers add files" on storage.objects for insert to authenticated
  with check (is_teacher() and bucket_id = 'shelf' and (name ~ '^videos/[a-z0-9-]+\.mp4$' or name ~ '^thumbs/[a-z0-9-]+\.jpg$'
              or name ~ '^lessons/[a-z0-9-]+\.json$') and public.shelf_has_room());

/** Storage, this month's estimated downloads and database size, each with its limit (site owner and robot). */
create or replace function usage_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l usage_limits; month_start timestamptz := date_trunc('month', now());
begin
  if not (is_super() or is_robot()) then raise exception 'Only the site owner can see this.'; end if;
  select * into l from usage_limits where id = 1;
  return jsonb_build_object(
    'storage', storage_bytes(), 'storage_limit', l.storage_bytes,
    -- every view and download this month, counted as the whole video file, plus the page's small reads (a rough 2%)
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

-- ================================================================ emails: also at most 90 a day (Resend's free plan: 100 a day, 3,000 a month)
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
