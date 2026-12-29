import { isIP } from 'node:net'

// W5 §1.2 — the one trusted client key. No fallback chain: a non-loopback
// socket peer is the client; a loopback/absent peer is trusted only when the
// co-located nginx proxy marks the request with `x-forwarded-proto`, and then
// only `x-real-ip` is read. `x-forwarded-for` and `cf-connecting-ip` are never
// read (a direct-to-origin client controls them; nginx's real_ip consumes the
// Cloudflare header only for Cloudflare peers).

export type ClientKeyResolution = {
  key: string
  source: 'peer' | 'proxy' | 'unknown'
}

export interface ResolveClientKeyInput {
  peerIp: string | null | undefined
  headers: Headers
}

const UNKNOWN_CLIENT_KEY = 'unknown'
const IPV6_PREFIX_LENGTH = 64

// Headers and socket APIs may hand us a bracketed IPv6 literal, surrounding
// whitespace or a zone identifier (`fe80::1%eth0`). Strip those decorations
// before validation so `isIP` sees the bare address; an invalid result falls
// out as null at the call sites.
function stripAddressDecorations(raw: string): string {
  let value = raw.trim()
  if (value.startsWith('[') && value.endsWith(']')) {
    value = value.slice(1, -1).trim()
  }
  const zoneIndex = value.indexOf('%')
  if (zoneIndex !== -1) {
    value = value.slice(0, zoneIndex)
  }
  return value
}

function isValidPeerIp(peerIp: string | null | undefined): string | null {
  if (peerIp === null || peerIp === undefined) return null
  const value = stripAddressDecorations(peerIp)
  return isIP(value) === 0 ? null : value
}

function parseIpv6Groups(value: string): number[] | null {
  const halves = value.split('::')
  if (halves.length > 2) return null
  const expand = (segmentText: string): number[] | null => {
    if (segmentText === '') return []
    const segments = segmentText.split(':')
    const groups: number[] = []
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] ?? ''
      if (segment.includes('.')) {
        if (index !== segments.length - 1) return null
        const octets = segment.split('.')
        if (octets.length !== 4) return null
        const parsed = octets.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN))
        if (parsed.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
          return null
        }
        const [first = 0, second = 0, third = 0, fourth = 0] = parsed
        groups.push((first << 8) | second, (third << 8) | fourth)
        continue
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(segment)) return null
      groups.push(Number.parseInt(segment, 16))
    }
    return groups
  }
  const head = expand(halves[0] ?? '')
  if (head === null) return null
  if (halves.length === 1) {
    return head.length === 8 ? head : null
  }
  const tail = expand(halves[1] ?? '')
  if (tail === null) return null
  const zeroCount = 8 - head.length - tail.length
  if (zeroCount < 1) return null
  return [...head, ...new Array<number>(zeroCount).fill(0), ...tail]
}

function isIpv4MappedGroups(groups: number[]): boolean {
  return (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  )
}

function ipv4FromGroups(high: number, low: number): string {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

// RFC 5952 canonical text: lowercase, no leading zeroes, the longest run of
// at least two zero hextets (first on a tie) compressed to `::`.
function formatIpv6(groups: number[]): string {
  const hextets = groups.map((group) => group.toString(16))
  let bestStart = -1
  let bestLength = 0
  let runStart = -1
  let runLength = 0
  for (let index = 0; index < groups.length; index += 1) {
    if (groups[index] === 0) {
      if (runStart === -1) {
        runStart = index
        runLength = 1
      } else {
        runLength += 1
      }
      if (runLength > bestLength) {
        bestStart = runStart
        bestLength = runLength
      }
    } else {
      runStart = -1
      runLength = 0
    }
  }
  if (bestLength < 2) return hextets.join(':')
  const before = hextets.slice(0, bestStart).join(':')
  const after = hextets.slice(bestStart + bestLength).join(':')
  if (before !== '' && after !== '') return `${before}::${after}`
  if (before !== '') return `${before}::`
  if (after !== '') return `::${after}`
  return '::'
}

function isLoopbackIpv4(value: string): boolean {
  const firstOctet = Number(value.split('.')[0])
  return firstOctet === 127
}

export function isLoopbackIp(ip: string): boolean {
  if (typeof ip !== 'string') return false
  const value = stripAddressDecorations(ip)
  const family = isIP(value)
  if (family === 4) return isLoopbackIpv4(value)
  if (family !== 6) return false
  const groups = parseIpv6Groups(value)
  if (groups === null) return false
  if (isIpv4MappedGroups(groups)) {
    return isLoopbackIpv4(ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0))
  }
  return (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 1
  )
}

// Trims, unwraps IPv4-mapped IPv6 to dotted IPv4, and collapses IPv6 to its
// /64 prefix (an attacker controlling a /64 cannot rotate into fresh buckets).
// Returns null for anything `node:net`'s isIP does not accept.
export function normalizeClientIp(ip: string): string | null {
  if (typeof ip !== 'string') return null
  const value = stripAddressDecorations(ip)
  const family = isIP(value)
  if (family === 4) return value
  if (family !== 6) return null
  const groups = parseIpv6Groups(value)
  if (groups === null) return null
  if (isIpv4MappedGroups(groups)) {
    return ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0)
  }
  const networkGroups = [...groups.slice(0, 4), 0, 0, 0, 0]
  return `${formatIpv6(networkGroups)}/${IPV6_PREFIX_LENGTH}`
}

export function resolveClientKey({ peerIp, headers }: ResolveClientKeyInput): ClientKeyResolution {
  const validPeer = isValidPeerIp(peerIp)
  if (validPeer !== null && !isLoopbackIp(validPeer)) {
    return { key: normalizeClientIp(validPeer) ?? validPeer, source: 'peer' }
  }
  // Loopback or absent peer: the co-located proxy proves itself with the
  // literal `x-forwarded-proto` header it overwrites on every proxied
  // location. Its `x-real-ip` must parse; missing/malformed is `unknown`
  // (reads share the unknown bucket, the report write rejects it).
  if (headers.has('x-forwarded-proto')) {
    const realIp = headers.get('x-real-ip')
    const normalized = realIp === null ? null : normalizeClientIp(realIp)
    if (normalized === null) {
      return { key: UNKNOWN_CLIENT_KEY, source: 'unknown' }
    }
    return { key: normalized, source: 'proxy' }
  }
  return { key: validPeer ?? UNKNOWN_CLIENT_KEY, source: 'peer' }
}
