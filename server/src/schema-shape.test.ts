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
type Catalog = {
  tables: CatalogTable[]
  columns: CatalogColumn[]
  policies: CatalogPolicy[]
  foreignKeys: CatalogForeignKey[]
  primaryKeys: CatalogPrimaryKey[]
  defaults: CatalogDefault[]
  enums: CatalogEnum[]
}

type KernelVocabularies = Record<string, { options: readonly string[] }>

// The design's three exemptions (§5.4 item 6): their lookup precedes any
// tenant context, and all three are private-schema tables, so the match
// is qualified to `table.schema === 'private'` — a same-named table in
// another schema (a future app.sessions carrying user_id, say) stays
// governed. sessions and user_roles do not exist yet — the list is
// intersected with existence by matching against catalog rows.
const EXEMPT_TABLES = ['auth_identities', 'sessions', 'user_roles']

async function readCatalog(db: TestDatabase): Promise<Catalog> {
  const [tables, columns, policies, foreignKeys, primaryKeys, defaults, enums] = await Promise.all([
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

// A foreign key between two household-scoped tables must include
// household_id: foreign-key checks bypass row security, so a
// single-column parent key would accept another household's parent.
function findCompositeFkViolations(catalog: Catalog): string[] {
  const violations: string[] = []
  for (const fk of catalog.foreignKeys) {
    const constrainedScoped = hasTenantColumn(catalog, fk.schema, fk.table)
    const referencedScoped = hasTenantColumn(catalog, fk.refSchema, fk.refTable)
    if (!constrainedScoped || !referencedScoped) continue
    if (!fk.columns.includes('household_id')) {
      violations.push(
        `${fk.schema}.${fk.table} → ${fk.refSchema}.${fk.refTable}: the foreign key omits household_id`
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
})
