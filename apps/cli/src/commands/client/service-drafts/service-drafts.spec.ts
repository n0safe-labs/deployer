import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'
import { CliError } from '../../../runtime/output-errors/errors'

import {
    ServiceDraftsCommand,
    ServiceDraftsListCommand,
} from './service-drafts.command'
import {
    ServiceDraftsCommandService,
    mapDraftError,
    renderServiceDrafts,
} from './service-drafts.service'

const draft = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'web',
    state: 'draft' as const,
    revision: 2,
    setup: { unmet: ['group.backed'], intent: { kind: 'any-service' } },
}

const emptyStore = {} as CredentialStoreShape

function runWith(client: unknown) {
    const bff: BffClientShape = {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
    return <A, E>(effect: Effect.Effect<A, E, BffClient | CredentialStore>) =>
        effect.pipe(
            Effect.provideService(BffClient, bff),
            Effect.provideService(CredentialStore, emptyStore)
        )
}

describe('ServiceDraftsCommandService', () => {
    it('binds the CLI command classes', () => {
        expect(ServiceDraftsCommand).toBeDefined()
        expect(ServiceDraftsListCommand).toBeDefined()
    })

    it('lists drafts with project/group filters', async () => {
        const calls: unknown[] = []
        const client = {
            services: {
                drafts: {
                    list: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({ items: [draft], total: 1 })
                    },
                },
            },
        }
        const service = new ServiceDraftsCommandService.live()
        const result = await Effect.runPromise(
            runWith(client)(
                service.list({
                    projectId: 'p1',
                    groupId: 'g1',
                    limit: 10,
                    offset: 0,
                })
            )
        )
        expect(calls).toEqual([
            {
                query: {
                    projectId: 'p1',
                    groupId: 'g1',
                    limit: 10,
                    offset: 0,
                },
            },
        ])
        expect(result.human).toContain('blocked: group.backed')
        expect(renderServiceDrafts({ items: [], total: 0 })).toBe(
            'No draft services.'
        )
    })

    it('publishes at the expected revision and forwards the typed result', async () => {
        const calls: unknown[] = []
        const published = { ...draft, state: 'active' }
        const client = {
            services: {
                drafts: {
                    publish: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(published)
                    },
                },
            },
        }
        const service = new ServiceDraftsCommandService.live()
        const result = await Effect.runPromise(
            runWith(client)(
                service.publish({
                    draftId: 'd1',
                    expectedRevision: 2,
                })
            )
        )
        expect(calls).toEqual([
            {
                params: { draftId: 'd1' },
                body: { expectedRevision: 2 },
            },
        ])
        expect(result.human).toContain('Published draft web')
    })

    it('requires --yes before discarding', async () => {
        let called = false
        const client = {
            services: {
                drafts: {
                    discard: () => {
                        called = true
                        return Effect.succeed({ success: true })
                    },
                },
            },
        }
        const service = new ServiceDraftsCommandService.live()
        const exit = await Effect.runPromiseExit(
            runWith(client)(
                service.discard({
                    draftId: 'd1',
                    expectedRevision: 2,
                    yes: false,
                })
            )
        )
        expect(exit._tag).toBe('Failure')
        expect(called).toBe(false)
    })

    it('discards with revision and maps DRAFT_CONFLICT to a refresh hint', async () => {
        const calls: unknown[] = []
        const client = {
            services: {
                drafts: {
                    discard: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({ success: true })
                    },
                },
            },
        }
        const service = new ServiceDraftsCommandService.live()
        await Effect.runPromise(
            runWith(client)(
                service.discard({
                    draftId: 'd1',
                    expectedRevision: 2,
                    yes: true,
                })
            )
        )
        expect(calls).toEqual([
            { params: { draftId: 'd1' }, query: { expectedRevision: 2 } },
        ])
        const mapped = mapDraftError({
            code: 'DRAFT_CONFLICT',
            message: 'stale',
            data: { code: 'draft_conflict', currentRevision: 7 },
        })
        expect(mapped).toBeInstanceOf(CliError)
        expect((mapped as CliError).hint).toContain('latest revision (7)')
        expect((mapped as CliError).hint).toContain('--revision')
    })

    it('maps DRAFT_NOT_READY with unmet blockers', async () => {
        const client = {
            services: {
                drafts: {
                    publish: () =>
                        Effect.fail({
                            code: 'DRAFT_NOT_READY',
                            message: 'blocked',
                            data: {
                                code: 'draft_not_ready',
                                unmet: ['env.declared'],
                            },
                        }),
                },
            },
        }
        const service = new ServiceDraftsCommandService.live()
        const exit = await Effect.runPromiseExit(
            runWith(client)(
                service.publish({ draftId: 'd1', expectedRevision: 1 })
            )
        )
        expect(exit._tag).toBe('Failure')
    })
})
