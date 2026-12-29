// The OIDC provider port (design decision 23): the provider library
// sits behind this interface and nothing else in the server names one
// (architecture R14 pins openid-client to platform/auth). No refresh
// token is ever stored, and Phase 2 has no use for one: AutQ's token
// response carries an opaque access_token and token_type beside the ID
// token, and RumaQ reads only the ID token's claims. The fake for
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
  // prompt is the OIDC authorization-request prompt, accepted only as
  // 'select_account': Profile's switch-account entry (#1218) asks the
  // provider for its account picker over an existing SSO session without
  // ending the RumaQ session first. Absent for the plain sign-in entry.
  authorizationUrl(
    redirectUri: string,
    state: string,
    nonce: string,
    codeChallenge: string,
    prompt?: 'select_account'
  ): string
  exchangeCode(
    code: string,
    redirectUri: string,
    codeVerifier: string,
    nonce: string,
    // RFC 9207: an issuer whose discovery advertises
    // authorization_response_iss_parameter_supported echoes its own
    // issuer identifier on the callback redirect, and the grant
    // fail-closes when it is absent or forged — so the route carries it
    // through. Optional: an issuer that does not advertise the parameter
    // sends none.
    iss?: string
  ): Promise<OidcIdentity>
}
