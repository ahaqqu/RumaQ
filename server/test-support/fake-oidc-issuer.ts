// The loopback fake OIDC issuer, graduated from the R5 spike
// (spike-r5-oidc.ts, plan-R5): discovery, authorize, jwks and a token
// endpoint that verifies the PKCE challenge and signs ES256 id_tokens
// carrying the echoed nonce and a display email. Single-use codes.
// This is test-support: production never imports it. The adapter's
// allowInsecureRequests knob applies to it because the issuer is
// loopback HTTP; the real AutQ staging issuer is HTTPS.

export const FAKE_ISSUER_CLIENT_ID = 'rumaq-v2-staging'
export const FAKE_ISSUER_SUBJECT = 'fake-issuer-subject-1'
export const FAKE_ISSUER_EMAIL = 'fake-user@example.test'

export type FakeOidcIssuer = {
  url: string
  stop: () => void
}

const enc = new TextEncoder()

function b64u(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function randomB64u(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return b64u(bytes)
}

async function sha256b64u(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(input)))
  return b64u(digest)
}

export async function startFakeOidcIssuer(
  // RFC 9207: the default fake mirrors AutQ staging — its discovery
  // document advertises authorization_response_iss_parameter_supported
  // and its authorize redirect appends iss=<issuer> to the callback URL.
  // The option off exercises the absent-parameter case: an issuer that
  // neither advertises the parameter nor sends one.
  { issParameter }: { issParameter?: boolean } = {}
): Promise<FakeOidcIssuer> {
  const sendIss = issParameter ?? true
  // ES256 keys: EC P-256, exported as a JWK (subtle's ECDSA output is
  // JWS's raw r||s signature, so a JWT needs no padding/DER work).
  const { publicKey, privateKey } = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair
  const pubJwk = await crypto.subtle.exportKey('jwk', publicKey)
  const kid = 'fake-issuer-es256-p256'
  const jwks = {
    keys: [{ kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y, kid, alg: 'ES256', use: 'sig' }],
  }

  async function signIdToken(payload: Record<string, unknown>): Promise<string> {
    const header = { alg: 'ES256', typ: 'JWT', kid }
    const input = `${b64u(enc.encode(JSON.stringify(header)))}.${b64u(enc.encode(JSON.stringify(payload)))}`
    const sig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(input))
    )
    return `${input}.${b64u(sig)}`
  }

  const issuedCodes = new Map<
    string,
    { nonce: string; challenge: string; clientId: string; redirectUri: string }
  >()

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (req: Request) => {
      const url = new URL(req.url)
      // The issuer is this request's own origin: no self-reference into
      // the server constant being initialized, and it matches the URL
      // the adapter was configured with verbatim.
      const issuer = url.origin

      if (url.pathname === '/.well-known/openid-configuration') {
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['ES256'],
          scopes_supported: ['openid'],
          token_endpoint_auth_methods_supported: ['none'],
          code_challenge_methods_supported: ['S256'],
          grant_types_supported: ['authorization_code'],
          // RFC 9207: advertised only when the fake sends the parameter
          // (an optional discovery field — absent, not false, otherwise).
          ...(sendIss ? { authorization_response_iss_parameter_supported: true } : {}),
        })
      }
      if (url.pathname === '/jwks') return Response.json(jwks)

      if (url.pathname === '/authorize') {
        if (url.searchParams.get('response_type') !== 'code') {
          return new Response('bad response_type', { status: 400 })
        }
        const clientId = url.searchParams.get('client_id')
        const challenge = url.searchParams.get('code_challenge')
        const redirect = url.searchParams.get('redirect_uri')
        if (
          clientId !== FAKE_ISSUER_CLIENT_ID ||
          challenge === null ||
          redirect === null ||
          url.searchParams.get('code_challenge_method') !== 'S256'
        ) {
          return new Response('bad authorize request', { status: 400 })
        }
        const nonce = url.searchParams.get('nonce') ?? ''
        const state = url.searchParams.get('state') ?? ''
        const code = randomB64u()
        issuedCodes.set(code, { nonce, challenge, clientId, redirectUri: redirect })
        // RFC 9207: as AutQ does, the redirect echoes the issuer into the
        // callback URL when the parameter is advertised.
        const issParam = sendIss ? `&iss=${encodeURIComponent(issuer)}` : ''
        return new Response(null, {
          status: 302,
          headers: {
            location: `${redirect}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}${issParam}`,
          },
        })
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        const body = new URLSearchParams(await req.text())
        const code = body.get('code')
        const clientId = body.get('client_id')
        const verifier = body.get('code_verifier')
        const redirectUri = body.get('redirect_uri')
        if (body.get('grant_type') !== 'authorization_code') {
          return Response.json({ error: 'unsupported_grant_type' }, { status: 400 })
        }
        // RFC 6749 §4.1.3: the token request's redirect_uri must match
        // the one the authorization request carried.
        const entry = typeof code === 'string' ? issuedCodes.get(code) : undefined
        if (
          entry === undefined ||
          clientId !== entry.clientId ||
          verifier === null ||
          redirectUri !== entry.redirectUri
        ) {
          return Response.json({ error: 'invalid_grant' }, { status: 400 })
        }
        if ((await sha256b64u(verifier)) !== entry.challenge) {
          return Response.json(
            { error: 'invalid_grant', error_description: 'PKCE verification failed' },
            { status: 400 }
          )
        }
        issuedCodes.delete(code as string)
        const now = Math.floor(Date.now() / 1000)
        const id_token = await signIdToken({
          iss: issuer,
          sub: FAKE_ISSUER_SUBJECT,
          aud: clientId,
          exp: now + 300,
          iat: now,
          nonce: entry.nonce,
          email: FAKE_ISSUER_EMAIL,
        })
        return Response.json({
          token_type: 'Bearer',
          access_token: 'fake-issuer-access-token',
          expires_in: 300,
          id_token,
        })
      }

      return new Response('not found', { status: 404 })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  }
}
