-- Checked at commit, so deleting an organization can cascade through businesses and deals. Deleting only a business that has deals still fails.
alter table deals drop constraint deals_org_id_business_id_fkey,
  add constraint deals_org_id_business_id_fkey foreign key (org_id, business_id) references businesses (org_id, id) deferrable initially deferred;
