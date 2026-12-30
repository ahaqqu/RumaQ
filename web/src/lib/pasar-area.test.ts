import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  DEFAULT_PASAR_AREA,
  JABODETABEK_AREAS,
  PASAR_AREA_STORAGE_KEY,
  clearPasarArea,
  isJabodetabekAreaCode,
  setPasarArea,
  usePasarArea,
} from './pasar-area'

describe('pasar-area storage (#1276)', () => {
  afterEach(() => {
    clearPasarArea()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('validates supported Jabodetabek areas only', () => {
    for (const area of JABODETABEK_AREAS) {
      expect(isJabodetabekAreaCode(area)).toBe(true)
    }
    expect(isJabodetabekAreaCode('nasional')).toBe(false)
    expect(isJabodetabekAreaCode('')).toBe(false)
    expect(isJabodetabekAreaCode(null)).toBe(false)
  })

  it('defaults to dki-jakarta, persists changes, and resets cleanly', () => {
    const { result } = renderHook(() => usePasarArea())
    expect(result.current).toBe(DEFAULT_PASAR_AREA)

    act(() => setPasarArea('kota-depok'))
    expect(result.current).toBe('kota-depok')
    expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBe('kota-depok')

    act(() => clearPasarArea())
    expect(result.current).toBe('dki-jakarta')
    expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBeNull()
  })

  it('ignores invalid stored values and survives storage exceptions', () => {
    window.localStorage.setItem(PASAR_AREA_STORAGE_KEY, 'surabaya')
    const { result } = renderHook(() => usePasarArea())
    expect(result.current).toBe('dki-jakarta')

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    act(() => setPasarArea('kota-bogor'))
    expect(result.current).toBe('kota-bogor')
  })
})
