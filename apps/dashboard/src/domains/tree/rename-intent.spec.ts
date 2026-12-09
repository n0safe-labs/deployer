import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    clearGroupRename,
    isRenamingFrom,
    markGroupRename,
} from './rename-intent'

describe('group rename intent', () => {
    beforeEach(() => {
        clearGroupRename()
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('marks only the old address as mid-rename', () => {
        markGroupRename('northwind/store', 'northwind/shop')

        expect(isRenamingFrom('northwind/store')).toBe(true)
        expect(isRenamingFrom('northwind/shop')).toBe(false)
        expect(isRenamingFrom('northwind/other')).toBe(false)
    })

    it('expires after ten seconds so a real miss shows the empty state', () => {
        markGroupRename('northwind/store', 'northwind/shop')

        vi.advanceTimersByTime(10_001)

        expect(isRenamingFrom('northwind/store')).toBe(false)
    })

    it('clears when the destination resolves', () => {
        markGroupRename('northwind/store', 'northwind/shop')

        clearGroupRename('northwind/shop')

        expect(isRenamingFrom('northwind/store')).toBe(false)
    })

    it('leaves the intent alone for an unrelated path', () => {
        markGroupRename('northwind/store', 'northwind/shop')

        clearGroupRename('northwind/other')

        expect(isRenamingFrom('northwind/store')).toBe(true)
    })

    it('clears unconditionally without a path', () => {
        markGroupRename('northwind/store', 'northwind/shop')

        clearGroupRename()

        expect(isRenamingFrom('northwind/store')).toBe(false)
    })
})
