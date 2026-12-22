-- Contacts, companies, pipelines, deals, tasks, notes, activities, imports, jobs.
-- Every tenant table carries org_id, and references use (org_id, id) so a row can never point into another organization.

create table public.lead_sources (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name citext not null check (length(btrim(name::text)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (org_id, name), unique (org_id, id)
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  domain text check (domain = lower(domain) and domain !~ '[/\s:]'),
  website text, industry text, employee_range text, revenue_range text,
  country text, city text, description text not null default '', linkedin_url text, phone text,
  parent_id uuid check (parent_id <> id),
  owner_id uuid, source_id uuid,
  custom jsonb not null default '{}',
  search text generated always as (lower(name || ' ' || coalesce(domain,'') || ' ' || coalesce(industry,''))) stored,
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, parent_id) references public.companies(org_id, id) on delete set null (parent_id),
  foreign key (org_id, owner_id) references public.memberships(org_id, user_id) on delete set null (owner_id),
  foreign key (org_id, source_id) references public.lead_sources(org_id, id) on delete set null (source_id)
);
create unique index companies_domain on public.companies (org_id, domain) where archived_at is null;
create index companies_list on public.companies (org_id, created_at desc, id);
create index companies_name on public.companies (org_id, lower(name));
create index companies_search on public.companies using gin (search gin_trgm_ops);
create index companies_parent on public.companies (parent_id) where parent_id is not null;

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  first_name text not null default '', last_name text not null default '',
  full_name text generated always as (btrim(first_name || ' ' || last_name)) stored,
  primary_email citext,                    -- maintained by trigger from contact_emails
  emails_text text not null default '',    -- maintained by trigger, feeds search
  company_id uuid, job_title text, website text, linkedin_url text,
  social jsonb not null default '{}',
  country text, city text, timezone text, language text,
  owner_id uuid, source_id uuid,
  lifecycle_stage text not null default 'lead' check (lifecycle_stage in
    ('subscriber','lead','mql','sql','opportunity','customer','repeat_customer','former_customer','partner','other')),
  lead_status text not null default 'new' check (lead_status in ('new','working','qualified','nurture','unqualified','none')),
  lead_score int check (lead_score between 0 and 100),
  last_contacted_at timestamptz, next_follow_up_at timestamptz,
  custom jsonb not null default '{}',
  search text generated always as (lower(first_name || ' ' || last_name || ' ' || emails_text || ' ' || coalesce(job_title,''))) stored,
  merged_into uuid,
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (first_name <> '' or last_name <> '' or emails_text <> '' or archived_at is not null),
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, owner_id) references public.memberships(org_id, user_id) on delete set null (owner_id),
  foreign key (org_id, source_id) references public.lead_sources(org_id, id) on delete set null (source_id),
  foreign key (org_id, merged_into) references public.contacts(org_id, id) on delete set null (merged_into)
);
create index contacts_list on public.contacts (org_id, created_at desc, id) where archived_at is null;
create index contacts_name on public.contacts (org_id, lower(last_name), lower(first_name), id) where archived_at is null;
create index contacts_follow_up on public.contacts (org_id, next_follow_up_at) where archived_at is null and next_follow_up_at is not null;
create index contacts_company on public.contacts (company_id);
create index contacts_owner on public.contacts (org_id, owner_id);
create index contacts_search on public.contacts using gin (search gin_trgm_ops);

create table public.contact_emails (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, contact_id uuid not null,
  email citext not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email::text) <= 254),
  label text not null default 'work',
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, email),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index contact_emails_contact on public.contact_emails (contact_id);
create unique index contact_emails_primary on public.contact_emails (contact_id) where is_primary;

create table public.contact_phones (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, contact_id uuid not null,
  phone text not null check (length(phone) between 3 and 40),
  digits text generated always as (regexp_replace(phone, '\D', '', 'g')) stored,
  label text not null default 'work',
  created_at timestamptz not null default now(),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index contact_phones_contact on public.contact_phones (contact_id);
create index contact_phones_digits on public.contact_phones (org_id, digits);

-- One contact, many brands. Stage, status and consent are tracked separately for each business.
create table public.contact_business_relationships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, contact_id uuid not null, business_id uuid not null,
  relationship text not null default 'prospect' check (relationship in
    ('prospect','customer','subscriber','member','former_customer','partner','sponsor','affiliate','other')),
  email_consent text not null default 'unknown' check (email_consent in ('unknown','opted_in','opted_out')),
  consent_source text, consent_at timestamptz,
  started_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (contact_id, business_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index cbr_business on public.contact_business_relationships (business_id, contact_id);

create table public.company_businesses (
  org_id uuid not null, company_id uuid not null, business_id uuid not null,
  primary key (company_id, business_id),
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index company_businesses_business on public.company_businesses (business_id);

-- Additional company associations beyond contacts.company_id (the current employer).
create table public.company_contacts (
  org_id uuid not null, company_id uuid not null, contact_id uuid not null,
  role text not null default '',
  primary key (company_id, contact_id),
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index company_contacts_contact on public.company_contacts (contact_id);

-- ---------------------------------------------------------------- pipelines and deals
create table public.pipelines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  position int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create table public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, pipeline_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 80),
  color text not null default '#64748B' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  kind text not null default 'open' check (kind in ('open','won','lost')),
  probability int not null default 10 check (probability between 0 and 100),
  position int not null,
  required_fields text[] not null default '{}' check (required_fields <@
    array['value','company','contact','expected_close_on','next_action','owner']),
  stalled_after_days int check (stalled_after_days between 1 and 365),
  auto_task_title text, auto_task_due_days int not null default 1 check (auto_task_due_days between 0 and 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pipeline_id, id),
  foreign key (org_id, pipeline_id) references public.pipelines(org_id, id) on delete cascade
);
create index pipeline_stages_pipeline on public.pipeline_stages (pipeline_id, position);

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, business_id uuid not null, pipeline_id uuid not null, stage_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 200),
  company_id uuid, primary_contact_id uuid, owner_id uuid, source_id uuid,
  value_minor bigint not null default 0 check (value_minor >= 0),          -- one-time revenue
  recurring_minor bigint not null default 0 check (recurring_minor >= 0),  -- per recurring_interval
  recurring_interval text not null default 'month' check (recurring_interval in ('month','quarter','year')),
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','won','lost')), -- derived from the stage by trigger
  expected_close_on date, next_action text, next_action_at timestamptz,
  lost_reason text,
  project_status text check (project_status in ('not_started','in_progress','testing','delivered')),
  stage_entered_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  closed_at timestamptz,
  position double precision not null default 0,
  custom jsonb not null default '{}',
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id),
  foreign key (org_id, pipeline_id) references public.pipelines(org_id, id),
  foreign key (pipeline_id, stage_id) references public.pipeline_stages(pipeline_id, id),
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, primary_contact_id) references public.contacts(org_id, id) on delete set null (primary_contact_id),
  foreign key (org_id, owner_id) references public.memberships(org_id, user_id) on delete set null (owner_id),
  foreign key (org_id, source_id) references public.lead_sources(org_id, id) on delete set null (source_id)
);
create index deals_board on public.deals (pipeline_id, stage_id, position) where archived_at is null;
create index deals_org_status on public.deals (org_id, status, closed_at);
create index deals_business on public.deals (business_id, status);
create index deals_company on public.deals (company_id);
create index deals_contact on public.deals (primary_contact_id);

create table public.deal_contacts (
  org_id uuid not null, deal_id uuid not null, contact_id uuid not null,
  role text not null default '',
  primary key (deal_id, contact_id),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index deal_contacts_contact on public.deal_contacts (contact_id);

-- Append-only: written by trigger, no role is granted insert/update/delete.
create table public.deal_stage_history (
  id bigint generated always as identity primary key,
  org_id uuid not null, deal_id uuid not null,
  from_stage_id uuid, to_stage_id uuid not null,
  from_stage text, to_stage text not null,
  actor_id uuid, seconds_in_previous bigint,
  created_at timestamptz not null default now(),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index deal_stage_history_deal on public.deal_stage_history (deal_id, id);

-- ---------------------------------------------------------------- activities, tasks, notes, tags
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  business_id uuid, contact_id uuid, company_id uuid, deal_id uuid,
  type text not null check (type in ('call','email','meeting','message','other','created','stage_changed','task_completed','merged','imported')),
  subject text not null check (length(subject) between 1 and 300),
  body text not null default '',
  occurred_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index activities_org on public.activities (org_id, occurred_at desc);
create index activities_contact on public.activities (contact_id, occurred_at desc);
create index activities_company on public.activities (company_id, occurred_at desc);
create index activities_deal on public.activities (deal_id, occurred_at desc);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  business_id uuid, contact_id uuid, company_id uuid, deal_id uuid,
  title text not null check (length(btrim(title)) between 1 and 300),
  description text not null default '',
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  due_at timestamptz, snoozed_until timestamptz, completed_at timestamptz,
  assignee_id uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade,
  foreign key (org_id, assignee_id) references public.memberships(org_id, user_id) on delete set null (assignee_id)
);
create index tasks_open on public.tasks (org_id, due_at) where completed_at is null;
create index tasks_contact on public.tasks (contact_id);
create index tasks_company on public.tasks (company_id);
create index tasks_deal on public.tasks (deal_id);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  business_id uuid, contact_id uuid, company_id uuid, deal_id uuid,
  body text not null check (length(btrim(body)) between 1 and 20000),
  pinned boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(contact_id, company_id, deal_id) >= 1),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index notes_contact on public.notes (contact_id, created_at desc);
create index notes_company on public.notes (company_id, created_at desc);
create index notes_deal on public.notes (deal_id, created_at desc);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name citext not null check (length(btrim(name::text)) between 1 and 50),
  color text not null default '#64748B' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  unique (org_id, name), unique (org_id, id)
);
create table public.entity_tags (
  org_id uuid not null, tag_id uuid not null,
  contact_id uuid, company_id uuid, deal_id uuid,
  check (num_nonnulls(contact_id, company_id, deal_id) = 1),
  unique nulls not distinct (tag_id, contact_id, company_id, deal_id),
  foreign key (org_id, tag_id) references public.tags(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index entity_tags_contact on public.entity_tags (contact_id);
create index entity_tags_company on public.entity_tags (company_id);
create index entity_tags_deal on public.entity_tags (deal_id);

-- Definitions only. Values live in the "custom" jsonb column of each record.
create table public.custom_fields (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  entity text not null check (entity in ('contact','company','deal')),
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,49}$'),
  label text not null check (length(btrim(label)) between 1 and 80),
  type text not null check (type in ('text','number','date','boolean','select')),
  options text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (org_id, entity, key)
);

create table public.saved_views (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  entity text not null check (entity in ('contacts','companies','deals','tasks')),
  name text not null check (length(btrim(name)) between 1 and 80),
  query text not null check (length(query) <= 2000),
  created_at timestamptz not null default now(),
  unique (org_id, user_id, entity, name)
);
create table public.user_preferences (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  key text not null, value jsonb not null,
  primary key (org_id, user_id, key)
);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null, body text not null default '', href text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user on public.notifications (user_id, org_id, created_at desc);

-- ---------------------------------------------------------------- imports, merges, jobs
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, business_id uuid not null,
  filename text not null, source text not null default 'csv',
  status text not null default 'uploading' check (status in ('uploading','ready','queued','running','completed','failed','rolling_back','rolled_back')),
  headers text[] not null default '{}',
  mapping jsonb not null default '{}',
  duplicate_mode text not null default 'fill_empty' check (duplicate_mode in ('skip','fill_empty','overwrite')),
  total int not null default 0, created_count int not null default 0, updated_count int not null default 0,
  skipped_count int not null default 0, failed_count int not null default 0,
  error text,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create table public.import_rows (
  import_id uuid not null, org_id uuid not null, row_no int not null,
  data jsonb not null,
  outcome text check (outcome in ('created','updated','skipped','failed','rolled_back')),
  error text,
  contact_id uuid,
  previous jsonb, -- values this import replaced, for rollback
  imported_at timestamptz,
  primary key (import_id, row_no),
  foreign key (org_id, import_id) references public.imports(org_id, id) on delete cascade
);
create table public.external_record_mappings (
  org_id uuid not null, source text not null, external_id text not null, contact_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, source, external_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index external_record_mappings_contact on public.external_record_mappings (contact_id);
create table public.contact_merges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, survivor_id uuid not null, merged_id uuid not null,
  before jsonb not null, chosen jsonb not null,
  merged_by uuid, created_at timestamptz not null default now(),
  foreign key (org_id, survivor_id) references public.contacts(org_id, id) on delete cascade
);
create table public.background_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations(id) on delete cascade,
  kind text not null, payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','canceled')),
  dedupe_key text unique,
  run_at timestamptz not null default now(),
  attempts int not null default 0, max_attempts int not null default 3,
  locked_until timestamptz, last_error text,
  run_as uuid default auth.uid(), -- jobs execute with this user's permissions
  created_at timestamptz not null default now(), finished_at timestamptz
);
create index background_jobs_ready on public.background_jobs (run_at) where status in ('queued','running');
create table public.worker_heartbeats (worker_id text primary key, seen_at timestamptz not null default now());

-- ---------------------------------------------------------------- triggers
create function app.sync_contact_email() returns trigger language plpgsql security definer set search_path = '' as $$
declare c uuid := coalesce(new.contact_id, old.contact_id);
begin
  update public.contacts set
    primary_email = (select e.email from public.contact_emails e where e.contact_id = c order by e.is_primary desc, e.created_at, e.id limit 1),
    emails_text = coalesce((select string_agg(e.email::text, ' ' order by e.created_at, e.id) from public.contact_emails e where e.contact_id = c), '')
  where id = c;
  return null;
end $$;
create trigger sync_contact_email after insert or update or delete on public.contact_emails
  for each row execute function app.sync_contact_email();

create function app.deal_before() returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.pipeline_stages; missing text[];
begin
  if tg_op = 'UPDATE' and new.stage_id = old.stage_id and new.status = old.status then return new; end if;
  select * into s from public.pipeline_stages where id = new.stage_id;
  if tg_op = 'UPDATE' and new.stage_id = old.stage_id then new.status := s.kind; return new; end if;
  select array_agg(f) into missing from unnest(s.required_fields) f where case f
    when 'value' then new.value_minor = 0 and new.recurring_minor = 0
    when 'company' then new.company_id is null
    when 'contact' then new.primary_contact_id is null
    when 'expected_close_on' then new.expected_close_on is null
    when 'next_action' then coalesce(new.next_action,'') = ''
    when 'owner' then new.owner_id is null end;
  if missing is not null then
    raise exception 'Stage "%" requires: %', s.name, replace(array_to_string(missing, ', '), '_', ' ') using errcode = 'P0001';
  end if;
  if s.kind = 'lost' and coalesce(btrim(new.lost_reason),'') = '' then
    raise exception 'A lost reason is required' using errcode = 'P0001';
  end if;
  if s.kind <> 'lost' then new.lost_reason := null; end if;
  new.status := s.kind;
  new.closed_at := case when s.kind = 'open' then null
                        when tg_op = 'INSERT' then coalesce(new.closed_at, now()) else now() end;
  if tg_op = 'UPDATE' then new.stage_entered_at := now(); new.last_activity_at := now(); end if;
  if s.kind = 'won' and new.project_status is null then new.project_status := 'not_started'; end if;
  return new;
end $$;
create trigger deal_before before insert or update on public.deals for each row execute function app.deal_before();

create function app.deal_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.pipeline_stages; prev text;
begin
  if tg_op = 'UPDATE' and new.stage_id = old.stage_id then return null; end if;
  select * into s from public.pipeline_stages where id = new.stage_id;
  if tg_op = 'UPDATE' then select name into prev from public.pipeline_stages where id = old.stage_id; end if;
  insert into public.deal_stage_history (org_id, deal_id, from_stage_id, to_stage_id, from_stage, to_stage, actor_id, seconds_in_previous)
  values (new.org_id, new.id, case when tg_op = 'UPDATE' then old.stage_id end, new.stage_id, prev, s.name, auth.uid(),
          case when tg_op = 'UPDATE' then extract(epoch from now() - old.stage_entered_at)::bigint end);
  insert into public.activities (org_id, business_id, contact_id, company_id, deal_id, type, subject)
  values (new.org_id, new.business_id, new.primary_contact_id, new.company_id, new.id,
          case when tg_op = 'INSERT' then 'created' else 'stage_changed' end,
          case when tg_op = 'INSERT' then left('Deal created: ' || new.title, 300) else left(new.title || ': ' || prev || ' to ' || s.name, 300) end);
  if s.auto_task_title is not null then
    insert into public.tasks (org_id, business_id, contact_id, company_id, deal_id, title, due_at, assignee_id)
    values (new.org_id, new.business_id, new.primary_contact_id, new.company_id, new.id, s.auto_task_title,
            now() + make_interval(days => s.auto_task_due_days), new.owner_id);
  end if;
  -- A won deal makes its contact a customer of that business.
  if s.kind = 'won' and new.primary_contact_id is not null then
    update public.contacts set lifecycle_stage = case when lifecycle_stage in ('customer','repeat_customer') then 'repeat_customer' else 'customer' end
    where id = new.primary_contact_id;
    insert into public.contact_business_relationships (org_id, contact_id, business_id, relationship)
    values (new.org_id, new.primary_contact_id, new.business_id, 'customer')
    on conflict (contact_id, business_id) do update set relationship = 'customer';
  end if;
  return null;
end $$;
create trigger deal_after after insert or update on public.deals for each row execute function app.deal_after();

create function app.task_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.completed_at is not null and old.completed_at is null then
    insert into public.activities (org_id, business_id, contact_id, company_id, deal_id, type, subject)
    values (new.org_id, new.business_id, new.contact_id, new.company_id, new.deal_id, 'task_completed', left('Completed: ' || new.title, 300));
  end if;
  return null;
end $$;
create trigger task_after after update on public.tasks for each row execute function app.task_after();

create function app.activity_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.deal_id is not null then
    update public.deals set last_activity_at = greatest(last_activity_at, least(new.occurred_at, now())) where id = new.deal_id;
  end if;
  if new.contact_id is not null and new.type in ('call','email','meeting','message') then
    update public.contacts set last_contacted_at = greatest(last_contacted_at, new.occurred_at) where id = new.contact_id and new.occurred_at <= now();
  end if;
  return null;
end $$;
create trigger activity_after after insert on public.activities for each row execute function app.activity_after();

do $$ declare t text; begin
  foreach t in array array['contacts','companies','deals','tasks','notes','contact_business_relationships','pipelines','pipeline_stages'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t);
  end loop;
  foreach t in array array['contacts','companies','deals','tasks','contact_business_relationships','pipelines','pipeline_stages','custom_fields'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- functions
-- Trigram operators are not leakproof, so RLS would block index use. These return ids only; callers still read rows under RLS.
create function app.like_escape(q text) returns text language sql immutable set search_path = '' as $$
  select '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%' $$;
create function app.search_contacts(o uuid, q text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select id from public.contacts where org_id = o and app.has_permission(o, 'contacts.read') and search like app.like_escape(q) $$;
create function app.search_companies(o uuid, q text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select id from public.companies where org_id = o and app.has_permission(o, 'contacts.read') and search like app.like_escape(q) $$;

-- A restricted user may link a record to a business only if they already see it (or just created it).
create function app.can_link(kind text, o uuid, rec uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select o = any(app.full_orgs('contacts.write')) or case kind
    when 'contact' then exists (select 1 from public.contacts c where c.id = rec and c.org_id = o and (c.created_by = auth.uid()
      or exists (select 1 from public.contact_business_relationships r where r.contact_id = rec and r.business_id = any(app.businesses_with('contacts.write')))))
    when 'company' then exists (select 1 from public.companies c where c.id = rec and c.org_id = o and (c.created_by = auth.uid()
      or exists (select 1 from public.company_businesses r where r.company_id = rec and r.business_id = any(app.businesses_with('contacts.write')))))
    else false end $$;

-- Merging touches history in every business, so it requires organization-wide access.
create function app.merge_contacts(survivor uuid, duplicate uuid, chosen jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.contacts; d public.contacts; k text;
  allowed text[] := array['first_name','last_name','company_id','job_title','website','linkedin_url','country','city','timezone',
    'language','owner_id','source_id','lifecycle_stage','lead_status','next_follow_up_at'];
begin
  if survivor = duplicate then raise exception 'Choose two different contacts' using errcode = 'P0001'; end if;
  perform 1 from public.contacts where id in (survivor, duplicate) order by id for update;
  select * into s from public.contacts where id = survivor and archived_at is null;
  select * into d from public.contacts where id = duplicate and archived_at is null;
  if s.id is null or d.id is null or s.org_id <> d.org_id or not s.org_id = any(app.full_orgs('contacts.delete')) then
    raise exception 'Contact not found or merge not permitted' using errcode = '42501';
  end if;
  insert into public.contact_merges (org_id, survivor_id, merged_id, before, chosen, merged_by)
  values (s.org_id, survivor, duplicate, jsonb_build_object('survivor', to_jsonb(s), 'duplicate', to_jsonb(d),
    'duplicate_emails', (select coalesce(jsonb_agg(email), '[]') from public.contact_emails where contact_id = duplicate)), chosen, auth.uid());

  update public.contact_emails set contact_id = survivor, is_primary = false where contact_id = duplicate;
  -- The repoint fires for the survivor only, so clear the duplicate here.
  update public.contacts set archived_at = now(), merged_into = survivor, primary_email = null, emails_text = '' where id = duplicate;
  update public.contacts set primary_email = (select email from public.contact_emails where contact_id = survivor order by is_primary desc, created_at, id limit 1) where id = survivor;
  update public.contact_phones p set contact_id = survivor where contact_id = duplicate
    and not exists (select 1 from public.contact_phones x where x.contact_id = survivor and x.digits = p.digits);
  insert into public.contact_business_relationships (org_id, contact_id, business_id, relationship, email_consent, consent_source, consent_at, started_at)
    select org_id, survivor, business_id, relationship, email_consent, consent_source, consent_at, started_at
    from public.contact_business_relationships where contact_id = duplicate
    on conflict (contact_id, business_id) do update set
      started_at = least(contact_business_relationships.started_at, excluded.started_at),
      -- An opt-out on either record always wins.
      email_consent = case when 'opted_out' in (contact_business_relationships.email_consent, excluded.email_consent) then 'opted_out'
        when contact_business_relationships.email_consent = 'unknown' then excluded.email_consent else contact_business_relationships.email_consent end;
  insert into public.company_contacts select org_id, company_id, survivor, role from public.company_contacts where contact_id = duplicate on conflict do nothing;
  insert into public.deal_contacts select org_id, deal_id, survivor, role from public.deal_contacts where contact_id = duplicate on conflict do nothing;
  insert into public.entity_tags (org_id, tag_id, contact_id) select org_id, tag_id, survivor from public.entity_tags where contact_id = duplicate on conflict do nothing;
  update public.deals set primary_contact_id = survivor where primary_contact_id = duplicate;
  update public.activities set contact_id = survivor where contact_id = duplicate;
  update public.tasks set contact_id = survivor where contact_id = duplicate;
  update public.notes set contact_id = survivor where contact_id = duplicate;
  update public.external_record_mappings set contact_id = survivor where contact_id = duplicate;

  -- Fields the user picked from the duplicate, then any blank on the survivor the duplicate can fill.
  for k in select key from jsonb_each_text(chosen) where value = 'duplicate' and key = any(allowed) loop
    execute format('update public.contacts set %1$I = ($1).%1$I where id = $2', k) using d, survivor;
  end loop;
  update public.contacts set
    company_id = coalesce(company_id, d.company_id), job_title = coalesce(job_title, d.job_title), website = coalesce(website, d.website),
    linkedin_url = coalesce(linkedin_url, d.linkedin_url), country = coalesce(country, d.country), city = coalesce(city, d.city),
    owner_id = coalesce(owner_id, d.owner_id), source_id = coalesce(source_id, d.source_id),
    last_contacted_at = greatest(last_contacted_at, d.last_contacted_at), next_follow_up_at = coalesce(next_follow_up_at, d.next_follow_up_at),
    custom = d.custom || custom, social = d.social || social
  where id = survivor;
  insert into public.activities (org_id, contact_id, type, subject) values (s.org_id, survivor, 'merged',
    left('Merged duplicate: ' || coalesce(nullif(d.full_name,''), d.primary_email::text, 'contact'), 300));
  insert into public.audit_logs (org_id, actor_id, action, entity_type, entity_id, changes)
  values (s.org_id, auth.uid(), 'merge', 'contacts', survivor, jsonb_build_object('merged_id', duplicate, 'chosen', chosen));
end $$;

-- ---------------------------------------------------------------- RLS
do $$ declare t text; begin
  foreach t in array array['lead_sources','companies','contacts','contact_emails','contact_phones','contact_business_relationships',
    'company_businesses','company_contacts','pipelines','pipeline_stages','deals','deal_contacts','deal_stage_history','activities','tasks',
    'notes','tags','entity_tags','custom_fields','saved_views','user_preferences','notifications','imports','import_rows',
    'external_record_mappings','contact_merges','background_jobs','worker_heartbeats'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;

  -- Shared configuration: any member reads, permission holders change.
  foreach t in array array['lead_sources','tags','custom_fields','pipelines','pipeline_stages'] loop
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]))', t);
    execute format('create policy manage on public.%1$I for all to authenticated using (org_id = any((select app.orgs_with(%2$L))::uuid[]))
      with check (org_id = any((select app.orgs_with(%2$L))::uuid[]))', t,
      case when t in ('pipelines','pipeline_stages') then 'pipelines.manage' when t = 'custom_fields' then 'settings.manage' else 'contacts.write' end);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;

  -- Business-scoped records. Rows without a business are visible to org-wide users and their author only.
  foreach t in array array['deals','activities','tasks','notes'] loop
    execute format('create policy read on public.%1$I for select to authenticated using (
      org_id = any((select app.full_orgs(%2$L))::uuid[]) or business_id = any((select app.businesses_with(%2$L))::uuid[])
      or (business_id is null and created_by = (select auth.uid()) and org_id = any((select app.orgs_with(%2$L))::uuid[])))',
      t, case t when 'deals' then 'deals.read' else 'tasks.read' end);
    execute format('create policy add on public.%1$I for insert to authenticated with check (
      (org_id = any((select app.full_orgs(%2$L))::uuid[]) or business_id = any((select app.businesses_with(%2$L))::uuid[])
       or (business_id is null and org_id = any((select app.orgs_with(%2$L))::uuid[])))
      and created_by = (select auth.uid()))',
      t, case t when 'deals' then 'deals.write' else 'tasks.write' end);
    execute format('create policy edit on public.%1$I for update to authenticated using (
      org_id = any((select app.full_orgs(%2$L))::uuid[]) or business_id = any((select app.businesses_with(%2$L))::uuid[])
      or (business_id is null and created_by = (select auth.uid()) and org_id = any((select app.orgs_with(%2$L))::uuid[])))',
      t, case t when 'deals' then 'deals.write' else 'tasks.write' end);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
end $$;
grant update on public.deals, public.tasks, public.notes to authenticated; -- activities are append-only
grant delete on public.tasks, public.notes to authenticated;
create policy remove on public.tasks for delete to authenticated using (
  org_id = any((select app.full_orgs('tasks.write'))::uuid[]) or (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('tasks.write'))::uuid[])));
create policy remove on public.notes for delete to authenticated using (
  org_id = any((select app.full_orgs('tasks.write'))::uuid[]) or (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('tasks.write'))::uuid[])));

create policy read on public.contacts for select to authenticated using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[])
  or (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('contacts.read'))::uuid[]))
  or exists (select 1 from public.contact_business_relationships r
             where r.contact_id = contacts.id and r.business_id = any((select app.businesses_with('contacts.read'))::uuid[])));
create policy add on public.contacts for insert to authenticated
  with check (org_id = any((select app.orgs_with('contacts.write'))::uuid[]) and created_by = (select auth.uid()));
create policy edit on public.contacts for update to authenticated using (org_id = any((select app.orgs_with('contacts.write'))::uuid[]));
create policy read on public.companies for select to authenticated using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[])
  or (created_by = (select auth.uid()) and org_id = any((select app.orgs_with('contacts.read'))::uuid[]))
  or exists (select 1 from public.company_businesses r
             where r.company_id = companies.id and r.business_id = any((select app.businesses_with('contacts.read'))::uuid[])));
create policy add on public.companies for insert to authenticated
  with check (org_id = any((select app.orgs_with('contacts.write'))::uuid[]) and created_by = (select auth.uid()));
create policy edit on public.companies for update to authenticated using (org_id = any((select app.orgs_with('contacts.write'))::uuid[]));
grant select, insert, update on public.contacts, public.companies to authenticated;

create policy read on public.contact_business_relationships for select to authenticated using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[]) or business_id = any((select app.businesses_with('contacts.read'))::uuid[]));
create policy manage on public.contact_business_relationships for all to authenticated
  using (org_id = any((select app.full_orgs('contacts.write'))::uuid[]) or business_id = any((select app.businesses_with('contacts.write'))::uuid[]))
  with check ((org_id = any((select app.full_orgs('contacts.write'))::uuid[]) or business_id = any((select app.businesses_with('contacts.write'))::uuid[]))
    and app.can_link('contact', org_id, contact_id));
create policy read on public.company_businesses for select to authenticated using (
  org_id = any((select app.full_orgs('contacts.read'))::uuid[]) or business_id = any((select app.businesses_with('contacts.read'))::uuid[]));
create policy manage on public.company_businesses for all to authenticated
  using (org_id = any((select app.full_orgs('contacts.write'))::uuid[]) or business_id = any((select app.businesses_with('contacts.write'))::uuid[]))
  with check ((org_id = any((select app.full_orgs('contacts.write'))::uuid[]) or business_id = any((select app.businesses_with('contacts.write'))::uuid[]))
    and app.can_link('company', org_id, company_id));
grant select, insert, update, delete on public.contact_business_relationships, public.company_businesses to authenticated;

-- Children follow the visibility of their parent record.
do $$ declare t text; begin
  foreach t in array array['contact_emails','contact_phones','company_contacts','external_record_mappings'] loop
    execute format('create policy read on public.%1$I for select to authenticated using (exists (select 1 from public.contacts c where c.id = %1$I.contact_id))', t);
    execute format('create policy manage on public.%1$I for all to authenticated
      using (org_id = any((select app.orgs_with(''contacts.write''))::uuid[]) and exists (select 1 from public.contacts c where c.id = %1$I.contact_id))
      with check (org_id = any((select app.orgs_with(''contacts.write''))::uuid[]) and exists (select 1 from public.contacts c where c.id = %1$I.contact_id))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
create policy read on public.deal_contacts for select to authenticated using (exists (select 1 from public.deals d where d.id = deal_id));
create policy manage on public.deal_contacts for all to authenticated
  using (org_id = any((select app.orgs_with('deals.write'))::uuid[]) and exists (select 1 from public.deals d where d.id = deal_id))
  with check (org_id = any((select app.orgs_with('deals.write'))::uuid[]) and exists (select 1 from public.deals d where d.id = deal_id)
    and exists (select 1 from public.contacts c where c.id = contact_id));
grant select, insert, update, delete on public.deal_contacts to authenticated;
create policy read on public.deal_stage_history for select to authenticated using (exists (select 1 from public.deals d where d.id = deal_id));
grant select on public.deal_stage_history to authenticated;

create policy read on public.entity_tags for select to authenticated using (
  exists (select 1 from public.contacts c where c.id = contact_id) or exists (select 1 from public.companies c where c.id = company_id)
  or exists (select 1 from public.deals d where d.id = deal_id));
create policy manage on public.entity_tags for all to authenticated
  using ((org_id = any((select app.orgs_with('contacts.write'))::uuid[]) and (exists (select 1 from public.contacts c where c.id = contact_id) or exists (select 1 from public.companies c where c.id = company_id)))
    or (org_id = any((select app.orgs_with('deals.write'))::uuid[]) and exists (select 1 from public.deals d where d.id = deal_id)))
  with check ((org_id = any((select app.orgs_with('contacts.write'))::uuid[]) and (exists (select 1 from public.contacts c where c.id = contact_id) or exists (select 1 from public.companies c where c.id = company_id)))
    or (org_id = any((select app.orgs_with('deals.write'))::uuid[]) and exists (select 1 from public.deals d where d.id = deal_id)));
grant select, insert, delete on public.entity_tags to authenticated;

create policy own on public.saved_views for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and org_id = any((select app.member_orgs())::uuid[]));
create policy own on public.user_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and org_id = any((select app.member_orgs())::uuid[]));
create policy own on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy mark on public.notifications for update to authenticated using (user_id = (select auth.uid()));
grant select, insert, update, delete on public.saved_views, public.user_preferences to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy own on public.imports for all to authenticated
  using (org_id = any((select app.full_orgs('contacts.import'))::uuid[]) or (created_by = (select auth.uid()) and business_id = any((select app.businesses_with('contacts.import'))::uuid[])))
  with check (created_by = (select auth.uid()) and (org_id = any((select app.full_orgs('contacts.import'))::uuid[]) or business_id = any((select app.businesses_with('contacts.import'))::uuid[])));
create policy own on public.import_rows for all to authenticated
  using (exists (select 1 from public.imports i where i.id = import_id)) with check (exists (select 1 from public.imports i where i.id = import_id));
grant select, insert, update on public.imports, public.import_rows to authenticated;
create policy read on public.contact_merges for select to authenticated using (org_id = any((select app.full_orgs('contacts.read'))::uuid[]));
grant select on public.contact_merges to authenticated;

-- Users may queue work only as themselves, inside their own organizations. The worker reads the queue with its own role.
create policy enqueue on public.background_jobs for insert to authenticated
  with check (run_as = (select auth.uid()) and org_id = any((select app.member_orgs())::uuid[]) and status = 'queued' and attempts = 0);
create policy read on public.background_jobs for select to authenticated using (org_id = any((select app.full_orgs('settings.manage'))::uuid[]) or run_as = (select auth.uid()));
grant select, insert on public.background_jobs to authenticated;

grant usage on all sequences in schema public to service_role;
grant all on all tables in schema public to service_role;
revoke execute on all functions in schema app from public;
grant execute on function app.search_contacts(uuid,text), app.search_companies(uuid,text), app.can_link(text,uuid,uuid),
  app.merge_contacts(uuid,uuid,jsonb) to authenticated, service_role;
