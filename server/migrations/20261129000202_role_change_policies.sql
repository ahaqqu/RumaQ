-- The R4b review's C1 obligation, closed (RumaQ #786, comment
-- 7244666394): R4b's shape role-restricted only DELETE, so a plain
-- household 'member' could promote their own row to 'owner' through
-- members_update. R5 owns role rules: a role change is an owner/admin
-- operation, and in Phase 2 there is no household surface whose API
-- rules could carry it — so the fix is structural, in the policies.
--
-- members_update: the actor's own role in that household must be owner
--   or admin, in both USING and WITH CHECK. A plain member's UPDATE
--   now sees zero rows.
-- members_insert: inviting a plain member stays a member-level act;
--   creating a row that CARRIES owner or admin now requires an
--   owner/admin actor — an insert that grants a role is a role change
--   (extends the comment's letter; flagged in plan-R5, reading 4).
--   The creator-as-owner SECURITY DEFINER trigger is unaffected: it
--   runs as the migrator, outside the app role's policies.
-- households_update: restricted to owner/admin, symmetric with delete.
--   The root has no role column; Phase 3's household features (rename
--   and friends) arrive through UPDATE behind this same rule.
--
-- Accepted consequences (flagged, plan-R5 reading 4): an admin may
-- create or demote an owner; an owner may demote themselves, which can
-- leave a household with no owner. Both are Phase 8
-- household-management concerns; the Phase 2 gate ships no household
-- surface to exercise either.

drop policy members_update on private.household_members;
create policy members_update on private.household_members
  for update to rumaq_app
  using (household_id in (select household_id from private.session_households where role in ('owner', 'admin')))
  with check (household_id in (select household_id from private.session_households where role in ('owner', 'admin')));

drop policy members_insert on private.household_members;
create policy members_insert on private.household_members
  for insert to rumaq_app
  with check (
    household_id in (select household_id from private.session_households)
    and (
      role = 'member'
      or household_id in (select household_id from private.session_households where role in ('owner', 'admin'))
    )
  );

drop policy households_update on private.households;
create policy households_update on private.households
  for update to rumaq_app
  using (id in (select household_id from private.session_households where role in ('owner', 'admin')))
  with check (id in (select household_id from private.session_households where role in ('owner', 'admin')));
