-- Spike 1 PR 1 (#1274): Jabodetabek Pasar Benchmarks & Baseline Pricing schema.
-- Creates app.commodities (28 canonical staples), app.market_benchmarks
-- (sanitized official price series with audit-only raw min/max columns),
-- and app.commodity_product_links (deterministic + admin product mapping).
-- Uses text + CHECK constraints (no new app.* PostgreSQL ENUMs), explicit
-- application-supplied UUIDs (no PK defaults), and least-privilege grants.

create table app.commodities (
  id                uuid primary key,
  slug              text not null unique check (btrim(slug) <> '' and slug ~ '^[a-z0-9-]+$'),
  display_name_id   text not null check (btrim(display_name_id) <> ''),
  display_name_en   text not null check (btrim(display_name_en) <> ''),
  category_group    text not null check (
    category_group in ('beras', 'minyak_gula', 'bumbu_sayur', 'protein', 'energi_lain')
  ),
  base_unit         text not null check (base_unit in ('kg', 'L', 'ekor', 'butir', 'tabung')),
  het_idr           bigint check (het_idr is null or het_idr > 0),
  hap_min_idr       bigint check (hap_min_idr is null or hap_min_idr > 0),
  hap_max_idr       bigint check (hap_max_idr is null or hap_max_idr > 0),
  regulation_ref    text check (regulation_ref is null or btrim(regulation_ref) <> ''),
  plausible_min_idr bigint not null check (plausible_min_idr > 0),
  plausible_max_idr bigint not null check (plausible_max_idr > plausible_min_idr),
  sort_order        integer not null default 100,
  created_at        timestamptz not null default now(),
  constraint commodities_hap_pair check (
    (hap_min_idr is null) = (hap_max_idr is null)
    and (hap_min_idr is null or hap_max_idr >= hap_min_idr)
  )
);

create index commodities_sort_idx
  on app.commodities (sort_order asc, slug asc);

create table app.market_benchmarks (
  id                  uuid primary key,
  source_code         text not null check (
    source_code in ('pihps_bi', 'info_pangan_jakarta', 'sp2kp_kemendag')
  ),
  commodity_id        uuid not null references app.commodities (id),
  area_code           text not null check (
    area_code in (
      'dki-jakarta',
      'kota-depok',
      'kota-bekasi',
      'kota-bogor',
      'kota-tangerang',
      'nasional'
    )
  ),
  market_tier         text not null check (
    market_tier in ('market_retail', 'market_wholesale', 'modern_retail')
  ),
  observed_date       date not null,
  price_idr           bigint not null check (price_idr > 0),
  prev_price_idr      bigint check (prev_price_idr is null or prev_price_idr > 0),
  -- Audit-only raw source extremes (e.g., IPJ enumerator typos): never exposed in public DTOs.
  source_raw_min_idr  bigint check (source_raw_min_idr is null or source_raw_min_idr >= 0),
  source_raw_max_idr  bigint check (source_raw_max_idr is null or source_raw_max_idr >= 0),
  sanity_status       text not null default 'accepted' check (
    sanity_status in ('accepted', 'quarantined')
  ),
  quarantine_reason   text check (
    quarantine_reason is null or quarantine_reason in ('out_of_plausible_band', 'abrupt_jump')
  ),
  source_url          text not null check (source_url ~* '^https://'),
  ingested_at         timestamptz not null default now(),
  unique (source_code, commodity_id, area_code, market_tier, observed_date),
  constraint market_benchmarks_quarantine_pair check (
    (sanity_status = 'accepted' and quarantine_reason is null)
    or (sanity_status = 'quarantined' and quarantine_reason is not null)
  )
);

create index market_benchmarks_lookup_idx
  on app.market_benchmarks (area_code, market_tier, commodity_id, observed_date desc)
  where sanity_status = 'accepted';

create index market_benchmarks_cross_source_idx
  on app.market_benchmarks (area_code, market_tier, commodity_id, observed_date, source_code)
  where sanity_status = 'accepted';

create table app.commodity_product_links (
  product_id      uuid primary key references app.products (id) on delete cascade,
  commodity_id    uuid not null references app.commodities (id),
  unit_multiplier numeric(10, 4) not null default 1.0 check (unit_multiplier > 0),
  match_source    text not null check (match_source in ('deterministic_rule', 'admin')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index commodity_product_links_commodity_idx
  on app.commodity_product_links (commodity_id);

grant select on app.commodities to rumaq_app;
grant select, insert, update on app.market_benchmarks to rumaq_app;
grant select, insert, update, delete on app.commodity_product_links to rumaq_app;
grant select on app.commodities, app.market_benchmarks, app.commodity_product_links to rumaq_readonly;

-- Seed 28 canonical Jabodetabek household staples (fixed UUIDv7 literals).
insert into app.commodities (
  id, slug, display_name_id, display_name_en, category_group, base_unit,
  het_idr, hap_min_idr, hap_max_idr, regulation_ref,
  plausible_min_idr, plausible_max_idr, sort_order
) values
  ('01930000-0000-7000-8000-000000002001'::uuid, 'beras-medium',         'Beras Medium',               'Medium Rice',            'beras',       'kg',     13500, null,  null,  'Perbadan No. 5/2024 (Zona 1)',  8000,   25000,  10),
  ('01930000-0000-7000-8000-000000002002'::uuid, 'beras-premium',        'Beras Premium',              'Premium Rice',           'beras',       'kg',     14900, null,  null,  'Perbadan No. 5/2024 (Zona 1)', 10000,   30000,  20),
  ('01930000-0000-7000-8000-000000002003'::uuid, 'beras-bawah',          'Beras Kualitas Bawah',       'Economy Rice',           'beras',       'kg',     null,  null,  null,  null,                            7000,   22000,  30),
  ('01930000-0000-7000-8000-000000002004'::uuid, 'minyakita',            'Minyak Goreng MinyakKita',   'MinyakKita Cooking Oil', 'minyak_gula', 'L',      15700, null,  null,  'Permendag No. 18/2024',        11000,   28000,  40),
  ('01930000-0000-7000-8000-000000002005'::uuid, 'minyak-curah',         'Minyak Goreng Curah',        'Bulk Cooking Oil',       'minyak_gula', 'kg',     null,  null,  null,  null,                           10000,   30000,  50),
  ('01930000-0000-7000-8000-000000002006'::uuid, 'minyak-kemasan',       'Minyak Goreng Kemasan',      'Packaged Cooking Oil',   'minyak_gula', 'L',      null,  null,  null,  null,                           13000,   35000,  60),
  ('01930000-0000-7000-8000-000000002007'::uuid, 'gula-pasir-lokal',     'Gula Pasir Lokal',           'Local Granulated Sugar', 'minyak_gula', 'kg',     null,  17500, 17500, 'Perbadan No. 12/2024',         11000,   28000,  70),
  ('01930000-0000-7000-8000-000000002008'::uuid, 'gula-pasir-premium',   'Gula Pasir Kemasan Premium', 'Premium Packaged Sugar', 'minyak_gula', 'kg',     null,  null,  null,  null,                           12000,   32000,  80),
  ('01930000-0000-7000-8000-000000002009'::uuid, 'tepung-terigu',        'Tepung Terigu',              'Wheat Flour',            'minyak_gula', 'kg',     null,  null,  null,  null,                            7000,   25000,  90),
  ('01930000-0000-7000-8000-000000002010'::uuid, 'telur-ayam-ras',       'Telur Ayam Ras',             'Broiler Chicken Eggs',   'protein',     'kg',     30000, null,  null,  'Perbadan No. 6/2024',          15000,   50000, 100),
  ('01930000-0000-7000-8000-000000002011'::uuid, 'daging-ayam-ras',      'Daging Ayam Ras Segar',      'Fresh Broiler Chicken',  'protein',     'kg',     null,  36000, 40000, 'Perbadan No. 6/2024',          20000,   65000, 110),
  ('01930000-0000-7000-8000-000000002012'::uuid, 'ayam-broiler-ekor',    'Ayam Broiler Utuh',          'Whole Broiler Chicken',  'protein',     'ekor',   null,  null,  null,  null,                           22000,   75000, 120),
  ('01930000-0000-7000-8000-000000002013'::uuid, 'daging-sapi-murni',    'Daging Sapi Murni',          'Pure Beef',              'protein',     'kg',     null,  null,  null,  null,                           80000,  220000, 130),
  ('01930000-0000-7000-8000-000000002014'::uuid, 'daging-sapi-has',      'Daging Sapi Has / Paha',     'Beef Tenderloin / Round','protein',     'kg',     null,  null,  null,  null,                           80000,  220000, 140),
  ('01930000-0000-7000-8000-000000002015'::uuid, 'ikan-kembung',         'Ikan Kembung',               'Indian Mackerel',        'protein',     'kg',     null,  null,  null,  null,                           20000,   90000, 150),
  ('01930000-0000-7000-8000-000000002016'::uuid, 'ikan-lele',            'Ikan Lele',                  'Catfish',                'protein',     'kg',     null,  null,  null,  null,                           15000,   55000, 160),
  ('01930000-0000-7000-8000-000000002017'::uuid, 'ikan-bandeng',         'Ikan Bandeng',               'Milkfish',               'protein',     'kg',     null,  null,  null,  null,                           20000,   85000, 170),
  ('01930000-0000-7000-8000-000000002018'::uuid, 'ikan-mas',             'Ikan Mas',                   'Common Carp',            'protein',     'kg',     null,  null,  null,  null,                           20000,   75000, 180),
  ('01930000-0000-7000-8000-000000002019'::uuid, 'bawang-merah',         'Bawang Merah',               'Shallots',               'bumbu_sayur', 'kg',     null,  36500, 41500, 'Perbadan No. 11/2023',         12000,  120000, 190),
  ('01930000-0000-7000-8000-000000002020'::uuid, 'bawang-putih',         'Bawang Putih',               'Garlic',                 'bumbu_sayur', 'kg',     null,  38000, 40000, 'Perbadan No. 11/2023',         15000,   95000, 200),
  ('01930000-0000-7000-8000-000000002021'::uuid, 'cabai-merah-keriting', 'Cabai Merah Keriting',       'Curly Red Chili',        'bumbu_sayur', 'kg',     null,  37000, 55000, 'Perbadan No. 11/2023',         15000,  160000, 210),
  ('01930000-0000-7000-8000-000000002022'::uuid, 'cabai-merah-besar',    'Cabai Merah Besar',          'Large Red Chili',        'bumbu_sayur', 'kg',     null,  null,  null,  null,                           15000,  160000, 220),
  ('01930000-0000-7000-8000-000000002023'::uuid, 'cabai-rawit-merah',    'Cabai Rawit Merah',          'Red Bird''s Eye Chili',  'bumbu_sayur', 'kg',     null,  40000, 57000, 'Perbadan No. 11/2023',         15000,  180000, 230),
  ('01930000-0000-7000-8000-000000002024'::uuid, 'cabai-rawit-hijau',    'Cabai Rawit Hijau',          'Green Bird''s Eye Chili','bumbu_sayur', 'kg',     null,  null,  null,  null,                           15000,  140000, 240),
  ('01930000-0000-7000-8000-000000002025'::uuid, 'kentang',              'Kentang Sedang',             'Medium Potatoes',        'bumbu_sayur', 'kg',     null,  null,  null,  null,                            8000,   40000, 250),
  ('01930000-0000-7000-8000-000000002026'::uuid, 'tomat-buah',           'Tomat Buah',                 'Tomatoes',               'bumbu_sayur', 'kg',     null,  null,  null,  null,                            5000,   45000, 260),
  ('01930000-0000-7000-8000-000000002027'::uuid, 'kelapa-kupas',         'Kelapa Kupas',               'Peeled Coconut',         'bumbu_sayur', 'butir',  null,  null,  null,  null,                            5000,   30000, 270),
  ('01930000-0000-7000-8000-000000002028'::uuid, 'gas-lpg-3kg',          'Gas Elpiji 3 kg',            'LPG 3 kg Cylinder',      'energi_lain', 'tabung', null,  null,  null,  null,                           15000,   35000, 280)
on conflict (slug) do nothing;
