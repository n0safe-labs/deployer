import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AiRepository } from './ai.repository'

const suggestionRow = {
    id: '11111111-1111-4111-8111-111111111111',
    kind: 'incident_summary' as const,
    inputKind: 'incident' as const,
    inputRef: { incidentId: 'incident-1', questionHash: null },
    inputHash: 'hash-1',
    actorId: 'user-1',
    provider: 'openai',
    model: 'gpt-test',
    status: 'succeeded' as const,
    refusalCode: null,
    suggestion: 'Restart it.',
    evidence: [{ source: 'incident', label: 'Incident', text: 'Down' }],
    promptChars: 100,
    redactionCount: 0,
    truncated: false,
    promptHash: 'prompt-1',
    promptTokens: 10,
    completionTokens: 5,
    latencyMs: 120,
    costUsd: 0.01,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
}

const runWithDb = <A>(
    effect: Effect.Effect<A, unknown, DatabasePort>,
    db: unknown
) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

const repository = new AiRepository.live()

describe('AiRepository', () => {
    it('lists actor suggestions with a total from the same filter', async () => {
        let selects = 0
        const firstRows: unknown[] = []
        const rowsChain = {
            from: () => rowsChain,
            where: () => rowsChain,
            orderBy: () => rowsChain,
            limit: () => rowsChain,
            offset: (value: number) => {
                firstRows.push(value)
                return Effect.succeed([suggestionRow])
            },
        }
        const countChain = {
            from: () => countChain,
            where: () => Effect.succeed([{ value: 3 }]),
        }
        const db = {
            select: () => {
                selects += 1
                return selects === 1 ? rowsChain : countChain
            },
        }

        const page = await runWithDb(
            repository.listSuggestions({
                actorId: 'user-1',
                kind: 'incident_summary',
                limit: 10,
                offset: 20,
            }),
            db
        )

        expect(page.rows).toHaveLength(1)
        expect(page.total).toBe(3)
        expect(firstRows).toEqual([20])
    })

    it('inserts a usage row and returns it', async () => {
        let values: Record<string, unknown> = {}
        const row = {
            id: '22222222-2222-4222-8222-222222222222',
            suggestionId: suggestionRow.id,
            actorId: 'user-1',
            kind: 'incident_summary',
            provider: 'openai',
            model: 'gpt-test',
            inputTokens: 10,
            outputTokens: 5,
            costUsd: 0.01,
            latencyMs: 120,
            outcome: 'succeeded' as const,
            refusalCode: null,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
        }
        const chain = {
            insert: () => chain,
            values: (value: Record<string, unknown>) => {
                values = value
                return chain
            },
            returning: () => Effect.succeed([row]),
        }

        const written = await runWithDb(
            repository.createUsage({
                suggestionId: suggestionRow.id,
                actorId: 'user-1',
                kind: 'incident_summary',
                provider: 'openai',
                model: 'gpt-test',
                inputTokens: 10,
                outputTokens: 5,
                costUsd: 0.01,
                latencyMs: 120,
                outcome: 'succeeded',
                refusalCode: null,
            }),
            chain
        )

        expect(values.outcome).toBe('succeeded')
        expect(written).toEqual(row)
    })
})
