import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { AuditRepository } from './audit.repository'

const provideDb = (db: unknown) => <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>
) => effect.pipe(Effect.provideService(DatabasePort, { db } as never))

describe('AuditRepository.appendExact', () => {
    it('inserts exactly the supplied fields without enrichment and returns the row id', async () => {
        const values: unknown[] = []
        const returning = vi.fn(() => Effect.succeed([{ id: 17 }]))
        const chain = {
            values: (input: unknown) => {
                values.push(input)
                return chain
            },
            returning,
        }
        const insert = vi.fn(() => chain)

        const id = await Effect.runPromise(
            new AuditRepository.live()
                .appendExact({
                    action: 'incident-note',
                    actorId: 'user-1',
                    targetId: 'service:1@1',
                    detail: { body: 'note', resourceKey: 'service:1' },
                })
                .pipe(provideDb({ insert }))
        )

        expect(id).toBe(17)
        expect(insert).toHaveBeenCalledTimes(1)
        expect(insert).toHaveBeenCalledWith(authAuditEvents)
        expect(values).toEqual([
            {
                action: 'incident-note',
                actorId: 'user-1',
                targetId: 'service:1@1',
                detail: { body: 'note', resourceKey: 'service:1' },
            },
        ])
        expect(Object.keys(values[0] as object).sort()).toEqual([
            'action',
            'actorId',
            'detail',
            'targetId',
        ])
    })

    it('propagates a database rejection as StorageFailure', async () => {
        const chain = {
            values: () => chain,
            returning: () => Effect.fail(new Error('audit db down')),
        }
        const insert = vi.fn(() => chain)

        const exit = await Effect.runPromiseExit(
            new AuditRepository.live()
                .appendExact({
                    action: 'incident-ack',
                    actorId: 'user-1',
                    targetId: 'service:1@1',
                    detail: {},
                })
                .pipe(provideDb({ insert }))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })

    it('fails when the insert returns no row', async () => {
        const chain = {
            values: () => chain,
            returning: () => Effect.succeed([]),
        }
        const insert = vi.fn(() => chain)

        const exit = await Effect.runPromiseExit(
            new AuditRepository.live()
                .appendExact({
                    action: 'incident-close',
                    actorId: 'user-1',
                    targetId: 'service:1@1',
                    detail: {},
                })
                .pipe(provideDb({ insert }))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})
