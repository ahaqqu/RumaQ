-- The campaign manifest (design §5.2, R8; the D3 table call, §5.3): the
-- campaign's identity is independent of any image URL (§4.2); the exact
-- ingest document survives as the immutable manifest jsonb on the revision;
-- coverage is counted, and the tiles are rows with a lifecycle and a
-- nullable disposition. campaign_pages is a §5.4-item-8 ledger: a captured
-- page is an event, never an edit. The composite key (campaign_revision_id,
-- id) makes a tile pointing into another revision's page impossible (the
-- same discipline as the household composite FKs, here for lineage).
-- A page insert pins its evidence: the AFTER INSERT trigger writes the
-- evidence_pins row, so retention can never select a pinned object (G4;
-- plan-R8 Decided reading 9 — the pin cannot be forgotten).
--
-- The coverage trigger refuses coverage_state = 'complete' while the
-- captured pages do not equal discovered_pages or while any tile of the
-- revision has no disposition (§5.3: "every printed priced tile is
-- accounted" as a constraint, not a convention). A rejected tile must name
-- its decision (§5.3; the review tables exist since 20261129000502).
create table app.campaigns (
  id                  uuid primary key,
  store_source_id     uuid not null references app.store_sources (id),
  source_campaign_ref text not null check (source_campaign_ref <> ''),
  created_at          timestamptz not null default now(),
  unique (store_source_id, source_campaign_ref)
);

create table app.campaign_revisions (
  id               uuid primary key,
  campaign_id      uuid not null references app.campaigns (id),
  revision_no      int not null check (revision_no >= 1),
  manifest         jsonb not null,
  coverage_state   app.campaign_revision_state not null,
  discovered_pages int not null check (discovered_pages >= 1),
  version          int not null default 1,
  created_at       timestamptz not null default now(),
  unique (campaign_id, revision_no)
);

create table app.campaign_pages (
  id                   uuid not null,
  campaign_revision_id uuid not null references app.campaign_revisions (id),
  page_no              int not null check (page_no >= 1),
  evidence_sha256      bytea not null references app.evidence_assets (sha256),
  created_at           timestamptz not null default now(),
  check (octet_length(evidence_sha256) = 32),
  primary key (campaign_revision_id, id),
  unique (campaign_revision_id, page_no)
);

create table app.source_tiles (
  id                   uuid primary key,
  campaign_revision_id uuid not null,
  page_id              uuid not null,
  tile_no              int not null check (tile_no >= 1),
  disposition           app.disposition,
  decision_id          uuid references app.review_decisions (id),
  decided_by           uuid,
  created_at           timestamptz not null default now(),
  foreign key (campaign_revision_id, page_id)
    references app.campaign_pages (campaign_revision_id, id),
  unique (page_id, tile_no),
  check (disposition is distinct from 'rejected' or decision_id is not null)
);

create function app.campaign_revisions_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.campaign_id is distinct from old.campaign_id
      or new.revision_no is distinct from old.revision_no
      or new.manifest is distinct from old.manifest
      or new.discovered_pages is distinct from old.discovered_pages
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.campaign_revisions identity is immutable (revision %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger campaign_revisions_guard
  before update on app.campaign_revisions
  for each row execute function app.campaign_revisions_guard();

create function app.campaign_revisions_state() returns trigger
  language plpgsql
as $$
begin
  if new.coverage_state is distinct from old.coverage_state and not exists (
    select 1 from app.state_transitions t
    where t.machine = 'campaign_revision'
      and t.from_state = old.coverage_state::text
      and t.to_state = new.coverage_state::text
  ) then
    raise exception 'illegal campaign revision transition % -> %', old.coverage_state, new.coverage_state
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger campaign_revisions_state
  before update of coverage_state on app.campaign_revisions
  for each row execute function app.campaign_revisions_state();

create function app.campaign_revisions_coverage() returns trigger
  language plpgsql
as $$
declare
  v_pages int;
begin
  if new.coverage_state = 'complete' and old.coverage_state is distinct from 'complete' then
    select count(*) into v_pages from app.campaign_pages
    where campaign_revision_id = new.id;
    if v_pages <> new.discovered_pages then
      raise exception 'revision %: captured pages % do not equal discovered_pages %',
        new.id, v_pages, new.discovered_pages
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

create trigger campaign_revisions_coverage
  before update of coverage_state on app.campaign_revisions
  for each row execute function app.campaign_revisions_coverage();

create function app.campaign_pages_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.campaign_pages is append-only (revision % page %)', old.campaign_revision_id, old.page_no
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger campaign_pages_immutable
  before update or delete on app.campaign_pages
  for each row execute function app.campaign_pages_immutable();

create function app.campaign_pages_pin_evidence() returns trigger
  language plpgsql
as $$
begin
  insert into app.evidence_pins (sha256, owner_type, owner_id)
  values (new.evidence_sha256, 'campaign_page', new.id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger campaign_pages_pin_evidence
  after insert on app.campaign_pages
  for each row execute function app.campaign_pages_pin_evidence();

create function app.source_tiles_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.campaign_revision_id is distinct from old.campaign_revision_id
      or new.page_id is distinct from old.page_id
      or new.tile_no is distinct from old.tile_no
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.source_tiles lineage is immutable (tile %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger source_tiles_guard
  before update on app.source_tiles
  for each row execute function app.source_tiles_guard();

grant select, insert on app.campaigns to rumaq_app;
grant select, insert, update on app.campaign_revisions to rumaq_app;
grant select, insert on app.campaign_pages to rumaq_app;
grant select, insert, update on app.source_tiles to rumaq_app;
grant select on app.campaigns, app.campaign_revisions, app.campaign_pages,
  app.source_tiles to rumaq_readonly;
