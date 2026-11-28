-- The session substrate (design §5.2, the R5 half of Accounts): opaque
-- server-side sessions and the platform role vocabulary. Both sit in
-- private and both are exempt from RLS (design §5.4 item 6): the
-- session is how an actor is discovered, and roles are read before any
-- tenant GUC exists, so an RLS policy keyed on rumaq.user_id could never
-- fire for them. Their protection is the grant shape and the
-- architecture test's pin (R13): only core/accounts/repository.ts names
-- them.
--
-- The token stored is its sha256 hash (design §8 item 7): the stored
-- bytes must not authenticate — presenting them hashes them a second
-- time and matches no row. Idle expiry is measured from last_seen_at,
-- which the authentication statement itself advances; absolute expiry is
-- a column so a session's lifetime is fixed at creation. No version
-- column and no created_at: the design's §5.2 row names these columns
-- and no optimistic-locking caller exists for a server-owned row
-- (plan-R5, decided reading 3).
--
-- user_roles is the platform role vocabulary (v2-design: household
-- authorization is independent of admin role): one Phase 2 value,
-- 'admin'; like household_members.role this is a text column with a
-- CHECK, not a kernel vocabulary. The app role gets SELECT only —
-- granting or removing a platform role is not an application capability
-- in Phase 2 (no role-management surface); grants happen out-of-band.

create table private.sessions (
  token_hash          bytea primary key check (octet_length(token_hash) = 32),
  user_id             uuid not null references private.users (id),
  last_seen_at        timestamptz not null default now(),
  absolute_expires_at timestamptz not null,
  created_ip          text,
  user_agent          text
);

create index sessions_user_id_idx on private.sessions (user_id);

create table private.user_roles (
  user_id uuid not null references private.users (id),
  role    text not null check (role in ('admin')),
  primary key (user_id, role)
);

-- Grants, last, after the DDL (the R4b convention: no window of
-- unprotected tables). The app role may read, open, touch and close
-- sessions, and only read platform roles. The readonly role gets
-- nothing on private (design decision 20, fail-closed).
grant select, insert, update, delete on private.sessions to rumaq_app;
grant select on private.user_roles to rumaq_app;
