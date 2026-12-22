-- Tenancy, permissions and Row Level Security foundation.
create extension if not exists pg_trgm;
create extension if not exists citext;

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

create type public.app_role as enum
  ('owner','admin','sales_manager','sales_rep','marketing_manager','support','accountant','read_only');

create function app.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- ---------------------------------------------------------------- tenancy
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  is_demo boolean not null default false,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email citext not null,
  full_name text not null default '',
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  website text,
  description text not null default '',
  color text not null default '#2563EB' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url text,
  booking_url text,
  email_signature text not null default '',
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'UTC',
  monthly_revenue_target_minor bigint check (monthly_revenue_target_minor >= 0),
  stalled_after_days int not null default 14 check (stalled_after_days between 1 and 365),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, slug),
  unique (org_id, id)
);

create table public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  -- true: every business, current and future. false: only rows in business_memberships.
  all_businesses boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user on public.memberships (user_id);

create table public.business_memberships (
  org_id uuid not null,
  business_id uuid not null,
  user_id uuid not null,
  primary key (business_id, user_id),
  foreign key (org_id, business_id) references public.businesses(org_id, id) on delete cascade,
  foreign key (org_id, user_id) references public.memberships(org_id, user_id) on delete cascade
);
create index business_memberships_user on public.business_memberships (user_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email citext not null,
  role public.app_role not null check (role <> 'owner'),
  all_businesses boolean not null default false,
  business_ids uuid[] not null default '{}',
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index invitations_pending on public.invitations (org_id, email) where accepted_at is null;

create table public.permissions (key text primary key, description text not null);
insert into public.permissions values
  ('contacts.read','View contacts and companies'),
  ('contacts.write','Create and edit contacts and companies'),
  ('contacts.delete','Archive, restore and merge contacts and companies'),
  ('contacts.export','Export contact data'),
  ('contacts.import','Import contact data'),
  ('deals.read','View pipelines and deals'),
  ('deals.write','Create and edit deals'),
  ('pipelines.manage','Configure pipelines and stages'),
  ('tasks.read','View tasks, notes and activity'),
  ('tasks.write','Create and edit tasks, notes and activity'),
  ('reports.read','View dashboards and reports'),
  ('settings.manage','Configure businesses, tags, fields and integrations'),
  ('members.manage','Invite people and change roles'),
  ('audit.read','View the audit log');

create table public.role_permissions (
  org_id uuid not null references public.organizations(id) on delete cascade,
  role public.app_role not null check (role <> 'owner'), -- owners always hold every permission
  permission text not null references public.permissions(key) on delete cascade,
  primary key (org_id, role, permission)
);

-- ---------------------------------------------------------------- access helpers
-- Policies call these as (select app.f('perm')) so Postgres evaluates them once per statement, not per row.
create function app.has_permission(o uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = auth.uid() and m.org_id = o
      and (m.role = 'owner' or exists (
        select 1 from public.role_permissions rp
        where rp.org_id = m.org_id and rp.role = m.role and rp.permission = perm)))
$$;
create function app.is_owner(o uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships where user_id = auth.uid() and org_id = o and role = 'owner')
$$;
create function app.member_orgs() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(org_id), '{}') from public.memberships where user_id = auth.uid()
$$;
create function app.orgs_with(perm text) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(org_id), '{}') from public.memberships
  where user_id = auth.uid() and app.has_permission(org_id, perm)
$$;
-- Organizations where the user holds perm across every business.
create function app.full_orgs(perm text) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(org_id), '{}') from public.memberships
  where user_id = auth.uid() and (all_businesses or role = 'owner') and app.has_permission(org_id, perm)
$$;
-- Businesses explicitly granted to the user where they hold perm.
create function app.businesses_with(perm text) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(bm.business_id), '{}') from public.business_memberships bm
  where bm.user_id = auth.uid() and app.has_permission(bm.org_id, perm)
$$;

create function app.on_auth_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;
create trigger on_auth_user after insert or update of email on auth.users
  for each row when (new.email is not null) execute function app.on_auth_user();

create function app.seed_role_permissions(o uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.role_permissions (org_id, role, permission)
  select o, r.role::public.app_role, p.key
  from (values
    ('admin','%'),
    ('sales_manager','contacts.%'),('sales_manager','deals.%'),('sales_manager','pipelines.manage'),
    ('sales_manager','tasks.%'),('sales_manager','reports.read'),
    ('sales_rep','contacts.read'),('sales_rep','contacts.write'),('sales_rep','deals.%'),
    ('sales_rep','tasks.%'),('sales_rep','reports.read'),
    ('marketing_manager','contacts.%'),('marketing_manager','deals.read'),
    ('marketing_manager','tasks.%'),('marketing_manager','reports.read'),
    ('support','contacts.read'),('support','contacts.write'),('support','tasks.%'),
    ('accountant','contacts.read'),('accountant','contacts.export'),('accountant','deals.read'),
    ('accountant','tasks.read'),('accountant','reports.read'),
    ('read_only','contacts.read'),('read_only','deals.read'),('read_only','tasks.read'),('read_only','reports.read')
  ) r(role, pattern)
  join public.permissions p on p.key like r.pattern
  on conflict do nothing
$$;

-- ---------------------------------------------------------------- audit
create table public.audit_logs (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  business_id uuid,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  changes jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_org on public.audit_logs (org_id, created_at desc);
create index audit_logs_entity on public.audit_logs (entity_type, entity_id);

create function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  diff jsonb := '{}';
begin
  -- Cascade from a deleted organization: the parent row is gone, so there is nowhere to log.
  if tg_op = 'DELETE' and not exists (select 1 from public.organizations where id = (r->>'org_id')::uuid) then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k.key, jsonb_build_array(o->k.key, k.value)), '{}') into diff
    from jsonb_each(n) k
    where k.value is distinct from o->k.key and k.key not in ('updated_at','last_activity_at','search');
    if diff = '{}' then return null; end if;
  elsif tg_op = 'DELETE' then
    diff := o - 'token_hash' - 'search';
  end if;
  insert into public.audit_logs (org_id, business_id, actor_id, action, entity_type, entity_id, changes)
  values ((r->>'org_id')::uuid,
          case when tg_table_name = 'businesses' then (r->>'id')::uuid else (r->>'business_id')::uuid end,
          auth.uid(), lower(tg_op), tg_table_name,
          coalesce(r->>'id', r->>'user_id')::uuid, diff);
  return null;
end $$;

create trigger audit after insert or update or delete on public.businesses for each row execute function app.audit();
create trigger audit after insert or update or delete on public.memberships for each row execute function app.audit();
create trigger audit after insert or update or delete on public.role_permissions for each row execute function app.audit();
create trigger audit after insert or update or delete on public.invitations for each row execute function app.audit();

-- An organization must always keep an owner.
create function app.protect_last_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from public.organizations where id = old.org_id for update)
     and not exists (select 1 from public.memberships where org_id = old.org_id and role = 'owner' and user_id <> old.user_id)
  then raise exception 'An organization must keep at least one owner' using errcode = 'P0001'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger protect_last_owner before update or delete on public.memberships
  for each row execute function app.protect_last_owner();

-- ---------------------------------------------------------------- RPCs that must bypass RLS
create function app.create_organization(org_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  insert into public.organizations (name) values (org_name) returning id into o;
  insert into public.memberships (org_id, user_id, role, all_businesses) values (o, auth.uid(), 'owner', true);
  perform app.seed_role_permissions(o);
  return o;
end $$;

create function app.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.invitations;
begin
  select i.* into inv from public.invitations i
  join public.profiles p on p.id = auth.uid() and p.email = i.email
  where i.token_hash = p_token_hash and i.accepted_at is null and i.expires_at > now()
  for update of i;
  if not found then raise exception 'Invitation is invalid, expired, or for another email address' using errcode = 'P0001'; end if;
  insert into public.memberships (org_id, user_id, role, all_businesses)
  values (inv.org_id, auth.uid(), inv.role, inv.all_businesses) on conflict do nothing;
  insert into public.business_memberships (org_id, business_id, user_id)
  select inv.org_id, b.id, auth.uid() from public.businesses b
  where b.org_id = inv.org_id and b.id = any(inv.business_ids) on conflict do nothing;
  update public.invitations set accepted_at = now() where id = inv.id;
  return inv.org_id;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.businesses enable row level security;
alter table public.memberships enable row level security;
alter table public.business_memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;

create policy read on public.organizations for select to authenticated using (id = any((select app.member_orgs())::uuid[]));
create policy edit on public.organizations for update to authenticated
  using (id = any((select app.full_orgs('settings.manage'))::uuid[]));

create policy read on public.profiles for select to authenticated using (
  id = (select auth.uid()) or id in (select user_id from public.memberships)); -- memberships RLS limits this to colleagues
create policy edit on public.profiles for update to authenticated using (id = (select auth.uid()));

create policy read on public.businesses for select to authenticated using (
  id in (select business_id from public.business_memberships where user_id = (select auth.uid()))
  or org_id in (select m.org_id from public.memberships m where m.user_id = (select auth.uid()) and (m.all_businesses or m.role = 'owner')));
create policy add on public.businesses for insert to authenticated with check (org_id = any((select app.full_orgs('settings.manage'))::uuid[]));
create policy edit on public.businesses for update to authenticated
  using (org_id = any((select app.full_orgs('settings.manage'))::uuid[]) or id = any((select app.businesses_with('settings.manage'))::uuid[]));

create policy read on public.memberships for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
-- Only owners may grant or change the owner role; nobody edits their own membership.
create policy edit on public.memberships for update to authenticated
  using (org_id = any((select app.full_orgs('members.manage'))::uuid[]) and user_id <> (select auth.uid())
         and (role <> 'owner' or app.is_owner(org_id)))
  with check (role <> 'owner' or app.is_owner(org_id));
create policy remove on public.memberships for delete to authenticated
  using ((org_id = any((select app.full_orgs('members.manage'))::uuid[]) and (role <> 'owner' or app.is_owner(org_id)))
         or user_id = (select auth.uid()));

create policy read on public.business_memberships for select to authenticated
  using (user_id = (select auth.uid()) or org_id = any((select app.orgs_with('members.manage'))::uuid[]));
create policy add on public.business_memberships for insert to authenticated
  with check (org_id = any((select app.full_orgs('members.manage'))::uuid[]));
create policy remove on public.business_memberships for delete to authenticated
  using (org_id = any((select app.full_orgs('members.manage'))::uuid[]));

create policy manage on public.invitations for all to authenticated
  using (org_id = any((select app.full_orgs('members.manage'))::uuid[]))
  with check (org_id = any((select app.full_orgs('members.manage'))::uuid[]));
create policy read on public.permissions for select to authenticated using (true);
create policy read on public.role_permissions for select to authenticated using (org_id = any((select app.member_orgs())::uuid[]));
-- Only owners edit the permission matrix; otherwise an administrator could widen any role, including their own.
create policy manage on public.role_permissions for all to authenticated
  using (app.is_owner(org_id)) with check (app.is_owner(org_id));
create policy read on public.audit_logs for select to authenticated
  using (org_id = any((select app.full_orgs('audit.read'))::uuid[]) or business_id = any((select app.businesses_with('audit.read'))::uuid[]));

-- ---------------------------------------------------------------- grants
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema app from public;
grant execute on function app.has_permission(uuid,text), app.is_owner(uuid), app.member_orgs(), app.orgs_with(text),
  app.full_orgs(text), app.businesses_with(text), app.create_organization(text), app.accept_invitation(text)
  to authenticated, service_role;
grant select on public.organizations, public.profiles, public.businesses, public.memberships, public.business_memberships,
  public.invitations, public.permissions, public.role_permissions, public.audit_logs to authenticated;
grant update (name, settings) on public.organizations to authenticated;
grant update (full_name, timezone) on public.profiles to authenticated;
grant insert, update on public.businesses to authenticated;
grant update (role, all_businesses), delete on public.memberships to authenticated;
grant insert, delete on public.business_memberships, public.invitations, public.role_permissions to authenticated;
grant all on all tables in schema public to service_role;
do $$ declare t text; begin
  foreach t in array array['organizations','profiles','businesses','memberships'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch_updated_at()', t);
  end loop;
end $$;
