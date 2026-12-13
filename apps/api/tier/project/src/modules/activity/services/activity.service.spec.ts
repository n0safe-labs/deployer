import { Cause, Effect, Exit, Option } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ORPCError } from '@orpc/server'

import type { ProjectActivityEventRow } from '@deployer/schema/global/project/project-activity'
import type { WatchSubscriptionRow } from '@deployer/schema/global/project/watch-subscription'

import { ProjectStore } from '@/modules/project/repositories/project.repository'

import { ActivityInvalid } from '../domain/activity.errors'
import { ActivityStore } from '../repositories/activity.repository'

import { ActivityRecorder } from './activity-recorder.service'
import { ActivityService } from './activity.service'

const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const AT = new Date('2026-12-13T10:00:00.000Z')

const eventRow = (
    overrides: Partial<ProjectActivityEventRow> = {}
): ProjectActivityEventRow => ({
    id: 'evt-1',
    organizationId: 'org-1',
    projectId: PROJECT_ID,
    actorId: 'member-1',
    actorKind: 'user',
    kind: 'comment_posted',
    resourceKind: 'service',
    resourceId: 'svc-1',
    resourceLabel: 'api',
    href: '/services/svc-1',
    detail: 'hi',
    metadata: {},
    createdAt: AT,
    ...overrides,
})

const watchRow = (
    overrides: Partial<WatchSubscriptionRow> = {}
): WatchSubscriptionRow => ({
    id: 'watch-1',
    organizationId: 'org-1',
    userId: 'member-1',
    projectId: PROJECT_ID,
    resourceKind: 'service',
    resourceId: 'svc-1',
    createdAt: AT,
    ...overrides,
})

/**
 * A stateful world mirroring the SQL the repository runs: ANDed filters
 * before pagination, the watch triple unique, project membership as the
 * neighbours' access read sees it.
 */
function world() {
    const events: ProjectActivityEventRow[] = []
    const watches = new Map<string, WatchSubscriptionRow>()

    const activityStore = {
        findProjectOrganizationId: vi.fn((projectId: string) =>
            Effect.succeed(projectId === PROJECT_ID ? 'org-1' : null)
        ),
        findServiceProject: vi.fn((serviceId: string) =>
            Effect.succeed(
                serviceId === 'svc-1'
                    ? { projectId: PROJECT_ID, name: 'api' }
                    : serviceId === 'svc-other'
                      ? {
                            projectId: '33333333-3333-4333-8333-333333333333',
                            name: 'other',
                        }
                      : null
            )
        ),
        recordWithOutbox: vi.fn(
            (input: { kind: string; mentionUserIds: readonly string[] }) =>
                Effect.succeed({
                    id: 'evt-new',
                    createdAt: AT,
                    recipientUserIds: [...input.mentionUserIds],
                })
        ),
        listEvents: vi.fn(
            (filter: {
                projectId: string
                kinds?: readonly string[]
                actorId?: string
                from?: Date
                to?: Date
                page: number
                pageSize: number
            }) => {
                const filtered = events
                    .filter((row) => row.projectId === filter.projectId)
                    .filter(
                        (row) =>
                            filter.kinds === undefined ||
                            filter.kinds.length === 0 ||
                            filter.kinds.includes(row.kind)
                    )
                    .filter(
                        (row) =>
                            filter.actorId === undefined ||
                            row.actorId === filter.actorId
                    )
                    .filter(
                        (row) =>
                            filter.from === undefined ||
                            row.createdAt.getTime() >= filter.from.getTime()
                    )
                    .filter(
                        (row) =>
                            filter.to === undefined ||
                            row.createdAt.getTime() <= filter.to.getTime()
                    )
                    .sort(
                        (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
                    )
                return Effect.succeed({
                    rows: filtered.slice(
                        (filter.page - 1) * filter.pageSize,
                        filter.page * filter.pageSize
                    ),
                    total: filtered.length,
                })
            }
        ),
        listWatches: vi.fn((userId: string, projectId?: string) =>
            Effect.succeed(
                [...watches.values()].filter(
                    (row) =>
                        row.userId === userId &&
                        (projectId === undefined || row.projectId === projectId)
                )
            )
        ),
        findWatch: vi.fn(
            (userId: string, resourceKind: string, resourceId: string) =>
                Effect.succeed(
                    watches.get(`${userId}:${resourceKind}:${resourceId}`) ??
                        null
                )
        ),
        upsertWatch: vi.fn(
            (input: {
                organizationId: string
                userId: string
                projectId: string
                resourceKind: WatchSubscriptionRow['resourceKind']
                resourceId: string
            }) => {
                const key = `${input.userId}:${input.resourceKind}:${input.resourceId}`
                const existing = watches.get(key)
                if (existing !== undefined) return Effect.succeed(existing)
                const row = watchRow({
                    id: `watch-${String(watches.size + 1)}`,
                    userId: input.userId,
                    projectId: input.projectId,
                    resourceKind: input.resourceKind,
                    resourceId: input.resourceId,
                })
                watches.set(key, row)
                return Effect.succeed(row)
            }
        ),
        deleteWatch: vi.fn(
            (userId: string, resourceKind: string, resourceId: string) => {
                watches.delete(`${userId}:${resourceKind}:${resourceId}`)
                return Effect.void
            }
        ),
    }

    const projectStore = {
        findById: vi.fn((id: string) =>
            Effect.succeed(
                id === PROJECT_ID
                    ? { id: PROJECT_ID, ownerId: 'owner-1', name: 'Shop' }
                    : null
            )
        ),
        findCollaboratorByUserAndProject: vi.fn((userId: string) =>
            Effect.succeed(
                userId === 'member-1' ? { userId, role: 'member' } : null
            )
        ),
    }

    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
            Effect.provideService(ActivityStore, activityStore as never),
            Effect.provideService(ProjectStore, projectStore as never)
        ) as Effect.Effect<A, E, never>

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(provide(effect))

    const failureOf = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
        const exit = await Effect.runPromiseExit(provide(effect))
        if (!Exit.isFailure(exit)) throw new Error('expected a failure')
        return Option.getOrThrow(Cause.findErrorOption(exit.cause))
    }

    return {
        events,
        watches,
        activityStore,
        run,
        failureOf,
        service: ActivityService.live,
        recorder: ActivityRecorder.live,
    }
}

const baseInput = {
    projectId: PROJECT_ID,
    page: 1,
    pageSize: 2,
}

describe('ActivityService.list', () => {
    it('ANDs kinds/actor/from filters and totals the filtered set', async () => {
        const w = world()
        w.events.push(
            eventRow({ id: 'e1', kind: 'comment_posted', actorId: 'member-1' }),
            eventRow({
                id: 'e2',
                kind: 'deployment_started',
                actorId: 'member-1',
                createdAt: new Date(AT.getTime() + 1000),
            }),
            eventRow({
                id: 'e3',
                kind: 'deployment_finished',
                actorId: 'owner-1',
                createdAt: new Date(AT.getTime() + 2000),
            }),
            eventRow({
                id: 'e4',
                kind: 'service_created',
                actorId: 'member-1',
                createdAt: new Date(AT.getTime() + 3000),
            })
        )

        const filtered = await w.run(
            w.service.list(
                {
                    ...baseInput,
                    kinds: ['deployment_started', 'deployment_finished'],
                },
                'member-1'
            )
        )
        expect(filtered.total).toBe(2)
        expect(filtered.items.map((item) => item.id)).toEqual(['e3', 'e2'])

        const byActor = await w.run(
            w.service.list({ ...baseInput, actorId: 'owner-1' }, 'member-1')
        )
        expect(byActor.total).toBe(1)
        expect(byActor.items[0]?.id).toBe('e3')

        const paged = await w.run(
            w.service.list({ ...baseInput, page: 2, pageSize: 2 }, 'member-1')
        )
        expect(paged.total).toBe(4)
        expect(paged.items.map((item) => item.id)).toEqual(['e2', 'e1'])
    })
})

describe('ActivityService watches', () => {
    it('refuses an invisible project with WATCH_NOT_VISIBLE, naming the target', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.service.watch(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-1',
                },
                'outsider-1'
            )
        )
        expect(failure).toBeInstanceOf(ORPCError)
        const error = failure as InstanceType<typeof ORPCError>
        expect(error.code).toBe('WATCH_NOT_VISIBLE')
        expect(error.data).toMatchObject({
            code: 'watch_not_visible',
            projectId: PROJECT_ID,
            resourceKind: 'service',
            resourceId: 'svc-1',
        })
    })

    it('refuses a service outside the project with the same typed refusal', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.service.watch(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-other',
                },
                'member-1'
            )
        )
        expect((failure as InstanceType<typeof ORPCError>).code).toBe(
            'WATCH_NOT_VISIBLE'
        )
    })

    it('watch is idempotent: the second watch returns the existing row', async () => {
        const w = world()
        const input = {
            projectId: PROJECT_ID,
            resourceKind: 'service' as const,
            resourceId: 'svc-1',
        }
        const first = await w.run(w.service.watch(input, 'member-1'))
        const second = await w.run(w.service.watch(input, 'member-1'))

        expect(second.subscription.id).toBe(first.subscription.id)
        expect(w.watches.size).toBe(1)
    })

    it('unwatch removes the subscription only; delivered activity rows stay', async () => {
        const w = world()
        w.events.push(eventRow())
        const input = {
            projectId: PROJECT_ID,
            resourceKind: 'service' as const,
            resourceId: 'svc-1',
        }
        await w.run(w.service.watch(input, 'member-1'))

        const ack = await w.run(
            w.service.unwatch(
                { resourceKind: 'service', resourceId: 'svc-1' },
                'member-1'
            )
        )
        expect(ack).toEqual({ ok: true })
        expect(w.watches.size).toBe(0)
        // The delivered fact is untouched: unwatch never rewrites history.
        expect(w.events).toHaveLength(1)

        // Unwatching again is still the desired state.
        const again = await w.run(
            w.service.unwatch(
                { resourceKind: 'service', resourceId: 'svc-1' },
                'member-1'
            )
        )
        expect(again).toEqual({ ok: true })
    })
})

describe('ActivityRecorder', () => {
    it('refuses a user act with no actorId (direct callers bypass the contract)', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.recorder.record({
                projectId: PROJECT_ID,
                actorKind: 'user',
                kind: 'deployment_started',
                resourceKind: 'deployment',
                resourceId: 'dep-1',
                href: '/releases/dep-1',
            })
        )
        expect(failure).toBeInstanceOf(ActivityInvalid)
    })

    it('stamps organizationId from the project row, never the caller', async () => {
        const w = world()
        const written = await w.run(
            w.recorder.record({
                projectId: PROJECT_ID,
                actorId: 'member-1',
                actorKind: 'user',
                kind: 'comment_posted',
                resourceKind: 'service',
                resourceId: 'svc-1',
                href: '/services/svc-1',
            })
        )
        expect(written).toEqual({ id: 'evt-new' })
        expect(w.activityStore.recordWithOutbox).toHaveBeenCalledWith(
            expect.objectContaining({ organizationId: 'org-1' })
        )
    })
})
