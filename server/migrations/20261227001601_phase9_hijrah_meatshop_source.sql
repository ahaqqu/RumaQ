-- Phase 9 (P9-1, #1179, Refs #770): Idempotent Hijrah Meatshop source seed.
-- Starts manual_only / hidden / uncertified (Gate C5).
-- Do not seed Meat 'N' Fresh or LOTTE here.

insert into app.retailers (id, slug, name)
values (
  '01930000-0000-7000-8000-000000000002'::uuid,
  'hijrah-meatshop',
  'Hijrah Meatshop'
)
on conflict do nothing;

insert into app.retailer_regions (id, retailer_id, code, name)
values (
  '01930000-0000-7000-8000-000000000102'::uuid,
  '01930000-0000-7000-8000-000000000002'::uuid,
  'jabodetabek-bandung',
  'Jabodetabek & Bandung'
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
  '01930000-0000-7000-8000-000000000202'::uuid,
  '01930000-0000-7000-8000-000000000002'::uuid,
  '01930000-0000-7000-8000-000000000102'::uuid,
  'hijrah-meatshop-jabodetabek-bandung',
  'Hijrah Meatshop (Jabodetabek & Bandung)',
  'instagram-promo',
  'manual_only'::app.source_mode,
  'hidden',
  'uncertified'
)
on conflict do nothing;
