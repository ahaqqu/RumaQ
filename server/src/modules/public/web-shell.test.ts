import { describe, expect, it } from 'bun:test'
import { applyShellTitle } from './web-shell'

const countOccurrences = (html: string, needle: string): number => html.split(needle).length - 1

describe('applyShellTitle (#1134)', () => {
  it('replaces the built-in shell title, the production artifact shape', () => {
    const shell =
      '<!doctype html><html lang="id"><head><meta charset="UTF-8" /><title>RumaQ — Promo Terverifikasi</title></head><body><div id="root"></div></body></html>'
    const html = applyShellTitle(shell, 'Favorit & Pantauan — RumaQ')
    expect(html).toContain('<title>Favorit &amp; Pantauan — RumaQ</title>')
    expect(countOccurrences(html, '<title>')).toBe(1)
    expect(html).not.toContain('RumaQ — Promo Terverifikasi</title>')
    expect(html).toContain('<div id="root"></div>')
  })

  it('inserts the title after <head> when the shell has no title yet', () => {
    const shell =
      '<!doctype html><html lang="en"><head><meta charset="UTF-8" /></head><body><div id="root"></div></body></html>'
    const html = applyShellTitle(shell, 'Daftar Belanja <new> & "items" — RumaQ')
    expect(html).toContain(
      '<head><title>Daftar Belanja &lt;new&gt; &amp; &quot;items&quot; — RumaQ</title><meta'
    )
    expect(countOccurrences(html, '<title>')).toBe(1)
  })

  it('inserts a fresh <head> after <html> when the shell has neither', () => {
    const shell = '<!doctype html><html lang="id"><body><div id="root"></div></body></html>'
    const html = applyShellTitle(shell, 'Profil — RumaQ')
    expect(html).toBe(
      '<!doctype html><html lang="id"><head><title>Profil — RumaQ</title></head><body><div id="root"></div></body></html>'
    )
  })

  it('escapes HTML metacharacters so shell titles cannot inject markup', () => {
    const shell =
      '<!doctype html><html lang="id"><head><title>RumaQ</title></head><body></body></html>'
    const html = applyShellTitle(shell, '</title><script>alert(1)</script> & "x" — RumaQ')
    expect(html).not.toContain('</title><script>')
    expect(html).not.toContain('<script>alert(1)')
    expect(html).toContain(
      '<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot; — RumaQ</title>'
    )
    expect(countOccurrences(html, '<script>')).toBe(0)
  })

  it('matches title and head tags case-insensitively without touching the rest', () => {
    const shell =
      '<!doctype html><HTML lang="id"><HEAD><TITLE>RumaQ</TITLE></HEAD><BODY></BODY></HTML>'
    const html = applyShellTitle(shell, 'Katalog & Kampanye — RumaQ')
    // The replacement tag itself is emitted lowercase.
    expect(html).toContain('<title>Katalog &amp; Kampanye — RumaQ</title>')
    expect(countOccurrences(html, '<title>')).toBe(1)
    expect(html).not.toContain('RumaQ</TITLE>')
  })
})
