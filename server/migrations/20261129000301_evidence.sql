-- The evidence substrate (design §5.2, R6): metadata for content-addressed
-- R2 objects. A row exists only after the server has read the bytes back
-- and matched size and hash (verify, then transact), so the primary key is
-- a verified claim, never a declaration (design §8, G3). Nothing in the
-- row is mutable — the address is the content — and the trigger below
-- makes that structural against grants drift and future migrations, with
-- the rumaq.allow_mutation escape reserved for a repair migration (§5.4
-- item 8's pattern). source_url and attribution carry the official source
-- and credit line of rehosted public brochure pages (issue #787 IN scope);
-- a public row must name its source. Rows are permanent: retention deletes
-- objects only, and a re-register of the same content re-writes the
-- object at the same address under the row that already exists.
--
-- evidence_pins: what references an asset, so retention never deletes a
-- pinned object (design §8, G4). Two owner types exist in the design —
-- campaign_page, offer_version (design §5.2, both R8 tables) — and nothing
-- pins in Phase 2; R8 writes the pins and adds the foreign keys to the
-- owners. Pins are immutable by grants alone, the auth_identities
-- precedent (R4b): the app role gets insert and select, nothing else.
--
-- Grants: the app role inserts and reads; it cannot update or delete
-- anything (rows are permanent; objects are deleted only through the
-- retention module, with storage credentials, not SQL). The readonly role
-- reads — the V5 restore drill verifies evidence hashes. No RLS: no column
-- here is a tenant key, so the catalog lint's scope does not apply, and
-- visibility/kind/owner_type are text + CHECK, not kernel vocabularies
-- (the household_members.role precedent; a vocabulary is a design
-- decision, not a migration edit).
create table app.evidence_assets (
  sha256        bytea primary key check (octet_length(sha256) = 32),
  size_bytes    bigint not null check (size_bytes > 0),
  mime_type     text not null check (mime_type like '%/%'),
  kind          text not null check (kind <> ''),
  visibility    text not null check (visibility in ('public', 'private')),
  source_url    text,
  attribution   text,
  first_seen_at timestamptz not null,
  verified_at   timestamptz not null,
  check (visibility <> 'public' or source_url is not null)
);

create table app.evidence_pins (
  sha256     bytea not null references app.evidence_assets (sha256),
  owner_type text not null check (owner_type in ('campaign_page', 'offer_version')),
  owner_id   uuid not null,
  created_at timestamptz not null default now(),
  primary key (sha256, owner_type, owner_id)
);

create index evidence_pins_owner_idx on app.evidence_pins (owner_type, owner_id);

create function app.evidence_assets_immutable() returns trigger
  language plpgsql
as $$
begin
  if (new.sha256 is distinct from old.sha256
      or new.size_bytes is distinct from old.size_bytes
      or new.mime_type is distinct from old.mime_type
      or new.kind is distinct from old.kind
      or new.visibility is distinct from old.visibility
      or new.source_url is distinct from old.source_url
      or new.attribution is distinct from old.attribution
      or new.first_seen_at is distinct from old.first_seen_at
      or new.verified_at is distinct from old.verified_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.evidence_assets is append-only (sha256 %)', encode(old.sha256, 'hex')
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger evidence_assets_immutable
  before update on app.evidence_assets
  for each row execute function app.evidence_assets_immutable();

grant select, insert on app.evidence_assets, app.evidence_pins to rumaq_app;
grant select on app.evidence_assets, app.evidence_pins to rumaq_readonly;
