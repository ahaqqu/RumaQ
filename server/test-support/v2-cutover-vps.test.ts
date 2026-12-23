import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT_PATH = resolve(import.meta.dir, '../scripts/v2-cutover-vps.sh')

function runScript(args: string[], envOverrides: Record<string, string> = {}) {
  return spawnSync('bash', [SCRIPT_PATH, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...envOverrides,
    },
  })
}

function extractBetweenMarkers(startMarker: string, endMarker: string): string {
  const source = readFileSync(SCRIPT_PATH, 'utf8')
  const startIdx = source.indexOf(startMarker)
  const endIdx = source.indexOf(endMarker)
  expect(startIdx).toBeGreaterThan(-1)
  expect(endIdx).toBeGreaterThan(startIdx)
  return source.slice(startIdx + startMarker.length, endIdx).trim()
}

function extractEnvUpdaterPython(): string {
  return extractBetweenMarkers('# --- ENV_UPDATER_PY_START ---', '# --- ENV_UPDATER_PY_END ---')
}

function extractSanMatcherBash(): string {
  return extractBetweenMarkers('# --- SAN_MATCH_START ---', '# --- SAN_MATCH_END ---')
}

describe('v2-cutover-vps.sh CLI validation', () => {
  test('--help exits 0 and documents subcommands and --plan-only', () => {
    const res = runScript(['--help'])
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('pre-merge')
    expect(res.stdout).toContain('cutover')
    expect(res.stdout).toContain('finalize')
    expect(res.stdout).toContain('--plan-only')
  })

  test.each([
    ['missing subcommand', []],
    ['unknown subcommand', ['deploy']],
    ['unknown flag', ['pre-merge', '--bogus']],
    ['extra positional arg', ['cutover', 'extra']],
    ['invalid --step', ['pre-merge', '--step=ae9']],
    ['--step on cutover', ['cutover', '--step=ae1']],
    ['--step on finalize', ['finalize', '--step=ae2']],
    ['invalid --cert-method', ['pre-merge', '--cert-method=http']],
    ['--cert-method on cutover', ['cutover', '--cert-method=webroot']],
    ['--cert-method on finalize', ['finalize', '--cert-method=dns']],
    ['--switch-webroot-renew on pre-merge', ['pre-merge', '--switch-webroot-renew']],
    ['--switch-webroot-renew on cutover', ['cutover', '--switch-webroot-renew']],
    ['invalid --domain', ['pre-merge', '--domain=NOT_A_DOMAIN']],
    ['invalid --old-domain', ['pre-merge', '--old-domain=-bad.example.com']],
    [
      '--domain equals --old-domain',
      ['pre-merge', '--domain=same.example.com', '--old-domain=same.example.com'],
    ],
  ])('refuses %s with exit 2', (_label, args) => {
    const res = runScript(args)
    expect(res.status).toBe(2)
  })

  test.each([
    ['spaces', 'rumaq vps'],
    ['leading dash', '-oProxyCommand=id'],
    ['newline', 'rumaq-vps\nwhoami'],
  ])('refuses invalid RUMAQ_VPS_HOST (%s) with exit 2', (_label, host) => {
    const res = runScript(['pre-merge', '--plan-only'], { RUMAQ_VPS_HOST: host })
    expect(res.status).toBe(2)
  })
})

describe('v2-cutover-vps.sh --plan-only', () => {
  test.each([
    ['pre-merge', ['pre-merge', '--plan-only'], 'subcommand:           pre-merge'],
    [
      'pre-merge --step=ae1',
      ['pre-merge', '--step=ae1', '--plan-only'],
      'step:                 ae1',
    ],
    [
      'pre-merge --cert-method=webroot',
      ['pre-merge', '--cert-method=webroot', '--plan-only'],
      'cert_method:          webroot',
    ],
    ['cutover', ['cutover', '--plan-only'], 'subcommand:           cutover'],
    ['finalize', ['finalize', '--plan-only'], 'subcommand:           finalize'],
    [
      'finalize --switch-webroot-renew',
      ['finalize', '--switch-webroot-renew', '--plan-only'],
      'switch_webroot_renew: 1',
    ],
  ])('%s exits 0, prints plan, and does not invoke ssh', (_label, args, expectedLine) => {
    const fakeBin = mkdtempSync(join(tmpdir(), 'rumaq-cutover-noss-'))
    try {
      const marker = join(fakeBin, 'ssh-invoked')
      const fakeSsh = join(fakeBin, 'ssh')
      writeFileSync(fakeSsh, `#!/usr/bin/env bash\necho invoked > "${marker}"\nexit 99\n`)
      chmodSync(fakeSsh, 0o755)

      const res = runScript(args, {
        PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
      })
      expect(res.status).toBe(0)
      expect(res.stdout).toContain('plan-only')
      expect(res.stdout).toContain(expectedLine)
      expect(res.stdout).toContain("ssh -t -- 'rumaq-vps'")
      // FD 0 must remain attached to the interactive PTY, never piped into bash.
      expect(res.stdout).not.toContain('| bash -s')
      expect(res.stdout).toContain('mktemp')
      expect(res.stdout).toContain("trap 'rm -f")
      expect(res.stdout).toContain('base64 -d >')
      expect(() => statSync(marker)).toThrow()
    } finally {
      rmSync(fakeBin, { recursive: true, force: true })
    }
  })
})

describe('v2-cutover-vps.sh static security assertions', () => {
  test('enforces executable bit, strict mode, secret hygiene, and safe file boundaries', () => {
    const mode = statSync(SCRIPT_PATH).mode
    expect(mode & 0o111).toBe(0o111)

    const source = readFileSync(SCRIPT_PATH, 'utf8')
    expect(source).toContain('set -euo pipefail')

    // No hardcoded non-loopback IPv4 literals anywhere in the script.
    const nonLoopbackIpv4 = /\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/
    expect(source).not.toMatch(nonLoopbackIpv4)

    // Bearer token must never be passed on curl argv via command substitution.
    expect(source).not.toMatch(/Authorization:\s*Bearer\s*\$\(/)
    expect(source).toContain('-K -')

    // Never mutate applier-managed nginx or systemd unit paths.
    expect(source).not.toContain('/etc/nginx')
    expect(source).not.toContain('/etc/systemd/system')

    // Env edits enforce root:root 0600.
    expect(source).toContain('install -o root -g root -m 0600')

    // Remote invocation must decode to a temp file and clean it up via EXIT trap
    // so FD 0 stays attached to the ssh -t PTY for interactive certbot --manual.
    expect(source).not.toContain('| bash -s')
    expect(source).toContain('base64 -d >')
    expect(source).toContain("trap 'rm -f")
  })
})

describe('v2-cutover-vps.sh embedded SAN matcher', () => {
  const matcher = extractSanMatcherBash()

  function matchSan(sanOutput: string, domain: string): number | null {
    const res = spawnSync(
      'bash',
      ['-c', `set -euo pipefail\n${matcher}\nsan_matches_domain "$1" "$2"`, '_', sanOutput, domain],
      { encoding: 'utf8' }
    )
    return res.status
  }

  test.each([
    [
      'indented single SAN',
      'X509v3 Subject Alternative Name: \n    DNS:rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      0,
    ],
    [
      'indented single SAN with trailing spaces',
      'X509v3 Subject Alternative Name:\n    DNS:rumaq.ahaqqu.com   \n',
      'rumaq.ahaqqu.com',
      0,
    ],
    [
      'indented multi-SAN (first entry)',
      'X509v3 Subject Alternative Name:\n    DNS:rumaq.ahaqqu.com, DNS:www.rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      0,
    ],
    [
      'indented multi-SAN (second entry)',
      'X509v3 Subject Alternative Name:\n    DNS:other.ahaqqu.com, DNS:rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      0,
    ],
    [
      'multi-SAN without space after comma',
      'X509v3 Subject Alternative Name:\n    DNS:other.ahaqqu.com,DNS:rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      0,
    ],
    [
      'rejects suffix extension',
      'X509v3 Subject Alternative Name:\n    DNS:rumaq.ahaqqu.com.evil.example\n',
      'rumaq.ahaqqu.com',
      1,
    ],
    [
      'rejects subdomain prefix',
      'X509v3 Subject Alternative Name:\n    DNS:sub.rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      1,
    ],
    [
      'rejects wildcard-only cert',
      'X509v3 Subject Alternative Name:\n    DNS:*.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      1,
    ],
    [
      'rejects literal regex dot wildcard',
      'X509v3 Subject Alternative Name:\n    DNS:rumaqXahaqqu.com\n',
      'rumaq.ahaqqu.com',
      1,
    ],
    [
      'rejects hyphenated lookalike',
      'X509v3 Subject Alternative Name:\n    DNS:not-rumaq.ahaqqu.com\n',
      'rumaq.ahaqqu.com',
      1,
    ],
  ])('%s', (_label, sanOutput, domain, expectedExit) => {
    expect(matchSan(sanOutput, domain)).toBe(expectedExit)
  })
})

describe('v2-cutover-vps.sh embedded Python env updater', () => {
  test('updates active/commented/missing keys, preserves untouched secrets byte-for-byte, and leaks zero secrets', () => {
    const pySource = extractEnvUpdaterPython()
    const tempDir = mkdtempSync(join(tmpdir(), 'rumaq-env-updater-'))
    try {
      const envFile = join(tempDir, 'web-api.env')
      const untouchedDbLine =
        'RUMAQ_DATABASE_URL=postgres://app:supersecretdbpw@127.0.0.1:5432/rumaq'
      const untouchedR2Line = 'RUMAQ_R2_SECRET_ACCESS_KEY=supersecret-r2-key-value'
      const initial = [
        '# Service configuration',
        untouchedDbLine,
        untouchedR2Line,
        'RUMAQ_OIDC_CLIENT_ID=rumaq-v2',
        'RUMAQ_OIDC_CLIENT_ID=stale-duplicate',
        '# RUMAQ_PUBLIC_ORIGIN=CHANGE_ME',
        '',
      ].join('\n')
      writeFileSync(envFile, initial, { mode: 0o644 })

      const res = spawnSync(
        'python3',
        [
          '-c',
          pySource,
          envFile,
          'RUMAQ_OIDC_CLIENT_ID=rumaq',
          'RUMAQ_PUBLIC_ORIGIN=https://rumaq.ahaqqu.com',
          'RUMAQ_OIDC_REDIRECT_URI=https://rumaq.ahaqqu.com/account/callback',
        ],
        { encoding: 'utf8' }
      )
      expect(res.status).toBe(0)

      // No secret value may ever appear on stdout or stderr.
      const combinedOutput = `${res.stdout}${res.stderr}`
      expect(combinedOutput).not.toContain('supersecretdbpw')
      expect(combinedOutput).not.toContain('supersecret-r2-key-value')

      const updated = readFileSync(envFile, 'utf8')
      const lines = updated.trimEnd().split('\n')

      expect(lines).toContain('# Service configuration')
      expect(lines).toContain(untouchedDbLine)
      expect(lines).toContain(untouchedR2Line)
      expect(lines.filter((l) => l.startsWith('RUMAQ_OIDC_CLIENT_ID='))).toEqual([
        'RUMAQ_OIDC_CLIENT_ID=rumaq',
      ])
      expect(lines.filter((l) => l.startsWith('RUMAQ_PUBLIC_ORIGIN='))).toEqual([
        'RUMAQ_PUBLIC_ORIGIN=https://rumaq.ahaqqu.com',
      ])
      expect(lines.filter((l) => l.startsWith('RUMAQ_OIDC_REDIRECT_URI='))).toEqual([
        'RUMAQ_OIDC_REDIRECT_URI=https://rumaq.ahaqqu.com/account/callback',
      ])
      expect(updated).not.toContain('CHANGE_ME')
      expect(updated).not.toContain('stale-duplicate')
      expect(statSync(envFile).mode & 0o777).toBe(0o600)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
