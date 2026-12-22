-- Phase 3: integration credentials, lead research, website assessments, lead scoring, AI usage, recommendations, proposal drafts.
insert into public.permissions values
  ('research.read','View lead research and website assessments'), ('research.write','Run lead research and website assessments'),
  ('ai.use','Use AI features'), ('proposals.read','View proposals'), ('proposals.write','Create and edit proposals');
do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  execute replace(d, $q$('admin','%'),$q$, $q$('admin','%'),('sales_manager','research.%'),('sales_rep','research.%'),('marketing_manager','research.%'),('sales_manager','ai.use'),('sales_rep','ai.use'),('marketing_manager','ai.use'),('support','ai.use'),
    ('sales_manager','proposals.%'),('sales_rep','proposals.%'),('accountant','proposals.read'),$q$);
end $$;
insert into public.role_permissions (org_id, role, permission)
  select o.id, x.r::public.app_role, p.key from public.organizations o
    cross join (values ('admin','research.%'),('admin','ai.use'),('admin','proposals.%'),('sales_manager','research.%'),('sales_rep','research.%'),('marketing_manager','research.%'),('sales_manager','ai.use'),('sales_rep','ai.use'),('marketing_manager','ai.use'),('support','ai.use'),
      ('sales_manager','proposals.%'),('sales_rep','proposals.%'),('accountant','proposals.read')) x(r, pat) join public.permissions p on p.key like x.pat on conflict do nothing;

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('visiscan','dataforseo','anthropic')),
  verified_at timestamptz, last_error text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, provider)
);
create table public.integration_secrets (integration_id uuid primary key references public.integrations(id) on delete cascade, cipher text not null);

create table public.ai_settings (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false, model text not null default 'claude-opus-5-6' check (model ~ '^[a-z0-9.-]{3,80}$'),
  monthly_limit_micros bigint not null default 20000000 check (monthly_limit_micros >= 0), -- US dollars times 1,000,000
  updated_at timestamptz not null default now()
);
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid,
  user_id uuid not null default auth.uid(), feature text not null, model text not null,
  input_tokens int not null default 0, output_tokens int not null default 0,
  cost_micros bigint, -- estimate from list prices; null when the model's price is not known
  outcome text not null, created_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete set null (business_id)
);
create index ai_usage_month on public.ai_usage (org_id, created_at);

create table public.scoring_models (org_id uuid primary key references public.organizations(id) on delete cascade, config jsonb not null, updated_at timestamptz not null default now());
create table public.lead_scores (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, contact_id uuid not null,
  score int not null check (score between 0 and 100), factors jsonb not null default '[]',
  override_reason text check (length(btrim(override_reason)) between 3 and 500),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index lead_scores_contact on public.lead_scores (contact_id, created_at desc);

create table public.research_campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  provider text not null check (provider in ('list','crm','dataforseo')),
  criteria jsonb not null default '{}', max_prospects int not null default 25 check (max_prospects between 1 and 200),
  budget_micros bigint not null default 0 check (budget_micros >= 0), spent_micros bigint not null default 0,
  target_service text not null default '', est_value_minor bigint check (est_value_minor >= 0), currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'queued' check (status in ('queued','running','completed','failed')), discovered_at timestamptz, error text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, campaign_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 200), domain text, website text, industry text, country text, region text, city text,
  phone text, email citext, source text not null, source_ref text,
  company_id uuid, already_known boolean not null default false,
  score int check (score between 0 and 100), factors jsonb not null default '[]', suggested_service text,
  status text not null default 'new' check (status in ('new','researched','accepted','dismissed')), researched_at timestamptz, note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), unique (campaign_id, domain),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, campaign_id) references public.research_campaigns(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id)
);
create index prospects_list on public.prospects (campaign_id, score desc nulls last);

create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, prospect_id uuid, kind text not null check (kind in ('site','visiscan')),
  url text not null check (url ~* '^https?://'),
  status text not null default 'queued' check (status in ('queued','running','needs_confirmation','completed','failed')),
  external_id text, confirmation jsonb, visibility_score int check (visibility_score between 0 and 100), readiness_score int check (readiness_score between 0 and 100),
  findings jsonb not null default '[]', limits jsonb not null default '[]', raw jsonb, error text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), completed_at timestamptz, updated_at timestamptz not null default now(),
  check (company_id is not null or prospect_id is not null), unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, prospect_id) references public.prospects(org_id, id) on delete cascade
);
create index assessments_company on public.assessments (company_id, created_at desc);
create index assessments_prospect on public.assessments (prospect_id);
create index assessments_list on public.assessments (org_id, created_at desc);
create table public.assessment_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, company_id uuid not null,
  kind text not null check (kind in ('site','visiscan')), every_days int not null check (every_days between 7 and 365), next_run_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade, created_at timestamptz not null default now(),
  unique (business_id, company_id, kind),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade
);
create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, contact_id uuid, deal_id uuid, assessment_id uuid,
  source text not null check (source in ('rule','ai')), dedupe_key text not null,
  title text not null check (length(title) between 1 and 300), detail text not null default '', evidence jsonb not null default '[]',
  status text not null default 'open' check (status in ('open','accepted','dismissed')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, dedupe_key),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade,
  foreign key (org_id, assessment_id) references public.assessments(org_id, id) on delete cascade
);
create index recommendations_open on public.recommendations (org_id, created_at desc) where status = 'open';
create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, contact_id uuid, deal_id uuid, assessment_id uuid,
  title text not null check (length(btrim(title)) between 1 and 200), sections jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft')), ai_assisted boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete set null (deal_id),
  foreign key (org_id, assessment_id) references public.assessments(org_id, id) on delete set null (assessment_id)
);
create index proposals_list on public.proposals (org_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['integrations','integration_secrets','ai_settings','ai_usage','scoring_models','lead_scores','research_campaigns','prospects','assessments','assessment_schedules','recommendations','proposals'] loop
    execute format('alter table public.%I enable row level security', t); end loop;
  foreach t in array array['integrations','ai_settings','scoring_models','research_campaigns','prospects','assessments','recommendations','proposals'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t); end loop;
  foreach t in array array['integrations','research_campaigns','assessment_schedules','recommendations','proposals'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
  -- Rows that belong to one business: visible and editable to people with the permission there or across the organization.
  foreach t in array array['research_campaigns','prospects','assessments','assessment_schedules','recommendations'] loop
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.full_orgs(''research.read''))::uuid[]) or business_id = any((select app.businesses_with(''research.read''))::uuid[]))', t);
  end loop;
end $$;
create policy read on public.proposals for select to authenticated using (org_id = any((select app.full_orgs('proposals.read'))::uuid[]) or business_id = any((select app.businesses_with('proposals.read'))::uuid[]));

create policy read on public.integrations for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
create policy manage on public.integrations for all to authenticated using (org_id = any((select app.full_orgs('settings.manage'))::uuid[])) with check (org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
grant select, insert, delete on public.integrations to authenticated;
grant update (verified_at, last_error) on public.integrations to authenticated;
create policy read on public.ai_settings for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
create policy manage on public.ai_settings for all to authenticated using (org_id = any((select app.full_orgs('settings.manage'))::uuid[])) with check (org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
create policy read on public.scoring_models for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
create policy manage on public.scoring_models for all to authenticated using (org_id = any((select app.full_orgs('settings.manage'))::uuid[])) with check (org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
grant select, insert, update on public.ai_settings, public.scoring_models to authenticated;
create policy read on public.ai_usage for select to authenticated using (user_id = (select auth.uid()) or org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
create policy add on public.ai_usage for insert to authenticated with check (user_id = (select auth.uid()) and org_id = any((select app.orgs_with('ai.use'))::uuid[]));
grant select, insert on public.ai_usage to authenticated;

create policy read on public.lead_scores for select to authenticated using (exists (select 1 from public.contacts c where c.id = contact_id));
create policy add on public.lead_scores for insert to authenticated with check (app.can_link('contact', org_id, contact_id) and created_by = (select auth.uid()));
grant select, insert on public.lead_scores to authenticated;

create policy manage on public.research_campaigns for all to authenticated using (app.in_business(org_id, business_id, 'research.write')) with check (app.in_business(org_id, business_id, 'research.write'));
create policy manage on public.prospects for all to authenticated using (app.in_business(org_id, business_id, 'research.write'))
  with check (app.in_business(org_id, business_id, 'research.write') and (company_id is null or already_known or app.can_link('company', org_id, company_id)));
create policy manage on public.assessments for all to authenticated using (app.in_business(org_id, business_id, 'research.write'))
  with check (app.in_business(org_id, business_id, 'research.write') and (company_id is null or app.can_link('company', org_id, company_id)));
create policy manage on public.assessment_schedules for all to authenticated using (app.in_business(org_id, business_id, 'research.write'))
  with check (app.in_business(org_id, business_id, 'research.write') and app.can_link('company', org_id, company_id) and created_by = (select auth.uid()));
create policy manage on public.recommendations for all to authenticated using (app.in_business(org_id, business_id, 'research.write'))
  with check (app.in_business(org_id, business_id, 'research.write') and (company_id is null or app.can_link('company', org_id, company_id)) and (contact_id is null or app.can_link('contact', org_id, contact_id))
    and (deal_id is null or exists (select 1 from public.deals d where d.id = deal_id)));
grant select, insert, update, delete on public.research_campaigns, public.prospects, public.assessments, public.assessment_schedules, public.recommendations to authenticated;
create policy manage on public.proposals for all to authenticated using (app.in_business(org_id, business_id, 'proposals.write'))
  with check (app.in_business(org_id, business_id, 'proposals.write') and (company_id is null or app.can_link('company', org_id, company_id)) and (contact_id is null or app.can_link('contact', org_id, contact_id))
    and (deal_id is null or exists (select 1 from public.deals d where d.id = deal_id)));
grant select, insert, update, delete on public.proposals to authenticated;

create function app.set_integration_secret(i uuid, c text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.integrations x where x.id = i and x.org_id = any(app.full_orgs('settings.manage'))) then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.integration_secrets values (i, c) on conflict (integration_id) do update set cipher = excluded.cipher;
end $$;
-- Ciphertext, only for people allowed to use the service, and never for a demonstration organization.
create function app.integration_secret(o uuid, p text) returns table (id uuid, cipher text) language sql stable security definer set search_path = '' as $$
  select i.id, s.cipher from public.integrations i join public.integration_secrets s on s.integration_id = i.id join public.organizations g on g.id = i.org_id
  where i.org_id = o and i.provider = p and not g.is_demo and o = any(app.orgs_with(case when p = 'anthropic' then 'ai.use' else 'research.write' end))
$$;
-- Month-to-date spend covers everyone, including usage rows the caller cannot read. Unknown prices count as zero and are shown as unknown.
create function app.ai_spend(o uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_micros), 0)::bigint from public.ai_usage where org_id = o and o = any(app.member_orgs()) and created_at >= date_trunc('month', now())
$$;
do $$ declare f text; begin
  foreach f in array array['set_integration_secret(uuid,text)','integration_secret(uuid,text)','ai_spend(uuid)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to authenticated', f); end loop;
end $$;
