-- The offers (design §5.2, R8; the D3 key call, §5.3): an offer is its
-- source lineage (source_tile_id, source_line) — never a product/store key
-- (a key must be uncorrectable). source_line (default 1) lets one tile
-- hold several distinct offers (design §9.5's split action). Offer
-- versions are the reviewed field sets: state is the kernel's
-- offer_version machine (rows exist since 20261129000002); valid_during is
-- a daterange of retailer-local dates (§5.4 item 4: every bound a local
-- date, every transition a local midnight — the arithmetic is R9's; the
-- column stores the range with [) bounds). The condition columns are the
-- §2.2 claim inputs (member, multi-buy, quantity cap); the reference pair
-- is the discount claim's named basis.
--
-- The acceptance trigger (§5.2's structural layer 1): a version cannot
-- become accepted without a bounded valid_during, at least one price row,
-- one region row and one evidence row — the evidence FK is by construction
-- a verified-asset reference (an evidence_assets row exists only after
-- R6's verify-then-record). The bounded validity is additionally the
-- conditional CHECK of §5.4 item 4. One accepted version per offer is the
-- partial unique index (§5.4 item 1): accepting a correction supersedes
-- the old version in the same transaction.
--
-- §5.4 item 8: once past pending_review, a version may change only state
-- and the decision columns (plus the version bump). The child rows
-- (prices, regions, evidence) are insert+select by grants alone (the
-- evidence_pins precedent — corrections create new versions, §4.1);
-- evidence pins its asset on insert, the campaign_pages pattern.
create table app.offers (
  id              uuid primary key,
  source_tile_id  uuid not null references app.source_tiles (id),
  source_line     int not null default 1 check (source_line >= 1),
  created_at      timestamptz not null default now(),
  unique (source_tile_id, source_line)
);

create table app.offer_versions (
  id                 uuid primary key,
  offer_id           uuid not null references app.offers (id),
  offer_seq          int not null check (offer_seq >= 1),
  campaign_revision_id uuid not null references app.campaign_revisions (id),
  state              app.offer_version_state not null,
  valid_during       daterange,
  member_required    boolean not null default false,
  multi_buy_quantity int,
  multi_buy_total    boolean,
  quantity_limit     int,
  reference_basis    app.reference_basis,
  reference_amount   bigint,
  decided_by          uuid,
  decided_at         timestamptz,
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  unique (offer_id, offer_seq),
  unique (offer_id, id),
  check ((multi_buy_quantity is null) or (multi_buy_quantity >= 2)),
  check ((quantity_limit is null) or (quantity_limit >= 1)),
  check ((reference_basis is null) = (reference_amount is null)),
  check ((reference_amount is null) or (reference_amount >= 0)),
  check (state <> 'accepted' or (
    valid_during is not null
    and not isempty(valid_during)
    and not lower_inf(valid_during)
    and not upper_inf(valid_during)
  ))
);

create unique index offer_versions_one_accepted
  on app.offer_versions (offer_id)
  where state = 'accepted';

create table app.offer_version_prices (
  offer_version_id uuid not null references app.offer_versions (id),
  basis            app.price_basis not null,
  amount           bigint not null check (amount >= 0),
  primary key (offer_version_id, basis)
);

create table app.offer_version_regions (
  offer_version_id uuid not null references app.offer_versions (id),
  retailer_region_id uuid not null references app.retailer_regions (id),
  primary key (offer_version_id, retailer_region_id)
);

create table app.offer_version_evidence (
  offer_version_id uuid not null references app.offer_versions (id),
  sha256           bytea not null references app.evidence_assets (sha256),
  check (octet_length(sha256) = 32),
  primary key (offer_version_id, sha256)
);

create function app.offer_versions_guard() returns trigger
  language plpgsql
as $$
begin
  if old.state in ('accepted', 'superseded', 'rejected')
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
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
        or new.created_at is distinct from old.created_at) then
      raise exception 'app.offer_versions is append-only past pending_review (version %)', old.id
        using errcode = '42501';
    end if;
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger offer_versions_guard
  before update on app.offer_versions
  for each row execute function app.offer_versions_guard();

create function app.offer_versions_state() returns trigger
  language plpgsql
as $$
begin
  if new.state is distinct from old.state and not exists (
    select 1 from app.state_transitions t
    where t.machine = 'offer_version'
      and t.from_state = old.state::text
      and t.to_state = new.state::text
  ) then
    raise exception 'illegal offer version transition % -> %', old.state, new.state
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger offer_versions_state
  before update of state on app.offer_versions
  for each row execute function app.offer_versions_state();

create function app.offer_versions_accept() returns trigger
  language plpgsql
as $$
begin
  if new.state = 'accepted' and old.state is distinct from 'accepted' then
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

create trigger offer_versions_accept
  before update of state on app.offer_versions
  for each row execute function app.offer_versions_accept();

create function app.offer_version_evidence_pin_evidence() returns trigger
  language plpgsql
as $$
begin
  insert into app.evidence_pins (sha256, owner_type, owner_id)
  values (new.sha256, 'offer_version', new.offer_version_id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger offer_version_evidence_pin_evidence
  after insert on app.offer_version_evidence
  for each row execute function app.offer_version_evidence_pin_evidence();

grant select, insert on app.offers to rumaq_app;
grant select, insert, update on app.offer_versions to rumaq_app;
grant select, insert on app.offer_version_prices, app.offer_version_regions,
  app.offer_version_evidence to rumaq_app;
grant select on app.offers, app.offer_versions, app.offer_version_prices,
  app.offer_version_regions, app.offer_version_evidence to rumaq_readonly;
