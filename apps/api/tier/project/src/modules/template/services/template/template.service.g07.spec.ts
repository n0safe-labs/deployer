import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import type {
    DeploymentTemplate,
    TemplateInstallation,
} from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ProjectAccessDenied } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClient } from '@deployer/shared/server'

import { ResourceNotFound } from '@/modules/project/domain/project/project.errors'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { ServiceService } from '@/modules/service/services/service/service.service'

import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStore } from '../../repositories/template.repository'
import { TemplateDependencyUnavailable } from '../../template.errors'

import { TemplateServiceImpl } from './template.service'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'
const targetTemplateId = '99999999-9999-4999-8999-999999999999'
const installationId = '22222222-2222-4222-8222-222222222222'
const projectId = '33333333-3333-4333-8333-333333333333'
const serviceId = '44444444-4444-4444-8444-444444444444'
const deploymentId = '77777777-7777-4777-8777-777777777777'

const legacyAppConfig = {
    image: 'example/app:1',
    command: [],
    args: [],
    env: { PORT: '3000', DATA_DIR: '/data', SECRET_TOKEN: 'do-not-leak' },
    generatedSecrets: { GEN_KEY: 'hex32' as const },
    mounts: [],
}

function template(
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
    return {
        id: templateId,
        key: 'n8n',
        name: 'n8n',
        description: null,
        kind: 'app',
        scope: 'global',
        version: '1.0.0',
        status: 'active',
        isSystem: true,
        metadata: null,
        config: legacyAppConfig,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

const installation: TemplateInstallation = {
    id: installationId,
    templateId,
    templateKey: 'n8n',
    templateVersion: '1.0.0',
    projectId,
    environmentId: null,
    serviceId,
    deploymentId: null,
    name: 'n8n',
    status: 'installed',
    metadata: null,
    createdAt: now,
    updatedAt: now,
}

function harness(
    options: {
        store?: Record<string, ReturnType<typeof vi.fn>>
        services?: Record<string, ReturnType<typeof vi.fn>>
        serviceService?: Record<string, ReturnType<typeof vi.fn>>
        access?: Record<string, ReturnType<typeof vi.fn>>
        runtime?: Record<string, ReturnType<typeof vi.fn>>
    } = {}
) {
    const recorded: Record<string, unknown>[] = []
    const store = {
        findById: vi.fn((_id?: string) => Effect.succeed(template())),
        findByKeyAndVersion: vi.fn(
            (
                _key: string,
                _version: string
            ): Effect.Effect<DeploymentTemplate | null> => Effect.succeed(null)
        ),
        findInstallationById: vi.fn(() => Effect.succeed(installation)),
        recordVerification: vi.fn(
            (input: Record<string, unknown> & { status: string }) => {
                recorded.push(input)
                return Effect.succeed({
                    templateId: input.templateId,
                    key: input.key,
                    version: input.version,
                    status: input.status,
                    mode: input.mode,
                    deploymentId: input.deploymentId ?? null,
                    smokeServiceId: input.smokeServiceId ?? null,
                    dependency: input.dependency ?? null,
                    checkedAt: now.toISOString(),
                    checkedBy: input.checkedBy ?? null,
                    evidence: input.evidence,
                })
            }
        ),
        applyVersionMigration: vi.fn(
            (input: {
                nextVersion: string
                config: DeploymentTemplate['config']
            }) =>
                Effect.succeed({
                    template: template({
                        id: targetTemplateId,
                        version: input.nextVersion,
                        config: input.config,
                    }),
                    installationsUpdated: 1,
                })
        ),
        createRollout: vi.fn((input: Record<string, unknown>) =>
            Effect.succeed({
                id: '88888888-8888-4888-8888-888888888888',
                installationId: input.installationId,
                templateId: input.templateId,
                projectId: input.projectId,
                serviceId: input.serviceId,
                fromVersion: input.fromVersion,
                toVersion: input.toVersion,
                transformIds: input.transformIds,
                mode: input.mode,
                state: input.state,
                deploymentId: input.deploymentId ?? null,
                provenance: input.provenance,
                error: input.error ?? null,
                requestedBy: input.requestedBy,
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
                appliedAt: null,
            })
        ),
        updateRollout: vi.fn((id: string, updates: Record<string, unknown>) =>
            Effect.succeed({
                id,
                installationId,
                templateId: targetTemplateId,
                projectId,
                serviceId,
                fromVersion: '1.0.0',
                toVersion: '2.0.0',
                transformIds: ['app-port-env-1.0.0-to-1.1.0'],
                mode: 'apply-service',
                state: 'config-pending',
                deploymentId: null,
                provenance: {},
                error: null,
                requestedBy: 'user-1',
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
                appliedAt: null,
                ...updates,
            })
        ),
        listRollouts: vi.fn(() => Effect.succeed([])),
        ...options.store,
    }
    if (options.store?.findByKeyAndVersion === undefined) {
        store.findByKeyAndVersion = vi.fn((key: string, version: string) =>
            Effect.flatMap(store.findById(templateId), (row) =>
                Effect.succeed(
                    row.key === key && row.version === version ? row : null
                )
            )
        )
    }
    const services = {
        findById: vi.fn(() =>
            Effect.succeed({
                id: serviceId,
                projectId,
                environmentVariables: { EXISTING: 'keep' },
                secretEnvironmentVariables: [],
                providerConfig: { image: 'example/app:1' },
                builderConfig: { volumeMounts: [] },
                metadata: {},
            })
        ),
        ...options.services,
    }
    const serviceService = {
        updateService: vi.fn(() => Effect.succeed({ id: serviceId })),
        ...options.serviceService,
    }
    const access = {
        assertProjectAccess: vi.fn(() => Effect.void),
        ...options.access,
    }
    const runtime = {
        trigger: vi.fn(() =>
            Promise.resolve({
                deploymentId,
                status: 'queued',
                message: 'queued',
            })
        ),
        findById: vi.fn(() =>
            Promise.resolve({ id: deploymentId, status: 'success' })
        ),
        ...options.runtime,
    }
    const clients = { clientForWithHeaders: vi.fn(() => runtime) }
    const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(TemplateStore, store as unknown as never),
                Effect.provideService(ServiceStore, services as never),
                Effect.provideService(ServiceService, serviceService as never),
                Effect.provideService(ProjectAccessService, access as never),
                Effect.provideService(ServiceClient, clients as never),
                Effect.provideService(HttpRequest, {
                    headers: new Headers(),
                } as never),
                Effect.provideService(ProjectDb, {
                    transaction: (e: Effect.Effect<unknown>) => e,
                } as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            ) as Effect.Effect<A, E>
        )
    return {
        store,
        services,
        serviceService,
        access,
        runtime,
        recorded,
        run,
    }
}

describe('TemplateService deploy-smoke verification (G07-F5)', () => {
    beforeEach(() => vi.clearAllMocks())

    it('records a typed deployment-runner refusal when no target service is given', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()
        await expect(
            h.run(
                service.runVerification(templateId, '1.0.0', 'operator-1', {
                    mode: 'deploy-smoke',
                })
            )
        ).rejects.toMatchObject({
            dependency: 'deployment-runner',
        })
        expect(h.store.recordVerification).toHaveBeenCalledTimes(1)
        expect(h.recorded[0]).toMatchObject({
            status: 'refused',
            mode: 'deploy-smoke',
            dependency: 'deployment-runner',
            deploymentId: null,
        })
        expect(h.recorded[0]?.status).not.toBe('passed')
        expect(h.store.recordVerification).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'passed' })
        )
    })

    it('records deployment evidence and only passes after the real deployment succeeds', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()
        const record = await h.run(
            service.runVerification(templateId, '1.0.0', 'operator-1', {
                mode: 'deploy-smoke',
                serviceId,
                environment: 'staging',
            })
        )
        expect(record.status).toBe('passed')
        expect(record.mode).toBe('deploy-smoke')
        expect(record.deploymentId).toBe(deploymentId)
        expect(record.smokeServiceId).toBe(serviceId)
        expect(record.evidence).toMatchObject({
            mode: 'deploy-smoke',
            deploymentId,
            serviceId,
            deploymentStatus: 'success',
        })
        expect(h.runtime.trigger).toHaveBeenCalledWith(
            { serviceId, environment: 'staging' },
            expect.anything()
        )
        expect(h.runtime.findById).toHaveBeenCalled()
        expect(h.access.assertProjectAccess).toHaveBeenCalledWith(
            projectId,
            'operator-1',
            ['owner', 'maintainer', 'deployer']
        )
        expect(h.recorded[0]).toMatchObject({
            status: 'passed',
            mode: 'deploy-smoke',
            deploymentId,
            smokeServiceId: serviceId,
        })
    })

    it('records a failed run when the deployment ends failed (never passed)', async () => {
        const h = harness({
            runtime: {
                trigger: vi.fn(() =>
                    Promise.resolve({
                        deploymentId,
                        status: 'queued',
                        message: 'queued',
                    })
                ),
                findById: vi.fn(() =>
                    Promise.resolve({ id: deploymentId, status: 'failed' })
                ),
            },
        })
        const record = await h.run(
            new TemplateServiceImpl().runVerification(
                templateId,
                '1.0.0',
                'operator-1',
                { mode: 'deploy-smoke', serviceId }
            )
        )
        expect(record.status).toBe('failed')
        expect(record.mode).toBe('deploy-smoke')
        expect(record.evidence).toMatchObject({
            mode: 'deploy-smoke',
            deploymentId,
            deploymentStatus: 'failed',
        })
    })

    it('refuses a cross-tenant deploy-smoke target without recording a pass', async () => {
        const h = harness({
            access: {
                assertProjectAccess: vi.fn(() =>
                    Effect.fail(
                        new ProjectAccessDenied({
                            message: 'no project access',
                            projectId,
                        })
                    )
                ),
            },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().runVerification(
                    templateId,
                    '1.0.0',
                    'stranger',
                    { mode: 'deploy-smoke', serviceId }
                )
            )
        ).rejects.toBeInstanceOf(ProjectAccessDenied)
        expect(h.store.recordVerification).not.toHaveBeenCalled()
        expect(h.runtime.trigger).not.toHaveBeenCalled()
    })

    it('refuses a missing target service as a typed service-target dependency', async () => {
        const h = harness({
            services: { findById: vi.fn(() => Effect.succeed(null)) },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().runVerification(
                    templateId,
                    '1.0.0',
                    'operator-1',
                    { mode: 'deploy-smoke', serviceId }
                )
            )
        ).rejects.toMatchObject({ dependency: 'service-target' })
        expect(h.recorded[0]).toMatchObject({
            status: 'refused',
            dependency: 'service-target',
        })
    })
})

describe('TemplateService rollouts (G07-F5)', () => {
    beforeEach(() => vi.clearAllMocks())

    const rolloutInput = {
        templateId,
        installationId,
        kind: 'app' as const,
        direction: 'up' as const,
        sourceVersion: '1.0.0',
        targetVersion: '2.0.0',
        sourceConfig: legacyAppConfig,
        expectedCurrentVersion: '1.0.0',
        confirm: true,
    }

    it('record-only moves provenance and leaves the rollout config-pending', async () => {
        const h = harness()
        const result = await h.run(
            new TemplateServiceImpl().rolloutVersion(
                { ...rolloutInput, mode: 'record-only' },
                'user-1'
            )
        )
        expect(result.applied).toBe(false)
        expect(result.rollout.state).toBe('config-pending')
        expect(result.installationsUpdated).toBe(1)
        expect(h.store.applyVersionMigration).toHaveBeenCalledTimes(1)
        expect(h.serviceService.updateService).not.toHaveBeenCalled()
        expect(h.runtime.trigger).not.toHaveBeenCalled()
        const createArg = h.store.createRollout.mock.calls[0]?.[0] as {
            provenance: Record<string, unknown>
        }
        expect(JSON.stringify(createArg.provenance)).not.toContain(
            'do-not-leak'
        )
        expect(createArg.provenance).toMatchObject({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            actor: 'user-1',
        })
    })

    it('apply-service updates the service, triggers deployment and persists applied provenance', async () => {
        const h = harness()
        const result = await h.run(
            new TemplateServiceImpl().rolloutVersion(
                {
                    ...rolloutInput,
                    mode: 'apply-service',
                    environment: 'staging',
                },
                'user-1'
            )
        )
        expect(result.applied).toBe(true)
        expect(result.rollout.state).toBe('applied')
        expect(result.rollout.deploymentId).toBe(deploymentId)
        expect(h.store.createRollout).toHaveBeenCalledWith(
            expect.objectContaining({
                state: 'config-pending',
                mode: 'apply-service',
            })
        )
        expect(h.store.updateRollout).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ state: 'applied', deploymentId })
        )
        expect(h.serviceService.updateService).toHaveBeenCalledWith(
            serviceId,
            expect.objectContaining({
                environmentVariables: expect.objectContaining({
                    EXISTING: 'keep',
                }),
            }),
            'user-1'
        )
        expect(h.runtime.trigger).toHaveBeenCalledWith(
            { serviceId, environment: 'staging' },
            expect.anything()
        )
        const provenance = (
            h.store.createRollout.mock.calls[0]?.[0] as {
                provenance: Record<string, unknown>
            }
        ).provenance
        expect(provenance).toMatchObject({
            fromTemplateId: templateId,
            toTemplateId: targetTemplateId,
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            actor: 'user-1',
            installationId,
            projectId,
        })
        expect(JSON.stringify(provenance)).not.toContain('do-not-leak')
    })

    it('persists a refused rollout when the linked service is missing', async () => {
        const h = harness({
            services: { findById: vi.fn(() => Effect.succeed(null)) },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().rolloutVersion(
                    { ...rolloutInput, mode: 'apply-service' },
                    'user-1'
                )
            )
        ).rejects.toMatchObject({ dependency: 'service-target' })
        expect(h.store.createRollout).toHaveBeenCalledWith(
            expect.objectContaining({ state: 'refused' })
        )
        expect(h.store.applyVersionMigration).not.toHaveBeenCalled()
    })

    it('marks the config-pending rollout refused when the deployment runner fails', async () => {
        const h = harness({
            runtime: {
                trigger: vi.fn(() => Promise.reject(new Error('runner down'))),
            },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().rolloutVersion(
                    { ...rolloutInput, mode: 'apply-service' },
                    'user-1'
                )
            )
        ).rejects.toBeInstanceOf(TemplateDependencyUnavailable)
        expect(h.store.updateRollout).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                state: 'refused',
                error: expect.stringContaining('deployment-runner'),
            })
        )
    })

    it('refuses cross-tenant rollout and does not apply provenance', async () => {
        const h = harness({
            access: {
                assertProjectAccess: vi.fn(() =>
                    Effect.fail(
                        new ProjectAccessDenied({
                            message: 'no project access',
                            projectId,
                        })
                    )
                ),
            },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().rolloutVersion(
                    { ...rolloutInput, mode: 'apply-service' },
                    'stranger'
                )
            )
        ).rejects.toBeInstanceOf(ProjectAccessDenied)
        expect(h.store.applyVersionMigration).not.toHaveBeenCalled()
        expect(h.store.createRollout).not.toHaveBeenCalled()
    })

    it('lists rollouts only after proving project read access', async () => {
        const h = harness({
            store: {
                listRollouts: vi.fn(() => Effect.succeed([])),
            },
        })
        await h.run(
            new TemplateServiceImpl().listRollouts({ installationId }, 'user-1')
        )
        expect(h.access.assertProjectAccess).toHaveBeenCalledWith(
            projectId,
            'user-1',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(h.store.listRollouts).toHaveBeenCalledWith({
            installationId,
        })

        const denied = harness({
            access: {
                assertProjectAccess: vi.fn(() =>
                    Effect.fail(
                        new ProjectAccessDenied({
                            message: 'no project access',
                            projectId,
                        })
                    )
                ),
            },
        })
        await expect(
            denied.run(
                new TemplateServiceImpl().listRollouts(
                    { installationId },
                    'stranger'
                )
            )
        ).rejects.toBeInstanceOf(ProjectAccessDenied)
        expect(denied.store.listRollouts).not.toHaveBeenCalled()

        const missing = harness({
            store: { findInstallationById: vi.fn(() => Effect.succeed(null)) },
        })
        await expect(
            missing.run(
                new TemplateServiceImpl().listRollouts(
                    { installationId },
                    'user-1'
                )
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })
})
