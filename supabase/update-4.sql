-- Liberty Shorts, update 4: teachers can delete requests. Run once, after update-3.sql (SQL Editor > New query >
-- paste > Run). Safe to run again.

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
