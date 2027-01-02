import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describePg, pgDb, type TestDatabase } from '../test-support/pg'
import { vocabularies } from './contract'
import { newId } from './domain'

// The catalog lint (design §5.4 item 9): every structural tenancy rule the
// migrations must keep is proven over the catalogs, not a hand-written
// list — a migration that adds a tenant table without RLS, a
// composite-less foreign key, or a defaulted primary key fails
// `unit server` on the day it lands. Each check is a pure function over a
// catalog snapshot, so it can demonstrably fire on a synthetic bad pair
// (test 5); a checker that silently stops matching is worse than none.
type CatalogTable = { schema: string; name: string; rls: boolean }
type CatalogColumn = { schema: string; table: string; name: string }
type CatalogPolicy = { schema: string; table: string }
type CatalogForeignKey = {
  schema: string
  table: string
  refSchema: string
  refTable: string
  columns: string[]
}
type CatalogPrimaryKey = { schema: string; table: string; column: string }
type CatalogDefault = { schema: string; table: string; column: string }
type CatalogEnum = { name: string; labels: string[] }
type CatalogTrigger = { schema: string; table: string; denyTriggers: number }
type CatalogPrivilege = { schema: string; table: string; canUpdate: boolean; canDelete: boolean }
type Catalog = {
  tables: CatalogTable[]
  columns: CatalogColumn[]
  policies: CatalogPolicy[]
  foreignKeys: CatalogForeignKey[]
  primaryKeys: CatalogPrimaryKey[]
  defaults: CatalogDefault[]
  enums: CatalogEnum[]
  triggers: CatalogTrigger[]
  privileges: CatalogPrivilege[]
}

type KernelVocabularies = Record<string, { options: readonly string[] }>

// The design's three exemptions (§5.4 item 6): their lookup precedes any
// tenant context, and all three are private-schema tables, so the match
// is qualified to `table.schema === 'private'` — a same-named table in
// another schema (a future app.sessions carrying user_id, say) stays
// governed. sessions and user_roles exist since R5 — created RLS-free
// in `20261129000201`, and the list keeps them exempt. The fourth
// exemption (R8, plan Decided reading 13): audit_events is system-driven
// access with no tenant key (actor_user_id is not user_id), protected by
// grants + the deny trigger + the actor trigger — the auth_identities
// precedent.
const EXEMPT_TABLES = ['auth_identities', 'sessions', 'user_roles', 'audit_events']

async function readCatalog(db: TestDatabase): Promise<Catalog> {
  const [
    tables,
    columns,
    policies,
    foreignKeys,
    primaryKeys,
    defaults,
    enums,
    triggers,
    privileges,
  ] = await Promise.all([
    db.migrator`
      select n.nspname as schema, c.relname as name, c.relrowsecurity as rls
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
      order by 1, 2
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name, a.attname as name
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_roles ro on ro.oid = any (p.polroles)
      where ro.rolname = 'rumaq_app' and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name,
             rn.nspname as ref_schema, rc.relname as ref_table,
             array_agg(a.attname order by k.ord) as columns
      from pg_constraint p
      join pg_class c on c.oid = p.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_class rc on rc.oid = p.confrelid
      join pg_namespace rn on rn.oid = rc.relnamespace
      join unnest(p.conkey) with ordinality as k(attnum, ord) on true
      join pg_attribute a on a.attrelid = p.conrelid and a.attnum = k.attnum
      where p.contype = 'f' and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
      group by p.oid, n.nspname, c.relname, rn.nspname, rc.relname
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name, a.attname as name
      from pg_constraint k
      join pg_class c on c.oid = k.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      join unnest(k.conkey) as x(attnum) on true
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.attnum
      where k.contype = 'p' and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name, a.attname as name
      from pg_attrdef d
      join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      join pg_class c on c.oid = d.adrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname <> 'information_schema' and n.nspname not like 'pg%'
    `,
    db.migrator`
      select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as labels
      from pg_type t
      join pg_namespace n on n.oid = t.typnamespace
      join pg_enum e on e.enumtypid = t.oid
      where n.nspname = 'app'
      group by t.typname
      order by t.typname
    `,
    // The §5.4 item 8 ledger shape: a BEFORE UPDATE OR DELETE deny trigger
    // whose function reads the rumaq.allow_mutation repair escape. Counted
    // per table (name-agnostic — the behavioural probe is the assertion).
    db.migrator`
      select n.nspname as schema, c.relname as table_name, count(*) as deny_triggers
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
      where t.tgisinternal = false
        and (t.tgtype & 2) <> 0 and (t.tgtype & 8) <> 0 and (t.tgtype & 16) <> 0
        and p.prosrc like '%rumaq.allow_mutation%'
        and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
      group by 1, 2
    `,
    db.migrator`
      select n.nspname as schema, c.relname as table_name,
             has_table_privilege('rumaq_app', c.oid, 'UPDATE') as can_update,
             has_table_privilege('rumaq_app', c.oid, 'DELETE') as can_delete
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname <> 'information_schema' and n.nspname not like 'pg%'
    `,
  ])
  return {
    tables: tables.map((row) => ({
      schema: String(row.schema),
      name: String(row.name),
      rls: Boolean(row.rls),
    })),
    columns: columns.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      name: String(row.name),
    })),
    policies: policies.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
    })),
    foreignKeys: foreignKeys.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      refSchema: String(row.ref_schema),
      refTable: String(row.ref_table),
      columns: (row.columns as string[]) ?? [],
    })),
    primaryKeys: primaryKeys.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      column: String(row.name),
    })),
    defaults: defaults.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      column: String(row.name),
    })),
    enums: enums.map((row) => ({
      name: String(row.name),
      labels: (row.labels as string[]) ?? [],
    })),
    triggers: triggers.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      denyTriggers: Number(row.deny_triggers),
    })),
    privileges: privileges.map((row) => ({
      schema: String(row.schema),
      table: String(row.table_name),
      canUpdate: Boolean(row.can_update),
      canDelete: Boolean(row.can_delete),
    })),
  }
}

function hasTenantColumn(catalog: Catalog, schema: string, table: string): boolean {
  return catalog.columns.some(
    (column) =>
      column.schema === schema &&
      column.table === table &&
      (column.name === 'household_id' || column.name === 'user_id')
  )
}

// The tables the tenancy rules govern: anything personal (schema private)
// outside the exempt three, plus any table anywhere that carries a tenant
// key column. `users` has no household_id or user_id column — its tenant
// key is its own id — and is caught by the schema rule alone.
function tenantTablesInScope(catalog: Catalog): string[] {
  const inScope: string[] = []
  for (const table of catalog.tables) {
    if (table.schema === 'private' && EXEMPT_TABLES.includes(table.name)) continue
    if (table.schema === 'private' || hasTenantColumn(catalog, table.schema, table.name)) {
      inScope.push(`${table.schema}.${table.name}`)
    }
  }
  return inScope
}

function findRlsViolations(catalog: Catalog): string[] {
  const violations: string[] = []
  const governed = new Set(tenantTablesInScope(catalog))
  for (const table of catalog.tables) {
    if (!governed.has(`${table.schema}.${table.name}`)) continue
    if (!table.rls) {
      violations.push(`${table.schema}.${table.name}: row level security is not enabled`)
    }
    const hasPolicy = catalog.policies.some(
      (policy) => policy.schema === table.schema && policy.table === table.name
    )
    if (!hasPolicy) {
      violations.push(`${table.schema}.${table.name}: no policy for rumaq_app`)
    }
  }
  return violations
}

function hasColumn(catalog: Catalog, schema: string, table: string, columnName: string): boolean {
  return catalog.columns.some(
    (column) => column.schema === schema && column.table === table && column.name === columnName
  )
}

// A foreign key between two tenant-scoped tables must include the matching
// tenant key (household_id or user_id): foreign-key checks bypass row
// security, so a single-column parent key would accept another tenant's parent.
function findCompositeFkViolations(catalog: Catalog): string[] {
  const violations: string[] = []
  for (const fk of catalog.foreignKeys) {
    const bothHousehold =
      hasColumn(catalog, fk.schema, fk.table, 'household_id') &&
      hasColumn(catalog, fk.refSchema, fk.refTable, 'household_id')
    if (bothHousehold) {
      if (!fk.columns.includes('household_id')) {
        violations.push(
          `${fk.schema}.${fk.table} → ${fk.refSchema}.${fk.refTable}: the foreign key omits household_id`
        )
      }
      continue
    }
    const bothUser =
      hasColumn(catalog, fk.schema, fk.table, 'user_id') &&
      hasColumn(catalog, fk.refSchema, fk.refTable, 'user_id')
    if (bothUser && !fk.columns.includes('user_id')) {
      violations.push(
        `${fk.schema}.${fk.table} → ${fk.refSchema}.${fk.refTable}: the foreign key omits user_id`
      )
    }
  }
  return violations
}

// Application-supplied ids: no primary key column carries a database
// default (§5.1 conventions).
function findPkDefaultViolations(catalog: Catalog): string[] {
  const violations: string[] = []
  const defaulted = new Set(catalog.defaults.map((d) => `${d.schema}.${d.table}.${d.column}`))
  for (const pk of catalog.primaryKeys) {
    if (pk.schema !== 'app' && pk.schema !== 'private') continue
    if (defaulted.has(`${pk.schema}.${pk.table}.${pk.column}`)) {
      violations.push(
        `${pk.schema}.${pk.table}.${pk.column}: the primary key has a database default`
      )
    }
  }
  return violations
}

function findEnumViolations(catalog: Catalog, kernel: KernelVocabularies): string[] {
  const violations: string[] = []
  const enums = new Map(catalog.enums.map((entry) => [entry.name, entry.labels]))
  for (const [name, vocabulary] of Object.entries(kernel)) {
    const labels = enums.get(name)
    if (!labels) {
      violations.push(`app.${name}: the kernel vocabulary has no enum in PostgreSQL`)
      continue
    }
    for (const option of vocabulary.options) {
      if (!labels.includes(option)) {
        violations.push(`app.${name}: missing the kernel option ${option}`)
      }
    }
    for (const label of labels) {
      if (!vocabulary.options.includes(label)) {
        violations.push(`app.${name}: no kernel option for ${label}`)
      }
    }
  }
  for (const [name, labels] of enums) {
    if (!(name in kernel)) {
      violations.push(`app.${name}: no kernel vocabulary (${labels.length} labels)`)
    }
  }
  return violations
}

// The §5.4 item 8 ledger lint (R7, widened by R8): every table on this
// list that exists in the catalog carries a BEFORE UPDATE OR DELETE deny
// trigger reading the rumaq.allow_mutation escape, and rumaq_app holds
// neither UPDATE nor DELETE on it. Entries are schema-qualified since R8:
// audit_events lives in private (the readonly role fails closed on
// private, decision 20), the rest in app. A table absent from the catalog
// is skipped.
const LEDGER_TABLES = [
  'app.ingest_requests',
  'app.run_events',
  'app.outbox_deliveries', // R7
  'app.source_state_events',
  'app.store_certifications',
  'app.review_decisions', // R8
  'app.publication_items',
  'app.publication_events',
  'app.campaign_pages',
  'private.audit_events',
  'app.prompt_versions', // P5-1
  'app.model_releases',
  'app.pipeline_releases',
  'app.raw_extractions',
  'app.provider_calls',
  'app.cost_ledger',
  'app.extraction_items',
  'app.review_time_entries',
  'app.identity_match_candidates',
  'app.taxonomy_versions',
  'app.categories',
  'app.extraction_item_canonicalizations',
  'app.scheduled_tick_events',
]

function findLedgerViolations(catalog: Catalog, tables: string[] = LEDGER_TABLES): string[] {
  const violations: string[] = []
  for (const qualified of tables) {
    const dot = qualified.indexOf('.')
    const schema = qualified.slice(0, dot)
    const name = qualified.slice(dot + 1)
    const table = catalog.tables.find((t) => t.schema === schema && t.name === name)
    if (table === undefined) {
      continue
    }
    const deny = catalog.triggers.some(
      (t) => t.schema === schema && t.table === name && t.denyTriggers > 0
    )
    if (!deny) {
      violations.push(
        `${qualified}: no BEFORE UPDATE OR DELETE deny trigger reading rumaq.allow_mutation`
      )
    }
    const privilege = catalog.privileges.find((p) => p.schema === schema && p.table === name)
    if (privilege?.canUpdate) {
      violations.push(`${qualified}: rumaq_app holds UPDATE on a ledger`)
    }
    if (privilege?.canDelete) {
      violations.push(`${qualified}: rumaq_app holds DELETE on a ledger`)
    }
  }
  return violations
}

describePg('the schema-shape catalog lint', () => {
  const db = () => pgDb()

  test('every non-exempt personal table has RLS enabled and a policy for rumaq_app', async () => {
    const catalog = await readCatalog(db())
    // Pinned as a containment, not an exact list: a future compliant
    // tenant table must not fail this test until someone hand-edits the
    // list — findRlsViolations still governs every table that lands in
    // scope (design §5.4 item 9: over the catalogs, not a hand-written
    // list).
    expect(tenantTablesInScope(catalog)).toEqual(
      expect.arrayContaining(['private.household_members', 'private.households', 'private.users'])
    )
    expect(findRlsViolations(catalog)).toEqual([])
  })

  test('every foreign key between two household-scoped tables includes household_id', async () => {
    const catalog = await readCatalog(db())
    expect(findCompositeFkViolations(catalog)).toEqual([])
  })

  test('no primary key has a database default', async () => {
    const catalog = await readCatalog(db())
    expect(findPkDefaultViolations(catalog)).toEqual([])
  })

  test('every enum in app equals a kernel schema', async () => {
    const catalog = await readCatalog(db())
    expect(findEnumViolations(catalog, vocabularies)).toEqual([])
  })

  test('every R7 and R8 ledger denies mutation: the deny trigger exists, the behavioural probe raises 42501, and rumaq_app holds no UPDATE or DELETE', async () => {
    const d = pgDb()
    const catalog = await readCatalog(d)
    expect(findLedgerViolations(catalog)).toEqual([])
    // The behavioural half: an UPDATE (which also covers the trigger — the
    // app role holds no UPDATE grant on a ledger, so the refusal precedes
    // it) and a DELETE as the app role both raise SQLSTATE 42501.
    const probes = [
      'update app.ingest_requests set response_status = response_status',
      'update app.run_events set event_type = event_type',
      'update app.outbox_deliveries set attempt_no = attempt_no',
      'update app.source_state_events set old_value = old_value',
      'update app.store_certifications set scope = scope',
      'update app.review_decisions set decision = decision',
      'update app.publication_items set action = action',
      'update app.publication_events set event_type = event_type',
      'update app.campaign_pages set page_no = page_no',
      'update private.audit_events set action = action',
      'update app.prompt_versions set version = version',
      'update app.model_releases set model = model',
      'update app.pipeline_releases set git_sha = git_sha',
      'update app.raw_extractions set parse_status = parse_status',
      'update app.provider_calls set status = status',
      'update app.cost_ledger set amount_usd = amount_usd',
      'update app.extraction_items set tile_no = tile_no',
      'update app.review_time_entries set duration_seconds = duration_seconds',
      'update app.identity_match_candidates set rank = rank',
      'update app.taxonomy_versions set bucket_count = bucket_count',
      'update app.categories set display_order = display_order',
      'update app.extraction_item_canonicalizations set canonical_name = canonical_name',
      'update app.scheduled_tick_events set status = status',
      'delete from app.ingest_requests',
      'delete from app.run_events',
      'delete from app.outbox_deliveries',
      'delete from app.source_state_events',
      'delete from app.store_certifications',
      'delete from app.review_decisions',
      'delete from app.publication_items',
      'delete from app.publication_events',
      'delete from app.campaign_pages',
      'delete from private.audit_events',
      'delete from app.prompt_versions',
      'delete from app.model_releases',
      'delete from app.pipeline_releases',
      'delete from app.raw_extractions',
      'delete from app.provider_calls',
      'delete from app.cost_ledger',
      'delete from app.extraction_items',
      'delete from app.review_time_entries',
      'delete from app.identity_match_candidates',
      'delete from app.taxonomy_versions',
      'delete from app.categories',
      'delete from app.extraction_item_canonicalizations',
      'delete from app.scheduled_tick_events',
    ] as const
    for (const probe of probes) {
      const error = await d.app.unsafe(probe).catch((e) => e)
      expect((error as { code?: string }).code).toBe('42501')
    }
  })

  test('the ledger lint fires on a synthetic bad pair', async () => {
    const d = db()
    // A migrator-created table in the ledger-list shape: no deny trigger,
    // and an UPDATE grant rumaq_app must never hold.
    await d.migrator.unsafe('create table app.shape_probe_ledger (id int primary key)')
    await d.migrator.unsafe('grant update on app.shape_probe_ledger to rumaq_app')
    try {
      const catalog = await readCatalog(d)
      const violations = findLedgerViolations(catalog, ['app.shape_probe_ledger'])
      expect(violations).toContain(
        'app.shape_probe_ledger: no BEFORE UPDATE OR DELETE deny trigger reading rumaq.allow_mutation'
      )
      expect(violations).toContain('app.shape_probe_ledger: rumaq_app holds UPDATE on a ledger')
      // The catalogue's real ledgers stay silent under the same list.
      expect(findLedgerViolations(catalog, ['app.shape_probe_ledger', 'app.run_events'])).toEqual([
        'app.shape_probe_ledger: no BEFORE UPDATE OR DELETE deny trigger reading rumaq.allow_mutation',
        'app.shape_probe_ledger: rumaq_app holds UPDATE on a ledger',
      ])
    } finally {
      // Dropped inline (the harness's afterAll runs first — the probe pair
      // comment above); the cloned database is discarded regardless.
      await d.migrator.unsafe('drop table if exists app.shape_probe_ledger cascade')
    }
  })

  test('the lint fires on a synthetic bad pair', async () => {
    const d = db()
    await d.migrator.unsafe(
      'create table private.shape_probe_parents (household_id uuid not null, id int primary key default 1)'
    )
    await d.migrator.unsafe(
      'create table private.shape_probe_children (household_id uuid not null, parent_id int not null references private.shape_probe_parents (id))'
    )
    const catalog = await readCatalog(d)
    const rls = findRlsViolations(catalog)
    expect(rls).toContain('private.shape_probe_parents: row level security is not enabled')
    expect(rls).toContain('private.shape_probe_parents: no policy for rumaq_app')
    expect(rls).toContain('private.shape_probe_children: row level security is not enabled')
    expect(rls).toContain('private.shape_probe_children: no policy for rumaq_app')
    expect(findCompositeFkViolations(catalog)).toContain(
      'private.shape_probe_children → private.shape_probe_parents: the foreign key omits household_id'
    )
    expect(findPkDefaultViolations(catalog)).toContain(
      'private.shape_probe_parents.id: the primary key has a database default'
    )
    // The harness's own afterAll runs first (bun declaration order) and
    // disposes the suite database, so an afterAll here could not reach a
    // live connection: the probe pair is dropped at the end of the probe
    // test instead, and the cloned database is discarded regardless.
    await d.migrator.unsafe('drop table if exists private.shape_probe_children cascade')
    await d.migrator.unsafe('drop table if exists private.shape_probe_parents cascade')
  })

  test('the composite-FK lint fires on a synthetic user-scoped bad pair', async () => {
    const d = db()
    await d.migrator.unsafe(
      'create table private.shape_probe_user_parents (user_id uuid not null, id int primary key)'
    )
    await d.migrator.unsafe(
      'create table private.shape_probe_user_children (user_id uuid not null, parent_id int not null references private.shape_probe_user_parents (id))'
    )
    try {
      const catalog = await readCatalog(d)
      expect(findCompositeFkViolations(catalog)).toContain(
        'private.shape_probe_user_children → private.shape_probe_user_parents: the foreign key omits user_id'
      )
    } finally {
      await d.migrator.unsafe('drop table if exists private.shape_probe_user_children cascade')
      await d.migrator.unsafe('drop table if exists private.shape_probe_user_parents cascade')
    }
  })

  test('Phase 4, Phase 9, Indomaret A1, and Alfamart B2 seeds install Alfamart, Hijrahfood Meatshop, Indomaret, and Superindo (manual_only, hidden, uncertified), unique store_code index, and are idempotent', async () => {
    const d = db()
    const retailers = await d.app`
      select id, slug, name from app.retailers order by slug`
    expect([...retailers]).toEqual([
      {
        id: '01930000-0000-7000-8000-000000000004',
        slug: 'alfamart',
        name: 'Alfamart',
      },
      {
        id: '01930000-0000-7000-8000-000000000002',
        slug: 'hijrah-meatshop',
        name: 'Hijrahfood Meatshop',
      },
      {
        id: '01930000-0000-7000-8000-000000000003',
        slug: 'indomaret',
        name: 'Indomaret',
      },
      {
        id: '01930000-0000-7000-8000-000000000001',
        slug: 'superindo',
        name: 'Superindo',
      },
    ])

    const regions = await d.app`
      select id, retailer_id, code, name from app.retailer_regions order by code`
    expect([...regions]).toEqual([
      {
        id: '01930000-0000-7000-8000-000000000102',
        retailer_id: '01930000-0000-7000-8000-000000000002',
        code: 'jabodetabek-bandung',
        name: 'Jabodetabek & Bandung',
      },
      {
        id: '01930000-0000-7000-8000-000000000101',
        retailer_id: '01930000-0000-7000-8000-000000000001',
        code: 'jabodetabek-palembang',
        name: 'Jabodetabek-Palembang',
      },
      {
        id: '01930000-0000-7000-8000-000000000104',
        retailer_id: '01930000-0000-7000-8000-000000000004',
        code: 'jawa',
        name: 'Pulau Jawa',
      },
      {
        id: '01930000-0000-7000-8000-000000000103',
        retailer_id: '01930000-0000-7000-8000-000000000003',
        code: 'jawa-bali-lombok',
        name: 'Jawa, Bali & Lombok',
      },
    ])

    const sources = await d.app`
      select id, retailer_id, region_id, store_code, name, plugin_slug,
             run_mode::text as run_mode, public_visibility, certification_state
      from app.store_sources order by store_code`
    expect([...sources]).toEqual([
      {
        id: '01930000-0000-7000-8000-000000000204',
        retailer_id: '01930000-0000-7000-8000-000000000004',
        region_id: '01930000-0000-7000-8000-000000000104',
        store_code: 'alfamart-jawa',
        name: 'Alfamart (Pulau Jawa)',
        plugin_slug: 'instagram-promo',
        run_mode: 'manual_only',
        public_visibility: 'hidden',
        certification_state: 'uncertified',
      },
      {
        id: '01930000-0000-7000-8000-000000000202',
        retailer_id: '01930000-0000-7000-8000-000000000002',
        region_id: '01930000-0000-7000-8000-000000000102',
        store_code: 'hijrah-meatshop-jabodetabek-bandung',
        name: 'Hijrahfood Meatshop (Jabodetabek & Bandung)',
        plugin_slug: 'instagram-promo',
        run_mode: 'manual_only',
        public_visibility: 'hidden',
        certification_state: 'uncertified',
      },
      {
        id: '01930000-0000-7000-8000-000000000203',
        retailer_id: '01930000-0000-7000-8000-000000000003',
        region_id: '01930000-0000-7000-8000-000000000103',
        store_code: 'indomaret-jawa-bali-lombok',
        name: 'Indomaret (Jawa, Bali & Lombok)',
        plugin_slug: 'indomaret',
        run_mode: 'manual_only',
        public_visibility: 'hidden',
        certification_state: 'uncertified',
      },
      {
        id: '01930000-0000-7000-8000-000000000201',
        retailer_id: '01930000-0000-7000-8000-000000000001',
        region_id: '01930000-0000-7000-8000-000000000101',
        store_code: 'superindo-jabodetabek-palembang',
        name: 'Superindo (Jabodetabek-Palembang)',
        plugin_slug: 'superindo',
        run_mode: 'manual_only',
        public_visibility: 'hidden',
        certification_state: 'uncertified',
      },
    ])

    const indexes = await d.app`
      select indexname, indexdef
      from pg_indexes
      where schemaname = 'app'
        and tablename = 'store_sources'
        and indexname = 'store_sources_store_code_uidx'`
    expect(indexes.length).toBe(1)
    expect((indexes[0] as { indexdef: string }).indexdef).toContain('UNIQUE INDEX')

    // Re-running all seed statements (including the actual P9-1, Indomaret A1, and Alfamart B2 migration SQL) is a clean no-op.
    await d.migrator.unsafe(`
      insert into app.retailers (id, slug, name)
      values ('01930000-0000-7000-8000-000000000001'::uuid, 'superindo', 'Superindo')
      on conflict do nothing;
      insert into app.retailer_regions (id, retailer_id, code, name)
      values (
        '01930000-0000-7000-8000-000000000101'::uuid,
        '01930000-0000-7000-8000-000000000001'::uuid,
        'jabodetabek-palembang',
        'Jabodetabek-Palembang'
      )
      on conflict do nothing;
      insert into app.store_sources (
        id, retailer_id, region_id, store_code, name, plugin_slug,
        run_mode, public_visibility, certification_state
      )
      values (
        '01930000-0000-7000-8000-000000000201'::uuid,
        '01930000-0000-7000-8000-000000000001'::uuid,
        '01930000-0000-7000-8000-000000000101'::uuid,
        'superindo-jabodetabek-palembang',
        'Superindo (Jabodetabek-Palembang)',
        'superindo',
        'manual_only'::app.source_mode,
        'hidden',
        'uncertified'
      )
      on conflict do nothing;
    `)
    const hijrahMigrationSql = readFileSync(
      resolve(import.meta.dir, '../migrations/20261227001601_phase9_hijrah_meatshop_source.sql'),
      'utf8'
    )
    await d.migrator.unsafe(hijrahMigrationSql)
    const indomaretMigrationSql = readFileSync(
      resolve(
        import.meta.dir,
        '../migrations/20270102002301_indomaret_jawa_bali_lombok_source.sql'
      ),
      'utf8'
    )
    await d.migrator.unsafe(indomaretMigrationSql)
    const alfamartMigrationSql = readFileSync(
      resolve(import.meta.dir, '../migrations/20270102002401_alfamart_jawa_source.sql'),
      'utf8'
    )
    await d.migrator.unsafe(alfamartMigrationSql)
    const [counts] = await d.app`
      select
        (select count(*)::int from app.retailers) as retailers,
        (select count(*)::int from app.retailer_regions) as regions,
        (select count(*)::int from app.store_sources) as sources`
    expect(counts).toEqual({ retailers: 4, regions: 4, sources: 4 })
  })

  test('Phase 5 sealed taxonomy v0.4 matches canonical SHA-256 across all 49 buckets', async () => {
    const d = db()
    const [taxo] = await d.app`
      select version, encode(sha256, 'hex') as sha256_hex, bucket_count
      from app.taxonomy_versions
      where version = 'v0.4'`
    expect(taxo).toEqual({
      version: 'v0.4',
      sha256_hex: '169d36eef7f2070a86f6bff2dcdcbf020dc6eb630d56045c517fb7b438d5c64b',
      bucket_count: 49,
    })

    const rows = await d.readonly`
      select slug, criteria, display_order
      from app.categories
      where taxonomy_version = 'v0.4'
      order by display_order asc`
    expect(rows.length).toBe(49)

    const criteria: Record<string, string> = {}
    for (const row of rows) {
      const r = row as { slug: string; criteria: string; display_order: number }
      criteria[r.slug] = r.criteria
    }
    const question = {
      kategori: {
        type: 'choice',
        instructions:
          'Klasifikasikan nama produk berikut ke dalam tepat satu kategori dari daftar. Jawab dengan slug kategori.',
        criteria,
      },
    }
    const computed = createHash('sha256').update(JSON.stringify(question)).digest('hex')
    expect(computed).toBe('169d36eef7f2070a86f6bff2dcdcbf020dc6eb630d56045c517fb7b438d5c64b')
  })

  test('Phase 5 constraints and guards enforce product FK, alias revocation, suggestion confidence, bbox bounds, and image candidate rules', async () => {
    const d = db()
    const productId = '01930000-0000-7000-8000-000000001001'
    const actorId = '01930000-0000-7000-8000-000000001002'
    const shaHex = 'aa'.repeat(32)
    const now = new Date()

    await d.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values (
        ${Buffer.from(shaHex, 'hex')}::bytea,
        1024,
        'image/webp',
        'product_image',
        'public',
        'https://example.test/product.webp',
        'fixture',
        ${now}::timestamptz,
        ${now}::timestamptz
      )
      on conflict do nothing`

    // Invalid category_slug fails composite FK (23503).
    const badCatErr = await d.app`
      insert into app.products (id, name, normalized_name, category_slug)
      values (${productId}::uuid, 'Susu', 'susu', 'not-a-bucket')`.catch((e) => e)
    expect((badCatErr as { code?: string }).code).toBe('23503')

    // Valid product with v0.4 category, image, and approval pins evidence and freezes approval.
    await d.app`
      insert into app.products (
        id, name, brand, normalized_name, normalized_brand,
        size_value, size_unit, pack_count, category_slug,
        image_sha256, image_kind, approved_by, approved_at
      ) values (
        ${productId}::uuid, 'Susu UHT', 'Ultra', 'susu uht', 'ultra',
        1000, 'ml', 1, 'susu-uht',
        ${Buffer.from(shaHex, 'hex')}::bytea, 'exact_packshot',
        ${actorId}::uuid, ${now}::timestamptz
      )`

    const productPins = await d.app`
      select owner_type, owner_id from app.evidence_pins
      where owner_type = 'product' and owner_id = ${productId}::uuid`
    expect(productPins.length).toBe(1)

    const reapproveErr = await d.app`
      update app.products set approved_by = ${'01930000-0000-7000-8000-000000001099'}::uuid
      where id = ${productId}::uuid`.catch((e) => e)
    expect((reapproveErr as { code?: string }).code).toBe('42501')

    // Product alias: active uniqueness + single-revocation guard + re-insert after revoke.
    const alias1 = '01930000-0000-7000-8000-000000001011'
    const alias2 = '01930000-0000-7000-8000-000000001012'
    const alias3 = '01930000-0000-7000-8000-000000001013'
    await d.app`
      insert into app.product_aliases (
        id, product_id, raw_alias, normalized_alias, size_value, size_unit, approved_by
      ) values (
        ${alias1}::uuid, ${productId}::uuid, 'Ultra Milk 1L', 'ultra milk 1l', 1000, 'ml', ${actorId}::uuid
      )`
    const dupAliasErr = await d.app`
      insert into app.product_aliases (
        id, product_id, raw_alias, normalized_alias, size_value, size_unit, approved_by
      ) values (
        ${alias2}::uuid, ${productId}::uuid, 'Ultra Milk 1L', 'ultra milk 1l', 1000, 'ml', ${actorId}::uuid
      )`.catch((e) => e)
    expect((dupAliasErr as { code?: string }).code).toBe('23505')

    await d.app`
      update app.product_aliases
      set revoked_at = ${now}::timestamptz, revoked_by = ${actorId}::uuid
      where id = ${alias1}::uuid`
    const unrevokeErr = await d.app`
      update app.product_aliases
      set revoked_at = null, revoked_by = null
      where id = ${alias1}::uuid`.catch((e) => e)
    expect((unrevokeErr as { code?: string }).code).toBe('42501')

    // Re-inserting active tuple after revocation succeeds.
    await d.app`
      insert into app.product_aliases (
        id, product_id, raw_alias, normalized_alias, size_value, size_unit, approved_by
      ) values (
        ${alias3}::uuid, ${productId}::uuid, 'Ultra Milk 1L', 'ultra milk 1l', 1000, 'ml', ${actorId}::uuid
      )`

    // Category suggestion generated low_confidence + one per (product_id, taxonomy_version).
    const sug1 = '01930000-0000-7000-8000-000000001021'
    const sug2 = '01930000-0000-7000-8000-000000001022'
    await d.app`
      insert into app.category_suggestions (
        id, product_id, taxonomy_version, suggested_slug, confidence
      ) values (
        ${sug1}::uuid, ${productId}::uuid, 'v0.4', 'susu-uht', 0.7999
      )`
    const [sugRow] = await d.app`
      select low_confidence from app.category_suggestions where id = ${sug1}::uuid`
    expect((sugRow as { low_confidence: boolean }).low_confidence).toBe(true)

    const dupSugErr = await d.app`
      insert into app.category_suggestions (
        id, product_id, taxonomy_version, suggested_slug, confidence
      ) values (
        ${sug2}::uuid, ${productId}::uuid, 'v0.4', 'susu-uht', 0.9000
      )`.catch((e) => e)
    expect((dupSugErr as { code?: string }).code).toBe('23505')

    await d.app`
      update app.category_suggestions
      set status = 'accepted', decided_by = ${actorId}::uuid, decided_at = ${now}::timestamptz
      where id = ${sug1}::uuid`
    const flipSugErr = await d.app`
      update app.category_suggestions
      set status = 'rejected'
      where id = ${sug1}::uuid`.catch((e) => e)
    expect((flipSugErr as { code?: string }).code).toBe('42501')

    // Product image candidate XOR check + decision immutability.
    const candBad = '01930000-0000-7000-8000-000000001031'
    const candGood = '01930000-0000-7000-8000-000000001032'
    const xorErr = await d.app`
      insert into app.product_image_candidates (
        id, target_type, product_id, extraction_item_id, sha256,
        source, source_url, attribution, brand_match_status, image_kind, width, height
      ) values (
        ${candBad}::uuid, 'product', null, null, ${Buffer.from(shaHex, 'hex')}::bytea,
        'open_food_facts', 'https://example.test/off.jpg', 'OFF', 'matched', 'exact_packshot', 400, 400
      )`.catch((e) => e)
    expect((xorErr as { code?: string }).code).toBe('23514')

    await d.app`
      insert into app.product_image_candidates (
        id, target_type, product_id, sha256,
        source, source_url, attribution, source_brand, brand_match_status, image_kind, width, height
      ) values (
        ${candGood}::uuid, 'product', ${productId}::uuid, ${Buffer.from(shaHex, 'hex')}::bytea,
        'open_food_facts', 'https://example.test/off.jpg', 'OFF', 'Ultra', 'matched', 'exact_packshot', 400, 400
      )`
    await d.app`
      update app.product_image_candidates
      set status = 'selected', decided_by = ${actorId}::uuid, decided_at = ${now}::timestamptz
      where id = ${candGood}::uuid`
    const flipCandErr = await d.app`
      update app.product_image_candidates set status = 'rejected' where id = ${candGood}::uuid`.catch(
      (e) => e
    )
    expect((flipCandErr as { code?: string }).code).toBe('42501')

    // raw_extractions pins raw_response_sha256, source_tiles enforces bbox [0,1] bounds,
    // offer_versions freezes promo columns past pending_review, and app.offers denies mutation.
    const rawShaHex = 'bb'.repeat(32)
    await d.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values (
        ${Buffer.from(rawShaHex, 'hex')}::bytea,
        512,
        'application/json',
        'raw_extraction',
        'private',
        null,
        null,
        ${now}::timestamptz,
        ${now}::timestamptz
      )
      on conflict do nothing`

    const runId = '01930000-0000-7000-8000-000000001041'
    const promptId = '01930000-0000-7000-8000-000000001042'
    const modelId = '01930000-0000-7000-8000-000000001043'
    const relId = '01930000-0000-7000-8000-000000001044'
    const campId = '01930000-0000-7000-8000-000000001045'
    const revId = '01930000-0000-7000-8000-000000001046'
    const pageId = '01930000-0000-7000-8000-000000001047'
    const tileId = '01930000-0000-7000-8000-000000001048'
    const rawExtId = '01930000-0000-7000-8000-000000001049'
    const offerId = '01930000-0000-7000-8000-000000001050'
    const ovId = '01930000-0000-7000-8000-000000001051'

    await d.app`
      insert into app.pipeline_runs (id, command_kind, status, pipeline_release_ref, config)
      values (${runId}::uuid, 'extract', 'queued', 'v2.0.0-test', '{}'::jsonb)`
    await d.app`
      insert into app.prompt_versions (id, prompt_key, version, sha256, schema_version, schema_sha256)
      values (
        ${promptId}::uuid, 'ocr_superindo', 'v1',
        ${Buffer.from('cc'.repeat(32), 'hex')}::bytea, 'v1',
        ${Buffer.from('dd'.repeat(32), 'hex')}::bytea
      )`
    await d.app`
      insert into app.model_releases (id, provider, model, thinking_level, pricing_version)
      values (${modelId}::uuid, 'google-ai-studio', 'gemini-4-hydrogen', 'high', '2026-12-10')`
    await d.app`
      insert into app.pipeline_releases (id, release_ref, git_sha)
      values (${relId}::uuid, 'v2.0.0-test', 'deadbeef')`
    await d.app`
      insert into app.campaigns (id, store_source_id, source_campaign_ref)
      values (${campId}::uuid, '01930000-0000-7000-8000-000000000201'::uuid, 'p5-shape-camp')`
    await d.app`
      insert into app.campaign_revisions (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages)
      values (${revId}::uuid, ${campId}::uuid, 1, '{}'::jsonb, 'capturing', 1)`
    await d.app`
      insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
      values (${pageId}::uuid, ${revId}::uuid, 1, ${Buffer.from(shaHex, 'hex')}::bytea)`

    // Invalid evidence_bbox (x1 >= x2) fails CHECK 23514.
    const badBboxErr = await d.app`
      insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, evidence_bbox)
      values (${tileId}::uuid, ${revId}::uuid, ${pageId}::uuid, 1, array[0.5, 0.1, 0.4, 0.9]::real[])`.catch(
      (e) => e
    )
    expect((badBboxErr as { code?: string }).code).toBe('23514')

    await d.app`
      insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, reason_code, evidence_bbox)
      values (${tileId}::uuid, ${revId}::uuid, ${pageId}::uuid, 1, null, array[0.1, 0.2, 0.8, 0.9]::real[])`

    await d.app`
      insert into app.raw_extractions (
        id, campaign_page_id, revision_id, run_id,
        prompt_version_id, model_release_id, pipeline_release_id,
        raw_response_sha256, parse_status
      ) values (
        ${rawExtId}::uuid, ${pageId}::uuid, ${revId}::uuid, ${runId}::uuid,
        ${promptId}::uuid, ${modelId}::uuid, ${relId}::uuid,
        ${Buffer.from(rawShaHex, 'hex')}::bytea, 'parsed'
      )`
    const rawPins = await d.app`
      select owner_type, owner_id from app.evidence_pins
      where owner_type = 'raw_extraction' and owner_id = ${rawExtId}::uuid`
    expect(rawPins.length).toBe(1)

    await d.app`
      insert into app.offers (id, source_tile_id, source_line)
      values (${offerId}::uuid, ${tileId}::uuid, 1)`
    const offerUpdateErr = await d.app`
      update app.offers set source_line = 2 where id = ${offerId}::uuid`.catch((e) => e)
    expect((offerUpdateErr as { code?: string }).code).toBe('42501')
    const offerDeleteErr = await d.app`
      delete from app.offers where id = ${offerId}::uuid`.catch((e) => e)
    expect((offerDeleteErr as { code?: string }).code).toBe('42501')

    await d.app`
      insert into app.offer_versions (
        id, offer_id, offer_seq, campaign_revision_id, product_id, state,
        valid_during, promo_labels, multi_buy, payment_or_channel_condition,
        regional_note, quantity_limit_detail
      ) values (
        ${ovId}::uuid, ${offerId}::uuid, 1, ${revId}::uuid, ${productId}::uuid, 'pending_review',
        daterange('2026-12-01', '2026-12-15', '[)'),
        array['Hemat Minggu Ini']::text[],
        '{"quantity":2,"basis":"total","amountIdr":25000,"literalText":"Beli 2 Rp 25.000"}'::jsonb,
        'Member My Super Indo',
        'Jabodetabek',
        '{"maxQty":4,"unit":"pcs","scope":"per_day","literalText":"Maks 4 pcs/hari"}'::jsonb
      )`
    await d.app`
      insert into app.offer_version_prices (offer_version_id, basis, amount, per_unit_basis)
      values (${ovId}::uuid, 'shelf', 12500, '100g')`
    await d.app`
      insert into app.offer_version_regions (offer_version_id, retailer_region_id)
      values (${ovId}::uuid, '01930000-0000-7000-8000-000000000101'::uuid)`
    await d.app`
      insert into app.offer_version_evidence (offer_version_id, sha256)
      values (${ovId}::uuid, ${Buffer.from(shaHex, 'hex')}::bytea)`
    await d.app`
      update app.offer_versions
      set state = 'accepted', decided_by = ${actorId}::uuid, decided_at = ${now}::timestamptz
      where id = ${ovId}::uuid`

    const promoFreezeErr = await d.app`
      update app.offer_versions set promo_labels = array['Tampered']::text[]
      where id = ${ovId}::uuid`.catch((e) => e)
    expect((promoFreezeErr as { code?: string }).code).toBe('42501')
  })

  test('Canonicalization migration enforces provider_calls capabilities, canonicalizations ledger checks/immutability, match_stage uniqueness, and category input_modality immutability', async () => {
    const d = db()
    const now = new Date()
    const shaHex = 'cc'.repeat(32)
    const rawShaHex = 'dd'.repeat(32)

    const prodId = '01930000-0000-7000-8000-000000002001'
    const runId = '01930000-0000-7000-8000-000000002002'
    const promptId = '01930000-0000-7000-8000-000000002003'
    const modelId = '01930000-0000-7000-8000-000000002004'
    const relId = '01930000-0000-7000-8000-000000002005'
    const campId = '01930000-0000-7000-8000-000000002006'
    const revId = '01930000-0000-7000-8000-000000002007'
    const pageId = '01930000-0000-7000-8000-000000002008'
    const rawExtId = '01930000-0000-7000-8000-000000002009'
    const itemId = '01930000-0000-7000-8000-000000002010'
    const pcCanonId = '01930000-0000-7000-8000-000000002011'
    const pcMultiId = '01930000-0000-7000-8000-000000002012'
    const pcBadId = '01930000-0000-7000-8000-000000002013'
    const canonId = '01930000-0000-7000-8000-000000002014'
    const canonBadId = '01930000-0000-7000-8000-000000002015'
    const imcRawId = '01930000-0000-7000-8000-000000002016'
    const imcCanonId = '01930000-0000-7000-8000-000000002017'
    const imcDupId = '01930000-0000-7000-8000-000000002018'
    const catSugId = '01930000-0000-7000-8000-000000002019'

    await d.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values
        (${Buffer.from(shaHex, 'hex')}::bytea, 1024, 'image/jpeg', 'brochure_page', 'public', 'https://example.test/p.jpg', 'fixture', ${now}::timestamptz, ${now}::timestamptz),
        (${Buffer.from(rawShaHex, 'hex')}::bytea, 512, 'application/json', 'raw_extraction', 'private', null, null, ${now}::timestamptz, ${now}::timestamptz)
      on conflict do nothing`

    await d.app`
      insert into app.products (id, name, brand, normalized_name, normalized_brand, size_value, size_unit, pack_count, category_slug)
      values (${prodId}::uuid, 'Pants Boy & Girl', 'MamyPoko', 'pants boy & girl', 'mamypoko', 52, 'pcs', 1, 'popok-perlengkapan-bayi')`
    await d.app`
      insert into app.pipeline_runs (id, command_kind, status, pipeline_release_ref, config)
      values (${runId}::uuid, 'extract', 'queued', 'v2.0.0-canon-test', '{}'::jsonb)`
    await d.app`
      insert into app.prompt_versions (id, prompt_key, version, sha256, schema_version, schema_sha256)
      values (${promptId}::uuid, 'sku_canonicalize', 'v1', ${Buffer.from('ee'.repeat(32), 'hex')}::bytea, 'sku-canonicalize-v1', ${Buffer.from('ff'.repeat(32), 'hex')}::bytea)`
    await d.app`
      insert into app.model_releases (id, provider, model, thinking_level, pricing_version)
      values (${modelId}::uuid, 'google-ai-studio', 'gemini-4-hydrogen', 'low', '2026-12-10')`
    await d.app`
      insert into app.pipeline_releases (id, release_ref, git_sha)
      values (${relId}::uuid, 'v2.0.0-canon-test', 'cafebabe')`
    await d.app`
      insert into app.campaigns (id, store_source_id, source_campaign_ref)
      values (${campId}::uuid, '01930000-0000-7000-8000-000000000201'::uuid, 'canon-shape-camp')`
    await d.app`
      insert into app.campaign_revisions (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages)
      values (${revId}::uuid, ${campId}::uuid, 1, '{}'::jsonb, 'capturing', 1)`
    await d.app`
      insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
      values (${pageId}::uuid, ${revId}::uuid, 1, ${Buffer.from(shaHex, 'hex')}::bytea)`
    await d.app`
      insert into app.raw_extractions (
        id, campaign_page_id, revision_id, run_id,
        prompt_version_id, model_release_id, pipeline_release_id,
        raw_response_sha256, parse_status
      ) values (
        ${rawExtId}::uuid, ${pageId}::uuid, ${revId}::uuid, ${runId}::uuid,
        ${promptId}::uuid, ${modelId}::uuid, ${relId}::uuid,
        ${Buffer.from(rawShaHex, 'hex')}::bytea, 'parsed'
      )`
    await d.app`
      insert into app.extraction_items (
        id, raw_extraction_id, campaign_page_id, tile_no,
        raw_name, normalized_name, expected_disposition, identity_disposition, payload_json
      ) values (
        ${itemId}::uuid, ${rawExtId}::uuid, ${pageId}::uuid, 1,
        'MAMY POKO PANTS L52', 'mamy poko pants l52', 'accepted', 'new_product_requires_approval', '{}'::jsonb
      )`

    // 1. provider_calls accepts canonicalize_sku and categorize_decision_multimodal, rejects unknown capability.
    await d.app`
      insert into app.provider_calls (id, run_id, capability, model_release_id, status, pricing_version)
      values
        (${pcCanonId}::uuid, ${runId}::uuid, 'canonicalize_sku', ${modelId}::uuid, 'succeeded', '2026-12-10'),
        (${pcMultiId}::uuid, ${runId}::uuid, 'categorize_decision_multimodal', ${modelId}::uuid, 'succeeded', '2026-12-10')`
    const badCapErr = await d.app`
      insert into app.provider_calls (id, run_id, capability, model_release_id, status, pricing_version)
      values (${pcBadId}::uuid, ${runId}::uuid, 'bogus_capability', ${modelId}::uuid, 'succeeded', '2026-12-10')`.catch(
      (e) => e
    )
    expect((badCapErr as { code?: string }).code).toBe('23514')

    // 2. extraction_item_canonicalizations constraints & append-only immutability.
    const pairMismatchErr = await d.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_name, size_value, size_unit
      ) values (
        ${canonBadId}::uuid, ${itemId}::uuid, ${pcCanonId}::uuid, ${promptId}::uuid,
        'Pants Boy & Girl', 52, null
      )`.catch((e) => e)
    expect((pairMismatchErr as { code?: string }).code).toBe('23514')

    const badPackCountErr = await d.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_name, pack_count
      ) values (
        ${canonBadId}::uuid, ${itemId}::uuid, ${pcCanonId}::uuid, ${promptId}::uuid,
        'Pants Boy & Girl', 0
      )`.catch((e) => e)
    expect((badPackCountErr as { code?: string }).code).toBe('23514')

    const badSplitTypeErr = await d.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_name, suggested_split_skus
      ) values (
        ${canonBadId}::uuid, ${itemId}::uuid, ${pcCanonId}::uuid, ${promptId}::uuid,
        'Pants Boy & Girl', '{}'::jsonb
      )`.catch((e) => e)
    expect((badSplitTypeErr as { code?: string }).code).toBe('23514')

    const blankNameErr = await d.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_name
      ) values (
        ${canonBadId}::uuid, ${itemId}::uuid, ${pcCanonId}::uuid, ${promptId}::uuid,
        '   '
      )`.catch((e) => e)
    expect((blankNameErr as { code?: string }).code).toBe('23514')

    await d.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_brand, canonical_name, canonical_variant,
        size_value, size_unit, pack_count, size_label, pack_label, form,
        is_multi_size_bundle, suggested_split_skus, notes
      ) values (
        ${canonId}::uuid, ${itemId}::uuid, ${pcCanonId}::uuid, ${promptId}::uuid,
        'MamyPoko', 'Pants Boy & Girl', 'L',
        52, 'pcs', 1, '52 pcs', 'Bag', 'Celana',
        false, '[]'::jsonb, null
      )`

    const canonUpdateErr = await d.app`
      update app.extraction_item_canonicalizations set canonical_name = 'Tampered' where id = ${canonId}::uuid`.catch(
      (e) => e
    )
    expect((canonUpdateErr as { code?: string }).code).toBe('42501')

    const canonDeleteErr = await d.app`
      delete from app.extraction_item_canonicalizations where id = ${canonId}::uuid`.catch((e) => e)
    expect((canonDeleteErr as { code?: string }).code).toBe('42501')

    // 3. identity_match_candidates.match_stage allows both 'raw_ocr' and 'canonicalized' for same product & rank.
    await d.app`
      insert into app.identity_match_candidates (
        id, extraction_item_id, candidate_product_id, rank, trgm_similarity, blocking_passed
      ) values (
        ${imcRawId}::uuid, ${itemId}::uuid, ${prodId}::uuid, 1, 0.45, true
      )`
    await d.app`
      insert into app.identity_match_candidates (
        id, extraction_item_id, match_stage, candidate_product_id, rank, trgm_similarity, blocking_passed
      ) values (
        ${imcCanonId}::uuid, ${itemId}::uuid, 'canonicalized', ${prodId}::uuid, 1, 0.96, true
      )`
    const stageRows = await d.readonly`
      select match_stage, trgm_similarity from app.identity_match_candidates
      where extraction_item_id = ${itemId}::uuid
      order by match_stage asc`
    expect(stageRows.map((r) => (r as { match_stage: string }).match_stage)).toEqual([
      'canonicalized',
      'raw_ocr',
    ])

    const dupStageErr = await d.app`
      insert into app.identity_match_candidates (
        id, extraction_item_id, match_stage, candidate_product_id, rank, trgm_similarity, blocking_passed
      ) values (
        ${imcDupId}::uuid, ${itemId}::uuid, 'canonicalized', ${prodId}::uuid, 2, 0.91, true
      )`.catch((e) => e)
    expect((dupStageErr as { code?: string }).code).toBe('23505')

    const badStageErr = await d.app`
      insert into app.identity_match_candidates (
        id, extraction_item_id, match_stage, candidate_product_id, rank, trgm_similarity, blocking_passed
      ) values (
        ${imcDupId}::uuid, ${itemId}::uuid, 'manual', ${prodId}::uuid, 2, 0.91, true
      )`.catch((e) => e)
    expect((badStageErr as { code?: string }).code).toBe('23514')

    // 4. category_suggestions.input_modality accepts 'text_and_crop', rejects bogus values, and is immutable.
    await d.app`
      insert into app.category_suggestions (
        id, extraction_item_id, taxonomy_version, suggested_slug, confidence, input_modality, provider_call_id
      ) values (
        ${catSugId}::uuid, ${itemId}::uuid, 'v0.4', 'popok-perlengkapan-bayi', 0.9300, 'text_and_crop', ${pcMultiId}::uuid
      )`
    const badModalityErr = await d.app`
      insert into app.category_suggestions (
        id, extraction_item_id, taxonomy_version, suggested_slug, confidence, input_modality
      ) values (
        '01930000-0000-7000-8000-000000002020'::uuid, ${itemId}::uuid, 'v0.4', 'popok-perlengkapan-bayi', 0.9100, 'audio'
      )`.catch((e) => e)
    expect((badModalityErr as { code?: string }).code).toBe('23514')

    const mutateModalityErr = await d.app`
      update app.category_suggestions set input_modality = 'text_only' where id = ${catSugId}::uuid`.catch(
      (e) => e
    )
    expect((mutateModalityErr as { code?: string }).code).toBe('42501')
  })

  test('Evidence tiles migration (#1020): tile_sha256 FK/check, source_tile pin trigger, and complete-freeze tile binding allowance', async () => {
    const d = db()
    const now = new Date()
    const pageShaHex = 'a1'.repeat(32)
    const tileSha1Hex = 'b2'.repeat(32)
    const tileSha2Hex = 'c3'.repeat(32)
    const campId = '01930000-0000-7000-8000-000000003001'
    const revId = '01930000-0000-7000-8000-000000003002'
    const pageId = '01930000-0000-7000-8000-000000003003'
    const tileId = '01930000-0000-7000-8000-000000003004'
    const completeCampId = '01930000-0000-7000-8000-000000003005'
    const completeRevId = '01930000-0000-7000-8000-000000003006'
    const completePageId = '01930000-0000-7000-8000-000000003007'
    const completeTileId = '01930000-0000-7000-8000-000000003008'

    await d.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values
        (${Buffer.from(pageShaHex, 'hex')}::bytea, 1024::bigint, 'image/webp', 'brochure_page', 'public', 'https://example.test/page.webp', 'fixture', ${now}::timestamptz, ${now}::timestamptz),
        (${Buffer.from(tileSha1Hex, 'hex')}::bytea, 512::bigint, 'image/webp', 'evidence_tile', 'public', 'https://example.test/page.webp', 'fixture', ${now}::timestamptz, ${now}::timestamptz),
        (${Buffer.from(tileSha2Hex, 'hex')}::bytea, 513::bigint, 'image/webp', 'evidence_tile', 'public', 'https://example.test/page.webp', 'fixture', ${now}::timestamptz, ${now}::timestamptz)`

    await d.app`
      insert into app.campaigns (id, store_source_id, source_campaign_ref)
      values (${campId}::uuid, '01930000-0000-7000-8000-000000000201'::uuid, 'p5-evidence-tiles-camp')`
    await d.app`
      insert into app.campaign_revisions (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages)
      values (${revId}::uuid, ${campId}::uuid, 1, '{}'::jsonb, 'capturing', 1)`
    await d.app`
      insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
      values (${pageId}::uuid, ${revId}::uuid, 1, ${Buffer.from(pageShaHex, 'hex')}::bytea)`

    // Inserting a bound tile pins its asset as owner_type='source_tile'.
    await d.app`
      insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, disposition, evidence_bbox, tile_sha256)
      values (${tileId}::uuid, ${revId}::uuid, ${pageId}::uuid, 1, 'accepted', array[0.1, 0.2, 0.8, 0.9]::real[], ${Buffer.from(tileSha1Hex, 'hex')}::bytea)`
    const firstPins = await d.app`
      select encode(sha256, 'hex') as sha, owner_type, owner_id::text as owner_id
      from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${tileId}::uuid`
    expect(
      firstPins.map((row) => ({
        sha: (row as { sha: string }).sha,
        owner_type: (row as { owner_type: string }).owner_type,
        owner_id: (row as { owner_id: string }).owner_id,
      }))
    ).toEqual([{ sha: tileSha1Hex, owner_type: 'source_tile', owner_id: tileId }])

    // 31-byte sha fails the length CHECK (23514); an unknown asset fails the FK (23503).
    const badLenErr = await d.app`
      update app.source_tiles set tile_sha256 = ${Buffer.alloc(31, 0xaa)}::bytea
      where id = ${tileId}::uuid`.catch((e) => e)
    expect((badLenErr as { code?: string }).code).toBe('23514')
    const badFkErr = await d.app`
      update app.source_tiles set tile_sha256 = ${Buffer.from('d4'.repeat(32), 'hex')}::bytea
      where id = ${tileId}::uuid`.catch((e) => e)
    expect((badFkErr as { code?: string }).code).toBe('23503')

    // Replacing the binding inserts a second logical pin and keeps the historical one;
    // clearing the binding leaves both pins in place.
    await d.app`
      update app.source_tiles set tile_sha256 = ${Buffer.from(tileSha2Hex, 'hex')}::bytea
      where id = ${tileId}::uuid`
    await d.app`
      update app.source_tiles set tile_sha256 = null where id = ${tileId}::uuid`
    const pinsAfter = await d.app`
      select encode(sha256, 'hex') as sha from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${tileId}::uuid
      order by sha asc`
    expect(pinsAfter.map((row) => (row as { sha: string }).sha)).toEqual([tileSha1Hex, tileSha2Hex])

    // Complete-revision freeze: reviewed fields stay frozen, while the derived
    // tile_sha256 binding remains updatable for backfill on published revisions.
    await d.app`
      insert into app.campaigns (id, store_source_id, source_campaign_ref)
      values (${completeCampId}::uuid, '01930000-0000-7000-8000-000000000201'::uuid, 'p5-evidence-tiles-complete-camp')`
    await d.app`
      insert into app.campaign_revisions
        (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages, discovered_tiles)
      values (${completeRevId}::uuid, ${completeCampId}::uuid, 1, '{}'::jsonb, 'capturing', 1, 1)`
    await d.app`
      insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
      values (${completePageId}::uuid, ${completeRevId}::uuid, 1, ${Buffer.from(pageShaHex, 'hex')}::bytea)`
    await d.app`
      insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, disposition, evidence_bbox)
      values (${completeTileId}::uuid, ${completeRevId}::uuid, ${completePageId}::uuid, 1, 'accepted', array[0.1, 0.2, 0.8, 0.9]::real[])`
    await d.app`
      update app.campaign_revisions set coverage_state = 'complete'
      where id = ${completeRevId}::uuid`

    const frozenDispositionErr = await d.app`
      update app.source_tiles set disposition = 'quarantined'
      where id = ${completeTileId}::uuid`.catch((e) => e)
    expect((frozenDispositionErr as { code?: string }).code).toBe('42501')
    const mixedUpdateErr = await d.app`
      update app.source_tiles
      set tile_sha256 = ${Buffer.from(tileSha1Hex, 'hex')}::bytea, disposition = 'quarantined'
      where id = ${completeTileId}::uuid`.catch((e) => e)
    expect((mixedUpdateErr as { code?: string }).code).toBe('42501')

    await d.app`
      update app.source_tiles set tile_sha256 = ${Buffer.from(tileSha1Hex, 'hex')}::bytea
      where id = ${completeTileId}::uuid`
    const bound = await d.readonly`
      select encode(tile_sha256, 'hex') as sha, disposition::text as disposition
      from app.source_tiles where id = ${completeTileId}::uuid`
    expect(
      bound.map((row) => ({
        sha: (row as { sha: string }).sha,
        disposition: (row as { disposition: string }).disposition,
      }))
    ).toEqual([{ sha: tileSha1Hex, disposition: 'accepted' }])
    const completePins = await d.readonly`
      select encode(sha256, 'hex') as sha from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${completeTileId}::uuid`
    expect(completePins.map((row) => (row as { sha: string }).sha)).toEqual([tileSha1Hex])
  })

  test('private.repoint_merged_product_personal_state enforces privileges, admin actor, merge precondition, and cross-tenant isolation', async () => {
    const d = pgDb()
    const srcProd = newId()
    const dstProd = newId()
    const userA = newId()
    const userB = newId()
    const householdB = newId()
    const wlA = newId()
    const wlB = newId()
    const listA = newId()
    const agentActor = '00000000-0000-0000-0000-000000000002'

    await d.app`insert into app.products (id, name, normalized_name, normalized_brand) values
      (${srcProd}::uuid, 'Merge Probe Src', 'merge probe src', ''),
      (${dstProd}::uuid, 'Merge Probe Dst', 'merge probe dst', '')`

    // Seed two separate users and a household via owner/migrator
    await d.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.user_id', ${userA}, true)`
      await tx`insert into private.users (id, email) values (${userA}::uuid, 'a@example.test')`
      await tx`insert into private.watchlists (id, user_id, name, is_default) values (${wlA}::uuid, ${userA}::uuid, 'Default', true)`
      await tx`insert into private.watchlist_items (id, user_id, watchlist_id, kind, product_id) values (${newId()}::uuid, ${userA}::uuid, ${wlA}::uuid, 'product', ${srcProd}::uuid)`
      await tx`insert into private.lists (id, user_id, name) values (${listA}::uuid, ${userA}::uuid, 'Shop A')`
      await tx`insert into private.list_items (id, user_id, list_id, kind, product_id) values (${newId()}::uuid, ${userA}::uuid, ${listA}::uuid, 'product', ${srcProd}::uuid)`
    })
    await d.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.user_id', ${userB}, true)`
      await tx`insert into private.users (id, email) values (${userB}::uuid, 'b@example.test')`
      await tx`insert into private.watchlists (id, user_id, name, is_default) values (${wlB}::uuid, ${userB}::uuid, 'Default', true)`
      await tx`insert into private.watchlist_items (id, user_id, watchlist_id, kind, product_id) values
        (${newId()}::uuid, ${userB}::uuid, ${wlB}::uuid, 'product', ${srcProd}::uuid),
        (${newId()}::uuid, ${userB}::uuid, ${wlB}::uuid, 'product', ${dstProd}::uuid)`
      await tx`insert into private.households (id) values (${householdB}::uuid)`
      await tx`insert into private.pantry_items (id, household_id, name, quantity, unit_label, status, storage_location, product_id, created_by_user_id, updated_by_user_id)
        values (${newId()}::uuid, ${householdB}::uuid, 'Milk', 1, 'pcs', 'active', 'fridge', ${srcProd}::uuid, ${userB}::uuid, ${userB}::uuid)`
    })

    // 1. rumaq_readonly has no EXECUTE privilege (42501)
    const roErr = await d.readonly`
      select * from private.repoint_merged_product_personal_state(${srcProd}::uuid, ${dstProd}::uuid)`.catch(
      (e) => e
    )
    expect((roErr as { code?: string }).code).toBe('42501')

    // 2. rumaq_app with unset actor fails closed (42501)
    const noActorErr = await d.app
      .begin(async (tx) => {
        await tx`select * from private.repoint_merged_product_personal_state(${srcProd}::uuid, ${dstProd}::uuid)`
      })
      .catch((e) => e)
    expect((noActorErr as { code?: string }).code).toBe('42501')

    // 3. rumaq_app with non-admin role fails closed (42501)
    const userRoleErr = await d.app
      .begin(async (tx) => {
        await tx`select set_config('rumaq.user_id', ${userA}, true)`
        await tx`select set_config('rumaq.actor_role', 'user', true)`
        await tx`select * from private.repoint_merged_product_personal_state(${srcProd}::uuid, ${dstProd}::uuid)`
      })
      .catch((e) => e)
    expect((userRoleErr as { code?: string }).code).toBe('42501')

    // 4. rumaq_app as admin fails closed if source is NOT merged into target yet (42501)
    const unmergedErr = await d.app
      .begin(async (tx) => {
        await tx`select set_config('rumaq.user_id', ${agentActor}, true)`
        await tx`select set_config('rumaq.actor_role', 'admin', true)`
        await tx`select * from private.repoint_merged_product_personal_state(${srcProd}::uuid, ${dstProd}::uuid)`
      })
      .catch((e) => e)
    expect((unmergedErr as { code?: string }).code).toBe('42501')

    // 5. After soft-retiring src -> dst, admin agent succeeds and sees zero cross-tenant rows directly
    const counts = await d.app.begin(async (tx) => {
      await tx`select set_config('rumaq.user_id', ${agentActor}, true)`
      await tx`select set_config('rumaq.actor_role', 'admin', true)`
      const visibleBefore = await tx`select id from private.watchlist_items`
      expect(visibleBefore.length).toBe(0)
      await tx`
        update app.products
        set merged_into_product_id = ${dstProd}::uuid, merged_at = now(), merged_by = ${agentActor}::uuid
        where id = ${srcProd}::uuid`
      const rows = await tx`
        select watchlist_items_repointed, watchlist_items_deduped,
               list_items_repointed, pantry_items_repointed
        from private.repoint_merged_product_personal_state(${srcProd}::uuid, ${dstProd}::uuid)`
      return rows[0] as Record<string, number>
    })
    expect(Number(counts.watchlist_items_repointed)).toBe(1)
    expect(Number(counts.watchlist_items_deduped)).toBe(1)
    expect(Number(counts.list_items_repointed)).toBe(1)
    expect(Number(counts.pantry_items_repointed)).toBe(1)

    // Verify pantry updated_by_user_id stayed userB (not agentActor)
    const pantryCheck = await d.migrator`
      select product_id, updated_by_user_id from private.pantry_items where household_id = ${householdB}::uuid`
    expect((pantryCheck[0] as { product_id: string }).product_id).toBe(dstProd)
    expect((pantryCheck[0] as { updated_by_user_id: string }).updated_by_user_id).toBe(userB)
  })

  test('Spike 1 pasar benchmarks schema seeds 28 commodities with no PK defaults, text checks, and rumaq_readonly SELECT access', async () => {
    const d = db()
    const commodities = await d.readonly`
      select id, slug, category_group, base_unit, sort_order
      from app.commodities
      order by sort_order asc`
    expect(commodities).toHaveLength(28)
    expect((commodities[0] as { id: string; slug: string }).id).toBe(
      '01930000-0000-7000-8000-000000002001'
    )
    expect((commodities[27] as { id: string; slug: string }).id).toBe(
      '01930000-0000-7000-8000-000000002028'
    )

    // Verify rumaq_readonly can read market_benchmarks and commodity_product_links,
    // and cannot mutate them (42501).
    const benchCount = await d.readonly`select count(*)::int from app.market_benchmarks`
    expect(benchCount).toHaveLength(1)
    const linkCount = await d.readonly`select count(*)::int from app.commodity_product_links`
    expect(linkCount).toHaveLength(1)
    const roInsertErr = await d.readonly`
      insert into app.commodity_product_links (product_id, commodity_id, unit_multiplier, match_source)
      values (${newId()}::uuid, '01930000-0000-7000-8000-000000002001'::uuid, 1, 'admin')`.catch(
      (e) => e
    )
    expect((roInsertErr as { code?: string }).code).toBe('42501')
  })
})
