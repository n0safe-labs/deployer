import { describe, expect, it } from 'vitest'

import { diffLines, diffStats } from './line-diff'

describe('diffLines', () => {
    it('marks identical text as unchanged', () => {
        const lines = diffLines('a\nb\n', 'a\nb\n')
        expect(lines.map((line) => line.kind)).toEqual(['same', 'same'])
        expect(diffStats(lines)).toEqual({ added: 0, removed: 0, same: 2 })
    })

    it('reports added and removed lines in order', () => {
        const lines = diffLines('a\nb\nc', 'a\nx\nc\nd')
        expect(lines).toEqual([
            { kind: 'same', text: 'a' },
            { kind: 'removed', text: 'b' },
            { kind: 'added', text: 'x' },
            { kind: 'same', text: 'c' },
            { kind: 'added', text: 'd' },
        ])
    })

    it('treats an empty before as all added and an empty after as all removed', () => {
        expect(diffLines('', 'a\nb').map((line) => line.kind)).toEqual([
            'added',
            'added',
        ])
        expect(diffLines('a\nb', '').map((line) => line.kind)).toEqual([
            'removed',
            'removed',
        ])
        expect(diffLines('', '')).toEqual([])
    })

    it('keeps a moved line as one removal and one addition', () => {
        const stats = diffStats(diffLines('a\nb\nc', 'b\nc\na'))
        expect(stats.same).toBe(2)
        expect(stats.added).toBe(1)
        expect(stats.removed).toBe(1)
    })

    it('is deterministic', () => {
        expect(diffLines('a\nb', 'b\na')).toEqual(diffLines('a\nb', 'b\na'))
    })
})
