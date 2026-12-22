-- The app role may only mark its own brand new organization as demonstration data; the banner cannot be switched off afterwards.
create function app.mark_demo(o uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_owner(o) then raise exception 'Not the owner' using errcode = '42501'; end if;
  update public.organizations set is_demo = true where id = o;
end $$;
revoke execute on function app.mark_demo(uuid) from public;
grant execute on function app.mark_demo(uuid) to authenticated;
