-- Phase 4: catalog, document sending and acceptance, invoices, payments, subscriptions, Stripe, sponsorships.
insert into public.permissions values
  ('products.read','View products and services'), ('products.write','Create and edit products and services'),
  ('invoices.read','View invoices, payments and subscriptions'), ('invoices.write','Create invoices and record payments'),
  ('sponsorships.read','View sponsorships'), ('sponsorships.write','Create and edit sponsorships');
do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  execute replace(d, $q$('admin','%'),$q$, $q$('admin','%'),('sales_manager','products.%'),('sales_manager','invoices.%'),('sales_manager','sponsorships.%'),('sales_rep','products.read'),('sales_rep','invoices.read'),('sales_rep','sponsorships.%'),
    ('marketing_manager','products.read'),('marketing_manager','sponsorships.%'),('accountant','products.read'),('accountant','invoices.%'),('accountant','sponsorships.read'),$q$);
end $$;
insert into public.role_permissions (org_id, role, permission)
  select o.id, x.r::public.app_role, p.key from public.organizations o
    cross join (values ('admin','products.%'),('admin','invoices.%'),('admin','sponsorships.%'),('sales_manager','products.%'),('sales_manager','invoices.%'),('sales_manager','sponsorships.%'),('sales_rep','products.read'),('sales_rep','invoices.read'),('sales_rep','sponsorships.%'),
      ('marketing_manager','products.read'),('marketing_manager','sponsorships.%'),('accountant','products.read'),('accountant','invoices.%'),('accountant','sponsorships.read')) x(r, pat) join public.permissions p on p.key like x.pat on conflict do nothing;

-- Links work without signing in, so they stay out of the audit log.
do $$ declare d text := pg_get_functiondef('app.audit()'::regprocedure); begin
  execute replace(replace(d, $q$k.key not in ('updated_at',$q$, $q$k.key not in ('share_token','updated_at',$q$), $q$diff := o - 'token_hash'$q$, $q$diff := o - 'share_token' - 'token_hash'$q$);
end $$;

create table public.products (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 200), description text not null default '', category text not null default '',
  pricing text not null default 'one_time' check (pricing in ('one_time','recurring','hourly','package')), interval text check (interval in ('month','quarter','year')),
  unit_minor bigint not null default 0 check (unit_minor >= 0), currency text not null check (currency ~ '^[A-Z]{3}$'), tax_bp int not null default 0 check (tax_bp between 0 and 10000),
  archived_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), check ((pricing = 'recurring') = (interval is not null)),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create index products_list on public.products (org_id, business_id, name);

-- What appears on invoices, and the invoice number sequence. One per business.
create table public.billing_profiles (
  business_id uuid primary key, org_id uuid not null references public.organizations(id) on delete cascade,
  legal_name text not null default '', address text not null default '', tax_number text not null default '', footer text not null default '',
  terms_days int not null default 14 check (terms_days between 0 and 365), tax_bp int not null default 0 check (tax_bp between 0 and 10000),
  prefix text not null default 'INV-' check (prefix ~ '^[A-Za-z0-9/_-]{0,12}$'), next_number int not null default 1 check (next_number > 0), updated_at timestamptz not null default now(),
  unique (org_id, business_id), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);

-- Proposals, quotes and contracts are the same kind of document: sections, priced lines, a link, and an answer.
create table public.document_templates (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('proposal','quote','contract')), name text not null check (length(btrim(name)) between 1 and 120), sections jsonb not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, kind, name)
);
alter table public.proposals drop constraint proposals_status_check,
  add constraint proposals_status_check check (status in ('draft','sent','accepted','declined')),
  add column kind text not null default 'proposal' check (kind in ('proposal','quote','contract')),
  add column items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'), add column schedule jsonb not null default '[]' check (jsonb_typeof(schedule) = 'array'),
  add column currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'), add column total_minor bigint not null default 0 check (total_minor >= 0),
  add column version int not null default 1, add column expires_on date, add column share_token text unique, add column sent_at timestamptz, add column sent_by uuid, add column viewed_at timestamptz,
  add column answered_at timestamptz, add column answered_name text, add column answered_email text, add column invoiced_at timestamptz;
create table public.document_versions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, proposal_id uuid not null, version int not null,
  content jsonb not null, sent_by uuid, created_at timestamptz not null default now(), unique (proposal_id, version),
  foreign key (org_id, proposal_id) references public.proposals(org_id, id) on delete cascade
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, contact_id uuid, product_id uuid, name text not null check (length(btrim(name)) between 1 and 200),
  amount_minor bigint not null check (amount_minor >= 0), currency text not null check (currency ~ '^[A-Z]{3}$'), tax_bp int not null default 0 check (tax_bp between 0 and 10000),
  interval text not null check (interval in ('month','quarter','year')), status text not null default 'active' check (status in ('active','trialing','past_due','paused','canceled')),
  source text not null default 'manual' check (source in ('manual','stripe')), external_id text, external_at timestamptz,
  started_on date not null default current_date, renews_on date, canceled_on date,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), unique (org_id, external_id), check ((source = 'stripe') = (external_id is not null)),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id),
  foreign key (org_id, product_id) references public.products(org_id, id) on delete set null (product_id)
);
create index subscriptions_due on public.subscriptions (renews_on) where source = 'manual' and status = 'active';

create table public.invoices (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, contact_id uuid, deal_id uuid, proposal_id uuid, subscription_id uuid,
  number text, status text not null default 'draft' check (status in ('draft','sent','void')), currency text not null check (currency ~ '^[A-Z]{3}$'),
  issued_on date, due_on date, period_on date, note text not null default '',
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0), tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint generated always as (subtotal_minor + tax_minor) stored, paid_minor bigint not null default 0,
  share_token text unique, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, id), unique (business_id, number), unique (subscription_id, period_on), check (status = 'draft' or number is not null),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete set null (deal_id),
  foreign key (org_id, proposal_id) references public.proposals(org_id, id) on delete set null (proposal_id),
  foreign key (org_id, subscription_id) references public.subscriptions(org_id, id) on delete set null (subscription_id)
);
create index invoices_list on public.invoices (org_id, created_at desc);
create index invoices_open on public.invoices (org_id, due_on) where status = 'sent';
create table public.invoice_items (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, invoice_id uuid not null, product_id uuid, position int not null,
  description text not null check (length(btrim(description)) between 1 and 500), quantity numeric(12,3) not null check (quantity > 0), unit_minor bigint not null check (unit_minor >= 0),
  discount_bp int not null default 0 check (discount_bp between 0 and 10000), tax_bp int not null default 0 check (tax_bp between 0 and 10000), net_minor bigint not null check (net_minor >= 0),
  foreign key (org_id, invoice_id) references public.invoices(org_id, id) on delete cascade,
  foreign key (org_id, product_id) references public.products(org_id, id) on delete set null (product_id)
);
create index invoice_items_invoice on public.invoice_items (invoice_id);
create index invoice_items_product on public.invoice_items (product_id);

-- Money that moved. Rows are never edited or deleted; a mistake is corrected with a refund row.
create table public.payments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete restrict, business_id uuid not null,
  invoice_id uuid, subscription_id uuid, refund_of uuid, kind text not null default 'payment' check (kind in ('payment','refund')),
  amount_minor bigint not null check (amount_minor > 0), currency text not null check (currency ~ '^[A-Z]{3}$'),
  method text not null check (method in ('stripe','bank_transfer','card','cash','paypal','other')), external_id text, note text not null default '',
  received_at timestamptz not null default now(), created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (org_id, id), unique (org_id, external_id), check ((method = 'stripe') = (external_id is not null)), check (kind = 'payment' or invoice_id is not null or refund_of is not null),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, invoice_id) references public.invoices(org_id, id) on delete cascade,
  foreign key (org_id, subscription_id) references public.subscriptions(org_id, id) on delete set null (subscription_id),
  foreign key (org_id, refund_of) references public.payments(org_id, id) on delete cascade
);
alter table public.payments drop constraint payments_org_id_fkey, add constraint payments_org_id_fkey foreign key (org_id) references public.organizations(id) on delete cascade;
create index payments_when on public.payments (org_id, received_at desc);
create index payments_invoice on public.payments (invoice_id);

create table public.stripe_accounts (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null unique,
  live boolean not null, last_event_at timestamptz, last_error text, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create table public.stripe_secrets (account_id uuid primary key references public.stripe_accounts(id) on delete cascade, key_cipher text not null, webhook_cipher text);
create table public.stripe_events (account_id uuid not null references public.stripe_accounts(id) on delete cascade, event_id text not null, received_at timestamptz not null default now(), primary key (account_id, event_id));

create table public.sponsorships (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  company_id uuid, contact_id uuid, deal_id uuid, contract_id uuid, invoice_id uuid,
  title text not null check (length(btrim(title)) between 1 and 200), agency text not null default '', channel text not null default '', product text not null default '', campaign text not null default '',
  format text not null default 'integration_60' check (format in ('dedicated','integration_60','integration_90','short','newsletter','linkedin','multi_video','affiliate')),
  status text not null default 'inquiry' check (status in ('inquiry','negotiating','agreed','in_production','published','completed','declined')),
  currency text not null check (currency ~ '^[A-Z]{3}$'), proposed_minor bigint check (proposed_minor >= 0), agreed_minor bigint check (agreed_minor >= 0), affiliate_bp int check (affiliate_bp between 0 and 10000),
  usage_rights text not null default '', exclusivity text not null default '', revision_limit int check (revision_limit between 0 and 100), inquiry text not null default '',
  approval_due date, publish_due date, published_on date, video_url text check (video_url ~ '^https?://'),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references public.companies(org_id, id) on delete set null (company_id),
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete set null (contact_id),
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete set null (deal_id),
  foreign key (org_id, contract_id) references public.proposals(org_id, id) on delete set null (contract_id),
  foreign key (org_id, invoice_id) references public.invoices(org_id, id) on delete set null (invoice_id)
);
create index sponsorships_list on public.sponsorships (org_id, created_at desc);
create table public.sponsorship_deliverables (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, sponsorship_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 300), due_on date, done_at timestamptz, created_at timestamptz not null default now(),
  foreign key (org_id, sponsorship_id) references public.sponsorships(org_id, id) on delete cascade
);
create index deliverables_parent on public.sponsorship_deliverables (sponsorship_id);

-- ---------------------------------------------------------------- rules
create function app.document_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' and exists (select 1 from public.organizations where id = old.org_id) and exists (select 1 from public.businesses where id = old.business_id) then raise exception 'Only drafts can be deleted' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' and new.status = old.status and (new.title, new.sections, new.items, new.schedule, new.currency, new.total_minor, new.business_id, new.kind, new.version) is distinct from (old.title, old.sections, old.items, old.schedule, old.currency, old.total_minor, old.business_id, old.kind, old.version) then
    raise exception 'A sent document cannot be edited. Revise it first.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger guard before update or delete on public.proposals for each row execute function app.document_guard();
create function app.invoice_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' and exists (select 1 from public.organizations where id = old.org_id) and exists (select 1 from public.businesses where id = old.business_id) then raise exception 'Issued invoices are voided, not deleted' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' and (new.number, new.currency, new.subtotal_minor, new.tax_minor, new.business_id, new.issued_on) is distinct from (old.number, old.currency, old.subtotal_minor, old.tax_minor, old.business_id, old.issued_on) then
    raise exception 'An issued invoice cannot be edited. Void it and create a new one.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger guard before update or delete on public.invoices for each row execute function app.invoice_guard();
create function app.item_guard() returns trigger language plpgsql set search_path = '' as $$
declare i uuid := case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
begin
  if (select status from public.invoices where id = i) <> 'draft' and not (tg_op = 'UPDATE' and new.product_id is null and (new.net_minor, new.description, new.invoice_id) is not distinct from (old.net_minor, old.description, old.invoice_id)) then
    raise exception 'An issued invoice cannot be edited. Void it and create a new one.' using errcode = 'P0001'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger guard before insert or update or delete on public.invoice_items for each row execute function app.item_guard();

-- Keeps the paid amount in step with the payments, under a lock so two payments cannot both see the old balance.
create function app.apply_payment() returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.invoices; p public.payments; back bigint;
begin
  if new.refund_of is not null then
    select * into p from public.payments where id = new.refund_of and org_id = new.org_id for update;
    if p.kind <> 'payment' or p.currency <> new.currency or new.kind <> 'refund' then raise exception 'That payment cannot be refunded' using errcode = 'P0001'; end if;
    select coalesce(sum(amount_minor), 0) into back from public.payments where refund_of = p.id;
    if back + new.amount_minor > p.amount_minor then raise exception 'The refund is larger than what is left of the payment' using errcode = 'P0001'; end if;
    new.invoice_id := p.invoice_id; new.subscription_id := p.subscription_id; new.business_id := p.business_id;
  elsif new.kind = 'refund' then raise exception 'Choose the payment to refund' using errcode = 'P0001'; end if;
  if new.invoice_id is null then return new; end if;
  select * into i from public.invoices where id = new.invoice_id and org_id = new.org_id for update;
  if i.id is null or i.business_id <> new.business_id then raise exception 'Invoice not found' using errcode = 'P0001'; end if;
  if i.currency <> new.currency then raise exception 'The payment and the invoice use different currencies' using errcode = 'P0001'; end if;
  if new.method <> 'stripe' and new.kind = 'payment' then
    if i.status <> 'sent' then raise exception 'Issue the invoice before recording a payment' using errcode = 'P0001'; end if;
    if new.amount_minor > i.total_minor - i.paid_minor then raise exception 'The payment is larger than the balance' using errcode = 'P0001'; end if;
  end if;
  update public.invoices set paid_minor = paid_minor + case when new.kind = 'payment' then new.amount_minor else -new.amount_minor end where id = i.id;
  return new;
end $$;
create trigger apply before insert on public.payments for each row execute function app.apply_payment();

do $$ declare t text; begin
  foreach t in array array['products','billing_profiles','document_templates','document_versions','subscriptions','invoices','invoice_items','payments','stripe_accounts','stripe_secrets','stripe_events','sponsorships','sponsorship_deliverables'] loop
    execute format('alter table public.%I enable row level security', t); end loop;
  foreach t in array array['products','billing_profiles','document_templates','subscriptions','invoices','sponsorships'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t); end loop;
  foreach t in array array['products','document_templates','subscriptions','invoices','payments','stripe_accounts','sponsorships'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;
do $$ declare r record; begin
  for r in select * from (values ('products','products'),('billing_profiles','invoices'),('subscriptions','invoices'),('invoices','invoices'),('payments','invoices'),('sponsorships','sponsorships')) x(t, p) loop
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.full_orgs(%L))::uuid[]) or business_id = any((select app.businesses_with(%L))::uuid[]))', r.t, r.p || '.read', r.p || '.read');
  end loop;
end $$;
create policy manage on public.products for all to authenticated using (app.in_business(org_id, business_id, 'products.write')) with check (app.in_business(org_id, business_id, 'products.write'));
create policy manage on public.billing_profiles for all to authenticated using (app.in_business(org_id, business_id, 'settings.manage')) with check (app.in_business(org_id, business_id, 'settings.manage'));
create policy read on public.document_templates for select to authenticated using (org_id = any((select app.orgs_with('proposals.read'))::uuid[]));
create policy manage on public.document_templates for all to authenticated using (org_id = any((select app.orgs_with('proposals.write'))::uuid[])) with check (org_id = any((select app.orgs_with('proposals.write'))::uuid[]));
create policy read on public.document_versions for select to authenticated using (exists (select 1 from public.proposals p where p.id = proposal_id));
create policy manage on public.subscriptions for all to authenticated using (app.in_business(org_id, business_id, 'invoices.write') and source = 'manual')
  with check (app.in_business(org_id, business_id, 'invoices.write') and source = 'manual' and (company_id is null or app.can_link('company', org_id, company_id)) and (contact_id is null or app.can_link('contact', org_id, contact_id)));
create policy manage on public.invoices for all to authenticated using (app.in_business(org_id, business_id, 'invoices.write'))
  with check (app.in_business(org_id, business_id, 'invoices.write') and (company_id is null or app.can_link('company', org_id, company_id)) and (contact_id is null or app.can_link('contact', org_id, contact_id))
    and (deal_id is null or exists (select 1 from public.deals d where d.id = deal_id)));
create policy read on public.invoice_items for select to authenticated using (exists (select 1 from public.invoices i where i.id = invoice_id));
create policy manage on public.invoice_items for all to authenticated using (exists (select 1 from public.invoices i where i.id = invoice_id and app.in_business(i.org_id, i.business_id, 'invoices.write')))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and app.in_business(i.org_id, i.business_id, 'invoices.write')));
create policy add on public.payments for insert to authenticated with check (app.in_business(org_id, business_id, 'invoices.write') and method <> 'stripe' and created_by = (select auth.uid()));
create policy read on public.stripe_accounts for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
create policy remove on public.stripe_accounts for delete to authenticated using (app.in_business(org_id, business_id, 'settings.manage'));
create policy manage on public.sponsorships for all to authenticated using (app.in_business(org_id, business_id, 'sponsorships.write'))
  with check (app.in_business(org_id, business_id, 'sponsorships.write') and (company_id is null or app.can_link('company', org_id, company_id)) and (contact_id is null or app.can_link('contact', org_id, contact_id))
    and (deal_id is null or exists (select 1 from public.deals d where d.id = deal_id)));
create policy read on public.sponsorship_deliverables for select to authenticated using (exists (select 1 from public.sponsorships s where s.id = sponsorship_id));
create policy manage on public.sponsorship_deliverables for all to authenticated using (exists (select 1 from public.sponsorships s where s.id = sponsorship_id and app.in_business(s.org_id, s.business_id, 'sponsorships.write')))
  with check (exists (select 1 from public.sponsorships s where s.id = sponsorship_id and app.in_business(s.org_id, s.business_id, 'sponsorships.write')));
grant select, insert, update on public.products to authenticated;
grant select, insert, update, delete on public.document_templates, public.subscriptions, public.invoice_items, public.sponsorships, public.sponsorship_deliverables to authenticated;
grant select, insert on public.billing_profiles, public.payments to authenticated;
grant update (legal_name, address, tax_number, footer, terms_days, tax_bp, prefix) on public.billing_profiles to authenticated;
grant select on public.document_versions to authenticated;
grant select, delete on public.stripe_accounts to authenticated;
-- Status, number, paid amount and answers change only through the functions below.
revoke insert, update on public.proposals from authenticated;
grant insert (org_id, business_id, company_id, contact_id, deal_id, assessment_id, title, sections, ai_assisted, kind, items, schedule, currency, total_minor, expires_on) on public.proposals to authenticated;
grant update (company_id, contact_id, deal_id, title, sections, items, schedule, currency, total_minor, expires_on) on public.proposals to authenticated;
grant select, delete on public.invoices to authenticated;
grant insert (org_id, business_id, company_id, contact_id, deal_id, proposal_id, subscription_id, currency, due_on, period_on, note, subtotal_minor, tax_minor) on public.invoices to authenticated;
grant update (company_id, contact_id, deal_id, currency, due_on, note, subtotal_minor, tax_minor) on public.invoices to authenticated;

create function app.new_token() returns text language sql volatile set search_path = '' as $$ select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;
-- Sending makes the link work. It does not email anyone.
create function app.send_document(d uuid) returns text language plpgsql security definer set search_path = '' as $$
declare p public.proposals;
begin
  select * into p from public.proposals where id = d for update;
  if p.id is null or not app.in_business(p.org_id, p.business_id, 'proposals.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if p.status <> 'draft' then raise exception 'This document was already sent' using errcode = 'P0001'; end if;
  if p.expires_on < current_date then raise exception 'The expiry date has passed' using errcode = 'P0001'; end if;
  update public.proposals set status = 'sent', share_token = app.new_token(), sent_at = now(), sent_by = auth.uid(), viewed_at = null where id = d returning * into p;
  insert into public.document_versions (org_id, proposal_id, version, content, sent_by) values (p.org_id, d, p.version, jsonb_build_object('title', p.title, 'sections', p.sections, 'items', p.items, 'schedule', p.schedule, 'currency', p.currency, 'total_minor', p.total_minor, 'expires_on', p.expires_on), auth.uid());
  return p.share_token;
end $$;
create function app.revise_document(d uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.proposals p set status = 'draft', version = version + 1, share_token = null, sent_at = null, viewed_at = null, answered_at = null, answered_name = null, answered_email = null
    where id = d and status in ('sent','declined') and app.in_business(p.org_id, p.business_id, 'proposals.write');
  if not found then raise exception 'This document cannot be revised' using errcode = 'P0001'; end if;
end $$;
-- Claims an accepted document for invoicing, so its invoices are created once.
create function app.claim_invoicing(d uuid) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.proposals p set invoiced_at = now() where id = d and status = 'accepted' and invoiced_at is null and app.in_business(p.org_id, p.business_id, 'invoices.write'); return found;
end $$;
create function app.issue_invoice(i uuid) returns text language plpgsql security definer set search_path = '' as $$
declare v public.invoices; b public.billing_profiles; tz text;
begin
  select * into v from public.invoices where id = i for update;
  if v.id is null or not app.in_business(v.org_id, v.business_id, 'invoices.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if v.status <> 'draft' then raise exception 'This invoice was already issued' using errcode = 'P0001'; end if;
  if v.total_minor = 0 then raise exception 'Add at least one line with an amount' using errcode = 'P0001'; end if;
  if v.company_id is null and v.contact_id is null then raise exception 'Choose who this invoice is for' using errcode = 'P0001'; end if;
  if v.subtotal_minor <> (select coalesce(sum(net_minor), 0) from public.invoice_items where invoice_id = i) then raise exception 'The lines do not match the total. Save the invoice again.' using errcode = 'P0001'; end if;
  insert into public.billing_profiles (business_id, org_id) values (v.business_id, v.org_id) on conflict do nothing;
  update public.billing_profiles set next_number = next_number + 1 where business_id = v.business_id returning * into b;
  select x.timezone into tz from public.businesses x where x.id = v.business_id;
  update public.invoices set status = 'sent', number = b.prefix || lpad((b.next_number - 1)::text, 4, '0'), issued_on = (now() at time zone tz)::date, due_on = coalesce(due_on, (now() at time zone tz)::date + b.terms_days), share_token = app.new_token() where id = i returning * into v;
  return v.number;
end $$;
create function app.void_invoice(i uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.invoices v set status = 'void' where id = i and status = 'sent' and paid_minor = 0 and app.in_business(v.org_id, v.business_id, 'invoices.write');
  if not found then raise exception 'Only an issued invoice without payments can be voided. Refund its payments first.' using errcode = 'P0001'; end if;
end $$;

create function app.save_stripe(b uuid, a uuid, p_live boolean, k text, w text) returns void language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  select org_id into o from public.businesses where id = b;
  if o is null or not app.in_business(o, b, 'settings.manage') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if (select is_demo from public.organizations where id = o) then raise exception 'Demonstration workspaces cannot connect Stripe' using errcode = 'P0001'; end if;
  insert into public.stripe_accounts (id, org_id, business_id, live) values (a, o, b, p_live);
  insert into public.stripe_secrets values (a, k, w);
end $$;
create function app.save_stripe_webhook(a uuid, w text) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.stripe_secrets s set webhook_cipher = w from public.stripe_accounts c where s.account_id = a and c.id = a and app.in_business(c.org_id, c.business_id, 'settings.manage');
  if not found then raise exception 'Not permitted' using errcode = '42501'; end if;
end $$;

create function app.stripe_ready(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select s.webhook_cipher is not null from public.stripe_secrets s join public.stripe_accounts c on c.id = s.account_id where c.id = a and c.org_id = any((select app.member_orgs())::uuid[])
$$;
-- For refunding a Stripe payment from the CRM.
create function app.stripe_for_payment(p uuid) returns table (account_id uuid, cipher text) language sql stable security definer set search_path = '' as $$
  select a.id, s.key_cipher from public.payments x join public.stripe_accounts a on a.business_id = x.business_id join public.stripe_secrets s on s.account_id = a.id join public.organizations o on o.id = x.org_id
  where x.id = p and x.method = 'stripe' and x.kind = 'payment' and not o.is_demo and app.in_business(x.org_id, x.business_id, 'invoices.write')
$$;
create function app.link_subscription(s uuid, c uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.subscriptions x set company_id = c where id = s and app.in_business(x.org_id, x.business_id, 'invoices.write') and (c is null or app.can_link('company', x.org_id, c));
  if not found then raise exception 'Not permitted' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- public links and Stripe events. The app calls these without a signed-in user.
create function app.public_document(t text, seen boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.proposals; r jsonb;
begin
  select * into p from public.proposals where share_token = t and status <> 'draft';
  if p.id is null then return null; end if;
  if seen and p.viewed_at is null then update public.proposals set viewed_at = now() where id = p.id; end if;
  select jsonb_build_object('id', p.id, 'kind', p.kind, 'title', p.title, 'sections', p.sections, 'items', p.items, 'schedule', p.schedule, 'currency', p.currency, 'total_minor', p.total_minor, 'status', p.status, 'version', p.version, 'created_at', p.sent_at,
    'expires_on', p.expires_on, 'expired', p.status = 'sent' and p.expires_on < current_date, 'answered_at', p.answered_at, 'answered_name', p.answered_name,
    'client', (select name from public.companies where id = p.company_id), 'brand', jsonb_build_object('name', b.name, 'color', b.color, 'website', b.website, 'booking_url', b.booking_url)) into r from public.businesses b where b.id = p.business_id;
  return r;
end $$;
create function app.answer_document(t text, yes boolean, p_name text, p_email text, p_version int) returns text language plpgsql security definer set search_path = '' as $$
declare p public.proposals; who uuid;
begin
  select * into p from public.proposals where share_token = t for update;
  if p.id is null or p.status <> 'sent' then return 'closed'; end if;
  if p.expires_on < current_date then return 'expired'; end if;
  if p.version <> p_version then return 'changed'; end if;
  if length(btrim(p_name)) not between 2 and 200 or length(p_email) > 320 then return 'invalid'; end if;
  update public.proposals set status = case when yes then 'accepted' else 'declined' end, answered_at = now(), answered_name = btrim(p_name), answered_email = p_email where id = p.id;
  insert into public.audit_logs (org_id, business_id, actor_id, action, entity_type, entity_id, changes) values (p.org_id, p.business_id, null, case when yes then 'accept' else 'decline' end, 'proposals', p.id, jsonb_build_object('name', btrim(p_name), 'version', p.version));
  if p.deal_id is not null then insert into public.activities (org_id, business_id, deal_id, contact_id, company_id, type, subject, created_by) values (p.org_id, p.business_id, p.deal_id, p.contact_id, p.company_id, 'other', left(initcap(p.kind) || case when yes then ' accepted: ' else ' declined: ' end || p.title, 300), null); end if;
  who := coalesce(p.sent_by, p.created_by);
  if who is not null then insert into public.notifications (org_id, user_id, title, body, href) values (p.org_id, who, initcap(p.kind) || case when yes then ' accepted' else ' declined' end, left(p.title, 300), '/proposals/' || p.id); end if;
  return case when yes then 'accepted' else 'declined' end;
end $$;
create function app.public_invoice(t text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', i.id, 'number', i.number, 'status', i.status, 'currency', i.currency, 'issued_on', i.issued_on, 'due_on', i.due_on, 'note', i.note, 'subtotal_minor', i.subtotal_minor, 'tax_minor', i.tax_minor, 'total_minor', i.total_minor, 'paid_minor', i.paid_minor,
    'bill_to', coalesce((select name from public.companies where id = i.company_id), (select full_name from public.contacts where id = i.contact_id)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('description', x.description, 'quantity', x.quantity, 'unit_minor', x.unit_minor, 'discount_bp', x.discount_bp, 'tax_bp', x.tax_bp, 'net_minor', x.net_minor) order by x.position), '[]') from public.invoice_items x where x.invoice_id = i.id),
    'brand', jsonb_build_object('name', b.name, 'color', b.color, 'website', b.website, 'booking_url', null), 'from', jsonb_build_object('legal_name', p.legal_name, 'address', p.address, 'tax_number', p.tax_number, 'footer', p.footer),
    'payable', i.status = 'sent' and i.total_minor > i.paid_minor and exists (select 1 from public.stripe_accounts a join public.stripe_secrets s on s.account_id = a.id where a.business_id = i.business_id and s.webhook_cipher is not null))
  from public.invoices i join public.businesses b on b.id = i.business_id left join public.billing_profiles p on p.business_id = i.business_id where i.share_token = t and i.status <> 'draft'
$$;
create function app.stripe_for_invoice(t text) returns table (account_id uuid, cipher text) language sql stable security definer set search_path = '' as $$
  select a.id, s.key_cipher from public.invoices i join public.stripe_accounts a on a.business_id = i.business_id join public.stripe_secrets s on s.account_id = a.id join public.organizations o on o.id = i.org_id
  where i.share_token = t and i.status = 'sent' and i.total_minor > i.paid_minor and s.webhook_cipher is not null and not o.is_demo
$$;
create function app.stripe_webhook(a uuid) returns table (cipher text, key_cipher text, live boolean) language sql stable security definer set search_path = '' as $$ select s.webhook_cipher, s.key_cipher, c.live from public.stripe_secrets s join public.stripe_accounts c on c.id = s.account_id where c.id = a and s.webhook_cipher is not null $$;

-- One verified Stripe event. The event id and the payment id are both unique, so neither a repeated delivery nor two events about one payment can count money twice.
create function app.receive_stripe(a uuid, p_event text, p_at timestamptz, p jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare c public.stripe_accounts; i public.invoices; pay public.payments; s uuid; amt bigint := (p->>'amount')::bigint; ref text := p->>'ref';
begin
  select * into c from public.stripe_accounts where id = a;
  if c.id is null then return 'unknown'; end if;
  insert into public.stripe_events (account_id, event_id) values (a, p_event) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  update public.stripe_accounts set last_event_at = now() where id = a;
  if p->>'type' = 'payment' then
    if exists (select 1 from public.payments where org_id = c.org_id and external_id = ref) then return 'duplicate'; end if;
    if p->>'invoice' is not null then
      select * into i from public.invoices where id = (p->>'invoice')::uuid and business_id = c.business_id for update;
      if i.id is null then return 'unknown invoice'; end if;
    end if;
    select id into s from public.subscriptions where org_id = c.org_id and external_id = p->>'subscription';
    insert into public.payments (org_id, business_id, invoice_id, subscription_id, amount_minor, currency, method, external_id, received_at, created_by, note)
      values (c.org_id, c.business_id, i.id, s, amt, p->>'currency', 'stripe', ref, p_at, null, coalesce(p->>'note', ''));
    if c.created_by is not null then insert into public.notifications (org_id, user_id, title, body, href) values (c.org_id, coalesce(i.created_by, c.created_by),
      case when i.id is null then 'Subscription payment received' when i.status = 'void' then 'Payment received for a void invoice' when i.paid_minor + amt > i.total_minor then 'Invoice overpaid' else 'Payment received' end, coalesce(i.number, ''), case when i.id is null then '/payments' else '/invoices/' || i.id end); end if;
    return 'recorded';
  elsif p->>'type' = 'refund' then
    if exists (select 1 from public.payments where org_id = c.org_id and external_id = ref) then return 'duplicate'; end if;
    select * into pay from public.payments where org_id = c.org_id and business_id = c.business_id and external_id = p->>'payment';
    if pay.id is null then
      if p_at > now() - interval '1 hour' then raise exception 'Refund arrived before its payment'; end if; -- the event rolls back and Stripe delivers it again
      update public.stripe_accounts set last_error = 'A Stripe refund did not match any payment in the CRM: ' || left(ref, 100) where id = a; return 'unmatched';
    end if;
    insert into public.payments (org_id, business_id, refund_of, kind, amount_minor, currency, method, external_id, received_at, created_by) values (c.org_id, c.business_id, pay.id, 'refund', amt, p->>'currency', 'stripe', ref, p_at, null);
    return 'recorded';
  elsif p->>'type' = 'subscription' then
    insert into public.subscriptions as x (org_id, business_id, name, amount_minor, currency, interval, status, source, external_id, external_at, started_on, renews_on, canceled_on, created_by)
      values (c.org_id, c.business_id, left(p->>'name', 200), amt, p->>'currency', p->>'interval', p->>'status', 'stripe', ref, p_at, (p->>'started_on')::date, (p->>'renews_on')::date, (p->>'canceled_on')::date, null)
      on conflict (org_id, external_id) do update set name = excluded.name, amount_minor = excluded.amount_minor, currency = excluded.currency, interval = excluded.interval, status = excluded.status, renews_on = excluded.renews_on, canceled_on = excluded.canceled_on, external_at = excluded.external_at
      where x.business_id = c.business_id and x.external_at <= excluded.external_at; -- events can arrive out of order
    return 'recorded';
  elsif p->>'type' = 'failed' then
    if c.created_by is not null then insert into public.notifications (org_id, user_id, title, body, href) values (c.org_id, c.created_by, 'Subscription payment failed', left(coalesce(p->>'name', ''), 300), '/subscriptions'); end if;
    return 'recorded';
  end if;
  return 'ignored';
end $$;
do $$ declare f text; begin
  foreach f in array array['send_document(uuid)','revise_document(uuid)','claim_invoicing(uuid)','issue_invoice(uuid)','void_invoice(uuid)','save_stripe(uuid,uuid,boolean,text,text)','save_stripe_webhook(uuid,text)','stripe_ready(uuid)','stripe_for_payment(uuid)','link_subscription(uuid,uuid)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to authenticated', f); end loop;
  foreach f in array array['public_document(text,boolean)','answer_document(text,boolean,text,text,int)','public_invoice(text)','stripe_for_invoice(text)','stripe_webhook(uuid)','receive_stripe(uuid,text,timestamptz,jsonb)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to anon', f); end loop;
end $$;
revoke execute on function app.new_token(), app.apply_payment(), app.document_guard(), app.invoice_guard(), app.item_guard() from public;
