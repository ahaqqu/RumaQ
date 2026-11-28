-- The account substrate (design §5.2): users and their OIDC identities.
-- Identity is keyed on (issuer, subject), never on email; the one email
-- column is display-only on the account — no unique constraint, no
-- lookup — so an unverified or recycled email can never link accounts
-- (design §5.4 item 5). auth_identities is exempt from tenancy: its
-- lookup precedes any tenant context, so it carries no RLS and is
-- protected by its grants alone; the architecture test pins that only
-- core/accounts may name it (R5). No grants here — the tenancy migration
-- owns them, after the policies, so no window of unprotected tables
-- ever exists. Ids are application-supplied uuids with no database
-- default (design §5.1); the version column is bumped by the trigger
-- below on every update.
create table private.users (
  id         uuid primary key,
  email      text,
  created_at timestamptz not null default now(),
  version    int not null default 1
);

create table private.auth_identities (
  issuer     text not null,
  subject    text not null,
  user_id     uuid not null references private.users (id),
  created_at timestamptz not null default now(),
  primary key (issuer, subject)
);

create index auth_identities_user_id_idx on private.auth_identities (user_id);

-- The optimistic-version convention (design §5.4 item 7): a BEFORE UPDATE
-- trigger sets NEW.version = OLD.version + 1, so the bump cannot be
-- forgotten. The tenancy migration applies it to households and
-- household_members too; auth_identities rows are immutable and get none.
create function private.bump_version() returns trigger
  language plpgsql
as $$
begin
  new.version = old.version + 1;
  return new;
end;
$$;

create trigger users_bump_version
  before update on private.users
  for each row execute function private.bump_version();
