// The OIDC provider port (design decision 23): the provider library
// sits behind this interface and nothing else in the server names one.
// No refresh token is ever stored: AutQ issues none to interactive
// clients ("an ID token and nothing else"), and Phase 2 has no use for
// one. The fake for tests lives in test-support; the openid-client
// adapter is its own PR, after the Bun spike, in platform/auth/oidc.ts.

export type OidcIdentity = {
  readonly issuer: string
  readonly subject: string
  readonly email: string | null
}

export interface ProviderPort {
  authorizationUrl(redirectUri: string, state: string, codeChallenge: string): string
  exchangeCode(code: string, redirectUri: string, codeVerifier: string): Promise<OidcIdentity>
}
