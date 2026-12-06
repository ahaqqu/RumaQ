import { expect, test } from 'bun:test'
import { describePg, pgDb, type TestDatabase } from '../test-support/pg'
import { vocabularies } from './contract'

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

  test('Phase 4 seed installs only Superindo (manual_only, hidden, uncertified), unique store_code index, and is idempotent', async () => {
    const d = db()
    const retailers = await d.app`
      select id, slug, name from app.retailers order by slug`
    expect([...retailers]).toEqual([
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
        id: '01930000-0000-7000-8000-000000000101',
        retailer_id: '01930000-0000-7000-8000-000000000001',
        code: 'jabodetabek-palembang',
        name: 'Jabodetabek-Palembang',
      },
    ])

    const sources = await d.app`
      select id, retailer_id, region_id, store_code, name, plugin_slug,
             run_mode::text as run_mode, public_visibility, certification_state
      from app.store_sources order by store_code`
    expect([...sources]).toEqual([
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

    // Re-running the seed statements is a clean no-op (ON CONFLICT DO NOTHING).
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
    const [counts] = await d.app`
      select
        (select count(*)::int from app.retailers) as retailers,
        (select count(*)::int from app.retailer_regions) as regions,
        (select count(*)::int from app.store_sources) as sources`
    expect(counts).toEqual({ retailers: 1, regions: 1, sources: 1 })
  })
})
