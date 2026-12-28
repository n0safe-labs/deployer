import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import {
    IncidentPostmortemRepository,
    type IncidentPostmortemRepositoryShape,
    type NewPostmortemAction,
    type NewPostmortemRecord,
    type PostmortemActionPatch,
    type PostmortemPatch,
} from '../../repositories/incident-postmortem.repository'
import { IncidentRepository } from '../../repositories/incident.repository'

import { IncidentPostmortemService } from './incident-postmortem.service'
import { IncidentService } from '../incident/incident.service'

import type {
    PostmortemActionRecord,
    PostmortemRecord,
} from '../../incident-postmortem/incident-postmortem.model'

const INCIDENT_ID = 'service:22222222-2222-4222-8222-222222222222@1764547200000'
const RESOURCE_KEY = 'service:22222222-2222-4222-8222-222222222222'

const postmortem = (
    overrides: Partial<PostmortemRecord> = {}
): PostmortemRecord => ({
    id: '11111111-1111-4111-8111-111111111111',
    incidentId: INCIDENT_ID,
    resourceKey: RESOURCE_KEY,
    status: 'draft',
    title: 'Outage postmortem',
    summary: 'The service was down.',
    rootCause: 'The disk filled.',
    impact: 'Ten minutes of errors.',
    detection: 'The probe paged.',
    contributingFactors: [],
    lessons: [],
    timeline: [],
    createdBy: 'user-1',
    updatedBy: 'user-1',
    approvedBy: null,
    approvedAt: null,
    publishedAt: null,
    rowVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

const actionRecord = (
    overrides: Partial<PostmortemActionRecord> = {}
): PostmortemActionRecord => ({
    id: '33333333-3333-4333-8333-333333333333',
    postmortemId: '11111111-1111-4111-8111-111111111111',
    position: 0,
    title: 'Rotate logs',
    description: null,
    ownerUserId: null,
    ownerLabel: 'Platform',
    priority: 'medium',
    status: 'open',
    dueAt: null,
    completedAt: null,
    createdBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

/** An in-memory stand-in that applies the same patch semantics the SQL does. */
function makeRepository(seed: PostmortemRecord | null) {
    let stored = seed
    const actions: PostmortemActionRecord[] = []
    const insert = vi.fn((input: NewPostmortemRecord) => {
        stored = postmortem({
            incidentId: input.incidentId,
            resourceKey: input.resourceKey,
            title: input.title,
            summary: input.summary ?? null,
            rootCause: input.rootCause ?? null,
            createdBy: input.createdBy,
            updatedBy: input.createdBy,
        })
        return Effect.succeed(stored)
    })
    const update = vi.fn(
        (id: string, patch: PostmortemPatch, expectedRowVersion: number) => {
            if (stored?.id !== id) return Effect.succeed(null)
            if (stored.rowVersion !== expectedRowVersion) {
                return Effect.succeed(null)
            }
            stored = {
                ...stored,
                ...(patch.title === undefined ? {} : { title: patch.title }),
                ...(patch.summary === undefined
                    ? {}
                    : { summary: patch.summary }),
                ...(patch.rootCause === undefined
                    ? {}
                    : { rootCause: patch.rootCause }),
                ...(patch.status === undefined ? {} : { status: patch.status }),
                ...(patch.approvedBy === undefined
                    ? {}
                    : { approvedBy: patch.approvedBy }),
                ...(patch.approvedAt === undefined
                    ? {}
                    : {
                          approvedAt:
                              patch.approvedAt === null
                                  ? null
                                  : patch.approvedAt.toISOString(),
                      }),
                ...(patch.publishedAt === undefined
                    ? {}
                    : {
                          publishedAt:
                              patch.publishedAt === null
                                  ? null
                                  : patch.publishedAt.toISOString(),
                      }),
                ...(patch.updatedBy === undefined
                    ? {}
                    : { updatedBy: patch.updatedBy }),
                rowVersion: stored.rowVersion + 1,
                updatedAt: '2026-12-02T00:00:00.000Z',
            }
            return Effect.succeed(stored)
        }
    )
    const insertAction = vi.fn((input: NewPostmortemAction) => {
        const inserted = actionRecord({
            postmortemId: input.postmortemId,
            position: input.position ?? 0,
            title: input.title,
            description: input.description ?? null,
            ownerUserId: input.ownerUserId ?? null,
            ownerLabel: input.ownerLabel ?? null,
            priority: input.priority ?? 'medium',
            createdBy: input.createdBy,
        })
        actions.push(inserted)
        return Effect.succeed(inserted)
    })
    const updateAction = vi.fn(
        (
            postmortemId: string,
            actionId: string,
            patch: PostmortemActionPatch
        ) => {
            const index = actions.findIndex(
                (candidate) =>
                    candidate.id === actionId &&
                    candidate.postmortemId === postmortemId
            )
            if (index < 0) return Effect.succeed(null)
            const current = actions[index]
            const next = {
                ...current,
                ...(patch.title === undefined ? {} : { title: patch.title }),
                ...(patch.status === undefined ? {} : { status: patch.status }),
                ...(patch.completedAt === undefined
                    ? {}
                    : {
                          completedAt:
                              patch.completedAt === null
                                  ? null
                                  : patch.completedAt.toISOString(),
                      }),
            } as PostmortemActionRecord
            actions[index] = next
            return Effect.succeed(next)
        }
    )
    const deleteAction = vi.fn((postmortemId: string, actionId: string) => {
        const index = actions.findIndex(
            (candidate) =>
                candidate.id === actionId &&
                candidate.postmortemId === postmortemId
        )
        if (index < 0) return Effect.succeed(false)
        actions.splice(index, 1)
        return Effect.succeed(true)
    })
    const repository: IncidentPostmortemRepositoryShape = {
        findByIncidentId: vi.fn(() => Effect.succeed(stored)),
        insert,
        update,
        listActions: vi.fn(() => Effect.succeed([...actions])),
        insertAction,
        updateAction,
        deleteAction,
    }
    return {
        repository,
        insert,
        update,
        insertAction,
        updateAction,
        deleteAction,
        actions,
    }
}

function makeService(repository: IncidentPostmortemRepositoryShape) {
    const head = vi.fn(
        (): Effect.Effect<
            { incidentId: string; resourceKey: string; title: string },
            unknown
        > =>
            Effect.succeed({
                incidentId: INCIDENT_ID,
                resourceKey: RESOURCE_KEY,
                title: 'deployment.failed on api',
            })
    )
    const service = new IncidentPostmortemService.live()
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | IncidentService
            | IncidentPostmortemRepository
            | IncidentRepository
            | ServiceClients
            | PlatformSecret
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(IncidentService, { head } as never),
                Effect.provideService(
                    IncidentPostmortemRepository,
                    repository as never
                ),
                Effect.provideService(IncidentRepository, {} as never),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            )
        )
    return { service, run, head }
}

describe('IncidentPostmortemService.create', () => {
    it('refuses an incident the ledger does not back', async () => {
        const { repository, insert } = makeRepository(null)
        const { service, run, head } = makeService(repository)
        head.mockReturnValueOnce(
            Effect.fail(
                Object.assign(new Error('missing'), {
                    _tag: 'IncidentNotFoundError',
                })
            )
        )

        await expect(
            run(service.create('user-1', INCIDENT_ID, {}))
        ).rejects.toMatchObject({ _tag: 'IncidentNotFoundError' })
        expect(insert).not.toHaveBeenCalled()
    })

    it('stores the ledger resource key and defaults the title to the incident title', async () => {
        const { repository, insert } = makeRepository(null)
        const { service, run } = makeService(repository)

        const created = await run(service.create('user-1', INCIDENT_ID, {}))

        expect(insert).toHaveBeenCalledWith(
            expect.objectContaining({
                incidentId: INCIDENT_ID,
                resourceKey: RESOURCE_KEY,
                title: 'deployment.failed on api',
            })
        )
        expect(created.status).toBe('draft')
        expect(created.title).toBe('deployment.failed on api')
    })

    it('refuses a second document for the same incident', async () => {
        const { repository } = makeRepository(postmortem())
        const { service, run } = makeService(repository)

        await expect(
            run(service.create('user-1', INCIDENT_ID, {}))
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemExistsError' })
    })
})

describe('IncidentPostmortemService transitions', () => {
    it('does not edit an approved document', async () => {
        const { repository, update } = makeRepository(
            postmortem({ status: 'approved' })
        )
        const { service, run } = makeService(repository)

        await expect(
            run(service.update('user-1', INCIDENT_ID, { summary: 'changed' }))
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemStateError' })
        expect(update).not.toHaveBeenCalled()
    })

    it('refuses approval without a summary and a root cause', async () => {
        const { repository, update } = makeRepository(
            postmortem({ status: 'in_review', summary: null })
        )
        const { service, run } = makeService(repository)

        await expect(
            run(service.approve('user-2', INCIDENT_ID))
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemInvalidError' })
        expect(update).not.toHaveBeenCalled()
    })

    it('records the approver and time, then publishes from approved', async () => {
        const { repository } = makeRepository(
            postmortem({ status: 'in_review' })
        )
        const { service, run } = makeService(repository)

        const approved = await run(service.approve('user-2', INCIDENT_ID))
        expect(approved.status).toBe('approved')
        expect(approved.approvedBy).toBe('user-2')
        expect(approved.approvedAt).not.toBeNull()

        const published = await run(service.publish('user-3', INCIDENT_ID))
        expect(published.status).toBe('published')
        expect(published.publishedAt).not.toBeNull()
    })

    it('refuses publication before approval', async () => {
        const { repository } = makeRepository(
            postmortem({ status: 'in_review' })
        )
        const { service, run } = makeService(repository)

        await expect(
            run(service.publish('user-2', INCIDENT_ID))
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemStateError' })
    })

    it('refuses a stale save instead of overwriting a colleague', async () => {
        const { repository, update } = makeRepository(postmortem())
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.update('user-1', INCIDENT_ID, {
                    summary: 'changed',
                    expectedRowVersion: 99,
                })
            )
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemStaleError' })
        expect(update).toHaveBeenCalledWith(
            expect.any(String),
            expect.anything(),
            99
        )
    })
})

describe('IncidentPostmortemService action items', () => {
    it('sets completedAt when done and clears it when reopened', async () => {
        const { repository, actions } = makeRepository(postmortem())
        const { service, run } = makeService(repository)

        const created = await run(
            service.createAction('user-1', INCIDENT_ID, {
                title: 'Rotate logs',
            })
        )
        expect(created.status).toBe('open')
        expect(created.completedAt).toBeNull()

        const done = await run(
            service.updateAction('user-1', INCIDENT_ID, created.id, {
                status: 'done',
            })
        )
        expect(done.status).toBe('done')
        expect(done.completedAt).not.toBeNull()

        const reopened = await run(
            service.updateAction('user-1', INCIDENT_ID, created.id, {
                status: 'open',
            })
        )
        expect(reopened.completedAt).toBeNull()
        expect(actions[0]?.status).toBe('open')
    })

    it('makes action items read-only once the document is published', async () => {
        const { repository, insertAction } = makeRepository(
            postmortem({ status: 'published' })
        )
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.createAction('user-1', INCIDENT_ID, {
                    title: 'Rotate logs',
                })
            )
        ).rejects.toMatchObject({ _tag: 'IncidentPostmortemStateError' })
        expect(insertAction).not.toHaveBeenCalled()
    })
})
