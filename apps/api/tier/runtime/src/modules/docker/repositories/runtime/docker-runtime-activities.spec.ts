import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DOCKER_RUNTIME_ACTIVITY_RETENTION_DAYS,
    DockerRuntimeActivities,
    runtimeActivityRetentionCutoff,
} from './docker-runtime-activities'
import { DockerRuntimeActivitiesStore } from './docker-runtime-activities.store'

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
            } as never),
            store
        )
        expect(store.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                source: 'container',
                action: 'start',
                actorId: 'c1',
            })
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
