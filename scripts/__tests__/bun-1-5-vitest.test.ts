import { describe, expect, it, vi } from 'vitest'

import { add, subtract } from './fixtures/bun-1-5-vitest-fixture'

const mocks = vi.hoisted(() => {
    const calls: Array<[number, number]> = []
    return {
        calls,
        add: (a: number, b: number) => {
            calls.push([a, b])
            return a + b + 40
        },
    }
})

vi.mock('./fixtures/bun-1-5-vitest-fixture', () => ({
    add: mocks.add,
    subtract: (a: number, b: number) => a - b,
}))

describe('vitest compatibility under bun test', () => {
    it('hoists vi.mock and exposes vi.hoisted state to the factory', () => {
        expect(add(2, 3)).toBe(45)
        expect(subtract(5, 2)).toBe(3)
        expect(mocks.calls).toEqual([[2, 3]])
    })

    it('supports expect.poll', async () => {
        let attempts = 0
        await expect
            .poll(() => ++attempts, { interval: 1, timeout: 500 })
            .toBe(3)
        expect(attempts).toBe(3)
    })
})
