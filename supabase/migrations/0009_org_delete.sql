-- Deleting an organization removes its deals directly, and audit triggers stay quiet while its rows go.
alter table deals add constraint deals_org_id_fkey foreign key (org_id) references organizations (id) on delete cascade;
CREATE OR REPLACE FUNCTION app.audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  diff jsonb := '{}';
begin
  -- Cascade from a deleted organization, including the updates made by "on delete set null": the parent row is gone, so there is nowhere to log.
  if not exists (select 1 from public.organizations where id = (r->>'org_id')::uuid) then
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
end $function$;
