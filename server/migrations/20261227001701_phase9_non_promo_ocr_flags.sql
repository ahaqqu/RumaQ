-- Phase 9 (P9-4b, #1184, Refs #770): Non-promo OCR flags table.
-- Tracks zero-tile auto-detections emitted by the pipeline
-- (`extraction.non_promo_detected`) and manual admin flags from `/admin/review`
-- or `reject_tile` with `reasonCode = 'non_promo_content'`.

create table app.non_promo_ocr_flags (
  id                   uuid primary key,
  store_source_id      uuid not null references app.store_sources (id),
  campaign_revision_id uuid not null references app.campaign_revisions (id),
  page_id              uuid,
  source_tile_id       uuid references app.source_tiles (id),
  source_campaign_ref  text not null check (source_campaign_ref <> ''),
  short_code           text,
  permalink            text,
  caption              text check (caption is null or char_length(caption) <= 4000),
  matched_signals      jsonb not null default '[]'::jsonb,
  detection_source     text not null check (detection_source in ('auto_zero_tiles', 'admin_flag')),
  spend_usd            numeric(10, 6) check (spend_usd is null or spend_usd >= 0),
  notes                text check (notes is null or char_length(notes) <= 500),
  status               text not null default 'open' check (status in ('open', 'acknowledged', 'filter_updated')),
  flagged_by           uuid,
  resolved_by          uuid,
  resolved_at          timestamptz,
  created_at           timestamptz not null default now(),
  foreign key (campaign_revision_id, page_id)
    references app.campaign_pages (campaign_revision_id, id)
);

create index non_promo_ocr_flags_status_created_idx
  on app.non_promo_ocr_flags (status, created_at desc);

create index non_promo_ocr_flags_store_created_idx
  on app.non_promo_ocr_flags (store_source_id, created_at desc);

create unique index non_promo_ocr_flags_auto_rev_uidx
  on app.non_promo_ocr_flags (campaign_revision_id, detection_source)
  where page_id is null and source_tile_id is null;

create unique index non_promo_ocr_flags_auto_page_uidx
  on app.non_promo_ocr_flags (campaign_revision_id, page_id, detection_source)
  where page_id is not null and source_tile_id is null;

create unique index non_promo_ocr_flags_tile_dedup_idx
  on app.non_promo_ocr_flags (campaign_revision_id, source_tile_id, detection_source)
  where source_tile_id is not null;

grant select, insert, update on app.non_promo_ocr_flags to rumaq_app;
grant select on app.non_promo_ocr_flags to rumaq_readonly;
