-- Limits that hold for every request made with an API key, whatever a permissive policy would allow.
-- Policies written before keys existed read memberships directly or let people see rows they created.
create policy key_limit on public.businesses as restrictive for all to authenticated using (
  (select app.key()) is null or (org_id::text = (select app.key())->>'org' and ((select app.key())->>'business' is null or id::text = (select app.key())->>'business')));
do $$ declare t text; begin
  foreach t in array array['deals','activities','tasks','notes'] loop
    execute format('create policy key_limit on public.%I as restrictive for all to authenticated using ((select app.key())->>''business'' is null or business_id::text = (select app.key())->>''business'')', t);
  end loop;
  -- Never through a key: queueing arbitrary jobs, membership, personal data and signed-in-only settings.
  foreach t in array array['background_jobs','memberships','notifications','saved_views','user_preferences','ai_conversations','saved_reports','report_runs'] loop
    execute format('create policy no_key_%s on public.%I as restrictive for %s to authenticated %s', case when t in ('background_jobs') then 'insert' else 'all' end, t,
      case when t = 'background_jobs' then 'insert' when t = 'memberships' then 'delete' else 'all' end, case when t = 'background_jobs' then 'with check ((select app.key()) is null)' else 'using ((select app.key()) is null)' end);
  end loop;
end $$;
-- A key may write an email draft. Only a signed-in person can approve one for sending.
create function app.no_key_sending() returns trigger language plpgsql set search_path = '' as $$
begin
  if nullif(current_setting('app.key', true), '') is not null and new.direction = 'out' and new.status <> 'draft' then raise exception 'Email must be approved by a signed-in person' using errcode = '42501'; end if;
  return new;
end $$;
create trigger no_key_sending before insert or update of status on public.email_messages for each row execute function app.no_key_sending();

alter table public.workflows add column minutes_saved numeric(6,1) check (minutes_saved between 0 and 10000);
grant update (minutes_saved) on public.workflows to authenticated;
drop index public.contacts_added; -- contacts_list already covers it
