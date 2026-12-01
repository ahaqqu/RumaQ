-- Option B personal schema for Phase 3 (P3-4, #827):
--   1. private.user_settings (1 row per user; locale & saved retailer region)
--   2. private.watchlists & private.watchlist_items (composite user_id FK)
--   3. private.lists & private.list_items (composite user_id FK; retains offer_id for recheck)
--
-- All 5 tables carry application-supplied UUIDv7 PKs (no DB default),
-- version + updated_at BEFORE UPDATE bump trigger, ENABLE ROW LEVEL SECURITY
-- (never FORCE) with rumaq_app owner policy, and zero grants to rumaq_readonly.

create function private.bump_version_and_updated_at() returns trigger
  language plpgsql
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- 1. User settings (1 row per user; user_id is PK and tenant key)
create table private.user_settings (
  user_id            uuid primary key references private.users (id),
  locale             text not null default 'id' check (locale in ('id', 'en')),
  retailer_region_id uuid references app.retailer_regions (id),
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- 2. Personal watchlists
create table private.watchlists (
  id         uuid primary key,
  user_id    uuid not null references private.users (id),
  name       text not null check (btrim(name) <> '' and char_length(name) <= 120),
  is_default boolean not null default false,
  version    int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create unique index watchlists_one_default_per_user
  on private.watchlists (user_id) where is_default = true;
create index watchlists_user_id_idx on private.watchlists (user_id);

-- 3. Personal watchlist items (composite user_id FK prevents cross-user parent injection)
create table private.watchlist_items (
  id                 uuid primary key,
  user_id            uuid not null,
  watchlist_id       uuid not null,
  kind               text not null check (kind in ('product', 'keyword')),
  product_id         uuid references app.products (id),
  keyword            text check (keyword is null or (btrim(keyword) <> '' and char_length(keyword) <= 80)),
  keyword_normalized text check (keyword_normalized is null or btrim(keyword_normalized) <> ''),
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  foreign key (user_id, watchlist_id)
    references private.watchlists (user_id, id)
    on delete cascade,
  check (
    (kind = 'product' and product_id is not null and keyword is null and keyword_normalized is null)
    or
    (kind = 'keyword' and product_id is null and keyword is not null and keyword_normalized is not null)
  )
);

create unique index watchlist_items_unique_product
  on private.watchlist_items (watchlist_id, product_id) where product_id is not null;
create unique index watchlist_items_unique_keyword
  on private.watchlist_items (watchlist_id, keyword_normalized) where keyword_normalized is not null;
create index watchlist_items_user_watchlist_idx on private.watchlist_items (user_id, watchlist_id);

-- 4. Personal shopping lists (supports default list + separate reviewed guest_import batch lists)
create table private.lists (
  id         uuid primary key,
  user_id    uuid not null references private.users (id),
  name       text not null check (btrim(name) <> '' and char_length(name) <= 120),
  is_default boolean not null default false,
  source     text not null default 'manual' check (source in ('manual', 'guest_import')),
  version    int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create unique index lists_one_default_per_user
  on private.lists (user_id) where is_default = true;
create index lists_user_id_idx on private.lists (user_id);

-- 5. Personal shopping list items (composite user_id FK; retains expired/withdrawn offer_id for recheck)
create table private.list_items (
  id           uuid primary key,
  user_id      uuid not null,
  list_id      uuid not null,
  kind         text not null check (kind in ('offer', 'product', 'custom')),
  offer_id     uuid references app.offers (id),
  product_id   uuid references app.products (id),
  custom_label text check (custom_label is null or (btrim(custom_label) <> '' and char_length(custom_label) <= 160)),
  quantity     numeric(10, 3) not null default 1 check (quantity > 0),
  unit_label   text check (unit_label is null or char_length(unit_label) <= 40),
  checked      boolean not null default false,
  note         text check (note is null or char_length(note) <= 300),
  version      int not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (user_id, list_id)
    references private.lists (user_id, id)
    on delete cascade,
  check (
    (kind = 'offer' and offer_id is not null and custom_label is null)
    or
    (kind = 'product' and product_id is not null and offer_id is null and custom_label is null)
    or
    (kind = 'custom' and custom_label is not null and offer_id is null and product_id is null)
  )
);

create index list_items_user_list_idx on private.list_items (user_id, list_id);

-- Version + updated_at bump triggers
create trigger user_settings_bump_version
  before update on private.user_settings
  for each row execute function private.bump_version_and_updated_at();

create trigger watchlists_bump_version
  before update on private.watchlists
  for each row execute function private.bump_version_and_updated_at();

create trigger watchlist_items_bump_version
  before update on private.watchlist_items
  for each row execute function private.bump_version_and_updated_at();

create trigger lists_bump_version
  before update on private.lists
  for each row execute function private.bump_version_and_updated_at();

create trigger list_items_bump_version
  before update on private.list_items
  for each row execute function private.bump_version_and_updated_at();

-- Row level security (ENABLE, never FORCE) + owner policies for rumaq_app
alter table private.user_settings enable row level security;
create policy user_settings_owner on private.user_settings
  for all to rumaq_app
  using (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

alter table private.watchlists enable row level security;
create policy watchlists_owner on private.watchlists
  for all to rumaq_app
  using (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

alter table private.watchlist_items enable row level security;
create policy watchlist_items_owner on private.watchlist_items
  for all to rumaq_app
  using (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

alter table private.lists enable row level security;
create policy lists_owner on private.lists
  for all to rumaq_app
  using (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

alter table private.list_items enable row level security;
create policy list_items_owner on private.list_items
  for all to rumaq_app
  using (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

-- Grants placed last, after policies; zero grants to rumaq_readonly.
grant select, insert, update on private.user_settings to rumaq_app;
grant select, insert, update, delete on
  private.watchlists,
  private.watchlist_items,
  private.lists,
  private.list_items
  to rumaq_app;
