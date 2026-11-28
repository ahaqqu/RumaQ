import postgres, { type Sql } from 'postgres'

export function createDatabase(url: string, { max = 10 }: { max?: number } = {}): Sql {
  return postgres(url, {
    max,
    connect_timeout: 2,
    idle_timeout: 5,
    onnotice() {},
    connection: { statement_timeout: 30_000 },
  })
}

export async function databaseReady(sql: Sql, timeoutMs = 2000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const query = sql`select 1`.then(
      () => true,
      () => false
    )
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    return await Promise.race([query, timeout])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

export async function closeDatabase(sql: Sql): Promise<void> {
  await sql.end({ timeout: 5 })
}
