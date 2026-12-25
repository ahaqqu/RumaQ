import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ArrowRight, Search, Tag } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { InputBar, type InputBarProps } from './InputBar'

describe('InputBar shared 48px input bar (#1041)', () => {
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

  it('renders a 48px bar, a 44px input and a 44px submit button', () => {
    const { view } = renderBar()
    const form = view.container.querySelector('form')
    expect(form?.querySelector('div.h-12')).not.toBeNull()

    const input = screen.getByPlaceholderText('Cari produk')
    expect(input).toHaveClass('min-h-[44px]', 'search-field')
    expect(input).toHaveClass('focus-visible:outline-2')
    expect(input).toHaveClass('focus-visible:outline-offset-2')
    expect(input).toHaveClass('focus-visible:outline-gold')

    const submit = screen.getByRole('button', { name: 'Cari' })
    expect(submit).toHaveClass('h-11', 'w-11')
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
    expect(screen.getByText('Tambah pantauan', { selector: 'label' })).toBeVisible()
    expect(input.closest('form')?.querySelector('.lucide-tag')).not.toBeNull()
    expect(input.closest('form')?.querySelector('.lucide-search')).toBeNull()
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

  it('gives the clear control a 44x44 hit area while keeping the 32px visual chip (#1038)', () => {
    renderBar({
      clear: { label: 'Hapus pencarian', onClick: vi.fn() },
    })

    const clear = screen.getByRole('button', { name: 'Hapus pencarian' })
    expect(clear).toHaveClass('h-11', 'w-11')
    expect(clear.querySelector('span')).toHaveClass('h-8', 'w-8')
  })

  it('omits the clear button without a clear handler', () => {
    renderBar()
    expect(screen.queryByRole('button', { name: 'Hapus pencarian' })).not.toBeInTheDocument()
  })
})
