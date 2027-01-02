-- Alfamart v2 Phase B2 (Refs #1364): Idempotent Alfamart Pulau Jawa source seed.
-- Starts manual_only / hidden / uncertified until Gate C5 review and certification pass.

insert into app.retailers (id, slug, name)
values (
  '01930000-0000-7000-8000-000000000004'::uuid,
  'alfamart',
  'Alfamart'
)
on conflict do nothing;

insert into app.retailer_regions (id, retailer_id, code, name)
values (
  '01930000-0000-7000-8000-000000000104'::uuid,
  '01930000-0000-7000-8000-000000000004'::uuid,
  'jawa',
  'Pulau Jawa'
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
  '01930000-0000-7000-8000-000000000204'::uuid,
  '01930000-0000-7000-8000-000000000004'::uuid,
  '01930000-0000-7000-8000-000000000104'::uuid,
  'alfamart-jawa',
  'Alfamart (Pulau Jawa)',
  'instagram-promo',
  'manual_only'::app.source_mode,
  'hidden',
  'uncertified'
)
on conflict do nothing;
