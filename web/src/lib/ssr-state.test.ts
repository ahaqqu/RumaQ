import { describe, expect, it } from 'vite-plus/test'
import {
  SSR_STATE_ELEMENT_ID,
  escapeHtmlText,
  readSsrStateFromDocument,
  serializeSsrState,
} from './ssr-state'

describe('ssr-state HTML-context JSON serialization', () => {
  it('escapes HTML-breaking characters and line separators while round-tripping', () => {
    const payload = {
      xss: '</script><script>alert(1)</script><!-- & \u2028 \u2029',
      nested: { label: 'A & B < C > D' },
    }
    const serialized = serializeSsrState(payload)
    expect(serialized).not.toContain('</script>')
    expect(serialized).not.toContain('<')
    expect(serialized).not.toContain('>')
    expect(serialized).not.toContain('&')
    expect(serialized).not.toContain('\u2028')
    expect(serialized).not.toContain('\u2029')
    expect(JSON.parse(serialized)).toEqual(payload)
  })

  it('reads serialized state from document script element and returns null on invalid JSON', () => {
    document.body.innerHTML = ''
    const el = document.createElement('script')
    el.id = SSR_STATE_ELEMENT_ID
    el.type = 'application/json'
    el.textContent = serializeSsrState({ ok: true, count: 3 })
    document.body.appendChild(el)
    expect(readSsrStateFromDocument(document)).toEqual({ ok: true, count: 3 })

    el.textContent = '{invalid'
    expect(readSsrStateFromDocument(document)).toBeNull()
  })

  it('escapes HTML attribute and text characters', () => {
    expect(escapeHtmlText('<a "href"=\'x\' & y>')).toBe(
      '&lt;a &quot;href&quot;=&#39;x&#39; &amp; y&gt;'
    )
  })
})
