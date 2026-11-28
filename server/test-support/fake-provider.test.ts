import { describe, expect, it } from 'bun:test'
import { fakeProvider } from './fake-provider'

const identity = {
  issuer: 'https://autq-staging.test',
  subject: 'subject-1',
  email: 'user@example.test',
}

describe('the fake provider port', () => {
  it('the authorization url carries the redirect, state and code challenge', () => {
    const url = fakeProvider(identity).authorizationUrl(
      'http://rumaq.test/account/callback',
      'state-7',
      'challenge-7'
    )
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://fake-idp.test/authorize')
    expect(parsed.searchParams.get('redirect_uri')).toBe('http://rumaq.test/account/callback')
    expect(parsed.searchParams.get('state')).toBe('state-7')
    expect(parsed.searchParams.get('code_challenge')).toBe('challenge-7')
  })

  it('the one code resolves to the identity and any other code throws', async () => {
    const provider = fakeProvider(identity)
    expect(
      await provider.exchangeCode('the-one-code', 'http://rumaq.test/account/callback', 'verifier')
    ).toEqual(identity)
    expect(
      provider.exchangeCode('wrong-code', 'http://rumaq.test/account/callback', 'verifier')
    ).rejects.toThrow('fake provider: unknown code')
  })
})
