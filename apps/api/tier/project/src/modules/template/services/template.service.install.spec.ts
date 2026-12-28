import { Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClients } from '@deployer/shared/server'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { ProjectService } from '@/modules/project/services/project/project.service'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { ServiceService } from '@/modules/service/services/service/service.service'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../repositories/template.repository'
import { TemplateInstallCompensationFailed } from '../template.errors'

import { TemplateServiceImpl } from './template/template.service'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'
const installationId = '22222222-2222-4222-8222-222222222222'
const projectId = '33333333-3333-4333-8333-333333333333'
const serviceId = '44444444-4444-4444-8444-444444444444'
const environmentId = '55555555-5555-4555-8555-555555555555'
const databaseId = '66666666-6666-4666-8666-666666666666'

const databaseConfig = {
    engine: 'postgres' as const,
    image: 'postgres:16-alpine',
    port: 5432,
    volumePath: '/var/lib/postgresql/data',
    volumeSizeGb: 1,
    databaseName: 'app',
    username: 'app',
    healthcheckTest: [],
}

function template(
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
    return {
        id: templateId,
        key: 'postgres',
        name: 'PostgreSQL',
        description: null,
        kind: 'database',
        scope: 'global',
        version: '1.0.0',
        status: 'active',
        isSystem: true,
        metadata: null,
        config: databaseConfig,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

const installation = {
    id: installationId,
    templateId,
    templateKey: 'postgres',
    templateVersion: '1.0.0',
    projectId,
    environmentId,
    serviceId,
    deploymentId: null,
    name: 'postgres',
    status: 'installed' as const,
    metadata: null,
    createdAt: now,
    updatedAt: now,
}

type RuntimeClient = {
    create: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
    deletePlan: ReturnType<typeof vi.fn>
    delete: ReturnType<typeof vi.fn>
    trigger: ReturnType<typeof vi.fn>
}

function runtimeClient(overrides: Partial<RuntimeClient> = {}): RuntimeClient {
    return {
        create: vi.fn(() => Effect.succeed({ id: databaseId })),
        list: vi.fn(() =>
            Effect.succeed({
                data: [{ id: databaseId, serviceId }],
                meta: {},
            })
        ),
        deletePlan: vi.fn(() =>
            Effect.succeed({ confirmationToken: 'delete-token' })
        ),
        delete: vi.fn(() => Effect.succeed({ success: true })),
        trigger: vi.fn(() =>
            Effect.succeed({
                deploymentId: '77777777-7777-4777-8777-777777777777',
            })
        ),
        ...overrides,
    }
}

function harness(
    options: {
        runtime?: RuntimeClient
        store?: Record<string, ReturnType<typeof vi.fn>>
        projects?: Record<string, ReturnType<typeof vi.fn>>
        services?: Record<string, ReturnType<typeof vi.fn>>
        serviceService?: Record<string, ReturnType<typeof vi.fn>>
        access?: Record<string, ReturnType<typeof vi.fn>>
        projectService?: Record<string, ReturnType<typeof vi.fn>>
    } = {}
) {
    const store = {
        findById: vi.fn(() => Effect.succeed(template())),
        findByKeyAndVersion: vi.fn(() => Effect.succeed(null)),
        findInstallationByIdempotencyKey: vi.fn(() => Effect.succeed(null)),
        createInstallation: vi.fn(() => Effect.succeed(installation)),
        deleteInstallation: vi.fn(() => Effect.void),
        markInstallationFailed: vi.fn(() =>
            Effect.succeed({ ...installation, status: 'failed' })
        ),
        markInstallationDeployment: vi.fn(() => Effect.succeed(installation)),
        ...options.store,
    }
    const projects = {
        findById: vi.fn(() => Effect.succeed({ id: projectId })),
        findEnvironmentsByProject: vi.fn(() => Effect.succeed([])),
        createEnvironment: vi.fn(() =>
            Effect.succeed({ id: environmentId, name: 'production' })
        ),
        upsertServiceEnvironmentLink: vi.fn(() => Effect.void),
        delete: vi.fn(() => Effect.void),
        ...options.projects,
    }
    const services = {
        delete: vi.fn(() => Effect.void),
        ...options.services,
    }
    const serviceService = {
        createService: vi.fn((_input: unknown, _createdBy: string) =>
            Effect.succeed({ id: serviceId })
        ),
        ...options.serviceService,
    }
    const access = {
        assertProjectAccess: vi.fn(() => Effect.void),
        ...options.access,
    }
    const projectService = {
        createProject: vi.fn(() => Effect.succeed({ id: projectId })),
        ...options.projectService,
    }
    const runtime = options.runtime ?? runtimeClient()
    const clients = {
        bindEffectWithHeaders: vi.fn(() => runtime),
    }
    const database = {
        db: {
            transaction: <A, E, R>(
                run: (tx: unknown) => Effect.Effect<A, E, R>
            ) => run({}),
        },
    }

    const provide = <A, E>(
        effect: Effect.Effect<A, E, any>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(TemplateStore, store as never),
            Effect.provideService(ProjectStore, projects as never),
            Effect.provideService(ServiceStore, services as never),
            Effect.provideService(ServiceService, serviceService as never),
            Effect.provideService(ProjectAccessService, access as never),
            Effect.provideService(ProjectService, projectService as never),
            Effect.provideService(ServiceClients, clients as never),
            Effect.provideService(DatabasePort, database as never),
            Effect.provideService(HttpRequest, {
                headers: new Headers(),
            } as never)
        ) as Effect.Effect<A, E>

    return {
        store,
        projects,
        services,
        serviceService,
        access,
        projectService,
        runtime,
        clients,
        run: <A, E>(effect: Effect.Effect<A, E, any>) =>
            Effect.runPromise(provide(effect)),
        provide,
    }
}

const installInput = {
    templateId,
    environment: 'production' as const,
    deploy: false,
    env: {},
}

describe('TemplateService install peers', () => {
    beforeEach(() => vi.clearAllMocks())

    it('times out a slow create, deletes the database, then the listing rows', async () => {
        const runtime = runtimeClient({
            create: vi.fn(() => Effect.never),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(0, 0)

        await expect(
            h.run(service.install(installInput, 'user-1'))
        ).rejects.toBeInstanceOf(ProjectInvalid)

        expect(runtime.list).toHaveBeenCalled()
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: databaseId },
            body: { confirmationToken: 'delete-token', keepVolume: true },
        })
        // Runtime first, rows second.
        const order = [
            runtime.delete.mock.invocationCallOrder[0],
            h.services.delete.mock.invocationCallOrder[0],
            h.store.deleteInstallation.mock.invocationCallOrder[0],
        ]
        expect(order[0]).toBeLessThan(order[1] ?? Number.POSITIVE_INFINITY)
        expect(h.services.delete).toHaveBeenCalledWith(serviceId)
        expect(h.store.deleteInstallation).toHaveBeenCalledWith(installationId)
        expect(h.projects.delete).toHaveBeenCalledWith(projectId)
    })

    it('compensates a failed create with the runtime delete before removing rows', async () => {
        const runtime = runtimeClient({
            create: vi.fn(() => Effect.fail(new Error('provision failed'))),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(100, 100)

        await expect(
            h.run(service.install(installInput, 'user-1'))
        ).rejects.toBeInstanceOf(ProjectInvalid)

        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: databaseId },
            body: { confirmationToken: 'delete-token', keepVolume: true },
        })
        expect(h.store.deleteInstallation).toHaveBeenCalledWith(installationId)
        expect(h.projects.delete).toHaveBeenCalledWith(projectId)
    })

    it('compensates an interrupted install and never leaves the database behind', async () => {
        let signalStarted!: () => void
        const started = new Promise<void>((resolve) => {
            signalStarted = resolve
        })
        const runtime = runtimeClient({
            create: vi.fn(() =>
                Effect.suspend(() => {
                    signalStarted()
                    return Effect.never
                })
            ),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(60_000, 60_000)

        const fiber = Effect.runFork(
            h.provide(service.install(installInput, 'user-1'))
        )
        await started
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: databaseId },
            body: { confirmationToken: 'delete-token', keepVolume: true },
        })
        expect(h.services.delete).toHaveBeenCalledWith(serviceId)
        expect(h.store.deleteInstallation).toHaveBeenCalledWith(installationId)
    })

    it('keeps the rows and names the database when the compensation delete fails', async () => {
        const runtime = runtimeClient({
            create: vi.fn(() => Effect.fail(new Error('provision failed'))),
            delete: vi.fn(() => Effect.fail(new Error('delete failed'))),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(100, 100)

        const error = await h
            .run(service.install(installInput, 'user-1'))
            .then(() => null)
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(TemplateInstallCompensationFailed)
        expect((error as TemplateInstallCompensationFailed).databaseId).toBe(
            databaseId
        )
        // Rows are the evidence the database may still exist; they are kept.
        expect(h.services.delete).not.toHaveBeenCalled()
        expect(h.store.deleteInstallation).not.toHaveBeenCalled()
        expect(h.store.markInstallationFailed).toHaveBeenCalledWith(
            installationId,
            expect.objectContaining({
                stage: 'managed-database-delete',
                databaseId,
            })
        )
    })

    it('treats a delete of an already-gone database as compensated', async () => {
        const notFound = Object.assign(new Error('not found'), {
            code: 'NOT_FOUND',
        })
        const runtime = runtimeClient({
            create: vi.fn(() => Effect.fail(new Error('provision failed'))),
            delete: vi.fn(() => Effect.fail(notFound)),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(100, 100)

        await expect(
            h.run(service.install(installInput, 'user-1'))
        ).rejects.toBeInstanceOf(ProjectInvalid)

        expect(h.store.markInstallationFailed).not.toHaveBeenCalled()
        expect(h.services.delete).toHaveBeenCalledWith(serviceId)
    })

    it('returns the first installation for a retried idempotency key', async () => {
        const h = harness({
            store: {
                findInstallationByIdempotencyKey: vi.fn(() =>
                    Effect.succeed(installation)
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const result = await h.run(
            service.install(
                { ...installInput, idempotencyKey: 'install-attempt-1' },
                'user-1'
            )
        )

        expect(result).toEqual(installation)
        expect(h.store.findInstallationByIdempotencyKey).toHaveBeenCalledWith(
            'install-attempt-1'
        )
        expect(h.serviceService.createService).not.toHaveBeenCalled()
        expect(h.runtime.create).not.toHaveBeenCalled()
        expect(h.access.assertProjectAccess).toHaveBeenCalledWith(
            projectId,
            'user-1',
            ['owner', 'maintainer']
        )
    })

    it('records a fresh attempt key on the installation it creates', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()

        await h.run(
            service.install(
                { ...installInput, idempotencyKey: 'install-attempt-2' },
                'user-1'
            )
        )

        expect(h.store.createInstallation).toHaveBeenCalledWith(
            expect.objectContaining({
                install: expect.objectContaining({
                    idempotencyKey: 'install-attempt-2',
                }),
            })
        )
    })

    it('reports a failed attempt precisely instead of returning a stale success', async () => {
        const h = harness({
            store: {
                findInstallationByIdempotencyKey: vi.fn(() =>
                    Effect.succeed({
                        ...installation,
                        status: 'failed' as const,
                        metadata: {
                            installFailure: {
                                stage: 'managed-database-delete',
                                databaseId,
                                message:
                                    'The managed database could not be removed',
                            },
                        },
                    })
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const error = await h
            .run(
                service.install(
                    { ...installInput, idempotencyKey: 'install-attempt-1' },
                    'user-1'
                )
            )
            .then(() => null)
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(TemplateInstallCompensationFailed)
        expect((error as TemplateInstallCompensationFailed).databaseId).toBe(
            databaseId
        )
    })

    it('refuses a reused key pointed at another project', async () => {
        const h = harness({
            store: {
                findInstallationByIdempotencyKey: vi.fn(() =>
                    Effect.succeed(installation)
                ),
            },
        })
        const service = new TemplateServiceImpl()

        await expect(
            h.run(
                service.install(
                    {
                        ...installInput,
                        projectId: '88888888-8888-4888-8888-888888888888',
                        idempotencyKey: 'install-attempt-1',
                    },
                    'user-1'
                )
            )
        ).rejects.toBeInstanceOf(ProjectConflict)
    })

    it('passes the service row as the runtime key and installs an unknown-facts template', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(
                        template({
                            kind: 'app',
                            config: {
                                image: 'example/app:1',
                                command: [],
                                args: [],
                                env: {},
                                generatedSecrets: {},
                                mounts: [],
                                // Caller facts are no longer part of install; a
                                // declared requirement stays `unknown`, not a pass
                                // and not a caller-controlled refusal.
                                requires: {
                                    architectures: ['amd64'],
                                    engineVersions: [],
                                    images: [],
                                    operatingSystems: [],
                                },
                            },
                        })
                    )
                ),
                createInstallation: vi.fn(() =>
                    Effect.succeed({ ...installation, templateKey: 'n8n' })
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const result = await h.run(service.install(installInput, 'user-1'))

        expect(result.id).toBe(installationId)
        expect(h.serviceService.createService).toHaveBeenCalledTimes(1)
        expect(h.runtime.create).not.toHaveBeenCalled()
    })

    it('creates the managed database with the service id (the runtime key)', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()

        const result = await h.run(service.install(installInput, 'user-1'))

        expect(result).toEqual(installation)
        expect(h.runtime.create).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId,
                serviceId,
                engine: 'postgres',
            })
        )
    })

    it('resolves a selected version by key and records it on the install', async () => {
        const versionTemplateId = '99999999-9999-4999-8999-999999999999'
        const selectedVersion = template({
            id: versionTemplateId,
            version: '1.1.0',
            metadata: {
                versionInfo: {
                    releasedAt: '2026-04-01T00:00:00.000Z',
                    changelog: null,
                    breaking: false,
                    deprecated: false,
                    installable: true,
                },
            },
        })
        const h = harness({
            store: {
                findByKeyAndVersion: vi.fn(() =>
                    Effect.succeed(selectedVersion)
                ),
            },
        })
        const service = new TemplateServiceImpl()

        await h.run(
            service.install({ ...installInput, version: '1.1.0' }, 'user-1')
        )

        expect(h.store.findByKeyAndVersion).toHaveBeenCalledWith(
            'postgres',
            '1.1.0'
        )
        expect(h.store.createInstallation).toHaveBeenCalledWith(
            expect.objectContaining({ template: selectedVersion })
        )
        expect(h.runtime.create).toHaveBeenCalledWith(
            expect.objectContaining({ serviceId })
        )
    })

    it('refuses a version that does not exist for the key', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()

        await expect(
            h.run(
                service.install({ ...installInput, version: '9.9.9' }, 'user-1')
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
        expect(h.store.createInstallation).not.toHaveBeenCalled()
    })

    it('refuses a version whose descriptor is not installable', async () => {
        const legacy = template({
            id: '99999999-9999-4999-8999-999999999999',
            version: '1.0.0',
            metadata: {
                versionInfo: {
                    releasedAt: '2025-11-01T00:00:00.000Z',
                    changelog: null,
                    breaking: false,
                    deprecated: true,
                    installable: false,
                },
            },
        })
        const h = harness({
            store: {
                findByKeyAndVersion: vi.fn(() => Effect.succeed(legacy)),
            },
        })
        const service = new TemplateServiceImpl()

        await expect(
            h.run(
                service.install({ ...installInput, version: '1.0.0' }, 'user-1')
            )
        ).rejects.toBeInstanceOf(ProjectInvalid)
        expect(h.store.createInstallation).not.toHaveBeenCalled()
    })

    it('merges template defaults, operator overrides and generated secrets', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(
                        template({
                            kind: 'app',
                            key: 'n8n',
                            config: {
                                image: 'n8nio/n8n:1.0',
                                port: 5678,
                                command: [],
                                args: [],
                                env: {
                                    N8N_DIAGNOSTICS_ENABLED: 'false',
                                    KEEP_DEFAULT: 'yes',
                                },
                                generatedSecrets: {
                                    N8N_ENCRYPTION_KEY: 'hex32',
                                },
                                mounts: [],
                            },
                        })
                    )
                ),
            },
        })
        const service = new TemplateServiceImpl()

        await h.run(
            service.install(
                {
                    ...installInput,
                    env: {
                        N8N_DIAGNOSTICS_ENABLED: 'true',
                        OPERATOR_VALUE: 'set',
                    },
                },
                'user-1'
            )
        )

        const create = h.serviceService.createService.mock.calls[0]?.[0] as {
            environmentVariables: Record<string, string>
            secretEnvironmentVariables: string[]
        }
        expect(create.environmentVariables).toMatchObject({
            N8N_DIAGNOSTICS_ENABLED: 'true',
            KEEP_DEFAULT: 'yes',
            OPERATOR_VALUE: 'set',
        })
        expect(create.environmentVariables.N8N_ENCRYPTION_KEY).toEqual(
            expect.any(String)
        )
        expect(create.secretEnvironmentVariables).toEqual([
            'N8N_ENCRYPTION_KEY',
        ])
        // The install keeps the operator's keys, not their values.
        expect(h.store.createInstallation).toHaveBeenCalledWith(
            expect.objectContaining({
                install: expect.objectContaining({
                    env: {
                        N8N_DIAGNOSTICS_ENABLED: 'true',
                        OPERATOR_VALUE: 'set',
                    },
                }),
            })
        )
    })
})
