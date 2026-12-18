-- Canonical SKU normalization, post-canonicalization re-matching stage,
-- multimodal categorization modality tracking, and extended provider_calls
-- capabilities (#939 under #932).
--
-- Keeps all existing ledgers strictly append-only (rumaq.allow_mutation
-- SQLSTATE 42501 deny trigger, select+insert only for rumaq_app, no PK default)
-- and preserves existing raw_ocr / text_only rows without mutation.

-- ---------------------------------------------------------------------------
-- 1. Extend app.provider_calls.capability CHECK constraint
-- ---------------------------------------------------------------------------

alter table app.provider_calls
  drop constraint provider_calls_capability_check,
  add constraint provider_calls_capability_check
    check (capability in (
      'ocr_extract',
      'canonicalize_sku',
      'categorize_decision',
      'categorize_decision_multimodal',
      'image_search_grounding'
    ));

-- ---------------------------------------------------------------------------
-- 2. Append-only app.extraction_item_canonicalizations ledger
-- ---------------------------------------------------------------------------

create table app.extraction_item_canonicalizations (
  id                    uuid primary key,
  extraction_item_id    uuid not null references app.extraction_items (id),
  provider_call_id      uuid not null references app.provider_calls (id),
  prompt_version_id     uuid not null references app.prompt_versions (id),
  canonical_brand       text check (canonical_brand is null or btrim(canonical_brand) <> ''),
  canonical_name        text not null check (btrim(canonical_name) <> ''),
  canonical_variant     text check (canonical_variant is null or btrim(canonical_variant) <> ''),
  size_value            numeric check (size_value is null or size_value > 0),
  size_unit             text check (size_unit is null or size_unit in ('g', 'ml', 'pcs')),
  pack_count            int not null default 1 check (pack_count >= 1),
  size_label            text check (size_label is null or btrim(size_label) <> ''),
  pack_label            text check (pack_label is null or btrim(pack_label) <> ''),
  form                  text check (form is null or btrim(form) <> ''),
  is_multi_size_bundle  boolean not null default false,
  suggested_split_skus  jsonb not null default '[]'::jsonb
    check (jsonb_typeof(suggested_split_skus) = 'array'),
  notes                 text,
  created_at            timestamptz not null default now(),
  check ((size_value is null) = (size_unit is null))
);

create index extraction_item_canonicalizations_item_idx
  on app.extraction_item_canonicalizations (extraction_item_id, created_at desc);

create trigger extraction_item_canonicalizations_immutable
  before update or delete on app.extraction_item_canonicalizations
  for each row execute function app.phase5_ledger_immutable();

grant select, insert on app.extraction_item_canonicalizations to rumaq_app;
grant select on app.extraction_item_canonicalizations to rumaq_readonly;

-- ---------------------------------------------------------------------------
-- 3. Evolve app.identity_match_candidates with match_stage
-- ---------------------------------------------------------------------------

alter table app.identity_match_candidates
  add column match_stage text not null default 'raw_ocr'
    check (match_stage in ('raw_ocr', 'canonicalized'));

alter table app.identity_match_candidates
  drop constraint identity_match_candidates_extraction_item_id_candidate_prod_key,
  drop constraint identity_match_candidates_extraction_item_id_rank_key,
  add constraint identity_match_candidates_item_stage_product_uniq
    unique (extraction_item_id, match_stage, candidate_product_id),
  add constraint identity_match_candidates_item_stage_rank_uniq
    unique (extraction_item_id, match_stage, rank);

-- ---------------------------------------------------------------------------
-- 4. Add immutable input_modality on app.category_suggestions
-- ---------------------------------------------------------------------------

alter table app.category_suggestions
  add column input_modality text not null default 'text_only'
    check (input_modality in ('text_only', 'text_and_crop'));

create or replace function app.category_suggestions_guard() returns trigger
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
      or new.input_modality is distinct from old.input_modality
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
