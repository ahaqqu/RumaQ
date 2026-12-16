# Runbook: Platform Admin Role Operations

Fail-closed procedures for listing, granting, revoking, and recovering the platform `admin` role (`private.user_roles`), implemented in [`server/src/entrypoints/admin-role/main.ts`](../server/src/entrypoints/admin-role/main.ts) and [`server/src/core/accounts/service.ts`](../server/src/core/accounts/service.ts).

## Security & Privilege Boundaries

- **Only `rumaq_migrator` can mutate `private.user_roles`.** The runtime app role (`rumaq_app`) holds `SELECT` only on `private.user_roles`; calling `grantAdminRole` or `revokeAdminRole` with `RUMAQ_DATABASE_URL` fails closed with `SQLSTATE 42501`.
- **Fail-closed CLI environment.** `dist/admin-role.js` accepts only `RUMAQ_MIGRATOR_DATABASE_URL` and rejects `RUMAQ_DATABASE_URL` or any unknown `RUMAQ_*` variable.
- **No email lookup.** `email` is display-only and never unique or authoritative. Always run `list` first and target accounts by `--user-id <uuid>` or `--issuer <url> --subject <sub>`.
- **Audit trail required.** Every mutating command requires `--reason <text>` and records a `private.audit_events` row with `actor_kind = 'system'`, `actor_user_id = '00000000-0000-0000-0000-000000000000'`, and `actor_role = 'operator_cli'`.
- **Last-admin protection.** Revoking the sole remaining `admin` fails closed unless `--allow-last-admin` is passed explicitly.

## 1. Operator `systemd-run` Commands on the VPS

Reuse the existing `rumaq-migrate.service` OS user and its root-only migrate environment file (never copy `RUMAQ_MIGRATOR_DATABASE_URL` into shell history, docs, or `web-api`/`worker` env files).

Inspect the host unit configuration first to confirm the migrate user and environment file path:

```sh
systemctl show -p User,EnvironmentFiles,WorkingDirectory rumaq-migrate.service
```

Run commands from `/srv/rumaq-app` with `systemd-run` (replacing `<MIGRATE_USER>` and `<MIGRATE_ENV_FILE>` from the unit output above):

### Pre-grant lookup (`list`)

```sh
# List all accounts with identities, roles, and active session counts
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js list

# Filter by OIDC issuer or current admin role
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js list --issuer https://<AUTH_ISSUER_HOST>

sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js list --role admin
```

### Grant `admin`

```sh
# By user UUID (recommended after inspecting `list`)
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js grant \
  --user-id <USER_UUID> \
  --reason "<TICKET_OR_REASON>"

# Or by exact OIDC (issuer, subject) pair
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js grant \
  --issuer https://<AUTH_ISSUER_HOST> \
  --subject <OIDC_SUBJECT> \
  --reason "<TICKET_OR_REASON>"
```

Repeated `grant` on an account that already holds `admin` is idempotent (`"changed": false`) and writes no duplicate audit row.

### Revoke `admin`

```sh
# Standard multi-admin revoke (keeps sessions unless --revoke-sessions is set)
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js revoke \
  --user-id <USER_UUID> \
  --reason "<TICKET_OR_REASON>" \
  --revoke-sessions

# Explicit override when intentionally revoking the final remaining admin
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js revoke \
  --user-id <USER_UUID> \
  --reason "<TICKET_OR_REASON>" \
  --allow-last-admin \
  --revoke-sessions
```

## 2. Post-Operation Verification (`/account/me` + Audit Check)

`resolveSession` re-reads `private.user_roles` on every request with no role cache, so grants and revocations take effect on the user's very next HTTP request (unless `--revoke-sessions` also deleted their sessions, in which case they must sign in again).

1. **Session / API check:** Ask the target user (while signed in) to call `GET /account/me` (or reload the app). Confirm:
   - After `grant`: `"roles": ["admin"]`
   - After `revoke` (without `--revoke-sessions`): `"roles": []`
   - After `revoke --revoke-sessions`: `401 {"error":"unauthorized"}` until re-authenticated.
2. **CLI confirmation:** Re-run `admin-role.js list --role admin` to confirm the active admin roster.
3. **Audit ledger check** (read-only `psql`):

```sql
select
  recorded_at,
  actor_kind,
  actor_user_id,
  actor_role,
  action,
  subject_type,
  subject_id,
  before,
  after
from private.audit_events
where action in ('platform_role.granted', 'platform_role.revoked')
order by recorded_at desc
limit 10;
```

## 3. AutQ Issuer-Switch & Zero-Admin Recovery Checklist

Switching OIDC issuers (for example, staging AutQ → production AutQ) creates a new `(issuer, subject)` pair and therefore a new `private.users` row on first sign-in.

1. **Sign in on the new issuer:** Have the designated admin complete one sign-in through `/account/signin` against the production issuer so `private.users` and `private.auth_identities` exist.
2. **Inspect all accounts:** Run `admin-role.js list` and identify:
   - the new production `userId` (`identities[].issuer` matches production), and
   - any leftover staging-issuer `userId`s.
3. **Grant on production identity:** Run `admin-role.js grant --user-id <PROD_USER_UUID> --reason "issuer switch to production AutQ"`.
4. **Verify:** Confirm `GET /account/me` returns `"roles": ["admin"]` for the production session and check `private.audit_events`.
5. **Retire staging access (Tier 1):** Run `admin-role.js revoke --user-id <STAGING_USER_UUID> --revoke-sessions --reason "retire staging AutQ identity"` (note: if the staging user had no `admin` role, pass `--revoke-sessions` only if clearing sessions is desired, or inspect active sessions via `list`).
6. **Zero-admin recovery:** If zero admins exist (fresh environment or after `--allow-last-admin`), repeat steps 1–4. `grant` requires zero existing admins and works directly after the target user signs in once.

## 4. Staging-Identity Cleanup SQL (Tier 1 & Guarded Tier 2)

### Tier 1 — Session + Role Revocation (Default, Non-Destructive)

Prefer Tier 1 whenever an identity may have ever touched data or audit logs:

```sh
sudo systemd-run --wait --pipe --collect \
  -p User=<MIGRATE_USER> \
  -p EnvironmentFile=<MIGRATE_ENV_FILE> \
  -p WorkingDirectory=/srv/rumaq-app \
  /usr/bin/bun dist/admin-role.js revoke \
  --user-id <STAGING_USER_UUID> \
  --revoke-sessions \
  --reason "tier-1 cleanup of staging identity"
```

### Tier 2 — Guarded Orphan Deletion (Zero-Reference Check Required)

Delete a staging-only `private.users` row **only** after verifying zero references exist across every personal FK table and every audit/review/approval UUID column. Run as `postgres` (or `rumaq_migrator`) inside a single transaction; abort if any count is non-zero.

```sql
begin;

-- 1. Verify the target user and its identities before deleting anything.
select u.id, u.email, ai.issuer, ai.subject
from private.users u
left join private.auth_identities ai on ai.user_id = u.id
where u.id = '<STAGING_USER_UUID>'::uuid;

-- 2. Zero-reference check: every count below MUST be 0 before Tier 2 deletion.
select
  (select count(*) from private.user_roles where user_id = '<STAGING_USER_UUID>'::uuid) as user_roles_cnt,
  (select count(*) from private.sessions where user_id = '<STAGING_USER_UUID>'::uuid) as sessions_cnt,
  (select count(*) from private.household_members where user_id = '<STAGING_USER_UUID>'::uuid) as household_members_cnt,
  (select count(*) from private.user_settings where user_id = '<STAGING_USER_UUID>'::uuid) as user_settings_cnt,
  (select count(*) from private.watchlists where user_id = '<STAGING_USER_UUID>'::uuid) as watchlists_cnt,
  (select count(*) from private.lists where user_id = '<STAGING_USER_UUID>'::uuid) as lists_cnt,
  (select count(*) from private.audit_events where actor_user_id = '<STAGING_USER_UUID>'::uuid or (subject_type = 'user' and subject_id = '<STAGING_USER_UUID>'::uuid)) as audit_events_cnt,
  (select count(*) from app.source_state_events where actor_user_id = '<STAGING_USER_UUID>'::uuid) as source_state_events_cnt,
  (select count(*) from app.review_decisions where actor_user_id = '<STAGING_USER_UUID>'::uuid) as review_decisions_cnt,
  (select count(*) from app.source_tiles where decided_by = '<STAGING_USER_UUID>'::uuid) as source_tiles_cnt,
  (select count(*) from app.offer_versions where decided_by = '<STAGING_USER_UUID>'::uuid) as offer_versions_cnt,
  (select count(*) from app.publication_batches where approved_by = '<STAGING_USER_UUID>'::uuid) as publication_batches_cnt,
  (select count(*) from app.products where approved_by = '<STAGING_USER_UUID>'::uuid) as products_cnt,
  (select count(*) from app.review_time_entries where reviewer_user_id = '<STAGING_USER_UUID>'::uuid) as review_time_entries_cnt,
  (select count(*) from app.product_aliases where approved_by = '<STAGING_USER_UUID>'::uuid or revoked_by = '<STAGING_USER_UUID>'::uuid) as product_aliases_cnt,
  (select count(*) from app.category_suggestions where decided_by = '<STAGING_USER_UUID>'::uuid) as category_suggestions_cnt,
  (select count(*) from app.product_image_candidates where decided_by = '<STAGING_USER_UUID>'::uuid) as product_image_candidates_cnt;

-- 3. Only if all 17 counts above are 0 (and you confirmed it is a staging-only identity):
delete from private.auth_identities where user_id = '<STAGING_USER_UUID>'::uuid;
delete from private.users where id = '<STAGING_USER_UUID>'::uuid;

commit;
-- Run ROLLBACK; instead of COMMIT; if any check count was > 0.
```

## 5. Break-Glass Pure-SQL `psql` Fallback

Use this fallback **only** if `dist/admin-role.js` or Bun is unavailable during an incident. `private.audit_events` enforces `audit_events_actor`, which raises `SQLSTATE 42501` unless `rumaq.user_id` is set in the transaction.

```sql
begin;

-- Required by private.audit_events_actor() trigger:
select set_config('rumaq.user_id', '00000000-0000-0000-0000-000000000000', true);
select set_config('rumaq.actor_role', 'operator_cli', true);

-- Grant admin (idempotent) and capture whether a row was inserted:
with target as (
  select id as user_id
  from private.users
  where id = '<TARGET_USER_UUID>'::uuid
),
inserted as (
  insert into private.user_roles (user_id, role)
  select user_id, 'admin' from target
  on conflict (user_id, role) do nothing
  returning user_id
)
insert into private.audit_events (
  id,
  actor_kind,
  action,
  subject_type,
  subject_id,
  before,
  after
)
select
  -- Supply a fresh UUIDv7 from the operator workstation (`uuidgen` / Bun `randomUUIDv7()`):
  '<FRESH_AUDIT_UUID>'::uuid,
  'system',
  'platform_role.granted',
  'user',
  i.user_id,
  '{"roles":[]}'::jsonb,
  jsonb_build_object('roles', jsonb_build_array('admin'), 'reason', '<BREAK_GLASS_REASON>', 'breakGlass', true)
from inserted i;

commit;
```
