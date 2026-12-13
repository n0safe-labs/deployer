import { Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClient } from '@deployer/shared/server'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { ProjectService } from '@/modules/project/services/project/project.service'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { ServiceService } from '@/modules/service/services/service/service.service'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStore } from '../repositories/template.repository'
import {
    TemplateInstallCompensationFailed,
    TemplateParameterInvalid,
} from '../template.errors'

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
        create: vi.fn(() => Promise.resolve({ id: databaseId })),
        list: vi.fn(() =>
            Promise.resolve({
                data: [{ id: databaseId, serviceId }],
                meta: {},
            })
        ),
        // C08 compensation: a delete needs the one-shot plan token first.
        deletePlan: vi.fn(() =>
            Promise.resolve({ confirmationToken: 'plan-token' })
        ),
        delete: vi.fn(() => Promise.resolve({ success: true })),
        trigger: vi.fn(() =>
            Promise.resolve({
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
        findById: vi.fn((_id: string) => Effect.succeed(template())),
        findByKeyAndVersion: vi.fn(() => Effect.succeed(null)),
        findInstallationByIdempotencyKey: vi.fn(() => Effect.succeed(null)),
        createInstallation: vi.fn((_input: unknown) =>
            Effect.succeed(installation)
        ),
        deleteInstallation: vi.fn(() => Effect.void),
        markInstallationFailed: vi.fn(() =>
            Effect.succeed({ ...installation, status: 'failed' })
        ),
        markInstallationDeployment: vi.fn(() => Effect.succeed(installation)),
        ...options.store,
    }
    // D03: `version` is a required pin resolved by (key, version). Unless a
    // test overrides the lookup, the fake store resolves it against the same
    // single row `findById` returns — the honest one-row version of the real
    // (key, version) query. A version the row is not at resolves to null.
    if (options.store?.findByKeyAndVersion === undefined) {
        store.findByKeyAndVersion = vi.fn((key: string, version: string) =>
            Effect.flatMap(
                store.findById(templateId) as Effect.Effect<DeploymentTemplate>,
                (row) =>
                    Effect.succeed(
                        row.key === key && row.version === version ? row : null
                    )
            )
        ) as typeof store.findByKeyAndVersion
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
        clientForWithHeaders: vi.fn(() => runtime),
    }
    const projectDb = {
        transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
            effect,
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
            Effect.provideService(ServiceClient, clients as never),
            Effect.provideService(ProjectDb, projectDb as never),
            Effect.provideService(DatabasePort, { db: {} } as never),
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
    // D03: the pin is required; the harness template is at 1.0.0.
    version: '1.0.0',
    environment: 'production' as const,
    deploy: false,
    env: {},
}

describe('TemplateService install peers', () => {
    beforeEach(() => vi.clearAllMocks())

    it('times out a slow create, deletes the database, then the listing rows', async () => {
        const runtime = runtimeClient({
            create: vi.fn(() => new Promise<never>(() => undefined)),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(0, 0)

        await expect(
            h.run(service.install(installInput, 'user-1'))
        ).rejects.toBeInstanceOf(ProjectInvalid)

        expect(runtime.list).toHaveBeenCalled()
        expect(runtime.delete).toHaveBeenCalledWith(
            {
                params: { id: databaseId },
                body: { confirmationToken: 'plan-token', keepVolume: true },
            },
            expect.anything()
        )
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
            create: vi.fn(() => Promise.reject(new Error('provision failed'))),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(100, 100)

        await expect(
            h.run(service.install(installInput, 'user-1'))
        ).rejects.toBeInstanceOf(ProjectInvalid)

        expect(runtime.delete).toHaveBeenCalledWith(
            {
                params: { id: databaseId },
                body: { confirmationToken: 'plan-token', keepVolume: true },
            },
            expect.anything()
        )
        expect(h.store.deleteInstallation).toHaveBeenCalledWith(installationId)
        expect(h.projects.delete).toHaveBeenCalledWith(projectId)
    })

    it('compensates an interrupted install and never leaves the database behind', async () => {
        let signalStarted!: () => void
        const started = new Promise<void>((resolve) => {
            signalStarted = resolve
        })
        const runtime = runtimeClient({
            create: vi.fn(() => {
                signalStarted()
                return new Promise<never>(() => undefined)
            }),
        })
        const h = harness({ runtime })
        const service = new TemplateServiceImpl(60_000, 60_000)

        const fiber = Effect.runFork(
            h.provide(service.install(installInput, 'user-1'))
        )
        await started
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(runtime.delete).toHaveBeenCalledWith(
            {
                params: { id: databaseId },
                body: { confirmationToken: 'plan-token', keepVolume: true },
            },
            expect.anything()
        )
        expect(h.services.delete).toHaveBeenCalledWith(serviceId)
        expect(h.store.deleteInstallation).toHaveBeenCalledWith(installationId)
    })

    it('keeps the rows and names the database when the compensation delete fails', async () => {
        const runtime = runtimeClient({
            create: vi.fn(() => Promise.reject(new Error('provision failed'))),
            delete: vi.fn(() => Promise.reject(new Error('delete failed'))),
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
            create: vi.fn(() => Promise.reject(new Error('provision failed'))),
            delete: vi.fn(() => Promise.reject(notFound)),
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
            }),
            expect.anything()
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
            expect.objectContaining({ serviceId }),
            expect.anything()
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
                                    // D03: supplied values must be declared
                                    // parameters (unknown keys are refused),
                                    // so the operator override names a
                                    // template env entry like a form would.
                                    OPERATOR_VALUE: 'unset',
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

    // ── D03 marketplace parameters ──────────────────────────────────────────

    function appTemplateWithEnv(
        env: Record<string, string>,
        extra: Partial<DeploymentTemplate> = {}
    ): DeploymentTemplate {
        return template({
            kind: 'app',
            key: 'n8n',
            config: {
                image: 'n8nio/n8n:1.0',
                port: 5678,
                command: [],
                args: [],
                env,
                generatedSecrets: {},
                mounts: [],
            },
            ...extra,
        })
    }

    it('refuses a missing required parameter by name, before any project exists', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(appTemplateWithEnv({ API_URL: '' }))
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const error = await h
            .run(service.install(installInput, 'user-1'))
            .then(() => null)
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(TemplateParameterInvalid)
        const invalid = error as TemplateParameterInvalid
        expect(invalid.fields).toEqual([
            expect.objectContaining({ field: 'API_URL', code: 'required' }),
        ])
        expect(invalid.reason).toContain('API_URL')
        expect(invalid.publicMessage()).toContain('API_URL')
        expect(h.projectService.createProject).not.toHaveBeenCalled()
        expect(h.serviceService.createService).not.toHaveBeenCalled()
        expect(h.store.createInstallation).not.toHaveBeenCalled()
    })

    it('refuses a parameter value that fails its declared pattern, before any project exists', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(
                        appTemplateWithEnv(
                            { APP_NAME: 'n8n' },
                            {
                                metadata: {
                                    parameters: [
                                        {
                                            key: 'APP_NAME',
                                            label: 'Application name',
                                            type: 'string',
                                            required: false,
                                            secret: false,
                                            generated: false,
                                            defaultValue: 'n8n',
                                            helpText: null,
                                            placeholder: null,
                                            options: [],
                                            pattern: '^[a-z]+$',
                                            minLength: null,
                                            maxLength: null,
                                            minimum: null,
                                            maximum: null,
                                            group: 'environment',
                                        },
                                    ],
                                },
                            }
                        )
                    )
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const error = await h
            .run(
                service.install(
                    { ...installInput, parameters: { APP_NAME: 'ABC123' } },
                    'user-1'
                )
            )
            .then(() => null)
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(TemplateParameterInvalid)
        expect((error as TemplateParameterInvalid).fields).toEqual([
            expect.objectContaining({
                field: 'APP_NAME',
                code: 'pattern_mismatch',
            }),
        ])
        expect(h.projectService.createProject).not.toHaveBeenCalled()
        expect(h.store.createInstallation).not.toHaveBeenCalled()
    })

    it('refuses a caller-supplied generated secret value', async () => {
        const generated = template({
            kind: 'app',
            key: 'n8n',
            config: {
                image: 'n8nio/n8n:1.0',
                port: 5678,
                command: [],
                args: [],
                env: {},
                generatedSecrets: { GEN_KEY: 'hex32' },
                mounts: [],
            },
        })
        const h = harness({
            store: { findById: vi.fn(() => Effect.succeed(generated)) },
        })
        const service = new TemplateServiceImpl()

        const error = await h
            .run(
                service.install(
                    { ...installInput, parameters: { GEN_KEY: 'mine' } },
                    'user-1'
                )
            )
            .then(() => null)
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(TemplateParameterInvalid)
        expect((error as TemplateParameterInvalid).fields).toEqual([
            expect.objectContaining({
                field: 'GEN_KEY',
                code: 'secret_not_allowed',
            }),
        ])
        expect(h.projectService.createProject).not.toHaveBeenCalled()
    })

    it('records secret parameters redacted (null) in parameterOverrides, never their value', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(
                        appTemplateWithEnv({
                            PUBLIC_NAME: 'visible-default',
                            API_KEY: '',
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
                    parameters: {
                        API_KEY: 'super-secret-value',
                        PUBLIC_NAME: 'chosen',
                    },
                },
                'user-1'
            )
        )

        const create = h.serviceService.createService.mock.calls[0]?.[0] as {
            environmentVariables: Record<string, string>
        }
        // The live service env carries the secret…
        expect(create.environmentVariables.API_KEY).toBe('super-secret-value')
        expect(create.environmentVariables.PUBLIC_NAME).toBe('chosen')

        const recorded = h.store.createInstallation.mock.calls[0]?.[0] as {
            parameterOverrides?: Record<string, string | null>
        }
        expect(recorded.parameterOverrides).toEqual({
            PUBLIC_NAME: 'chosen',
            API_KEY: null,
        })
        expect(JSON.stringify(recorded.parameterOverrides)).not.toContain(
            'super-secret-value'
        )
    })
})
