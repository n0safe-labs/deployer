import { describe, expect, it } from 'vitest'

import { isQuorumIntact } from './quorum'

describe('isQuorumIntact', () => {
    it('requires > half of managers reachable', () => {
        expect(isQuorumIntact(2, 3)).toBe(true)
        expect(isQuorumIntact(1, 3)).toBe(false) // floor(3/2)+1 = 2
    })

    it('single manager is always intact when reachable', () => {
        expect(isQuorumIntact(1, 1)).toBe(true)
        expect(isQuorumIntact(0, 1)).toBe(false)
    })

    it('treats zero total as intact only when something is reachable', () => {
        expect(isQuorumIntact(1, 0)).toBe(true)
        expect(isQuorumIntact(0, 0)).toBe(false)
    })

    it('four-manager cluster needs 3 reachable', () => {
        expect(isQuorumIntact(3, 4)).toBe(true)
        expect(isQuorumIntact(2, 4)).toBe(false)
    })
})
