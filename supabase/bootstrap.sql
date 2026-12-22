-- Roles and schemas that managed Supabase already provides. Used only for local and self-hosted Postgres.
-- Idempotent. Passwords here are for loopback development; docker-compose overrides them.
do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select from pg_roles where rolname = 'supabase_auth_admin') then
    create role supabase_auth_admin login noinherit createrole password 'dev';
  end if;
  -- The web app logs in as crm_app, which owns nothing and can only become "authenticated" (RLS always applies).
  if not exists (select from pg_roles where rolname = 'crm_app') then
    create role crm_app login noinherit password 'dev';
  end if;
end $$;
grant authenticated, anon to crm_app;
create schema if not exists auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path = auth;
grant usage on schema auth to authenticated, service_role;
