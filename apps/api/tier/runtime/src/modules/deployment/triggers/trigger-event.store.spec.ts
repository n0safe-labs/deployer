import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeDatabasePort, RuntimeDb } from '../../../core/database/runtime-db'
import { DeploymentTriggerEventStore } from './trigger-event.store'

type Inserted = { table: unknown; rows: Record<string, unknown>[] }

function harness(options: { rows?: unknown[] } = {}) {
    const inserted: Inserted[] = []
    const limits: number[] = []
    const db = {
        insert: (table: unknown) => ({
            values: (rows: Record<string, unknown>[]) => {
                inserted.push({ table, rows })
                return Promise.resolve(undefined)
            },
        }),
        select: () => ({
            from: () => ({
                where: () => ({
                    orderBy: () => ({
                        limit: (limit: number) => {
                            limits.push(limit)
                            return Promise.resolve(options.rows ?? [])
                        },
                    }),
                }),
            }),
        }),
    }
    const runtimeDb = {
        use: (run: (database: unknown) => Promise<unknown>) =>
            Effect.tryPromise({
                try: () => run(db),
                catch: (cause) => cause,
            }),
    }
    const store = new DeploymentTriggerEventStore.live()
    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
            Effect.provideService(RuntimeDb, runtimeDb as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    return { inserted, limits, provide, store }
}

describe('DeploymentTriggerEventStore', () => {
    it('appends every outcome of one delivery in one insert', async () => {
        const { inserted, store, provide } = harness()

        await Effect.runPromise(
            provide(
                store.record([
                    {
                        provider: 'github',
                        eventName: 'push',
                        deliveryId: 'd-1',
                        sourceId: 'github-push',
                        serviceId: 'svc-1',
                        ref: 'refs/heads/main',
                        decision: 'deployed',
                        deploymentId: 'dep-1',
                    },
                    {
                        provider: 'github',
                        eventName: 'push',
                        deliveryId: 'd-1',
                        decision: 'skipped',
                        reason: 'not_deployable:github-push',
                    },
                ])
            )
        )

        expect(inserted).toHaveLength(1)
        expect(inserted[0]?.rows).toEqual([
            {
                provider: 'github',
                eventName: 'push',
                deliveryId: 'd-1',
                sourceId: 'github-push',
                serviceId: 'svc-1',
                ref: 'refs/heads/main',
                decision: 'deployed',
                reason: null,
                deploymentId: 'dep-1',
            },
            {
                provider: 'github',
                eventName: 'push',
                deliveryId: 'd-1',
                sourceId: null,
                serviceId: null,
                ref: null,
                decision: 'skipped',
                reason: 'not_deployable:github-push',
                deploymentId: null,
            },
        ])
    })

    it('does not touch the database for an empty batch', async () => {
        const { inserted, store, provide } = harness()

        await Effect.runPromise(provide(store.record([])))

        expect(inserted).toHaveLength(0)
    })

    it('reads the latest outcomes for a service, bounded by the limit', async () => {
        const rows = [{ id: 'event-1', serviceId: 'svc-1' }]
        const { limits, store, provide } = harness({ rows })

        const result = await Effect.runPromise(
            provide(store.recentForService('svc-1', 5))
        )

        expect(result).toEqual(rows)
        expect(limits).toEqual([5])
    })

    it('surfaces a write failure instead of pretending it recorded', async () => {
        const store = new DeploymentTriggerEventStore.live()
        const failingDb = {
            use: () =>
                Effect.fail(new Error('ledger unavailable')),
        }

        const exit = await Effect.runPromiseExit(
            store
                .record([
                    {
                        provider: 'github',
                        eventName: 'push',
                        decision: 'skipped',
                    },
                ])
                .pipe(
                    Effect.provideService(RuntimeDb, failingDb as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                )
        )

        expect(Exit.isFailure(exit)).toBe(true)
    })
})
