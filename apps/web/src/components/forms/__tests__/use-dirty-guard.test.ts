import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { countChanges, useDirtyGuard } from '../use-dirty-guard'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

describe('countChanges', () => {
    it('ignores equal snapshots and counts changed top-level fields', () => {
        expect(countChanges({ a: 'x', b: 1 }, { a: 'x', b: 1 })).toBe(0)
        expect(countChanges({ a: 'x', b: 1 }, { a: 'y', b: 1 })).toBe(1)
        expect(countChanges({ a: 'x', b: [1] }, { a: 'y', b: [2] })).toBe(2)
    })
})

describe('useDirtyGuard', () => {
    function renderGuard(current: { name: string }) {
        return renderHook(
            (props: { current: { name: string } }) =>
                useDirtyGuard({ name: 'a' }, props.current),
            { initialProps: { current } }
        )
    }

    it('registers beforeunload only while dirty', () => {
        const { rerender } = renderGuard({ name: 'a' })

        const clean = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(clean)
        expect(clean.defaultPrevented).toBe(false)

        rerender({ current: { name: 'b' } })

        const dirty = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(dirty)
        expect(dirty.defaultPrevented).toBe(true)
    })

    it('blocks navigation only when the user cancels', () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
        const { result, rerender } = renderGuard({ name: 'a' })

        const cleanEvent = { preventDefault: vi.fn() }
        expect(result.current.confirmNavigation(cleanEvent)).toBe(true)
        expect(cleanEvent.preventDefault).not.toHaveBeenCalled()
        expect(confirm).not.toHaveBeenCalled()

        rerender({ current: { name: 'b' } })

        const dirtyEvent = { preventDefault: vi.fn() }
        expect(result.current.confirmNavigation(dirtyEvent)).toBe(false)
        expect(dirtyEvent.preventDefault).toHaveBeenCalledTimes(1)
        expect(confirm).toHaveBeenCalledTimes(1)

        confirm.mockReturnValue(true)
        expect(result.current.confirmNavigation()).toBe(true)
    })
})
