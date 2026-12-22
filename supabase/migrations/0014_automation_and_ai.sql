-- Phase 5: workflows, sequences, outgoing webhooks, suppression, AI assistant.
insert into public.permissions values ('workflows.read','View workflows, sequences and their logs'), ('workflows.write','Create, publish and run workflows and sequences');
do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  execute replace(d, $q$('admin','%'),$q$, $q$('admin','%'),('sales_manager','workflows.%'),('marketing_manager','workflows.%'),('sales_rep','workflows.read'),('support','workflows.read'),$q$);
end $$;
insert into public.role_permissions (org_id, role, permission)
  select o.id, x.r::public.app_role, p.key from public.organizations o
    cross join (values ('admin','workflows.%'),('sales_manager','workflows.%'),('marketing_manager','workflows.%'),('sales_rep','workflows.read'),('support','workflows.read')) x(r, pat)
    join public.permissions p on p.key like x.pat on conflict do nothing;

-- ---------------------------------------------------------------- tables
-- A sequence is a workflow that is started for one contact at a time and stops by itself when the contact answers.
create table public.workflows (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid,
  kind text not null default 'workflow' check (kind in ('workflow','sequence')), name text not null check (length(btrim(name)) between 1 and 120), description text not null default '' check (length(description) <= 1000),
  template text, draft jsonb not null check (jsonb_typeof(draft) = 'object'), -- trigger, match, nodes and edges being edited
  status text not null default 'draft' check (status in ('draft','active','paused')), version int not null default 0,
  trigger text, match jsonb not null default '{}', config jsonb not null default '{}', -- copied from the published version
  run_as uuid, next_run_at timestamptz, daily_limit int not null default 200 check (daily_limit between 1 and 10000), limited_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), check (status = 'draft' or (version > 0 and run_as is not null)),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index workflows_trigger on public.workflows (org_id, trigger) where status = 'active';
create index workflows_due on public.workflows (next_run_at) where status = 'active' and next_run_at is not null;
create table public.workflow_versions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, workflow_id uuid not null, version int not null,
  graph jsonb not null, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (workflow_id, version), foreign key (org_id, workflow_id) references public.workflows(org_id, id) on delete cascade
);
create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, workflow_id uuid not null, business_id uuid,
  kind text not null, version int not null, graph jsonb, -- set only for test runs, which use the unpublished draft
  test boolean not null default false, status text not null default 'running' check (status in ('running','waiting','approval','succeeded','failed','canceled')),
  event text not null, event_key text not null, data jsonb not null default '{}', chain uuid[] not null default '{}',
  contact_id uuid, company_id uuid, deal_id uuid, node_id text, attempts int not null default 0, wait_for uuid, resume_at timestamptz, error text,
  run_as uuid not null, created_at timestamptz not null default now(), finished_at timestamptz,
  unique (org_id, id), unique (workflow_id, event_key), foreign key (org_id, workflow_id) references public.workflows(org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id),
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete set null (deal_id)
);
create index workflow_runs_list on public.workflow_runs (org_id, created_at desc);
create index workflow_runs_recent on public.workflow_runs (workflow_id, created_at desc);
create index workflow_runs_waiting on public.workflow_runs (wait_for) where wait_for is not null;
create unique index workflow_runs_enrolled on public.workflow_runs (workflow_id, contact_id) where kind = 'sequence' and not test and status in ('running','waiting','approval');
create index workflow_runs_contact on public.workflow_runs (contact_id) where kind = 'sequence' and status in ('running','waiting','approval');
-- Each step of a run happens at most once, which is what stops a repeated job from repeating an outside action.
create table public.workflow_steps (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, run_id uuid not null, node_id text not null, type text not null,
  status text not null check (status in ('running','done','skipped','failed')), output jsonb not null default '{}', error text, created_at timestamptz not null default now(), finished_at timestamptz,
  unique (run_id, node_id), foreign key (org_id, run_id) references public.workflow_runs(org_id, id) on delete cascade
);
create table public.workflow_hooks (workflow_id uuid primary key references public.workflows(id) on delete cascade, token_hash text not null, last_received_at timestamptz);

create table public.webhook_targets (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid,
  kind text not null check (kind in ('webhook','n8n')), name text not null check (length(btrim(name)) between 1 and 120), url text not null check (url ~* '^https?://' and length(url) <= 1000),
  last_ok_at timestamptz, last_error text, last_error_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create table public.webhook_target_secrets (target_id uuid primary key references public.webhook_targets(id) on delete cascade, cipher text not null);

create table public.suppressions (
  org_id uuid not null references public.organizations(id) on delete cascade, email public.citext not null, reason text not null check (reason in ('bounced','unsubscribed','complaint','manual')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), primary key (org_id, email)
);
alter table public.contact_business_relationships add column unsubscribe_token uuid not null default gen_random_uuid();
create unique index relationships_unsubscribe on public.contact_business_relationships (unsubscribe_token);
alter table public.mailboxes add column daily_limit int not null default 50 check (daily_limit between 1 and 2000);
alter table public.email_templates add column category text not null default '' check (length(category) <= 60);
grant update (daily_limit) on public.mailboxes to authenticated;

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, user_id uuid not null default auth.uid(),
  title text not null check (length(title) between 1 and 200), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, id)
);
create index ai_conversations_mine on public.ai_conversations (user_id, updated_at desc);
create table public.ai_messages (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, conversation_id uuid not null,
  role text not null check (role in ('user','assistant')), body text not null check (length(body) <= 100000), refs jsonb not null default '[]', tools jsonb not null default '[]', created_at timestamptz not null default clock_timestamp(),
  foreign key (org_id, conversation_id) references public.ai_conversations(org_id, id) on delete cascade
);
create index ai_messages_thread on public.ai_messages (conversation_id, created_at);
-- What the assistant proposed. Nothing happens until the same person confirms it.
create table public.ai_actions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, conversation_id uuid not null, user_id uuid not null default auth.uid(),
  kind text not null, input jsonb not null, summary text not null check (length(summary) <= 1000), status text not null default 'proposed' check (status in ('proposed','done','dismissed')), href text,
  created_at timestamptz not null default clock_timestamp(), decided_at timestamptz,
  foreign key (org_id, conversation_id) references public.ai_conversations(org_id, id) on delete cascade
);

-- ---------------------------------------------------------------- access
do $$ declare t text; begin
  foreach t in array array['workflows','workflow_versions','workflow_runs','workflow_steps','workflow_hooks','webhook_targets','webhook_target_secrets','suppressions','ai_conversations','ai_messages','ai_actions'] loop
    execute format('alter table public.%I enable row level security', t); end loop;
  foreach t in array array['workflows','webhook_targets','ai_conversations'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t); end loop;
  foreach t in array array['workflows','webhook_targets','suppressions','ai_actions'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
  foreach t in array array['workflows','workflow_runs','webhook_targets'] loop
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.full_orgs(''workflows.read''))::uuid[]) or business_id = any((select app.businesses_with(''workflows.read''))::uuid[]))', t); end loop;
end $$;
create policy add on public.workflows for insert to authenticated with check (app.in_business(org_id, business_id, 'workflows.write') and status = 'draft' and version = 0 and run_as is null);
create policy edit on public.workflows for update to authenticated using (app.in_business(org_id, business_id, 'workflows.write')) with check (app.in_business(org_id, business_id, 'workflows.write'));
create policy remove on public.workflows for delete to authenticated using (app.in_business(org_id, business_id, 'workflows.write'));
grant select, insert, delete on public.workflows to authenticated;
grant update (name, description, draft, daily_limit) on public.workflows to authenticated; -- publishing goes through a function
create policy read on public.workflow_versions for select to authenticated using (exists (select 1 from public.workflows w where w.id = workflow_id));
grant select on public.workflow_versions to authenticated;
-- Runs are written by the worker acting as the person who published the workflow.
create policy test on public.workflow_runs for insert to authenticated with check (test and run_as = (select auth.uid()) and exists (select 1 from public.workflows w where w.id = workflow_id and app.in_business(w.org_id, w.business_id, 'workflows.write')));
create policy work on public.workflow_runs for update to authenticated using (run_as = (select auth.uid()) and app.in_business(org_id, business_id, 'workflows.write'));
grant select, insert on public.workflow_runs to authenticated;
grant update (status, node_id, attempts, wait_for, resume_at, error, finished_at, contact_id, company_id, deal_id, data) on public.workflow_runs to authenticated;
create policy read on public.workflow_steps for select to authenticated using (exists (select 1 from public.workflow_runs r where r.id = run_id));
create policy work on public.workflow_steps for all to authenticated using (exists (select 1 from public.workflow_runs r where r.id = run_id and r.run_as = (select auth.uid()))) with check (exists (select 1 from public.workflow_runs r where r.id = run_id and r.run_as = (select auth.uid())));
grant select, insert, update, delete on public.workflow_steps to authenticated;
create policy manage on public.webhook_targets for all to authenticated using (app.in_business(org_id, business_id, 'settings.manage')) with check (app.in_business(org_id, business_id, 'settings.manage'));
grant select, insert, delete on public.webhook_targets to authenticated;
create policy read on public.suppressions for select to authenticated using (org_id = any((select app.orgs_with('email.read'))::uuid[]));
create policy manage on public.suppressions for all to authenticated using (org_id = any((select app.full_orgs('email.write'))::uuid[])) with check (org_id = any((select app.full_orgs('email.write'))::uuid[]));
grant select, insert, delete on public.suppressions to authenticated;
create policy mine on public.ai_conversations for all to authenticated using (user_id = (select auth.uid()) and org_id = any((select app.orgs_with('ai.use'))::uuid[])) with check (user_id = (select auth.uid()) and org_id = any((select app.orgs_with('ai.use'))::uuid[]));
create policy mine on public.ai_messages for all to authenticated using (exists (select 1 from public.ai_conversations c where c.id = conversation_id)) with check (exists (select 1 from public.ai_conversations c where c.id = conversation_id));
create policy mine on public.ai_actions for all to authenticated using (user_id = (select auth.uid()) and exists (select 1 from public.ai_conversations c where c.id = conversation_id)) with check (user_id = (select auth.uid()) and exists (select 1 from public.ai_conversations c where c.id = conversation_id));
grant select, insert, update, delete on public.ai_conversations to authenticated;
grant select, insert on public.ai_messages, public.ai_actions to authenticated;
grant update (status, href, decided_at) on public.ai_actions to authenticated;

-- ---------------------------------------------------------------- starting runs
create function app.start_run(w public.workflows, p_business uuid, p_key text, p_event text, p_data jsonb, p_chain uuid[]) returns uuid language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if (select count(*) from public.workflow_runs x where x.workflow_id = w.id and not x.test and x.created_at > now() - interval '1 day') >= w.daily_limit then
    update public.workflows set limited_at = now() where id = w.id; return null;
  end if;
  insert into public.workflow_runs (org_id, workflow_id, business_id, kind, version, event, event_key, data, chain, contact_id, company_id, deal_id, run_as)
    values (w.org_id, w.id, coalesce(w.business_id, p_business), w.kind, w.version, p_event, p_key, p_data, p_chain, (p_data->>'contact_id')::uuid, (p_data->>'company_id')::uuid, (p_data->>'deal_id')::uuid, w.run_as)
    on conflict do nothing returning id into r;
  if r is not null then
    insert into public.background_jobs (org_id, kind, payload, run_as, max_attempts) values (w.org_id, 'workflow.run', jsonb_build_object('run_id', r), w.run_as, 5);
  end if;
  return r;
end $$;
-- Finds the published workflows that listen for this event. A workflow never starts itself again, directly or through others, and a chain is at most three deep.
create function app.emit(o uuid, b uuid[], p_event text, p_key text, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare w public.workflows; c uuid[] := '{}';
begin
  if not exists (select 1 from public.workflows x where x.org_id = o and x.trigger = p_event and x.status = 'active') then return; end if;
  select r.chain || r.workflow_id into c from public.workflow_runs r where r.id = nullif(current_setting('app.workflow_run', true), '')::uuid;
  c := coalesce(c, '{}');
  if cardinality(c) >= 3 then return; end if;
  for w in select * from public.workflows x where x.org_id = o and x.trigger = p_event and x.status = 'active' and (x.business_id is null or x.business_id = any(b)) and x.match <@ p_data and x.id <> all(c) loop
    perform app.start_run(w, b[1], p_key, p_event, p_data, c);
  end loop;
end $$;

create function app.emit_contact_created() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.contacts where id = new.id) then
    perform app.emit(new.org_id, array(select business_id from public.contact_business_relationships where contact_id = new.id), 'contact.created', 'contact:' || new.id, jsonb_build_object('contact_id', new.id, 'company_id', new.company_id));
  end if;
  return null;
end $$;
-- Deferred to the end of the transaction, when the contact's businesses and email addresses have been saved too.
create constraint trigger emit_created after insert on public.contacts deferrable initially deferred for each row execute function app.emit_contact_created();
create function app.emit_contact_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare b uuid[] := array(select business_id from public.contact_business_relationships where contact_id = new.id); d jsonb := jsonb_build_object('contact_id', new.id, 'company_id', new.company_id, 'lead_status', new.lead_status, 'lifecycle_stage', new.lifecycle_stage);
begin
  if (new.first_name, new.last_name, new.company_id, new.job_title, new.lifecycle_stage, new.lead_status, new.owner_id, new.custom) is distinct from (old.first_name, old.last_name, old.company_id, old.job_title, old.lifecycle_stage, old.lead_status, old.owner_id, old.custom) then
    perform app.emit(new.org_id, b, 'contact.updated', 'contact:' || new.id || ':' || txid_current(), d); end if;
  if new.lead_status = 'qualified' and old.lead_status <> 'qualified' then perform app.emit(new.org_id, b, 'lead.qualified', 'qualified:' || new.id || ':' || txid_current(), d); end if;
  if new.lead_score is distinct from old.lead_score and new.lead_score is not null then perform app.emit(new.org_id, b, 'lead.score_changed', 'score:' || new.id || ':' || txid_current(), d || jsonb_build_object('previous_score', old.lead_score)); end if;
  if new.archived_at is not null and old.archived_at is null then perform app.stop_sequences(new.org_id, new.id, null, 'The contact was archived'); end if;
  return null;
end $$;
create function app.emit_deal() returns trigger language plpgsql security definer set search_path = '' as $$
declare d jsonb := jsonb_build_object('deal_id', new.id, 'contact_id', new.primary_contact_id, 'company_id', new.company_id, 'pipeline_id', new.pipeline_id, 'stage_id', new.stage_id, 'status', new.status);
begin
  if tg_op = 'INSERT' then perform app.emit(new.org_id, array[new.business_id], 'deal.created', 'deal:' || new.id, d);
  elsif new.stage_id <> old.stage_id then
    perform app.emit(new.org_id, array[new.business_id], 'deal.stage_changed', 'stage:' || new.id || ':' || txid_current(), d);
    if new.status <> 'open' and old.status = 'open' and new.primary_contact_id is not null then perform app.stop_sequences(new.org_id, new.primary_contact_id, new.business_id, 'The deal was closed'); end if;
  end if;
  return null;
end $$;
create function app.emit_email() returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.email_threads; d jsonb;
begin
  select * into t from public.email_threads where id = new.thread_id;
  perform app.stop_sequences(t.org_id, t.contact_id, t.business_id, 'The contact replied');
  d := jsonb_build_object('contact_id', t.contact_id, 'company_id', (select company_id from public.contacts where id = t.contact_id), 'thread_id', t.id, 'mailbox_id', t.mailbox_id, 'message_id', new.id);
  perform app.emit(t.org_id, array[t.business_id], 'email.received', 'email:' || new.id, d);
  if exists (select 1 from public.email_messages where thread_id = t.id and direction = 'out' and status = 'sent') then perform app.emit(t.org_id, array[t.business_id], 'email.reply', 'email:' || new.id, d); end if;
  return null;
end $$;
create function app.emit_meeting() returns trigger language plpgsql security definer set search_path = '' as $$
declare d jsonb := jsonb_build_object('meeting_id', new.id, 'contact_id', new.contact_id, 'deal_id', new.deal_id);
begin
  if new.status = 'scheduled' and (tg_op = 'INSERT' or old.status <> 'scheduled') then
    if new.contact_id is not null then perform app.stop_sequences(new.org_id, new.contact_id, new.business_id, 'A meeting was booked'); end if;
    perform app.emit(new.org_id, array[new.business_id], 'meeting.booked', 'meeting:' || new.id, d);
  elsif new.status = 'completed' and tg_op = 'UPDATE' and old.status <> 'completed' then perform app.emit(new.org_id, array[new.business_id], 'meeting.completed', 'meeting:' || new.id, d); end if;
  return null;
end $$;
create function app.emit_proposal() returns trigger language plpgsql security definer set search_path = '' as $$
declare d jsonb := jsonb_build_object('proposal_id', new.id, 'contact_id', new.contact_id, 'company_id', new.company_id, 'deal_id', new.deal_id, 'kind', new.kind);
begin
  if new.status is distinct from old.status and new.status = 'sent' then perform app.emit(new.org_id, array[new.business_id], 'proposal.sent', 'proposal:' || new.id || ':' || new.version, d);
  elsif new.status is distinct from old.status and new.status = 'accepted' then perform app.emit(new.org_id, array[new.business_id], 'proposal.accepted', 'proposal:' || new.id || ':' || new.version, d); end if;
  return null;
end $$;
create function app.emit_invoice() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'sent' and new.total_minor > 0 and new.paid_minor >= new.total_minor and old.paid_minor < old.total_minor then
    perform app.emit(new.org_id, array[new.business_id], 'invoice.paid', 'invoice:' || new.id, jsonb_build_object('invoice_id', new.id, 'contact_id', new.contact_id, 'company_id', new.company_id, 'deal_id', new.deal_id)); end if;
  return null;
end $$;
create function app.emit_subscription() returns trigger language plpgsql security definer set search_path = '' as $$
declare d jsonb := jsonb_build_object('subscription_id', new.id, 'contact_id', new.contact_id, 'company_id', new.company_id);
begin
  if tg_op = 'INSERT' then perform app.emit(new.org_id, array[new.business_id], 'subscription.created', 'subscription:' || new.id, d);
  elsif new.status = 'canceled' and old.status <> 'canceled' then perform app.emit(new.org_id, array[new.business_id], 'subscription.canceled', 'subscription:' || new.id || ':' || txid_current(), d); end if;
  return null;
end $$;

-- ---------------------------------------------------------------- stopping and waking runs
create function app.stop_sequences(o uuid, c uuid, b uuid, why text) returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in update public.workflow_runs x set status = 'canceled', error = why, finished_at = now() from (select id, wait_for from public.workflow_runs where org_id = o and contact_id = c and kind = 'sequence' and not test and status in ('running','waiting','approval') and (b is null or business_id is null or business_id = b) for update) y
    where x.id = y.id returning y.wait_for loop
    update public.email_messages set status = 'canceled', error = why where id = r.wait_for and status in ('draft','queued');
  end loop;
end $$;
create function app.wake_runs(w uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.background_jobs (org_id, kind, payload, run_as, max_attempts) select org_id, 'workflow.run', jsonb_build_object('run_id', id), run_as, 5 from public.workflow_runs where wait_for = w and status in ('waiting','approval')
$$;
create function app.wake_on_change() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform app.wake_runs(coalesce(new.id, old.id)); return null; end $$;
create function app.stop_on_consent() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform app.stop_sequences(new.org_id, new.contact_id, new.business_id, 'The contact opted out'); return null; end $$;
create function app.stop_on_suppression() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.stop_sequences(new.org_id, e.contact_id, null, case when new.reason = 'bounced' then 'The address bounced' else 'The address is on the do-not-email list' end) from public.contact_emails e where e.org_id = new.org_id and e.email = new.email;
  return null;
end $$;
create trigger emit_changed after update on public.contacts for each row execute function app.emit_contact_changed();
create trigger emit after insert or update on public.deals for each row execute function app.emit_deal();
create trigger emit after insert on public.email_messages for each row when (new.direction = 'in') execute function app.emit_email();
create trigger wake after update on public.email_messages for each row when (new.status is distinct from old.status and new.status in ('sent','failed','canceled')) execute function app.wake_on_change();
create trigger wake_deleted after delete on public.email_messages for each row when (old.direction = 'out') execute function app.wake_on_change();
create trigger wake after update on public.assessments for each row when (new.status is distinct from old.status and new.status in ('completed','failed')) execute function app.wake_on_change();
create trigger emit after insert or update on public.meetings for each row execute function app.emit_meeting();
create trigger emit after update on public.proposals for each row execute function app.emit_proposal();
create trigger emit after update on public.invoices for each row execute function app.emit_invoice();
create trigger emit after insert or update on public.subscriptions for each row execute function app.emit_subscription();
create trigger stop_opted_out after update on public.contact_business_relationships for each row when (new.email_consent = 'opted_out' and old.email_consent <> 'opted_out') execute function app.stop_on_consent();
create trigger stop_suppressed after insert on public.suppressions for each row execute function app.stop_on_suppression();

-- ---------------------------------------------------------------- schedules
create function app.next_schedule(c jsonb, tz text, after timestamptz) returns timestamptz language sql stable set search_path = '' as $$
  select case when c->>'every' = 'hour' then date_trunc('hour', after) + interval '1 hour' else (
    select t from (select ((after at time zone tz)::date + n + coalesce(nullif(c->>'at',''), '09:00')::time) at time zone tz as t, (after at time zone tz)::date + n as d from generate_series(0, 62) n) x
    where t > after and case c->>'every' when 'day' then true when 'weekday' then extract(isodow from d) < 6 when 'week' then extract(isodow from d) = coalesce((c->>'day')::int, 1)
      when 'month' then extract(day from d) = least(coalesce((c->>'day')::int, 1), 28) else false end order by t limit 1) end
$$;
-- Run by the worker every few seconds. Event keys make each scheduled time, overdue invoice and quiet spell count once.
create function app.workflow_tick() returns void language plpgsql security definer set search_path = '' as $$
declare w public.workflows; r record; tz text;
begin
  for w in select * from public.workflows where status = 'active' and next_run_at <= now() for update skip locked loop
    tz := coalesce((select timezone from public.businesses where id = w.business_id), 'UTC');
    perform app.start_run(w, null, 'schedule:' || w.next_run_at, 'schedule', '{}', '{}');
    update public.workflows set next_run_at = app.next_schedule(w.config, tz, now()) where id = w.id;
  end loop;
  for w in select * from public.workflows where status = 'active' and trigger = 'invoice.overdue' loop
    for r in select i.* from public.invoices i join public.businesses b on b.id = i.business_id where i.org_id = w.org_id and (w.business_id is null or i.business_id = w.business_id) and i.status = 'sent' and i.paid_minor < i.total_minor
      and i.due_on < (now() at time zone b.timezone)::date and not exists (select 1 from public.workflow_runs x where x.workflow_id = w.id and x.event_key = 'overdue:' || i.id) order by i.due_on limit 50 loop
      perform app.start_run(w, r.business_id, 'overdue:' || r.id, 'invoice.overdue', jsonb_build_object('invoice_id', r.id, 'contact_id', r.contact_id, 'company_id', r.company_id, 'deal_id', r.deal_id), '{}');
    end loop;
  end loop;
  for w in select * from public.workflows where status = 'active' and trigger = 'deal.stalled' loop
    for r in select d.* from public.deals d where d.org_id = w.org_id and (w.business_id is null or d.business_id = w.business_id) and d.status = 'open' and d.archived_at is null
      and d.last_activity_at < now() - make_interval(days => greatest(coalesce((w.config->>'days')::int, 14), 1))
      -- The deal's own last activity is part of the key, so one quiet spell starts one run.
      and not exists (select 1 from public.workflow_runs x where x.workflow_id = w.id and x.event_key = 'stalled:' || d.id || ':' || extract(epoch from d.last_activity_at)::bigint) order by d.last_activity_at limit 50 loop
      perform app.start_run(w, r.business_id, 'stalled:' || r.id || ':' || extract(epoch from r.last_activity_at)::bigint, 'deal.stalled', jsonb_build_object('deal_id', r.id, 'contact_id', r.primary_contact_id, 'company_id', r.company_id), '{}');
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- managing workflows
create function app.publish_workflow(w uuid) returns int language plpgsql security definer set search_path = '' as $$
declare x public.workflows; tz text;
begin
  select * into x from public.workflows where id = w for update;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'workflows.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  tz := coalesce((select timezone from public.businesses where id = x.business_id), 'UTC');
  insert into public.workflow_versions (org_id, workflow_id, version, graph) values (x.org_id, w, x.version + 1, x.draft);
  -- It runs with the permissions of the person who published it.
  update public.workflows set status = 'active', version = x.version + 1, run_as = auth.uid(), trigger = x.draft->>'trigger', match = coalesce(x.draft->'match', '{}'), config = coalesce(x.draft->'config', '{}'),
    next_run_at = case when x.draft->>'trigger' = 'schedule' then app.next_schedule(x.draft->'config', tz, now()) end, limited_at = null where id = w;
  return x.version + 1;
end $$;
create function app.set_workflow_status(w uuid, p_active boolean) returns void language plpgsql security definer set search_path = '' as $$
declare x public.workflows;
begin
  select * into x from public.workflows where id = w for update;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'workflows.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if x.version = 0 then raise exception 'Publish this first' using errcode = 'P0001'; end if;
  update public.workflows set status = case when p_active then 'active' else 'paused' end, limited_at = null,
    next_run_at = case when p_active and x.trigger = 'schedule' then app.next_schedule(x.config, coalesce((select timezone from public.businesses where id = x.business_id), 'UTC'), now()) end where id = w;
  if p_active then -- continue whatever waited while it was paused
    insert into public.background_jobs (org_id, kind, payload, run_as, max_attempts) select org_id, 'workflow.run', jsonb_build_object('run_id', id), run_as, 5 from public.workflow_runs where workflow_id = w and not test and (status = 'running' or (status in ('waiting','approval') and (wait_for is not null or resume_at <= now())));
  end if;
end $$;
-- Starts a workflow by hand for one record, or a sequence for one contact.
create function app.start_workflow(w uuid, p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.workflows; b uuid;
begin
  select * into x from public.workflows where id = w;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'workflows.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if x.status <> 'active' or x.trigger <> 'manual' then raise exception 'Publish this first' using errcode = 'P0001'; end if;
  if (p_data->>'contact_id') is not null and not app.can_link('contact', x.org_id, (p_data->>'contact_id')::uuid) or (p_data->>'company_id') is not null and not app.can_link('company', x.org_id, (p_data->>'company_id')::uuid) then raise exception 'Not permitted' using errcode = '42501'; end if;
  if (p_data->>'deal_id') is not null then
    select business_id into b from public.deals d where d.id = (p_data->>'deal_id')::uuid and d.org_id = x.org_id;
    if b is null or not app.in_business(x.org_id, b, 'deals.read') then raise exception 'Not permitted' using errcode = '42501'; end if;
  end if;
  return app.start_run(x, b, 'manual:' || gen_random_uuid(), 'manual', p_data || jsonb_build_object('started_by', auth.uid()), '{}');
end $$;
create function app.steer_run(r uuid, p_do text) returns void language plpgsql security definer set search_path = '' as $$
declare x public.workflow_runs;
begin
  select * into x from public.workflow_runs where id = r and not test for update;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'workflows.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if p_do = 'cancel' and x.status in ('running','waiting','approval') then
    update public.workflow_runs set status = 'canceled', error = 'Canceled by hand', finished_at = now() where id = r;
    update public.email_messages set status = 'canceled', error = 'The workflow was canceled' where id = x.wait_for and status in ('draft','queued');
    return;
  elsif p_do = 'retry' and x.status = 'failed' then
    delete from public.workflow_steps where run_id = r and node_id = x.node_id;
    update public.workflow_runs set status = 'running', attempts = 0, error = null, finished_at = null where id = r;
  elsif p_do = 'approve' and x.status = 'approval' and x.wait_for is null then
    update public.workflow_steps set status = 'done', finished_at = now(), output = output || jsonb_build_object('approved_by', auth.uid()) where run_id = r and node_id = x.node_id;
    update public.workflow_runs set status = 'running' where id = r;
  elsif p_do = 'reject' and x.status = 'approval' and x.wait_for is null then
    update public.workflow_steps set status = 'done', finished_at = now(), output = output || jsonb_build_object('rejected_by', auth.uid()) where run_id = r and node_id = x.node_id;
    update public.workflow_runs set status = 'canceled', error = 'Not approved', finished_at = now() where id = r; return;
  else raise exception 'This run has already moved on. Refresh the page.' using errcode = 'P0001'; end if;
  insert into public.background_jobs (org_id, kind, payload, run_as, max_attempts) values (x.org_id, 'workflow.run', jsonb_build_object('run_id', r), x.run_as, 5);
end $$;
-- Tells everyone who can act on a run, or the publisher when nobody else can.
create function app.notify_run(r uuid, p_title text, p_body text) returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (org_id, user_id, title, body, href) select x.org_id, x.run_as, left(p_title, 200), left(p_body, 500), '/runs/' || x.id from public.workflow_runs x where x.id = r and x.run_as = auth.uid()
$$;
create function app.notify_member(o uuid, u uuid, p_title text, p_body text, p_href text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not o = any(app.orgs_with('workflows.write')) or p_href !~ '^/[a-z]' then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.notifications (org_id, user_id, title, body, href) select o, m.user_id, left(p_title, 200), left(p_body, 500), p_href from public.memberships m where m.org_id = o and m.user_id = u;
end $$;
create function app.retry_job(j uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.background_jobs set status = 'queued', attempts = 0, run_at = now(), finished_at = null, locked_until = null where id = j and status = 'failed' and org_id = any(app.full_orgs('settings.manage'));
  if not found then raise exception 'This job cannot be retried' using errcode = 'P0001'; end if;
end $$;

-- ---------------------------------------------------------------- webhooks
create function app.worker_seen() returns timestamptz language sql stable security definer set search_path = '' as $$ select max(seen_at) from public.worker_heartbeats $$;
create function app.set_workflow_hook(w uuid, p_hash text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workflows x where x.id = w and app.in_business(x.org_id, x.business_id, 'workflows.write')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.workflow_hooks values (w, p_hash) on conflict (workflow_id) do update set token_hash = excluded.token_hash;
end $$;
create function app.workflow_hook(w uuid) returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(h.last_received_at, '-infinity') from public.workflow_hooks h join public.workflows x on x.id = h.workflow_id where x.id = w and app.in_business(x.org_id, x.business_id, 'workflows.read')
$$;
create function app.receive_hook(w uuid, p_hash text, p_key text, p_payload jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare x public.workflows;
begin
  select k.* into x from public.workflows k join public.workflow_hooks h on h.workflow_id = k.id where k.id = w and h.token_hash = p_hash;
  if x.id is null then return 'unknown'; end if;
  update public.workflow_hooks set last_received_at = now() where workflow_id = w;
  if x.status <> 'active' or x.trigger <> 'webhook.received' then return 'inactive'; end if;
  return case when app.start_run(x, null, 'hook:' || p_key, 'webhook.received', jsonb_build_object('payload', p_payload), '{}') is null then 'ignored' else 'accepted' end;
end $$;
create function app.set_target_secret(t uuid, c text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.webhook_targets x where x.id = t and app.in_business(x.org_id, x.business_id, 'settings.manage')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.webhook_target_secrets values (t, c) on conflict (target_id) do update set cipher = excluded.cipher;
end $$;
-- Returns nothing in a demonstration workspace, so nothing outside can be reached from one.
create function app.webhook_target(t uuid) returns table (url text, cipher text) language sql stable security definer set search_path = '' as $$
  select x.url, s.cipher from public.webhook_targets x join public.webhook_target_secrets s on s.target_id = x.id join public.organizations o on o.id = x.org_id where x.id = t and not o.is_demo and app.in_business(x.org_id, x.business_id, 'workflows.write')
$$;
create function app.note_target(t uuid, p_error text) returns void language sql security definer set search_path = '' as $$
  update public.webhook_targets x set last_ok_at = case when p_error is null then now() else last_ok_at end, last_error = p_error, last_error_at = case when p_error is null then null else now() end where id = t and app.in_business(x.org_id, x.business_id, 'workflows.write')
$$;

-- ---------------------------------------------------------------- sending rules
create or replace function app.email_blocker(m public.email_messages) returns text language sql stable security definer set search_path = '' as $$
  select case
    when o.is_demo then 'Demonstration workspaces never send email'
    when b.status <> 'connected' then 'The mailbox is not connected'
    when c.archived_at is not null then 'This contact is archived'
    when not exists (select 1 from public.contact_emails e where e.contact_id = c.id and e.email = m.to_address) then 'The recipient address does not belong to this contact'
    when exists (select 1 from public.suppressions s where s.org_id = t.org_id and s.email = m.to_address) then 'This address is on the do-not-email list'
    when exists (select 1 from public.contact_business_relationships r where r.contact_id = c.id and r.business_id = t.business_id and r.email_consent = 'opted_out') then 'This contact opted out of email from this business'
    when btrim(m.subject) = '' or btrim(m.body) = '' then 'Add a subject and a message first'
    when m.subject || m.body ~ '\{\{' then 'Replace the unfilled {{placeholders}} first' end
  from public.email_threads t join public.organizations o on o.id = t.org_id join public.mailboxes b on b.id = t.mailbox_id join public.contacts c on c.id = t.contact_id where t.id = m.thread_id
$$;
create or replace function app.claim_email(m uuid) returns setof public.email_messages language plpgsql security definer set search_path = '' as $$
declare e public.email_messages; b public.mailboxes; why text;
begin
  select * into e from public.email_messages where id = m and status = 'queued' and approved_by = auth.uid() for update;
  if e.id is null or coalesce(e.send_after, now()) > now() then return; end if;
  why := app.email_blocker(e); -- consent may have changed since approval
  if why is not null then update public.email_messages set status = 'canceled', error = why where id = m; return; end if;
  -- One sender at a time per mailbox, so two workers cannot both take the last place under the limit.
  select x.* into b from public.mailboxes x join public.email_threads t on t.mailbox_id = x.id where t.id = e.thread_id for update of x;
  if (select count(*) from public.email_messages s join public.email_threads t on t.id = s.thread_id where t.mailbox_id = b.id and s.direction = 'out' and (s.status = 'sending' or s.sent_at > now() - interval '1 day')) >= b.daily_limit then
    update public.email_messages set send_after = now() + interval '1 hour', error = 'Waiting: this mailbox reached its daily sending limit' where id = m;
    insert into public.background_jobs (org_id, kind, payload, run_at, run_as, max_attempts) values (e.org_id, 'email.send', jsonb_build_object('message_id', m), now() + interval '1 hour', auth.uid(), 5);
    return;
  end if;
  return query update public.email_messages set status = 'sending', error = null where id = m returning *;
end $$;
-- Only counts when this mailbox really wrote to that address, so a forged bounce cannot block someone.
create function app.record_bounce(m uuid, p_email text) returns boolean language plpgsql security definer set search_path = '' as $$
declare b public.mailboxes;
begin
  select * into b from public.mailboxes where id = m and user_id = auth.uid();
  if b.id is null or not exists (select 1 from public.email_messages e join public.email_threads t on t.id = e.thread_id where t.mailbox_id = m and e.status = 'sent' and e.to_address = p_email::public.citext and e.sent_at > now() - interval '7 days') then return false; end if;
  insert into public.suppressions (org_id, email, reason) values (b.org_id, p_email, 'bounced') on conflict do nothing;
  return found;
end $$;
create function app.unsubscribe(t uuid) returns text language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  update public.contact_business_relationships r set email_consent = 'opted_out', consent_source = 'Unsubscribe link' from public.businesses b where r.unsubscribe_token = t and b.id = r.business_id returning b.name into n;
  return n;
end $$;
create function app.unsubscribe_from(t uuid) returns text language sql stable security definer set search_path = '' as $$ select b.name from public.contact_business_relationships r join public.businesses b on b.id = r.business_id where r.unsubscribe_token = t $$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('start_run','emit','emit_contact_created','emit_contact_changed','emit_deal','emit_email','emit_meeting','emit_proposal','emit_invoice','emit_subscription',
    'stop_sequences','wake_runs','wake_on_change','stop_on_consent','stop_on_suppression','next_schedule','workflow_tick','publish_workflow','set_workflow_status','start_workflow','steer_run','notify_run','notify_member','retry_job','set_workflow_hook','workflow_hook','receive_hook',
    'worker_seen','set_target_secret','webhook_target','note_target','record_bounce','unsubscribe','unsubscribe_from') loop execute format('revoke execute on function %s from public', f); end loop;
end $$;
grant execute on function app.worker_seen(), app.publish_workflow(uuid), app.set_workflow_status(uuid,boolean), app.start_workflow(uuid,jsonb), app.steer_run(uuid,text), app.notify_run(uuid,text,text), app.notify_member(uuid,uuid,text,text,text), app.retry_job(uuid),
  app.set_workflow_hook(uuid,text), app.workflow_hook(uuid), app.set_target_secret(uuid,text), app.webhook_target(uuid), app.note_target(uuid,text), app.record_bounce(uuid,text) to authenticated;
grant execute on function app.receive_hook(uuid,text,text,jsonb), app.unsubscribe(uuid), app.unsubscribe_from(uuid) to anon;
