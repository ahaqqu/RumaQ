-- Minimal catalog display schema for Phase 3 (P3-3, #826):
--   1. app.products (approved display identity, pg_trgm GIN index, version guard)
--   2. app.offer_versions.product_id (nullable in draft/pending_review, required on accepted)
--   3. app.campaign_revisions.{title, valid_during} (nullable display metadata, frozen once complete)

create table app.products (
  id            uuid primary key,
  name          text not null check (btrim(name) <> ''),
  brand         text check (brand is null or btrim(brand) <> ''),
  size_label    text check (size_label is null or btrim(size_label) <> ''),
  pack_label    text check (pack_label is null or btrim(pack_label) <> ''),
  variant       text check (variant is null or btrim(variant) <> ''),
  category_slug text check (category_slug is null or btrim(category_slug) <> ''),
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index products_search_trgm_idx
  on app.products
  using gin (
    (coalesce(brand, '') || ' ' || name || ' ' || coalesce(variant, '') || ' ' || coalesce(size_label, ''))
    app.gin_trgm_ops
  );

create function app.products_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.products identity is immutable (product %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

create trigger products_guard
  before update on app.products
  for each row execute function app.products_guard();

grant select, insert, update on app.products to rumaq_app;
grant select on app.products to rumaq_readonly;

alter table app.offer_versions
  add column product_id uuid references app.products (id);

create index offer_versions_product_id_idx
  on app.offer_versions (product_id)
  where product_id is not null;

alter table app.offer_versions
  add constraint offer_versions_accepted_requires_product
  check (state <> 'accepted' or product_id is not null);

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

create or replace function app.offer_versions_accept() returns trigger
  language plpgsql
as $$
begin
  if new.state = 'accepted' and old.state is distinct from 'accepted' then
    if new.product_id is null then
      raise exception 'version % needs an approved product_id to be accepted', new.id
        using errcode = '23514';
    end if;
    if new.valid_during is null or isempty(new.valid_during)
      or lower_inf(new.valid_during) or upper_inf(new.valid_during) then
      raise exception 'version % needs a bounded valid_during to be accepted', new.id
        using errcode = '23514';
    end if;
    if not exists (select 1 from app.offer_version_prices p where p.offer_version_id = new.id) then
      raise exception 'version % needs at least one price row to be accepted', new.id
        using errcode = '23514';
    end if;
    if not exists (select 1 from app.offer_version_regions r where r.offer_version_id = new.id) then
      raise exception 'version % needs at least one region row to be accepted', new.id
        using errcode = '23514';
    end if;
    if not exists (select 1 from app.offer_version_evidence e where e.offer_version_id = new.id) then
      raise exception 'version % needs at least one verified evidence row to be accepted', new.id
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

alter table app.campaign_revisions
  add column title text check (title is null or btrim(title) <> ''),
  add column valid_during daterange check (
    valid_during is null or (
      not isempty(valid_during)
      and not lower_inf(valid_during)
      and not upper_inf(valid_during)
    )
  );

create or replace function app.campaign_revisions_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.campaign_id is distinct from old.campaign_id
      or new.revision_no is distinct from old.revision_no
      or new.manifest is distinct from old.manifest
      or new.discovered_pages is distinct from old.discovered_pages
      or new.discovered_tiles is distinct from old.discovered_tiles
      or new.created_at is distinct from old.created_at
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
