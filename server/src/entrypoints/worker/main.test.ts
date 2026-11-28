import { describe, expect, test } from 'bun:test'
import { start } from './main'

describe('worker start', () => {
  test('an empty env resolves', async () => {
    const handle = await start({})
    await handle.stop()
    await handle.done
  })

  test('RUMAQ_OIDC_CLIENT_SECRET is rejected and named', async () => {
    expect(start({ RUMAQ_OIDC_CLIENT_SECRET: 'x' })).rejects.toThrow('RUMAQ_OIDC_CLIENT_SECRET')
  })

  test('RUMAQ_MIGRATOR_DATABASE_URL is rejected and named', async () => {
    expect(start({ RUMAQ_MIGRATOR_DATABASE_URL: 'x' })).rejects.toThrow(
      'RUMAQ_MIGRATOR_DATABASE_URL'
    )
  })

  test('SIGTERM resolves done', async () => {
    const handle = await start({})
    let timer: ReturnType<typeof setTimeout> | undefined
    const doneWithin5s = Promise.race([
      handle.done,
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error('done did not resolve within 5s')), 5000)
      }),
    ])
    process.emit('SIGTERM')
    try {
      await doneWithin5s
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  })
})
