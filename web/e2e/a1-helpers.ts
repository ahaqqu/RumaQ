import { expect, type Page } from '@playwright/test'
import { GUEST_STORE_KEY } from './helpers'

export const LONG_SELECTED_DATES = [
  { locale: 'en', date: '2026-12-30', label: 'Wednesday 30 Dec' },
  { locale: 'en', date: '2026-09-30', label: 'Wednesday 30 Sept' },
  { locale: 'id', date: '2026-12-30', label: 'Rabu, 30 Des' },
  { locale: 'id', date: '2026-08-30', label: 'Minggu, 30 Agu' },
] as const

export type Rect = { left: number; right: number; top: number; bottom: number }

export function intersects(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  )
}

export async function readHeroGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (rect: DOMRect) => ({
      left: round(rect.left),
      right: round(rect.right),
      top: round(rect.top),
      bottom: round(rect.bottom),
      width: round(rect.width),
      height: round(rect.height),
    })
    const lineRects = (el: Element | null) => {
      if (!el) {
        return []
      }
      const rects: ReturnType<typeof toRect>[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        if (!node.textContent?.trim()) {
          continue
        }
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width > 0 && rect.height > 0) {
            rects.push(toRect(rect))
          }
        }
      }
      return rects
    }

    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
    const mascot = hero?.querySelector('[data-testid="home-hero-mascot"]')
    const svg = mascot?.querySelector('svg')
    if (!hero || !mascot || !svg) {
      return null
    }

    const mascotRect = toRect(mascot.getBoundingClientRect())
    const dataLines: Array<{
      tag: string
      text: string
      lines: ReturnType<typeof lineRects>
    }> = []
    for (const el of [hero.querySelector('h1'), ...Array.from(hero.querySelectorAll('p'))]) {
      if (!el) {
        continue
      }
      dataLines.push({
        tag: el.tagName.toLowerCase(),
        text: (el.textContent ?? '').trim(),
        lines: lineRects(el),
      })
    }
    const controls = Array.from(hero.querySelectorAll('button, a')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      rect: toRect(el.getBoundingClientRect()),
    }))

    const topRow = hero.querySelector('div.relative.z-10 > div.flex')
    const topRowButtons = topRow ? Array.from(topRow.querySelectorAll('button')) : []
    const dateButton = topRowButtons[0] ?? null
    const clearButton = topRowButtons[1] ?? null
    const chip = dateButton?.parentElement ?? null
    const labelSpan = dateButton?.querySelector('span') ?? null

    let chipGeometry = null
    if (dateButton && chip && labelSpan) {
      const chipRect = chip.getBoundingClientRect()
      const buttonRect = dateButton.getBoundingClientRect()
      const labelRect = labelSpan.getBoundingClientRect()
      const labelLines = lineRects(labelSpan)
      const clearRect = clearButton ? clearButton.getBoundingClientRect() : null
      const xIcon = clearButton?.querySelector('svg') ?? null
      const xIconRect = xIcon ? xIcon.getBoundingClientRect() : null
      const labelTapHits = labelLines.flatMap((line) => {
        const y = (line.top + line.bottom) / 2
        return [line.left + 1, (line.left + line.right) / 2, line.right - 1].map((x) => {
          const el = document.elementFromPoint(x, y)
          return {
            x: round(x),
            y: round(y),
            tag: el?.tagName.toLowerCase() ?? null,
            insideDateButton: el !== null && dateButton.contains(el),
            insideClearButton: el !== null && clearButton !== null && clearButton.contains(el),
          }
        })
      })
      const clearTapHit =
        clearButton && clearRect
          ? (() => {
              const x = clearRect.left + clearRect.width / 2
              const y = clearRect.top + clearRect.height / 2
              const el = document.elementFromPoint(x, y)
              return {
                x: round(x),
                y: round(y),
                tag: el?.tagName.toLowerCase() ?? null,
                insideClearButton: el !== null && clearButton.contains(el),
              }
            })()
          : null
      chipGeometry = {
        text: (labelSpan.textContent ?? '').trim(),
        chipRect: toRect(chipRect),
        buttonRect: toRect(buttonRect),
        labelRect: toRect(labelRect),
        labelLines,
        clearRect: clearRect ? toRect(clearRect) : null,
        xIconRect: xIconRect ? toRect(xIconRect) : null,
        labelTapHits,
        clearTapHit,
        scroll: {
          chip: {
            scrollWidth: chip.scrollWidth,
            clientWidth: chip.clientWidth,
            scrollHeight: chip.scrollHeight,
            clientHeight: chip.clientHeight,
          },
          button: {
            scrollWidth: dateButton.scrollWidth,
            clientWidth: dateButton.clientWidth,
          },
          label: {
            scrollWidth: labelSpan.scrollWidth,
            clientWidth: labelSpan.clientWidth,
          },
        },
      }
    }

    const svgRect = svg.getBoundingClientRect()
    const h1 = hero.querySelector('h1')
    const h1Rect = h1?.getBoundingClientRect() ?? null
    const h1LineHeight = h1 ? parseFloat(window.getComputedStyle(h1).lineHeight) : 0
    return {
      widthAttr: svg.getAttribute('width'),
      heightAttr: svg.getAttribute('height'),
      renderedWidth: round(svgRect.width),
      renderedHeight: round(svgRect.height),
      mascotRect,
      dataLines,
      controls,
      chip: chipGeometry,
      h1: h1Rect
        ? {
            text: (h1?.textContent ?? '').trim(),
            height: round(h1Rect.height),
            lineHeight: round(h1LineHeight),
          }
        : null,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

export type HeroGeometry = NonNullable<Awaited<ReturnType<typeof readHeroGeometry>>>

export async function readHeroActionsGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (rect: DOMRect) => ({
      left: round(rect.left),
      right: round(rect.right),
      top: round(rect.top),
      bottom: round(rect.bottom),
      width: round(rect.width),
      height: round(rect.height),
    })
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
    const flowRoot = hero?.querySelector('div.flow-root') ?? null
    const mascot = hero?.querySelector('[data-testid="home-hero-mascot"]') ?? null
    const actionsRow = flowRoot?.nextElementSibling as HTMLElement | null
    const paragraphs = hero ? Array.from(hero.querySelectorAll('p')) : []
    const proof = paragraphs[paragraphs.length - 1] ?? null
    const dateButton = actionsRow?.querySelector('button') ?? null
    const chip = dateButton?.parentElement ?? null
    // No Belanja pill in the hero (owner review 2026-12-27): the bottom tab
    // carries the count, so Favorit (and Stok, when the pantry module is on)
    // are the only pills.
    const shopping = actionsRow?.querySelector('a[href^="/shopping"]') ?? null
    const watch = actionsRow?.querySelector('a[href^="/watchlist"]') ?? null
    const group = watch?.parentElement ?? null
    if (
      !hero ||
      !flowRoot ||
      !mascot ||
      !actionsRow ||
      !proof ||
      !dateButton ||
      !chip ||
      !watch ||
      !group
    ) {
      return null
    }
    const actionsStyle = window.getComputedStyle(actionsRow)
    return {
      flowRootClass: flowRoot.className,
      actionsRowClass: actionsRow.className,
      actionsJustify: actionsStyle.justifyContent,
      actionsRow: toRect(actionsRow.getBoundingClientRect()),
      mascot: toRect(mascot.getBoundingClientRect()),
      proof: toRect(proof.getBoundingClientRect()),
      chip: toRect(chip.getBoundingClientRect()),
      group: toRect(group.getBoundingClientRect()),
      watch: toRect(watch.getBoundingClientRect()),
      watchText: (watch.textContent ?? '').trim(),
      watchIconClass: watch.querySelector('svg')?.getAttribute('class') ?? '',
      shoppingInHero: shopping !== null,
      groupParentIsActionsRow: group.parentElement === actionsRow,
      order: Array.from(group.children).map(
        (child) => new URL(child.getAttribute('href') ?? '', window.location.origin).pathname
      ),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

export async function seedHeroActions(page: Page) {
  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    const store = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    store.schemaVersion = 1
    store.retailerRegionId = null
    store.watchlistItems = [
      {
        localId: 'hero-actions-watch-1',
        kind: 'keyword',
        keyword: 'minyak goreng',
        keywordNormalized: 'minyak goreng',
        addedAt: '2026-12-01T00:00:00.000Z',
      },
    ]
    store.shoppingList = {
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [
        {
          localId: 'hero-actions-1',
          kind: 'custom',
          customLabel: 'Gula Pasir',
          quantity: 1,
          unitLabel: null,
          checked: false,
          note: null,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          localId: 'hero-actions-2',
          kind: 'custom',
          customLabel: 'Garam Dapur',
          quantity: 1,
          unitLabel: null,
          checked: false,
          note: null,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }
    window.localStorage.setItem(key, JSON.stringify(store))
    window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
  }, GUEST_STORE_KEY)
}

export function expectChipGeometry(geometry: HeroGeometry): void {
  const chip = geometry.chip
  expect(chip, 'hero date chip missing').not.toBeNull()
  if (!chip) {
    return
  }
  expect(chip.text.length).toBeGreaterThan(0)
  expect(chip.labelLines.length).toBeGreaterThan(0)
  expect(chip.scroll.chip.scrollWidth).toBeLessThanOrEqual(chip.scroll.chip.clientWidth)
  expect(chip.scroll.chip.scrollHeight).toBeLessThanOrEqual(chip.scroll.chip.clientHeight)
  expect(chip.scroll.button.scrollWidth).toBeLessThanOrEqual(chip.scroll.button.clientWidth)
  expect(chip.scroll.label.scrollWidth).toBeLessThanOrEqual(chip.scroll.label.clientWidth)

  for (const line of chip.labelLines) {
    expect(intersects(line, geometry.mascotRect), 'date label overlaps mascot').toBe(false)
    expect(line.left, 'date label clipped left').toBeGreaterThanOrEqual(chip.chipRect.left - 0.5)
    expect(line.right, 'date label clipped right').toBeLessThanOrEqual(chip.chipRect.right + 0.5)
    expect(line.top, 'date label clipped top').toBeGreaterThanOrEqual(chip.chipRect.top - 0.5)
    expect(line.bottom, 'date label clipped bottom').toBeLessThanOrEqual(chip.chipRect.bottom + 0.5)
  }
  for (const hit of chip.labelTapHits) {
    expect(
      hit.insideDateButton,
      `tap at ${hit.x},${hit.y} hits ${hit.tag ?? 'nothing'} instead of the date button`
    ).toBe(true)
  }
  expect(intersects(chip.buttonRect, geometry.mascotRect), 'date button overlaps mascot').toBe(
    false
  )

  if (chip.clearRect && chip.xIconRect) {
    expect(intersects(chip.clearRect, geometry.mascotRect), 'clear × overlaps mascot').toBe(false)
    for (const line of chip.labelLines) {
      expect(intersects(line, chip.clearRect), 'date label overlaps clear hit box').toBe(false)
      expect(intersects(line, chip.xIconRect), 'date label overlaps clear × icon').toBe(false)
    }
    expect(chip.clearTapHit?.insideClearButton, 'tap on clear × does not hit clear button').toBe(
      true
    )
  } else {
    expect(chip.clearTapHit).toBeNull()
  }
}

export function expectHeroGeometry(geometry: HeroGeometry): void {
  expect(geometry.widthAttr).toBe('80')
  expect(geometry.heightAttr).toBe('80')
  expect(geometry.renderedWidth).toBe(80)
  expect(geometry.renderedHeight).toBe(80)

  // The loaded hero must render the h1 and both data lines; the fallback h1
  // alone must not make the overlap checks pass vacuously.
  expect(geometry.dataLines.map((line) => line.tag)).toEqual(['h1', 'p', 'p'])
  for (const line of geometry.dataLines) {
    expect(line.text.length).toBeGreaterThan(0)
    expect(line.lines.length).toBeGreaterThan(0)
  }
  const allTextRects = geometry.dataLines.flatMap((line) => line.lines)
  const overlaps = [...allTextRects, ...geometry.controls.map((control) => control.rect)]
    .filter((rect) => intersects(rect, geometry.mascotRect))
    .map((rect) => `${Math.round(rect.left)},${Math.round(rect.top)}`)
  expect(overlaps).toEqual([])
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
  expectChipGeometry(geometry)
}

export function expectH1SingleLine(geometry: HeroGeometry): void {
  expect(geometry.h1, 'hero h1 missing').not.toBeNull()
  if (!geometry.h1) {
    return
  }
  expect(geometry.h1.lineHeight).toBeGreaterThan(0)
  expect(
    geometry.h1.height,
    `hero h1 "${geometry.h1.text}" wrapped onto more than one line`
  ).toBeLessThanOrEqual(geometry.h1.lineHeight * 1.5)
}

export async function readPersonalHeaderGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (el: Element | null) => {
      if (!el) {
        return null
      }
      const rect = el.getBoundingClientRect()
      return {
        left: round(rect.left),
        right: round(rect.right),
        top: round(rect.top),
        bottom: round(rect.bottom),
        width: round(rect.width),
        height: round(rect.height),
      }
    }
    const h1 = document.querySelector('main h1')
    const header = h1?.closest('header') ?? null
    const titleBlock = h1?.parentElement ?? null
    const root = header?.parentElement ?? null
    const segment = root?.querySelector('[role="group"]') ?? null
    const headerRect = toRect(header)
    const titleBlockRect = toRect(titleBlock)
    const h1Rect = toRect(h1)
    return {
      headerClass: header?.getAttribute('class') ?? '',
      titleBlockClass: titleBlock?.getAttribute('class') ?? '',
      headerHeight: headerRect?.height ?? 0,
      headerWidth: headerRect?.width ?? 0,
      titleBlockHeight: titleBlockRect?.height ?? 0,
      h1Height: h1Rect?.height ?? 0,
      rootFirstIsSegment: root !== null && segment !== null && root.firstElementChild === segment,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

/**
 * Visible interactive targets under 44×44px. An icon button may draw smaller and
 * extend its hit box with a transparent absolutely positioned pseudo-element
 * (the 32px add-to-belanja slab over a product image carries a 44×44 `::after`),
 * so the measured size is the larger of the element rect and that pseudo rect.
 */
export async function readUndersizedTouchTargets(page: Page) {
  return page.evaluate(() => {
    const issues: Array<{ tag: string; text: string; width: number; height: number }> = []
    const px = (value: string | null | undefined) => {
      const match = /^(-?[\d.]+)px$/.exec((value ?? '').trim())
      return match ? Number(match[1]) : null
    }
    const hitSize = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect()
      let width = rect.width
      let height = rect.height
      const host = window.getComputedStyle(el)
      const padWidth =
        rect.width - (px(host.borderLeftWidth) ?? 0) - (px(host.borderRightWidth) ?? 0)
      const padHeight =
        rect.height - (px(host.borderTopWidth) ?? 0) - (px(host.borderBottomWidth) ?? 0)
      for (const pseudo of ['::before', '::after']) {
        const style = window.getComputedStyle(el, pseudo)
        if (
          style.content === 'none' ||
          style.content === 'normal' ||
          style.position !== 'absolute'
        ) {
          continue
        }
        const top = px(style.top)
        const left = px(style.left)
        const right = px(style.right)
        const bottom = px(style.bottom)
        if (top === null || left === null || right === null || bottom === null) {
          continue
        }
        // An absolutely positioned pseudo is laid out against the padding box.
        const pseudoWidth = padWidth - left - right
        const pseudoHeight = padHeight - top - bottom
        if (pseudoWidth > 0) width = Math.max(width, pseudoWidth)
        if (pseudoHeight > 0) height = Math.max(height, pseudoHeight)
      }
      return { width, height }
    }
    const candidates = document.querySelectorAll<HTMLElement>(
      'header button, header a, header select, nav a, main button, main a, main select, main input'
    )
    for (const el of candidates) {
      if (el.classList.contains('skip-link')) continue
      const style = window.getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const hit = hitSize(el)
      if (hit.width < 43.5 || hit.height < 43.5) {
        issues.push({
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(hit.width),
          height: Math.round(hit.height),
        })
      }
    }
    return issues
  })
}

export async function readDeviceLineGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (el: Element | null) => {
      if (!el) {
        return null
      }
      const rect = el.getBoundingClientRect()
      return {
        left: round(rect.left),
        right: round(rect.right),
        top: round(rect.top),
        bottom: round(rect.bottom),
        width: round(rect.width),
        height: round(rect.height),
      }
    }
    const main = document.querySelector('main')
    const device =
      Array.from(main?.querySelectorAll('p') ?? []).find((candidate) => {
        const text = (candidate.textContent ?? '').trim()
        return (
          text.startsWith('Tersimpan di perangkat ini.') || text.startsWith('Saved on this device.')
        )
      }) ?? null
    const deviceRect = device ? device.getBoundingClientRect() : null
    const isFixedOverlay = (el: Element | null) => {
      let node = el
      while (node && node !== main) {
        if (window.getComputedStyle(node).position === 'fixed') {
          return true
        }
        node = node.parentElement
      }
      return false
    }
    let contentBottom = 0
    for (const el of Array.from(main?.querySelectorAll('*') ?? [])) {
      if (device && (el === device || device.contains(el) || el.contains(device))) {
        continue
      }
      if (el.closest('header') || el.closest('.sr-only') || isFixedOverlay(el)) {
        continue
      }
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        continue
      }
      if (rect.bottom > contentBottom) {
        contentBottom = rect.bottom
      }
    }
    return {
      device: toRect(device),
      contentBottom: round(contentBottom),
      gap: deviceRect && contentBottom > 0 ? round(deviceRect.top - contentBottom) : null,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}
