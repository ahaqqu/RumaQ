import type { OidcIdentity, ProviderPort } from '../src/platform/auth'

// The deterministic, network-free fake of the provider port: the sign-in
// route drives the same interface the real adapter will. The nonce is
// echoed into the authorization URL and checked at exchange (plan-R5
// amendment A4).
export function fakeProvider(identity: OidcIdentity): ProviderPort {
  let issuedNonce: string | null = null
  return {
    authorizationUrl(redirectUri, state, nonce, codeChallenge, prompt) {
      issuedNonce = nonce
      const url = new URL('https://fake-idp.test/authorize')
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('state', state)
      url.searchParams.set('nonce', nonce)
      url.searchParams.set('code_challenge', codeChallenge)
      if (prompt !== undefined) url.searchParams.set('prompt', prompt)
      return String(url)
    },
    async exchangeCode(code, _redirectUri, _codeVerifier, nonce) {
      if (code !== 'the-one-code') throw new Error('fake provider: unknown code')
      if (issuedNonce === null || nonce !== issuedNonce) {
        throw new Error('fake provider: nonce mismatch')
      }
      return identity
    },
  }
}
