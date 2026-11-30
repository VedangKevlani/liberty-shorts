-- Liberty Shorts, update 3. Run once, after update-2.sql (SQL Editor > New query > paste > Run). Safe to run again.
--   1. The Resend key is found whatever it was called in the Vault: "resend_api_key" if there is one, otherwise any
--      Vault secret whose value looks like a Resend key (starts with re_).
--   2. Videos added before accounts existed have no owner, so nobody could remove them. They now belong to the site
--      owner, who gets the Remove button on them.

/** The Resend key from the Vault, or null. */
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
revoke execute on function admin_email_status() from public, anon;
grant execute on function admin_email_status() to authenticated;

-- videos from before accounts: the site owner's
update videos set created_by = (select id from profiles where role = 'super' order by created_at limit 1)
where created_by is null and exists (select 1 from profiles where role = 'super');
