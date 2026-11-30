-- Liberty Shorts, update 2: teachers remove their own videos; the admin page says exactly why email alerts are off
-- and whether Resend accepted each email. Run once, after accounts.sql (SQL Editor > New query > paste > Run).
-- Running it again is safe.

-- ================================================================ a teacher removes a video they added (only theirs)
/** Deletes the video row (its view counts go with it; a request it fulfilled stays "made") and returns the two file
    paths, which the page then deletes through the Storage API (Supabase doesn't allow deleting files in SQL). */
create or replace function remove_video(vid uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v videos;
begin
  select * into v from videos where id = vid;
  if not found then raise exception 'That video isn''t there any more.'; end if;
  if v.created_by is null or v.created_by <> auth.uid() then raise exception 'Only the teacher who added a video can remove it.'; end if;
  delete from videos where id = vid;
  return jsonb_build_object('file', v.file, 'thumb', v.thumb);
end $$;
revoke execute on function remove_video(uuid) from public, anon;
grant execute on function remove_video(uuid) to authenticated;

-- each uploader can delete their own files (storage.objects.owner is set to the uploader's account)
drop policy if exists "teachers remove own files" on storage.objects;
create policy "teachers remove own files" on storage.objects for delete to authenticated
  using (bucket_id = 'shelf' and owner = auth.uid());

-- ================================================================ email alerts: say what's missing, and what Resend replied
alter table alerts add column if not exists request_id bigint;   -- the pg_net request, to look up Resend's answer

create or replace function notify_owner(kind text, subject text, body text) returns void
language plpgsql security definer set search_path = public as $$
declare aid bigint; k text; cfg alert_settings; rid bigint;
begin
  insert into alerts (kind, subject, body) values (kind, subject, body) returning id into aid;
  begin
    select * into cfg from alert_settings where id = 1;
    select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' order by created_at desc limit 1;
    if k is null or nullif(trim(cfg.send_to), '') is null then return; end if;
    if (select count(*) from alerts where emailed and created_at > now() - interval '1 hour') >= 20 then return; end if;
    select net.http_post(
      url     := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || trim(k), 'Content-Type', 'application/json'),
      body    := jsonb_build_object('from', cfg.sender, 'to', jsonb_build_array(trim(cfg.send_to)),
                   'subject', 'Liberty Shorts: ' || subject,
                   'text', body || E'\n\nOpen the admin page: ' || cfg.site || '#/admin')) into rid;
    update alerts set emailed = true, request_id = rid where id = aid;
  exception when others then
    raise warning 'Liberty Shorts alert email not sent: %', sqlerrm;
  end;
end $$;
revoke all on function notify_owner(text, text, text) from public, anon, authenticated;

/** For the admin page: is each part of email set up, and what did Resend say to the last few emails? */
create or replace function admin_email_status() returns jsonb language plpgsql security definer set search_path = public as $$
declare has_key boolean := false; key_names text := ''; to_addr text; replies jsonb := '[]';
begin
  if not is_super() then raise exception 'Only the site owner can see this.'; end if;
  select nullif(trim(send_to), '') into to_addr from alert_settings where id = 1;
  begin
    has_key := exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key' and coalesce(decrypted_secret, '') <> '');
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
  return jsonb_build_object('send_to', to_addr is not null, 'key', has_key, 'secret_names', key_names,
    'pg_net', exists (select 1 from pg_extension where extname = 'pg_net'), 'replies', replies);
end $$;
revoke execute on function admin_email_status() from public, anon;
grant execute on function admin_email_status() to authenticated;

/** Send a test alert now (site owner only). */
create or replace function admin_test_email() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_super() then raise exception 'Only the site owner can do this.'; end if;
  perform notify_owner('test', 'Test alert', 'If you can read this, email alerts work.');
end $$;
revoke execute on function admin_test_email() from public, anon;
grant execute on function admin_test_email() to authenticated;
