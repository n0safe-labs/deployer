import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AlertEvaluatorRepository } from './alert-evaluator.repository'

const RULE_ID = '11111111-1111-4111-8111-111111111111'

describe('G09 alert evaluator repository auto-resolve scope', () => {
    it('updates only open metric-rule incidents of the disabled rule and never platform alerts', async () => {
        const where = vi.fn(() => ({
            returning: vi.fn(() =>
                Promise.resolve([{ id: 'incident-1' }, { id: 'incident-2' }])
            ),
        }))
        const set = vi.fn(() => ({ where }))
        const update = vi.fn(() => ({ set }))
        const tx = { update }
        const db = {
            transaction: async <A>(
                callback: (client: typeof tx) => Promise<A>
            ) => callback(tx),
        }
        const repository = new AlertEvaluatorRepository.live()
        const result = await Effect.runPromise(
            repository
                .resolveOpenIncidentsForRule(RULE_ID)
                .pipe(Effect.provideService(DatabasePort, { db } as never))
        )
        expect(result).toEqual({
            resolved: 2,
            incidentIds: ['incident-1', 'incident-2'],
        })
        expect(update).toHaveBeenCalledTimes(1)
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({ state: 'resolved' })
        )
        const condition = (where.mock.calls[0] as unknown[] | undefined)?.[0]
        const compiled = new PgDialect().sqlToQuery(condition as never)
        expect(compiled.sql).toContain('"notification_incidents"."state" =')
        expect(compiled.sql).toContain(
            '"notification_incidents"."resource_key" ='
        )
        expect(compiled.sql).toContain(
            '"notification_incidents"."resource_key" like'
        )
        expect(compiled.params).toContain(`metric-rule:${RULE_ID}`)
        expect(compiled.params).toContain(`metric-rule:${RULE_ID}:%`)
        expect(compiled.sql).not.toContain('platform-alert')
        expect(compiled.params.join(' ')).not.toContain('platform-alert')
    })
})

describe('G09 credential status persistence shape', () => {
    it('upserts the singleton credential row idempotently', async () => {
        const onConflictDoUpdate = vi.fn(() => Promise.resolve())
        const values = vi.fn(() => ({ onConflictDoUpdate }))
        const insert = vi.fn(() => ({ values }))
        const db = { insert }
        const repository = new AlertEvaluatorRepository.live()
        await Effect.runPromise(
            repository
                .recordCredentialStatus({
                    envVar: 'OBSERVABILITY_BACKGROUND_API_KEY',
                    status: 'notChecked',
                    checked: false,
                    reason: 'missing',
                    manualPath: 'scripts/provision-observability-key.ts',
                    checkedAt: new Date('2026-12-15T12:00:00.000Z'),
                })
                .pipe(Effect.provideService(DatabasePort, { db } as never))
        )
        expect(insert).toHaveBeenCalledTimes(1)
        expect(values).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'default',
                envVar: 'OBSERVABILITY_BACKGROUND_API_KEY',
                status: 'notChecked',
                checked: 0,
                reason: 'missing',
            })
        )
        expect(onConflictDoUpdate).toHaveBeenCalledTimes(1)
    })
})
