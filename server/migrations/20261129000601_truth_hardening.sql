-- The truth contract's structural completeness (RumaQ #814, T1: W4, W5, W6,
-- W9). The Phase 2 review confirmed, as the real rumaq_app role, that four
-- of its rules existed only at their transition, not as state:
--
-- W4  the children of an accepted (even published) version stayed insertable,
--     and decided_by/decided_at stayed editable past pending_review — the
--     reviewed field set was not what the public read served;
-- W5  a complete campaign revision kept accepting pages, tiles and
--     disposition edits — the invariant its completeness was defined by
--     could silently rot after the fact;
-- W6  tile accounting was vacuous: a revision with zero tiles completed,
--     because discovered_tiles did not exist;
-- W9  an approved batch did not need a named approver — a NULL approved_by
--     batch committed and published through the legal path.
--
-- The deny triggers reuse the ledgers' escape (rumaq.allow_mutation), the
-- established repair pattern of the R7/R8 migrations. No live rows exist;
-- there is no backward compatibility to keep (program rule: simplest
-- destructive change).

-- --- W4: the children of a decided version are immutable ---------------------
-- draft/pending_review versions keep insertable children: the acceptance
-- trigger requires at least one price, region and evidence row to exist at
-- the accept. Past pending_review the version is a reviewed claim — a new
-- child row would change what the public read serves without a review.
create function app.offer_version_children_guard() returns trigger
  language plpgsql
as $$
declare
  v_state text;
begin
  select state::text into v_state from app.offer_versions where id = new.offer_version_id;
  if v_state in ('accepted', 'superseded', 'rejected')
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'the children of a % version are immutable (version %)', v_state, new.offer_version_id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger offer_version_prices_children_guard
  before insert on app.offer_version_prices
  for each row execute function app.offer_version_children_guard();

create trigger offer_version_regions_children_guard
  before insert on app.offer_version_regions
  for each row execute function app.offer_version_children_guard();

create trigger offer_version_evidence_children_guard
  before insert on app.offer_version_evidence
  for each row execute function app.offer_version_children_guard();

-- W4, the decided columns: past pending_review a version's decision is part
-- of the reviewed claim. The machine's one exit — accepted → superseded —
-- may stamp decided_at (the publication commit's supersede); everything
-- else past pending_review freezes the decision columns too.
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

-- --- W5 + W6: completion freezes the revision and requires its tile count ----
-- discovered_tiles is the manifest's tile declaration (W6): nullable until
-- discovery writes it, and the completeness trigger refuses to complete a
-- revision that has not declared one — "every printed priced tile is
-- accounted" becomes a constraint against a declared number, not a
-- convention that fires only when tiles happen to exist.
alter table app.campaign_revisions
  add column discovered_tiles int check (discovered_tiles >= 0);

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
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.campaign_revisions identity is immutable (revision %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create or replace function app.campaign_revisions_coverage() returns trigger
  language plpgsql
as $$
declare
  v_pages int;
  v_tiles int;
begin
  if new.coverage_state = 'complete' and old.coverage_state is distinct from 'complete' then
    if new.discovered_tiles is null then
      raise exception 'revision %: discovered_tiles must be declared to complete', new.id
        using errcode = '23514';
    end if;
    select count(*) into v_pages from app.campaign_pages
    where campaign_revision_id = new.id;
    if v_pages <> new.discovered_pages then
      raise exception 'revision %: captured pages % do not equal discovered_pages %',
        new.id, v_pages, new.discovered_pages
        using errcode = '23514';
    end if;
    select count(*) into v_tiles from app.source_tiles
    where campaign_revision_id = new.id;
    if v_tiles <> new.discovered_tiles then
      raise exception 'revision %: captured tiles % do not equal discovered_tiles %',
        new.id, v_tiles, new.discovered_tiles
        using errcode = '23514';
    end if;
    if exists (
      select 1 from app.source_tiles t
      where t.campaign_revision_id = new.id and t.disposition is null
    ) then
      raise exception 'revision %: a tile has no disposition', new.id
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- W5: a complete revision is frozen. New pages and tiles are refused, and a
-- completed revision's tiles cannot change their disposition — the state
-- that Phase 4's gate reads must be the state that was reviewed.
create function app.campaign_revision_complete_freeze() returns trigger
  language plpgsql
as $$
declare
  v_revision uuid;
begin
  v_revision := new.campaign_revision_id;
  if exists (
    select 1 from app.campaign_revisions
    where id = v_revision and coverage_state = 'complete'
  ) and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'revision % is complete and can no longer change (% on %)',
      v_revision, lower(tg_op), tg_table_name
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger campaign_pages_complete_freeze
  before insert on app.campaign_pages
  for each row execute function app.campaign_revision_complete_freeze();

create trigger source_tiles_complete_freeze
  before insert or update on app.source_tiles
  for each row execute function app.campaign_revision_complete_freeze();

-- --- W9: an approved batch names its approver --------------------------------
alter table app.publication_batches
  add constraint publication_batches_approver
  check (state not in ('approved', 'publishing', 'published') or approved_by is not null);
