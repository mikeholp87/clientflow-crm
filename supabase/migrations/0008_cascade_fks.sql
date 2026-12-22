-- Same reasoning as 0007 for pipelines and stages. Removing a user keeps their import history.
alter table deals
  drop constraint deals_org_id_pipeline_id_fkey,
  add constraint deals_org_id_pipeline_id_fkey foreign key (org_id, pipeline_id) references pipelines (org_id, id) deferrable initially deferred,
  drop constraint deals_pipeline_id_stage_id_fkey,
  add constraint deals_pipeline_id_stage_id_fkey foreign key (pipeline_id, stage_id) references pipeline_stages (pipeline_id, id) deferrable initially deferred;
alter table imports alter column created_by drop not null, drop constraint imports_created_by_fkey,
  add constraint imports_created_by_fkey foreign key (created_by) references profiles (id) on delete set null;
