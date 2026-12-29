import { describe, expect, it } from 'bun:test'
import { fakeProvider } from './fake-provider'

const identity = {
  issuer: 'https://autq-staging.test',
  subject: 'subject-1',
  email: 'user@example.test',
}

describe('the fake provider port', () => {
  it('the authorization url carries the redirect, state, nonce and code challenge', () => {
    const url = fakeProvider(identity).authorizationUrl(
      'http://rumaq.test/account/callback',
      'state-7',
      'nonce-7',
      'challenge-7'
    )
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://fake-idp.test/authorize')
    expect(parsed.searchParams.get('redirect_uri')).toBe('http://rumaq.test/account/callback')
    expect(parsed.searchParams.get('state')).toBe('state-7')
    expect(parsed.searchParams.get('nonce')).toBe('nonce-7')
    expect(parsed.searchParams.get('code_challenge')).toBe('challenge-7')
    // No prompt on the plain sign-in entry; the switch-account prompt (#1218)
    // rides along only when the caller passes it.
    expect(parsed.searchParams.get('prompt')).toBeNull()
    const withPrompt = fakeProvider(identity).authorizationUrl(
      'http://rumaq.test/account/callback',
      'state-7',
      'nonce-7',
      'challenge-7',
      'select_account'
    )
    expect(new URL(withPrompt).searchParams.get('prompt')).toBe('select_account')
  })

  it('the one code with the issued nonce resolves to the identity, anything else throws', async () => {
    const provider = fakeProvider(identity)
    provider.authorizationUrl(
      'http://rumaq.test/account/callback',
      'state-7',
      'nonce-7',
      'challenge-7'
    )
    expect(
      await provider.exchangeCode(
        'the-one-code',
        'http://rumaq.test/account/callback',
        'verifier',
        'nonce-7'
      )
    ).toEqual(identity)
    await expect(
      provider.exchangeCode(
        'the-one-code',
        'http://rumaq.test/account/callback',
        'verifier',
        'other'
      )
    ).rejects.toThrow('fake provider: nonce mismatch')
    await expect(
      provider.exchangeCode(
        'wrong-code',
        'http://rumaq.test/account/callback',
        'verifier',
        'nonce-7'
      )
    ).rejects.toThrow('fake provider: unknown code')
  })
})
