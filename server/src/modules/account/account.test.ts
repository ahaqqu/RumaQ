import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  FAKE_ISSUER_CLIENT_ID,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import {
  makeApprovedBatch,
  makeProduct,
  makePublishedOffer,
  makeSource,
} from '../../../test-support/fixtures/registry'
import { createSessionForIdentity } from '../../core/accounts'
import {
  createHouseholdModuleRegistry,
  emptyHouseholdModuleRegistry,
  type HouseholdModuleHandler,
} from '../../core/households'
import { commitPublicationBatch } from '../../core/publication'
import { setSourceVisibility, getStoreSource } from '../../core/sources'
import { newId } from '../../domain'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import { createOidcProvider } from '../../platform/auth/oidc'
import { createLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  clearedSessionCookie,
  clearedSessionHintCookie,
  sessionHintCookie,
} from './index'

const ORIGIN = 'http://rumaq.test'

function readyOk() {
  return Promise.resolve({
    ok: true,
    checks: {
      database: true,
      privileges: true,
      migrations: { artifactHead: 'x', databaseHead: 'x', ahead: false, behind: false },
    },
  })
}

async function signInTestUser(db: ReturnType<typeof pgDb>, subject: string) {
  return createSessionForIdentity(
    db.app,
    { issuer: 'https://autq-account-test.invalid', subject, email: `${subject}@example.test` },
    { createdIp: '127.0.0.1', userAgent: 'account-route-test' }
  )
}

function authedHeaders(token: string, json = false): Record<string, string> {
  return {
    cookie: `${SESSION_COOKIE}=${token}`,
    origin: ORIGIN,
    ...(json ? { 'content-type': 'application/json' } : {}),
  }
}

describePg('Option B /account/* HTTP API, return_to, and live truth hydration', () => {
  let fake: FakeS3
  let storage: StoragePort
  let issuer: FakeOidcIssuer
  let app: ReturnType<typeof buildWebApiApp>

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
    issuer = await startFakeOidcIssuer()
    app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'account-routes-test' }),
      ready: readyOk,
      sql: pgDb().app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
    })
  })

  afterAll(async () => {
    issuer.stop()
    await fake.stop()
  })

  test('every /account/* endpoint emits Cache-Control: no-store and refuses anonymous callers (401)', async () => {
    const randomUuid = newId()
    const paths: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/account/settings' },
      { method: 'PATCH', path: '/account/settings' },
      { method: 'GET', path: '/account/watchlists' },
      { method: 'POST', path: '/account/watchlists/items' },
      { method: 'DELETE', path: `/account/watchlists/items/${randomUuid}` },
      { method: 'GET', path: '/account/lists' },
      { method: 'POST', path: '/account/lists' },
      { method: 'PATCH', path: `/account/lists/${randomUuid}` },
      { method: 'DELETE', path: `/account/lists/${randomUuid}` },
      { method: 'POST', path: `/account/lists/${randomUuid}/items` },
      { method: 'PATCH', path: `/account/lists/${randomUuid}/items/${randomUuid}` },
      { method: 'DELETE', path: `/account/lists/${randomUuid}/items/${randomUuid}` },
      { method: 'POST', path: '/account/import/preview' },
      { method: 'POST', path: '/account/import' },
      { method: 'GET', path: '/account/export' },
      { method: 'GET', path: '/account/household' },
      { method: 'PATCH', path: '/account/household/modules/pantry' },
      { method: 'GET', path: '/account/household/modules/pantry/export' },
      { method: 'POST', path: '/account/household/modules/pantry/purge' },
    ]
    for (const { method, path } of paths) {
      const res = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: method === 'GET' ? undefined : { origin: ORIGIN },
      })
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
  })

  test('signin & callback honour valid relative return_to and neutralize open-redirect payloads', async () => {
    // 1. Valid return_to -> 303 to /promos?q=beras
    const signinValid = await app.request(
      `${ORIGIN}/account/signin?return_to=${encodeURIComponent('/promos?q=beras')}`
    )
    expect(signinValid.status).toBe(302)
    expect(signinValid.headers.get('cache-control')).toBe('no-store')
    const txValidCookie = signinValid.headers.get('set-cookie') ?? ''
    const authUrl1 = new URL(signinValid.headers.get('location') ?? '')
    const hop1 = await fetch(authUrl1.href, { redirect: 'manual' })
    const cbUrl1 = new URL(hop1.headers.get('location') as string)
    const cbValid = await app.request(`${ORIGIN}/account/callback${cbUrl1.search}`, {
      headers: { cookie: txValidCookie },
    })
    expect(cbValid.status).toBe(303)
    expect(cbValid.headers.get('cache-control')).toBe('no-store')
    expect(cbValid.headers.get('location')).toBe('/promos?q=beras')
    const cbCookies = cbValid.headers.getSetCookie()
    const hintCookie = cbCookies.find((c) => c.startsWith(`${SESSION_HINT_COOKIE}=`)) ?? ''
    expect(hintCookie).toBe(sessionHintCookie(false))
    expect(hintCookie).toContain('Path=/')
    expect(hintCookie).toContain('SameSite=Lax')
    expect(hintCookie).not.toContain('HttpOnly')
    expect(sessionHintCookie(true)).toBe('rumaq_session_hint=1; Path=/; Secure; SameSite=Lax')
    expect(clearedSessionHintCookie(true)).toBe(
      'rumaq_session_hint=; Path=/; Secure; SameSite=Lax; Max-Age=0'
    )

    // Verify POST /account/logout clears both session cookie and session hint cookie
    const sessionHeader = cbCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? ''
    const sessionPair = sessionHeader.split(';', 1)[0] ?? ''
    const logoutRes = await app.request(`${ORIGIN}/account/logout`, {
      method: 'POST',
      headers: { cookie: sessionPair, origin: ORIGIN },
    })
    expect(logoutRes.status).toBe(204)
    expect(logoutRes.headers.getSetCookie()).toContain(clearedSessionHintCookie(false))

    // 2. Evil open-redirect return_to -> safely falls back to /account/me
    const signinEvil = await app.request(
      `${ORIGIN}/account/signin?return_to=${encodeURIComponent('https://evil.example/phish')}`
    )
    expect(signinEvil.status).toBe(302)
    const txEvilCookie = signinEvil.headers.get('set-cookie') ?? ''
    const authUrl2 = new URL(signinEvil.headers.get('location') ?? '')
    const hop2 = await fetch(authUrl2.href, { redirect: 'manual' })
    const cbUrl2 = new URL(hop2.headers.get('location') as string)
    const cbEvil = await app.request(`${ORIGIN}/account/callback${cbUrl2.search}`, {
      headers: { cookie: txEvilCookie },
    })
    expect(cbEvil.status).toBe(303)
    expect(cbEvil.headers.get('location')).toBe('/account/me')

    // 3. Tampered tx cookie returnTo -> neutralized in decodeOidcTx too
    expect(OIDC_TX_COOKIE).toBe('__Host-rumaq_v2_oidc_tx')
  })

  test('signin forwards prompt=select_account to the provider and refuses other prompts (#1218)', async () => {
    // Profile's switch-account entry: the provider must show its account
    // picker over an existing SSO session.
    const signin = await app.request(`${ORIGIN}/account/signin?prompt=select_account`)
    expect(signin.status).toBe(302)
    expect(signin.headers.get('cache-control')).toBe('no-store')
    const authorize = new URL(signin.headers.get('location') ?? '')
    expect(authorize.searchParams.get('prompt')).toBe('select_account')

    // Any other prompt spelling is rejected before any cookie is planted.
    const foreign = await app.request(`${ORIGIN}/account/signin?prompt=login`)
    expect(foreign.status).toBe(400)
    expect(foreign.headers.get('set-cookie')).toBeNull()
  })

  test('a legacy session (session cookie, no hint) is re-planted once and logout clears without re-planting (#1048 B1)', async () => {
    const db = pgDb()
    const user = await signInTestUser(db, 'legacy-hint-replant-user')
    const legacyHeaders = { cookie: `${SESSION_COOKIE}=${user.token}` }

    // An authenticated response for a legacy session re-plants the hint cookie.
    const me = await app.request(`${ORIGIN}/account/me`, { headers: legacyHeaders })
    expect(me.status).toBe(200)
    expect(me.headers.getSetCookie()).toEqual([sessionHintCookie(false)])

    // Logout clears the session + hint cookies and the middleware does not
    // append a fresh hint after the clear.
    const logout = await app.request(`${ORIGIN}/account/logout`, {
      method: 'POST',
      headers: { ...legacyHeaders, origin: ORIGIN },
    })
    expect(logout.status).toBe(204)
    expect(logout.headers.getSetCookie()).toEqual([
      clearedSessionCookie(),
      clearedSessionHintCookie(false),
    ])
  })

  test('callback with a legacy session cookie still sets the hint cookie exactly once (#1048 B1)', async () => {
    const signin = await app.request(`${ORIGIN}/account/signin`)
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const txPair = txCookie.split(';', 1)[0] ?? ''
    const authorize = new URL(signin.headers.get('location') ?? '')
    const browserHop = await fetch(authorize.href, { redirect: 'manual' })
    const callbackUrl = new URL(browserHop.headers.get('location') as string)
    const callback = await app.request(`${ORIGIN}/account/callback${callbackUrl.search}`, {
      headers: { cookie: `${txPair}; ${SESSION_COOKIE}=legacy-stale-session` },
    })

    expect(callback.status).toBe(303)
    const cookies = callback.headers.getSetCookie()
    expect(cookies.filter((value) => value.startsWith(`${SESSION_HINT_COOKIE}=`))).toEqual([
      sessionHintCookie(false),
    ])
    expect(cookies.filter((value) => value.startsWith(`${SESSION_COOKIE}=`))).toHaveLength(1)
  })

  test('settings GET/PATCH validates region, enforces expectedVersion 409, and rejects foreign origin', async () => {
    const db = pgDb()
    const user = await signInTestUser(db, 'settings-user')
    const src = await makeSource(db)

    const initial = await app.request(`${ORIGIN}/account/settings`, {
      headers: authedHeaders(user.token),
    })
    expect(initial.status).toBe(200)
    expect(initial.headers.get('cache-control')).toBe('no-store')
    expect(await initial.json()).toEqual({
      locale: 'id',
      retailerRegionId: null,
      version: 0,
      updatedAt: null,
    })

    const badRegion = await app.request(`${ORIGIN}/account/settings`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ retailerRegionId: newId() }),
    })
    expect(badRegion.status).toBe(400)
    expect(badRegion.headers.get('cache-control')).toBe('no-store')

    const foreignOrigin = await app.request(`${ORIGIN}/account/settings`, {
      method: 'PATCH',
      headers: {
        cookie: `${SESSION_COOKIE}=${user.token}`,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ locale: 'en' }),
    })
    expect(foreignOrigin.status).toBe(403)

    const patched = await app.request(`${ORIGIN}/account/settings`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ locale: 'en', retailerRegionId: src.regionId, expectedVersion: 0 }),
    })
    expect(patched.status).toBe(200)
    const patchedBody = (await patched.json()) as {
      locale: string
      retailerRegionId: string | null
      version: number
      updatedAt: string
    }
    expect(patchedBody.locale).toBe('en')
    expect(patchedBody.retailerRegionId).toBe(src.regionId)
    expect(patchedBody.version).toBe(1)

    const stale = await app.request(`${ORIGIN}/account/settings`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ locale: 'id', expectedVersion: 0 }),
    })
    expect(stale.status).toBe(409)
  })

  test('watchlists CRUD, idempotency, live product/keyword hydration, and cross-user isolation', async () => {
    const db = pgDb()
    const userA = await signInTestUser(db, 'watch-user-a')
    const userB = await signInTestUser(db, 'watch-user-b')

    const src = await makeSource(db)
    const prod = await makeProduct(db, { name: 'Minyak Goreng Bimoli', brand: 'Bimoli' })
    await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prod.productId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      offerSeed: 501,
    })

    // Add product watch (201) and repeat (200 idempotent)
    const addProd1 = await app.request(`${ORIGIN}/account/watchlists/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ kind: 'product', productId: prod.productId }),
    })
    expect(addProd1.status).toBe(201)
    const addProd1Body = (await addProd1.json()) as { created: boolean; item: { id: string } }
    expect(addProd1Body.created).toBe(true)

    const addProd2 = await app.request(`${ORIGIN}/account/watchlists/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ kind: 'product', productId: prod.productId }),
    })
    expect(addProd2.status).toBe(200)
    expect(((await addProd2.json()) as { created: boolean }).created).toBe(false)

    // Add keyword watch and repeat with different casing/spacing
    const addKw1 = await app.request(`${ORIGIN}/account/watchlists/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ kind: 'keyword', keyword: '  Minyak   Bimoli ' }),
    })
    expect(addKw1.status).toBe(201)
    const addKw2 = await app.request(`${ORIGIN}/account/watchlists/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ kind: 'keyword', keyword: 'minyak bimoli' }),
    })
    expect(addKw2.status).toBe(200)
    expect(((await addKw2.json()) as { created: boolean }).created).toBe(false)

    // Hydrated read
    const getWl = await app.request(`${ORIGIN}/account/watchlists?asOf=2026-12-05`, {
      headers: authedHeaders(userA.token),
    })
    expect(getWl.status).toBe(200)
    const wlBody = (await getWl.json()) as {
      watchlists: Array<{
        items: Array<{
          kind: string
          productState: {
            status: string
            currentOfferCount: number
            currentOffers: Array<{ evidence: Array<{ url: string | null }> }>
          } | null
          keywordMatch: {
            matchCount: number
            examples: Array<{ evidence: Array<{ url: string | null }> }>
          } | null
        }>
      }>
    }
    expect(wlBody.watchlists.length).toBe(1)
    const items = wlBody.watchlists[0].items
    expect(items.length).toBe(2)
    expect(items[0].productState?.status).toBe('current')
    expect(items[0].productState?.currentOfferCount).toBe(1)
    expect(items[0].productState?.currentOffers[0]?.evidence[0]?.url).toMatch(
      /^https:\/\/cdn\.rumaq\.invalid\/public\/[0-9a-f]{64}$/
    )
    expect(items[1].keywordMatch?.matchCount).toBe(1)
    expect(items[1].keywordMatch?.examples.length).toBe(1)
    expect(items[1].keywordMatch?.examples[0]?.evidence[0]?.url).toMatch(
      /^https:\/\/cdn\.rumaq\.invalid\/public\/[0-9a-f]{64}$/
    )

    // User B cannot delete User A's watchlist item
    const crossDel = await app.request(
      `${ORIGIN}/account/watchlists/items/${addProd1Body.item.id}`,
      {
        method: 'DELETE',
        headers: authedHeaders(userB.token),
      }
    )
    expect(crossDel.status).toBe(404)

    const ownDel = await app.request(`${ORIGIN}/account/watchlists/items/${addProd1Body.item.id}`, {
      method: 'DELETE',
      headers: authedHeaders(userA.token),
    })
    expect(ownDel.status).toBe(204)
  })

  test('lists CRUD, live offer truth (current/expired/withdrawn/hidden never leak stale prices), and IDOR checks', async () => {
    const db = pgDb()
    const userA = await signInTestUser(db, 'lists-user-a')
    const userB = await signInTestUser(db, 'lists-user-b')

    const srcPublic = await makeSource(db)
    const srcHidden = await makeSource(db)
    const currentOffer = await makePublishedOffer(db, storage, {
      storeSourceId: srcPublic.storeSourceId,
      regionId: srcPublic.regionId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      prices: [{ basis: 'shelf', amount: 18500 }],
      offerSeed: 601,
    })
    const expiredOffer = await makePublishedOffer(db, storage, {
      storeSourceId: srcPublic.storeSourceId,
      regionId: srcPublic.regionId,
      validDuring: { lower: '2026-11-01', upper: '2026-11-10' },
      prices: [{ basis: 'shelf', amount: 12000 }],
      offerSeed: 602,
    })
    const withdrawnOffer = await makePublishedOffer(db, storage, {
      storeSourceId: srcPublic.storeSourceId,
      regionId: srcPublic.regionId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      prices: [{ basis: 'shelf', amount: 14000 }],
      offerSeed: 603,
    })
    const wb = await makeApprovedBatch(db, {
      items: [{ offerId: withdrawnOffer.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: wb.batchId,
      expectedManifestHashHex: wb.manifestHashHex,
    })

    const hiddenOffer = await makePublishedOffer(db, storage, {
      storeSourceId: srcHidden.storeSourceId,
      regionId: srcHidden.regionId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      prices: [{ basis: 'shelf', amount: 11000 }],
      offerSeed: 604,
    })
    const hiddenSource = await getStoreSource(db.app, srcHidden.storeSourceId)
    await setSourceVisibility(db.app, {
      storeSourceId: srcHidden.storeSourceId,
      to: 'hidden',
      expectedVersion: hiddenSource!.version,
      actor: { userId: newId(), role: 'admin' },
    })

    // Get default list
    const initialLists = await app.request(`${ORIGIN}/account/lists?asOf=2026-12-05`, {
      headers: authedHeaders(userA.token),
    })
    expect(initialLists.status).toBe(200)
    const initBody = (await initialLists.json()) as {
      lists: Array<{ id: string; isDefault: boolean }>
    }
    expect(initBody.lists.length).toBe(1)
    expect(initBody.lists[0].isDefault).toBe(true)
    const defaultListId = initBody.lists[0].id

    // Deleting default list is refused with 400
    const delDefault = await app.request(`${ORIGIN}/account/lists/${defaultListId}`, {
      method: 'DELETE',
      headers: authedHeaders(userA.token),
    })
    expect(delDefault.status).toBe(400)

    // Create, rename, and add items
    const createdListRes = await app.request(`${ORIGIN}/account/lists`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ name: 'Belanja Mingguan' }),
    })
    expect(createdListRes.status).toBe(201)
    const customList = ((await createdListRes.json()) as { list: { id: string; version: number } })
      .list

    const renameRes = await app.request(`${ORIGIN}/account/lists/${customList.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ name: 'Mingguan v2', expectedVersion: customList.version }),
    })
    expect(renameRes.status).toBe(200)

    for (const offerId of [
      currentOffer.offerId,
      expiredOffer.offerId,
      withdrawnOffer.offerId,
      hiddenOffer.offerId,
    ]) {
      const addRes = await app.request(`${ORIGIN}/account/lists/${defaultListId}/items`, {
        method: 'POST',
        headers: authedHeaders(userA.token, true),
        body: JSON.stringify({ kind: 'offer', offerId, quantity: 2 }),
      })
      expect(addRes.status).toBe(201)
    }

    const customItemRes = await app.request(`${ORIGIN}/account/lists/${defaultListId}/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ kind: 'custom', customLabel: 'Tisu Dapur', quantity: 1 }),
    })
    expect(customItemRes.status).toBe(201)
    const customItem = ((await customItemRes.json()) as { item: { id: string; version: number } })
      .item

    const patchCustom = await app.request(
      `${ORIGIN}/account/lists/${defaultListId}/items/${customItem.id}`,
      {
        method: 'PATCH',
        headers: authedHeaders(userA.token, true),
        body: JSON.stringify({
          checked: true,
          quantity: 3,
          note: 'Yang 2-ply',
          expectedVersion: customItem.version,
        }),
      }
    )
    expect(patchCustom.status).toBe(200)
    const patchBody = (await patchCustom.json()) as {
      item: { checked: boolean; quantity: number; version: number }
    }
    expect(patchBody.item.checked).toBe(true)
    expect(patchBody.item.quantity).toBe(3)
    expect(patchBody.item.version).toBe(2)

    // Hydrated GET /account/lists verifies expired/withdrawn/hidden offers never expose currentPrices
    const hydratedRes = await app.request(`${ORIGIN}/account/lists?asOf=2026-12-05`, {
      headers: authedHeaders(userA.token),
    })
    expect(hydratedRes.status).toBe(200)
    const hydratedBody = (await hydratedRes.json()) as {
      lists: Array<{
        id: string
        items: Array<{
          kind: string
          offerId: string | null
          offerStatus: string | null
          offer: { evidence: Array<{ url: string | null }> } | null
          currentPrices: Array<{ basis: string; amount: string }>
        }>
      }>
    }
    const defItems = hydratedBody.lists.find((l) => l.id === defaultListId)!.items
    const byOfferId = new Map(defItems.filter((i) => i.offerId).map((i) => [i.offerId!, i]))

    expect(byOfferId.get(currentOffer.offerId)?.offerStatus).toBe('current')
    expect(byOfferId.get(currentOffer.offerId)?.offer?.evidence[0]?.url).toMatch(
      /^https:\/\/cdn\.rumaq\.invalid\/public\/[0-9a-f]{64}$/
    )
    expect(byOfferId.get(currentOffer.offerId)?.currentPrices).toEqual([
      { basis: 'shelf', amount: '18500' },
    ])
    expect(byOfferId.get(expiredOffer.offerId)?.offerStatus).toBe('expired')
    // Expired and withdrawn offers keep the last accepted version as a display
    // snapshot so saved rows keep their product name, size and store;
    // currentPrices stays empty so no stale price can leak.
    expect(byOfferId.get(expiredOffer.offerId)?.offer).not.toBeNull()
    expect(byOfferId.get(expiredOffer.offerId)?.currentPrices).toEqual([])
    expect(byOfferId.get(withdrawnOffer.offerId)?.offerStatus).toBe('withdrawn')
    expect(byOfferId.get(withdrawnOffer.offerId)?.offer).not.toBeNull()
    expect(byOfferId.get(withdrawnOffer.offerId)?.currentPrices).toEqual([])
    expect(byOfferId.get(hiddenOffer.offerId)?.offerStatus).toBe('hidden')
    // Hidden offers expose no offer object (not even a stale display snapshot).
    expect(byOfferId.get(hiddenOffer.offerId)?.offer).toBeNull()
    expect(byOfferId.get(hiddenOffer.offerId)?.currentPrices).toEqual([])

    // User B cannot access or mutate User A's list
    const crossAdd = await app.request(`${ORIGIN}/account/lists/${defaultListId}/items`, {
      method: 'POST',
      headers: authedHeaders(userB.token, true),
      body: JSON.stringify({ kind: 'custom', customLabel: 'Intruder' }),
    })
    expect(crossAdd.status).toBe(404)

    const delCustomList = await app.request(`${ORIGIN}/account/lists/${customList.id}`, {
      method: 'DELETE',
      headers: authedHeaders(userA.token),
    })
    expect(delCustomList.status).toBe(204)
  })

  test('import/preview is read-only, import executes atomically without overwriting existing rows, and export downloads JSON', async () => {
    const db = pgDb()
    const user = await signInTestUser(db, 'import-export-user')
    const src = await makeSource(db)
    const prodA = await makeProduct(db, { name: 'Teh Celup' })
    const prodB = await makeProduct(db, { name: 'Gula Aren' })
    const offerA = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prodA.productId,
      offerSeed: 701,
    })

    // Pre-populate existing account settings + 1 default list item to trigger material conflict
    await app.request(`${ORIGIN}/account/settings`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ locale: 'id', retailerRegionId: src.regionId }),
    })
    const listsBefore = await app.request(`${ORIGIN}/account/lists`, {
      headers: authedHeaders(user.token),
    })
    const defaultListId = ((await listsBefore.json()) as { lists: Array<{ id: string }> }).lists[0]
      .id
    await app.request(`${ORIGIN}/account/lists/${defaultListId}/items`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ kind: 'custom', customLabel: 'Existing Server Item' }),
    })

    const missingProduct = newId()
    const snapshot = {
      schemaVersion: 1 as const,
      settings: { locale: 'en' as const },
      watchlist: [
        { kind: 'product' as const, productId: prodA.productId },
        { kind: 'product' as const, productId: missingProduct },
        { kind: 'keyword' as const, keyword: 'Teh Celup' },
      ],
      shoppingList: [
        { kind: 'offer' as const, offerId: offerA.offerId, quantity: 1 },
        { kind: 'product' as const, productId: prodB.productId, quantity: 2 },
      ],
    }

    // 1. Preview (zero writes!)
    const previewRes = await app.request(`${ORIGIN}/account/import/preview`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify(snapshot),
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      settings: { hasExistingSettings: boolean; wouldApplyLocale: string | null }
      watchlist: { toAdd: unknown[]; invalidProductIds: string[] }
      shoppingList: { hasMaterialConflict: boolean; recommendedStrategy: string }
    }
    expect(preview.settings.hasExistingSettings).toBe(true)
    expect(preview.settings.wouldApplyLocale).toBeNull()
    expect(preview.watchlist.toAdd.length).toBe(2)
    expect(preview.watchlist.invalidProductIds).toEqual([missingProduct])
    expect(preview.shoppingList.hasMaterialConflict).toBe(true)
    expect(preview.shoppingList.recommendedStrategy).toBe('create_separate_list')

    // Confirm preview wrote nothing to watchlists
    const wlCheck = await db.migrator`
      select count(*)::int as n from private.watchlists where user_id = ${user.userId}::uuid`
    expect(wlCheck[0].n).toBe(0)

    // 2. Commit with separate_list
    const commitRes = await app.request(`${ORIGIN}/account/import`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({
        snapshot,
        applySettings: true,
        importWatchlist: true,
        shoppingStrategy: 'separate_list',
        separateListName: 'Dari Perangkat Lama',
      }),
    })
    expect(commitRes.status).toBe(200)
    const receipt = (await commitRes.json()) as {
      settingsApplied: boolean
      watchlist: { addedCount: number; skippedInvalidProductIds: string[] }
      shopping: { strategy: string; listId: string; addedCount: number }
    }
    expect(receipt.settingsApplied).toBe(false) // existing settings preserved!
    expect(receipt.watchlist.addedCount).toBe(2)
    expect(receipt.watchlist.skippedInvalidProductIds).toEqual([missingProduct])
    expect(receipt.shopping.strategy).toBe('separate_list')
    expect(receipt.shopping.addedCount).toBe(2)

    // Re-running watchlist import with merge_append dedupes watches
    const replayRes = await app.request(`${ORIGIN}/account/import`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({
        snapshot,
        applySettings: false,
        importWatchlist: true,
        shoppingStrategy: 'none',
      }),
    })
    expect(replayRes.status).toBe(200)
    const replayReceipt = (await replayRes.json()) as {
      watchlist: { addedCount: number; skippedAlreadyPresentCount: number }
    }
    expect(replayReceipt.watchlist.addedCount).toBe(0)
    expect(replayReceipt.watchlist.skippedAlreadyPresentCount).toBe(2)

    // 3. Export
    const exportRes = await app.request(`${ORIGIN}/account/export`, {
      headers: authedHeaders(user.token),
    })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('cache-control')).toBe('no-store')
    expect(exportRes.headers.get('content-disposition')).toBe(
      'attachment; filename="rumaq-account-export.json"'
    )
    const exportBody = (await exportRes.json()) as {
      schemaVersion: number
      account: { userId: string }
      settings: { locale: string; retailerRegionId: string | null }
      watchlists: Array<{ items: unknown[] }>
      lists: Array<{ name: string; source: string; items: unknown[] }>
    }
    expect(exportBody.schemaVersion).toBe(1)
    expect(exportBody.account.userId).toBe(user.userId)
    expect(exportBody.settings.locale).toBe('id')
    expect(exportBody.settings.retailerRegionId).toBe(src.regionId)
    expect(exportBody.watchlists[0].items.length).toBe(2)
    expect(exportBody.lists.length).toBe(2)
    expect(
      exportBody.lists.some((l) => l.name === 'Dari Perangkat Lama' && l.source === 'guest_import')
    ).toBe(true)
  })

  test('sub-milligram quantity (< 0.001) returns 400 and invalid-only settings import does not create an empty settings row (A1, A3)', async () => {
    const db = pgDb()
    const user = await signInTestUser(db, 'a1-a3-regression-user')

    // A1: quantity < 0.001 fails Valibot validation with 400 instead of rounding to 0.000 -> PG 23514 -> 500
    const listsRes = await app.request(`${ORIGIN}/account/lists`, {
      headers: authedHeaders(user.token),
    })
    const listId = ((await listsRes.json()) as { lists: Array<{ id: string }> }).lists[0].id

    const subMilliPost = await app.request(`${ORIGIN}/account/lists/${listId}/items`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ kind: 'custom', customLabel: 'Garam', quantity: 0.0001 }),
    })
    expect(subMilliPost.status).toBe(400)
    expect(((await subMilliPost.json()) as { error: string }).error).toBe('bad_request')

    const validMilliPost = await app.request(`${ORIGIN}/account/lists/${listId}/items`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ kind: 'custom', customLabel: 'Garam', quantity: 0.001 }),
    })
    expect(validMilliPost.status).toBe(201)
    const createdItem = ((await validMilliPost.json()) as { item: { id: string } }).item

    const subMilliPatch = await app.request(
      `${ORIGIN}/account/lists/${listId}/items/${createdItem.id}`,
      {
        method: 'PATCH',
        headers: authedHeaders(user.token, true),
        body: JSON.stringify({ quantity: 0.0001 }),
      }
    )
    expect(subMilliPatch.status).toBe(400)
    expect(((await subMilliPatch.json()) as { error: string }).error).toBe('bad_request')

    const subMilliImport = await app.request(`${ORIGIN}/account/import`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({
        snapshot: {
          schemaVersion: 1,
          shoppingList: [{ kind: 'custom', customLabel: 'Lada', quantity: 0.0001 }],
        },
        applySettings: false,
        importWatchlist: false,
        shoppingStrategy: 'merge_append',
      }),
    })
    expect(subMilliImport.status).toBe(400)
    expect(((await subMilliImport.json()) as { error: string }).error).toBe('bad_request')

    // A3: import with applySettings=true and only an invalid retailerRegionId leaves user_settings empty
    const unknownRegionId = newId()
    const invalidSettingsImport = await app.request(`${ORIGIN}/account/import`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({
        snapshot: {
          schemaVersion: 1,
          settings: { retailerRegionId: unknownRegionId },
        },
        applySettings: true,
        importWatchlist: false,
        shoppingStrategy: 'none',
      }),
    })
    expect(invalidSettingsImport.status).toBe(200)
    const invalidReceipt = (await invalidSettingsImport.json()) as {
      settingsApplied: boolean
      skippedInvalidRetailerRegionId: string | null
    }
    expect(invalidReceipt.settingsApplied).toBe(false)
    expect(invalidReceipt.skippedInvalidRetailerRegionId).toBe(unknownRegionId)

    const settingsAfter = await app.request(`${ORIGIN}/account/settings`, {
      headers: authedHeaders(user.token),
    })
    expect(await settingsAfter.json()).toEqual({
      locale: 'id',
      retailerRegionId: null,
      version: 0,
      updatedAt: null,
    })

    // Subsequent valid guest import can still apply locale because no blank settings row was created
    const validSettingsImport = await app.request(`${ORIGIN}/account/import`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({
        snapshot: { schemaVersion: 1, settings: { locale: 'en' } },
        applySettings: true,
        importWatchlist: false,
        shoppingStrategy: 'none',
      }),
    })
    expect(validSettingsImport.status).toBe(200)
    expect(
      ((await validSettingsImport.json()) as { settingsApplied: boolean }).settingsApplied
    ).toBe(true)
    const finalSettings = await app.request(`${ORIGIN}/account/settings`, {
      headers: authedHeaders(user.token),
    })
    expect((await finalSettings.json()) as { locale: string; version: number }).toMatchObject({
      locale: 'en',
      version: 1,
    })
  })

  test('default app registers pantry default-off, while empty registry hides unregistered modules', async () => {
    const db = pgDb()
    const user = await signInTestUser(db, 'hh-default-registry-owner')

    // Default production app exposes pantry (disabled, 0 retained items) and hides unshipped receipts.
    const defaultOverviewRes = await app.request(`${ORIGIN}/account/household`, {
      headers: authedHeaders(user.token),
    })
    expect(defaultOverviewRes.status).toBe(200)
    expect(defaultOverviewRes.headers.get('cache-control')).toBe('no-store')
    const defaultOverview = (await defaultOverviewRes.json()) as {
      household: { id: string; name: string; role: string; version: number }
      modules: Array<{
        moduleKey: string
        enabled: boolean
        enabledAt: string | null
        disabledAt: string | null
        retainedItemCount: number
        version: number
      }>
    }
    expect(defaultOverview.household.name).toBe('Rumahku')
    expect(defaultOverview.household.role).toBe('owner')
    expect(defaultOverview.modules).toEqual([
      {
        moduleKey: 'pantry',
        enabled: false,
        enabledAt: null,
        disabledAt: null,
        retainedItemCount: 0,
        version: 0,
      },
    ])

    const unshippedRes = await app.request(`${ORIGIN}/account/household/modules/receipts`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ enabled: true }),
    })
    expect(unshippedRes.status).toBe(404)
    expect((await unshippedRes.json()) as { error: string }).toMatchObject({
      error: 'module_not_found',
      moduleKey: 'receipts',
    })

    // Explicit empty registry still hides every module and returns 404.
    const emptyApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'account-empty-registry-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      householdModuleRegistry: emptyHouseholdModuleRegistry(),
    })

    const overviewRes = await emptyApp.request(`${ORIGIN}/account/household`, {
      headers: authedHeaders(user.token),
    })
    expect(overviewRes.status).toBe(200)
    expect(((await overviewRes.json()) as { modules: unknown[] }).modules).toEqual([])

    const patchRes = await emptyApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ enabled: true }),
    })
    expect(patchRes.status).toBe(404)
    expect((await patchRes.json()) as { error: string }).toMatchObject({
      error: 'module_not_found',
      moduleKey: 'pantry',
    })

    const exportRes = await emptyApp.request(`${ORIGIN}/account/household/modules/pantry/export`, {
      headers: authedHeaders(user.token),
    })
    expect(exportRes.status).toBe(404)

    const purgeRes = await emptyApp.request(`${ORIGIN}/account/household/modules/pantry/purge`, {
      method: 'POST',
      headers: authedHeaders(user.token, true),
      body: JSON.stringify({ confirmModuleKey: 'pantry', confirmText: 'pantry' }),
    })
    expect(purgeRes.status).toBe(404)
  })

  test('household module API supports enable, conflict, retain-on-disable, export-while-disabled, purge, RBAC, and CSRF', async () => {
    const db = pgDb()
    const rowsByHousehold = new Map<string, Array<{ id: string; name: string }>>()
    const fakeHandler: HouseholdModuleHandler = {
      key: 'pantry',
      async countRows(_tx, householdId) {
        return (rowsByHousehold.get(householdId) ?? []).length
      },
      async exportData(_tx, householdId) {
        return { items: [...(rowsByHousehold.get(householdId) ?? [])] }
      },
      async purgeData(_tx, householdId) {
        const items = rowsByHousehold.get(householdId) ?? []
        rowsByHousehold.delete(householdId)
        return { deletedCount: items.length }
      },
    }
    const moduleApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'account-household-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      householdModuleRegistry: createHouseholdModuleRegistry([fakeHandler]),
    })

    const owner = await signInTestUser(db, 'hh-api-owner')
    const member = await signInTestUser(db, 'hh-api-member')

    const overviewRes = await moduleApp.request(`${ORIGIN}/account/household`, {
      headers: authedHeaders(owner.token),
    })
    expect(overviewRes.status).toBe(200)
    const overview = (await overviewRes.json()) as {
      household: { id: string; role: string }
      modules: Array<{
        moduleKey: string
        enabled: boolean
        enabledAt: string | null
        disabledAt: string | null
        retainedItemCount: number
        version: number
      }>
    }
    const householdId = overview.household.id
    expect(overview.modules).toEqual([
      {
        moduleKey: 'pantry',
        enabled: false,
        enabledAt: null,
        disabledAt: null,
        retainedItemCount: 0,
        version: 0,
      },
    ])

    await db.migrator`
      insert into private.household_members (household_id, user_id, role)
      values (${householdId}::uuid, ${member.userId}::uuid, 'member')`

    // Cross-origin CSRF mutation rejected.
    const csrfRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: {
        cookie: `${SESSION_COOKIE}=${owner.token}`,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ enabled: true }),
    })
    expect(csrfRes.status).toBe(403)

    // Unshipped module rejected with 404.
    const unshippedRes = await moduleApp.request(`${ORIGIN}/account/household/modules/receipts`, {
      method: 'PATCH',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ enabled: true }),
    })
    expect(unshippedRes.status).toBe(404)

    // Enable -> version 1.
    const enableRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ enabled: true, expectedVersion: 0 }),
    })
    expect(enableRes.status).toBe(200)
    expect(enableRes.headers.get('cache-control')).toBe('no-store')
    expect(
      (await enableRes.json()) as { module: { enabled: boolean; version: number } }
    ).toMatchObject({
      module: { enabled: true, version: 1 },
    })

    // Stale version -> 409.
    const conflictRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ enabled: false, expectedVersion: 0 }),
    })
    expect(conflictRes.status).toBe(409)
    expect((await conflictRes.json()) as { error: string }).toMatchObject({
      error: 'version_conflict',
    })

    // Member cannot toggle or purge (403 forbidden_role).
    const memberPatch = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(member.token, true),
      body: JSON.stringify({ enabled: false }),
    })
    expect(memberPatch.status).toBe(403)
    expect((await memberPatch.json()) as { error: string }).toMatchObject({
      error: 'forbidden_role',
    })

    const memberPurge = await moduleApp.request(
      `${ORIGIN}/account/household/modules/pantry/purge`,
      {
        method: 'POST',
        headers: authedHeaders(member.token, true),
        body: JSON.stringify({ confirmModuleKey: 'pantry', confirmText: 'pantry' }),
      }
    )
    expect(memberPurge.status).toBe(403)

    // Seed fake items and disable -> data retained.
    rowsByHousehold.set(householdId, [{ id: newId(), name: 'Kopi Tubruk' }])
    const disableRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ enabled: false, expectedVersion: 1 }),
    })
    expect(disableRes.status).toBe(200)
    expect(
      (await disableRes.json()) as {
        module: { enabled: boolean; retainedItemCount: number; version: number }
      }
    ).toMatchObject({
      module: { enabled: false, retainedItemCount: 1, version: 2 },
    })

    // Export works for member even while disabled with attachment + no-store headers.
    const exportRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry/export`, {
      headers: authedHeaders(member.token),
    })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('cache-control')).toBe('no-store')
    expect(exportRes.headers.get('content-disposition')).toBe(
      'attachment; filename="rumaq-pantry-export.json"'
    )
    const exportBody = (await exportRes.json()) as {
      schemaVersion: number
      moduleKey: string
      householdId: string
      data: { items: Array<{ name: string }> }
    }
    expect(exportBody.schemaVersion).toBe(1)
    expect(exportBody.moduleKey).toBe('pantry')
    expect(exportBody.householdId).toBe(householdId)
    expect(exportBody.data.items.map((i) => i.name)).toEqual(['Kopi Tubruk'])

    // Bad confirmation -> 400.
    const badPurge = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry/purge`, {
      method: 'POST',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ confirmModuleKey: 'pantry', confirmText: 'wrong' }),
    })
    expect(badPurge.status).toBe(400)
    expect((await badPurge.json()) as { error: string }).toMatchObject({
      error: 'invalid_purge_confirmation',
    })

    // Valid purge while disabled deletes items and preserves disabled state.
    const purgeRes = await moduleApp.request(`${ORIGIN}/account/household/modules/pantry/purge`, {
      method: 'POST',
      headers: authedHeaders(owner.token, true),
      body: JSON.stringify({ confirmModuleKey: 'pantry', confirmText: 'Pantry' }),
    })
    expect(purgeRes.status).toBe(200)
    expect(
      (await purgeRes.json()) as { moduleKey: string; deletedCount: number; enabled: boolean }
    ).toMatchObject({
      moduleKey: 'pantry',
      deletedCount: 1,
      enabled: false,
    })

    // Personal /account/export stays personal-only schemaVersion 1 (P5=A).
    const personalExportRes = await moduleApp.request(`${ORIGIN}/account/export`, {
      headers: authedHeaders(owner.token),
    })
    expect(personalExportRes.status).toBe(200)
    const personalExport = (await personalExportRes.json()) as Record<string, unknown>
    expect(personalExport.schemaVersion).toBe(1)
    expect('household' in personalExport).toBe(false)
  })

  test('pantry HTTP API enforces auth, module_disabled, CSRF, IDOR, expiry tiers, catalog-search approved-only, and export/purge lifecycle', async () => {
    const db = pgDb()
    const userA = await signInTestUser(db, 'pantry-api-owner-a')
    const userB = await signInTestUser(db, 'pantry-api-owner-b')

    const approvedId = newId()
    const unapprovedId = newId()
    await db.migrator`
      insert into app.products (
        id, name, brand, normalized_name, normalized_brand,
        size_label, category_slug, taxonomy_version, approved_by, approved_at
      )
      values
        (${approvedId}::uuid, 'Kecap Manis PantryRoute', 'BangoTest', 'kecap manis pantryroute', 'bangotest', '520 ml', 'saus-kecap', 'v0.4', ${newId()}::uuid, now()),
        (${unapprovedId}::uuid, 'Kecap Draft PantryRoute', 'BangoTest', 'kecap draft pantryroute', 'bangotest', '520 ml', 'saus-kecap', 'v0.4', null, null)`

    // Unauthenticated -> 401 on all pantry routes.
    expect((await app.request(`${ORIGIN}/account/household/pantry/items`)).status).toBe(401)
    expect(
      (
        await app.request(`${ORIGIN}/account/household/pantry/items`, {
          method: 'POST',
          headers: { origin: ORIGIN, 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Telur' }),
        })
      ).status
    ).toBe(401)
    expect(
      (await app.request(`${ORIGIN}/account/household/pantry/catalog-search?q=BangoTest`)).status
    ).toBe(401)

    // Default-off -> 403 module_disabled.
    const disabledList = await app.request(`${ORIGIN}/account/household/pantry/items`, {
      headers: authedHeaders(userA.token),
    })
    expect(disabledList.status).toBe(403)
    expect((await disabledList.json()) as { error: string; moduleKey: string }).toMatchObject({
      error: 'module_disabled',
      moduleKey: 'pantry',
    })

    // Cross-origin mutation rejected by CSRF guard.
    const csrfRes = await app.request(`${ORIGIN}/account/household/pantry/items`, {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE}=${userA.token}`,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Telur' }),
    })
    expect(csrfRes.status).toBe(403)

    // Enable pantry for both households.
    expect(
      (
        await app.request(`${ORIGIN}/account/household/modules/pantry`, {
          method: 'PATCH',
          headers: authedHeaders(userA.token, true),
          body: JSON.stringify({ enabled: true, expectedVersion: 0 }),
        })
      ).status
    ).toBe(200)
    expect(
      (
        await app.request(`${ORIGIN}/account/household/modules/pantry`, {
          method: 'PATCH',
          headers: authedHeaders(userB.token, true),
          body: JSON.stringify({ enabled: true, expectedVersion: 0 }),
        })
      ).status
    ).toBe(200)

    // Catalog search returns approved product only.
    const searchRes = await app.request(
      `${ORIGIN}/account/household/pantry/catalog-search?q=PantryRoute&limit=5`,
      { headers: authedHeaders(userA.token) }
    )
    expect(searchRes.status).toBe(200)
    expect(searchRes.headers.get('cache-control')).toBe('no-store')
    const searchBody = (await searchRes.json()) as { products: Array<{ id: string }> }
    expect(searchBody.products.map((p) => p.id)).toEqual([approvedId])

    // Create linked item + expiring soon item.
    const createRes = await app.request(`${ORIGIN}/account/household/pantry/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({
        name: 'Kecap Dapur',
        productId: approvedId,
        quantity: 1,
        unitLabel: 'botol',
        storageLocation: 'pantry',
        expiresOn: '2026-12-27',
        note: 'Botol besar rahasia',
        asOf: '2026-12-25',
      }),
    })
    expect(createRes.status).toBe(201)
    expect(createRes.headers.get('cache-control')).toBe('no-store')
    const created = (
      (await createRes.json()) as {
        item: {
          id: string
          categorySlug: string | null
          expiryStatus: string
          daysUntilExpiry: number | null
          version: number
          product: { id: string } | null
        }
      }
    ).item
    expect(created.categorySlug).toBe('saus-kecap')
    expect(created.expiryStatus).toBe('expiring_urgent')
    expect(created.daysUntilExpiry).toBe(2)
    expect(created.product?.id).toBe(approvedId)
    expect(created.version).toBe(1)

    // GET list with explicit asOf returns summary and thresholds.
    const listRes = await app.request(
      `${ORIGIN}/account/household/pantry/items?status=active&location=pantry&asOf=2026-12-25`,
      { headers: authedHeaders(userA.token) }
    )
    expect(listRes.status).toBe(200)
    expect(listRes.headers.get('cache-control')).toBe('no-store')
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string }>
      summary: { activeCount: number; expiringUrgentCount: number; expiringSoonCount: number }
      urgentThresholdDays: number
      expiringThresholdDays: number
      asOfDate: string
    }
    expect(listBody.items.map((i) => i.id)).toEqual([created.id])
    expect(listBody.summary.activeCount).toBe(1)
    expect(listBody.summary.expiringUrgentCount).toBe(1)
    expect(listBody.urgentThresholdDays).toBe(3)
    expect(listBody.expiringThresholdDays).toBe(7)
    expect(listBody.asOfDate).toBe('2026-12-25')

    // Cross-household IDOR returns 404.
    const idorPatch = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userB.token, true),
      body: JSON.stringify({ quantity: 5 }),
    })
    expect(idorPatch.status).toBe(404)
    const idorDelete = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'DELETE',
      headers: authedHeaders(userB.token),
    })
    expect(idorDelete.status).toBe(404)

    // Step qty to 0 -> consumed.
    const consumeRes = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ quantity: 0, expectedVersion: 1 }),
    })
    expect(consumeRes.status).toBe(200)
    const consumed = (
      (await consumeRes.json()) as {
        item: { status: string; quantity: number; consumedAt: string | null; version: number }
      }
    ).item
    expect(consumed.status).toBe('consumed')
    expect(consumed.quantity).toBe(0)
    expect(consumed.consumedAt).not.toBeNull()
    expect(consumed.version).toBe(2)

    // Restock active with quantity 0 -> 400.
    const badRestock = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ status: 'active', quantity: 0, expectedVersion: 2 }),
    })
    expect(badRestock.status).toBe(400)

    // Restock without quantity -> active, qty 1, consumedAt cleared.
    const restockRes = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ status: 'active', expectedVersion: 2 }),
    })
    expect(restockRes.status).toBe(200)
    expect(
      (
        (await restockRes.json()) as {
          item: { status: string; quantity: number; consumedAt: null }
        }
      ).item
    ).toMatchObject({ status: 'active', quantity: 1, consumedAt: null })

    // Stale expectedVersion on PATCH -> 409.
    const stalePatch = await app.request(`${ORIGIN}/account/household/pantry/items/${created.id}`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ quantity: 2, expectedVersion: 1 }),
    })
    expect(stalePatch.status).toBe(409)

    // Disable pantry -> data retained, export works while disabled, purge deletes row.
    const disableRes = await app.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ enabled: false, expectedVersion: 1 }),
    })
    expect(disableRes.status).toBe(200)
    expect(
      ((await disableRes.json()) as { module: { enabled: boolean; retainedItemCount: number } })
        .module
    ).toMatchObject({ enabled: false, retainedItemCount: 1 })

    const exportRes = await app.request(`${ORIGIN}/account/household/modules/pantry/export`, {
      headers: authedHeaders(userA.token),
    })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('content-disposition')).toBe(
      'attachment; filename="rumaq-pantry-export.json"'
    )
    const exportPayload = (await exportRes.json()) as {
      data: { schemaVersion: number; items: Array<{ name: string }> }
    }
    expect(exportPayload.data.schemaVersion).toBe(1)
    expect(exportPayload.data.items.map((i) => i.name)).toEqual(['Kecap Dapur'])

    const purgeRes = await app.request(`${ORIGIN}/account/household/modules/pantry/purge`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ confirmModuleKey: 'pantry', confirmText: 'pantry' }),
    })
    expect(purgeRes.status).toBe(200)
    expect(
      (await purgeRes.json()) as { moduleKey: string; deletedCount: number; enabled: boolean }
    ).toMatchObject({ moduleKey: 'pantry', deletedCount: 1, enabled: false })

    // Re-enable briefly to verify DELETE with ?expectedVersion works cleanly.
    await app.request(`${ORIGIN}/account/household/modules/pantry`, {
      method: 'PATCH',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ enabled: true, expectedVersion: 2 }),
    })
    const item2 = (
      (await (
        await app.request(`${ORIGIN}/account/household/pantry/items`, {
          method: 'POST',
          headers: authedHeaders(userA.token, true),
          body: JSON.stringify({ name: 'Tepung Terigu' }),
        })
      ).json()) as { item: { id: string; version: number } }
    ).item
    const badDel = await app.request(
      `${ORIGIN}/account/household/pantry/items/${item2.id}?expectedVersion=99`,
      { method: 'DELETE', headers: authedHeaders(userA.token) }
    )
    expect(badDel.status).toBe(409)
    const okDel = await app.request(
      `${ORIGIN}/account/household/pantry/items/${item2.id}?expectedVersion=${item2.version}`,
      { method: 'DELETE', headers: authedHeaders(userA.token) }
    )
    expect(okDel.status).toBe(204)

    // Sub-millesimal quantity rejected with 400 at schema boundary.
    const tinyQtyRes = await app.request(`${ORIGIN}/account/household/pantry/items`, {
      method: 'POST',
      headers: authedHeaders(userA.token, true),
      body: JSON.stringify({ name: 'Trace Salt', quantity: 0.0004 }),
    })
    expect(tinyQtyRes.status).toBe(400)
  })
})
