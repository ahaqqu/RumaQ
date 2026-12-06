-- Phase 4 (P4-1, #863): Superindo-only discovery seed, unique store_code
-- lookup index, and write-once discovered_tiles in campaign_revisions_guard().

insert into app.retailers (id, slug, name)
values (
  '01930000-0000-7000-8000-000000000001'::uuid,
  'superindo',
  'Superindo'
)
on conflict do nothing;

insert into app.retailer_regions (id, retailer_id, code, name)
values (
  '01930000-0000-7000-8000-000000000101'::uuid,
  '01930000-0000-7000-8000-000000000001'::uuid,
  'jabodetabek-palembang',
  'Jabodetabek-Palembang'
)
on conflict do nothing;

insert into app.store_sources (
  id,
  retailer_id,
  region_id,
  store_code,
  name,
  plugin_slug,
  run_mode,
  public_visibility,
  certification_state
)
values (
  '01930000-0000-7000-8000-000000000201'::uuid,
  '01930000-0000-7000-8000-000000000001'::uuid,
  '01930000-0000-7000-8000-000000000101'::uuid,
  'superindo-jabodetabek-palembang',
  'Superindo (Jabodetabek-Palembang)',
  'superindo',
  'manual_only'::app.source_mode,
  'hidden',
  'uncertified'
)
on conflict do nothing;

create unique index if not exists store_sources_store_code_uidx
  on app.store_sources (store_code);

create or replace function app.campaign_revisions_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.campaign_id is distinct from old.campaign_id
      or new.revision_no is distinct from old.revision_no
      or new.manifest is distinct from old.manifest
      or new.discovered_pages is distinct from old.discovered_pages
      or new.created_at is distinct from old.created_at
      -- W6 write-once rule: discovered_tiles may transition NULL -> int once
      -- while the revision is still discovered/capturing (Phase 4 -> Phase 5).
      -- Changing an already-declared count or mutating after terminal state is refused.
      or (new.discovered_tiles is distinct from old.discovered_tiles
          and (old.discovered_tiles is not null
               or old.coverage_state not in ('discovered', 'capturing')))
      or (old.coverage_state in ('complete', 'coverage_failed', 'review_required')
          and (new.title is distinct from old.title
               or new.valid_during is distinct from old.valid_during)))
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.campaign_revisions identity is immutable (revision %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;
