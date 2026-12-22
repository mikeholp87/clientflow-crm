-- Lets the app record events that are not row changes (exports), attributed to the caller.
create function app.log_event(o uuid, p_action text, p_entity text, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not o = any(app.member_orgs()) then raise exception 'Not a member' using errcode = '42501'; end if;
  insert into public.audit_logs (org_id, actor_id, action, entity_type, changes) values (o, auth.uid(), p_action, p_entity, p_details);
end $$;

-- Tell people when an import they started finishes, and when someone else assigns them a task.
create function app.notify() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'imports' then
    if new.status is distinct from old.status and new.status in ('completed','failed','rolled_back') then
      insert into public.notifications (org_id, user_id, title, body, href) values (new.org_id, new.created_by,
        'Import ' || replace(new.status, '_', ' ') || ': ' || new.filename,
        new.created_count || ' created, ' || new.updated_count || ' updated, ' || new.skipped_count || ' skipped, ' || new.failed_count || ' failed', '/contacts/import?id=' || new.id);
    end if;
  elsif new.assignee_id is not null and new.assignee_id is distinct from auth.uid()
        and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    insert into public.notifications (org_id, user_id, title, body, href) values (new.org_id, new.assignee_id, 'Task assigned to you', new.title, '/tasks?assignee=me');
  end if;
  return null;
end $$;
create trigger notify after update on public.imports for each row execute function app.notify();
create trigger notify after insert or update of assignee_id on public.tasks for each row execute function app.notify();
revoke execute on function app.log_event(uuid,text,text,jsonb), app.notify() from public;
grant execute on function app.log_event(uuid,text,text,jsonb) to authenticated;
