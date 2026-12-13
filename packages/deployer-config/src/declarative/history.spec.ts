import { describe, expect, it } from 'vitest'

import { historyLine } from './history'

import type { DeclarativeHistoryEntry } from './history'

function entry(
    overrides: Partial<DeclarativeHistoryEntry> = {}
): DeclarativeHistoryEntry {
    return {
        id: 'entry-1',
        projectId: 'project-1',
        operation: 'apply',
        status: 'applied',
        actorId: null,
        actorName: 'alice',
        manifestHash: 'manifest-hash',
        planHash: '0123456789abcdef0123456789abcdef',
        expectedPlanHash: '0123456789abcdef0123456789abcdef',
        summary: {
            create: 2,
            update: 1,
            unchanged: 4,
            remove: 0,
            manual: 0,
            errors: 0,
        },
        changes: [],
        diagnostics: [],
        secretReferences: [],
        createdAt: '2026-12-13T00:00:00.000Z',
        ...overrides,
    }
}

describe('historyLine', () => {
    it('prints actor, operation, hash prefix and the changed count', () => {
        const line = historyLine(entry())
        expect(line).toContain('2026-12-13T00:00:00.000Z')
        expect(line).toContain('alice')
        expect(line).toContain('apply')
        expect(line).toContain('0123456789ab')
        expect(line).toContain('3 changes')
    })

    it('does not count unchanged rows as changes', () => {
        expect(
            historyLine(
                entry({
                    summary: {
                        create: 0,
                        update: 0,
                        unchanged: 9,
                        remove: 0,
                        manual: 0,
                        errors: 0,
                    },
                })
            )
        ).toContain('0 changes')
    })

    it('uses the singular and falls back to the actor id, then system', () => {
        expect(
            historyLine(
                entry({
                    actorName: null,
                    actorId: 'user-9',
                    summary: {
                        create: 1,
                        update: 0,
                        unchanged: 0,
                        remove: 0,
                        manual: 0,
                        errors: 0,
                    },
                })
            )
        ).toContain('user-9')
        expect(
            historyLine(
                entry({
                    actorName: null,
                    actorId: null,
                    summary: {
                        create: 1,
                        update: 0,
                        unchanged: 0,
                        remove: 0,
                        manual: 0,
                        errors: 0,
                    },
                })
            )
        ).toBe(
            '2026-12-13T00:00:00.000Z system apply 0123456789ab 1 change'
        )
    })
})
