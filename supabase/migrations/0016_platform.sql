-- Phase 7: API keys, per-person permissions, event webhooks, saved reports, retention, account and workspace deletion.
insert into public.permissions values ('api.manage', 'Create API keys that act with your own access');
do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  if position($q$('admin','%')$q$ in d) = 0 then raise exception 'seed_role_permissions changed'; end if; -- admins get every permission by pattern
end $$;
insert into public.role_permissions (org_id, role, permission) select id, 'admin', 'api.manage' from public.organizations on conflict do nothing;

-- ---------------------------------------------------------------- access through an API key
-- A request made with a key runs as the person who created it, with app.key set for the transaction. Every permission check
-- goes through the functions below, so a key can never do more than its scopes, its workspace and its business allow.
create function app.key() returns jsonb language sql stable set search_path = '' as $$ select nullif(current_setting('app.key', true), '')::jsonb $$;

create table public.member_permissions (
  org_id uuid not null, user_id uuid not null, permission text not null references public.permissions(key) on delete cascade, allowed boolean not null,
  primary key (org_id, user_id, permission), foreign key (org_id, user_id) references public.memberships(org_id, user_id) on delete cascade
);
create or replace function app.has_permission(o uuid, perm text) returns boolean language sql stable security definer set search_path = '' as $$
  select (app.key() is null or (app.key()->>'org' = o::text and app.key()->'scopes' ? perm)) and exists (
    select 1 from public.memberships m where m.user_id = auth.uid() and m.org_id = o
      and (m.role = 'owner' or coalesce(
        (select p.allowed from public.member_permissions p where p.org_id = m.org_id and p.user_id = m.user_id and p.permission = perm),
        exists (select 1 from public.role_permissions rp where rp.org_id = m.org_id and rp.role = m.role and rp.permission = perm))))
$$;
create or replace function app.is_owner(o uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.key() is null and exists (select 1 from public.memberships where user_id = auth.uid() and org_id = o and role = 'owner')
$$;
create or replace function app.member_orgs() returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(org_id), '{}') from public.memberships where user_id = auth.uid() and (app.key() is null or app.key()->>'org' = org_id::text)
$$;
create or replace function app.full_orgs(perm text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(org_id), '{}') from public.memberships
  where user_id = auth.uid() and (all_businesses or role = 'owner') and app.key()->>'business' is null and app.has_permission(org_id, perm)
$$;
create or replace function app.businesses_with(perm text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.id), '{}') from (
    select bm.business_id as id from public.business_memberships bm
      where bm.user_id = auth.uid() and (app.key()->>'business' is null or app.key()->>'business' = bm.business_id::text) and app.has_permission(bm.org_id, perm)
    union -- a key limited to one business, made by someone who sees them all
    select b.id from public.businesses b join public.memberships m on m.org_id = b.org_id and m.user_id = auth.uid() and (m.all_businesses or m.role = 'owner')
      where b.id::text = app.key()->>'business' and app.has_permission(b.org_id, perm)) x
$$;
-- "I created it" must not reach past the business a key is limited to.
alter policy read on public.contacts using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[])
  or (created_by = (select auth.uid()) and (select app.key())->>'business' is null and org_id = any((select app.orgs_with('contacts.read'))::uuid[]))
  or exists (select 1 from public.contact_business_relationships r where r.contact_id = contacts.id and r.business_id = any((select app.businesses_with('contacts.read'))::uuid[])));
alter policy read on public.companies using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[])
  or (created_by = (select auth.uid()) and (select app.key())->>'business' is null and org_id = any((select app.orgs_with('contacts.read'))::uuid[]))
  or exists (select 1 from public.company_businesses r where r.company_id = companies.id and r.business_id = any((select app.businesses_with('contacts.read'))::uuid[])));

-- Offered scopes leave out deleting, sending, members, settings and money movements, so no key can ever carry them.
create table public.api_keys (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid, user_id uuid not null default auth.uid(),
  name text not null check (length(btrim(name)) between 1 and 80), prefix text not null check (length(prefix) between 4 and 20), token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['contacts.read','contacts.write','deals.read','deals.write','tasks.read','tasks.write','products.read','invoices.read','sponsorships.read','research.read','reports.read',
    'marketing.read','email.read','email.write','proposals.read','proposals.write','workflows.read','workflows.write','ai.use']),
  expires_at timestamptz, last_used_at timestamptz, created_at timestamptz not null default now(),
  foreign key (org_id, user_id) references public.memberships(org_id, user_id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index api_keys_org on public.api_keys (org_id, created_at desc);
create function app.use_api_key(h text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k public.api_keys;
begin
  select * into k from public.api_keys where token_hash = h and (expires_at is null or expires_at > now());
  if not found then return null; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then update public.api_keys set last_used_at = now() where id = k.id; end if;
  return jsonb_build_object('id', k.id, 'org', k.org_id, 'user', k.user_id, 'name', k.name, 'scopes', to_jsonb(k.scopes), 'business', k.business_id);
end $$;
alter table public.audit_logs add column via text default (app.key()->>'name'); -- the key's name when a change came through the API

-- ---------------------------------------------------------------- events sent to other systems
alter table public.webhook_targets add column events text[] not null default '{}' check (cardinality(events) <= 40);
grant update (events) on public.webhook_targets to authenticated;
create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, target_id uuid not null, event text not null, event_key text not null,
  payload jsonb not null, status text not null default 'waiting' check (status in ('waiting','sent','failed')), error text, created_at timestamptz not null default now(), finished_at timestamptz,
  unique (target_id, event, event_key), foreign key (org_id, target_id) references public.webhook_targets(org_id, id) on delete cascade
);
create index webhook_deliveries_list on public.webhook_deliveries (org_id, created_at desc);
alter function app.emit(uuid, uuid[], text, text, jsonb) rename to emit_workflows;
create function app.emit(o uuid, b uuid[], p_event text, p_key text, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare t public.webhook_targets; d uuid;
begin
  -- Payloads hold ids only. The receiver reads the record through the API, with a key that limits what it may see.
  for t in select x.* from public.webhook_targets x join public.organizations g on g.id = x.org_id where x.org_id = o and not g.is_demo and p_event = any(x.events) and x.created_by is not null and (x.business_id is null or x.business_id = any(b)) loop
    insert into public.webhook_deliveries (org_id, target_id, event, event_key, payload) values (o, t.id, p_event, p_key, jsonb_build_object('event', p_event, 'created_at', now(), 'business_ids', to_jsonb(b), 'data', p_data, 'api_key', app.key()->>'name'))
      on conflict do nothing returning id into d;
    if d is not null then insert into public.background_jobs (org_id, kind, payload, run_as, max_attempts) values (o, 'webhook.event', jsonb_build_object('delivery_id', d), t.created_by, 6); end if;
  end loop;
  perform app.emit_workflows(o, b, p_event, p_key, p_data);
end $$;
create function app.finish_delivery(d uuid, p_error text, p_final boolean) returns void language sql security definer set search_path = '' as $$
  update public.webhook_deliveries x set status = case when p_error is null then 'sent' when p_final then 'failed' else 'waiting' end, error = p_error, finished_at = case when p_error is null or p_final then now() end
  from public.webhook_targets t where x.id = d and t.id = x.target_id and app.in_business(t.org_id, t.business_id, 'workflows.write')
$$;

-- ---------------------------------------------------------------- saved reports
create table public.saved_reports (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid, name text not null check (length(btrim(name)) between 1 and 120),
  spec jsonb not null check (jsonb_typeof(spec) = 'object' and length(spec::text) <= 5000), shared boolean not null default false, schedule text check (schedule in ('daily','weekly','monthly')), next_run_at timestamptz,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), check ((schedule is null) = (next_run_at is null)),
  foreign key (org_id, created_by) references public.memberships(org_id, user_id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index saved_reports_due on public.saved_reports (next_run_at) where next_run_at is not null;
create table public.report_runs (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, report_id uuid not null, result jsonb not null, created_at timestamptz not null default now(),
  foreign key (org_id, report_id) references public.saved_reports(org_id, id) on delete cascade
);
create index report_runs_list on public.report_runs (report_id, created_at desc);

-- ---------------------------------------------------------------- retention and deletion
alter table public.organizations add column retention_months int check (retention_months between 3 and 120);
create function app.set_retention(o uuid, months int) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_owner(o) then raise exception 'Only an owner can change how long history is kept' using errcode = 'P0001'; end if;
  update public.organizations set retention_months = months where id = o;
  insert into public.audit_logs (org_id, actor_id, action, entity_type, entity_id, changes) values (o, auth.uid(), 'update', 'organizations', o, jsonb_build_object('retention_months', jsonb_build_array(null, months)));
end $$;
-- Technical history only. Contacts, deals, email, invoices and files stay until someone deletes them.
create function app.apply_retention() returns void language plpgsql security definer set search_path = '' as $$
declare g record; cut timestamptz;
begin
  for g in select id, retention_months from public.organizations where retention_months is not null loop
    cut := now() - make_interval(months => g.retention_months);
    delete from public.audit_logs where org_id = g.id and created_at < cut;
    delete from public.workflow_runs where org_id = g.id and finished_at < cut;
    delete from public.webhook_deliveries where org_id = g.id and finished_at < cut;
    delete from public.background_jobs where org_id = g.id and finished_at < cut;
    delete from public.ai_conversations where org_id = g.id and updated_at < cut;
    delete from public.notifications where org_id = g.id and created_at < cut;
    delete from public.report_runs where org_id = g.id and created_at < cut;
  end loop;
end $$;
create function app.delete_organization(o uuid, p_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_owner(o) then raise exception 'Only an owner can delete the workspace' using errcode = 'P0001'; end if;
  delete from public.organizations where id = o and name = p_name;
  if not found then raise exception 'The name does not match' using errcode = 'P0001'; end if;
end $$;
create function app.delete_account() returns void language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  if app.key() is not null or auth.uid() is null then raise exception 'Not permitted' using errcode = '42501'; end if;
  select g.name into n from public.memberships m join public.organizations g on g.id = m.org_id where m.user_id = auth.uid() and m.role = 'owner'
    and not exists (select 1 from public.memberships x where x.org_id = m.org_id and x.role = 'owner' and x.user_id <> m.user_id) limit 1;
  if n is not null then raise exception 'You are the only owner of "%". Make someone else an owner or delete that workspace first', n using errcode = 'P0001'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------------------------------------------------------------- access
do $$ declare t text; f text; begin
  foreach t in array array['member_permissions','api_keys','webhook_deliveries','saved_reports','report_runs'] loop execute format('alter table public.%I enable row level security', t); end loop;
  foreach f in array array['use_api_key(text)','key()','finish_delivery(uuid,text,boolean)','set_retention(uuid,int)','apply_retention()','delete_organization(uuid,text)','delete_account()','emit(uuid,uuid[],text,text,jsonb)','emit_workflows(uuid,uuid[],text,text,jsonb)'] loop execute format('revoke execute on function app.%s from public', f); end loop;
end $$;
grant execute on function app.use_api_key(text) to anon;
grant execute on function app.key(), app.finish_delivery(uuid,text,boolean), app.set_retention(uuid,int), app.delete_organization(uuid,text), app.delete_account() to authenticated;
create trigger audit after insert or update or delete on public.member_permissions for each row execute function app.audit();
create trigger audit after insert or delete on public.api_keys for each row execute function app.audit();
create trigger audit after insert or update or delete on public.saved_reports for each row execute function app.audit();
create trigger touch before update on public.saved_reports for each row execute function app.touch_updated_at();

create policy read on public.member_permissions for select to authenticated using (user_id = (select auth.uid()) or org_id = any((select app.full_orgs('members.manage'))::uuid[]));
create policy manage on public.member_permissions for all to authenticated using (app.is_owner(org_id)) with check (app.is_owner(org_id));
grant select, insert, delete on public.member_permissions to authenticated;

-- Nobody can put a permission in a key that they do not hold, and a key cannot make or read keys.
create policy read on public.api_keys for select to authenticated using ((select app.key()) is null and (user_id = (select auth.uid()) or org_id = any((select app.full_orgs('members.manage'))::uuid[])));
create policy add on public.api_keys for insert to authenticated with check (user_id = (select auth.uid()) and org_id = any((select app.orgs_with('api.manage'))::uuid[])
  and not exists (select 1 from unnest(scopes) s where not app.has_permission(org_id, s)) and (business_id is null or exists (select 1 from public.businesses b where b.id = business_id)));
create policy remove on public.api_keys for delete to authenticated using ((select app.key()) is null and (user_id = (select auth.uid()) or org_id = any((select app.full_orgs('members.manage'))::uuid[])));
grant select (id, org_id, business_id, user_id, name, prefix, scopes, expires_at, last_used_at, created_at), insert, delete on public.api_keys to authenticated;

create policy change on public.webhook_targets for update to authenticated using (app.in_business(org_id, business_id, 'settings.manage'));
create policy read on public.webhook_deliveries for select to authenticated using (exists (select 1 from public.webhook_targets t where t.id = target_id));
grant select on public.webhook_deliveries to authenticated;

-- A shared report shares its definition. The figures are always computed with the access of whoever opens it.
create policy read on public.saved_reports for select to authenticated using (org_id = any((select app.orgs_with('reports.read'))::uuid[]) and (created_by = (select auth.uid()) or shared));
create policy manage on public.saved_reports for all to authenticated using (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('reports.read'))::uuid[])) with check (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('reports.read'))::uuid[]));
grant select, insert, update, delete on public.saved_reports to authenticated;
create policy own on public.report_runs for all to authenticated using (exists (select 1 from public.saved_reports r where r.id = report_id and r.created_by = (select auth.uid()))) with check (exists (select 1 from public.saved_reports r where r.id = report_id and r.created_by = (select auth.uid()) and r.org_id = org_id));
grant select, insert, delete on public.report_runs to authenticated;

create index tasks_done on public.tasks (org_id, completed_at) where completed_at is not null;
create index email_messages_sent on public.email_messages (org_id, sent_at) where sent_at is not null;
create index contacts_added on public.contacts (org_id, created_at desc) where archived_at is null;
