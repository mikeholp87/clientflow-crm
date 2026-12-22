-- Results of connection tests, and the Stripe key for a test that only reads.
create function app.note_integration(o uuid, p text, p_error text) returns void language sql security definer set search_path = '' as $$
  update public.integrations set verified_at = case when p_error is null then now() else verified_at end, last_error = left(p_error, 500) where org_id = o and provider = p and o = any(app.orgs_with('settings.manage'))
$$;
create function app.stripe_key(a uuid) returns table (account_id uuid, cipher text) language sql stable security definer set search_path = '' as $$
  select x.id, s.key_cipher from public.stripe_accounts x join public.stripe_secrets s on s.account_id = x.id join public.organizations o on o.id = x.org_id where x.id = a and not o.is_demo and app.key() is null and app.in_business(x.org_id, x.business_id, 'settings.manage')
$$;
revoke execute on function app.note_integration(uuid, text, text), app.stripe_key(uuid) from public;
grant execute on function app.note_integration(uuid, text, text), app.stripe_key(uuid) to authenticated;
