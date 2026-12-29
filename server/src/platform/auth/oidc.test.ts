import { describe, expect, test } from 'bun:test'
import {
  FAKE_ISSUER_CLIENT_ID,
  FAKE_ISSUER_EMAIL,
  FAKE_ISSUER_SUBJECT,
  startFakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import { createOidcProvider } from './oidc'

// The adapter against the loopback fake issuer (the graduated spike):
// discovery at construction, the authorization URL's PKCE S256 + state +
// nonce shape, and the full code exchange with a JWKS-verified ES256
// id_token. Pure — no PG.

const REDIRECT_URI = 'http://127.0.0.1:8095/account/callback'

function b64u(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function randomB64u(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return b64u(bytes)
}

// An independent S256 (RFC 7636) spelling, so the challenge the test
// plants is not derived from the adapter's own code path.
async function pkceS256(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  )
  return b64u(digest)
}

// openid-client surfaces oauth4webapi's INVALID_RESPONSE errors as a
// generic 'invalid response encountered'; the specific text rides on
// the cause.
async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('the promise resolved instead of rejecting')
}

describe('the openid-client adapter', () => {
  test('the authorization url carries the client, PKCE S256, state and nonce', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const challenge = await pkceS256('verifier-7')
      const url = new URL(provider.authorizationUrl(REDIRECT_URI, 'state-7', 'nonce-7', challenge))
      expect(url.origin + url.pathname).toBe(`${issuer.url}/authorize`)
      expect(url.searchParams.get('client_id')).toBe(FAKE_ISSUER_CLIENT_ID)
      expect(url.searchParams.get('response_type')).toBe('code')
      expect(url.searchParams.get('scope')).toBe('openid')
      expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
      expect(url.searchParams.get('state')).toBe('state-7')
      expect(url.searchParams.get('nonce')).toBe('nonce-7')
      expect(url.searchParams.get('code_challenge')).toBe(challenge)
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    } finally {
      issuer.stop()
    }
  })

  test('the switch-account prompt rides along only when the caller passes it (#1218)', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const challenge = await pkceS256('verifier-prompt')
      // Profile's switch-account entry asks the provider for its account
      // picker over an existing SSO session.
      const url = new URL(
        provider.authorizationUrl(REDIRECT_URI, 'state-p', 'nonce-p', challenge, 'select_account')
      )
      expect(url.searchParams.get('prompt')).toBe('select_account')
      // The plain sign-in request stays byte-identical: no prompt parameter.
      const plain = new URL(
        provider.authorizationUrl(REDIRECT_URI, 'state-p', 'nonce-p', challenge)
      )
      expect(plain.searchParams.get('prompt')).toBeNull()
    } finally {
      issuer.stop()
    }
  })

  test('the full code flow resolves the identity through a JWKS-verified id_token', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const verifier = randomB64u(32)
      const state = randomB64u(16)
      const nonce = randomB64u(16)
      const authorizationUrl = provider.authorizationUrl(
        REDIRECT_URI,
        state,
        nonce,
        await pkceS256(verifier)
      )
      // The fake issuer answers the authorization request with the 302 a
      // browser would receive; its code is single-use and PKCE-bound.
      const hop = await fetch(authorizationUrl, { redirect: 'manual' })
      const callbackUrl = new URL(hop.headers.get('location') as string)
      expect(callbackUrl.searchParams.get('state')).toBe(state)
      // RFC 9207 (the AA3 live-pass defect): the default fake is the
      // AutQ-shaped issuer — its redirect carries iss — so the exchange
      // must carry it through or the library fail-closes before any
      // token request.
      expect(callbackUrl.searchParams.get('iss')).toBe(issuer.url)
      const identity = await provider.exchangeCode(
        callbackUrl.searchParams.get('code') as string,
        REDIRECT_URI,
        verifier,
        nonce,
        callbackUrl.searchParams.get('iss') as string
      )
      expect(identity).toEqual({
        issuer: issuer.url,
        subject: FAKE_ISSUER_SUBJECT,
        email: FAKE_ISSUER_EMAIL,
      })
    } finally {
      issuer.stop()
    }
  })

  test('a wrong nonce and an unknown code are rejected', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const verifier = randomB64u(32)
      const nonce = randomB64u(16)
      const authorizationUrl = provider.authorizationUrl(
        REDIRECT_URI,
        'state-8',
        nonce,
        await pkceS256(verifier)
      )
      const hop = await fetch(authorizationUrl, { redirect: 'manual' })
      const callbackUrl = new URL(hop.headers.get('location') as string)
      const code = callbackUrl.searchParams.get('code') as string
      const iss = callbackUrl.searchParams.get('iss') as string
      // The token endpoint accepts the PKCE exchange, but the id_token's
      // nonce claim does not match the expected one.
      await expect(
        provider.exchangeCode(code, REDIRECT_URI, verifier, 'a-different-nonce', iss)
      ).rejects.toThrow()
      // The issuer answers invalid_grant for a code it never issued.
      await expect(
        provider.exchangeCode('no-such-code', REDIRECT_URI, verifier, nonce, iss)
      ).rejects.toThrow()
      // RFC 6749 §4.1.3: the token exchange must carry the authorize
      // request's redirect_uri verbatim — on a fresh code, since the
      // first exchange consumed this one at the PKCE check.
      const secondHop = await fetch(
        provider.authorizationUrl(REDIRECT_URI, 'state-9', nonce, await pkceS256(verifier)),
        { redirect: 'manual' }
      )
      const freshCode = new URL(secondHop.headers.get('location') as string).searchParams.get(
        'code'
      ) as string
      await expect(
        provider.exchangeCode(freshCode, `${REDIRECT_URI}-tampered`, verifier, nonce, iss)
      ).rejects.toThrow()
    } finally {
      issuer.stop()
    }
  })

  test('an omitted iss fails closed when the issuer advertises the parameter', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const verifier = randomB64u(32)
      const nonce = randomB64u(16)
      const authorizationUrl = provider.authorizationUrl(
        REDIRECT_URI,
        'state-10',
        nonce,
        await pkceS256(verifier)
      )
      const hop = await fetch(authorizationUrl, { redirect: 'manual' })
      const callbackUrl = new URL(hop.headers.get('location') as string)
      expect(callbackUrl.searchParams.get('iss')).toBe(issuer.url)
      // The issuer advertises the parameter but the callback dropped it:
      // the grant fail-closes before any token request — the AA3 defect's
      // exact shape, a dropped iss on the route's reconstructed URL.
      const omitted = await rejectionOf(
        provider.exchangeCode(
          callbackUrl.searchParams.get('code') as string,
          REDIRECT_URI,
          verifier,
          nonce
        )
      )
      expect(omitted.message).toBe('invalid response encountered')
      expect((omitted.cause as Error).message).toBe('response parameter "iss" (issuer) missing')
    } finally {
      issuer.stop()
    }
  })

  test('a forged iss fails the exchange', async () => {
    const issuer = await startFakeOidcIssuer()
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const verifier = randomB64u(32)
      const nonce = randomB64u(16)
      const authorizationUrl = provider.authorizationUrl(
        REDIRECT_URI,
        'state-11',
        nonce,
        await pkceS256(verifier)
      )
      const hop = await fetch(authorizationUrl, { redirect: 'manual' })
      const callbackUrl = new URL(hop.headers.get('location') as string)
      const forged = await rejectionOf(
        provider.exchangeCode(
          callbackUrl.searchParams.get('code') as string,
          REDIRECT_URI,
          verifier,
          nonce,
          'https://not-the-issuer.test'
        )
      )
      expect(forged.message).toBe('invalid response encountered')
      expect((forged.cause as Error).message).toBe(
        'unexpected "iss" (issuer) response parameter value'
      )
    } finally {
      issuer.stop()
    }
  })

  test('an issuer that does not advertise the parameter accepts an iss-less callback', async () => {
    const issuer = await startFakeOidcIssuer({ issParameter: false })
    try {
      const provider = await createOidcProvider({
        issuer: issuer.url,
        clientId: FAKE_ISSUER_CLIENT_ID,
      })
      const verifier = randomB64u(32)
      const nonce = randomB64u(16)
      const authorizationUrl = provider.authorizationUrl(
        REDIRECT_URI,
        'state-12',
        nonce,
        await pkceS256(verifier)
      )
      const hop = await fetch(authorizationUrl, { redirect: 'manual' })
      const callbackUrl = new URL(hop.headers.get('location') as string)
      // No iss rode on the redirect, and the exchange resolves without
      // one: the parameter is optional because an issuer that does not
      // advertise it sends none (RFC 9207).
      expect(callbackUrl.searchParams.get('iss')).toBeNull()
      const identity = await provider.exchangeCode(
        callbackUrl.searchParams.get('code') as string,
        REDIRECT_URI,
        verifier,
        nonce
      )
      expect(identity).toEqual({
        issuer: issuer.url,
        subject: FAKE_ISSUER_SUBJECT,
        email: FAKE_ISSUER_EMAIL,
      })
    } finally {
      issuer.stop()
    }
  })
})
