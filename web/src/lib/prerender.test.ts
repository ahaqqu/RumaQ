import { describe, expect, it } from 'vite-plus/test'
import { PRERENDER_LOCALES, PRERENDER_ROUTES, prerenderRelativePath } from './prerender'

describe('prerender routes', () => {
  it('maps every prerendered route and locale to its static HTML file', () => {
    expect(PRERENDER_LOCALES).toEqual(['id', 'en'])
    expect(PRERENDER_ROUTES.map((page) => page.route)).toEqual(['privacy', 'credits', 'promos'])

    expect(prerenderRelativePath('privacy', 'id')).toBe('privacy/index.html')
    expect(prerenderRelativePath('privacy', 'en')).toBe('privacy/en/index.html')
    expect(prerenderRelativePath('credits', 'id')).toBe('credits/index.html')
    expect(prerenderRelativePath('credits', 'en')).toBe('credits/en/index.html')
    expect(prerenderRelativePath('promos', 'id')).toBe('promos/index.html')
    expect(prerenderRelativePath('promos', 'en')).toBe('promos/en/index.html')
  })
})
