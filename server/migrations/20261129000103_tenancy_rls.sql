-- The tenancy contract (design §5.4 item 6). RLS is ENABLEd, never
-- FORCEd: the app role owns nothing, so ENABLE already binds it
-- completely, while FORCE would subject the owner-owned view and the
-- SECURITY DEFINER trigger below to the very policies they exist to
-- serve, and would filter migration backfills. The tenant context is
-- transaction-local (withTenant in platform/db sets rumaq.user_id and
-- rumaq.actor_role per transaction, so a pooled connection cannot leak
-- it); a missing setting yields an empty view: deny by default.

-- One owner-owned view: every policy consults it, so membership is read
-- through the owner's privileges, once, not re-derived per policy.
create view private.session_households as
  select household_id, role
  from private.household_members
  where user_id = nullif(current_setting('rumaq.user_id', true), '')::uuid;

-- A household without an owner member cannot exist: the insert policy
-- requires a named actor, and this SECURITY DEFINER trigger — running as
-- the owner, outside the policies it serves — adds the creator as the
-- owner member in the same statement. The new membership cannot pass
-- household_members' own insert policy (the household is not in the
-- session view yet); that is exactly why this function is SECURITY
-- DEFINER and owned by the migrator.
create function private.add_creator_as_owner() returns trigger
  language plpgsql
  security definer
  set search_path = private, pg_temp
as $$
begin
  if nullif(current_setting('rumaq.user_id', true), '') is null then
    raise exception 'an insert on private.households requires rumaq.user_id'
      using errcode = '42501';
  end if;
  insert into private.household_members (household_id, user_id, role)
  values (new.id, nullif(current_setting('rumaq.user_id', true), '')::uuid, 'owner');
  return new;
end;
$$;

create trigger households_add_creator_as_owner
  after insert on private.households
  for each row execute function private.add_creator_as_owner();

-- users: the owner policy — an actor sees and creates only their own row.
alter table private.users enable row level security;

create policy users_owner on private.users
  for all to rumaq_app
  using (id = nullif(current_setting('rumaq.user_id', true), '')::uuid)
  with check (id = nullif(current_setting('rumaq.user_id', true), '')::uuid);

-- households and household_members: membership through the view; delete
-- is further restricted to owners and admins.
alter table private.households enable row level security;
alter table private.household_members enable row level security;

create policy households_select on private.households
  for select to rumaq_app
  using (id in (select household_id from private.session_households));

create policy households_insert on private.households
  for insert to rumaq_app
  with check (nullif(current_setting('rumaq.user_id', true), '') is not null);

create policy households_update on private.households
  for update to rumaq_app
  using (id in (select household_id from private.session_households))
  with check (id in (select household_id from private.session_households));

create policy households_delete on private.households
  for delete to rumaq_app
  using (id in (select household_id from private.session_households where role in ('owner', 'admin')));

create policy members_select on private.household_members
  for select to rumaq_app
  using (household_id in (select household_id from private.session_households));

create policy members_insert on private.household_members
  for insert to rumaq_app
  with check (household_id in (select household_id from private.session_households));

create policy members_update on private.household_members
  for update to rumaq_app
  using (household_id in (select household_id from private.session_households))
  with check (household_id in (select household_id from private.session_households));

create policy members_delete on private.household_members
  for delete to rumaq_app
  using (household_id in (select household_id from private.session_households where role in ('owner', 'admin')));

-- The grants, last, after the policies: no window of unprotected
-- tables ever exists. users keeps no delete grant (accounts are never
-- deleted); auth_identities gets read and insert only — its rows are
-- immutable; the readonly role gets nothing on private (fail-closed,
-- design decision 20).
grant select, insert, update on private.users to rumaq_app;
grant select, insert on private.auth_identities to rumaq_app;
grant select, insert, update, delete on private.households to rumaq_app;
grant select, insert, update, delete on private.household_members to rumaq_app;
grant select on private.session_households to rumaq_app;
