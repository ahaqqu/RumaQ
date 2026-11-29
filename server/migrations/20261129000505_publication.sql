-- The publication state (design §5.2, R8; the D3 pointer call, §5.3): one
-- transaction per approved batch (§2.1 rule 8; the commit is R8's service,
-- plan-R8's file-by-file section). publication_batches carries the
-- approved manifest (an immutable jsonb snapshot, §4.1) and its hash —
-- the approval's integrity anchor; the commit re-computes and re-asserts
-- both (Decided reading 2). publication_items are the commit's receipts,
-- append-only: the ledger never says "later edited" (§5.3 — liveness lives
-- on the pointer, never on a receipt).
--
-- published_current is the pointer table: PK offer_id (one live version
-- per offer IS the primary key), offer_version_id unique, the withdrawal
-- pair with the paired-null CHECK, and the composite FK to offer_versions
-- that makes pointing at another offer's version impossible. NO
-- store_source_id (§5.3; plan-R8 Decided reading 1): the lineage runs
-- through offer_versions.campaign_revision_id. The pointer-acceptance
-- trigger refuses anything not 'accepted' at that moment — a failed
-- refresh never replaces the last valid revision, and between a
-- correction's accept and its publish the pointer names a superseded
-- version, which every read filter hides (fail closed, §5.4 item 1).
create table app.publication_batches (
  id            uuid primary key,
  state         app.publication_state not null,
  manifest      jsonb not null,
  manifest_hash bytea not null check (octet_length(manifest_hash) = 32),
  approved_by   uuid,
  approved_at   timestamptz,
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  published_at  timestamptz
);

create table app.publication_items (
  batch_id         uuid not null references app.publication_batches (id),
  offer_id         uuid not null references app.offers (id),
  offer_version_id uuid references app.offer_versions (id),
  action           text not null check (action in ('publish', 'withdraw')),
  created_at       timestamptz not null default now(),
  check ((action = 'publish') = (offer_version_id is not null)),
  primary key (batch_id, offer_id)
);

create table app.published_current (
  offer_id                uuid primary key references app.offers (id),
  offer_version_id        uuid not null,
  published_by_batch_id   uuid not null references app.publication_batches (id),
  withdrawn_at            timestamptz,
  withdrawn_by_batch_id   uuid references app.publication_batches (id),
  check ((withdrawn_at is null) = (withdrawn_by_batch_id is null)),
  foreign key (offer_id, offer_version_id)
    references app.offer_versions (offer_id, id)
);

create unique index published_current_one_live_version
  on app.published_current (offer_version_id);

create table app.publication_events (
  id          uuid primary key,
  batch_id    uuid not null references app.publication_batches (id),
  event_type  text not null check (event_type <> ''),
  payload     jsonb not null,
  recorded_at timestamptz not null default now()
);

create function app.publication_batches_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.manifest is distinct from old.manifest
      or new.manifest_hash is distinct from old.manifest_hash
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.publication_batches identity is immutable (batch %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger publication_batches_guard
  before update on app.publication_batches
  for each row execute function app.publication_batches_guard();

create function app.publication_batches_state() returns trigger
  language plpgsql
as $$
begin
  if new.state is distinct from old.state and not exists (
    select 1 from app.state_transitions t
    where t.machine = 'publication'
      and t.from_state = old.state::text
      and t.to_state = new.state::text
  ) then
    raise exception 'illegal publication transition % -> %', old.state, new.state
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger publication_batches_state
  before update of state on app.publication_batches
  for each row execute function app.publication_batches_state();

create function app.published_current_pointer() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from app.offer_versions ov
    where ov.offer_id = new.offer_id and ov.id = new.offer_version_id
      and ov.state = 'accepted'
  ) then
    raise exception 'published_current may only point at an accepted version (offer % version %)',
      new.offer_id, new.offer_version_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger published_current_pointer
  before insert or update of offer_id, offer_version_id on app.published_current
  for each row execute function app.published_current_pointer();

create function app.publication_items_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.publication_items is append-only (batch % offer %)', old.batch_id, old.offer_id
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger publication_items_immutable
  before update or delete on app.publication_items
  for each row execute function app.publication_items_immutable();

create function app.publication_events_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.publication_events is append-only (batch %)', old.batch_id
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger publication_events_immutable
  before update or delete on app.publication_events
  for each row execute function app.publication_events_immutable();

grant select, insert, update on app.publication_batches to rumaq_app;
grant select, insert on app.publication_items, app.publication_events to rumaq_app;
grant select, insert, update on app.published_current to rumaq_app;
grant select on app.publication_batches, app.publication_items,
  app.published_current, app.publication_events to rumaq_readonly;
