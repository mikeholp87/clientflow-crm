-- Phase 2: mailboxes, email with explicit approval, templates, meetings, signed booking webhooks.
insert into public.permissions values ('email.read','Read email conversations'), ('email.write','Connect mailboxes, draft and approve email');

do $$ declare d text := pg_get_functiondef('app.seed_role_permissions(uuid)'::regprocedure); begin
  execute replace(d, $q$('admin','%'),$q$, $q$('admin','%'),('sales_manager','email.%'),('sales_rep','email.%'),('marketing_manager','email.%'),('support','email.%'),$q$);
end $$;
insert into public.role_permissions (org_id, role, permission)
  select o.id, r::public.app_role, p from public.organizations o, unnest(array['admin','sales_manager','sales_rep','marketing_manager','support']) r, unnest(array['email.read','email.write']) p on conflict do nothing;

create function app.in_business(o uuid, b uuid, perm text) returns boolean language sql stable security definer set search_path = '' as $$
  select o = any(app.full_orgs(perm)) or coalesce(b = any(app.businesses_with(perm)), false)
$$;

create table public.mailboxes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('local','gmail')),
  address citext not null check (address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'connected' check (status in ('connected','needs_reconnect','disconnected')),
  synced_until timestamptz not null default now(), last_error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, address), unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
-- Ciphertext only, encrypted by the app. No role can select from this table; see app.mailbox_secret.
create table public.mailbox_secrets (mailbox_id uuid primary key references public.mailboxes(id) on delete cascade, cipher text not null);

create table public.email_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid,
  name text not null check (length(btrim(name)) between 1 and 120), subject text not null check (length(subject) <= 300), body text not null check (length(body) <= 50000),
  archived_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);

create table public.email_threads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, mailbox_id uuid not null, contact_id uuid not null,
  subject text not null default '', external_id text,
  status text not null default 'open' check (status in ('open','closed')),
  last_message_at timestamptz, last_direction text check (last_direction in ('in','out')),
  created_at timestamptz not null default now(),
  unique (org_id, id), unique (mailbox_id, external_id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, mailbox_id) references public.mailboxes(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade
);
create index email_threads_list on public.email_threads (org_id, last_message_at desc nulls last);
create index email_threads_contact on public.email_threads (contact_id);

create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, thread_id uuid not null,
  direction text not null check (direction in ('in','out')),
  status text not null check (status in ('draft','queued','sending','sent','failed','canceled','received')),
  from_address citext not null, to_address citext not null check (to_address ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$'),
  subject text not null default '' check (length(subject) <= 300 and subject !~ '[\r\n]'), body text not null default '' check (length(body) <= 200000),
  external_id text, message_id text,
  send_after timestamptz, cancel_on_reply boolean not null default false,
  approved_by uuid, approved_at timestamptz, sent_at timestamptz, error text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (thread_id, external_id),
  foreign key (org_id, thread_id) references public.email_threads(org_id, id) on delete cascade
);
create index email_messages_thread on public.email_messages (thread_id, created_at);
create index email_messages_pending on public.email_messages (org_id, status) where status in ('draft','queued','failed');

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null, contact_id uuid, deal_id uuid,
  title text not null check (length(title) between 1 and 300), starts_at timestamptz not null, ends_at timestamptz not null check (ends_at > starts_at),
  location text, notes text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled','completed','canceled','no_show')),
  source text not null default 'manual' check (source in ('manual','cal','google')), external_id text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, source, external_id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, contact_id) references public.contacts(org_id, id) on delete cascade,
  foreign key (org_id, deal_id) references public.deals(org_id, id) on delete cascade
);
create index meetings_time on public.meetings (org_id, starts_at);

create table public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade, business_id uuid not null,
  kind text not null check (kind in ('cal')), last_received_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (business_id, kind), foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade
);
create table public.webhook_secrets (endpoint_id uuid primary key references public.webhook_endpoints(id) on delete cascade, cipher text not null);
create table public.webhook_events (
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade, event_key text not null, received_at timestamptz not null default now(), primary key (endpoint_id, event_key)
);

do $$ declare t text; begin
  foreach t in array array['mailboxes','mailbox_secrets','email_templates','email_threads','email_messages','meetings','webhook_endpoints','webhook_secrets','webhook_events'] loop
    execute format('alter table public.%I enable row level security', t); end loop;
  foreach t in array array['mailboxes','email_templates','email_messages','meetings'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t); end loop;
  -- Message bodies stay out of the audit log; approvals and sends are logged as events below.
  foreach t in array array['mailboxes','email_templates','meetings','webhook_endpoints'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
  foreach t in array array['mailboxes','email_threads'] loop
    execute format('create policy read on public.%I for select to authenticated using (org_id = any((select app.full_orgs(''email.read''))::uuid[]) or business_id = any((select app.businesses_with(''email.read''))::uuid[]))', t); end loop;
end $$;
create policy add on public.mailboxes for insert to authenticated with check (user_id = (select auth.uid()) and app.in_business(org_id, business_id, 'email.write'));
create policy edit on public.mailboxes for update to authenticated using (user_id = (select auth.uid()) or org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
grant select, insert on public.mailboxes to authenticated;
grant update (status, synced_until, last_error) on public.mailboxes to authenticated;

create policy read on public.email_templates for select to authenticated using (org_id = any((select app.orgs_with('email.read'))::uuid[]) and (business_id is null or org_id = any((select app.full_orgs('email.read'))::uuid[]) or business_id = any((select app.businesses_with('email.read'))::uuid[])));
create policy manage on public.email_templates for all to authenticated using (app.in_business(org_id, business_id, 'email.write')) with check (app.in_business(org_id, business_id, 'email.write'));
grant select, insert, update on public.email_templates to authenticated;

create policy add on public.email_threads for insert to authenticated with check (app.in_business(org_id, business_id, 'email.write') and app.can_link('contact', org_id, contact_id)
  and exists (select 1 from public.mailboxes m where m.id = mailbox_id and m.business_id = email_threads.business_id and m.status = 'connected'));
create policy edit on public.email_threads for update to authenticated using (app.in_business(org_id, business_id, 'email.write'));
grant select, insert on public.email_threads to authenticated;
grant update (status) on public.email_threads to authenticated;

create policy read on public.email_messages for select to authenticated using (exists (select 1 from public.email_threads t where t.id = thread_id));
-- People may only write drafts. Every other state is reached through the functions below.
create policy add on public.email_messages for insert to authenticated with check (direction = 'out' and status = 'draft' and created_by = (select auth.uid()) and approved_by is null
  and exists (select 1 from public.email_threads t join public.mailboxes m on m.id = t.mailbox_id where t.id = thread_id and m.address = from_address and app.in_business(t.org_id, t.business_id, 'email.write')));
create policy edit on public.email_messages for update to authenticated using (status = 'draft' and exists (select 1 from public.email_threads t where t.id = thread_id and app.in_business(t.org_id, t.business_id, 'email.write')));
create policy remove on public.email_messages for delete to authenticated using (status = 'draft' and exists (select 1 from public.email_threads t where t.id = thread_id and app.in_business(t.org_id, t.business_id, 'email.write')));
grant select, insert, delete on public.email_messages to authenticated;
grant update (to_address, subject, body, send_after, cancel_on_reply) on public.email_messages to authenticated;

create policy read on public.meetings for select to authenticated using (org_id = any((select app.full_orgs('tasks.read'))::uuid[]) or business_id = any((select app.businesses_with('tasks.read'))::uuid[]));
create policy manage on public.meetings for all to authenticated using (app.in_business(org_id, business_id, 'tasks.write'))
  with check (app.in_business(org_id, business_id, 'tasks.write') and (contact_id is null or app.can_link('contact', org_id, contact_id)) and (deal_id is null or app.can_link('deal', org_id, deal_id)));
grant select, insert, update on public.meetings to authenticated;
create policy manage on public.webhook_endpoints for all to authenticated using (app.in_business(org_id, business_id, 'settings.manage')) with check (app.in_business(org_id, business_id, 'settings.manage'));
grant select, insert, delete on public.webhook_endpoints to authenticated;

-- ---------------------------------------------------------------- secrets
create function app.set_mailbox_secret(m uuid, c text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.mailboxes where id = m and user_id = auth.uid()) then raise exception 'Not your mailbox' using errcode = '42501'; end if;
  insert into public.mailbox_secrets values (m, c) on conflict (mailbox_id) do update set cipher = excluded.cipher;
end $$;
create function app.mailbox_secret(m uuid) returns text language sql stable security definer set search_path = '' as $$
  select s.cipher from public.mailbox_secrets s join public.mailboxes b on b.id = s.mailbox_id where b.id = m and app.in_business(b.org_id, b.business_id, 'email.write')
$$;
create function app.disconnect_mailbox(m uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.mailboxes where id = m and (user_id = auth.uid() or org_id = any(app.full_orgs('settings.manage')))) then raise exception 'Not permitted' using errcode = '42501'; end if;
  delete from public.mailbox_secrets where mailbox_id = m;
  update public.mailboxes set status = 'disconnected' where id = m;
  update public.email_messages set status = 'canceled', error = 'Mailbox disconnected' where status = 'queued' and thread_id in (select id from public.email_threads where mailbox_id = m);
end $$;
create function app.set_webhook_secret(e uuid, c text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.webhook_endpoints w where w.id = e and app.in_business(w.org_id, w.business_id, 'settings.manage')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  insert into public.webhook_secrets values (e, c) on conflict (endpoint_id) do update set cipher = excluded.cipher;
end $$;
-- Callable before a request is authenticated, so it returns ciphertext only; the app decrypts it to check the signature.
create function app.webhook_secret(e uuid) returns text language sql stable security definer set search_path = '' as $$ select cipher from public.webhook_secrets where endpoint_id = e $$;

-- ---------------------------------------------------------------- sending
create function app.email_blocker(m public.email_messages) returns text language sql stable security definer set search_path = '' as $$
  select case
    when o.is_demo then 'Demonstration workspaces never send email'
    when b.status <> 'connected' then 'The mailbox is not connected'
    when c.archived_at is not null then 'This contact is archived'
    when not exists (select 1 from public.contact_emails e where e.contact_id = c.id and e.email = m.to_address) then 'The recipient address does not belong to this contact'
    when exists (select 1 from public.contact_business_relationships r where r.contact_id = c.id and r.business_id = t.business_id and r.email_consent = 'opted_out') then 'This contact opted out of email from this business'
    when btrim(m.subject) = '' or btrim(m.body) = '' then 'Add a subject and a message first'
    when m.subject || m.body ~ '\{\{' then 'Replace the unfilled {{placeholders}} first' end
  from public.email_threads t join public.organizations o on o.id = t.org_id join public.mailboxes b on b.id = t.mailbox_id join public.contacts c on c.id = t.contact_id where t.id = m.thread_id
$$;
create function app.approve_email(m uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.email_messages; t public.email_threads; why text;
begin
  select * into e from public.email_messages where id = m for update;
  select * into t from public.email_threads where id = e.thread_id;
  if e.id is null or not app.in_business(t.org_id, t.business_id, 'email.write') then raise exception 'Not permitted' using errcode = '42501'; end if;
  if e.status <> 'draft' then raise exception 'This message was already approved' using errcode = 'P0001'; end if;
  why := app.email_blocker(e);
  if why is not null then raise exception '%', why using errcode = 'P0001'; end if;
  update public.email_messages set status = 'queued', approved_by = auth.uid(), approved_at = now(), error = null where id = m;
  insert into public.background_jobs (org_id, kind, payload, run_at, run_as, max_attempts, dedupe_key)
    values (t.org_id, 'email.send', jsonb_build_object('message_id', m), greatest(coalesce(e.send_after, now()), now()), auth.uid(), 5, 'email.send:' || m || ':' || gen_random_uuid());
  insert into public.audit_logs (org_id, business_id, actor_id, action, entity_type, entity_id, changes) values (t.org_id, t.business_id, auth.uid(), 'approve', 'email_messages', m, jsonb_build_object('to', e.to_address, 'subject', e.subject));
end $$;
-- Back to an editable draft: a queued message is withdrawn, a failed or canceled one is reopened. Sending again needs a new approval.
create function app.reopen_email(m uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.email_messages e set status = 'draft', approved_by = null, approved_at = null, error = null from public.email_threads t
    where e.id = m and t.id = e.thread_id and e.direction = 'out' and e.status in ('queued','failed','canceled') and app.in_business(t.org_id, t.business_id, 'email.write');
  if not found then raise exception 'This message can no longer be changed' using errcode = 'P0001'; end if;
end $$;
-- Moves queued to sending in its own transaction, before the provider is called. A second worker, a retry or a canceled message gets nothing back.
create function app.claim_email(m uuid) returns setof public.email_messages language plpgsql security definer set search_path = '' as $$
declare e public.email_messages; why text;
begin
  select * into e from public.email_messages where id = m and status = 'queued' and approved_by = auth.uid() for update;
  if e.id is null or coalesce(e.send_after, now()) > now() then return; end if;
  why := app.email_blocker(e); -- consent may have changed since approval
  if why is not null then update public.email_messages set status = 'canceled', error = why where id = m; return; end if;
  return query update public.email_messages set status = 'sending' where id = m returning *;
end $$;
create function app.finish_email(m uuid, p_external text, p_thread text, p_message_id text, p_error text, p_retry boolean) returns void language plpgsql security definer set search_path = '' as $$
declare e public.email_messages; t public.email_threads;
begin
  update public.email_messages set status = case when p_error is null then 'sent' when p_retry then 'queued' else 'failed' end, error = p_error, external_id = p_external, message_id = p_message_id,
    sent_at = case when p_error is null then now() end where id = m and status = 'sending' and approved_by = auth.uid() returning * into e;
  if e.id is null then return; end if;
  select * into t from public.email_threads where id = e.thread_id;
  if p_error is null then
    update public.email_threads set last_message_at = now(), last_direction = 'out', external_id = coalesce(external_id, p_thread), subject = case when subject = '' then e.subject else subject end where id = t.id;
    insert into public.activities (org_id, business_id, contact_id, type, subject, created_by) values (t.org_id, t.business_id, t.contact_id, 'email', left('Email sent: ' || e.subject, 300), e.approved_by);
    insert into public.audit_logs (org_id, business_id, actor_id, action, entity_type, entity_id, changes) values (t.org_id, t.business_id, e.approved_by, 'send', 'email_messages', m, jsonb_build_object('to', e.to_address));
  elsif not p_retry then
    insert into public.notifications (org_id, user_id, title, body, href) values (t.org_id, e.approved_by, 'Email was not sent', e.subject || ': ' || p_error, '/inbox?thread=' || t.id);
  end if;
end $$;

-- ---------------------------------------------------------------- receiving
-- Only mail from people already in the CRM is stored, so connecting a personal mailbox does not copy private correspondence.
create function app.receive_email(m uuid, p_external text, p_thread text, p_from text, p_subject text, p_body text, p_at timestamptz, p_message_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare b public.mailboxes; c uuid; t public.email_threads; r uuid; s text := left(regexp_replace(coalesce(p_subject,''), '[\r\n]+', ' ', 'g'), 300);
begin
  select * into b from public.mailboxes where id = m and user_id = auth.uid();
  if b.id is null then raise exception 'Not your mailbox' using errcode = '42501'; end if;
  select e.contact_id into c from public.contact_emails e join public.contacts k on k.id = e.contact_id and k.archived_at is null where e.org_id = b.org_id and e.email = p_from::public.citext;
  if c is null or p_from::public.citext = b.address then return null; end if;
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
-- A reply from the contact stops every follow-up still waiting for that person from that business, in any thread.
create function app.cancel_followups() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.email_messages e set status = 'canceled', error = 'Canceled because the contact replied' from public.email_threads t, public.email_threads r
    where r.id = new.thread_id and t.contact_id = r.contact_id and t.business_id = r.business_id and e.thread_id = t.id and e.status = 'queued' and e.cancel_on_reply and e.approved_at <= coalesce(new.sent_at, now());
  return null;
end $$;
create trigger cancel_followups after insert on public.email_messages for each row when (new.direction = 'in') execute function app.cancel_followups();

-- ---------------------------------------------------------------- bookings
-- The app verifies the webhook signature before calling this. A repeated delivery is ignored.
create function app.receive_booking(e uuid, p_key text, p_event text, p_uid text, p_old_uid text, p_title text, p_start timestamptz, p_end timestamptz, p_location text, p_email text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare w public.webhook_endpoints; c uuid; owner uuid;
begin
  select * into w from public.webhook_endpoints where id = e;
  if w.id is null then return 'unknown'; end if;
  insert into public.webhook_events (endpoint_id, event_key) values (e, p_key) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  update public.webhook_endpoints set last_received_at = now() where id = e;
  if p_event = 'canceled' then
    update public.meetings set status = 'canceled' where org_id = w.org_id and source = 'cal' and external_id = p_uid;
    return 'canceled';
  end if;
  select contact_id into c from public.contact_emails where org_id = w.org_id and email = p_email::public.citext;
  if c is null then
    insert into public.contacts (org_id, first_name, last_name, created_by) values (w.org_id, split_part(p_name, ' ', 1), btrim(substr(p_name, length(split_part(p_name, ' ', 1)) + 1)), w.created_by) returning id into c;
    insert into public.contact_emails (org_id, contact_id, email, is_primary) values (w.org_id, c, p_email, true);
  end if;
  insert into public.contact_business_relationships (org_id, contact_id, business_id) values (w.org_id, c, w.business_id) on conflict do nothing;
  if p_old_uid is not null then update public.meetings set external_id = p_uid where org_id = w.org_id and source = 'cal' and external_id = p_old_uid; end if;
  insert into public.meetings (org_id, business_id, contact_id, title, starts_at, ends_at, location, source, external_id, created_by)
    values (w.org_id, w.business_id, c, left(p_title, 300), p_start, p_end, left(p_location, 500), 'cal', p_uid, w.created_by)
    on conflict (org_id, source, external_id) do update set starts_at = excluded.starts_at, ends_at = excluded.ends_at, title = excluded.title, location = excluded.location, status = 'scheduled';
  insert into public.activities (org_id, business_id, contact_id, type, subject, created_by) values (w.org_id, w.business_id, c, 'other', left('Meeting booked: ' || p_title, 300), null);
  select coalesce(k.owner_id, w.created_by) into owner from public.contacts k where k.id = c;
  if owner is not null then insert into public.notifications (org_id, user_id, title, body, href) values (w.org_id, owner, 'Meeting booked', left(p_title, 300), '/meetings'); end if;
  return 'saved';
end $$;

do $$ declare f text; begin
  foreach f in array array['in_business(uuid,uuid,text)','set_mailbox_secret(uuid,text)','mailbox_secret(uuid)','disconnect_mailbox(uuid)','set_webhook_secret(uuid,text)','approve_email(uuid)','reopen_email(uuid)','claim_email(uuid)',
    'finish_email(uuid,text,text,text,text,boolean)','receive_email(uuid,text,text,text,text,text,timestamptz,text)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to authenticated', f); end loop;
  foreach f in array array['webhook_secret(uuid)','receive_booking(uuid,text,text,text,text,text,timestamptz,timestamptz,text,text,text)'] loop
    execute format('revoke execute on function app.%s from public', f); execute format('grant execute on function app.%s to anon', f); end loop;
end $$;
revoke execute on function app.email_blocker(public.email_messages), app.cancel_followups() from public;
