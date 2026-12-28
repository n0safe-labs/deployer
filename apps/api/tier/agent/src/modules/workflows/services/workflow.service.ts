import { Context, Effect } from 'effect'

import type {
    DiagnoseDeploymentInput,
    DiagnoseDeploymentOutput,
    InspectProjectInput,
    InspectProjectOutput,
    PrepareDeploymentInput,
    PrepareDeploymentOutput,
} from '@deployer/agent-contracts'
import type { Authz } from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    AgentClients,
    type AgentClientsShape,
} from '@/clients/service-clients'
import { actorFromUserSession } from '@/core/access/actor'
import { AgentAuthorization } from '@/core/access/agent-authorization.service'
import { redactText, sanitizeJsonObject } from '@/core/sanitization/sanitize'
import type { CapabilityTarget } from '@/modules/capabilities/domain/target'
import { targetIdsOf } from '@/modules/capabilities/domain/target'
import { CapabilityAuditService } from '@/modules/capabilities/services/capability-audit.service'

import { DeploymentNotFound } from '../domain/deployment-not-found.error'
import { ProjectNotFound } from '../domain/project-not-found.error'
import { ServiceNotFound } from '../domain/service-not-found.error'
import { diagnoseDeployment as diagnoseDeploymentRule } from '../rules/diagnose'

type AuthorizationFailure = Effect.Error<
    ReturnType<Context.Service.Shape<typeof AgentAuthorization>['require']>
>

type ClientFailure =
    | Effect.Error<
          ReturnType<
              AgentClientsShape['project']['effect']['project']['findById']
          >
      >
    | Effect.Error<
          ReturnType<
              AgentClientsShape['project']['effect']['service']['crud']['list']
          >
      >
    | Effect.Error<
          ReturnType<
              AgentClientsShape['project']['effect']['project']['listEnvironments']
          >
      >
    | Effect.Error<
          ReturnType<
              AgentClientsShape['runtime']['effect']['deployment']['list']
          >
      >

type WorkflowFailure =
    | AuthorizationFailure
    | ClientFailure
    | ProjectNotFound
    | DeploymentNotFound
    | ServiceNotFound

type WorkflowContext =
    AgentClients | AgentAuthorization | Authz | CapabilityAuditService

type SessionInput = {
    readonly session: UserSession
}

export type WorkflowServiceShape = {
    readonly inspectProject: (
        args: SessionInput & { readonly input: InspectProjectInput }
    ) => Effect.Effect<InspectProjectOutput, WorkflowFailure, WorkflowContext>
    readonly diagnoseDeployment: (
        args: SessionInput & { readonly input: DiagnoseDeploymentInput }
    ) => Effect.Effect<
        DiagnoseDeploymentOutput,
        WorkflowFailure,
        WorkflowContext
    >
    readonly prepareDeployment: (
        args: SessionInput & { readonly input: PrepareDeploymentInput }
    ) => Effect.Effect<
        PrepareDeploymentOutput,
        WorkflowFailure,
        WorkflowContext
    >
}

const NEXT_STEP =
    'Review the dry run, invoke deployments.trigger without approve to get a plan, then call it again with approve:true and the matching planHash. Nothing was deployed.'

function timestampOf(value: unknown): number {
    const time =
        value instanceof Date
            ? value.getTime()
            : new Date(String(value)).getTime()
    return Number.isFinite(time) ? time : 0
}

function failureTextOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string' && message.trim() !== '') {
                return message
            }
        }
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
        const tag = (error as { readonly _tag?: unknown })._tag
        if (typeof tag === 'string' && tag.trim() !== '') return tag
    }
    return typeof error === 'string' && error.trim() !== ''
        ? error
        : 'Workflow failed'
}

function isDeniedFailure(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { readonly _tag?: unknown })._tag
    return tag === 'AuthzDenied' || tag === 'NotFoundConcealed'
}

type WorkflowAuditBase = {
    readonly actorId: string
    readonly organizationId: string
    readonly capabilityId: string
    readonly risk: 'read'
    readonly argsSummary: unknown
    readonly target: CapabilityTarget
}

function workflowAuditBase(input: {
    readonly session: UserSession
    readonly capabilityId: string
    readonly argsSummary: unknown
    readonly target: CapabilityTarget
}): WorkflowAuditBase {
    return {
        actorId: actorFromUserSession(input.session).id,
        organizationId: currentOrganizationId(),
        capabilityId: input.capabilityId,
        risk: 'read',
        argsSummary: input.argsSummary,
        target: input.target,
    }
}

export class WorkflowService extends Context.Service<
    WorkflowService,
    WorkflowServiceShape
>()('agent/WorkflowService') {
    static readonly live = class WorkflowServiceImpl implements WorkflowServiceShape {
        inspectProject({
            input,
            session,
        }: SessionInput & {
            readonly input: InspectProjectInput
        }): ReturnType<WorkflowServiceShape['inspectProject']> {
            return Effect.gen(function* () {
                const audit = yield* CapabilityAuditService
                const auditBase = workflowAuditBase({
                    session,
                    capabilityId: 'workflows.inspectProject',
                    argsSummary: input,
                    target: targetIdsOf({ projectId: input.projectId }),
                })

                return yield* Effect.gen(function* () {
                    const authorization = yield* AgentAuthorization
                    yield* authorization.require({
                        session,
                        permissions: ['project:read'],
                        scope: { kind: 'project', id: input.projectId },
                    })

                    const clients = yield* AgentClients
                    const project =
                        yield* clients.project.effect.project.findById({
                            params: { id: input.projectId },
                        })
                    if (project === null) {
                        return yield* Effect.fail(
                            new ProjectNotFound({
                                projectId: input.projectId,
                            })
                        )
                    }

                    const servicesPage =
                        yield* clients.project.effect.service.crud.list({
                            query: {
                                limit: 100,
                                offset: 0,
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: input.projectId,
                                    },
                                },
                            },
                        })
                    const environmentsResult =
                        yield* clients.project.effect.project.listEnvironments({
                            params: { id: input.projectId },
                            query: {},
                        })
                    const deploymentsPage =
                        yield* clients.runtime.effect.deployment.list({
                            query: {
                                limit: 10,
                                offset: 0,
                                sortBy: 'createdAt',
                                sortDirection: 'desc',
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: input.projectId,
                                    },
                                },
                            },
                        })

                    const recentDeployments = [...deploymentsPage.data]
                        .sort(
                            (left, right) =>
                                timestampOf(right.createdAt) -
                                timestampOf(left.createdAt)
                        )
                        .map((deployment) => sanitizeJsonObject(deployment))

                    return {
                        project: sanitizeJsonObject(project),
                        services: servicesPage.data.map((service) =>
                            sanitizeJsonObject(service)
                        ),
                        environments: environmentsResult.environments.map(
                            (environment) => sanitizeJsonObject(environment)
                        ),
                        recentDeployments,
                        generatedAt: new Date().toISOString(),
                    }
                }).pipe(
                    Effect.tap(() =>
                        audit.record({ ...auditBase, outcome: 'executed' })
                    ),
                    Effect.tapError((error) =>
                        audit.record({
                            ...auditBase,
                            outcome: isDeniedFailure(error)
                                ? 'denied'
                                : 'failed',
                            error: redactText(failureTextOf(error)).slice(
                                0,
                                1_000
                            ),
                        })
                    )
                )
            })
        }

        diagnoseDeployment({
            input,
            session,
        }: SessionInput & {
            readonly input: DiagnoseDeploymentInput
        }): ReturnType<WorkflowServiceShape['diagnoseDeployment']> {
            return Effect.gen(function* () {
                const audit = yield* CapabilityAuditService
                const auditBase = workflowAuditBase({
                    session,
                    capabilityId: 'workflows.diagnoseDeployment',
                    argsSummary: input,
                    target: targetIdsOf({ deploymentId: input.deploymentId }),
                })

                return yield* Effect.gen(function* () {
                    const clients = yield* AgentClients
                    const deployment =
                        yield* clients.runtime.effect.deployment.findById({
                            params: { id: input.deploymentId },
                        })
                    if (deployment === null) {
                        return yield* Effect.fail(
                            new DeploymentNotFound({
                                deploymentId: input.deploymentId,
                            })
                        )
                    }

                    const service =
                        yield* clients.project.effect.service.crud.findById({
                            params: { id: deployment.serviceId },
                        })
                    const authorization = yield* AgentAuthorization
                    yield* authorization.require({
                        session,
                        permissions: ['deployment:read'],
                        scope:
                            service === null
                                ? {
                                      kind: 'service',
                                      id: deployment.serviceId,
                                  }
                                : { kind: 'project', id: service.projectId },
                    })

                    const limit = input.logLimit
                    const logResult =
                        yield* clients.runtime.effect.deployment.getLogs({
                            params: { id: input.deploymentId },
                            query: { limit, tail: true },
                        })

                    const diagnosis = diagnoseDeploymentRule({
                        deployment,
                        logs: logResult.logs,
                        hasMore: logResult.hasMore,
                    })

                    return {
                        deployment: sanitizeJsonObject(deployment),
                        status: deployment.status,
                        findings: diagnosis.findings.map((finding) => ({
                            ...finding,
                            evidence: redactText(finding.evidence),
                        })),
                        logLines: diagnosis.logLines,
                        truncated: diagnosis.truncated,
                        note: diagnosis.note,
                        generatedAt: new Date().toISOString(),
                    }
                }).pipe(
                    Effect.tap(() =>
                        audit.record({ ...auditBase, outcome: 'executed' })
                    ),
                    Effect.tapError((error) =>
                        audit.record({
                            ...auditBase,
                            outcome: isDeniedFailure(error)
                                ? 'denied'
                                : 'failed',
                            error: redactText(failureTextOf(error)).slice(
                                0,
                                1_000
                            ),
                        })
                    )
                )
            })
        }

        prepareDeployment({
            input,
            session,
        }: SessionInput & {
            readonly input: PrepareDeploymentInput
        }): ReturnType<WorkflowServiceShape['prepareDeployment']> {
            return Effect.gen(function* () {
                const audit = yield* CapabilityAuditService
                const auditBase = workflowAuditBase({
                    session,
                    capabilityId: 'workflows.prepareDeployment',
                    argsSummary: input,
                    target: targetIdsOf({
                        serviceId: input.serviceId,
                        environmentId: input.environmentId,
                    }),
                })

                return yield* Effect.gen(function* () {
                    const clients = yield* AgentClients
                    const service =
                        yield* clients.project.effect.service.crud.findById({
                            params: { id: input.serviceId },
                        })
                    if (service === null) {
                        return yield* Effect.fail(
                            new ServiceNotFound({ serviceId: input.serviceId })
                        )
                    }

                    const authorization = yield* AgentAuthorization
                    yield* authorization.require({
                        session,
                        permissions: ['deployment:read'],
                        scope: { kind: 'project', id: service.projectId },
                    })

                    const dryRun =
                        yield* clients.runtime.effect.deployment.dryRun({
                            serviceId: input.serviceId,
                            ...(input.environmentId === undefined
                                ? {}
                                : { environmentId: input.environmentId }),
                            ...(input.branch === undefined
                                ? {}
                                : { branch: input.branch }),
                            ...(input.commitSha === undefined
                                ? {}
                                : { commitSha: input.commitSha }),
                            ...(input.tag === undefined
                                ? {}
                                : { tag: input.tag }),
                        })

                    return {
                        dryRun: sanitizeJsonObject(dryRun),
                        next: NEXT_STEP,
                        requiresConfirmation: true as const,
                        generatedAt: new Date().toISOString(),
                    }
                }).pipe(
                    Effect.tap(() =>
                        audit.record({ ...auditBase, outcome: 'executed' })
                    ),
                    Effect.tapError((error) =>
                        audit.record({
                            ...auditBase,
                            outcome: isDeniedFailure(error)
                                ? 'denied'
                                : 'failed',
                            error: redactText(failureTextOf(error)).slice(
                                0,
                                1_000
                            ),
                        })
                    )
                )
            })
        }
    }
}
