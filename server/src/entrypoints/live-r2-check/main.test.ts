import { describe, expect, test } from 'bun:test'
import { startFakeS3 } from '../../../test-support/fake-s3'
import { parseLiveCheckEnv, runLiveCheck } from './main'

// The probe is synthetic and fixed — nothing is fetched; the fake's socket
// is loopback-only. The owner's real run (MANUAL_ACTIONS AB3) uses this same
// probe and the same four-step report.
const PROBE_BYTES = new TextEncoder().encode('rumaq-r6-live-check-v1\n')

const BASE_ENV = {
  RUMAQ_LIVE_R2_ENDPOINT: 'https://r2.example.invalid',
  RUMAQ_LIVE_R2_BUCKET: 'evidence-private-test',
  RUMAQ_LIVE_R2_ACCESS_KEY_ID: 'test-access-key-id',
  RUMAQ_LIVE_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
}

describe('the live R2 check env contract', () => {
  test('a missing RUMAQ_LIVE_R2_ENDPOINT is named in the rejection', () => {
    const { RUMAQ_LIVE_R2_ENDPOINT: _omitted, ...rest } = BASE_ENV
    expect(() => parseLiveCheckEnv(rest)).toThrow('RUMAQ_LIVE_R2_ENDPOINT')
  })

  test('an extra RUMAQ_* key is named in the rejection', () => {
    expect(() => parseLiveCheckEnv({ ...BASE_ENV, RUMAQ_UNEXPECTED: 'x' })).toThrow(
      'RUMAQ_UNEXPECTED: not allowed for this unit'
    )
  })

  test('the four variables parse into a config whose buckets are the one private bucket', () => {
    const config = parseLiveCheckEnv(BASE_ENV)
    expect(config.endpoint).toBe(BASE_ENV.RUMAQ_LIVE_R2_ENDPOINT)
    expect(config.publicBucket).toBe(BASE_ENV.RUMAQ_LIVE_R2_BUCKET)
    expect(config.privateBucket).toBe(BASE_ENV.RUMAQ_LIVE_R2_BUCKET)
  })
})

describe('the live R2 check run, driven against the in-process fake', () => {
  test('written, read-back verified, present, verified — the four report fields', async () => {
    const fake = await startFakeS3()
    const report = await runLiveCheck(
      {
        endpoint: fake.url,
        publicBucket: 'evidence-private-test',
        privateBucket: 'evidence-private-test',
        accessKeyId: 'test-access-key-id',
        secretAccessKey: 'test-secret-access-key',
      },
      PROBE_BYTES
    )
    expect(report.firstPut).toBe('written')
    expect(report.readBackVerified).toBe(true)
    expect(report.secondPut).toBe('present')
    expect(report.verified).toBe(true)
    expect(report.sizeBytes).toBe(PROBE_BYTES.length)
    expect(report.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(fake.store.has(`evidence-private-test/private/${report.sha256}`)).toBe(true)
    await fake.stop()
  })
})
