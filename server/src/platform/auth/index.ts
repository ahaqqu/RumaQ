// The OIDC provider port (design decision 23): the provider library
// sits behind this interface and nothing else in the server names one
// (architecture R14 pins openid-client to platform/auth). No refresh
// token is ever stored: AutQ issues none to interactive clients ("an ID
// token and nothing else"), and Phase 2 has no use for one. The fake for
// tests lives in test-support; the openid-client adapter is
// platform/auth/oidc.ts (plan-R5 PR-2).

export type OidcIdentity = {
  readonly issuer: string
  readonly subject: string
  readonly email: string | null
}

// The nonce rides with every leg of the flow (plan-R5 amendment A4): it
// is generated per sign-in, carried in the authorization URL, echoed
// back in the id_token and validated by exchangeCode.
export interface ProviderPort {
  authorizationUrl(redirectUri: string, state: string, nonce: string, codeChallenge: string): string
  exchangeCode(
    code: string,
    redirectUri: string,
    codeVerifier: string,
    nonce: string
  ): Promise<OidcIdentity>
}
