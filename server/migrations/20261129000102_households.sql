-- The household substrate (design §5.2): the household root and its
-- membership edge. The composite-key pattern (design §5.4 item 6) says
-- every household-scoped table carries household_id and
-- UNIQUE (household_id, id) so a child can reference its parent as
-- (household_id, parent_id) — foreign-key checks bypass row security, so
-- a single-column parent key would accept another household's parent.
-- households is the scope root, not a household-scoped table: it has no
-- household_id column because it is the household. household_members is
-- the membership edge — its natural key is (household_id, user_id) and
-- its parent is the scope itself, so its foreign keys are the ones below.
-- The first child entity that needs the composite pattern inherits it
-- from the catalog lint; the pattern itself is proven by the tests.
-- Member roles: the design names owners and admins; member is the third
-- value. Not a kernel vocabulary — a fourth value is a design decision,
-- not a migration edit.
create table private.households (
  id         uuid primary key,
  created_at timestamptz not null default now(),
  version    int not null default 1
);

create table private.household_members (
  household_id uuid not null references private.households (id),
  user_id      uuid not null references private.users (id),
  role         text not null check (role in ('owner', 'admin', 'member')),
  created_at   timestamptz not null default now(),
  version      int not null default 1,
  primary key (household_id, user_id)
);

create trigger households_bump_version
  before update on private.households
  for each row execute function private.bump_version();

create trigger household_members_bump_version
  before update on private.household_members
  for each row execute function private.bump_version();
