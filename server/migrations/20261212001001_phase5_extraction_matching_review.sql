-- Phase 5 (P5-1, #889 under #766 & #758): extraction provenance, provider
-- telemetry, cost ledger, review time, normalized product matching, product
-- image candidates, sealed taxonomy v0.4, and tile/offer/evidence extensions.
--
-- Append-only ledger tables carry BEFORE UPDATE OR DELETE deny triggers
-- reading rumaq.allow_mutation (SQLSTATE 42501) and hold select+insert only
-- for rumaq_app (select-only on sealed taxonomy tables). No PK carries a
-- database default, and all finite vocabularies use text + CHECK rather than
-- app.* enums (keeping the frozen domain kernel unchanged).

-- ---------------------------------------------------------------------------
-- 0. Shared append-only trigger & existing-table prerequisites
-- ---------------------------------------------------------------------------

create function app.phase5_ledger_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception '%.% is append-only', tg_table_schema, tg_table_name
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

alter table app.campaign_pages
  add constraint campaign_pages_id_uniq unique (id);

alter table app.evidence_pins
  drop constraint if exists evidence_pins_owner_type_check,
  add constraint evidence_pins_owner_type_check
    check (owner_type in ('campaign_page', 'offer_version', 'product', 'raw_extraction'));

-- ---------------------------------------------------------------------------
-- 1. Release & provenance ledgers (append-only)
-- ---------------------------------------------------------------------------

create table app.prompt_versions (
  id             uuid primary key,
  prompt_key     text not null check (btrim(prompt_key) <> ''),
  version        text not null check (btrim(version) <> ''),
  sha256         bytea not null check (octet_length(sha256) = 32),
  schema_version text not null check (btrim(schema_version) <> ''),
  schema_sha256  bytea not null check (octet_length(schema_sha256) = 32),
  created_at     timestamptz not null default now(),
  unique (prompt_key, version)
);

create trigger prompt_versions_immutable
  before update or delete on app.prompt_versions
  for each row execute function app.phase5_ledger_immutable();

create table app.model_releases (
  id              uuid primary key,
  provider        text not null check (provider in ('google-ai-studio', 'google_ai')),
  model           text not null check (btrim(model) <> ''),
  thinking_level  text not null default ''
    check (thinking_level in ('', 'minimal', 'low', 'medium', 'high', 'xhigh')),
  pricing_version text not null check (btrim(pricing_version) <> ''),
  created_at      timestamptz not null default now(),
  unique (provider, model, thinking_level)
);

create trigger model_releases_immutable
  before update or delete on app.model_releases
  for each row execute function app.phase5_ledger_immutable();

create table app.pipeline_releases (
  id          uuid primary key,
  release_ref text not null unique check (btrim(release_ref) <> ''),
  git_sha     text not null check (btrim(git_sha) <> ''),
  created_at  timestamptz not null default now()
);

create trigger pipeline_releases_immutable
  before update or delete on app.pipeline_releases
  for each row execute function app.phase5_ledger_immutable();

grant select, insert on app.prompt_versions, app.model_releases,
  app.pipeline_releases to rumaq_app;
grant select on app.prompt_versions, app.model_releases,
  app.pipeline_releases to rumaq_readonly;

-- ---------------------------------------------------------------------------
-- 2. Sealed Taxonomy v0.4 & categories (append-only, migration-seeded)
-- ---------------------------------------------------------------------------

create table app.taxonomy_versions (
  version      text primary key check (btrim(version) <> ''),
  sha256       bytea not null check (octet_length(sha256) = 32),
  bucket_count int not null check (bucket_count > 0),
  created_at   timestamptz not null default now()
);

create trigger taxonomy_versions_immutable
  before update or delete on app.taxonomy_versions
  for each row execute function app.phase5_ledger_immutable();

create table app.categories (
  taxonomy_version text not null references app.taxonomy_versions (version),
  slug             text not null check (btrim(slug) <> ''),
  criteria         text not null check (btrim(criteria) <> ''),
  display_order    int not null check (display_order >= 1),
  primary key (taxonomy_version, slug),
  unique (taxonomy_version, display_order)
);

create trigger categories_immutable
  before update or delete on app.categories
  for each row execute function app.phase5_ledger_immutable();

grant select on app.taxonomy_versions, app.categories to rumaq_app, rumaq_readonly;

-- Sealed v0.4 seed (49 buckets, verbatim from RumaQ-pipeline taxonomy.ts;
-- SHA-256 matches kategoriQuestion() in benchmarks/decisions/samples/version.json).
insert into app.taxonomy_versions (version, sha256, bucket_count)
values (
  'v0.4',
  decode('169d36eef7f2070a86f6bff2dcdcbf020dc6eb630d56045c517fb7b438d5c64b', 'hex'),
  49
);

insert into app.categories (taxonomy_version, slug, criteria, display_order) values
  ('v0.4', 'sayuran', 'Sayuran segar atau kemasan: cabe, paprika, wortel, bayam, kol, jamur, tauge, bawang, kentang, ubi, tahu/tempe; BUKAN cabe bubuk/bumbu masak (bumbu-bahan-masak), BUKAN snack rasa sayur (snack)', 1),
  ('v0.4', 'buah', 'Buah segar atau kemasan: apel, jeruk, pisang, mangga, melon, anggur, pear/pir; BUKAN jus/minuman (minuman-lain), BUKAN sabun rasa jeruk (alat-mandi)', 2),
  ('v0.4', 'telur', 'Telur ayam/puyuh segar kemasan; BUKAN snack bertelur (kacang telur → snack)', 3),
  ('v0.4', 'susu-uht', 'Susu minum non-bayi: UHT, susu segar/pasteurisasi, susu bubuk dewasa/keluarga (DANCOW), kental manis, evaporasi; BUKAN susu formula/pertumbuhan bayi (susu-formula)', 4),
  ('v0.4', 'susu-formula', 'Susu formula & pertumbuhan bayi (BEBELAC, SGM, NUTRILON, ENFAGROW, MORINAGA), termasuk format bubuk/UHT bayi; BUKAN susu bubuk dewasa (DANCOW → susu-uht), BUKAN pasta gigi (''FORMULA sikat gigi'')', 5),
  ('v0.4', 'makanan-bayi', 'Makanan/snack bayi: bubur bayi, Cerelac, MILNA puff; BUKAN susu formula (susu-formula)', 6),
  ('v0.4', 'popok-perlengkapan-bayi', 'Popok bayi & dewasa, minyak telon, babypowder, baby bath (ZWITSAL), botol susu, dot, pencuci botol susu, tisu bayi/baby wipes', 7),
  ('v0.4', 'ayam-unggas', 'Ayam/unggas segar atau olahan: dada, paha, utuh, organ/dalaman (ampela, ati, kaki/ceker), bebek; BUKAN nugget/sosis beku (makanan-beku)', 8),
  ('v0.4', 'sapi-beef', 'Daging sapi segar/olahan (giling, wagyu, kornet)', 9),
  ('v0.4', 'ikan-seafood', 'Ikan/seafood segar atau olahan; BUKAN produk beku (makanan-beku)', 10),
  ('v0.4', 'makanan-beku', 'Makanan beku siap olah: sosis, bakso, nugget, dimsum, kentang goreng beku/french fries, udang lapis tepung, crab stick', 11),
  ('v0.4', 'makanan-siap-saji', 'Makanan siap saji / READY TO EAT: nasi ayam geprek, nasi goreng, onigiri', 12),
  ('v0.4', 'makanan-hewan', 'Makanan hewan, litter, pakan', 13),
  ('v0.4', 'beras', 'Beras semua merek/kemasan', 14),
  ('v0.4', 'minyak-goreng', 'Minyak goreng kemasan (sawit, kelapa, jagung)', 15),
  ('v0.4', 'mi-instan-pasta', 'Mi instan/cup, bihun, sohun, kwetiau, spaghetti & makaroni kering (Indomie, Pop Mie, Barilla)', 16),
  ('v0.4', 'tepung-bahan-kue', 'Tepung terigu/beras/maizena/tapioka/sagu, tepung bumbu, soda kue, baking powder, agar-agar', 17),
  ('v0.4', 'kacang-bijian', 'Kacang untuk masak & biji-bijian: kacang hijau/merah/tanah, kedelai, chia, oat/havermut, muesli, granola; BUKAN kacang snack kemasan (snack — MR.P, GARUDA ATOM, DUA KELINCI), BUKAN minuman sari kacang (minuman-lain)', 18),
  ('v0.4', 'bumbu-bahan-masak', 'Bumbu masak, kaldu, penyedap, santan, kari, cabe bubuk, gula, garam, pemanis', 19),
  ('v0.4', 'saus-kecap', 'Saus, kecap, sambal, mayones', 20),
  ('v0.4', 'keju-yogurt', 'Keju, cheese slice, yogurt, butter, margarine', 21),
  ('v0.4', 'snack', 'Snack, biskuit, wafer, cokelat, keripik, kerupuk/crackers, emping, kacang snack kemasan', 22),
  ('v0.4', 'es-krim-dessert', 'Es krim, gelato, puding (Walls, Campina, AICE)', 23),
  ('v0.4', 'roti-bakery-cake', 'Roti tawar, kue/cake, bolu, kue tradisional Indonesia (risol, lemper, getuk, nagasari), pastry; BUKAN snack kemasan (snack)', 24),
  ('v0.4', 'suplemen-herbal-obat', 'Vitamin, suplemen, obat bebas, herbal/jamu, minyak angin, madu, antiseptik (SANGOBION, BETADINE, CAP KAPAK); BUKAN susu/kacang rasa madu, BUKAN teh herbal kemasan minuman (teh-kopi)', 25),
  ('v0.4', 'teh-kopi', 'Teh, kopi, minuman bubuk/sachet', 26),
  ('v0.4', 'minuman-lain', 'Jus, isotonic, soda, sirup, minuman energi, air mineral', 27),
  ('v0.4', 'kosmetik', 'Serum, sunscreen, moisturizer, bedak, skincare (SKINTIFIC, AZARINE, CETAPHIL)', 28),
  ('v0.4', 'alat-mandi', 'Sabun mandi, sampo, conditioner, lotion badan, handuk mandi/handuk; BUKAN sabun mandi/sampo bayi (popok-perlengkapan-bayi), BUKAN pewangi ruangan/mobil (pewangi-ruangan), BUKAN parfum badan (parfum-deodoran), BUKAN skincare (kosmetik)', 29),
  ('v0.4', 'parfum-deodoran', 'Parfum badan/manusia: parfum, eau de parfum, deodoran, body mist, cologne (BRAVEN, EVANGELINE, NIVEA, DOVE); BUKAN pewangi ruangan/mobil (pewangi-ruangan), BUKAN pewangi pakaian (cuci-baju)', 30),
  ('v0.4', 'pewangi-ruangan', 'Pengharum ruangan & mobil: air freshener spray/elektrik/refill, hanging paper, pewangi mobil (GLADE, STELLA, DAHLIA, DORFREE, LITTLE TREES); BUKAN parfum/deodoran badan (parfum-deodoran), BUKAN anti-nyamuk (pembasmi-serangga)', 31),
  ('v0.4', 'perawatan-mulut', 'Pasta gigi, sikat gigi, mouthwash', 32),
  ('v0.4', 'pembalut', 'Pembalut & pantiliner (KOTEX, SOFTEX, CHARM)', 33),
  ('v0.4', 'alat-tulis-kantor', 'Alat tulis & kertas kantor: kertas HVS/printer (A4, F4), buku tulis, pulpen/pensil/spidol, map/ordner/plastik map, staples/klip/isolasi, tinta/toner printer, amplop, nota/kwitansi', 34),
  ('v0.4', 'tissue-towel', 'Tissue, kitchen towel, tisu basah, handuk kertas; BUKAN baby wipes/tisu bayi (popok-perlengkapan-bayi), BUKAN handuk mandi (alat-mandi)', 35),
  ('v0.4', 'cuci-baju', 'Deterjen, pelembut, pewangi pakaian, pemutih (RINSO, MOLTO, DOWNY)', 36),
  ('v0.4', 'cuci-piring', 'Sabun cuci piring, sponge/sabut spons (SUNLIGHT, MAMA LEMON, 3M); BUKAN snack sponge (OISHI), BUKAN sikat lantai (perlengkapan-rumah)', 37),
  ('v0.4', 'pembersih-rumah', 'Pembersih lantai, kamar mandi, toilet (HARPIC), karbol wangi, porselen', 38),
  ('v0.4', 'elektronik', 'Lampu, baterai, rice cooker, blender, kipas, charger, kabel', 39),
  ('v0.4', 'alat-makan', 'Piring, gelas, tumbler, sendok, garpu, kotak makan/lunch box', 40),
  ('v0.4', 'perlengkapan-rumah', 'Sapu, kantong sampah, keset, keranjang, gantungan, tempat sampah; BUKAN elektronik, BUKAN alat makan', 41),
  ('v0.4', 'pakaian', 'Baju, vest, kaos, celana, topi', 42),
  ('v0.4', 'pakaian-dalam', 'Pakaian dalam, celana dalam, celana menstruasi', 43),
  ('v0.4', 'alas-kaki', 'Sandal, sepatu, slipper', 44),
  ('v0.4', 'mainan', 'Mainan anak (diecast, puzzle)', 45),
  ('v0.4', 'otomotif', 'Perawatan mobil & motor: car shampoo, tire gel; BUKAN pengharum mobil (pewangi-ruangan)', 46),
  ('v0.4', 'cocok-tanam', 'Kebutuhan cocok tanam: bibit/benih tanaman, tanaman hias, pupuk, media tanam; BUKAN sayuran segar (sayuran)', 47),
  ('v0.4', 'pembasmi-serangga', 'Pembasmi serangga & anti-nyamuk: spray/elektrik/bakar (BAYGON, HIT, VAPE, FUMAKILLA); BUKAN air freshener (pewangi-ruangan)', 48),
  ('v0.4', 'lainnya', 'Tidak cocok dengan kategori mana pun di atas', 49);

-- ---------------------------------------------------------------------------
-- 3. Extend app.products (normalized identity, sizing, image, approval, FK)
-- ---------------------------------------------------------------------------

alter table app.products
  add column form             text check (form is null or btrim(form) <> ''),
  add column normalized_brand text not null default ''
    check (normalized_brand = lower(btrim(normalized_brand))),
  add column normalized_name  text,
  add column size_value       numeric check (size_value is null or size_value > 0),
  add column size_unit        text check (size_unit is null or size_unit in ('g', 'ml', 'pcs')),
  add column pack_count       int not null default 1 check (pack_count >= 1),
  add column image_sha256     bytea references app.evidence_assets (sha256)
    check (image_sha256 is null or octet_length(image_sha256) = 32),
  add column image_kind       text
    check (image_kind is null or image_kind in ('exact_packshot', 'illustrative_placeholder')),
  add column approved_by      uuid,
  add column approved_at      timestamptz,
  add column taxonomy_version text not null default 'v0.4',
  add constraint products_image_pair check ((image_sha256 is null) = (image_kind is null)),
  add constraint products_approved_pair check ((approved_by is null) = (approved_at is null)),
  add constraint products_category_fk
    foreign key (taxonomy_version, category_slug)
    references app.categories (taxonomy_version, slug);

update app.products
set normalized_name = lower(btrim(name)),
    normalized_brand = coalesce(lower(btrim(brand)), '')
where normalized_name is null;

alter table app.products
  alter column normalized_name set not null,
  add constraint products_normalized_name_check
    check (btrim(normalized_name) <> '' and normalized_name = lower(btrim(normalized_name)));

create index products_normalized_trgm_idx
  on app.products
  using gin ((normalized_brand || ' ' || normalized_name) app.gin_trgm_ops);

create or replace function app.products_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.created_at is distinct from old.created_at
      or new.taxonomy_version is distinct from old.taxonomy_version
      or (old.approved_by is not null and (
            new.approved_by is distinct from old.approved_by
            or new.approved_at is distinct from old.approved_at)))
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.products immutable field changed (product %)', old.id
      using errcode = '42501';
  end if;
  if new.name is distinct from old.name
    and new.normalized_name is not distinct from old.normalized_name then
    new.normalized_name := lower(btrim(new.name));
  end if;
  if new.brand is distinct from old.brand
    and new.normalized_brand is not distinct from old.normalized_brand then
    new.normalized_brand := coalesce(lower(btrim(new.brand)), '');
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

create function app.products_pin_evidence() returns trigger
  language plpgsql
as $$
begin
  if new.image_sha256 is not null then
    insert into app.evidence_pins (sha256, owner_type, owner_id)
    values (new.image_sha256, 'product', new.id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger products_pin_evidence
  after insert or update of image_sha256 on app.products
  for each row execute function app.products_pin_evidence();

-- ---------------------------------------------------------------------------
-- 4. Extraction, provider telemetry, cost ledger & review time (append-only)
-- ---------------------------------------------------------------------------

create table app.raw_extractions (
  id                  uuid primary key,
  campaign_page_id    uuid not null,
  revision_id         uuid not null references app.campaign_revisions (id),
  run_id              uuid not null references app.pipeline_runs (id),
  prompt_version_id   uuid not null references app.prompt_versions (id),
  model_release_id    uuid not null references app.model_releases (id),
  pipeline_release_id uuid not null references app.pipeline_releases (id),
  raw_response_sha256 bytea not null references app.evidence_assets (sha256)
    check (octet_length(raw_response_sha256) = 32),
  parse_status        text not null
    check (parse_status in ('parsed', 'invalid_json', 'schema_failed')),
  parse_error         text,
  created_at          timestamptz not null default now(),
  foreign key (revision_id, campaign_page_id)
    references app.campaign_pages (campaign_revision_id, id),
  unique (id, campaign_page_id)
);

create index raw_extractions_page_idx
  on app.raw_extractions (revision_id, campaign_page_id);
create index raw_extractions_run_idx
  on app.raw_extractions (run_id);

create trigger raw_extractions_immutable
  before update or delete on app.raw_extractions
  for each row execute function app.phase5_ledger_immutable();

create function app.raw_extractions_pin_evidence() returns trigger
  language plpgsql
as $$
begin
  insert into app.evidence_pins (sha256, owner_type, owner_id)
  values (new.raw_response_sha256, 'raw_extraction', new.id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger raw_extractions_pin_evidence
  after insert on app.raw_extractions
  for each row execute function app.raw_extractions_pin_evidence();

create table app.provider_calls (
  id                      uuid primary key,
  run_id                  uuid references app.pipeline_runs (id),
  capability              text not null
    check (capability in ('ocr_extract', 'categorize_decision', 'image_search_grounding')),
  model_release_id        uuid not null references app.model_releases (id),
  raw_extraction_id       uuid references app.raw_extractions (id),
  external_interaction_id text,
  status                  text not null check (status in ('succeeded', 'failed')),
  input_tokens            int not null default 0 check (input_tokens >= 0),
  output_tokens           int not null default 0 check (output_tokens >= 0),
  thinking_tokens         int not null default 0 check (thinking_tokens >= 0),
  cached_input_tokens     int not null default 0 check (cached_input_tokens >= 0),
  latency_ms              int not null default 0 check (latency_ms >= 0),
  estimated_cost_usd      numeric(12, 6)
    check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  pricing_version         text not null check (btrim(pricing_version) <> ''),
  created_at              timestamptz not null default now()
);

create index provider_calls_run_idx
  on app.provider_calls (run_id) where run_id is not null;
create index provider_calls_raw_extraction_idx
  on app.provider_calls (raw_extraction_id) where raw_extraction_id is not null;

create trigger provider_calls_immutable
  before update or delete on app.provider_calls
  for each row execute function app.phase5_ledger_immutable();

create table app.cost_ledger (
  id               uuid primary key,
  run_id           uuid not null references app.pipeline_runs (id),
  revision_id      uuid references app.campaign_revisions (id),
  provider_call_id uuid not null unique references app.provider_calls (id),
  amount_usd       numeric(12, 6) check (amount_usd is null or amount_usd >= 0),
  recorded_at      timestamptz not null default now()
);

create index cost_ledger_run_idx on app.cost_ledger (run_id);
create index cost_ledger_revision_idx
  on app.cost_ledger (revision_id) where revision_id is not null;

create trigger cost_ledger_immutable
  before update or delete on app.cost_ledger
  for each row execute function app.phase5_ledger_immutable();

create table app.extraction_items (
  id                   uuid primary key,
  raw_extraction_id    uuid not null references app.raw_extractions (id),
  campaign_page_id     uuid not null references app.campaign_pages (id),
  tile_no              int not null check (tile_no >= 1),
  raw_name             text not null check (btrim(raw_name) <> ''),
  normalized_name      text not null check (btrim(normalized_name) <> ''),
  raw_brand            text,
  normalized_brand     text not null default '',
  size_raw             text,
  size_value           numeric check (size_value is null or size_value > 0),
  size_unit            text check (size_unit is null or size_unit in ('g', 'ml', 'pcs')),
  pack_count           int not null default 1 check (pack_count >= 1),
  pack_label           text,
  form                 text,
  variant              text,
  shelf_price_idr      int check (shelf_price_idr is null or shelf_price_idr >= 0),
  original_price_idr   int check (original_price_idr is null or original_price_idr >= 0),
  member_price_idr     int check (member_price_idr is null or member_price_idr >= 0),
  valid_from           date,
  valid_until          date,
  expected_disposition text not null
    check (expected_disposition in ('accepted', 'rejected', 'blocker', 'quarantined')),
  validator_warnings   text[] not null default '{}',
  identity_disposition text not null check (identity_disposition in (
    'attach_existing_approved',
    'new_product_requires_approval',
    'ambiguous_requires_review',
    'multi_variant_quarantine'
  )),
  matched_product_id   uuid references app.products (id),
  evidence_bbox        real[] check (
    evidence_bbox is null or (
      array_length(evidence_bbox, 1) = 4
      and evidence_bbox[1] >= 0 and evidence_bbox[2] >= 0
      and evidence_bbox[3] <= 1 and evidence_bbox[4] <= 1
      and evidence_bbox[1] < evidence_bbox[3]
      and evidence_bbox[2] < evidence_bbox[4]
    )
  ),
  payload_json         jsonb not null,
  created_at           timestamptz not null default now(),
  unique (raw_extraction_id, tile_no),
  foreign key (raw_extraction_id, campaign_page_id)
    references app.raw_extractions (id, campaign_page_id),
  check (valid_from is null or valid_until is null or valid_from <= valid_until),
  check (identity_disposition <> 'attach_existing_approved' or matched_product_id is not null)
);

create index extraction_items_page_idx on app.extraction_items (campaign_page_id);
create index extraction_items_matched_product_idx
  on app.extraction_items (matched_product_id) where matched_product_id is not null;

create trigger extraction_items_immutable
  before update or delete on app.extraction_items
  for each row execute function app.phase5_ledger_immutable();

create table app.review_time_entries (
  id               uuid primary key,
  revision_id      uuid not null references app.campaign_revisions (id),
  reviewer_user_id uuid not null,
  queue            text not null
    check (queue in ('coverage', 'extraction', 'identity', 'category', 'publication')),
  duration_seconds int not null check (duration_seconds > 0),
  recorded_at      timestamptz not null default now()
);

create index review_time_entries_revision_idx
  on app.review_time_entries (revision_id, queue);

create trigger review_time_entries_immutable
  before update or delete on app.review_time_entries
  for each row execute function app.phase5_ledger_immutable();

grant select, insert on app.raw_extractions, app.provider_calls,
  app.cost_ledger, app.extraction_items, app.review_time_entries to rumaq_app;
grant select on app.raw_extractions, app.provider_calls,
  app.cost_ledger, app.extraction_items, app.review_time_entries to rumaq_readonly;

-- ---------------------------------------------------------------------------
-- 5. Matching, product image candidates & category suggestions
-- ---------------------------------------------------------------------------

create table app.product_aliases (
  id               uuid primary key,
  product_id       uuid not null references app.products (id),
  retailer_id      uuid references app.retailers (id),
  raw_alias        text not null check (btrim(raw_alias) <> ''),
  normalized_alias text not null
    check (btrim(normalized_alias) <> '' and normalized_alias = lower(btrim(normalized_alias))),
  size_value       numeric check (size_value is null or size_value > 0),
  size_unit        text check (size_unit is null or size_unit in ('g', 'ml', 'pcs')),
  pack_count       int not null default 1 check (pack_count >= 1),
  form             text check (form is null or btrim(form) <> ''),
  variant          text check (variant is null or btrim(variant) <> ''),
  approved_by      uuid not null,
  approved_at      timestamptz not null default now(),
  decision_id      uuid references app.review_decisions (id),
  revoked_at       timestamptz,
  revoked_by       uuid,
  created_at       timestamptz not null default now(),
  check ((revoked_at is null) = (revoked_by is null))
);

create unique index product_aliases_active_uidx
  on app.product_aliases (
    retailer_id,
    normalized_alias,
    size_value,
    size_unit,
    pack_count,
    form,
    variant
  )
  nulls not distinct
  where revoked_at is null;

create index product_aliases_normalized_trgm_idx
  on app.product_aliases
  using gin (normalized_alias app.gin_trgm_ops);

create index product_aliases_product_active_idx
  on app.product_aliases (product_id) where revoked_at is null;

create function app.product_aliases_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.product_id is distinct from old.product_id
      or new.retailer_id is distinct from old.retailer_id
      or new.raw_alias is distinct from old.raw_alias
      or new.normalized_alias is distinct from old.normalized_alias
      or new.size_value is distinct from old.size_value
      or new.size_unit is distinct from old.size_unit
      or new.pack_count is distinct from old.pack_count
      or new.form is distinct from old.form
      or new.variant is distinct from old.variant
      or new.approved_by is distinct from old.approved_by
      or new.approved_at is distinct from old.approved_at
      or new.decision_id is distinct from old.decision_id
      or new.created_at is distinct from old.created_at
      or (old.revoked_at is not null and (
            new.revoked_at is distinct from old.revoked_at
            or new.revoked_by is distinct from old.revoked_by)))
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.product_aliases immutable or already revoked (alias %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger product_aliases_guard
  before update on app.product_aliases
  for each row execute function app.product_aliases_guard();

create table app.identity_match_candidates (
  id                   uuid primary key,
  extraction_item_id   uuid not null references app.extraction_items (id),
  candidate_product_id uuid not null references app.products (id),
  rank                 int not null check (rank >= 1),
  trgm_similarity      real not null check (trgm_similarity >= 0 and trgm_similarity <= 1),
  alias_similarity     real check (
    alias_similarity is null or (alias_similarity >= 0 and alias_similarity <= 1)
  ),
  blocking_passed      boolean not null,
  blocking_reasons     text[] not null default '{}',
  created_at           timestamptz not null default now(),
  unique (extraction_item_id, candidate_product_id),
  unique (extraction_item_id, rank)
);

create trigger identity_match_candidates_immutable
  before update or delete on app.identity_match_candidates
  for each row execute function app.phase5_ledger_immutable();

create table app.product_image_candidates (
  id                 uuid primary key,
  target_type        text not null check (target_type in ('product', 'extraction_item')),
  product_id         uuid references app.products (id),
  extraction_item_id uuid references app.extraction_items (id),
  sha256             bytea not null references app.evidence_assets (sha256)
    check (octet_length(sha256) = 32),
  source             text not null
    check (source in ('open_food_facts', 'gemini_search_grounding', 'manual_upload')),
  source_url         text not null check (btrim(source_url) <> ''),
  attribution        text not null check (btrim(attribution) <> ''),
  source_brand       text,
  brand_match_status text not null
    check (brand_match_status in ('matched', 'unverified', 'mismatch', 'unbranded_illustrative')),
  image_kind         text not null
    check (image_kind in ('exact_packshot', 'illustrative_placeholder')),
  width              int not null check (width > 0),
  height             int not null check (height > 0),
  status             text not null default 'pending'
    check (status in ('pending', 'selected', 'rejected')),
  provider_call_id   uuid references app.provider_calls (id),
  decided_by         uuid,
  decided_at         timestamptz,
  decision_id        uuid references app.review_decisions (id),
  created_at         timestamptz not null default now(),
  check (
    (target_type = 'product' and product_id is not null and extraction_item_id is null)
    or (target_type = 'extraction_item' and extraction_item_id is not null and product_id is null)
  ),
  check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null)
  )
);

create index product_image_candidates_product_idx
  on app.product_image_candidates (product_id) where product_id is not null;
create index product_image_candidates_item_idx
  on app.product_image_candidates (extraction_item_id) where extraction_item_id is not null;
create index product_image_candidates_pending_idx
  on app.product_image_candidates (status) where status = 'pending';

create function app.product_image_candidates_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.target_type is distinct from old.target_type
      or new.product_id is distinct from old.product_id
      or new.extraction_item_id is distinct from old.extraction_item_id
      or new.sha256 is distinct from old.sha256
      or new.source is distinct from old.source
      or new.source_url is distinct from old.source_url
      or new.attribution is distinct from old.attribution
      or new.source_brand is distinct from old.source_brand
      or new.brand_match_status is distinct from old.brand_match_status
      or new.image_kind is distinct from old.image_kind
      or new.width is distinct from old.width
      or new.height is distinct from old.height
      or new.provider_call_id is distinct from old.provider_call_id
      or new.created_at is distinct from old.created_at
      or (old.status <> 'pending' and (
            new.status is distinct from old.status
            or new.decided_by is distinct from old.decided_by
            or new.decided_at is distinct from old.decided_at
            or new.decision_id is distinct from old.decision_id)))
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.product_image_candidates is immutable once decided (candidate %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger product_image_candidates_guard
  before update on app.product_image_candidates
  for each row execute function app.product_image_candidates_guard();

create table app.category_suggestions (
  id                 uuid primary key,
  product_id         uuid references app.products (id),
  extraction_item_id uuid references app.extraction_items (id),
  taxonomy_version   text not null,
  suggested_slug     text not null,
  confidence         numeric(5, 4) not null check (confidence >= 0 and confidence <= 1),
  low_confidence     boolean generated always as (confidence < 0.80) stored,
  probabilities      jsonb,
  provider_call_id   uuid references app.provider_calls (id),
  status             text not null default 'pending'
    check (status in ('pending', 'accepted', 'overridden', 'rejected')),
  decided_by         uuid,
  decided_at         timestamptz,
  decision_id        uuid references app.review_decisions (id),
  created_at         timestamptz not null default now(),
  check (product_id is not null or extraction_item_id is not null),
  foreign key (taxonomy_version, suggested_slug)
    references app.categories (taxonomy_version, slug),
  check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null)
  )
);

create unique index category_suggestions_product_taxo_uidx
  on app.category_suggestions (product_id, taxonomy_version)
  where product_id is not null;
create index category_suggestions_item_idx
  on app.category_suggestions (extraction_item_id) where extraction_item_id is not null;

create function app.category_suggestions_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or (old.product_id is not null and new.product_id is distinct from old.product_id)
      or new.extraction_item_id is distinct from old.extraction_item_id
      or new.taxonomy_version is distinct from old.taxonomy_version
      or new.suggested_slug is distinct from old.suggested_slug
      or new.confidence is distinct from old.confidence
      or new.probabilities is distinct from old.probabilities
      or new.provider_call_id is distinct from old.provider_call_id
      or new.created_at is distinct from old.created_at
      or (old.status <> 'pending' and (
            new.status is distinct from old.status
            or new.decided_by is distinct from old.decided_by
            or new.decided_at is distinct from old.decided_at
            or new.decision_id is distinct from old.decision_id)))
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.category_suggestions is immutable once decided (suggestion %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger category_suggestions_guard
  before update on app.category_suggestions
  for each row execute function app.category_suggestions_guard();

grant select, insert, update on app.product_aliases,
  app.product_image_candidates, app.category_suggestions to rumaq_app;
grant select, insert on app.identity_match_candidates to rumaq_app;
grant select on app.product_aliases, app.identity_match_candidates,
  app.product_image_candidates, app.category_suggestions to rumaq_readonly;

-- ---------------------------------------------------------------------------
-- 6. Existing table extensions: source_tiles, offer_version_prices, offer_versions
-- ---------------------------------------------------------------------------

alter table app.source_tiles
  add column reason_code   text check (reason_code is null or btrim(reason_code) <> ''),
  add column evidence_bbox real[] check (
    evidence_bbox is null or (
      array_length(evidence_bbox, 1) = 4
      and evidence_bbox[1] >= 0 and evidence_bbox[2] >= 0
      and evidence_bbox[3] <= 1 and evidence_bbox[4] <= 1
      and evidence_bbox[1] < evidence_bbox[3]
      and evidence_bbox[2] < evidence_bbox[4]
    )
  );

alter table app.offer_version_prices
  add column per_unit_basis text check (per_unit_basis is null or btrim(per_unit_basis) <> '');

-- Allow SELECT ... FOR UPDATE row locking on app.offers (R8 deferred A1
-- cross-batch serialization) while keeping offer rows strictly immutable.
create trigger offers_immutable
  before update or delete on app.offers
  for each row execute function app.phase5_ledger_immutable();

grant update on app.offers to rumaq_app;

alter table app.offer_versions
  add column promo_labels                 text[] not null default '{}',
  add column multi_buy                    jsonb,
  add column payment_or_channel_condition text,
  add column regional_note                text,
  add column quantity_limit_detail        jsonb;

create or replace function app.offer_versions_guard() returns trigger
  language plpgsql
as $$
begin
  if old.state in ('accepted', 'superseded', 'rejected')
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null
    and not (old.state = 'accepted' and new.state = 'superseded') then
    if (new.id is distinct from old.id
        or new.offer_id is distinct from old.offer_id
        or new.offer_seq is distinct from old.offer_seq
        or new.campaign_revision_id is distinct from old.campaign_revision_id
        or new.product_id is distinct from old.product_id
        or new.valid_during is distinct from old.valid_during
        or new.member_required is distinct from old.member_required
        or new.multi_buy_quantity is distinct from old.multi_buy_quantity
        or new.multi_buy_total is distinct from old.multi_buy_total
        or new.quantity_limit is distinct from old.quantity_limit
        or new.quantity_limit_detail is distinct from old.quantity_limit_detail
        or new.promo_labels is distinct from old.promo_labels
        or new.multi_buy is distinct from old.multi_buy
        or new.payment_or_channel_condition is distinct from old.payment_or_channel_condition
        or new.regional_note is distinct from old.regional_note
        or new.reference_basis is distinct from old.reference_basis
        or new.reference_amount is distinct from old.reference_amount
        or new.decided_by is distinct from old.decided_by
        or new.decided_at is distinct from old.decided_at
        or new.created_at is distinct from old.created_at) then
      raise exception 'app.offer_versions is append-only past pending_review (version %)', old.id
        using errcode = '42501';
    end if;
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;
