import { describe, expect, it } from 'vitest'

import { validateGroupTree } from './group-tree-validation'

const node = (id: string, parentId: string | null) => ({ id, parentId })

describe('validateGroupTree', () => {
    it('memoizes valid depths up to the limit', () => {
        const result = validateGroupTree([
            node('root', null),
            node('a', 'root'),
            node('b', 'a'),
            node('c', 'b'),
            node('deep', 'c'),
        ])
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.depths.get('root')).toBe(1)
        expect(result.depths.get('deep')).toBe(5)
    })

    it('refuses a tree deeper than 8 levels', () => {
        const nodes = [node('root', null)]
        for (let index = 1; index <= 8; index += 1) {
            nodes.push(
                node(
                    `g${String(index)}`,
                    index === 1 ? 'root' : `g${String(index - 1)}`
                )
            )
        }
        const result = validateGroupTree(nodes)
        expect(result).toEqual({
            ok: false,
            code: 'too_deep',
            reason: 'The tree can be 8 levels deep at most.',
        })
    })

    it('refuses a missing parent', () => {
        const result = validateGroupTree([
            node('root', null),
            node('a', 'ghost'),
        ])
        expect(result).toEqual({
            ok: false,
            code: 'missing_parent',
            reason: 'A group points at a parent that is not in the tree.',
        })
    })

    it('refuses a self cycle, a two-node cycle and a three-node cycle', () => {
        for (const nodes of [
            [node('a', 'a')],
            [node('a', 'b'), node('b', 'a')],
            [node('a', 'b'), node('b', 'c'), node('c', 'a')],
        ]) {
            const result = validateGroupTree(nodes)
            expect(result).toMatchObject({ ok: false, code: 'cycle' })
        }
    })

    it('rejects a long cycle iteratively without overflowing the stack', () => {
        const size = 20_000
        const nodes = Array.from({ length: size }, (_, index) =>
            node(`g${String(index)}`, `g${String((index + 1) % size)}`)
        )
        const result = validateGroupTree(nodes)
        expect(result).toMatchObject({ ok: false, code: 'cycle' })
    })

    it('walks a long valid chain iteratively without overflowing the stack', () => {
        const size = 20_000
        const nodes = [node('root', null)]
        for (let index = 1; index < size; index += 1) {
            nodes.push(
                node(
                    `g${String(index)}`,
                    index === 1 ? 'root' : `g${String(index - 1)}`
                )
            )
        }
        // Depth limit is checked iteratively: the walk reaches the limit, not a RangeError.
        expect(validateGroupTree(nodes, size + 1).ok).toBe(true)
        const tooDeep = validateGroupTree(nodes)
        expect(tooDeep).toMatchObject({ ok: false, code: 'too_deep' })
    })
})
