import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT_PATH = resolve(import.meta.dir, '../scripts/v5-backup-setup-vps.sh')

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

function extractValidatorsBash(): string {
  return extractBetweenMarkers('# --- VALIDATORS_START ---', '# --- VALIDATORS_END ---')
}

describe('v5-backup-setup-vps.sh CLI validation', () => {
  test('--help exits 0 and documents init, verify, --plan-only, and --bucket', () => {
    const res = runScript(['--help'])
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('init')
    expect(res.stdout).toContain('verify')
    expect(res.stdout).toContain('--plan-only')
    expect(res.stdout).toContain('--bucket')
  })

  test.each([
    ['missing subcommand', []],
    ['unknown subcommand', ['rotate']],
    ['unknown flag on init', ['init', '--bogus']],
    ['unknown flag on verify', ['verify', '--bogus']],
    ['extra positional arg', ['init', 'extra']],
    ['--bucket on verify', ['verify', '--bucket=custom-backups-1']],
    ['--bucket uppercase', ['init', '--bucket=Custom-Backups']],
    ['--bucket with spaces', ['init', '--bucket=custom backups']],
    ['--bucket too short', ['init', '--bucket=ab']],
    ['--bucket too long', ['init', `--bucket=${'a'.repeat(64)}`]],
    ['--bucket leading hyphen', ['init', '--bucket=-bad-bucket']],
    ['--bucket trailing hyphen', ['init', '--bucket=bad-bucket-']],
    ['--bucket with underscore', ['init', '--bucket=bad_bucket']],
    ['--bucket with dot', ['init', '--bucket=bad.bucket']],
    ['--bucket empty', ['init', '--bucket=']],
  ])('refuses %s with exit 2', (_label, args) => {
    const res = runScript(args)
    expect(res.status).toBe(2)
  })

  test.each([
    ['spaces', 'rumaq vps'],
    ['leading dash', '-oProxyCommand=id'],
    ['newline', 'rumaq-vps\nwhoami'],
    ['carriage return', 'rumaq-vps\rwhoami'],
    ['empty string', ''],
  ])('refuses invalid RUMAQ_VPS_HOST (%s) with exit 2', (_label, host) => {
    const res = runScript(['init', '--plan-only'], { RUMAQ_VPS_HOST: host })
    expect(res.status).toBe(2)
  })
})

describe('v5-backup-setup-vps.sh --plan-only', () => {
  test.each([
    ['init', ['init', '--plan-only'], 'subcommand: init', 'bucket:     rumaq-v2-backups'],
    [
      'init --bucket=custom-backups-1',
      ['init', '--bucket=custom-backups-1', '--plan-only'],
      'subcommand: init',
      'bucket:     custom-backups-1',
    ],
    ['verify', ['verify', '--plan-only'], 'subcommand: verify', 'bucket:     rumaq-v2-backups'],
  ])(
    '%s exits 0, prints plan using mktemp remote script, and never invokes ssh',
    (_label, args, expectedSub, expectedBucket) => {
      const fakeBin = mkdtempSync(join(tmpdir(), 'rumaq-v5-backup-noss-'))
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
        expect(res.stdout).toContain(expectedSub)
        expect(res.stdout).toContain(expectedBucket)
        expect(res.stdout).toContain("ssh -t -- 'rumaq-vps'")
        // FD 0 must remain attached to the interactive PTY, never piped into bash.
        expect(res.stdout).not.toContain('| bash -s')
        expect(res.stdout).toContain('mktemp')
        expect(res.stdout).toContain("trap 'rm -f")
        expect(res.stdout).toContain('base64 -d >')
        expect(res.stdout).toContain('HUP')
        expect(res.stdout).toContain('INT')
        expect(res.stdout).toContain('TERM')
        expect(() => statSync(marker)).toThrow()
      } finally {
        rmSync(fakeBin, { recursive: true, force: true })
      }
    }
  )
})

describe('v5-backup-setup-vps.sh static security assertions', () => {
  test('enforces executable bit, strict mode, secret hygiene, and safe file boundaries', () => {
    const mode = statSync(SCRIPT_PATH).mode
    expect(mode & 0o111).toBe(0o111)

    const source = readFileSync(SCRIPT_PATH, 'utf8')
    expect(source).toContain('set -euo pipefail')

    // No hardcoded non-loopback IPv4 literals anywhere in the script.
    const nonLoopbackIpv4 = /\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/
    expect(source).not.toMatch(nonLoopbackIpv4)

    // Never mutate applier-managed nginx, systemd, sudoers, vps-ops, or rumaq-app paths.
    expect(source).not.toContain('/etc/nginx')
    expect(source).not.toContain('/etc/systemd/system')
    expect(source).not.toContain('/etc/sudoers.d')
    expect(source).not.toContain('/srv/rumaq-app')

    // Enforce root:root 0600 on both restic.pass and backup.env.
    expect(source).toContain('install -o root -g root -m 0600')
    expect(source).toContain('verify_root_600 "$RESTIC_PASS_FILE"')
    expect(source).toContain('verify_root_600 "$BACKUP_ENV_FILE"')
    expect(source).toContain('root:root 600')

    // Keep existing restic.pass without overwriting.
    expect(source).toContain('if sudo test -s "$RESTIC_PASS_FILE"; then')

    // Never pass secrets in CLI argv; restic sources backup.env inside root subshell.
    expect(source).not.toMatch(/RESTIC_PASSWORD=/)
    expect(source).not.toMatch(/restic\s+[^\n]*\$aws_/i)
    expect(source).not.toMatch(/restic\s+[^\n]*\$restic_pass/i)
    expect(source).toContain('. /etc/rumaq-app/backup.env')

    // Remote invocation must decode to a 0600 temp file with EXIT/HUP/INT/TERM traps.
    expect(source).not.toContain('| bash -s')
    expect(source).toContain('base64 -d >')
    expect(source).toContain("trap 'rm -f")
    expect(source).toContain("trap 'cleanup; exit 129' HUP")
    expect(source).toContain("trap 'cleanup; exit 130' INT")
    expect(source).toContain("trap 'cleanup; exit 143' TERM")
  })
})

describe('v5-backup-setup-vps.sh embedded validators', () => {
  const validators = extractValidatorsBash()

  function runValidator(fnName: string, value: string): number | null {
    const res = spawnSync(
      'bash',
      ['-c', `set -euo pipefail\n${validators}\n${fnName} "$1"`, '_', value],
      { encoding: 'utf8' }
    )
    return res.status
  }

  test.each([
    ['valid 32-char lowercase hex', '0123456789abcdef0123456789abcdef', 0],
    ['valid 32-char mixed-case hex', '0123456789ABCDEFabcdef0123456789', 0],
    ['too short', '0123456789abcdef', 1],
    ['non-hex char', '0123456789abcdef0123456789abcdeg', 1],
    ['with newline', '0123456789abcdef0123456789abcdef\n', 1],
  ])('is_valid_account_id: %s', (_label, value, expected) => {
    expect(runValidator('is_valid_account_id', value)).toBe(expected)
  })

  test.each([
    ['valid bucket', 'rumaq-v2-backups', 0],
    ['min length 3', 'abc', 0],
    ['max length 63', 'a'.repeat(63), 0],
    ['too short', 'ab', 1],
    ['too long', 'a'.repeat(64), 1],
    ['uppercase rejected', 'Rumaq-Backups', 1],
    ['leading hyphen rejected', '-rumaq', 1],
    ['trailing hyphen rejected', 'rumaq-', 1],
  ])('is_valid_bucket: %s', (_label, value, expected) => {
    expect(runValidator('is_valid_bucket', value)).toBe(expected)
  })

  test.each([
    ['hex key', 'a1b2c3d4e5f60718293a4b5c6d7e8f90', 0],
    ['base64-safe key', 'AbCdEf0123+/=._-', 0],
    ['empty rejected', '', 1],
    ['space rejected', 'abc def', 1],
    ['double quote rejected', 'abc"def', 1],
    ['single quote rejected', "abc'def", 1],
    ['dollar rejected', 'abc$def', 1],
    ['backtick rejected', 'abc`def', 1],
    ['backslash rejected', 'abc\\def', 1],
    ['newline rejected', 'abcdef\n', 1],
  ])('is_valid_r2_credential: %s', (_label, value, expected) => {
    expect(runValidator('is_valid_r2_credential', value)).toBe(expected)
  })

  test.each([
    ['valid passphrase', 'correct horse battery staple', 0],
    ['empty rejected', '', 1],
    ['newline rejected', 'secret\nline', 1],
    ['CR rejected', 'secret\rline', 1],
  ])('is_valid_restic_pass: %s', (_label, value, expected) => {
    expect(runValidator('is_valid_restic_pass', value)).toBe(expected)
  })
})
