import { ORPCError } from '@orpc/server'
import { Effect, Stream } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import type { Service } from '@deployer/contracts-entities'
import { projectPlanById } from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessShape } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { ActivityStore } from '@/modules/activity/repositories/activity.repository'
import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'
import {
    ProjectForbidden,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import type { ProjectStoreShape } from '@/modules/project/repositories/project.repository'

import { ProjectDb } from '@project/core/database/project-db'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { DnsProvider } from '@project/core/ports/dns-provider.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import type { RuntimeConfigurationAccessorShape } from '@project/core/ports/runtime-configuration-accessor.port'

import { ServiceStore } from '../../repositories/service.repository'
import { PreviewTopologyService } from '../preview-topology/preview-topology.service'
import { ServiceEventService } from '../service-event.service'

import { ServiceServiceImpl } from './service.service'

import type { ServiceStoreShape } from '../../repositories/service.repository'
import type { PreviewTopologyServiceShape } from '../preview-topology/preview-topology.service'
import type { ServiceEventServiceShape } from '../service-event.service'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { -readonly [K in keyof T]: Fn }

type Deps =
    | ServiceStore
    | ServiceEventService
    | ConfigHistoryService
    | ConfigRevisionStore
    | DnsProvider
    | HttpRequest
    | ProjectAccessService
    | ProjectAccessRepository
    | RuntimeConfigurationAccessor
    | PreviewTopologyService
    | DatabasePort
    | ProjectDb
    | ProjectStore
    | ActivityRecorder
    | ActivityStore
    | CoreEventSync

const now = '2024-01-01T00:00:00.000Z'

const draftRow = (overrides: Partial<Service> = {}): Service =>
    ({
        id: 'svc-draft',
        projectId: 'proj-1',
        groupId: null,
        name: 'web',
        description: null,
        type: 'application',
        providerId: 'manual',
        providerConfig: null,
        builderId: 'manual',
        builderConfig: null,
        port: 3000,
        environmentVariables: null,
        resourceLimits: null,
        healthCheckPath: '/health',
        healthCheckInterval: 30,
        healthCheckTimeout: 10,
        healthCheckRetries: 3,
        deploymentRetention: null,
        traefikConfig: null,
        customDomains: null,
        isActive: true,
        metadata: null,
        implementsContract: null,
        preview: null,
        network: null,
        state: 'draft',
        revision: 1,
        setup: { unmet: [], intent: { kind: 'any-service' } },
        createdBy: 'user-1',
        parentId: null,
        parentPath: null,
        depth: 0,
        createdAt: now,
        updatedAt: now,
        patches: [],
        ...overrides,
    }) as Service

describe('ServiceService drafts (H07)', () => {
    let service: ServiceServiceImpl
    let store: Fakes<ServiceStoreShape>
    let events: Fakes<ServiceEventServiceShape>
    let projects: { findAccessibleProjectIds: Fn }
    let access: Fakes<ProjectAccessShape>
    let configuration: Fakes<RuntimeConfigurationAccessorShape>
    let topology: Fakes<PreviewTopologyServiceShape>
    let recorder: { record: Fn }
    let configHistory: { record: Fn }
    let coreSync: { selectMany: Fn }

    function run<A, E>(effect: Effect.Effect<A, E, Deps>) {
        return effect.pipe(
            Effect.provideService(
                ServiceStore,
                store as unknown as ServiceStoreShape
            ),
            Effect.provideService(
                ServiceEventService,
                events as unknown as ServiceEventServiceShape
            ),
            Effect.provideService(ConfigHistoryService, configHistory as never),
            Effect.provideService(ConfigRevisionStore, {} as never),
            Effect.provideService(DnsProvider, {} as never),
            Effect.provideService(HttpRequest, {} as never),
            Effect.provideService(
                ProjectAccessService,
                access as unknown as ProjectAccessShape
            ),
            Effect.provideService(ProjectAccessRepository, {} as never),
            Effect.provideService(
                RuntimeConfigurationAccessor,
                configuration as unknown as RuntimeConfigurationAccessorShape
            ),
            Effect.provideService(
                PreviewTopologyService,
                topology as unknown as PreviewTopologyServiceShape
            ),
            Effect.provideService(DatabasePort, { db: {} as never }),
            Effect.provideService(ProjectDb, {} as never),
            Effect.provideService(
                ProjectStore,
                projects as unknown as ProjectStoreShape
            ),
            Effect.provideService(ActivityRecorder, recorder as never),
            Effect.provideService(ActivityStore, {
                append: () => Effect.void,
            } as never),
            Effect.provideService(CoreEventSync, coreSync as never)
        )
    }

    const runP = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(run(effect))
    const runFlip = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(Effect.flip(run(effect)))

    beforeEach(() => {
        store = {
            list: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
            catalogFacts: vi.fn(() => Effect.succeed(new Map())),
            findById: vi.fn(() => Effect.succeed(draftRow())),
            getProjectSettings: vi.fn(() => Effect.succeed(null)),
            getProjectPlan: vi.fn(() =>
                Effect.succeed(projectPlanById('free'))
            ),
            countByProject: vi.fn(() => Effect.succeed(0)),
            findByNameInProject: vi.fn(() => Effect.succeed(null)),
            findAncestors: vi.fn(() => Effect.succeed([])),
            create: vi.fn((input: { draft?: Service['setup'] }) =>
                Effect.succeed(
                    draftRow({
                        state: input.draft ? 'draft' : 'active',
                        setup: input.draft ?? null,
                    })
                )
            ),
            listChildren: vi.fn(() => Effect.succeed([])),
            findWithSubtree: vi.fn(() => Effect.succeed(null)),
            update: vi.fn(() => Effect.succeed(draftRow())),
            delete: vi.fn(() => Effect.void),
            toggleActive: vi.fn(() => Effect.succeed(draftRow())),
            getDependencies: vi.fn(() => Effect.succeed([])),
            listDependencyEdges: vi.fn(() => Effect.succeed([])),
            addDependency: vi.fn(() => Effect.succeed({})),
            updateDependency: vi.fn(() => Effect.succeed({})),
            removeDependency: vi.fn(() => Effect.void),
            dependencyExists: vi.fn(() => Effect.succeed(false)),
            findDeployHook: vi.fn(() => Effect.succeed(null)),
            setDeployHook: vi.fn(() => Effect.succeed({})),
            clearDeployHook: vi.fn(() => Effect.succeed(true)),
            listDrafts: vi.fn(() => Effect.succeed({ data: [], total: 0 })),
            updateDraft: vi.fn(() =>
                Effect.succeed(
                    draftRow({
                        name: 'web2',
                        revision: 2,
                    })
                )
            ),
            publishDraft: vi.fn(() =>
                Effect.succeed({
                    kind: 'ok' as const,
                    row: draftRow({
                        state: 'active',
                        setup: null,
                        revision: 2,
                    }),
                })
            ),
            discardDraft: vi.fn(() => Effect.succeed({ kind: 'ok' as const })),
            adoptLegacyDraft: vi.fn(() =>
                Effect.succeed({
                    kind: 'ok' as const,
                    row: draftRow(),
                })
            ),
        }

        projects = {
            findAccessibleProjectIds: vi.fn(() => Effect.succeed(['proj-1'])),
        }
        access = {
            assertProjectAccess: vi.fn(() =>
                Effect.succeed({
                    id: 'proj-1',
                    ownerId: 'user-1',
                    archivedAt: null,
                })
            ),
            findProjectById: vi.fn(() =>
                Effect.succeed({
                    id: 'proj-1',
                    ownerId: 'user-1',
                    archivedAt: null,
                })
            ),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
        }
        events = {
            emitEffect: vi.fn(() => Effect.void),
            subscribeEffect: vi.fn(() => Stream.empty),
        }
        configuration = {
            resolveStrict: vi.fn(() =>
                Effect.succeed({
                    effective: {
                        constraints: {
                            providerAllowed: true,
                            runnerAllowed: true,
                            resourcesWithinProjectLimits: true,
                        },
                    },
                })
            ),
            projectConfigFromSettings: vi.fn(() => ({})),
            serviceConfigFromRecord: vi.fn(() => ({}) as never),
        }
        topology = {
            resolve: vi.fn(() => Effect.succeed({ nodes: [] })),
        }
        recorder = { record: vi.fn(() => Effect.succeed({ id: 'activity-1' })) }
        configHistory = { record: vi.fn(() => Effect.succeed(null)) }
        const syncQuery: Record<string, unknown> = {
            whereEventName: vi.fn(() => syncQuery),
            wherePayload: vi.fn(() => syncQuery),
            execute: vi.fn(() => Stream.empty),
        }
        coreSync = { selectMany: vi.fn(() => syncQuery) }
        service = new ServiceServiceImpl()
        vi.clearAllMocks()
    })

    it('creates a persisted draft with draft payload in the store call', async () => {
        const setup = {
            unmet: ['group.backed'],
            intent: { kind: 'any-service' },
        }
        const created = await runP(
            service.createService(
                {
                    projectId: '11111111-1111-4111-8111-111111111111',
                    name: 'web',
                    type: 'application',
                    providerId: 'manual',
                    builderId: 'manual',
                    draft: setup,
                } as never,
                'user-1'
            )
        )
        expect(created.state).toBe('draft')
        expect(store.create).toHaveBeenCalledWith(
            expect.objectContaining({ draft: setup }),
            'user-1'
        )
        expect(configHistory.record).toHaveBeenCalledWith(
            expect.objectContaining({
                resourceType: 'service',
                actorId: 'user-1',
            })
        )
    })

    it('scopes listDrafts to accessible projects for non-admin and refuses inaccessible project filters', async () => {
        await runP(
            service.listDrafts(
                { limit: 20, offset: 0 },
                { userId: 'user-1', role: 'user' }
            )
        )
        expect(store.listDrafts).toHaveBeenCalledWith(
            expect.objectContaining({ projectIds: ['proj-1'] })
        )
        access.assertProjectAccess = vi.fn(() =>
            Effect.fail(new ProjectForbidden({ reason: 'no' }))
        )
        const failure = await runFlip(
            service.listDrafts(
                {
                    projectId: '99999999-9999-4999-8999-999999999999',
                    limit: 20,
                    offset: 0,
                },
                { userId: 'user-1', role: 'user' }
            )
        )
        expect(failure).toBeInstanceOf(ProjectForbidden)
        expect(store.listDrafts).toHaveBeenCalledTimes(1)
    })

    it('updates a draft at its revision, bumps config revision and refuses stale revisions', async () => {
        const updated = await runP(
            service.updateDraft(
                'svc-draft',
                { expectedRevision: 1, name: 'web2' },
                'user-1'
            )
        )
        expect(updated.name).toBe('web2')
        expect(store.updateDraft).toHaveBeenCalledWith(
            'svc-draft',
            expect.objectContaining({ name: 'web2' }),
            1,
            'user-1'
        )
        expect(configHistory.record).toHaveBeenCalledTimes(1)

        store.findById = vi.fn(() => Effect.succeed(draftRow({ revision: 3 })))
        const conflict = await runFlip(
            service.updateDraft(
                'svc-draft',
                { expectedRevision: 1, name: 'web2' },
                'user-1'
            )
        )
        expect(conflict).toBeInstanceOf(ORPCError)
        expect((conflict as ORPCError<string, unknown>).code).toBe(
            'DRAFT_CONFLICT'
        )
        expect((conflict as ORPCError<string, unknown>).data).toMatchObject({
            code: 'draft_conflict',
            draftId: 'svc-draft',
            currentRevision: 3,
        })
        expect(store.updateDraft).toHaveBeenCalledTimes(1)
    })

    it('refuses the draft path on active services', async () => {
        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({ state: 'active', revision: 7, setup: null })
            )
        )
        const conflict = await runFlip(
            service.updateDraft(
                'svc-draft',
                { expectedRevision: 7, name: 'web2' },
                'user-1'
            )
        )
        expect((conflict as ORPCError<string, unknown>).code).toBe(
            'DRAFT_CONFLICT'
        )
        expect((conflict as ORPCError<string, unknown>).data).toMatchObject({
            reason: 'service is not a draft',
            currentRevision: 7,
        })
        expect(store.updateDraft).not.toHaveBeenCalled()
    })

    it('publishes atomically: refuses unmet blockers, records revision/activity on success and surfaces race conflict', async () => {
        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({
                    revision: 2,
                    setup: { unmet: ['env.declared'] },
                })
            )
        )
        const notReady = await runFlip(
            service.publishDraft('svc-draft', 2, 'user-1')
        )
        expect((notReady as ORPCError<string, unknown>).code).toBe(
            'DRAFT_NOT_READY'
        )
        expect((notReady as ORPCError<string, unknown>).data).toMatchObject({
            code: 'draft_not_ready',
            draftId: 'svc-draft',
            unmet: ['env.declared'],
        })
        expect(store.publishDraft).not.toHaveBeenCalled()

        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({
                    revision: 2,
                    setup: { unmet: [], intent: { kind: 'any-service' } },
                })
            )
        )
        const published = await runP(
            service.publishDraft('svc-draft', 2, 'user-1')
        )
        expect(published.state).toBe('active')
        expect(store.publishDraft).toHaveBeenCalledWith('svc-draft', 2)
        expect(events.emitEffect).toHaveBeenCalledWith(
            'serviceUpdated',
            { serviceId: 'svc-draft' },
            expect.any(Object)
        )
        expect(configHistory.record).toHaveBeenCalledTimes(1)
        expect(recorder.record).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'config_applied',
                projectId: 'proj-1',
                resourceId: 'svc-draft',
            })
        )

        // Concurrent publish: the store's conditional UPDATE lost the race.
        store.publishDraft = vi.fn(() =>
            Effect.succeed({
                kind: 'conflict' as const,
                currentRevision: 3,
                reason: 'stale_revision',
            })
        )
        const race = await runFlip(
            service.publishDraft('svc-draft', 2, 'user-1')
        )
        expect((race as ORPCError<string, unknown>).code).toBe('DRAFT_CONFLICT')
        expect((race as ORPCError<string, unknown>).data).toMatchObject({
            currentRevision: 3,
            reason: 'stale_revision',
        })
        // One success recorded one activity row; the conflicted publish recorded none.
        expect(recorder.record).toHaveBeenCalledTimes(1)
    })

    it('refuses publish with invalid source config via existing validation', async () => {
        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({
                    setup: {
                        unmet: [],
                        intent: {
                            kind: 'service',
                            primitive: 'container',
                            source: 'git',
                            publicPorts: false,
                        },
                    },
                    providerConfig: {
                        sourceUrl: '',
                        branch: 'main',
                        rootPath: '/',
                        buildContext: '.',
                        autoSyncEnabled: false,
                        webhookEnabled: false,
                        authSecretRef: 'ref',
                    },
                })
            )
        )
        const error = await runFlip(
            service.publishDraft('svc-draft', 1, 'user-1')
        )
        expect((error as { _tag?: string })._tag).toBe('ProjectInvalid')
        expect(store.publishDraft).not.toHaveBeenCalled()
    })

    it('discards drafts at the expected revision and refuses active rows', async () => {
        const result = await runP(
            service.discardDraft('svc-draft', 1, 'user-1')
        )
        expect(result).toEqual({ success: true })
        expect(store.discardDraft).toHaveBeenCalledWith('svc-draft', 1)
        expect(recorder.record).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'service_deleted',
                resourceId: 'svc-draft',
            })
        )

        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({ state: 'active', revision: 1, setup: null })
            )
        )
        const active = await runFlip(
            service.discardDraft('svc-draft', 1, 'user-1')
        )
        expect((active as ORPCError<string, unknown>).code).toBe(
            'DRAFT_CONFLICT'
        )
        expect(store.discardDraft).toHaveBeenCalledTimes(1)
    })

    it('enforces cross-tenant access on publish/discard/update/adopt', async () => {
        access.assertProjectAccess = vi.fn(() =>
            Effect.fail(new ProjectForbidden({ reason: 'no' }))
        )
        const effects: readonly Effect.Effect<unknown, unknown, Deps>[] = [
            service.updateDraft(
                'svc-draft',
                { expectedRevision: 1, name: 'x' },
                'other-user'
            ),
            service.publishDraft('svc-draft', 1, 'other-user'),
            service.discardDraft('svc-draft', 1, 'other-user'),
            service.adoptLegacyDraft(
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    expectedRevision: 1,
                    setup: { unmet: [] },
                },
                'other-user'
            ),
        ]
        for (const effect of effects) {
            const failure = await runFlip(effect)
            expect(failure).toBeInstanceOf(ProjectForbidden)
        }
        expect(store.updateDraft).not.toHaveBeenCalled()
        expect(store.publishDraft).not.toHaveBeenCalled()
        expect(store.discardDraft).not.toHaveBeenCalled()
        expect(store.adoptLegacyDraft).not.toHaveBeenCalled()
    })

    it('adopts legacy active rows atomically and rejects stale/already draft rows', async () => {
        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({ state: 'active', revision: 2, setup: null })
            )
        )
        const adopted = await runP(
            service.adoptLegacyDraft(
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    expectedRevision: 2,
                    setup: { unmet: ['runner.available'] },
                },
                'user-1'
            )
        )
        expect(adopted.state).toBe('draft')
        expect(store.adoptLegacyDraft).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            2,
            { unmet: ['runner.available'] }
        )
        expect(configHistory.record).toHaveBeenCalled()

        store.findById = vi.fn(() =>
            Effect.succeed(
                draftRow({ state: 'active', revision: 4, setup: null })
            )
        )
        const stale = await runFlip(
            service.adoptLegacyDraft(
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    expectedRevision: 2,
                    setup: { unmet: [] },
                },
                'user-1'
            )
        )
        expect((stale as ORPCError<string, unknown>).code).toBe(
            'DRAFT_CONFLICT'
        )

        store.findById = vi.fn(() => Effect.succeed(draftRow({ revision: 2 })))
        const already = await runFlip(
            service.adoptLegacyDraft(
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    expectedRevision: 2,
                    setup: { unmet: [] },
                },
                'user-1'
            )
        )
        expect((already as ORPCError<string, unknown>).code).toBe(
            'DRAFT_CONFLICT'
        )
        expect(store.adoptLegacyDraft).toHaveBeenCalledTimes(1)
    })

    it('returns not found for a missing draft row', async () => {
        store.findById = vi.fn(() => Effect.succeed(null))
        const failure = await runFlip(
            service.publishDraft(
                '11111111-1111-4111-8111-111111111111',
                1,
                'user-1'
            )
        )
        expect(failure).toBeInstanceOf(ResourceNotFound)
    })
})
