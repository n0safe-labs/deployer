import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import {
    DOCKER_RUNTIME_ACTIVITY_RETENTION_DAYS,
    DockerRuntimeActivities,
    runtimeActivityRetentionCutoff,
} from './docker-runtime-activities'
import {
    DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS,
    DockerRuntimeActivitiesStore,
    isMissingEventLogPolicyTableError,
    normalizeDockerEventLogRetentionDays,
} from './docker-runtime-activities.store'
import { buildRuntimeActivityRecord } from './runtime-activity-mapping'

const at = new Date('2026-10-01T00:00:00.000Z')
const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    eventId: id,
    eventFingerprint: `f-${id}`,
    flowId: 'x:1',
    dependsOnFlowId: null,
    source: 'container',
    action: 'start',
    actorId: 'a',
    nodeId: null,
    status: 'info',
    category: 'runtime-event',
    severity: 'info',
    progress: null,
    stage: null,
    scanner: null,
    message: null,
    actorAttributes: {},
    payload: {},
    raw: {},
    occurredAt: at,
    createdAt: at,
    updatedAt: at,
    ...over,
})

const run = <A>(effect: Effect.Effect<A, unknown, unknown>, store: unknown) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(DockerRuntimeActivitiesStore, store as never)
        ) as Effect.Effect<A>
    )

const activities = new DockerRuntimeActivities.live()

describe('DockerRuntimeActivities', () => {
    it('lists from the recent window, filtered and paged', async () => {
        const store = {
            listRecent: vi.fn(() =>
                Effect.succeed([
                    row('00000000-0000-4000-8000-000000000001', {
                        action: 'start',
                    }),
                    row('00000000-0000-4000-8000-000000000002', {
                        action: 'die',
                    }),
                ])
            ),
        }
        const page = await run(
            activities.list({
                limit: 10,
                offset: 0,
                filter: { action: { operator: 'eq', value: 'die' } },
            } as never),
            store
        )
        expect(store.listRecent).toHaveBeenCalledWith(5000)
        expect(page.data.map((item) => item.action)).toEqual(['die'])
        expect(page.meta.total).toBe(1)
    })

    it('finds one activity or null', async () => {
        const store = {
            findById: vi.fn((id: string) =>
                Effect.succeed(id === 'missing' ? null : row(id))
            ),
        }
        await expect(
            run(activities.getById({ id: 'missing' }), store)
        ).resolves.toBeNull()
        const found = await run(
            activities.getById({
                id: '00000000-0000-4000-8000-000000000009',
            }),
            store
        )
        expect(found?.id).toBe('00000000-0000-4000-8000-000000000009')
    })

    it('persists the record an event builds', async () => {
        const store = { insert: vi.fn(() => Effect.void) }
        await run(
            activities.persist({
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'c1',
                actorAttributes: {},
                scope: null,
                from: null,
                eventId: 'e1',
                nodeId: 'node-1',
                timestamp: at.toISOString(),
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'c1',
                    containerName: null,
                    image: null,
                    exitCode: null,
                    signal: null,
                },
            } as never),
            store
        )
        expect(store.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                source: 'container',
                action: 'start',
                actorId: 'c1',
                nodeId: 'node-1',
            })
        )
    })

    it('delegates the retention policy read to the store', async () => {
        const store = {
            retentionDays: vi.fn(() => Effect.succeed(30)),
        }
        await expect(run(activities.retentionDays(), store)).resolves.toBe(30)
        expect(store.retentionDays).toHaveBeenCalledOnce()

        const defaulted = { retentionDays: vi.fn(() => Effect.succeed(7)) }
        await expect(run(activities.retentionDays(), defaulted)).resolves.toBe(
            7
        )
    })

    it('prunes everything older than the retention window', async () => {
        const store = { deleteOlderThan: vi.fn(() => Effect.succeed(3)) }
        const now = new Date('2026-12-08T12:00:00.000Z')

        await expect(run(activities.prune(now), store)).resolves.toBe(3)
        expect(store.deleteOlderThan).toHaveBeenCalledWith(
            new Date('2026-12-01T12:00:00.000Z')
        )
    })
})

const policyDb = (rows: readonly { retentionDays?: unknown }[]) => ({
    select: () => ({
        from: () => ({
            where: () => ({
                limit: () => Promise.resolve(rows),
            }),
        }),
    }),
})

const runStoreRetentionDays = (options: {
    rows?: readonly { retentionDays?: unknown }[]
    fail?: unknown
}) =>
    Effect.runPromise(
        new DockerRuntimeActivitiesStore.live().retentionDays().pipe(
            Effect.provideService(RuntimeDb, {
                use: (fn: (db: unknown) => Promise<unknown>) =>
                    options.fail !== undefined
                        ? Effect.fail(options.fail)
                        : Effect.promise(() =>
                              fn(policyDb(options.rows ?? []))
                          ),
            } as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    )

describe('DockerRuntimeActivitiesStore retention policy', () => {
    it('persists the node tag on the inserted activity record', async () => {
        const record = buildRuntimeActivityRecord(
            {
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'c1',
                actorAttributes: { meshNodeId: 'mesh-node' },
                scope: null,
                from: null,
                eventId: 'e1',
                nodeId: null,
                timestamp: at.toISOString(),
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'c1',
                    containerName: null,
                    image: null,
                    exitCode: null,
                    signal: null,
                },
            } as never,
            at
        )
        let inserted: unknown
        await Effect.runPromise(
            new DockerRuntimeActivitiesStore.live().insert(record).pipe(
                Effect.provideService(RuntimeDb, {
                    use: (fn: (db: unknown) => Promise<unknown>) =>
                        Effect.promise(() =>
                            fn({
                                insert: () => ({
                                    values: (values: unknown) => {
                                        inserted = values
                                        return {
                                            onConflictDoNothing: () =>
                                                Promise.resolve(),
                                        }
                                    },
                                }),
                            })
                        ),
                } as never),
                Effect.provideService(RuntimeDatabasePort, {} as never)
            )
        )
        expect(inserted).toEqual(
            expect.objectContaining({
                nodeId: 'mesh-node',
                action: 'start',
            })
        )
    })

    it('defaults to 7 days when no policy row exists', async () => {
        await expect(runStoreRetentionDays({ rows: [] })).resolves.toBe(
            DEFAULT_DOCKER_EVENT_LOG_RETENTION_DAYS
        )
    })

    it('reads the configured policy row', async () => {
        await expect(
            runStoreRetentionDays({ rows: [{ retentionDays: 30 }] })
        ).resolves.toBe(30)
    })

    it('falls back to 7 for invalid values and accepts only integers in 1..365', async () => {
        for (const value of [0, 366, 2.5, -1, null, undefined, '30']) {
            await expect(
                runStoreRetentionDays({ rows: [{ retentionDays: value }] })
            ).resolves.toBe(7)
        }
        expect(normalizeDockerEventLogRetentionDays(1)).toBe(1)
        expect(normalizeDockerEventLogRetentionDays(365)).toBe(365)
    })

    it('falls back to 7 when the policy table has not been migrated', async () => {
        await expect(
            runStoreRetentionDays({
                fail: new Error(
                    'relation "docker_event_log_policies" does not exist',
                    {
                        cause: { code: '42P01' },
                    }
                ),
            })
        ).resolves.toBe(7)
        expect(isMissingEventLogPolicyTableError({ code: '42P01' })).toBe(true)
        expect(
            isMissingEventLogPolicyTableError(
                new Error('wrapped', { cause: { code: '42P01' } })
            )
        ).toBe(true)
        expect(
            isMissingEventLogPolicyTableError(new Error('connection refused'))
        ).toBe(false)
    })
})

describe('runtimeActivityRetentionCutoff', () => {
    it('keeps exactly the configured number of days', () => {
        expect(
            runtimeActivityRetentionCutoff(
                new Date('2026-12-08T12:00:00.000Z')
            ).toISOString()
        ).toBe('2026-12-01T12:00:00.000Z')
        expect(DOCKER_RUNTIME_ACTIVITY_RETENTION_DAYS).toBe(7)
    })

    it('accepts a shorter explicit window for a test or a policy change', () => {
        expect(
            runtimeActivityRetentionCutoff(
                new Date('2026-12-08T12:00:00.000Z'),
                1
            ).toISOString()
        ).toBe('2026-12-07T12:00:00.000Z')
    })
})
