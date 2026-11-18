import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
    serviceConfigDirtyCount,
    setServiceConfigDirty,
    useReportServiceConfigDirty,
    useServiceConfigDirty,
} from '../config-dirty'

/**
 * The deploy confirm reads this store; the four config views write it. A stale
 * count would warn about an edit that was already saved, so the clear on save
 * (count → 0) and on unmount are the contract under test.
 */
afterEach(() => {
    cleanup()
    setServiceConfigDirty('svc', 0)
})

describe('service config dirty registry', () => {
    it('reports the count a config view publishes', () => {
        const read = renderHook(() => useServiceConfigDirty('svc'))
        const write = renderHook(
            ({ count }: { count: number }) => {
                useReportServiceConfigDirty('svc', count)
            },
            { initialProps: { count: 0 } }
        )

        expect(read.result.current).toBe(0)

        write.rerender({ count: 2 })
        expect(read.result.current).toBe(2)

        // A save replaces the baseline, so the view reports 0 in the same render.
        write.rerender({ count: 0 })
        expect(read.result.current).toBe(0)
    })

    it('clears when the form that owns the buffer unmounts', () => {
        const write = renderHook(
            ({ count }: { count: number }) => {
                useReportServiceConfigDirty('svc', count)
            },
            { initialProps: { count: 3 } }
        )

        expect(serviceConfigDirtyCount('svc')).toBe(3)
        write.unmount()
        expect(serviceConfigDirtyCount('svc')).toBe(0)
    })
})
