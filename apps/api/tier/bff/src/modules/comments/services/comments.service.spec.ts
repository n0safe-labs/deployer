import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ServiceClients } from '@/clients/service-clients'
import { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { IncidentNotFoundError } from '../../inbox/inbox.errors'
import { IncidentRepository } from '../../inbox/repositories/incident.repository'

import { BffCommentsService } from './comments.service'

const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const OPENED_AT = '2026-12-13T10:00:00.000Z'
const INCIDENT_ID = `service:svc-1@${String(Date.parse(OPENED_AT))}`

const comment = (overrides: Record<string, unknown> = {}) => ({
    id: '11111111-1111-4111-8111-111111111111',
    projectId: PROJECT_ID,
    resourceKind: 'service',
    resourceId: 'svc-1',
    author: { id: 'member-1', name: 'Member', email: 'm@example.test' },
    mentionUserIds: ['maintainer-1'],
    body: 'hi @maintainer-1',
    createdAt: OPENED_AT,
    updatedAt: OPENED_AT,
    editedAt: null,
    ...overrides,
})

/**
 * The forwarding harness: a fake registry whose project client records every
 * call, the real incident fold over seeded ledger rows, and the Projects
 * screens' own reads for the admin enrichment.
 */
function world() {
    const client = {
        list: vi.fn((_input: { query: { resourceId?: string } }) =>
            Effect.succeed({
                items: [comment()],
                total: 1,
                page: 1,
                pageSize: 20,
            })
        ),
        create: vi.fn((input: unknown) =>
            Effect.succeed(comment({ body: (input as { body: string }).body }))
        ),
        update: vi.fn(() => Effect.succeed(comment())),
        remove: vi.fn(() =>
            Effect.succeed({ commentId: 'c1', deletedAt: OPENED_AT })
        ),
        history: vi.fn(() => Effect.succeed({ commentId: 'c1', items: [] })),
    }
    const effectFor = vi.fn(() => client)
    const registry = { effectFor } as unknown as ServiceClients['Service']

    const incidentRows: unknown[] = []
    const incidentRepository = {
        findRowsByResourceKey: vi.fn(() => Effect.succeed(incidentRows)),
    }

    const reads = {
        findProject: vi.fn((projectId: string) =>
            Effect.succeed(
                projectId === PROJECT_ID
                    ? { id: PROJECT_ID, ownerId: 'owner-1', name: 'Shop' }
                    : null
            )
        ),
    }

    const collaborators = {
        getCollaborators: vi.fn(() =>
            Effect.succeed({
                collaborators: [{ userId: 'maintainer-1', role: 'maintainer' }],
            })
        ),
    }
    const projectReads = {
        effect: { project: collaborators },
    }

    const service = new BffCommentsService.live()
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ServiceClients, registry),
                Effect.provideService(
                    IncidentRepository,
                    incidentRepository as never
                ),
                Effect.provideService(ScreenReadService, reads as never),
                Effect.provideService(ProjectReadsPort, projectReads as never)
            ) as Effect.Effect<A, E>
        )

    return {
        client,
        effectFor,
        reads,
        collaborators,
        incidentRows,
        service,
        run,
    }
}

const visibleIncidentRow = () => ({
    id: 'row-1',
    channelId: 'channel-1',
    resourceKey: 'service:svc-1',
    eventType: 'service.down',
    state: 'open',
    createdAt: OPENED_AT,
    updatedAt: OPENED_AT,
    notifyCount: 1,
})

describe('BffCommentsService project-less incident gate', () => {
    it('refuses an incident the tenant ledger does not know, without calling the owner', async () => {
        const w = world()
        await expect(
            w.run(
                w.service.list(
                    {
                        resourceKind: 'incident',
                        resourceId: INCIDENT_ID,
                        page: 1,
                        pageSize: 20,
                    },
                    'member-1'
                )
            )
        ).rejects.toBeInstanceOf(IncidentNotFoundError)
        expect(w.client.list).not.toHaveBeenCalled()
    })

    it('forwards a visible project-less incident thread and enriches authorship', async () => {
        const w = world()
        w.incidentRows.push(visibleIncidentRow())

        const page = await w.run(
            w.service.list(
                {
                    projectId: null,
                    resourceKind: 'incident',
                    resourceId: INCIDENT_ID,
                    page: 1,
                    pageSize: 20,
                },
                'member-1'
            )
        )

        const listCalls = vi.mocked(w.client.list).mock.calls
        expect(listCalls).toHaveLength(1)
        expect(listCalls[0]?.[0].query).toMatchObject({
            resourceId: INCIDENT_ID,
        })
        expect(page.items[0]).toMatchObject({
            canEdit: true,
            canDelete: true,
        })
    })
})

describe('BffCommentsService enrichment', () => {
    it('gives a project maintainer canDelete on someone else comment, not canEdit', async () => {
        const w = world()
        const page = await w.run(
            w.service.list(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-1',
                    page: 1,
                    pageSize: 20,
                },
                'maintainer-1'
            )
        )
        expect(page.items[0]).toMatchObject({
            canEdit: false,
            canDelete: true,
        })
    })

    it('forwards create with mentions intact (validation stays the owner job)', async () => {
        const w = world()
        const input = {
            projectId: PROJECT_ID,
            resourceKind: 'service' as const,
            resourceId: 'svc-1',
            body: 'hi @maintainer-1',
            mentionUserIds: ['owner-1'],
        }
        await w.run(w.service.create(input, 'member-1'))
        expect(w.effectFor).toHaveBeenCalledWith('project', expect.anything())
        expect(w.client.create).toHaveBeenCalledWith(input)
    })
})
