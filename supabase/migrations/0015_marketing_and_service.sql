-- Phase 6: forms, landing pages, campaigns, attribution, segments, support tickets, knowledge base, files, customer portal.
insert into public.permissions values ('marketing.read','View forms, campaigns, segments and attribution'), ('marketing.write','Create forms, landing pages, campaigns and segments'),
  ('tickets.read','View support tickets'), ('tickets.write','Create, answer and assign support tickets'), ('knowledge.read','View knowledge base articles'), ('knowledge.write','Write and publish knowledge base articles'),
  ('portal.manage','Invite customers to the portal, post project updates and share documents');
do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  execute replace(d, $q$('admin','%'),$q$, $q$('admin','%'),('sales_manager','marketing.%'),('marketing_manager','marketing.%'),('sales_rep','marketing.read'),('read_only','marketing.read'),
    ('support','tickets.%'),('sales_manager','tickets.%'),('sales_rep','tickets.read'),('marketing_manager','tickets.read'),('read_only','tickets.read'),
    ('support','knowledge.%'),('marketing_manager','knowledge.%'),('sales_manager','knowledge.%'),('sales_rep','knowledge.read'),('read_only','knowledge.read'),('support','portal.%'),('sales_manager','portal.%'),$q$);
end $$;
insert into public.role_permissions (org_id, role, permission)
  select o.id, x.r::public.app_role, p.key from public.organizations o
    cross join (values ('admin','marketing.%'),('admin','tickets.%'),('admin','knowledge.%'),('admin','portal.%'),('sales_manager','marketing.%'),('marketing_manager','marketing.%'),('sales_rep','marketing.read'),('read_only','marketing.read'),
      ('support','tickets.%'),('sales_manager','tickets.%'),('sales_rep','tickets.read'),('marketing_manager','tickets.read'),('read_only','tickets.read'),
      ('support','knowledge.%'),('marketing_manager','knowledge.%'),('sales_manager','knowledge.%'),('sales_rep','knowledge.read'),('read_only','knowledge.read'),('support','portal.%'),('sales_manager','portal.%')) x(r, pat)
    join public.permissions p on p.key like x.pat on conflict do nothing;

-- ---------------------------------------------------------------- marketing tables
create table public.campaigns (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120), utm text not null check (utm ~ '^[a-z0-9][a-z0-9_-]{0,79}$'), -- the utm_campaign value
  channel text not null default 'other' check (channel in ('youtube','blog','email','social','ads','event','partner','other')),
  status text not null default 'planned' check (status in ('planned','active','finished')), starts_on date, ends_on date, goal text not null default '' check (length(goal) <= 1000),
  cost_minor bigint not null default 0 check (cost_minor >= 0), currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), unique (business_id, utm), check (ends_on >= starts_on), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
-- A tracked address. Its code travels as utm_id, so the video or article it was placed in is known without guessing.
create table public.campaign_links (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, campaign_id uuid not null,
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), label text not null check (length(btrim(label)) between 1 and 120),
  destination text not null check (destination ~ '^https?://' and length(destination) <= 2000), source text not null check (length(btrim(source)) between 1 and 80), medium text not null default '' check (length(medium) <= 80), content text not null default '' check (length(content) <= 120),
  video_url text check (video_url ~ '^https?://' and length(video_url) <= 500), article_url text check (article_url ~ '^https?://' and length(article_url) <= 500), created_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, campaign_id) references public.campaigns(org_id, id) on delete cascade
);
create index campaign_links_campaign on public.campaign_links (campaign_id);

create table public.forms (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 120), template text not null default 'blank', title text not null default '' check (length(title) <= 200), intro text not null default '' check (length(intro) <= 2000),
  fields jsonb not null check (jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) between 1 and 40), button text not null default 'Send' check (length(btrim(button)) between 1 and 40), thanks text not null default 'Thank you. We received your message.' check (length(thanks) between 1 and 1000),
  status text not null default 'draft' check (status in ('draft','active','paused')), source_id uuid, notify_id uuid,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, source_id) references public.lead_sources(org_id, id) on delete set null (source_id), foreign key (org_id, notify_id) references public.memberships(org_id, user_id) on delete set null (notify_id)
);
create index forms_list on public.forms (org_id, created_at desc);
create table public.landing_pages (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, form_id uuid,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 80), name text not null check (length(btrim(name)) between 1 and 120), headline text not null default '' check (length(headline) <= 200), body text not null default '' check (length(body) <= 20000),
  status text not null default 'draft' check (status in ('draft','published')), created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, form_id) references public.forms(org_id, id) on delete set null (form_id)
);
create index landing_pages_list on public.landing_pages (org_id, created_at desc);
-- Totals by day. Nothing about the visitor is kept.
create table public.landing_page_views (
  org_id uuid not null references public.organizations(id) on delete cascade, page_id uuid not null, day date not null, views int not null default 0, primary key (page_id, day),
  foreign key (org_id, page_id) references public.landing_pages(org_id, id) on delete cascade
);
create table public.form_submissions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, form_id uuid not null, page_id uuid, contact_id uuid,
  key text not null check (length(key) between 8 and 80), answers jsonb not null, consent boolean, new_contact boolean not null default false, created_at timestamptz not null default now(),
  unique (org_id, id), unique (form_id, key), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, form_id) references public.forms(org_id, id) on delete cascade,
  foreign key (org_id, page_id) references public.landing_pages(org_id, id) on delete set null (page_id), foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index form_submissions_list on public.form_submissions (form_id, created_at desc);
create index form_submissions_contact on public.form_submissions (contact_id);
-- One row per known interaction. "First known" and "most recent known" are the earliest and latest rows, never stored as facts.
create table public.attribution_events (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, contact_id uuid not null, submission_id uuid, campaign_id uuid, link_id uuid,
  occurred_at timestamptz not null, source text, medium text, campaign text, content text, referrer text, landing_page text, video text, article text, created_at timestamptz not null default now(),
  unique (contact_id, business_id, occurred_at), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, submission_id) references public.form_submissions(org_id, id) on delete set null (submission_id), foreign key (org_id, campaign_id) references public.campaigns(org_id, id) on delete set null (campaign_id),
  foreign key (org_id, link_id) references public.campaign_links(org_id, id) on delete set null (link_id)
);
create index attribution_events_org on public.attribution_events (org_id, business_id);
-- A saved set of contact filters. Membership is worked out each time it is opened.
create table public.segments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid,
  name text not null check (length(btrim(name)) between 1 and 120), rules jsonb not null check (jsonb_typeof(rules) = 'object'), created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);

-- ---------------------------------------------------------------- service tables
create table public.knowledge_articles (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, product_id uuid,
  title text not null check (length(btrim(title)) between 1 and 200), category text not null default '' check (length(category) <= 60), body text not null default '' check (length(body) <= 100000),
  visibility text not null default 'internal' check (visibility in ('internal','public')), status text not null default 'draft' check (status in ('draft','published','archived')),
  search tsvector generated always as (setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', category), 'B') || to_tsvector('english', body)) stored,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, product_id) references public.products(org_id, id) on delete set null (product_id)
);
create index knowledge_articles_search on public.knowledge_articles using gin (search);
create index knowledge_articles_list on public.knowledge_articles (business_id, status);

alter table public.mailboxes add column create_tickets boolean not null default false;
grant update (create_tickets) on public.mailboxes to authenticated;
create table public.customer_tickets (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, number int not null,
  subject text not null check (length(btrim(subject)) between 1 and 300), status text not null default 'new' check (status in ('new','open','awaiting','in_progress','resolved','closed')), priority text not null default 'medium' check (priority in ('urgent','high','medium','low')),
  contact_id uuid, company_id uuid, product_id uuid, assignee_id uuid, thread_id uuid unique, source text not null default 'staff' check (source in ('staff','email','portal')), request_key text,
  first_response_at timestamptz, resolved_at timestamptz, last_message_at timestamptz not null default now(), created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), unique (org_id, number), unique (org_id, request_key), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id), foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, product_id) references public.products(org_id, id) on delete set null (product_id), foreign key (org_id, assignee_id) references public.memberships(org_id, user_id) on delete set null (assignee_id),
  foreign key (org_id, thread_id) references public.email_threads(org_id, id) on delete set null (thread_id)
);
create index customer_tickets_list on public.customer_tickets (org_id, status, last_message_at desc);
create index customer_tickets_contact on public.customer_tickets (contact_id);
create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, ticket_id uuid not null, kind text not null check (kind in ('note','reply','customer')),
  body text not null check (length(btrim(body)) between 1 and 50000), email_message_id uuid unique references public.email_messages(id) on delete set null, author_id uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (org_id, id), foreign key (org_id, ticket_id) references public.customer_tickets(org_id, id) on delete cascade
);
create index ticket_messages_ticket on public.ticket_messages (ticket_id, created_at);
-- ponytail: file contents live in Postgres, up to 4 MB each (Vercel's request limit is 4.5 MB). Move them to object storage when backups grow too large.
create table public.files (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, message_id uuid, contact_id uuid, company_id uuid, deal_id uuid,
  name text not null check (length(name) between 1 and 200 and name !~ '[\x01-\x1f/\\]'), size int not null check (size between 1 and 4194304), content bytea not null check (octet_length(content) = size), shared boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), unique (org_id, id), check (num_nonnulls(message_id, contact_id, company_id) = 1 and (deal_id is null or message_id is null)),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, message_id) references public.ticket_messages(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade, foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade, foreign key (org_id, deal_id) references public.deals(org_id, id) on delete set null (deal_id)
);
create index files_message on public.files (message_id);
create index files_contact on public.files (contact_id);
create index files_company on public.files (company_id);
-- Writing the first update is what makes a project visible to its customer.
create table public.project_updates (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, deal_id uuid not null, body text not null check (length(btrim(body)) between 1 and 5000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index project_updates_deal on public.project_updates (deal_id, created_at desc);
-- A customer signs in with an ordinary account that belongs to no workspace, so row-level security shows it nothing. Everything it sees comes through the portal_* functions below, which start from this row.
create table public.portal_access (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, contact_id uuid not null, company_id uuid, email citext not null,
  user_id uuid references public.profiles(id) on delete cascade, token_hash text unique, expires_at timestamptz not null default now() + interval '14 days', accepted_at timestamptz, revoked_at timestamptz, last_seen_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade, foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete cascade -- set: also the whole company's records
);
create unique index portal_access_current on public.portal_access (business_id, contact_id) where revoked_at is null;
create index portal_access_user on public.portal_access (user_id) where revoked_at is null;

-- ---------------------------------------------------------------- row-level security
do $$ declare t text; p text; begin
  foreach t in array array['campaigns','campaign_links','forms','landing_pages','landing_page_views','form_submissions','attribution_events','segments','knowledge_articles','customer_tickets','ticket_messages','files','project_updates','portal_access'] loop
    execute format('alter table public.%I enable row level security', t); end loop;
  foreach t in array array['campaigns','forms','landing_pages','segments','knowledge_articles','customer_tickets'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t); end loop;
  foreach t in array array['campaigns','forms','landing_pages','segments','knowledge_articles','customer_tickets','project_updates','portal_access'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
  foreach t in array array['campaigns','forms','landing_pages','form_submissions','attribution_events','segments','knowledge_articles','customer_tickets'] loop
    p := case t when 'knowledge_articles' then 'knowledge.' when 'customer_tickets' then 'tickets.' else 'marketing.' end;
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.full_orgs(%2$L))::uuid[]) or business_id = any((select app.businesses_with(%2$L))::uuid[]))', t, p || 'read');
    execute format('grant select on public.%I to authenticated', t);
    if t not in ('form_submissions','attribution_events','customer_tickets') then
      execute format('create policy manage on public.%1$I for all to authenticated using (app.in_business(org_id, business_id, %2$L)) with check (app.in_business(org_id, business_id, %2$L))', t, p || 'write');
      execute format('grant insert, update, delete on public.%I to authenticated', t);
    end if;
  end loop;
end $$;
create policy remove on public.form_submissions for delete to authenticated using (app.in_business(org_id, business_id, 'marketing.write'));
grant delete on public.form_submissions to authenticated;
create policy read on public.campaign_links for select to authenticated using (exists (select 1 from public.campaigns c where c.id = campaign_id));
create policy manage on public.campaign_links for all to authenticated using (exists (select 1 from public.campaigns c where c.id = campaign_id and app.in_business(c.org_id, c.business_id, 'marketing.write'))) with check (exists (select 1 from public.campaigns c where c.id = campaign_id and app.in_business(c.org_id, c.business_id, 'marketing.write')));
grant select, insert, delete on public.campaign_links to authenticated;
create policy read on public.landing_page_views for select to authenticated using (exists (select 1 from public.landing_pages p where p.id = page_id));
grant select on public.landing_page_views to authenticated;

create policy add on public.customer_tickets for insert to authenticated with check (app.in_business(org_id, business_id, 'tickets.write') and source = 'staff' and thread_id is null
  and (contact_id is null or app.can_link('contact', org_id, contact_id)) and (company_id is null or app.can_link('company', org_id, company_id)));
create policy edit on public.customer_tickets for update to authenticated using (app.in_business(org_id, business_id, 'tickets.write')) with check (app.in_business(org_id, business_id, 'tickets.write')
  and (contact_id is null or app.can_link('contact', org_id, contact_id)) and (company_id is null or app.can_link('company', org_id, company_id)));
create policy remove on public.customer_tickets for delete to authenticated using (org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
grant insert, delete on public.customer_tickets to authenticated;
grant update (subject, status, priority, contact_id, company_id, product_id, assignee_id, thread_id) on public.customer_tickets to authenticated;
create policy read on public.ticket_messages for select to authenticated using (exists (select 1 from public.customer_tickets t where t.id = ticket_id));
create policy add on public.ticket_messages for insert to authenticated with check (kind in ('note','reply') and author_id = (select auth.uid()) and exists (select 1 from public.customer_tickets t where t.id = ticket_id and app.in_business(t.org_id, t.business_id, 'tickets.write')));
grant select, insert on public.ticket_messages to authenticated;

create policy read on public.files for select to authenticated using (case when message_id is not null then exists (select 1 from public.ticket_messages m where m.id = message_id) else (org_id = any((select app.full_orgs('contacts.read'))::uuid[]) or business_id = any((select app.businesses_with('contacts.read'))::uuid[])) end);
create policy add on public.files for insert to authenticated with check (created_by = (select auth.uid()) and case
  when message_id is not null then exists (select 1 from public.ticket_messages m where m.id = message_id and m.author_id = (select auth.uid())) and app.in_business(org_id, business_id, 'tickets.write')
  else app.in_business(org_id, business_id, 'contacts.write') and (contact_id is null or app.can_link('contact', org_id, contact_id)) and (company_id is null or app.can_link('company', org_id, company_id)) and (not shared or app.in_business(org_id, business_id, 'portal.manage')) end);
create policy share on public.files for update to authenticated using (message_id is null and app.in_business(org_id, business_id, 'portal.manage')) with check (app.in_business(org_id, business_id, 'portal.manage'));
create policy remove on public.files for delete to authenticated using (message_id is null and app.in_business(org_id, business_id, 'contacts.write'));
grant select, insert, delete on public.files to authenticated;
grant update (shared) on public.files to authenticated;
create policy read on public.project_updates for select to authenticated using (org_id = any((select app.full_orgs('deals.read'))::uuid[]) or business_id = any((select app.businesses_with('deals.read'))::uuid[]));
create policy manage on public.project_updates for all to authenticated using (app.in_business(org_id, business_id, 'portal.manage')) with check (app.in_business(org_id, business_id, 'portal.manage') and exists (select 1 from public.deals d where d.id = deal_id and d.business_id = project_updates.business_id));
grant select, insert, delete on public.project_updates to authenticated;
create policy read on public.portal_access for select to authenticated using (org_id = any((select app.full_orgs('contacts.read'))::uuid[]) or business_id = any((select app.businesses_with('contacts.read'))::uuid[]));
grant select (id, org_id, business_id, contact_id, company_id, email, user_id, expires_at, accepted_at, revoked_at, last_seen_at, created_by, created_at) on public.portal_access to authenticated;

-- ---------------------------------------------------------------- tickets
create function app.ticket_before() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('ticket:' || new.org_id, 0)); -- numbers have no gaps to explain and no duplicates
    new.number := (select coalesce(max(number), 0) + 1 from public.customer_tickets where org_id = new.org_id);
  end if;
  if new.status in ('resolved','closed') then
    if tg_op = 'INSERT' or old.status not in ('resolved','closed') then new.resolved_at := now(); end if;
  else new.resolved_at := null; end if;
  return new;
end $$;
create trigger numbering before insert or update on public.customer_tickets for each row execute function app.ticket_before();
create function app.ticket_answered(t uuid, at timestamptz) returns void language sql security definer set search_path = '' as $$
  update public.customer_tickets set first_response_at = coalesce(first_response_at, at), last_message_at = greatest(last_message_at, at), status = case when status in ('new','open','in_progress') then 'awaiting' else status end where id = t
$$;
create function app.ticket_message_added() returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.customer_tickets; who uuid;
begin
  if current_setting('app.quiet', true) = '1' then return null; end if;
  if new.kind = 'customer' then
    update public.customer_tickets set status = case when status in ('awaiting','resolved','closed') then 'open' else status end, last_message_at = greatest(last_message_at, new.created_at) where id = new.ticket_id returning * into t;
    who := coalesce(t.assignee_id, (select owner_id from public.contacts where id = t.contact_id), (select m.user_id from public.mailboxes m join public.email_threads e on e.mailbox_id = m.id where e.id = t.thread_id), (select user_id from public.memberships where org_id = t.org_id and role = 'owner' order by created_at limit 1));
    if who is not null then insert into public.notifications (org_id, user_id, title, body, href) values (t.org_id, who, 'Ticket #' || t.number || ': customer wrote', t.subject, '/tickets/' || t.id); end if;
  elsif new.kind = 'reply' and new.email_message_id is null then perform app.ticket_answered(new.ticket_id, new.created_at); -- an emailed reply counts once it was really sent
  end if;
  return null;
end $$;
create trigger added after insert on public.ticket_messages for each row execute function app.ticket_message_added();
-- Keeps a ticket and its email conversation the same story, wherever the answer was written.
create function app.ticket_email() returns trigger language plpgsql security definer set search_path = '' as $$
declare t uuid; th public.email_threads; box public.mailboxes;
begin
  select id into t from public.customer_tickets where thread_id = new.thread_id;
  if new.direction = 'in' then
    if t is null then
      select * into th from public.email_threads where id = new.thread_id;
      select * into box from public.mailboxes where id = th.mailbox_id;
      if not box.create_tickets then return null; end if;
      insert into public.customer_tickets (org_id, business_id, subject, contact_id, company_id, thread_id, source, created_by, created_at, last_message_at)
        values (th.org_id, th.business_id, coalesce(nullif(btrim(new.subject), ''), 'No subject'), th.contact_id, (select company_id from public.contacts where id = th.contact_id), th.id, 'email', null, least(new.sent_at, now()), least(new.sent_at, now())) returning id into t;
    end if;
    insert into public.ticket_messages (org_id, ticket_id, kind, body, email_message_id, author_id, created_at) values (new.org_id, t, 'customer', coalesce(nullif(btrim(left(new.body, 50000)), ''), '(empty message)'), new.id, null, least(new.sent_at, now())) on conflict (email_message_id) do nothing;
  elsif t is not null and tg_op = 'UPDATE' then
    insert into public.ticket_messages (org_id, ticket_id, kind, body, email_message_id, author_id, created_at) values (new.org_id, t, 'reply', left(new.body, 50000), new.id, new.approved_by, coalesce(new.sent_at, now())) on conflict (email_message_id) do nothing;
    perform app.ticket_answered(t, coalesce(new.sent_at, now()));
  end if;
  return null;
end $$;
create trigger ticket_in after insert on public.email_messages for each row when (new.direction = 'in') execute function app.ticket_email();
create trigger ticket_out after update on public.email_messages for each row when (new.direction = 'out' and new.status = 'sent' and old.status <> 'sent') execute function app.ticket_email();
-- Turns a conversation that is already in the inbox into a ticket, with its history.
create function app.ticket_from_thread(th uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.email_threads; t uuid;
begin
  select * into x from public.email_threads where id = th;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'tickets.write') or not app.in_business(x.org_id, x.business_id, 'email.read') then raise exception 'Not permitted' using errcode = '42501'; end if;
  select id into t from public.customer_tickets where thread_id = th;
  if t is not null then return t; end if;
  insert into public.customer_tickets (org_id, business_id, subject, contact_id, company_id, thread_id, source, status, created_at, assignee_id)
    values (x.org_id, x.business_id, coalesce(nullif(btrim(x.subject), ''), 'No subject'), x.contact_id, (select company_id from public.contacts where id = x.contact_id), th, 'email', 'open',
      coalesce((select min(sent_at) from public.email_messages where thread_id = th and direction = 'in'), now()), auth.uid()) returning id into t;
  perform set_config('app.quiet', '1', true); -- old messages must not notify anyone
  insert into public.ticket_messages (org_id, ticket_id, kind, body, email_message_id, author_id, created_at)
    select org_id, t, case direction when 'in' then 'customer' else 'reply' end, coalesce(nullif(btrim(left(body, 50000)), ''), '(empty message)'), id, approved_by, sent_at from public.email_messages where thread_id = th and status in ('received','sent') and sent_at is not null order by sent_at;
  perform set_config('app.quiet', '', true);
  update public.customer_tickets c set last_message_at = coalesce((select max(created_at) from public.ticket_messages where ticket_id = t), c.last_message_at),
    first_response_at = (select min(m.created_at) from public.ticket_messages m where m.ticket_id = t and m.kind = 'reply' and m.created_at >= c.created_at),
    status = case when (select kind from public.ticket_messages where ticket_id = t order by created_at desc limit 1) = 'reply' then 'awaiting' else 'open' end where c.id = t;
  return t;
end $$;

-- A mailbox that makes tickets also accepts people who are not contacts yet. Every other mailbox still ignores strangers.
create or replace function app.receive_email(m uuid, p_external text, p_thread text, p_from text, p_subject text, p_body text, p_at timestamptz, p_message_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare b public.mailboxes; c uuid; t public.email_threads; r uuid; s text := left(regexp_replace(coalesce(p_subject,''), '[\r\n]+', ' ', 'g'), 300);
begin
  select * into b from public.mailboxes where id = m and user_id = auth.uid();
  if b.id is null then raise exception 'Not your mailbox' using errcode = '42501'; end if;
  if p_from::public.citext = b.address then return null; end if;
  select e.contact_id into c from public.contact_emails e join public.contacts k on k.id = e.contact_id and k.archived_at is null where e.org_id = b.org_id and e.email = p_from::public.citext;
  if c is null then
    if not b.create_tickets or p_from !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_from) > 254 or p_from ~* '^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)([+.@-])'
      or exists (select 1 from public.contact_emails where org_id = b.org_id and email = p_from::public.citext) or exists (select 1 from public.suppressions where org_id = b.org_id and email = p_from::public.citext) then return null; end if;
    insert into public.contacts (org_id, first_name, lifecycle_stage, lead_status, created_by) values (b.org_id, left(split_part(p_from, '@', 1), 100), 'other', 'none', b.user_id) returning id into c;
    insert into public.contact_emails (org_id, contact_id, email, is_primary) values (b.org_id, c, p_from, true);
    insert into public.contact_business_relationships (org_id, contact_id, business_id, relationship) values (b.org_id, c, b.business_id, 'other');
  end if;
  select * into t from public.email_threads where mailbox_id = m and external_id = p_thread and contact_id = c;
  if t.id is null then
    insert into public.email_threads (org_id, business_id, mailbox_id, contact_id, subject, external_id) values (b.org_id, b.business_id, m, c, s, case when exists (select 1 from public.email_threads x where x.mailbox_id = m and x.external_id = p_thread) then null else p_thread end) returning * into t;
  end if;
  insert into public.email_messages (org_id, thread_id, direction, status, from_address, to_address, subject, body, external_id, message_id, sent_at, created_by)
    values (b.org_id, t.id, 'in', 'received', p_from, b.address, s, left(coalesce(p_body,''), 200000), p_external, p_message_id, p_at, null) on conflict (thread_id, external_id) do nothing returning id into r;
  if r is null then return null; end if;
  update public.email_threads set status = 'open', last_direction = 'in', last_message_at = greatest(last_message_at, p_at) where id = t.id;
  insert into public.activities (org_id, business_id, contact_id, type, subject, occurred_at, created_by) values (b.org_id, b.business_id, c, 'email', left('Email received: ' || s, 300), p_at, null);
  insert into public.notifications (org_id, user_id, title, body, href) values (b.org_id, b.user_id, 'Reply from ' || p_from, s, '/inbox?thread=' || t.id);
  return r;
end $$;

-- ---------------------------------------------------------------- public pages (called signed out, as anon)
create function app.brand(b public.businesses) returns jsonb language sql stable set search_path = '' as $$ select jsonb_build_object('id', b.id, 'name', b.name, 'color', b.color, 'website', b.website, 'booking_url', b.booking_url) $$;
create function app.public_form(f uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'title', x.title, 'intro', x.intro, 'fields', x.fields, 'button', x.button, 'thanks', x.thanks, 'brand', app.brand(b)) from public.forms x join public.businesses b on b.id = x.business_id where x.id = f and x.status = 'active' and b.archived_at is null
$$;
create function app.public_page(s text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'headline', p.headline, 'body', p.body, 'brand', app.brand(b), 'form', app.public_form(p.form_id)) from public.landing_pages p join public.businesses b on b.id = p.business_id where p.slug = s and p.status = 'published' and b.archived_at is null
$$;
create function app.count_view(p uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.landing_page_views (org_id, page_id, day, views) select org_id, id, current_date, 1 from public.landing_pages where id = p and status = 'published' on conflict (page_id, day) do update set views = landing_page_views.views + 1
$$;
-- d: name, email, phone, company, website, domain, consent, answers. t: the visits the browser was allowed to report, oldest first.
-- Whoever fills in a form is unverified, so an existing contact is linked but never changed, and an opt-out is never undone.
create function app.submit_form(f uuid, p_key text, d jsonb, t jsonb, p_page uuid) returns text language plpgsql security definer set search_path = '' as $$
declare x public.forms; c public.contacts; s uuid; co uuid; fresh boolean := false; mail public.citext := d->>'email'; nm text := btrim(coalesce(d->>'name', '')); v jsonb; l public.campaign_links; cam uuid; who uuid; at timestamptz;
begin
  select * into x from public.forms where id = f and status = 'active';
  if x.id is null then return 'closed'; end if;
  if exists (select 1 from public.form_submissions where form_id = f and key = p_key) then return 'duplicate'; end if;
  perform pg_advisory_xact_lock(hashtextextended('form:' || x.org_id || ':' || lower(mail::text), 0)); -- two quick submissions by one person make one contact
  select k.* into c from public.contact_emails e join public.contacts k on k.id = e.contact_id where e.org_id = x.org_id and e.email = mail;
  if c.id is null then
    fresh := true;
    if coalesce(d->>'company', d->>'domain') is not null then
      select id into co from public.companies where org_id = x.org_id and archived_at is null and case when d->>'domain' is not null then domain = d->>'domain' else lower(name) = lower(d->>'company') end limit 1;
      if co is null then
        insert into public.companies (org_id, name, domain, website, industry, source_id, created_by) values (x.org_id, coalesce(d->>'company', d->>'domain'), d->>'domain', d->>'website', d->>'industry', x.source_id, x.created_by) returning id into co;
      end if;
      insert into public.company_businesses (org_id, company_id, business_id) values (x.org_id, co, x.business_id) on conflict do nothing;
    end if;
    insert into public.contacts (org_id, first_name, last_name, emails_text, company_id, website, source_id, lifecycle_stage, lead_status, created_by)
      values (x.org_id, left(split_part(nm, ' ', 1), 100), left(btrim(substr(nm, length(split_part(nm, ' ', 1)) + 1)), 100), mail::text, co, d->>'website', x.source_id, case x.template when 'newsletter' then 'subscriber' else 'lead' end, case x.template when 'newsletter' then 'none' else 'new' end, x.created_by) returning * into c;
    insert into public.contact_emails (org_id, contact_id, email, is_primary) values (x.org_id, c.id, mail, true);
    if d->>'phone' is not null then insert into public.contact_phones (org_id, contact_id, phone) values (x.org_id, c.id, d->>'phone'); end if;
  end if;
  insert into public.form_submissions (org_id, business_id, form_id, page_id, contact_id, key, answers, consent, new_contact)
    values (x.org_id, x.business_id, f, (select id from public.landing_pages where id = p_page and form_id = f), c.id, p_key, d->'answers', (d->>'consent')::boolean, fresh) on conflict (form_id, key) do nothing returning id into s;
  if s is null then return 'duplicate'; end if;
  insert into public.contact_business_relationships as r (org_id, contact_id, business_id, relationship, email_consent, consent_source, consent_at)
    values (x.org_id, c.id, x.business_id, case x.template when 'newsletter' then 'subscriber' else 'prospect' end, case when (d->>'consent')::boolean then 'opted_in' else 'unknown' end, case when (d->>'consent')::boolean then left('Form: ' || x.name, 200) end, case when (d->>'consent')::boolean then now() end)
    on conflict (contact_id, business_id) do update set email_consent = excluded.email_consent, consent_source = excluded.consent_source, consent_at = excluded.consent_at where r.email_consent = 'unknown' and excluded.email_consent = 'opted_in';
  for v in select value from jsonb_array_elements(t) loop
    at := least((v->>'at')::timestamptz, now());
    continue when at < now() - interval '400 days';
    select k.* into l from public.campaign_links k join public.campaigns g on g.id = k.campaign_id where k.code = v->>'link' and g.business_id = x.business_id;
    cam := coalesce(l.campaign_id, (select id from public.campaigns where business_id = x.business_id and utm = lower(v->>'campaign')));
    insert into public.attribution_events (org_id, business_id, contact_id, submission_id, campaign_id, link_id, occurred_at, source, medium, campaign, content, referrer, landing_page, video, article)
      values (x.org_id, x.business_id, c.id, s, cam, l.id, at, coalesce(v->>'source', l.source), coalesce(v->>'medium', nullif(l.medium, '')), v->>'campaign', v->>'content', v->>'referrer', v->>'landing', coalesce(l.video_url, v->>'video'), coalesce(l.article_url, v->>'article')) on conflict do nothing;
  end loop;
  insert into public.activities (org_id, business_id, contact_id, company_id, type, subject, body, created_by) values (x.org_id, x.business_id, c.id, c.company_id, 'other', left('Form submitted: ' || x.name, 300), (select coalesce(string_agg((a->>'label') || ': ' || (a->>'value'), E'\n'), '') from jsonb_array_elements(d->'answers') a), null);
  who := coalesce(x.notify_id, c.owner_id, x.created_by);
  if exists (select 1 from public.memberships where org_id = x.org_id and user_id = who) then insert into public.notifications (org_id, user_id, title, body, href) values (x.org_id, who, 'Form submitted: ' || x.name, coalesce(nullif(nm, ''), mail::text), '/contacts/' || c.id); end if;
  perform app.emit(x.org_id, array[x.business_id], 'form.submitted', 'form:' || s, jsonb_build_object('form_id', f, 'contact_id', c.id, 'company_id', c.company_id, 'submission_id', s, 'payload', d - 'answers' || coalesce(d->'custom', '{}')));
  return 'saved';
end $$;
create function app.public_articles(b uuid, q text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('brand', app.brand(x), 'articles', coalesce((select jsonb_agg(a) from (select k.id, k.title, k.category, left(k.body, 200) as excerpt from public.knowledge_articles k where k.business_id = b and k.status = 'published' and k.visibility = 'public'
    and (q = '' or k.search @@ websearch_to_tsquery('english', q)) order by case when q <> '' then ts_rank(k.search, websearch_to_tsquery('english', q)) end desc nulls last, lower(k.category), lower(k.title) limit 200) a), '[]'))
  from public.businesses x where x.id = b and x.archived_at is null and exists (select 1 from public.knowledge_articles where business_id = b and status = 'published' and visibility = 'public')
$$;
create function app.public_article(a uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', k.id, 'title', k.title, 'category', k.category, 'body', k.body, 'updated_at', k.updated_at, 'product', (select name from public.products where id = k.product_id), 'brand', app.brand(b)) from public.knowledge_articles k join public.businesses b on b.id = k.business_id where k.id = a and k.status = 'published' and k.visibility = 'public' and b.archived_at is null
$$;

-- ---------------------------------------------------------------- customer portal
create function app.invite_to_portal(c uuid, b uuid, p_email text, whole_company boolean, p_hash text) returns uuid language plpgsql security definer set search_path = '' as $$
declare k public.contacts; a uuid;
begin
  select * into k from public.contacts where id = c and archived_at is null;
  if k.id is null or not app.in_business(k.org_id, b, 'portal.manage') or not app.can_link('contact', k.org_id, c) or not exists (select 1 from public.businesses where id = b and org_id = k.org_id) then raise exception 'Not permitted' using errcode = '42501'; end if;
  if not exists (select 1 from public.contact_emails where contact_id = c and email = p_email::public.citext) then raise exception 'Choose one of the contact''s email addresses' using errcode = 'P0001'; end if;
  if whole_company and k.company_id is null then raise exception 'This contact has no company' using errcode = 'P0001'; end if;
  -- A new invitation replaces the old one, so a lost link stops working.
  update public.portal_access set revoked_at = now(), token_hash = null where business_id = b and contact_id = c and revoked_at is null;
  insert into public.portal_access (org_id, business_id, contact_id, company_id, email, token_hash) values (k.org_id, b, c, case when whole_company then k.company_id end, p_email, p_hash) returning id into a;
  return a;
end $$;
create function app.revoke_portal(a uuid) returns void language plpgsql security definer set search_path = '' as $$
declare x public.portal_access;
begin
  select * into x from public.portal_access where id = a;
  if x.id is null or not app.in_business(x.org_id, x.business_id, 'portal.manage') then raise exception 'Not permitted' using errcode = '42501'; end if;
  update public.portal_access set revoked_at = now(), token_hash = null where id = a and revoked_at is null;
end $$;
create function app.accept_portal(p_hash text) returns uuid language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  update public.portal_access x set user_id = auth.uid(), accepted_at = now(), token_hash = null from public.profiles p where x.token_hash = p_hash and x.revoked_at is null and x.expires_at > now() and p.id = auth.uid() and p.email = x.email returning x.id into a;
  if a is null then raise exception 'This invitation is invalid, expired, or for another email address' using errcode = 'P0001'; end if;
  return a;
end $$;
-- The one gate. Every portal function starts here: the row must belong to the signed-in person and still be valid.
create function app.my_portal(a uuid) returns public.portal_access language sql stable security definer set search_path = '' as $$
  select x from public.portal_access x join public.contacts c on c.id = x.contact_id and c.archived_at is null join public.businesses b on b.id = x.business_id and b.archived_at is null where x.id = a and x.user_id = auth.uid() and x.accepted_at is not null and x.revoked_at is null
$$;
create function app.portal_sees(x public.portal_access, b uuid, c uuid, co uuid) returns boolean language sql immutable set search_path = '' as $$ select coalesce(b = x.business_id and (c = x.contact_id or co = x.company_id), false) $$;
create function app.my_portals() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'brand', app.brand(b), 'knowledge', exists (select 1 from public.knowledge_articles k where k.business_id = b.id and k.status = 'published' and k.visibility = 'public')) order by b.name), '[]')
  from public.portal_access x join public.businesses b on b.id = x.business_id where x.user_id = auth.uid() and (app.my_portal(x.id)).id is not null
$$;
create function app.portal_overview(a uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x public.portal_access := app.my_portal(a);
begin
  if x.id is null then return null; end if;
  update public.portal_access set last_seen_at = now() where id = a and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  return jsonb_build_object(
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'subject', t.subject, 'status', t.status, 'at', t.last_message_at) order by t.last_message_at desc), '[]') from (select * from public.customer_tickets where business_id = x.business_id and app.portal_sees(x, business_id, contact_id, company_id) order by last_message_at desc limit 200) t),
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('token', p.share_token, 'kind', p.kind, 'title', p.title, 'status', p.status, 'at', p.sent_at, 'total_minor', p.total_minor, 'currency', p.currency) order by p.sent_at desc), '[]') from public.proposals p where p.business_id = x.business_id and app.portal_sees(x, p.business_id, p.contact_id, p.company_id) and p.status <> 'draft' and p.share_token is not null),
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('token', i.share_token, 'number', i.number, 'due_on', i.due_on, 'issued_on', i.issued_on, 'total_minor', i.total_minor, 'paid_minor', i.paid_minor, 'currency', i.currency) order by i.issued_on desc), '[]') from public.invoices i where i.business_id = x.business_id and app.portal_sees(x, i.business_id, i.contact_id, i.company_id) and i.status = 'sent' and i.share_token is not null),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'size', f.size, 'at', f.created_at) order by f.created_at desc), '[]') from public.files f where f.business_id = x.business_id and f.shared and f.message_id is null and app.portal_sees(x, f.business_id, f.contact_id, f.company_id)),
    'projects', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'status', d.project_status, 'updates', (select jsonb_agg(jsonb_build_object('body', u.body, 'at', u.created_at) order by u.created_at desc) from public.project_updates u where u.deal_id = d.id)) order by d.created_at desc), '[]')
      from public.deals d where d.business_id = x.business_id and d.archived_at is null and app.portal_sees(x, d.business_id, d.primary_contact_id, d.company_id) and exists (select 1 from public.project_updates u where u.deal_id = d.id)),
    -- A title typed by staff may be an internal note, so only titles the customer has already seen in an invitation are shown.
    'meetings', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', case when m.source = 'manual' then 'Meeting' else m.title end, 'starts_at', m.starts_at, 'ends_at', m.ends_at, 'location', m.location, 'status', m.status) order by m.starts_at desc), '[]') from public.meetings m where m.business_id = x.business_id and m.contact_id = x.contact_id));
end $$;
create function app.portal_ticket(a uuid, t uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', k.id, 'number', k.number, 'subject', k.subject, 'status', k.status, 'created_at', k.created_at, 'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.kind = 'customer', 'body', m.body, 'at', m.created_at,
      'author', case when m.kind = 'reply' then (select nullif(full_name, '') from public.profiles where id = m.author_id) end, 'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'size', f.size)), '[]') from public.files f where f.message_id = m.id)) order by m.created_at), '[]')
    from public.ticket_messages m left join public.email_messages e on e.id = m.email_message_id where m.ticket_id = k.id and m.kind <> 'note' and (e.id is null or e.status in ('sent','received'))))
  from public.customer_tickets k, app.my_portal(a) x where k.id = t and app.portal_sees(x, k.business_id, k.contact_id, k.company_id)
$$;
create function app.portal_open_ticket(a uuid, p_key text, p_subject text, p_body text) returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.portal_access := app.my_portal(a); t uuid;
begin
  if x.id is null then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.customer_tickets (org_id, business_id, subject, contact_id, company_id, source, request_key) values (x.org_id, x.business_id, p_subject, x.contact_id, coalesce(x.company_id, (select company_id from public.contacts where id = x.contact_id)), 'portal', 'portal:' || a || ':' || p_key) on conflict (org_id, request_key) do nothing returning id into t;
  if t is null then return (select id from public.customer_tickets where org_id = x.org_id and request_key = 'portal:' || a || ':' || p_key); end if;
  insert into public.ticket_messages (org_id, ticket_id, kind, body) values (x.org_id, t, 'customer', p_body);
  return t;
end $$;
create function app.portal_reply(a uuid, t uuid, p_body text) returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.portal_access := app.my_portal(a); m uuid;
begin
  if x.id is null or not exists (select 1 from public.customer_tickets k where k.id = t and app.portal_sees(x, k.business_id, k.contact_id, k.company_id)) then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.ticket_messages (org_id, ticket_id, kind, body) values (x.org_id, t, 'customer', p_body) returning id into m;
  return m;
end $$;
create function app.portal_attach(a uuid, m uuid, p_name text, p_content bytea) returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.portal_access := app.my_portal(a); f uuid;
begin
  if x.id is null or not exists (select 1 from public.ticket_messages g join public.customer_tickets k on k.id = g.ticket_id where g.id = m and g.kind = 'customer' and g.author_id = auth.uid() and app.portal_sees(x, k.business_id, k.contact_id, k.company_id)) then raise exception 'Not permitted' using errcode = '42501'; end if;
  if (select count(*) from public.files where message_id = m) >= 5 then raise exception 'A message can have five files' using errcode = 'P0001'; end if;
  insert into public.files (org_id, business_id, message_id, name, size, content) values (x.org_id, x.business_id, m, p_name, octet_length(p_content), p_content) returning id into f;
  return f;
end $$;
create function app.portal_file(p uuid) returns table (name text, content bytea) language sql stable security definer set search_path = '' as $$
  select f.name, f.content from public.files f left join public.ticket_messages m on m.id = f.message_id and m.kind <> 'note' left join public.customer_tickets k on k.id = m.ticket_id
  where f.id = p and exists (select 1 from public.portal_access y, app.my_portal(y.id) x where y.user_id = auth.uid() and x.id is not null and case when f.message_id is null then f.shared and app.portal_sees(x, f.business_id, f.contact_id, f.company_id) else app.portal_sees(x, k.business_id, k.contact_id, k.company_id) end)
$$;

-- ---------------------------------------------------------------- merging contacts
-- merge_contacts moved only the Phase 1 records. Everything added since follows the surviving contact too.
create function app.merge_related() returns trigger language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  foreach t in array array['email_threads','meetings','lead_scores','proposals','invoices','subscriptions','sponsorships','form_submissions','customer_tickets','files'] loop
    execute format('update public.%I set contact_id = $1 where contact_id = $2', t) using new.merged_into, new.id; end loop;
  update public.workflow_runs r set status = 'canceled', error = 'The contact was merged into another', finished_at = now() where contact_id = new.id and status in ('running','waiting','approval');
  update public.workflow_runs set contact_id = new.merged_into where contact_id = new.id;
  delete from public.attribution_events a where contact_id = new.id and exists (select 1 from public.attribution_events b where b.contact_id = new.merged_into and b.business_id = a.business_id and b.occurred_at = a.occurred_at);
  update public.attribution_events set contact_id = new.merged_into where contact_id = new.id;
  update public.portal_access p set revoked_at = now(), token_hash = null where contact_id = new.id and revoked_at is null and exists (select 1 from public.portal_access q where q.contact_id = new.merged_into and q.business_id = p.business_id and q.revoked_at is null);
  update public.portal_access set contact_id = new.merged_into where contact_id = new.id;
  return null;
end $$;
create trigger merge_related after update on public.contacts for each row when (new.merged_into is not null and old.merged_into is null) execute function app.merge_related();

do $$ declare f text; begin
  foreach f in array array['ticket_from_thread(uuid)','invite_to_portal(uuid,uuid,text,boolean,text)','revoke_portal(uuid)','accept_portal(text)','my_portals()','portal_overview(uuid)','portal_ticket(uuid,uuid)','portal_open_ticket(uuid,text,text,text)','portal_reply(uuid,uuid,text)','portal_attach(uuid,uuid,text,bytea)','portal_file(uuid)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to authenticated', f); end loop;
  foreach f in array array['public_form(uuid)','public_page(text)','count_view(uuid)','submit_form(uuid,text,jsonb,jsonb,uuid)','public_articles(uuid,text)','public_article(uuid)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to anon', f); end loop;
  foreach f in array array['ticket_before()','ticket_answered(uuid,timestamptz)','ticket_message_added()','ticket_email()','my_portal(uuid)','merge_related()'] loop
    execute format('revoke execute on function app.%s from public', f); end loop;
end $$;
