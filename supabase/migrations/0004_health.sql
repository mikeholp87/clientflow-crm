create function app.worker_alive() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.worker_heartbeats where seen_at > now() - interval '1 minute') $$;
revoke execute on function app.worker_alive() from public;
do $$ begin
  -- crm_app is NOINHERIT, so the health check needs its own grant.
  if exists (select from pg_roles where rolname = 'crm_app') then
    grant usage on schema app to crm_app;
    grant execute on function app.worker_alive() to crm_app;
  end if;
end $$;
