import type { OidcIdentity, ProviderPort } from '../src/platform/auth'

// The deterministic, network-free fake of the provider port: the sign-in
// route drives the same interface the real adapter will.
export function fakeProvider(identity: OidcIdentity): ProviderPort {
  return {
    authorizationUrl(redirectUri, state, codeChallenge) {
      const url = new URL('https://fake-idp.test/authorize')
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('state', state)
      url.searchParams.set('code_challenge', codeChallenge)
      return String(url)
    },
    async exchangeCode(code) {
      if (code !== 'the-one-code') throw new Error('fake provider: unknown code')
      return identity
    },
  }
}
