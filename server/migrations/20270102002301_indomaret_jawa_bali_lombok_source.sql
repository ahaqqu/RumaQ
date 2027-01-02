-- Indomaret v2 Phase A1 (Refs #1363): Idempotent Indomaret Jawa, Bali & Lombok source seed.
-- Starts manual_only / hidden / uncertified until Gate C5 review and certification pass.

insert into app.retailers (id, slug, name)
values (
  '01930000-0000-7000-8000-000000000003'::uuid,
  'indomaret',
  'Indomaret'
)
on conflict do nothing;

insert into app.retailer_regions (id, retailer_id, code, name)
values (
  '01930000-0000-7000-8000-000000000103'::uuid,
  '01930000-0000-7000-8000-000000000003'::uuid,
  'jawa-bali-lombok',
  'Jawa, Bali & Lombok'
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
  '01930000-0000-7000-8000-000000000203'::uuid,
  '01930000-0000-7000-8000-000000000003'::uuid,
  '01930000-0000-7000-8000-000000000103'::uuid,
  'indomaret-jawa-bali-lombok',
  'Indomaret (Jawa, Bali & Lombok)',
  'indomaret',
  'manual_only'::app.source_mode,
  'hidden',
  'uncertified'
)
on conflict do nothing;
