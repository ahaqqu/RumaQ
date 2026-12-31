import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { assertNoSub12pxText } from '../../test-assertions'
import { renderCatalogRoute } from '../catalog/catalog-test-helpers'

describe('PasarInfoPage (/pasar/info) (#1276)', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('switches the interactive 5-part example card & callout and shows the 4-item structured source list', async () => {
    const view = await renderCatalogRoute('/pasar/info', { locale: 'id' })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cara Baca & Sumber Harga Pasar' })
    ).toBeInTheDocument()

    // Bottom Brosur tab active on /pasar/info too (#1340 tab label)
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Brosur' })).toHaveAttribute(
      'aria-current',
      'page'
    )

    // Default selected part is 1. Harga pasar
    const callout = screen.getByTestId('pasar-info-callout')
    expect(callout).toHaveTextContent('Harga pasar')
    expect(callout).toHaveTextContent('Apa artinya')
    expect(callout).toHaveTextContent('Asal data')
    expect(callout).toHaveTextContent('PIHPS Nasional')

    // Clicking on the simulated card part directly (3. Beli eceran) updates callout
    fireEvent.click(screen.getByTestId('pasar-info-card-part-portions'))
    expect(screen.getByTestId('pasar-info-pill-portions')).toHaveAttribute('aria-pressed', 'true')
    expect(callout).toHaveTextContent('Perkiraan beli eceran')
    expect(callout).toHaveTextContent('Dihitung otomatis oleh RumaQ')

    // Clicking numbered pill (2. Pasar induk & 4. Patokan normal & 5. Label status)
    fireEvent.click(screen.getByTestId('pasar-info-pill-wholesale'))
    expect(callout).toHaveTextContent('Harga pasar induk')
    expect(callout.textContent).toMatch(/pedagang besar/i)

    fireEvent.click(screen.getByTestId('pasar-info-pill-normal'))
    expect(callout).toHaveTextContent('Patokan harga normal')
    expect(callout).toHaveTextContent('Badan Pangan Nasional')

    fireEvent.click(screen.getByTestId('pasar-info-pill-status'))
    expect(callout).toHaveTextContent('Label status')
    expect(callout).toHaveTextContent('Disimpulkan otomatis oleh RumaQ')

    // Structured 4-item source list present
    expect(screen.getByText('1. PIHPS Nasional — Bank Indonesia')).toBeInTheDocument()
    expect(
      screen.getByText('2. Info Pangan Jakarta — Perumda Pasar Jaya / Pemprov DKI')
    ).toBeInTheDocument()
    expect(screen.getByText('3. Badan Pangan Nasional (Bapanas) & Kemendag RI')).toBeInTheDocument()
    expect(screen.getByText('4. Perhitungan Otomatis RumaQ')).toBeInTheDocument()

    assertNoSub12pxText(view.container)
  })
})
