-- Background work can leave a notification for the person it runs as, and nobody else.
create function app.notify_self(o uuid, p_title text, p_body text, p_href text) returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (org_id, user_id, title, body, href) select o, auth.uid(), left(p_title, 200), left(p_body, 500), p_href where o = any(app.member_orgs()) and p_href ~ '^/[a-z]'
$$;
revoke execute on function app.notify_self(uuid,text,text,text) from public; grant execute on function app.notify_self(uuid,text,text,text) to authenticated;
