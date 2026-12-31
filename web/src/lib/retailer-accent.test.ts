import { describe, expect, it } from 'vite-plus/test'
import { retailerAccent } from './retailer-accent'

describe('retailerAccent', () => {
  it('returns dedicated brand accents for phase 9 meat retailers by slug', () => {
    expect(retailerAccent('hijrah-meatshop')).toBe('#166534')
    expect(retailerAccent('meat-n-fresh')).toBe('#9A3412')
  })

  it('matches retailer accents by normalized display name when slug is missing', () => {
    expect(retailerAccent(null, 'Hijrahfood Meatshop')).toBe('#166534')
    expect(retailerAccent(undefined, 'Meat N Fresh')).toBe('#9A3412')
  })

  it('falls back to neutral ink for unknown retailers', () => {
    expect(retailerAccent('unknown-grocer', 'Unknown Grocer')).toBe('#6B5F56')
  })
})
