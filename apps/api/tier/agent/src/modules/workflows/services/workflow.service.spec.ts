import { Cause, Context, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AuthzDenied } from '@deployer/auth/authz'
import { Authz, NotFoundConcealed } from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { AgentClients } from '@/clients/service-clients'
import { AgentAuthorization } from '@/core/access/agent-authorization.service'
import { CapabilityAuditService } from '@/modules/capabilities/services/capability-audit.service'

import { DeploymentNotFound } from '../domain/deployment-not-found.error'
import { ProjectNotFound } from '../domain/project-not-found.error'
import { ServiceNotFound } from '../domain/service-not-found.error'

import { WorkflowService } from './workflow.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT_ID = '33333333-3333-4333-8333-333333333333'
const ENVIRONMENT_ID = '44444444-4444-4444-8444-444444444444'

const session = {
    session: { id: 'session-1', userId: 'user-1' },
    user: { id: 'user-1', role: 'member' },
} as unknown as UserSession

type Stub = () => Effect.Effect<unknown, unknown>

type ClientStubs = {
    readonly projectFindById?: Stub
    readonly serviceList?: Stub
    readonly listEnvironments?: Stub
    readonly serviceFindById?: Stub
    readonly deploymentList?: Stub
    readonly deploymentFindById?: Stub
    readonly getLogs?: Stub
    readonly dryRun?: Stub
}

const projectFixture = {
    id: PROJECT_ID,
    name: 'demo-project',
    password: 'hunter2',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
}

const serviceFixture = {
    id: SERVICE_ID,
    projectId: PROJECT_ID,
    name: 'web',
    createdAt: '2026-01-01T00:00:00.000Z',
}

const environmentFixture = {
    id: ENVIRONMENT_ID,
    projectId: PROJECT_ID,
    name: 'production',
    kind: 'production',
}

const deploymentFixture = (overrides: Record<string, unknown> = {}) => ({
    id: DEPLOYMENT_ID,
    serviceId: SERVICE_ID,
    status: 'failed',
    errorMessage: 'Build failed password=hunter2',
    metadata: { password: 'hunter2' },
    createdAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
})

function makeClients(stubs: ClientStubs = {}) {
    const projectFindById = vi.fn(
        stubs.projectFindById ?? (() => Effect.succeed(projectFixture))
    )
    const serviceList = vi.fn(
        stubs.serviceList ?? (() => Effect.succeed({ data: [serviceFixture] }))
    )
    const listEnvironments = vi.fn(
        stubs.listEnvironments ??
            (() =>
                Effect.succeed({
                    environments: [environmentFixture],
                }))
    )
    const serviceFindById = vi.fn(
        stubs.serviceFindById ?? (() => Effect.succeed(serviceFixture))
    )
    const deploymentList = vi.fn(
        stubs.deploymentList ??
            (() => Effect.succeed({ data: [deploymentFixture()] }))
    )
    const deploymentFindById = vi.fn(
        stubs.deploymentFindById ?? (() => Effect.succeed(deploymentFixture()))
    )
    const getLogs = vi.fn(
        stubs.getLogs ??
            (() =>
                Effect.succeed({
                    logs: [],
                    total: 0,
                    hasMore: false,
                }))
    )
    const dryRunStub =
        stubs.dryRun ??
        (() =>
            Effect.succeed({
                writes: false,
                environment: { name: 'production' },
                planHash: null,
            }))
    const dryRun = vi.fn((_body: Record<string, unknown>) => dryRunStub())
    const trigger = vi.fn(() => Effect.die(new Error('write called')))
    const rollback = vi.fn(() => Effect.die(new Error('write called')))
    const cancel = vi.fn(() => Effect.die(new Error('write called')))
    const retry = vi.fn(() => Effect.die(new Error('write called')))

    const clients = {
        project: {
            effect: {
                project: {
                    findById: projectFindById,
                    listEnvironments,
                },
                service: {
                    crud: {
                        list: serviceList,
                        findById: serviceFindById,
                    },
                },
            },
        },
        runtime: {
            effect: {
                deployment: {
                    list: deploymentList,
                    findById: deploymentFindById,
                    getLogs,
                    dryRun,
                    trigger,
                    rollback,
                    cancel,
                    retry,
                },
            },
        },
    } as unknown as Context.Service.Shape<typeof AgentClients>

    return {
        clients,
        projectFindById,
        serviceList,
        listEnvironments,
        serviceFindById,
        deploymentList,
        deploymentFindById,
        getLogs,
        dryRun,
        writes: { trigger, rollback, cancel, retry },
    }
}

function makeAuthz(
    impl: (input: unknown) => Effect.Effect<unknown, unknown> = () =>
        Effect.void
) {
    const require = vi.fn(impl)
    const service = {
        require,
    } as unknown as Context.Service.Shape<typeof AgentAuthorization>
    return { service, require }
}

function makeAudit() {
    return new CapabilityAuditService.live({ log: () => undefined })
}

type Fakes = {
    readonly clients: Context.Service.Shape<typeof AgentClients>
    readonly authz: Context.Service.Shape<typeof AgentAuthorization>
    readonly audit?: Context.Service.Shape<typeof CapabilityAuditService>
}

function provide<A, E>(
    effect: Effect.Effect<
        A,
        E,
        AgentClients | AgentAuthorization | Authz | CapabilityAuditService
    >,
    fakes: Fakes
) {
    return effect.pipe(
        Effect.provideService(AgentClients, fakes.clients),
        Effect.provideService(AgentAuthorization, fakes.authz),
        Effect.provideService(
            Authz,
            {} as unknown as Context.Service.Shape<typeof Authz>
        ),
        Effect.provideService(
            CapabilityAuditService,
            fakes.audit ?? makeAudit()
        )
    )
}

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

describe('WorkflowService', () => {
    const workflows = new WorkflowService.live()

    describe('inspectProject', () => {
        it('requires project read, queries filtered data, sorts recent deployments and sanitizes the result', async () => {
            const clientFakes = makeClients({
                deploymentList: () =>
                    Effect.succeed({
                        data: [
                            deploymentFixture({
                                id: 'old-deployment',
                                createdAt: '2026-01-01T00:00:00.000Z',
                            }),
                            deploymentFixture({
                                id: 'new-deployment',
                                createdAt: '2026-01-03T00:00:00.000Z',
                            }),
                        ],
                    }),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const result = await runWithTenant('org-tenant', () =>
                run(
                    provide(
                        workflows.inspectProject({
                            input: { projectId: PROJECT_ID },
                            session,
                        }),
                        {
                            clients: clientFakes.clients,
                            authz: authzFake.service,
                            audit,
                        }
                    )
                )
            )

            expect(authzFake.require).toHaveBeenCalledWith({
                session,
                permissions: ['project:read'],
                scope: { kind: 'project', id: PROJECT_ID },
            })
            expect(clientFakes.projectFindById).toHaveBeenCalledWith({
                params: { id: PROJECT_ID },
            })
            expect(clientFakes.serviceList).toHaveBeenCalledWith({
                query: {
                    limit: 100,
                    offset: 0,
                    filter: {
                        projectId: {
                            operator: 'eq',
                            value: PROJECT_ID,
                        },
                    },
                },
            })
            expect(clientFakes.listEnvironments).toHaveBeenCalledWith({
                params: { id: PROJECT_ID },
                query: {},
            })
            expect(clientFakes.deploymentList).toHaveBeenCalledWith({
                query: {
                    limit: 10,
                    offset: 0,
                    sortBy: 'createdAt',
                    sortDirection: 'desc',
                    filter: {
                        projectId: {
                            operator: 'eq',
                            value: PROJECT_ID,
                        },
                    },
                },
            })

            expect(result.project).toMatchObject({
                id: PROJECT_ID,
                name: 'demo-project',
            })
            expect(result.services).toHaveLength(1)
            expect(result.environments).toHaveLength(1)
            expect(result.recentDeployments).toHaveLength(2)
            expect(
                result.recentDeployments.map((deployment) => deployment.id)
            ).toEqual(['new-deployment', 'old-deployment'])
            expect(JSON.stringify(result)).not.toContain('hunter2')
            expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false)

            const entries = audit.list()
            expect(entries).toHaveLength(1)
            expect(entries[0]).toMatchObject({
                actorId: 'user-1',
                organizationId: 'org-tenant',
                capabilityId: 'workflows.inspectProject',
                risk: 'read',
                outcome: 'executed',
                target: { projectId: PROJECT_ID },
                argsSummary: { projectId: PROJECT_ID },
            })
        })

        it('propagates a permission denial without calling any domain service', async () => {
            const clientFakes = makeClients()
            const denied = new AuthzDenied(
                'project:read',
                { kind: 'project', id: PROJECT_ID },
                'not allowed'
            )
            const authzFake = makeAuthz(() => Effect.fail(denied))
            const audit = makeAudit()

            await expect(
                run(
                    provide(
                        workflows.inspectProject({
                            input: { projectId: PROJECT_ID },
                            session,
                        }),
                        {
                            clients: clientFakes.clients,
                            authz: authzFake.service,
                            audit,
                        }
                    )
                )
            ).rejects.toBe(denied)

            expect(clientFakes.projectFindById).not.toHaveBeenCalled()
            expect(clientFakes.serviceList).not.toHaveBeenCalled()
            expect(clientFakes.deploymentList).not.toHaveBeenCalled()

            const entries = audit.list()
            expect(entries).toHaveLength(1)
            expect(entries[0]).toMatchObject({
                actorId: 'user-1',
                capabilityId: 'workflows.inspectProject',
                risk: 'read',
                outcome: 'denied',
                target: { projectId: PROJECT_ID },
                error: expect.stringContaining('not allowed'),
            })
        })

        it('audits NotFoundConcealed as a denial', async () => {
            const clientFakes = makeClients()
            const concealed = new NotFoundConcealed({
                scope: { kind: 'project', id: PROJECT_ID },
            })
            const authzFake = makeAuthz(() => Effect.fail(concealed))
            const audit = makeAudit()

            await expect(
                run(
                    provide(
                        workflows.inspectProject({
                            input: { projectId: PROJECT_ID },
                            session,
                        }),
                        {
                            clients: clientFakes.clients,
                            authz: authzFake.service,
                            audit,
                        }
                    )
                )
            ).rejects.toBe(concealed)

            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.inspectProject',
                outcome: 'denied',
                target: { projectId: PROJECT_ID },
            })
        })

        it('fails with ProjectNotFound when the project does not exist', async () => {
            const clientFakes = makeClients({
                projectFindById: () => Effect.succeed(null),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const error = await run(
                provide(
                    workflows.inspectProject({
                        input: { projectId: PROJECT_ID },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                        audit,
                    }
                )
            ).catch((failure: unknown) => failure)

            expect(error).toBeInstanceOf(ProjectNotFound)
            expect(clientFakes.serviceList).not.toHaveBeenCalled()
            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.inspectProject',
                outcome: 'failed',
                target: { projectId: PROJECT_ID },
                error: expect.stringContaining('was not found'),
            })
        })
    })

    describe('diagnoseDeployment', () => {
        it('authorizes at the project scope, requests the bounded log tail and returns redacted findings', async () => {
            const clientFakes = makeClients({
                getLogs: () =>
                    Effect.succeed({
                        logs: [
                            {
                                id: 'log-1',
                                deploymentId: DEPLOYMENT_ID,
                                level: 'error',
                                message: 'Build failed token=supersecretvalue',
                                phase: 'building',
                                step: 'install',
                                timestamp: '2026-01-02T00:00:00.000Z',
                            },
                            {
                                id: 'log-2',
                                deploymentId: DEPLOYMENT_ID,
                                level: 'info',
                                message: 'finished',
                                phase: 'building',
                                step: 'install',
                                timestamp: '2026-01-02T00:00:01.000Z',
                            },
                        ],
                        total: 2,
                        hasMore: true,
                    }),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const result = await run(
                provide(
                    workflows.diagnoseDeployment({
                        input: {
                            deploymentId: DEPLOYMENT_ID,
                            logLimit: 25,
                        },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                        audit,
                    }
                )
            )

            expect(clientFakes.deploymentFindById).toHaveBeenCalledWith({
                params: { id: DEPLOYMENT_ID },
            })
            expect(clientFakes.serviceFindById).toHaveBeenCalledWith({
                params: { id: SERVICE_ID },
            })
            expect(authzFake.require).toHaveBeenCalledWith({
                session,
                permissions: ['deployment:read'],
                scope: { kind: 'project', id: PROJECT_ID },
            })
            expect(clientFakes.getLogs).toHaveBeenCalledWith({
                params: { id: DEPLOYMENT_ID },
                query: { limit: 25, tail: true },
            })

            expect(result.status).toBe('failed')
            expect(result.findings.map((finding) => finding.title)).toEqual([
                'Deployment failed',
                'Error log line',
            ])
            expect(
                result.findings.every(
                    (finding) =>
                        !finding.evidence.includes('hunter2') &&
                        !finding.evidence.includes('supersecretvalue')
                )
            ).toBe(true)
            expect(JSON.stringify(result.deployment)).not.toContain('hunter2')
            expect(result.logLines).toBe(2)
            expect(result.truncated).toBe(true)
            expect(result.note).toBeNull()

            const entries = audit.list()
            expect(entries).toHaveLength(1)
            expect(entries[0]).toMatchObject({
                actorId: 'user-1',
                capabilityId: 'workflows.diagnoseDeployment',
                risk: 'read',
                outcome: 'executed',
                target: { deploymentId: DEPLOYMENT_ID },
                argsSummary: {
                    deploymentId: DEPLOYMENT_ID,
                    logLimit: 25,
                },
            })
        })

        it('falls back to the service scope when the service cannot be resolved', async () => {
            const clientFakes = makeClients({
                serviceFindById: () => Effect.succeed(null),
            })
            const authzFake = makeAuthz()

            await run(
                provide(
                    workflows.diagnoseDeployment({
                        input: {
                            deploymentId: DEPLOYMENT_ID,
                            logLimit: 50,
                        },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                    }
                )
            )

            expect(authzFake.require).toHaveBeenCalledWith({
                session,
                permissions: ['deployment:read'],
                scope: { kind: 'service', id: SERVICE_ID },
            })
            expect(clientFakes.getLogs).toHaveBeenCalled()
        })

        it('returns the no-findings note for a healthy deployment', async () => {
            const clientFakes = makeClients({
                deploymentFindById: () =>
                    Effect.succeed(
                        deploymentFixture({
                            status: 'success',
                            errorMessage: null,
                            metadata: null,
                        })
                    ),
            })
            const authzFake = makeAuthz()

            const result = await run(
                provide(
                    workflows.diagnoseDeployment({
                        input: {
                            deploymentId: DEPLOYMENT_ID,
                            logLimit: 50,
                        },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                    }
                )
            )

            expect(result.findings).toEqual([])
            expect(result.note).toContain('no failure signals were detected')
        })

        it('fails with DeploymentNotFound when the deployment does not exist', async () => {
            const clientFakes = makeClients({
                deploymentFindById: () => Effect.succeed(null),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const error = await run(
                provide(
                    workflows.diagnoseDeployment({
                        input: {
                            deploymentId: DEPLOYMENT_ID,
                            logLimit: 50,
                        },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                        audit,
                    }
                )
            ).catch((failure: unknown) => failure)

            expect(error).toBeInstanceOf(DeploymentNotFound)
            expect(authzFake.require).not.toHaveBeenCalled()
            expect(clientFakes.getLogs).not.toHaveBeenCalled()
            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.diagnoseDeployment',
                outcome: 'failed',
                target: { deploymentId: DEPLOYMENT_ID },
                error: expect.stringContaining('was not found'),
            })
        })

        it('propagates a typed failure from the runtime client', async () => {
            const failure = new Error(
                'runtime unavailable token=supersecretvalue'
            )
            const clientFakes = makeClients({
                deploymentFindById: () => Effect.fail(failure),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            await expect(
                run(
                    provide(
                        workflows.diagnoseDeployment({
                            input: {
                                deploymentId: DEPLOYMENT_ID,
                                logLimit: 50,
                            },
                            session,
                        }),
                        {
                            clients: clientFakes.clients,
                            authz: authzFake.service,
                            audit,
                        }
                    )
                )
            ).rejects.toBe(failure)

            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.diagnoseDeployment',
                outcome: 'failed',
                target: { deploymentId: DEPLOYMENT_ID },
                error: expect.stringContaining('[REDACTED]'),
            })
            expect(audit.list()[0]?.error).not.toContain('supersecretvalue')
        })
    })

    describe('prepareDeployment', () => {
        it('requires deployment read and calls only the flat dry-run read', async () => {
            const clientFakes = makeClients()
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const result = await run(
                provide(
                    workflows.prepareDeployment({
                        input: {
                            serviceId: SERVICE_ID,
                            environmentId: 'production',
                            branch: 'main',
                            commitSha: 'abcdef12',
                            tag: 'v1.2.3',
                        },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                        audit,
                    }
                )
            )

            expect(clientFakes.serviceFindById).toHaveBeenCalledWith({
                params: { id: SERVICE_ID },
            })
            expect(authzFake.require).toHaveBeenCalledWith({
                session,
                permissions: ['deployment:read'],
                scope: { kind: 'project', id: PROJECT_ID },
            })
            expect(clientFakes.dryRun).toHaveBeenCalledTimes(1)
            expect(clientFakes.dryRun).toHaveBeenCalledWith({
                serviceId: SERVICE_ID,
                environmentId: 'production',
                branch: 'main',
                commitSha: 'abcdef12',
                tag: 'v1.2.3',
            })
            expect(clientFakes.writes.trigger).not.toHaveBeenCalled()
            expect(clientFakes.writes.rollback).not.toHaveBeenCalled()
            expect(clientFakes.writes.cancel).not.toHaveBeenCalled()
            expect(clientFakes.writes.retry).not.toHaveBeenCalled()

            expect(result.dryRun).toMatchObject({
                writes: false,
                environment: { name: 'production' },
            })
            expect(result.requiresConfirmation).toBe(true)
            expect(result.next).toContain('deployments.trigger')
            expect(result.next).toContain('approve:true')
            expect(result.next).toContain('planHash')
            expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false)

            const entries = audit.list()
            expect(entries).toHaveLength(1)
            expect(entries[0]).toMatchObject({
                actorId: 'user-1',
                capabilityId: 'workflows.prepareDeployment',
                risk: 'read',
                outcome: 'executed',
                target: {
                    serviceId: SERVICE_ID,
                    environmentId: 'production',
                },
                argsSummary: {
                    serviceId: SERVICE_ID,
                    environmentId: 'production',
                    branch: 'main',
                    commitSha: 'abcdef12',
                    tag: 'v1.2.3',
                },
            })
        })

        it('omits optional fields from the dry-run body when they are not provided', async () => {
            const clientFakes = makeClients()
            const authzFake = makeAuthz()

            await run(
                provide(
                    workflows.prepareDeployment({
                        input: { serviceId: SERVICE_ID },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                    }
                )
            )

            expect(clientFakes.dryRun).toHaveBeenCalledWith({
                serviceId: SERVICE_ID,
            })
            expect(
                Object.keys(clientFakes.dryRun.mock.calls[0]?.[0] ?? {})
            ).toEqual(['serviceId'])
        })

        it('fails with ServiceNotFound when the service does not exist', async () => {
            const clientFakes = makeClients({
                serviceFindById: () => Effect.succeed(null),
            })
            const authzFake = makeAuthz()
            const audit = makeAudit()

            const error = await run(
                provide(
                    workflows.prepareDeployment({
                        input: { serviceId: SERVICE_ID },
                        session,
                    }),
                    {
                        clients: clientFakes.clients,
                        authz: authzFake.service,
                        audit,
                    }
                )
            ).catch((failure: unknown) => failure)

            expect(error).toBeInstanceOf(ServiceNotFound)
            expect(authzFake.require).not.toHaveBeenCalled()
            expect(clientFakes.dryRun).not.toHaveBeenCalled()
            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.prepareDeployment',
                outcome: 'failed',
                target: { serviceId: SERVICE_ID },
                error: expect.stringContaining('was not found'),
            })
        })

        it('propagates a permission denial without calling the dry run', async () => {
            const clientFakes = makeClients()
            const denied = new AuthzDenied(
                'deployment:read',
                { kind: 'project', id: PROJECT_ID },
                'not allowed'
            )
            const authzFake = makeAuthz(() => Effect.fail(denied))
            const audit = makeAudit()

            await expect(
                run(
                    provide(
                        workflows.prepareDeployment({
                            input: { serviceId: SERVICE_ID },
                            session,
                        }),
                        {
                            clients: clientFakes.clients,
                            authz: authzFake.service,
                            audit,
                        }
                    )
                )
            ).rejects.toBe(denied)

            expect(clientFakes.dryRun).not.toHaveBeenCalled()
            expect(clientFakes.writes.trigger).not.toHaveBeenCalled()
            expect(audit.list()).toHaveLength(1)
            expect(audit.list()[0]).toMatchObject({
                capabilityId: 'workflows.prepareDeployment',
                outcome: 'denied',
                target: { serviceId: SERVICE_ID },
                error: expect.stringContaining('not allowed'),
            })
        })
    })
})
