-- Correct the seeded display names for the Hijrahfood Meatshop source.
-- Phase 9 seeded these rows before the official long name was confirmed.
-- Keep the technical slug, store_code, IDs, and region label unchanged so
-- public URLs, ingest scopes, and the pipeline remain stable.

update app.retailers
set name = 'Hijrahfood Meatshop'
where id = '01930000-0000-7000-8000-000000000002'::uuid
  and slug = 'hijrah-meatshop'
  and name is distinct from 'Hijrahfood Meatshop';

update app.store_sources
set name = 'Hijrahfood Meatshop (Jabodetabek & Bandung)'
where id = '01930000-0000-7000-8000-000000000202'::uuid
  and store_code = 'hijrah-meatshop-jabodetabek-bandung'
  and name is distinct from 'Hijrahfood Meatshop (Jabodetabek & Bandung)';
