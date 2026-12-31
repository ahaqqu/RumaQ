import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { useBrochureSwipe } from './use-brochure-swipe'

function SwipeSurface({
  onSwipeLeft,
  onSwipeRight,
  onClick,
}: {
  onSwipeLeft: () => void
  onSwipeRight: () => void
  onClick?: () => void
}) {
  const handlers = useBrochureSwipe({ onSwipeLeft, onSwipeRight })
  return (
    <div data-testid="surface" {...handlers} onClick={onClick}>
      surface
    </div>
  )
}

function pointerInit(pointerId: number, clientX: number, clientY: number) {
  return {
    pointerId,
    pointerType: 'touch',
    isPrimary: true,
    clientX,
    clientY,
  }
}

function drag(
  element: HTMLElement,
  fromX: number,
  toX: number,
  fromY = 100,
  toY = fromY,
  pointerId = 1
) {
  fireEvent.pointerDown(element, pointerInit(pointerId, fromX, fromY))
  fireEvent.pointerMove(element, pointerInit(pointerId, toX, toY))
  fireEvent.pointerUp(element, pointerInit(pointerId, toX, toY))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useBrochureSwipe', () => {
  it('navigates only after the 48px threshold and in the drag direction', () => {
    const onSwipeLeft = vi.fn()
    const onSwipeRight = vi.fn()
    render(<SwipeSurface onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight} />)
    const surface = screen.getByTestId('surface')

    drag(surface, 100, 147, 100, 100, 1)
    expect(onSwipeLeft).not.toHaveBeenCalled()
    expect(onSwipeRight).not.toHaveBeenCalled()

    drag(surface, 100, 148, 100, 100, 2)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)

    drag(surface, 148, 100, 100, 100, 3)
    expect(onSwipeLeft).toHaveBeenCalledTimes(1)
  })

  it('ignores vertical drags and vertical-dominant moves', () => {
    const onSwipeLeft = vi.fn()
    const onSwipeRight = vi.fn()
    render(<SwipeSurface onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight} />)
    const surface = screen.getByTestId('surface')

    drag(surface, 100, 100, 100, 180, 1)
    // dx=40 below the 48px navigation threshold while dy=50 dominates dx.
    drag(surface, 100, 140, 100, 150, 2)
    expect(onSwipeLeft).not.toHaveBeenCalled()
    expect(onSwipeRight).not.toHaveBeenCalled()

    drag(surface, 100, 160, 100, 100, 3)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)
  })

  it('cancels the active gesture on pointercancel and accepts the next swipe', () => {
    const onSwipeLeft = vi.fn()
    const onSwipeRight = vi.fn()
    render(<SwipeSurface onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight} />)
    const surface = screen.getByTestId('surface')

    fireEvent.pointerDown(surface, pointerInit(1, 100, 100))
    fireEvent.pointerMove(surface, pointerInit(1, 160, 100))
    fireEvent.pointerCancel(surface, pointerInit(1, 160, 100))
    expect(onSwipeRight).not.toHaveBeenCalled()

    drag(surface, 100, 170, 100, 100, 2)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)
  })

  it('resolves a missed pointerup from the window listener and suppresses its click', () => {
    const onSwipeLeft = vi.fn()
    const onSwipeRight = vi.fn()
    const onClick = vi.fn()
    render(<SwipeSurface onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight} onClick={onClick} />)
    const surface = screen.getByTestId('surface')

    fireEvent.pointerDown(surface, pointerInit(1, 100, 100))
    fireEvent.pointerMove(surface, pointerInit(1, 160, 100))
    // The pointer left the surface: no element pointerup ever arrives.
    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 160,
        clientY: 100,
      })
    )
    expect(onSwipeRight).toHaveBeenCalledTimes(1)

    fireEvent.click(surface)
    expect(onClick).not.toHaveBeenCalled()

    drag(surface, 160, 100, 100, 100, 2)
    expect(onSwipeLeft).toHaveBeenCalledTimes(1)
  })

  it('cancels on window blur so a lost pointer cannot wedge the gesture', () => {
    const onSwipeLeft = vi.fn()
    const onSwipeRight = vi.fn()
    render(<SwipeSurface onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight} />)
    const surface = screen.getByTestId('surface')

    fireEvent.pointerDown(surface, pointerInit(1, 100, 100))
    fireEvent.pointerMove(surface, pointerInit(1, 160, 100))
    window.dispatchEvent(new Event('blur'))
    fireEvent.pointerUp(surface, pointerInit(1, 160, 100))
    expect(onSwipeRight).not.toHaveBeenCalled()

    drag(surface, 100, 170, 100, 100, 2)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)
  })
})
