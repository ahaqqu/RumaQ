import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ArrowRight, Search, Tag } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { InputBar, type InputBarProps } from './InputBar'

describe('InputBar shared A1 52px search pill (#1041, #1161)', () => {
  afterEach(() => {
    cleanup()
  })

  function renderBar(overrides: Partial<InputBarProps> = {}) {
    const onSubmit = vi.fn()
    const onValueChange = vi.fn()
    const view = render(
      <InputBar
        id="test-input"
        value=""
        onValueChange={onValueChange}
        onSubmit={onSubmit}
        label="Cari"
        placeholder="Cari produk"
        icon={Search}
        submitIcon={ArrowRight}
        submitLabel="Cari"
        {...overrides}
      />
    )
    return { onSubmit, onValueChange, view }
  }

  it('renders a 52px A1 search pill, a 44px input and a 44px gold submit button', () => {
    const { view } = renderBar()
    const form = view.container.querySelector('form')
    const bar = form?.querySelector('div.a1-search')
    expect(bar).not.toBeNull()
    expect(bar).toHaveClass('min-h-[52px]')

    const input = screen.getByPlaceholderText('Cari produk')
    expect(input).toHaveClass('min-h-[44px]', 'search-field', 'outline-none')
    // No border while typing (owner review 2026-12-27): the input takes no
    // focus ring; the gold caret is the only focus cue.
    expect(input).not.toHaveClass('focus-visible:outline-gold')
    expect(input).not.toHaveClass('focus-visible:outline-2')

    const submit = screen.getByRole('button', { name: 'Cari' })
    expect(submit).toHaveClass('h-11', 'w-11', 'a1-gold-cta', 'text-a1-espresso')
    expect(submit.querySelector('.lucide-arrow-right')).not.toBeNull()
  })

  it('keeps the label as the accessible name and shows it above the bar on request', () => {
    renderBar({
      label: 'Tambah pantauan',
      showLabel: true,
      placeholder: 'mis. minyak',
      icon: Tag,
      submitIcon: ArrowRight,
    })

    const input = screen.getByPlaceholderText('mis. minyak')
    expect(input).toHaveAccessibleName('Tambah pantauan')
    const label = screen.getByText('Tambah pantauan', { selector: 'label' })
    expect(label).toBeVisible()
    expect(label).toHaveClass('text-a1-cream-2')
    expect(input.closest('form')?.querySelector('.lucide-tag')).not.toBeNull()
    expect(input.closest('form')?.querySelector('.lucide-search')).toBeNull()
  })

  it('uses ink label text when the field sits on a porcelain panel (#1164)', () => {
    renderBar({
      label: 'Tambah barang sendiri',
      showLabel: true,
      tone: 'light',
      placeholder: 'mis. gula pasir',
      icon: Tag,
      submitIcon: ArrowRight,
    })

    const label = screen.getByText('Tambah barang sendiri', { selector: 'label' })
    expect(label).toBeVisible()
    expect(label).toHaveClass('text-ink-2')
    expect(label).not.toHaveClass('text-a1-cream-2')
  })

  it('hides the label for search bars', () => {
    renderBar()
    expect(screen.getByText('Cari', { selector: 'label' })).toHaveClass('sr-only')
  })

  it('submits without a page reload and reports keystrokes', () => {
    const { onSubmit, onValueChange } = renderBar()
    const input = screen.getByPlaceholderText('Cari produk')
    fireEvent.change(input, { target: { value: 'susu' } })
    expect(onValueChange).toHaveBeenCalledWith('susu')

    const form = input.closest('form')
    expect(form).not.toBeNull()
    fireEvent.submit(form!)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('renders the clear button only when clear is provided and disables submit on request', () => {
    const onClear = vi.fn()
    renderBar({
      clear: { label: 'Hapus pencarian', onClick: onClear },
      submitDisabled: true,
    })

    const clear = screen.getByRole('button', { name: 'Hapus pencarian' })
    fireEvent.click(clear)
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Cari' })).toBeDisabled()
  })

  it('gives the clear control a 44x44 hit area with an inline A1 clear chip (#1038, #1161)', () => {
    renderBar({
      clear: { label: 'Hapus pencarian', onClick: vi.fn() },
    })

    const clear = screen.getByRole('button', { name: 'Hapus pencarian' })
    expect(clear).toHaveClass('h-11', 'w-11', 'rounded-xl', 'bg-a1-wash-on-dark')
    expect(clear.querySelector('.lucide-x')).not.toBeNull()
  })

  it('omits the clear button without a clear handler', () => {
    renderBar()
    expect(screen.queryByRole('button', { name: 'Hapus pencarian' })).not.toBeInTheDocument()
  })
})
