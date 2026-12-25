-- Milestone 8.1: Household display name + default-off optional module registry.
-- Lives in private.* (Design Decision 20: rumaq_readonly fails closed on private).

alter table private.households
  add column name text not null default 'Rumahku'
    check (btrim(name) <> '' and char_length(name) <= 120);

-- Reusable module registry for all optional household modules:
--   pantry | receipts | tasks | calendar | documents
-- Default-off invariant: absence of a row OR enabled = false means disabled.
create table private.household_modules (
  household_id       uuid not null references private.households (id) on delete cascade,
  module_key         text not null check (
                       module_key in ('pantry', 'receipts', 'tasks', 'calendar', 'documents')
                     ),
  enabled            boolean not null default false,
  enabled_at         timestamptz,
  disabled_at        timestamptz,
  updated_by_user_id uuid references private.users (id),
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (household_id, module_key),
  check (
    (enabled = true  and enabled_at is not null)
    or
    (enabled = false)
  )
);

create index household_modules_enabled_idx
  on private.household_modules (module_key, household_id)
  where enabled = true;

create trigger household_modules_bump_version
  before update on private.household_modules
  for each row execute function private.bump_version_and_updated_at();

-- Strict RLS: any household member can read module state; only owner/admin can toggle.
alter table private.household_modules enable row level security;

create policy household_modules_select on private.household_modules
  for select to rumaq_app
  using (household_id in (select household_id from private.session_households));

create policy household_modules_insert on private.household_modules
  for insert to rumaq_app
  with check (
    household_id in (
      select household_id from private.session_households where role in ('owner', 'admin')
    )
  );

create policy household_modules_update on private.household_modules
  for update to rumaq_app
  using (
    household_id in (
      select household_id from private.session_households where role in ('owner', 'admin')
    )
  )
  with check (
    household_id in (
      select household_id from private.session_households where role in ('owner', 'admin')
    )
  );

-- No DELETE grant on household_modules: disabling flips enabled = false and preserves
-- lifecycle timestamps; purging deletes the module's data tables, never silently drops state.
grant select, insert, update on private.household_modules to rumaq_app;
