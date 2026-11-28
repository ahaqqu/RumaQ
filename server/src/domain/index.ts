// Pure; no IO.
// The one id generator (design §8 item 4): Bun.randomUUIDv7, because the
// standard randomUUID silently returns v4 on Bun 1.4.0 (banned by the
// architecture test's R8). This is the v7 spelling's only home.
export function newId(): string {
  return Bun.randomUUIDv7()
}
