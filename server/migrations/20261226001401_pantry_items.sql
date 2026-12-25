-- Milestone 8.2: Household Pantry inventory table.
-- Lives in private.* (Design Decision 20: rumaq_readonly fails closed on private).
-- Composite UNIQUE (household_id, id) guarantees any future child table
-- (e.g. pantry_events or receipt_item links) enforces same-household composite FK.

create table private.pantry_items (
  id                 uuid primary key,
  household_id       uuid not null references private.households (id) on delete cascade,
  product_id         uuid references app.products (id) on delete set null,
  name               text not null check (btrim(name) <> '' and char_length(name) <= 160),
  quantity           numeric(10, 3) not null default 1 check (quantity >= 0 and quantity <= 999999),
  unit_label         text check (unit_label is null or (btrim(unit_label) <> '' and char_length(unit_label) <= 40)),
  storage_location   text not null default 'pantry'
                       check (storage_location in ('fridge', 'freezer', 'pantry', 'other')),
  category_slug      text,
  taxonomy_version   text,
  expires_on         date,
  status             text not null default 'active'
                       check (status in ('active', 'consumed')),
  consumed_at        timestamptz,
  note               text check (note is null or char_length(note) <= 300),
  created_by_user_id uuid references private.users (id),
  updated_by_user_id uuid references private.users (id),
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (household_id, id),
  -- Optional link to sealed canonical taxonomy (same composite FK pattern as app.products; P2 = A).
  foreign key (taxonomy_version, category_slug)
    references app.categories (taxonomy_version, slug),
  check (
    (category_slug is null and taxonomy_version is null)
    or
    (category_slug is not null and taxonomy_version is not null)
  ),
  check (
    (status = 'active'   and consumed_at is null)
    or
    (status = 'consumed' and consumed_at is not null)
  ),
  -- Structural quantity invariant: active items must have quantity > 0.
  check (
    (status = 'active'   and quantity > 0)
    or
    (status = 'consumed' and quantity >= 0)
  )
);

-- Primary list query: active items for a household ordered by soonest expiry.
create index pantry_items_household_status_expiry_idx
  on private.pantry_items (household_id, status, expires_on asc nulls last, updated_at desc);

create index pantry_items_household_location_idx
  on private.pantry_items (household_id, storage_location)
  where status = 'active';

create index pantry_items_product_id_idx
  on private.pantry_items (product_id)
  where product_id is not null;

create trigger pantry_items_bump_version
  before update on private.pantry_items
  for each row execute function private.bump_version_and_updated_at();

-- Strict RLS: any household member can CRUD items in their household;
-- cross-household access returns 0 rows / 42501.
alter table private.pantry_items enable row level security;

create policy pantry_items_member_all on private.pantry_items
  for all to rumaq_app
  using (household_id in (select household_id from private.session_households))
  with check (household_id in (select household_id from private.session_households));

grant select, insert, update, delete on private.pantry_items to rumaq_app;
