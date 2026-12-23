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

function extractEnvUpdaterPython(): string {
  const source = readFileSync(SCRIPT_PATH, 'utf8')
  const startMarker = '# --- ENV_UPDATER_PY_START ---'
  const endMarker = '# --- ENV_UPDATER_PY_END ---'
  const startIdx = source.indexOf(startMarker)
  const endIdx = source.indexOf(endMarker)
  expect(startIdx).toBeGreaterThan(-1)
  expect(endIdx).toBeGreaterThan(startIdx)
  return source.slice(startIdx + startMarker.length, endIdx).trim()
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
