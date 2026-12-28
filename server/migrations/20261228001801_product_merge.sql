-- Product merge soft-retire, cycle-proof guard, active-only indexes, and
-- RLS-safe SECURITY DEFINER personal-state repoint (ahaqqu/RumaQ#1194).
--
-- Append-only truth ledgers (extraction_items, identity_match_candidates,
-- offer_versions past pending_review, publication_items, publication_events,
-- review_decisions, private.audit_events) keep their historical product IDs;
-- merged rows on app.products are soft-retired and frozen by products_guard().

alter table app.products
  add column merged_into_product_id uuid references app.products (id),
  add column merged_at              timestamptz,
  add column merged_by              uuid,
  add constraint products_merge_pair check (
    (merged_into_product_id is null and merged_at is null and merged_by is null)
    or
    (merged_into_product_id is not null and merged_at is not null and merged_by is not null)
  ),
  add constraint products_no_self_merge check (
    merged_into_product_id is null or merged_into_product_id <> id
  );

create or replace function app.products_guard() returns trigger
  language plpgsql
as $$
declare
  v_target_merged_into uuid;
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    -- 1. Existing immutable identity & approval provenance
    if new.id is distinct from old.id
        or new.created_at is distinct from old.created_at
        or new.taxonomy_version is distinct from old.taxonomy_version
        or (old.approved_by is not null and (
              new.approved_by is distinct from old.approved_by
              or new.approved_at is distinct from old.approved_at)) then
      raise exception 'app.products immutable field changed (product %)', old.id
        using errcode = '42501';
    end if;

    -- 2. Retired (merged) rows are strictly immutable (prevents double-merge, un-merge, or post-merge edits)
    if old.merged_into_product_id is not null then
      raise exception 'app.products row % is already merged into % and is immutable',
        old.id, old.merged_into_product_id
        using errcode = '42501';
    end if;

    -- 3. Merge transition guard: target must be active (merged_into_product_id IS NULL)
    --    and locked FOR SHARE so concurrent A->B / B->A raw SQL updates cannot race into a cycle.
    if new.merged_into_product_id is not null then
      select p.merged_into_product_id
        into v_target_merged_into
      from app.products p
      where p.id = new.merged_into_product_id
      for share;

      if not found then
        raise exception 'merge target product % does not exist', new.merged_into_product_id
          using errcode = '23503';
      end if;
      if v_target_merged_into is not null then
        raise exception 'cannot merge product % into already-merged product % (merged into %)',
          old.id, new.merged_into_product_id, v_target_merged_into
          using errcode = '23514';
      end if;
    end if;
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

-- Fast lookup of products merged into a survivor (admin detail & audit queries)
create index products_merged_into_idx
  on app.products (merged_into_product_id)
  where merged_into_product_id is not null;

-- Active-only category & listing filter for admin lookup
create index products_active_category_updated_idx
  on app.products (category_slug, updated_at desc)
  where merged_into_product_id is null;

-- Active-only trigram matching index for pg_trgm identity retrieval
create index products_active_normalized_trgm_idx
  on app.products
  using gin ((normalized_brand || ' ' || normalized_name) app.gin_trgm_ops)
  where merged_into_product_id is null;

-- Narrow owner-owned SECURITY DEFINER function to repoint personal-state rows
-- across all tenants when an admin merges a duplicate product. Never widens
-- RLS on private.*, never returns user/household identifiers or row content,
-- and fails closed unless rumaq.actor_role = 'admin', rumaq.user_id is set,
-- and source is already soft-retired into active target in the same tx.
create function private.repoint_merged_product_personal_state(
  p_source_product_id uuid,
  p_target_product_id uuid
) returns table (
  watchlist_items_repointed int,
  watchlist_items_deduped   int,
  list_items_repointed      int,
  pantry_items_repointed    int
)
  language plpgsql
  security definer
  set search_path = private, app, pg_temp
as $$
declare
  v_actor_user_id      uuid := nullif(current_setting('rumaq.user_id', true), '')::uuid;
  v_actor_role         text := nullif(current_setting('rumaq.actor_role', true), '');
  v_source_merged_into uuid;
  v_target_merged_into uuid;
begin
  -- 1. Defense-in-depth authorization check (fail-closed even on direct SQL invocation)
  if v_actor_user_id is null or v_actor_role is distinct from 'admin' then
    raise exception 'repoint_merged_product_personal_state requires an admin actor'
      using errcode = '42501';
  end if;

  if p_source_product_id is null
     or p_target_product_id is null
     or p_source_product_id = p_target_product_id then
    raise exception 'source and target product IDs must be distinct non-null UUIDs'
      using errcode = '22023';
  end if;

  -- 2. Structural precondition: source MUST already be soft-retired into active target in this tx
  select merged_into_product_id into v_source_merged_into
  from app.products where id = p_source_product_id;

  select merged_into_product_id into v_target_merged_into
  from app.products where id = p_target_product_id;

  if v_source_merged_into is distinct from p_target_product_id
     or v_target_merged_into is not null then
    raise exception 'product % is not merged into active target %',
      p_source_product_id, p_target_product_id
      using errcode = '42501';
  end if;

  -- 3. Lock affected parent watchlists in ascending UUID order to serialize with addWatchlistItem()
  perform 1
  from private.watchlists w
  where w.id in (
    select distinct wi.watchlist_id
    from private.watchlist_items wi
    where wi.product_id = p_source_product_id
  )
  order by w.id asc
  for update;

  -- 4a. Watchlist items: delete collisions where same watchlist already watches target
  --     (satisfies unique index watchlist_items_unique_product(watchlist_id, product_id))
  with deleted as (
    delete from private.watchlist_items s
    where s.product_id = p_source_product_id
      and exists (
        select 1 from private.watchlist_items t
        where t.watchlist_id = s.watchlist_id
          and t.product_id = p_target_product_id
      )
    returning 1
  )
  select count(*)::int into watchlist_items_deduped from deleted;

  -- 4b. Watchlist items: repoint remaining rows from source to target
  with updated as (
    update private.watchlist_items
    set product_id = p_target_product_id
    where product_id = p_source_product_id
    returning 1
  )
  select count(*)::int into watchlist_items_repointed from updated;

  -- 5. Shopping list items (private.list_items — NO unique index on product_id;
  --    repoints both kind='product' and kind='offer' rows without losing quantities/notes)
  with updated as (
    update private.list_items
    set product_id = p_target_product_id
    where product_id = p_source_product_id
    returning 1
  )
  select count(*)::int into list_items_repointed from updated;

  -- 6. Household pantry items (private.pantry_items — NO unique index on product_id;
  --    do NOT overwrite updated_by_user_id because ADMIN_AGENT_ACTOR_ID is not in private.users)
  with updated as (
    update private.pantry_items
    set product_id = p_target_product_id
    where product_id = p_source_product_id
    returning 1
  )
  select count(*)::int into pantry_items_repointed from updated;

  return next;
end;
$$;

revoke all on function private.repoint_merged_product_personal_state(uuid, uuid) from public;
grant execute on function private.repoint_merged_product_personal_state(uuid, uuid) to rumaq_app;
