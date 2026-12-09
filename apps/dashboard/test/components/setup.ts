import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

/**
 * The jsdom shims every dashboard component expects.
 *
 * The design system uses media queries, virtualised/observed tables and dialogs; jsdom
 * implements none of those. Each shim is a no-op that answers the shape the component
 * reads. Testing Library cleanup runs after every test so portals and listeners do not
 * leak into the next render.
 */
afterEach(() => {
    cleanup()
})

Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    })),
})

class ResizeObserverStub {
    observe = () => undefined
    unobserve = () => undefined
    disconnect = () => undefined
}
class IntersectionObserverStub {
    observe = () => undefined
    unobserve = () => undefined
    disconnect = () => undefined
    takeRecords() {
        return []
    }
}

globalThis.ResizeObserver = ResizeObserverStub
globalThis.IntersectionObserver =
    IntersectionObserverStub as unknown as typeof IntersectionObserver
window.scrollTo = vi.fn()
