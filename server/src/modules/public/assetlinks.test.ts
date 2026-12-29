import { describe, expect, test } from 'bun:test'
import type { ProviderPort } from '../../platform/auth'
import { noopLogger } from '../../platform/log'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import { SESSION_COOKIE } from '../account/helpers'
import { publicRoutes } from './index'

const FP_ONE =
  '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'
const FP_TWO =
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99'

const unavailableReady = async () => ({
  ok: false,
  checks: {
    database: false,
    privileges: false,
    migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
  },
})

describe('GET /.well-known/assetlinks.json', () => {
  test('returns 404 with no-store when androidAssetLinks is unset', async () => {
    const app = publicRoutes({ ready: unavailableReady })
    const res = await app.request('http://rumaq.test/.well-known/assetlinks.json')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.getSetCookie()).toEqual([])
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  test('returns 404 with no-store when fingerprints list is empty', async () => {
    const app = publicRoutes({
      ready: unavailableReady,
      androidAssetLinks: {
        packageName: 'com.ahaqqu.rumaq',
        sha256CertFingerprints: [],
      },
    })
    const res = await app.request('http://rumaq.test/.well-known/assetlinks.json')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.getSetCookie()).toEqual([])
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  test('returns Digital Asset Links payload for a single fingerprint', async () => {
    const app = publicRoutes({
      ready: unavailableReady,
      androidAssetLinks: {
        packageName: 'com.ahaqqu.rumaq',
        sha256CertFingerprints: [FP_ONE],
      },
    })
    const res = await app.request('http://rumaq.test/.well-known/assetlinks.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
    expect(res.headers.getSetCookie()).toEqual([])
    expect(await res.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.ahaqqu.rumaq',
          sha256_cert_fingerprints: [FP_ONE],
        },
      },
    ])
  })

  test('deduplicates multiple fingerprints and supports a custom package name', async () => {
    const app = publicRoutes({
      ready: unavailableReady,
      androidAssetLinks: {
        packageName: 'com.ahaqqu.rumaq.staging',
        sha256CertFingerprints: [FP_ONE, FP_TWO, FP_ONE],
      },
    })
    const res = await app.request('http://rumaq.test/.well-known/assetlinks.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
    expect(await res.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.ahaqqu.rumaq.staging',
          sha256_cert_fingerprints: [FP_ONE, FP_TWO],
        },
      },
    ])
  })

  test('never attaches session-hint Set-Cookie through buildWebApiApp even with legacy cookie', async () => {
    const app = buildWebApiApp({
      log: noopLogger,
      ready: unavailableReady,
      sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
      provider: undefined as unknown as ProviderPort,
      redirectUri: 'https://rumaq.test/account/callback',
      androidAssetLinks: {
        packageName: 'com.ahaqqu.rumaq',
        sha256CertFingerprints: [FP_ONE],
      },
    })
    const res = await app.request('https://rumaq.test/.well-known/assetlinks.json', {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
    expect(res.headers.getSetCookie()).toEqual([])
  })
})
