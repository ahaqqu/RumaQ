import { describe, expect, test } from 'bun:test'
import { hasPwpCue, isPwpCondition, resolvePwpMinSpendIdr } from './pwp'

describe('PWP condition helpers', () => {
  test('recognizes PWP cues case-insensitively', () => {
    expect(hasPwpCue('PWP')).toBe(true)
    expect(hasPwpCue('Tebus Murah')).toBe(true)
    expect(hasPwpCue('Purchase With Purchase')).toBe(true)
    expect(hasPwpCue('Diskon 30%')).toBe(false)
  })

  test('treats a PWP label or channel cue without a minimum as PWP with zero sentinel', () => {
    expect(resolvePwpMinSpendIdr({ promoLabels: ['PWP'] })).toBe(0)
    expect(resolvePwpMinSpendIdr({ promoLabels: ['Tebus Murah'] })).toBe(0)
    expect(
      resolvePwpMinSpendIdr({
        paymentOrChannelCondition: 'Min. belanja Rp 100.000 (PWP)',
      })
    ).toBe(0)
    expect(isPwpCondition({ promoLabels: ['PWP'] })).toBe(true)
  })

  test('keeps an explicit minimum spend and distinguishes non-PWP null', () => {
    expect(resolvePwpMinSpendIdr({ pwpMinSpendIdr: 120000 })).toBe(120000)
    expect(resolvePwpMinSpendIdr({ pwpMinSpendIdr: 0 })).toBe(0)
    expect(resolvePwpMinSpendIdr({ promoLabels: ['Diskon 30%'] })).toBeNull()
    expect(
      resolvePwpMinSpendIdr({
        promoLabels: [],
        paymentOrChannelCondition: 'Khusus member My Super Indo',
      })
    ).toBeNull()
    expect(isPwpCondition({ promoLabels: [], pwpMinSpendIdr: null })).toBe(false)
  })
})
