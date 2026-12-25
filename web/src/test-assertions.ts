import { expect } from 'vite-plus/test'

/**
 * Public type floor (#1038 M2): no element under `root` may use an arbitrary
 * Tailwind text size below 12px (`text-[9px]`, `text-[0.5rem]`, …). Named
 * utilities below 12px do not exist in the design tokens; this guards the
 * arbitrary values that slipped past the floor before.
 */
export function assertNoSub12pxText(root: HTMLElement | null): void {
  expect(root).not.toBeNull()
  for (const el of Array.from(root!.querySelectorAll('*'))) {
    const cls = el.getAttribute('class') ?? ''
    for (const match of cls.matchAll(/text-\[([0-9.]+)(px|rem|em)\]/g)) {
      const sizePx = Number(match[1]) * (match[2] === 'px' ? 1 : 16)
      expect(sizePx).toBeGreaterThanOrEqual(12)
    }
  }
}
