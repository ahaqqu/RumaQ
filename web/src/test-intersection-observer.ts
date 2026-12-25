type ObserverCallback = (
  entries: IntersectionObserverEntry[],
  observer: IntersectionObserver
) => void

function makeRect(top: number): DOMRectReadOnly {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 0,
    bottom: top,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  } as DOMRectReadOnly
}

/**
 * Minimal IntersectionObserver stub for jsdom. The first use in web/src is the
 * product-detail sticky add bar (#1003); tests drive visibility with emit().
 */
export class IntersectionObserverStub implements IntersectionObserver {
  static instances: IntersectionObserverStub[] = []

  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly scrollMargin = ''
  readonly thresholds: readonly number[] = []
  private readonly callback: ObserverCallback
  private readonly targets = new Set<Element>()

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback as ObserverCallback
    IntersectionObserverStub.instances.push(this)
  }

  observe(target: Element): void {
    this.targets.add(target)
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  disconnect(): void {
    this.targets.clear()
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  /** Test helper: emit one entry per currently observed target. */
  emit(isIntersecting: boolean, boundingTop = isIntersecting ? 1 : -1): void {
    const entries = Array.from(this.targets, (target) => {
      const boundingClientRect = makeRect(boundingTop)
      return {
        target,
        isIntersecting,
        intersectionRatio: isIntersecting ? 1 : 0,
        boundingClientRect,
        intersectionRect: isIntersecting ? boundingClientRect : makeRect(0),
        rootBounds: null,
        time: 0,
      } as IntersectionObserverEntry
    })
    if (entries.length > 0) {
      this.callback(entries, this)
    }
  }

  static reset(): void {
    IntersectionObserverStub.instances = []
  }
}
