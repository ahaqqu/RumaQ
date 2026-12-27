-- Durable evidence tiles (#1020): a source tile may bind a content-addressed
-- card crop registered as a public evidence asset. The column is nullable
-- (existing tiles stay unbound until the pipeline backfills them) and the
-- FK makes a bound tile a verified-asset reference by construction.
--
-- evidence_pins gains the 'source_tile' owner type: the pin trigger below
-- claims the tile's asset for retention the same way campaign_pages pins
-- its page and products pins their image. A tile re-cropped or cleared
-- keeps its historical pin (the old public asset stays immutable, and
-- content-addressed public assets are never retention candidates).
--
-- The W5 complete-revision freeze (20261129000601) still refuses inserts
-- and every reviewed-field update on a complete revision's tiles; the tile
-- binding is a derived display asset, not reviewed data, so a
-- tile_sha256-only update is allowed there (backfill binds tiles on
-- published, complete revisions). The freeze function lives in this new
-- migration as a source_tiles-specific replacement; campaign_pages keeps
-- the shared trigger function unchanged.
alter table app.source_tiles
  add column tile_sha256 bytea references app.evidence_assets (sha256)
    check (tile_sha256 is null or octet_length(tile_sha256) = 32);

alter table app.evidence_pins
  drop constraint if exists evidence_pins_owner_type_check,
  add constraint evidence_pins_owner_type_check
    check (owner_type in ('campaign_page', 'offer_version', 'product', 'raw_extraction', 'source_tile'));

create function app.source_tiles_pin_tile_evidence() returns trigger
  language plpgsql
as $$
begin
  insert into app.evidence_pins (sha256, owner_type, owner_id)
  values (new.tile_sha256, 'source_tile', new.id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger source_tiles_pin_tile_evidence
  after insert or update of tile_sha256 on app.source_tiles
  for each row when (new.tile_sha256 is not null)
  execute function app.source_tiles_pin_tile_evidence();

create or replace function app.source_tiles_complete_freeze() returns trigger
  language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is not distinct from old.id
      and new.campaign_revision_id is not distinct from old.campaign_revision_id
      and new.page_id is not distinct from old.page_id
      and new.tile_no is not distinct from old.tile_no
      and new.disposition is not distinct from old.disposition
      and new.decision_id is not distinct from old.decision_id
      and new.decided_by is not distinct from old.decided_by
      and new.reason_code is not distinct from old.reason_code
      and new.evidence_bbox is not distinct from old.evidence_bbox
      and new.created_at is not distinct from old.created_at then
      return new;
    end if;
  end if;
  if exists (
    select 1 from app.campaign_revisions
    where id = new.campaign_revision_id and coverage_state = 'complete'
  ) and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'revision % is complete and can no longer change (% on %)',
      new.campaign_revision_id, lower(tg_op), tg_table_name
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger source_tiles_complete_freeze on app.source_tiles;

create trigger source_tiles_complete_freeze
  before insert or update on app.source_tiles
  for each row execute function app.source_tiles_complete_freeze();
