import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageFailure } from '../database/storage'
import {
    createPlatformControlRemote,
    createPlatformControlStore,
    isSplitPlatformControlProcess,
    PlatformControlStore,
} from './platform-control.store'

/**
 * A tiny Effect database double for the legal-hold transaction paths. It runs the
 * callback as the PgClient transaction does, and records a rollback when the
 * callback effect fails (the signal the driver uses to roll back the transaction).
 */
function fakeStore(insertResult: Effect.Effect<unknown, unknown>) {
    const calls: string[] = []
    let rolledBack = false

    const db = {
        transaction: (run: (tx: unknown) => unknown) =>
            Effect.suspend(() => {
                const tx = {
                    execute: () => {
                        calls.push('lock')
                        return Effect.void
                    },
                    insert: () => {
                        calls.push('insert')
                        return {
                            values: () => ({ returning: () => insertResult }),
                        }
                    },
                }
                const program = run(tx)
                if (!Effect.isEffect(program)) {
                    return Effect.die(
                        new Error('transaction callback must return an Effect')
                    )
                }
                return program.pipe(
                    Effect.tapError(() =>
                        Effect.sync(() => {
                            rolledBack = true
                        })
                    )
                )
            }),
    }

    const store = new PlatformControlStore.live({
        database: { db } as never,
    })

    return { store, calls, wasRolledBack: () => rolledBack }
}

const holdInput = {
    scope: 'platform_audit' as const,
    actorUserId: 'user-1',
    reason: 'litigation',
    createdBy: 'operator-1',
}

describe('PlatformControlStore legal-hold transactions', () => {
    it('takes the transaction lock before inserting the hold', async () => {
        const hold = { id: 'hold-1', scope: 'platform_audit' }
        const { store, calls } = fakeStore(Effect.succeed([hold]))

        await expect(
            Effect.runPromise(store.createLegalHold(holdInput))
        ).resolves.toEqual(hold)
        expect(calls).toEqual(['lock', 'insert'])
    })

    it('rolls back and maps an insert failure to StorageFailure', async () => {
        const { store, wasRolledBack } = fakeStore(
            Effect.fail(
                new EffectDrizzleQueryError({
                    query: 'insert into audit_legal_holds',
                    params: undefined,
                    cause: new Error('insert failed'),
                })
            )
        )

        const failure = await Effect.runPromise(
            Effect.flip(store.createLegalHold(holdInput))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect(wasRolledBack()).toBe(true)
    })
})

describe('createPlatformControlRemote', () => {
    it('calls the orchestrator through the Effect system-actor client and maps the row', async () => {
        const getConfig = vi.fn(() =>
            Effect.succeed({
                value: 'enabled',
                updatedAt: '2026-01-01T00:00:00.000Z',
                updatedBy: null,
            })
        )
        const systemActorEffectFor = vi.fn(() => ({ getConfig }))
        const remote = createPlatformControlRemote({
            clients: { systemActorEffectFor } as never,
            secrets: { get: () => Effect.succeed('secret') },
            source: 'svc-test',
            now: () => new Date('2026-01-01T00:00:00.000Z'),
        })

        await expect(
            Effect.runPromise(remote.getConfig('feature'))
        ).resolves.toEqual({
            value: 'enabled',
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedBy: null,
        })
        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'orchestrator',
            expect.anything(),
            expect.any(String)
        )
        expect(getConfig).toHaveBeenCalledWith({ key: 'feature' })
    })

    it('fails with StorageFailure preserving the missing-secret message without calling the orchestrator', async () => {
        const systemActorEffectFor = vi.fn()
        const remote = createPlatformControlRemote({
            clients: { systemActorEffectFor } as never,
            secrets: { get: () => Effect.succeed(null) },
            source: 'svc-test',
        })

        const failure = await Effect.runPromise(
            Effect.flip(remote.getConfig('feature'))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBeInstanceOf(Error)
        expect(((failure as StorageFailure).cause as Error).message).toContain(
            'platform secret is not configured'
        )
        expect(systemActorEffectFor).not.toHaveBeenCalled()
    })
})

describe('createPlatformControlStore selection', () => {
    function localDatabase(rows: readonly Record<string, unknown>[]) {
        const select = vi.fn(() => {
            const query = Effect.succeed([...rows]) as Effect.Effect<
                Record<string, unknown>[]
            > &
                Record<string, unknown>
            Object.assign(query, {
                from: () => query,
                where: () => query,
                limit: () => query,
            })
            return query
        })
        return { database: { db: { select } } as never, select }
    }

    it('builds the local store over the injected handle for a platform-global process', async () => {
        const updatedAt = new Date('2026-01-01T00:00:00.000Z')
        const { database, select } = localDatabase([
            {
                key: 'feature',
                value: 'enabled',
                updatedAt,
                updatedBy: null,
            },
        ])
        const store = createPlatformControlStore({ database, env: {} })

        expect(store.remote).toBe(false)
        await expect(
            Effect.runPromise(store.getConfig('feature'))
        ).resolves.toEqual({
            value: 'enabled',
            updatedAt,
            updatedBy: null,
        })
        expect(select).toHaveBeenCalledTimes(1)
    })

    it('keeps a platform-global process local under legacy PLATFORM_DB_MODE=split', () => {
        const { database } = localDatabase([])
        const store = createPlatformControlStore({
            database,
            env: { PLATFORM_DB_MODE: 'split' },
        })

        expect(store.remote).toBe(false)
    })

    it('uses the remote contract for a split service process', () => {
        const { database } = localDatabase([])
        const store = createPlatformControlStore({
            database,
            env: { DB_SERVICE: 'health' },
            clients: { systemActorEffectFor: vi.fn() } as never,
            secrets: { get: () => Effect.succeed('secret') },
        })

        expect(store.remote).toBe(true)
    })

    it('refuses a split service process without orchestrator clients', () => {
        const { database } = localDatabase([])

        expect(() =>
            createPlatformControlStore({
                database,
                env: { DB_SERVICE: 'health' },
            })
        ).toThrow('needs ServiceClients')
    })

    it('treats every DB_SERVICE as split regardless of legacy mode env vars and normalized svc- prefix', () => {
        expect(isSplitPlatformControlProcess({ DB_SERVICE: 'health' })).toBe(true)
        expect(
            isSplitPlatformControlProcess({
                DB_SERVICE: 'svc-health',
                SERVICE_DB_MODE: 'shared',
            })
        ).toBe(true)
        expect(isSplitPlatformControlProcess({ DB_SERVICE: 'bff' })).toBe(false)
        expect(isSplitPlatformControlProcess({ DB_SERVICE: 'svc-bff' })).toBe(
            false
        )
        expect(isSplitPlatformControlProcess({ DB_SERVICE: 'svc-' })).toBe(
            false
        )
        expect(isSplitPlatformControlProcess({})).toBe(false)
        expect(
            isSplitPlatformControlProcess({ DB_SERVICE: 'orchestrator' })
        ).toBe(false)
        expect(
            isSplitPlatformControlProcess({ DB_SERVICE: 'svc-unknown' })
        ).toBe(false)

        const { database } = localDatabase([])
        const store = createPlatformControlStore({
            database,
            env: {
                DB_SERVICE: 'health',
                SERVICE_DB_MODE: 'shared',
                PLATFORM_DB_MODE: 'shared',
            },
            clients: { systemActorEffectFor: vi.fn() } as never,
            secrets: { get: () => Effect.succeed('secret') },
        })

        expect(store.remote).toBe(true)
    })
})
