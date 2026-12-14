import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ServiceClients } from '@/clients/service-clients'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { BffActivityService } from './activity.service'

const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

const event = (overrides: Record<string, unknown> = {}) => ({
    id: 'evt-1',
    projectId: PROJECT_ID,
    kind: 'deployment_started',
    actorId: 'member-1',
    actorKind: 'user',
    resourceKind: 'deployment',
    resourceId: 'dep-1',
    resourceLabel: 'api',
    href: '/releases/dep-1',
    detail: 'deployed',
    createdAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
})

/** Forwarding harness: fake registry client + the Projects screens' reads. */
function world() {
    const client = {
        list: vi.fn(() =>
            Effect.succeed({
                items: [
                    event({ id: 'evt-1', actorId: 'member-1' }),
                    event({
                        id: 'evt-2',
                        actorId: null,
                        actorKind: 'system',
                        kind: 'config_applied',
                    }),
                ],
                total: 2,
                page: 1,
                pageSize: 20,
            })
        ),
        watches: {
            list: vi.fn(() =>
                Effect.succeed({
                    items: [
                        {
                            id: 'w1',
                            projectId: PROJECT_ID,
                            resourceKind: 'project',
                            resourceId: PROJECT_ID,
                            createdAt: '2026-12-13T10:00:00.000Z',
                        },
                        {
                            id: 'w2',
                            projectId: PROJECT_ID,
                            resourceKind: 'service',
                            resourceId: 'svc-1',
                            createdAt: '2026-12-13T10:00:00.000Z',
                        },
                    ],
                    total: 2,
                })
            ),
            watch: vi.fn(() => Effect.succeed({ subscription: { id: 'w1' } })),
            unwatch: vi.fn(() => Effect.succeed({ ok: true })),
        },
    }
    const effectFor = vi.fn(() => client)
    const registry = { effectFor } as unknown as ServiceClients['Service']

    const reads = {
        listUsers: vi.fn(() =>
            Effect.succeed({
                data: [{ id: 'member-1', name: 'Member One' }],
                meta: { total: 1 },
            })
        ),
        findProject: vi.fn((projectId: string) =>
            Effect.succeed(
                projectId === PROJECT_ID
                    ? { id: PROJECT_ID, name: 'Shop' }
                    : null
            )
        ),
        findService: vi.fn((serviceId: string) =>
            Effect.succeed(
                serviceId === 'svc-1' ? { id: 'svc-1', name: 'api' } : null
            )
        ),
    }

    const service = new BffActivityService.live()
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ServiceClients, registry),
                Effect.provideService(ScreenReadService, reads as never)
            ) as Effect.Effect<A, E>
        )

    return { client, reads, service, run }
}

describe('BffActivityService.list', () => {
    it('enriches actorName and isOwn; system rows stay nameless', async () => {
        const w = world()
        const page = await w.run(
            w.service.list(
                { projectId: PROJECT_ID, page: 1, pageSize: 20 },
                'member-1'
            )
        )
        expect(page.items[0]).toMatchObject({
            actorName: 'Member One',
            isOwn: true,
        })
        expect(page.items[1]).toMatchObject({
            actorName: null,
            isOwn: false,
        })
    })

    it('actorName falls back to null when the identity read fails', async () => {
        const w = world()
        w.reads.listUsers.mockImplementation((() =>
            Effect.fail(new Error('identity down'))) as never)
        const page = await w.run(
            w.service.list(
                { projectId: PROJECT_ID, page: 1, pageSize: 20 },
                'owner-1'
            )
        )
        expect(page.items[0]?.actorName).toBeNull()
        expect(page.items[0]?.isOwn).toBe(false)
    })
})

describe('BffActivityService watches', () => {
    it('labels watch items from the project/service reads', async () => {
        const w = world()
        const page = await w.run(w.service.watchesList({}, 'member-1'))
        expect(page.items.map((item) => item.resourceLabel)).toEqual([
            'Shop',
            'api',
        ])
    })

    it('a gone resource labels null but the subscription still lists', async () => {
        const w = world()
        w.reads.findService.mockImplementation(() => Effect.succeed(null))
        const page = await w.run(w.service.watchesList({}, 'member-1'))
        expect(page.items[1]?.resourceLabel).toBeNull()
        expect(page.total).toBe(2)
    })

    it('forwards watch and unwatch bodies intact', async () => {
        const w = world()
        await w.run(
            w.service.watch(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-1',
                },
                'member-1'
            )
        )
        expect(w.client.watches.watch).toHaveBeenCalledWith({
            projectId: PROJECT_ID,
            resourceKind: 'service',
            resourceId: 'svc-1',
        })

        const ack = await w.run(
            w.service.unwatch(
                { resourceKind: 'service', resourceId: 'svc-1' },
                'member-1'
            )
        )
        expect(ack).toEqual({ ok: true })
    })
})
