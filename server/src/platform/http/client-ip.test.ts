import { describe, expect, it } from 'bun:test'
import { isLoopbackIp, normalizeClientIp, resolveClientKey } from './client-ip'

function headers(init: Record<string, string> = {}): Headers {
  return new Headers(init)
}

describe('normalizeClientIp', () => {
  it('trims and returns a plain IPv4 address unchanged', () => {
    expect(normalizeClientIp(' 203.0.113.5 ')).toBe('203.0.113.5')
    expect(normalizeClientIp('198.51.100.1')).toBe('198.51.100.1')
  })

  it('returns null for anything that is not a bare IP address', () => {
    for (const value of [
      '',
      '   ',
      'unknown',
      'not-an-ip',
      '999.1.1.1',
      '1.2.3',
      '203.0.113.5:443',
      '203.0.113.5, 10.0.0.1',
      'http://203.0.113.5',
      '2001:db8::1/64',
    ]) {
      expect(normalizeClientIp(value)).toBeNull()
    }
  })

  it('unwraps IPv4-mapped IPv6 to dotted IPv4', () => {
    expect(normalizeClientIp('::ffff:203.0.113.5')).toBe('203.0.113.5')
    expect(normalizeClientIp('::FFFF:198.51.100.7')).toBe('198.51.100.7')
    expect(normalizeClientIp('::ffff:cb00:7105')).toBe('203.0.113.5')
    expect(normalizeClientIp('[::ffff:203.0.113.5]')).toBe('203.0.113.5')
  })

  it('collapses IPv6 to its canonical /64 prefix', () => {
    expect(normalizeClientIp('2001:db8:abcd:1234:5678:9abc:def0:1234')).toBe(
      '2001:db8:abcd:1234::/64'
    )
    expect(normalizeClientIp('2001:db8:abcd:1234::1')).toBe('2001:db8:abcd:1234::/64')
    expect(normalizeClientIp('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::/64')
    expect(normalizeClientIp('2001:db8:0:0:1:0:0:1')).toBe('2001:db8::/64')
    expect(normalizeClientIp('2001:0:0:1:ffff:ffff:ffff:ffff')).toBe('2001:0:0:1::/64')
    expect(normalizeClientIp('::1')).toBe('::/64')
  })

  it('maps addresses differing only below the /64 boundary to the same key', () => {
    const first = normalizeClientIp('2001:db8:abcd:1234:0000:0000:0000:0001')
    const second = normalizeClientIp('2001:db8:abcd:1234:ffff:ffff:ffff:ffff')
    const other = normalizeClientIp('2001:db8:abcd:1235::1')
    expect(first).toBe('2001:db8:abcd:1234::/64')
    expect(second).toBe(first)
    expect(other).not.toBe(first)
  })

  it('handles bracketed and zone-qualified IPv6 forms', () => {
    expect(normalizeClientIp('[2001:db8:abcd:1234::1]')).toBe('2001:db8:abcd:1234::/64')
    expect(normalizeClientIp(' [2001:db8:abcd:1234::1] ')).toBe('2001:db8:abcd:1234::/64')
    expect(normalizeClientIp('fe80::1%eth0')).toBe('fe80::/64')
  })
})

describe('isLoopbackIp', () => {
  it('recognises IPv4 loopback, IPv6 loopback and mapped loopback', () => {
    for (const value of [
      '127.0.0.1',
      '127.255.255.254',
      '::1',
      '0:0:0:0:0:0:0:1',
      '::ffff:127.0.0.1',
      '[::1]',
    ]) {
      expect(isLoopbackIp(value)).toBe(true)
    }
  })

  it('rejects non-loopback and invalid addresses', () => {
    for (const value of [
      '',
      'unknown',
      '10.0.0.1',
      '198.51.100.1',
      '0.0.0.0',
      '::',
      '2001:db8::1',
      '::ffff:198.51.100.1',
    ]) {
      expect(isLoopbackIp(value)).toBe(false)
    }
  })
})

describe('resolveClientKey', () => {
  it('uses a valid non-loopback socket peer, even when proxy headers are present', () => {
    expect(resolveClientKey({ peerIp: '198.51.100.7', headers: headers() })).toEqual({
      key: '198.51.100.7',
      source: 'peer',
    })
    expect(
      resolveClientKey({
        peerIp: '2001:db8:abcd:1234:ffff::2',
        headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '203.0.113.9' }),
      })
    ).toEqual({ key: '2001:db8:abcd:1234::/64', source: 'peer' })
  })

  it('normalizes decorated and IPv4-mapped socket peers', () => {
    // Leading/trailing whitespace and the IPv4-mapped form unwrap to dotted
    // IPv4, and a non-loopback mapped peer still wins over proxy headers.
    expect(resolveClientKey({ peerIp: ' ::ffff:203.0.113.5 ', headers: headers() })).toEqual({
      key: '203.0.113.5',
      source: 'peer',
    })
    expect(
      resolveClientKey({
        peerIp: ' ::ffff:203.0.113.5 ',
        headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.20' }),
      })
    ).toEqual({ key: '203.0.113.5', source: 'peer' })

    // Mapped and bracketed loopback peers are still loopback: a direct local
    // call keeps the stripped peer key, a proxied call trusts x-real-ip.
    expect(resolveClientKey({ peerIp: '::ffff:127.0.0.1', headers: headers() })).toEqual({
      key: '::ffff:127.0.0.1',
      source: 'peer',
    })
    expect(
      resolveClientKey({
        peerIp: '::ffff:127.0.0.1',
        headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.21' }),
      })
    ).toEqual({ key: '198.51.100.21', source: 'proxy' })
    expect(resolveClientKey({ peerIp: '[::1]', headers: headers() })).toEqual({
      key: '::1',
      source: 'peer',
    })
    expect(
      resolveClientKey({
        peerIp: '[::1]',
        headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.22' }),
      })
    ).toEqual({ key: '198.51.100.22', source: 'proxy' })
  })

  it('trusts x-real-ip only from a loopback peer carrying x-forwarded-proto', () => {
    const proxied = resolveClientKey({
      peerIp: '127.0.0.1',
      headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '203.0.113.5' }),
    })
    expect(proxied).toEqual({ key: '203.0.113.5', source: 'proxy' })

    const proxiedV6 = resolveClientKey({
      peerIp: '::1',
      headers: headers({
        'x-forwarded-proto': 'https',
        'x-real-ip': '2001:db8:abcd:1234:5678:9abc:def0:1234',
      }),
    })
    expect(proxiedV6).toEqual({ key: '2001:db8:abcd:1234::/64', source: 'proxy' })

    const normalized = resolveClientKey({
      peerIp: '127.0.0.1',
      headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': ' ::ffff:203.0.113.5 ' }),
    })
    expect(normalized).toEqual({ key: '203.0.113.5', source: 'proxy' })
  })

  it('treats an absent peer with x-forwarded-proto as proxied', () => {
    for (const peerIp of [null, undefined]) {
      expect(
        resolveClientKey({
          peerIp,
          headers: headers({ 'x-forwarded-proto': 'https', 'x-real-ip': '203.0.113.9' }),
        })
      ).toEqual({ key: '203.0.113.9', source: 'proxy' })
      expect(
        resolveClientKey({
          peerIp,
          headers: headers({ 'x-forwarded-proto': 'https' }),
        })
      ).toEqual({ key: 'unknown', source: 'unknown' })
    }
  })

  it('refuses a proxied request with a missing or malformed x-real-ip', () => {
    for (const realIp of [
      undefined,
      '',
      '  ',
      'unknown',
      '203.0.113.5, 10.0.0.1',
      '203.0.113.5:80',
    ]) {
      const init: Record<string, string> = { 'x-forwarded-proto': 'https' }
      if (realIp !== undefined) init['x-real-ip'] = realIp
      expect(resolveClientKey({ peerIp: '127.0.0.1', headers: headers(init) })).toEqual({
        key: 'unknown',
        source: 'unknown',
      })
    }
  })

  it('never reads x-forwarded-for or cf-connecting-ip', () => {
    // Proxy-shaped request carrying only the forged headers: no trusted key.
    expect(
      resolveClientKey({
        peerIp: '127.0.0.1',
        headers: headers({
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '203.0.113.9',
          'cf-connecting-ip': '203.0.113.10',
        }),
      })
    ).toEqual({ key: 'unknown', source: 'unknown' })

    // The real header wins over forged XFF/CF values.
    expect(
      resolveClientKey({
        peerIp: '127.0.0.1',
        headers: headers({
          'x-forwarded-proto': 'https',
          'x-real-ip': '198.51.100.20',
          'x-forwarded-for': '203.0.113.9',
          'cf-connecting-ip': '203.0.113.10',
        }),
      })
    ).toEqual({ key: '198.51.100.20', source: 'proxy' })

    // Direct local client: forged headers do not replace the socket peer.
    expect(
      resolveClientKey({
        peerIp: '127.0.0.1',
        headers: headers({
          'x-forwarded-for': '203.0.113.9',
          'cf-connecting-ip': '203.0.113.10',
        }),
      })
    ).toEqual({ key: '127.0.0.1', source: 'peer' })
  })

  it('uses the direct local peer when no x-forwarded-proto is present', () => {
    expect(resolveClientKey({ peerIp: '127.0.0.1', headers: headers() })).toEqual({
      key: '127.0.0.1',
      source: 'peer',
    })
    expect(resolveClientKey({ peerIp: '::1', headers: headers() })).toEqual({
      key: '::1',
      source: 'peer',
    })
    expect(resolveClientKey({ peerIp: null, headers: headers() })).toEqual({
      key: 'unknown',
      source: 'peer',
    })
    expect(resolveClientKey({ peerIp: 'not-an-ip', headers: headers() })).toEqual({
      key: 'unknown',
      source: 'peer',
    })
  })
})
