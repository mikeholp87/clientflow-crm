-- MFA check and a shared rate limiter usable before sign-in.
create function app.mfa_enrolled() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors where user_id = auth.uid() and status = 'verified') $$;

create table public.rate_limits (key text primary key, window_start timestamptz not null, hits int not null);
alter table public.rate_limits enable row level security; -- no policies: only the function below touches it

create function app.rate_limit(k text, max_hits int, window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare h int;
begin
  insert into public.rate_limits as r values (k, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => window_seconds) then now() else r.window_start end
  returning hits into h;
  return h <= max_hits;
end $$;
revoke execute on function app.mfa_enrolled(), app.rate_limit(text,int,int) from public;
grant usage on schema app to anon;
grant execute on function app.rate_limit(text,int,int) to anon, authenticated, service_role;
grant execute on function app.mfa_enrolled() to authenticated;
