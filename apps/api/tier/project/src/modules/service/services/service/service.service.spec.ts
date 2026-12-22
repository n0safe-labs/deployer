import { Effect, Logger, Stream } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import type { Service } from '@deployer/contracts-entities'
import { projectPlanById } from '@deployer/contracts-entities'
import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessShape } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { ActivityStore } from '@/modules/activity/repositories/activity.repository'
import { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'
import {
    ProjectArchived,
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'

import { ProjectDb } from '@project/core/database/project-db'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { DnsProvider } from '@project/core/ports/dns-provider.port'
import type { RuntimeConfigurationAccessorShape } from '@project/core/ports/runtime-configuration-accessor.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import type { ServiceEventServiceShape } from '@project/modules/service/services/service-event.service'

import { ActivityRecorder } from '../../../activity/services/activity-recorder.service'
import { ProjectStore } from '../../../project/repositories/project.repository'
import { ServiceStore } from '../../repositories/service.repository'
import { PreviewTopologyService } from '../preview-topology/preview-topology.service'
import {
    defaultProviderConfig,
    defaultRunnerConfig,
} from '../service-config-defaults'
import { DEFAULT_HEALTH_CHECK } from '../service-effective-config/service-effective-config'
import { ServiceEventService } from '../service-event.service'

import { ServiceServiceImpl } from './service.service'

import type { ProjectStoreShape } from '../../../project/repositories/project.repository'
import type { ServiceStoreShape } from '../../repositories/service.repository'
import type { PreviewTopologyServiceShape } from '../preview-topology/preview-topology.service'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { -readonly [K in keyof T]: Fn }

const now = '2024-01-01T00:00:00.000Z'

const mockService = (overrides: Partial<Service> = {}): Service =>
    ({
        id: 'svc-1',
        projectId: 'proj-1',
        name: 'api',
        description: null,
        type: 'application',
        providerId: 'manual',
        providerConfig: null,
        builderId: 'manual',
        builderConfig: null,
        port: 3000,
        environmentVariables: null,
        resourceLimits: null,
        healthCheckPath: DEFAULT_HEALTH_CHECK.path,
        healthCheckInterval: DEFAULT_HEALTH_CHECK.interval,
        healthCheckTimeout: DEFAULT_HEALTH_CHECK.timeout,
        healthCheckRetries: DEFAULT_HEALTH_CHECK.retries,
        deploymentRetention: null,
        traefikConfig: null,
        customDomains: null,
        isActive: true,
        metadata: null,
        implementations: null,
        implementsContract: null,
        preview: null,
        network: null,
        parentId: null,
        parentPath: null,
        depth: 0,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }) as Service

const mockDependency = {
    id: 'dep-1',
    serviceId: 'svc-1',
    dependsOnServiceId: 'svc-2',
    dependsOnService: { id: 'svc-2', name: 'db', type: 'database' },
    isRequired: true,
    createdAt: now,
}

describe('ServiceService', () => {
    let service: ServiceServiceImpl
    let store: Fakes<ServiceStoreShape>
    let events: Fakes<ServiceEventServiceShape>
    let projects: { findAccessibleProjectIds: Fn }
    let access: Fakes<ProjectAccessShape>
    let configuration: Fakes<RuntimeConfigurationAccessorShape>
    let topology: Fakes<PreviewTopologyServiceShape>
    let recorder: { record: Fn }
    let coreSync: { selectMany: Fn }

    type Deps =
        | ProjectDb
        | ProjectStore
        | ServiceStore
        | ServiceEventService
        | ConfigHistoryService
        | ConfigRevisionStore
        | DnsProvider
        | ProjectAccessService
        | ProjectAccessRepository
        | RuntimeConfigurationAccessor
        | PreviewTopologyService
        | ActivityStore
        | DatabasePort
        | HttpRequest
        | ActivityRecorder
        | CoreEventSync

    /** Run a use case against the fakes, as the module's Effect context would. */
    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ServiceStore,
                    store as unknown as ServiceStoreShape
                ),
                Effect.provideService(
                    ServiceEventService,
                    events as unknown as ServiceEventServiceShape
                ),
                // PROJ-029: config writes append a revision; that ledger has its
                // own spec, so recording is a no-op here.
                Effect.provideService(ConfigHistoryService, {
                    record: () => Effect.succeed(null),
                } as unknown as ConfigHistoryService['Service']),
                Effect.provideService(ConfigRevisionStore, {} as never),
                Effect.provideService(DnsProvider, {} as never),
                // The forwarded-auth port reads the request per call; no fake needs it here.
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
                // The stores are faked, so nothing reads the database; the types still name them.
                Effect.provideService(ProjectDb, {} as never),
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as ProjectStoreShape
                ),
                // D05 §g: the activity writer is a stub here (the comments
                // spec precedent); a case overrides `recorder.record` to fail.
                Effect.provideService(ActivityRecorder, recorder as never),
                // The feed's store is the recorder's collaborator; recording is
                // asserted through the recorder fake, so the store is inert here.
                Effect.provideService(ActivityStore, {
                    append: () => Effect.void,
                } as never),
                Effect.provideService(CoreEventSync, coreSync as never)
            )
        )

    beforeEach(() => {
        store = {
            list: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
            catalogFacts: vi.fn(() => Effect.succeed(new Map())),
            findById: vi.fn(() => Effect.succeed(null)),
            getProjectSettings: vi.fn(() => Effect.succeed(null)),
            getProjectPlan: vi.fn(() =>
                Effect.succeed(projectPlanById('free'))
            ),
            countByProject: vi.fn(() => Effect.succeed(0)),
            findByNameInProject: vi.fn(() => Effect.succeed(null)),
            findAncestors: vi.fn(() => Effect.succeed([])),
            create: vi.fn(() => Effect.succeed(mockService())),
            listChildren: vi.fn(() => Effect.succeed([])),
            findWithSubtree: vi.fn(() => Effect.succeed(null)),
            update: vi.fn(() => Effect.succeed(mockService())),
            delete: vi.fn(() => Effect.void),
            toggleActive: vi.fn(() => Effect.succeed(mockService())),
            getDependencies: vi.fn(() => Effect.succeed([])),
            listDependencyEdges: vi.fn(() => Effect.succeed([])),
            addDependency: vi.fn(() => Effect.succeed(mockDependency)),
            updateDependency: vi.fn(() => Effect.succeed(mockDependency)),
            removeDependency: vi.fn(() => Effect.void),
            dependencyExists: vi.fn(() => Effect.succeed(false)),
            // DEPLOY-081: the deploy-hook store surface (unused by the cases below,
            // required by the fake's shape).
            findDeployHook: vi.fn(() => Effect.succeed(null)),
            setDeployHook: vi.fn(() =>
                Effect.succeed({
                    deployHookTokenPrefix: 'dkh_12345678',
                    deployHookRotatedAt: new Date('2024-01-01T00:00:00.000Z'),
                })
            ),
            clearDeployHook: vi.fn(() => Effect.succeed(true)),
            // H07: persisted drafts store surface (unused by the cases below).
            listDrafts: vi.fn(() => Effect.succeed({ data: [], total: 0 })),
            updateDraft: vi.fn(() => Effect.succeed(mockService())),
            publishDraft: vi.fn(() =>
                Effect.succeed({ kind: 'not_found' as const })
            ),
            discardDraft: vi.fn(() =>
                Effect.succeed({ kind: 'not_found' as const })
            ),
            adoptLegacyDraft: vi.fn(() =>
                Effect.succeed({ kind: 'not_found' as const })
            ),
        }

        projects = {
            findAccessibleProjectIds: vi.fn(() => Effect.succeed(['proj-1'])),
        }

        events = {
            emitEffect: vi.fn(() => Effect.void),
            subscribeEffect: vi.fn(() => Stream.empty),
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
            resolve: vi.fn(() =>
                Effect.succeed({
                    nodes: [],
                    environment: 'preview',
                    input: {},
                    contracts: [],
                })
            ),
        }

        recorder = {
            record: vi.fn(() => Effect.succeed({ id: 'activity-1' })),
        }

        // The live half of the event stream: an empty, chainable query (the
        // replay half reads the store fake, so `replay: true` still emits).
        const syncQuery: Record<string, unknown> = {
            whereEventName: vi.fn(() => syncQuery),
            wherePayload: vi.fn(() => syncQuery),
            execute: vi.fn(() => Stream.empty),
        }
        coreSync = {
            selectMany: vi.fn(() => syncQuery),
        }

        service = new ServiceServiceImpl()
        vi.clearAllMocks()
    })

    it('should be defined', () => {
        expect(service).toBeDefined()
    })

    // ========================================
    // listServices
    // ========================================

    describe('listServices', () => {
        it('delegates to the store', async () => {
            const result = await run(
                service.listServices(
                    { limit: 10, offset: 0 },
                    { userId: 'user-1', role: 'user' }
                )
            )
            expect(result).toEqual({ data: [], meta: {} })
            expect(store.list).toHaveBeenCalledWith(
                expect.objectContaining({ limit: 10, offset: 0 })
            )
        })

        /** A non-admin's list is narrowed to the projects they belong to. */
        it('scopes a non-admin list to their accessible projects', async () => {
            await run(
                service.listServices(
                    { limit: 10, offset: 0 },
                    { userId: 'user-1', role: 'user' }
                )
            )

            expect(projects.findAccessibleProjectIds).toHaveBeenCalledWith(
                'user-1'
            )
            expect(store.list).toHaveBeenCalledWith(
                expect.objectContaining({
                    filter: expect.objectContaining({
                        _and: [
                            {
                                projectId: {
                                    operator: 'in',
                                    value: ['proj-1'],
                                },
                            },
                        ],
                    }),
                })
            )
        })

        it('does not scope a platform admin', async () => {
            await run(
                service.listServices(
                    { limit: 10, offset: 0 },
                    { userId: 'admin-1', role: 'admin' }
                )
            )

            expect(projects.findAccessibleProjectIds).not.toHaveBeenCalled()
            expect(store.list).toHaveBeenCalledWith({
                limit: 10,
                offset: 0,
            })
        })
    })

    // ========================================
    // getServiceById
    // ========================================

    describe('getServiceById', () => {
        it('fails with ResourceNotFound when the service does not exist', async () => {
            await expect(
                run(service.getServiceById('svc-1', 'user-1'))
            ).rejects.toBeInstanceOf(ResourceNotFound)
        })

        /** Reading a service includes its env vars, so a non-member is refused. */
        it('refuses a caller without read access to the service project', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            access.assertProjectAccess = vi.fn(() =>
                Effect.fail(new ProjectForbidden({ reason: 'not a member' }))
            )

            await expect(
                run(service.getServiceById('svc-1', 'stranger'))
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(store.findAncestors).not.toHaveBeenCalled()
        })

        it('folds the ancestor chain into effectiveConfig', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({
                        port: null,
                        environmentVariables: { B: 'child' },
                    })
                )
            )
            store.findAncestors = vi.fn(() =>
                Effect.succeed([
                    mockService({
                        id: 'svc-root',
                        environmentVariables: { A: 'root', B: 'root' },
                        port: 9000,
                    }),
                ])
            )

            const result = await run(service.getServiceById('svc-1', 'user-1'))

            expect(result.effectiveConfig.port).toBe(9000)
            expect(result.effectiveConfig.environmentVariables).toEqual({
                A: 'root',
                B: 'child',
            })
        })
    })

    // ========================================
    // createService
    // ========================================

    describe('createService', () => {
        it('checks project access, fills default configs and emits serviceCreated', async () => {
            const created = await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                )
            )

            expect(access.assertProjectAccess).toHaveBeenCalledWith(
                'proj-1',
                'user-1',
                ['owner', 'maintainer', 'deployer']
            )
            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    providerConfig: defaultProviderConfig('manual'),
                    builderConfig: defaultRunnerConfig('manual'),
                }),
                'user-1'
            )
            expect(events.emitEffect).toHaveBeenCalledWith(
                'serviceCreated',
                { projectId: 'proj-1' },
                expect.objectContaining({ serviceId: 'svc-1' })
            )
            expect(created.id).toBe('svc-1')
        })

        /** D05 §g: a successful create stamps exactly one feed row. */
        it('records exactly one service_created activity row with the exact payload', async () => {
            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                )
            )

            expect(recorder.record).toHaveBeenCalledTimes(1)
            expect(recorder.record).toHaveBeenCalledWith({
                projectId: 'proj-1',
                actorId: 'user-1',
                actorKind: 'user',
                kind: 'service_created',
                resourceKind: 'service',
                resourceId: 'svc-1',
                resourceLabel: 'api',
                href: '/services/svc-1',
            })
        })

        it('rejects a provider the runtime configuration does not allow', async () => {
            configuration.resolveStrict = vi.fn(() =>
                Effect.succeed({
                    effective: {
                        constraints: {
                            providerAllowed: false,
                            runnerAllowed: true,
                        },
                    },
                })
            )

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('rejects a parentId that does not exist', async () => {
            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            parentId: 'missing',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ResourceNotFound)
            expect(store.create).not.toHaveBeenCalled()
        })

        /** PROJ-005: a parent in another project is not a way into its tree. */
        it('rejects a parentId that belongs to another project', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({ id: 'svc-foreign', projectId: 'proj-2' })
                )
            )

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            parentId: 'svc-foreign',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        /** PROJ-005: a child's own projectId must match the root's project. */
        it('rejects a child carrying a foreign projectId', async () => {
            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'stack',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            children: [
                                {
                                    projectId: 'proj-2',
                                    name: 'worker',
                                    type: 'worker',
                                    providerId: 'manual',
                                    builderId: 'manual',
                                },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('accepts a child in the same project', async () => {
            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'stack',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                        children: [
                            {
                                projectId: 'proj-1',
                                name: 'worker',
                                type: 'worker',
                                providerId: 'manual',
                                builderId: 'manual',
                            },
                        ],
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    children: [
                        expect.objectContaining({ projectId: 'proj-1' }),
                    ],
                }),
                'user-1'
            )
        })

        /** PROJ-082: `maxServicesPerProject` is a write-time quota, not a hint. */
        it('refuses a create above the project service quota', async () => {
            store.getProjectSettings = vi.fn(() =>
                Effect.succeed({ maxServicesPerProject: 2 })
            )
            store.countByProject = vi.fn(() => Effect.succeed(2))

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toThrow(/quota reached: 2 of 2 services/)

            expect(store.countByProject).toHaveBeenCalledWith('proj-1')
            expect(store.create).not.toHaveBeenCalled()
        })

        /** PROJ-082: the whole requested tree counts, not just the root row. */
        it('counts the requested children against the quota', async () => {
            store.getProjectSettings = vi.fn(() =>
                Effect.succeed({ maxServicesPerProject: 2 })
            )
            store.countByProject = vi.fn(() => Effect.succeed(1))

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'stack',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            children: [
                                {
                                    projectId: 'proj-1',
                                    name: 'worker',
                                    type: 'worker',
                                    providerId: 'manual',
                                    builderId: 'manual',
                                },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)

            expect(store.create).not.toHaveBeenCalled()
        })

        /** PROJ-049: a name addresses the service, so a duplicate in the project is a 409. */
        it('refuses a service whose name already exists in the project', async () => {
            store.findByNameInProject = vi.fn(() =>
                Effect.succeed('svc-existing')
            )

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectConflict)

            expect(store.findByNameInProject).toHaveBeenCalledWith(
                'proj-1',
                'api'
            )
            expect(store.create).not.toHaveBeenCalled()
        })

        it('creates a service whose name is free in the project', async () => {
            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalled()
        })

        it('persists the file overlays through the service store (FEAT-046)', async () => {
            const patches = [
                { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
            ]

            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                        patches,
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({ patches }),
                'user-1'
            )
        })

        it('refuses an overlay list over the contract bounds (FEAT-046)', async () => {
            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            patches: [
                                {
                                    path: 'Dockerfile',
                                    content: 'x'.repeat(256 * 1024 + 1),
                                },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        /** PROJ-082: a new service starts with the project's default limits. */ it('applies the project resource defaults to a service that sets none', async () => {
            store.getProjectSettings = vi.fn(() =>
                Effect.succeed({
                    defaultCpuLimit: '0.25',
                    defaultMemoryLimit: '256Mi',
                    defaultStorageLimit: '1GB',
                })
            )

            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    // PROJ-040: no storage quota consumer, so no storage value.
                    resourceLimits: { cpu: '0.25', memory: '256Mi' },
                }),
                'user-1'
            )
        })

        it('persists sidecars and config files on a compose pod', async () => {
            const sidecars = [
                {
                    name: 'redis-exporter',
                    image: 'oliver006/redis_exporter:v1.62.0',
                },
            ]
            const configFiles = [
                {
                    name: 'redis.conf',
                    target: '/etc/redis/redis.conf',
                    content: 'maxmemory 256mb\n',
                },
            ]
            const created = await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'redis-pod',
                        type: 'application',
                        providerId: 'container-registry',
                        builderId: 'compose',
                        sidecars,
                        configFiles,
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    builderId: 'compose',
                    sidecars,
                    configFiles,
                }),
                'user-1'
            )
            expect(created.id).toBe('svc-1')
        })

        it('refuses a pod on a single-container runner', async () => {
            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'redis-pod',
                            type: 'application',
                            providerId: 'container-registry',
                            builderId: 'manual',
                            sidecars: [
                                {
                                    name: 'redis-exporter',
                                    image: 'oliver006/redis_exporter:v1.62.0',
                                },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('refuses duplicate sidecar names before anything is written', async () => {
            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'redis-pod',
                            type: 'application',
                            providerId: 'container-registry',
                            builderId: 'compose',
                            sidecars: [
                                { name: 'a', image: 'x:1' },
                                { name: 'a', image: 'x:1' },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('keeps an explicit limit and fills only the missing ones', async () => {
            store.getProjectSettings = vi.fn(() =>
                Effect.succeed({
                    defaultCpuLimit: '0.25',
                    defaultMemoryLimit: '256Mi',
                })
            )

            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                        resourceLimits: { cpu: '2' },
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    resourceLimits: { cpu: '2', memory: '256Mi' },
                }),
                'user-1'
            )
        })

        /** PROJ-082: the resolver's constraint becomes an actionable refusal. */
        it('refuses a resource request above the project limits', async () => {
            store.getProjectSettings = vi.fn(() =>
                Effect.succeed({
                    defaultCpuLimit: '0.5',
                    defaultMemoryLimit: '512Mi',
                })
            )
            configuration.resolveStrict = vi.fn(() =>
                Effect.succeed({
                    effective: {
                        constraints: {
                            providerAllowed: true,
                            runnerAllowed: true,
                            resourcesWithinProjectLimits: false,
                        },
                    },
                })
            )

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'manual',
                            builderId: 'manual',
                            resourceLimits: { cpu: '4', memory: '4Gi' },
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toThrow(/exceeds the project resource limits/)

            expect(store.create).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // updateService
    // ========================================

    describe('updateService', () => {
        beforeEach(() => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
        })

        it('refuses a write when the project is archived', async () => {
            access.assertProjectAccess = vi.fn(() =>
                Effect.succeed({
                    id: 'proj-1',
                    ownerId: 'user-1',
                    archivedAt: '2026-01-01T00:00:00.000Z',
                })
            )

            await expect(
                run(service.updateService('svc-1', { name: 'api-2' }, 'user-1'))
            ).rejects.toBeInstanceOf(ProjectArchived)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('rejects making a service its own parent', async () => {
            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { parentId: 'svc-1' },
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('rejects moving a service under its own descendant', async () => {
            // The candidate's materialized ancestor chain contains svc-1.
            store.findById = vi.fn((id: string) =>
                Effect.succeed(mockService({ id }))
            )
            store.findAncestors = vi.fn(() =>
                Effect.succeed([mockService({ id: 'svc-1' })])
            )

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { parentId: 'svc-child' },
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('replaces and clears the pod lists without touching other config', async () => {
            const sidecars = [
                {
                    name: 'redis-exporter',
                    image: 'oliver006/redis_exporter:v1.62.0',
                },
            ]
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({
                        builderId: 'compose',
                        sidecars: [{ name: 'old', image: 'old:1' }],
                        configFiles: [
                            {
                                name: 'a.conf',
                                target: '/etc/a.conf',
                                content: 'a\n',
                            },
                        ],
                    })
                )
            )

            await run(
                service.updateService(
                    'svc-1',
                    { sidecars, configFiles: null },
                    'user-1'
                )
            )

            expect(store.update).toHaveBeenCalledWith(
                'svc-1',
                { sidecars, configFiles: null },
                'user-1'
            )
        })

        it('forwards the file overlays to the service store (FEAT-046)', async () => {
            const patches = [
                { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
                { path: 'nginx.conf', content: 'server {}\n' },
            ]
            store.findById = vi.fn(() => Effect.succeed(mockService()))

            await run(service.updateService('svc-1', { patches }, 'user-1'))

            expect(store.update).toHaveBeenCalledWith(
                'svc-1',
                { patches },
                'user-1'
            )
        })

        it('refuses an invalid overlay path on update (FEAT-046)', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { patches: [{ path: '../escape', content: 'x' }] },
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('refuses clearing the runner while a pod is stored', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({
                        builderId: 'compose',
                        sidecars: [{ name: 'sidecar', image: 'x:1' }],
                    })
                )
            )

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { builderId: 'manual' },
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('fails with ResourceNotFound when the update matched nothing', async () => {
            store.update = vi.fn(() => Effect.succeed(null))

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { name: 'renamed' },
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ResourceNotFound)
        })

        /** PROJ-049: a rename may not take another service's name. */
        it('refuses a rename to a name another service owns', async () => {
            store.findByNameInProject = vi.fn(() => Effect.succeed('svc-other'))

            await expect(
                run(service.updateService('svc-1', { name: 'taken' }, 'user-1'))
            ).rejects.toBeInstanceOf(ProjectConflict)

            expect(store.findByNameInProject).toHaveBeenCalledWith(
                'proj-1',
                'taken'
            )
            expect(store.update).not.toHaveBeenCalled()
        })

        it('allows a rename when the only match is the service itself', async () => {
            store.findByNameInProject = vi.fn(() => Effect.succeed('svc-1'))

            await run(
                service.updateService(
                    'svc-1',
                    { name: 'api-renamed' },
                    'user-1'
                )
            )

            expect(store.update).toHaveBeenCalled()
        })
    })

    // ========================================
    // listChildren
    // ========================================

    describe('listChildren', () => {
        it("gives each child the parent's effective config", async () => {
            const parent = mockService({
                environmentVariables: { SHARED: 'yes' },
                port: 3000,
            })
            store.findById = vi.fn(() => Effect.succeed(parent))
            store.listChildren = vi.fn(() =>
                Effect.succeed([
                    mockService({ id: 'svc-2', parentId: 'svc-1', port: null }),
                ])
            )

            const result = await run(service.listChildren('svc-1', 'user-1'))

            expect(result.children[0]?.effectiveConfig.port).toBe(3000)
            expect(
                result.children[0]?.effectiveConfig.environmentVariables
            ).toEqual({ SHARED: 'yes' })
        })
    })

    // ========================================
    // deleteService / toggleActive
    // ========================================

    describe('deleteService', () => {
        it('deletes and emits serviceDeleted', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))

            await run(service.deleteService('svc-1', 'user-1'))

            expect(store.delete).toHaveBeenCalledWith('svc-1')
            expect(events.emitEffect).toHaveBeenCalledWith(
                'serviceDeleted',
                { serviceId: 'svc-1' },
                expect.objectContaining({ projectId: 'proj-1' })
            )
        })

        /** D05 §g: one feed row per row the cascade deletes, root included. */
        it('records exactly one service_deleted activity row per deleted service', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({
                    ...mockService(),
                    children: [
                        {
                            ...mockService({
                                id: 'svc-child',
                                name: 'worker',
                                parentId: 'svc-1',
                            }),
                            children: [],
                        },
                    ],
                })
            )

            await run(service.deleteService('svc-1', 'user-1'))

            expect(recorder.record).toHaveBeenCalledTimes(2)
            expect(recorder.record).toHaveBeenCalledWith({
                projectId: 'proj-1',
                actorId: 'user-1',
                actorKind: 'user',
                kind: 'service_deleted',
                resourceKind: 'service',
                resourceId: 'svc-1',
                resourceLabel: 'api',
                href: '/services/svc-1',
            })
            expect(recorder.record).toHaveBeenCalledWith({
                projectId: 'proj-1',
                actorId: 'user-1',
                actorKind: 'user',
                kind: 'service_deleted',
                resourceKind: 'service',
                resourceId: 'svc-child',
                resourceLabel: 'worker',
                href: '/services/svc-child',
            })
        })
    })

    describe('toggleActive', () => {
        it('fails with ResourceNotFound when the row disappeared', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.toggleActive = vi.fn(() => Effect.succeed(null))

            await expect(
                run(service.toggleActive('svc-1', false, 'user-1'))
            ).rejects.toBeInstanceOf(ResourceNotFound)
        })
    })

    // ========================================
    // Dependencies
    // ========================================

    describe('addDependency', () => {
        beforeEach(() => {
            store.findById = vi.fn((id: string) =>
                Effect.succeed(mockService({ id }))
            )
        })

        it('rejects a self dependency', async () => {
            await expect(
                run(
                    service.addDependency(
                        'svc-1',
                        'svc-1',
                        true,
                        defaultServiceDependencyTargetConfig,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.addDependency).not.toHaveBeenCalled()
        })

        it('rejects a duplicate edge', async () => {
            store.dependencyExists = vi.fn(() => Effect.succeed(true))

            await expect(
                run(
                    service.addDependency(
                        'svc-1',
                        'svc-2',
                        true,
                        defaultServiceDependencyTargetConfig,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(store.addDependency).not.toHaveBeenCalled()
        })

        it('creates the edge and emits serviceDependencyAdded', async () => {
            const created = await run(
                service.addDependency(
                    'svc-1',
                    'svc-2',
                    true,
                    defaultServiceDependencyTargetConfig,
                    'user-1'
                )
            )

            expect(store.addDependency).toHaveBeenCalledWith(
                'svc-1',
                'svc-2',
                true,
                defaultServiceDependencyTargetConfig
            )
            expect(events.emitEffect).toHaveBeenCalledWith(
                'serviceDependencyAdded',
                { serviceId: 'svc-1' },
                expect.objectContaining({
                    dependsOnServiceId: 'svc-2',
                    isRequired: true,
                })
            )
            expect(created.id).toBe('dep-1')
        })
    })

    describe('getDependencies', () => {
        it('returns the edges plus the sub-service tree', async () => {
            store.findById = vi.fn((id: string) =>
                Effect.succeed(mockService({ id }))
            )
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([edge('svc-1', 'svc-2')])
            )
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({
                    ...mockService(),
                    children: [
                        {
                            ...mockService({
                                id: 'svc-3',
                                name: 'worker',
                                parentId: 'svc-1',
                            }),
                            children: [],
                        },
                    ],
                })
            )

            const result = await run(service.getDependencies('svc-1', 'user-1'))

            expect(result.dependencies[0]).toMatchObject({
                id: 'dep-svc-1-svc-2',
                serviceId: 'svc-1',
                dependsOnServiceId: 'svc-2',
                dependsOnService: {
                    id: 'svc-2',
                    name: 'svc-2-name',
                    type: 'application',
                },
            })
            expect(result.subServices).toEqual([
                expect.objectContaining({
                    serviceId: 'svc-3',
                    serviceName: 'worker',
                }),
            ])
        })
    })

    // ========================================
    // resolvePreviewTopology
    // ========================================

    describe('resolvePreviewTopology', () => {
        it('checks access then delegates to the topology service', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))

            const result = await run(
                service.resolvePreviewTopology('svc-1', 'user-1', {
                    environment: 'preview',
                })
            )

            expect(topology.resolve).toHaveBeenCalledWith('svc-1', {
                environment: 'preview',
            })
            expect(result.environment).toBe('preview')
        })
    })

    // ========================================
    // PROJ-091 / PROJ-164: resolved graph, gating, deletion impact
    // ========================================

    const edge = (
        serviceId: string,
        dependsOnServiceId: string,
        overrides: {
            isRequired?: boolean
            mode?: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            dependsOnIsActive?: boolean
        } = {}
    ) => ({
        id: `dep-${serviceId}-${dependsOnServiceId}`,
        serviceId,
        serviceName: `${serviceId}-name`,
        dependsOnServiceId,
        dependsOnName: `${dependsOnServiceId}-name`,
        dependsOnType: 'application',
        isRequired: overrides.isRequired ?? true,
        dependsOnIsActive: overrides.dependsOnIsActive ?? true,
        targetConfig: {
            ...defaultServiceDependencyTargetConfig,
            mode: overrides.mode ?? 'shared',
        },
        createdAt: now,
    })

    describe('getDependencyGraph', () => {
        it('orders required targets dependency-first and reports concurrency waves', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([
                    edge('svc-1', 'svc-2', { isRequired: true }),
                    edge('svc-2', 'svc-3', { isRequired: true }),
                ])
            )

            const graph = await run(
                service.getDependencyGraph('svc-1', 'user-1')
            )

            expect(graph.order).toEqual(['svc-3', 'svc-2', 'svc-1'])
            expect(graph.waves).toEqual([['svc-3'], ['svc-2'], ['svc-1']])
            expect(graph.requiredServiceIds).toEqual(['svc-2', 'svc-3'])
            expect(graph.inactiveRequiredServiceIds).toEqual([])
        })

        it('reuses a staging target instead of ordering it as deployed', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([
                    edge('svc-1', 'svc-2', { isRequired: true }),
                    edge('svc-1', 'svc-3', {
                        isRequired: true,
                        mode: 'staging',
                    }),
                ])
            )

            const graph = await run(
                service.getDependencyGraph('svc-1', 'user-1')
            )

            expect(graph.order).toEqual(['svc-2', 'svc-1'])
            expect(graph.reusedServiceIds).toEqual(['svc-3'])
            expect(graph.requiredServiceIds).toEqual(['svc-2'])
            expect(
                graph.edges.find((e) => e.dependsOnServiceId === 'svc-3')
            ).toEqual(expect.objectContaining({ disposition: 'reuse' }))
        })

        it('gates on a required shared target that is inactive', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([
                    edge('svc-1', 'svc-2', { dependsOnIsActive: false }),
                ])
            )

            const graph = await run(
                service.getDependencyGraph('svc-1', 'user-1')
            )
            expect(graph.inactiveRequiredServiceIds).toEqual(['svc-2'])
        })
    })

    describe('deleteService required-dependency gating', () => {
        it('refuses to delete a required dependency of another service', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([edge('svc-9', 'svc-1', { isRequired: true })])
            )

            await expect(
                run(service.deleteService('svc-1', 'user-1'))
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(store.delete).not.toHaveBeenCalled()
        })

        it('allows the delete when only optional dependents point at it', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([edge('svc-9', 'svc-1', { isRequired: false })])
            )

            await run(service.deleteService('svc-1', 'user-1'))
            expect(store.delete).toHaveBeenCalledWith('svc-1')
        })

        it('treats a required child -> parent edge as part of the same delete', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({
                    ...mockService(),
                    children: [
                        {
                            ...mockService({
                                id: 'svc-child',
                                name: 'worker',
                                parentId: 'svc-1',
                            }),
                            children: [],
                        },
                    ],
                })
            )
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([
                    edge('svc-child', 'svc-1', { isRequired: true }),
                ])
            )

            await run(service.deleteService('svc-1', 'user-1'))

            expect(store.delete).toHaveBeenCalledWith('svc-1')
            expect(events.emitEffect).toHaveBeenCalledWith(
                'serviceDeleted',
                { serviceId: 'svc-child' },
                expect.objectContaining({ projectId: 'proj-1' })
            )
        })
    })

    // ========================================
    // D05 §g: activity recording is best-effort; replay records nothing
    // ========================================

    describe('activity recording failures and replay (D05 §g)', () => {
        const warningLogger = (warnings: string[]) =>
            Logger.make<unknown, undefined>(({ logLevel, message }) => {
                if (logLevel !== 'Warn') return
                const parts = Array.isArray(message) ? message : [message]
                warnings.push(parts.map(String).join(' '))
            })

        const runWithWarnings = <A, E, R>(
            effect: Effect.Effect<A, E, R>,
            warnings: string[]
        ) =>
            run<A, E>(
                effect.pipe(
                    Effect.provide(Logger.layer([warningLogger(warnings)]))
                ) as unknown as Effect.Effect<A, E, Deps>
            )

        it('still resolves create when the recorder fails, and warns with kind + project', async () => {
            recorder.record = vi.fn(() =>
                Effect.fail(new Error('activity store unavailable'))
            )
            const warnings: string[] = []

            const created = await runWithWarnings(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                ),
                warnings
            )

            expect(created.id).toBe('svc-1')
            expect(recorder.record).toHaveBeenCalledTimes(1)
            expect(
                warnings.some(
                    (w) => w.includes('service_created') && w.includes('proj-1')
                )
            ).toBe(true)
        })

        it('still resolves delete when the recorder fails, and warns with kind + project', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            recorder.record = vi.fn(() =>
                Effect.fail(new Error('activity store unavailable'))
            )
            const warnings: string[] = []

            await runWithWarnings(
                service.deleteService('svc-1', 'user-1'),
                warnings
            )

            expect(store.delete).toHaveBeenCalledWith('svc-1')
            expect(recorder.record).toHaveBeenCalledTimes(1)
            expect(
                warnings.some(
                    (w) => w.includes('service_deleted') && w.includes('proj-1')
                )
            ).toBe(true)
        })

        it('records nothing on the replay path', async () => {
            store.list = vi.fn(() =>
                Effect.succeed({ data: [mockService()], meta: {} })
            )

            const collected = await run(
                Effect.gen(function* () {
                    const stream = yield* service.streamQueryEvents({
                        replay: true,
                        replayLimit: 10,
                    })
                    return yield* Stream.runCollect(stream)
                })
            )
            const replayed = Array.from(collected) as unknown as {
                type: string
                replayed: boolean
            }[]
            expect(
                replayed.some(
                    (event) => event.type === 'serviceCreated' && event.replayed
                )
            ).toBe(true)
            expect(recorder.record).not.toHaveBeenCalled()
        })
    })

    describe('getDeletionImpact', () => {
        it('lists dependents, children and stable volume names', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({
                        builderConfig: {
                            strategy: 'rolling',
                            startCommand: '',
                            args: [],
                            ports: [],
                            volumeMounts: ['/data'],
                            secretRefs: [],
                            networkMode: 'bridge',
                            gracefulShutdownSeconds: 30,
                        },
                    })
                )
            )
            store.listChildren = vi.fn(() =>
                Effect.succeed([
                    mockService({ id: 'svc-child', name: 'worker' }),
                ])
            )
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([edge('svc-9', 'svc-1', { isRequired: true })])
            )
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({
                    ...mockService(),
                    children: [
                        {
                            ...mockService({
                                id: 'svc-child',
                                name: 'worker',
                                parentId: 'svc-1',
                            }),
                            children: [],
                        },
                    ],
                })
            )

            const impact = await run(
                service.getDeletionImpact('svc-1', 'user-1')
            )

            expect(impact.children).toEqual([
                { id: 'svc-child', name: 'worker' },
            ])
            expect(impact.requiredDependents).toEqual(['svc-9'])
            expect(impact.volumes).toEqual([
                {
                    name: 'deployer_svc1_data',
                    mountPath: '/data',
                    source: null,
                    type: 'volume',
                    readOnly: false,
                    shareWithPreviews: false,
                    deletable: true,
                },
            ])
        })

        it('reports typed storage (nfs) from the config, which teardown keeps', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(
                    mockService({
                        builderConfig: {
                            strategy: 'rolling',
                            startCommand: '',
                            args: [],
                            ports: [],
                            volumeMounts: [],
                            volumes: [
                                {
                                    mountPath: '/data',
                                    type: 'nfs',
                                    source: 'nas.local:/export',
                                },
                            ],
                            secretRefs: [],
                            networkMode: 'bridge',
                            gracefulShutdownSeconds: 30,
                        },
                    })
                )
            )
            store.listDependencyEdges = vi.fn(() => Effect.succeed([]))
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({ ...mockService(), children: [] })
            )

            const impact = await run(
                service.getDeletionImpact('svc-1', 'user-1')
            )

            expect(impact.volumes).toEqual([
                {
                    name: 'nas.local:/export',
                    mountPath: '/data',
                    source: 'nas.local:/export',
                    type: 'nfs',
                    readOnly: false,
                    shareWithPreviews: false,
                    deletable: false,
                },
            ])
        })

        it('does not report a child -> parent edge as a dependent', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.listDependencyEdges = vi.fn(() =>
                Effect.succeed([
                    edge('svc-child', 'svc-1', { isRequired: true }),
                ])
            )
            store.findWithSubtree = vi.fn(() =>
                Effect.succeed({
                    ...mockService(),
                    children: [
                        {
                            ...mockService({
                                id: 'svc-child',
                                name: 'worker',
                                parentId: 'svc-1',
                            }),
                            children: [],
                        },
                    ],
                })
            )

            const impact = await run(
                service.getDeletionImpact('svc-1', 'user-1')
            )
            expect(impact.dependents).toEqual([])
            expect(impact.requiredDependents).toEqual([])
        })
    })

    // ========================================
    // PROJ-040: typed config writes
    // ========================================

    describe('typed service config', () => {
        it('rejects a providerConfig that does not match the provider', async () => {
            store.create = vi.fn(() => Effect.succeed(mockService()))

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'container-registry',
                            providerConfig: { unknownField: true },
                            builderId: 'manual',
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('rejects a builderConfig that does not match the builder', async () => {
            store.findById = vi.fn(() =>
                Effect.succeed(mockService({ builderId: 'compose' }))
            )

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        { builderConfig: { strategy: 'rolling' } } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })

        it('rejects duplicate process names on create (PROJ-048)', async () => {
            store.create = vi.fn(() => Effect.succeed(mockService()))

            await expect(
                run(
                    service.createService(
                        {
                            projectId: 'proj-1',
                            name: 'api',
                            type: 'application',
                            providerId: 'github',
                            builderId: 'manual',
                            processes: [
                                { name: 'web', role: 'web', replicas: 1 },
                                { name: 'web', role: 'worker', replicas: 1 },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.create).not.toHaveBeenCalled()
        })

        it('rejects an update that leaves two primary processes (PROJ-048)', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))

            await expect(
                run(
                    service.updateService(
                        'svc-1',
                        {
                            processes: [
                                { name: 'web', role: 'web', replicas: 1 },
                                { name: 'api', role: 'web', replicas: 1 },
                            ],
                        } as never,
                        'user-1'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(store.update).not.toHaveBeenCalled()
        })
    })

    describe('replicas and restart policy (PROJ-042/043)', () => {
        it('persists the replica count and restart policy the operator set', async () => {
            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                        replicas: 3,
                        restartPolicy: {
                            condition: 'on-failure',
                            maxAttempts: 5,
                        },
                    } as never,
                    'user-1'
                )
            )

            expect(store.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    replicas: 3,
                    restartPolicy: {
                        condition: 'on-failure',
                        maxAttempts: 5,
                    },
                }),
                'user-1'
            )
        })

        it('invents no replica count or restart policy when the request sets neither', async () => {
            await run(
                service.createService(
                    {
                        projectId: 'proj-1',
                        name: 'api',
                        type: 'application',
                        providerId: 'manual',
                        builderId: 'manual',
                    } as never,
                    'user-1'
                )
            )

            const payload = store.create.mock.calls[0]?.[0] as Record<
                string,
                unknown
            >
            expect(payload.replicas).toBeUndefined()
            expect(payload.restartPolicy).toBeUndefined()
        })

        it('forwards a new replica count on update', async () => {
            store.findById = vi.fn(() => Effect.succeed(mockService()))
            store.update = vi.fn(() =>
                Effect.succeed(mockService({ replicas: 2 }))
            )

            await run(service.updateService('svc-1', { replicas: 2 }, 'user-1'))

            expect(store.update).toHaveBeenCalledWith(
                'svc-1',
                expect.objectContaining({ replicas: 2 }),
                'user-1'
            )
        })
    })
})
