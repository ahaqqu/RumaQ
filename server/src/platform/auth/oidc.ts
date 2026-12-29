import * as client from 'openid-client'
import type { ProviderPort } from './index'

// The openid-client adapter for the provider port (design decision 23,
// plan-R5 PR-2). Every call spelling is the spike-verified 6.9.1 API
// (plan-R5 amendment A2; spike-r5-oidc.ts). No refresh token is
// requested or stored: scope is 'openid' alone and only the id_token's
// claims are read — AutQ answers a conformant token response (an opaque
// access_token and token_type beside the ID token); RumaQ reads nothing
// else from it.
//
// The loopback-HTTP exception exists for the tests only: a plain-HTTP
// issuer on a loopback address needs the library's
// allowInsecureRequests knob (its documented requirement for non-TLS
// issuers). The real AutQ staging issuer is HTTPS and takes no knob.

function isLoopbackHttp(issuer: URL): boolean {
  return (
    issuer.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(issuer.hostname)
  )
}

export async function createOidcProvider({
  issuer,
  clientId,
}: {
  issuer: string
  clientId: string
}): Promise<ProviderPort> {
  const issuerUrl = new URL(issuer)
  const config = await client.discovery(
    issuerUrl,
    clientId,
    undefined,
    undefined,
    isLoopbackHttp(issuerUrl) ? { execute: [client.allowInsecureRequests] } : undefined
  )
  return {
    authorizationUrl(redirectUri, state, nonce, codeChallenge, prompt) {
      return client.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: 'openid',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        // Switch account (#1218): forward the OIDC prompt only when asked, so
        // the plain sign-in request stays byte-identical.
        ...(prompt !== undefined ? { prompt } : {}),
      }).href
    },
    async exchangeCode(code, redirectUri, codeVerifier, nonce, iss) {
      // The grant reconstructs the callback URL from the registered
      // redirect and the code: the library derives the token request's
      // redirect_uri from it by clearing the query, so it is exactly the
      // registered value. The RFC 9207 iss response parameter rides
      // along when the issuer sent one: the library fail-closes on a
      // missing iss when the issuer advertises the parameter, and on a
      // forged one. expectedState is deliberately absent: the
      // reconstructed URL carries no state parameter and the library
      // fail-closes on one, while the callback route's echo-check owns
      // the state (A4's port carries no state into the exchange).
      const callbackUrl = new URL(redirectUri)
      callbackUrl.searchParams.set('code', code)
      if (iss !== undefined) callbackUrl.searchParams.set('iss', iss)
      const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: codeVerifier,
        expectedNonce: nonce,
      })
      const claims = tokens.claims()
      if (claims === undefined) {
        throw new Error('oidc: the token response carried no id_token claims')
      }
      return {
        issuer: claims.iss,
        subject: claims.sub,
        email: typeof claims.email === 'string' ? claims.email : null,
      }
    },
  }
}
