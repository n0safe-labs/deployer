import { Context, Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import type {
    EdgeFunctionDeployAction,
    EdgeFunctionDeploymentOutcome,
    EdgeFunctionDeploymentRow,
    EdgeFunctionEnvRef,
    EdgeFunctionReasonCode,
    EdgeFunctionRow,
    EdgeFunctionRuntime,
    EdgeFunctionSourceKind,
    EdgeFunctionVersionRow,
} from '@deployer/schema/global/runtime/edge-function'
import {
    ProjectAccessQueryFailed,
} from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import {
    EdgeFunctionProviderPort,
    type EdgeProviderOutcome,
} from '../edge.provider'
import {
    EDGE_READ_ROLES,
    EDGE_WRITE_ROLES,
    edgeSnapshotFrom,
    providerOutcomeOf,
    rollbackTargetIssue,
    snapshotsEqual,
    validateEnvRefs,
} from '../edge.rules'
import {
    EdgeFunctionRepository,
    type EdgeFunctionRepositoryRequirements,
    type EdgeFunctionUpdateInput,
} from '../repositories/edge-function.repository'

/**
 * Edge-function management and the deploy/rollback path.
 *
 * The service decides WHETHER an attempt may reach the provider (project
 * access, a stored snapshot, a previously deployed rollback target) and records
 * every attempt in the ledger. It never invents an outcome: the ledger's
 * `outcome` is the provider's typed status, and `deployed_version` advances only
 * after `deployed`.
 */

export type EdgeFunctionView = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string | null
    readonly name: string
    readonly slug: string
    readonly runtime: EdgeFunctionRuntime
    readonly route: string
    readonly domain: string
    readonly sourceKind: EdgeFunctionSourceKind
    readonly source: string
    readonly envRefs: EdgeFunctionEnvRef[]
    readonly version: number
    readonly deployedVersion: number | null
    readonly deployedAt: string | null
    readonly rowVersion: number
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type EdgeFunctionVersionView = {
    readonly id: string
    readonly functionId: string
    readonly version: number
    readonly runtime: EdgeFunctionRuntime
    readonly route: string
    readonly domain: string
    readonly sourceKind: EdgeFunctionSourceKind
    readonly source: string
    readonly envRefs: EdgeFunctionEnvRef[]
    readonly createdBy: string | null
    readonly createdAt: string
}

export type EdgeFunctionDeploymentView = {
    readonly id: string
    readonly functionId: string
    readonly version: number
    readonly action: EdgeFunctionDeployAction
    readonly outcome: EdgeFunctionDeploymentOutcome
    readonly reasonCode: EdgeFunctionReasonCode | null
    readonly detail: Record<string, unknown>
    readonly actor: string | null
    readonly createdAt: string
}

export type EdgeFunctionDeploymentResultView = {
    readonly action: EdgeFunctionDeployAction
    readonly outcome: EdgeFunctionDeploymentOutcome
    readonly reasonCode: EdgeFunctionReasonCode | null
    readonly detail: Record<string, unknown>
    readonly version: number
    readonly deployedVersion: number | null
    readonly deploymentId: string
}

export type EdgeFunctionCreateBody = {
    readonly projectId: string
    readonly serviceId?: string | null
    readonly name: string
    readonly slug: string
    readonly runtime: EdgeFunctionRuntime
    readonly route: string
    readonly domain: string
    readonly sourceKind?: EdgeFunctionSourceKind
    readonly source: string
    readonly envRefs?: readonly EdgeFunctionEnvRef[]
}

export type EdgeFunctionUpdateBody = {
    readonly name?: string
    readonly runtime?: EdgeFunctionRuntime
    readonly route?: string
    readonly domain?: string
    readonly sourceKind?: EdgeFunctionSourceKind
    readonly source?: string
    readonly envRefs?: readonly EdgeFunctionEnvRef[]
    readonly expectedRowVersion: number
}

type Requirements =
    | EdgeFunctionRepository
    | EdgeFunctionRepositoryRequirements
    | EdgeFunctionProviderPort

function toProjectAccessQueryFailed(
    cause: unknown
): ProjectAccessQueryFailed {
    const message =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' && cause !== null && '_tag' in cause
              ? String(cause._tag)
              : String(cause)
    return new ProjectAccessQueryFailed({ message, cause })
}

function assertProjectAccess(
    peerReads: PeerReads | undefined,
    projectId: string,
    requesterId: string,
    allowedRoles: readonly string[]
): Effect.Effect<
    void,
    ProjectAccessQueryFailed | ProjectNotFound | ProjectAccessDenied
> {
    return Effect.gen(function* () {
        const peer = yield* requirePeerReads(peerReads).pipe(
            Effect.mapError(toProjectAccessQueryFailed)
        )
        const { access } = yield* peer
            .call('project', projectInternalReadsContract, (client) =>
                client.projectAccess({ projectId, actorId: requesterId })
            )
            .pipe(Effect.mapError(toProjectAccessQueryFailed))
        if (access === null) {
            return yield* new ProjectNotFound({ projectId })
        }
        const role =
            access.ownerId === requesterId ? 'owner' : access.collaboratorRole
        if (role === null || !allowedRoles.includes(role)) {
            return yield* new ProjectAccessDenied({
                message: 'You do not have permission to perform this action',
                projectId,
            })
        }
    })
}

function toView(row: EdgeFunctionRow): EdgeFunctionView {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        name: row.name,
        slug: row.slug,
        runtime: row.runtime as EdgeFunctionRuntime,
        route: row.route,
        domain: row.domain,
        sourceKind: row.sourceKind as EdgeFunctionSourceKind,
        source: row.source,
        envRefs: row.envRefs,
        version: row.version,
        deployedVersion: row.deployedVersion,
        deployedAt: row.deployedAt?.toISOString() ?? null,
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toVersionView(row: EdgeFunctionVersionRow): EdgeFunctionVersionView {
    return {
        id: row.id,
        functionId: row.functionId,
        version: row.version,
        runtime: row.runtime as EdgeFunctionRuntime,
        route: row.route,
        domain: row.domain,
        sourceKind: row.sourceKind as EdgeFunctionSourceKind,
        source: row.source,
        envRefs: row.envRefs,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
    }
}

function toDeploymentView(
    row: EdgeFunctionDeploymentRow
): EdgeFunctionDeploymentView {
    return {
        id: row.id,
        functionId: row.functionId,
        version: row.version,
        action: row.action as EdgeFunctionDeployAction,
        outcome: row.outcome as EdgeFunctionDeploymentOutcome,
        reasonCode: row.reasonCode as EdgeFunctionReasonCode | null,
        detail: row.detail,
        actor: row.actor,
        createdAt: row.createdAt.toISOString(),
    }
}

export type EdgeFunctionServiceShape = {
    readonly list: (input: {
        readonly projectId?: string
        readonly serviceId?: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionView[], unknown, Requirements>
    readonly get: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionView, unknown, Requirements>
    readonly create: (input: {
        readonly body: EdgeFunctionCreateBody
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionView, unknown, Requirements>
    readonly update: (input: {
        readonly id: string
        readonly body: EdgeFunctionUpdateBody
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionView, unknown, Requirements>
    readonly remove: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<void, unknown, Requirements>
    readonly versions: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionVersionView[], unknown, Requirements>
    readonly deploy: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionDeploymentResultView, unknown, Requirements>
    readonly rollback: (input: {
        readonly id: string
        readonly version: number
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionDeploymentResultView, unknown, Requirements>
    readonly deployments: (input: {
        readonly id: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<EdgeFunctionDeploymentView[], unknown, Requirements>
}

export class EdgeFunctionService extends Context.Service<
    EdgeFunctionService,
    EdgeFunctionServiceShape
>()('runtime/EdgeFunctionService') {
    static readonly live = class EdgeFunctionServiceImpl implements EdgeFunctionServiceShape {
        constructor(private readonly peer?: PeerReads) {}

        private assertAccess(
            projectId: string,
            requesterId: string,
            roles: readonly ProjectRole[]
        ): Effect.Effect<
            void,
            ProjectAccessQueryFailed | ProjectNotFound | ProjectAccessDenied
        > {
            return assertProjectAccess(
                this.peer,
                projectId,
                requesterId,
                roles
            )
        }

        private loadForRead(
            id: string,
            requesterId: string
        ): Effect.Effect<
            EdgeFunctionRow,
            unknown,
            EdgeFunctionRepository | EdgeFunctionRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* EdgeFunctionRepository
                const row = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Edge function '${id}' not found`,
                    })
                }
                yield* this.assertAccess(
                    row.projectId,
                    requesterId,
                    EDGE_READ_ROLES
                )
                return row
            })
        }

        private loadForWrite(
            id: string,
            requesterId: string
        ): Effect.Effect<
            EdgeFunctionRow,
            unknown,
            EdgeFunctionRepository | EdgeFunctionRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* EdgeFunctionRepository
                const row = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (row === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Edge function '${id}' not found`,
                    })
                }
                yield* this.assertAccess(
                    row.projectId,
                    requesterId,
                    EDGE_WRITE_ROLES
                )
                return row
            })
        }

        private resolveScope(input: {
            readonly projectId: string
            readonly serviceId?: string | null
        }): Effect.Effect<
            {
                readonly organizationId: string
                readonly projectId: string
                readonly serviceId: string | null
            },
            unknown,
            EdgeFunctionRepository | EdgeFunctionRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* EdgeFunctionRepository
                const organizationId = currentOrganizationId()
                const project = yield* repository
                    .findProjectScope(input.projectId)
                    .pipe(Effect.orDie)
                if (project?.organizationId !== organizationId) {
                    return yield* new RuntimeNotFound({
                        reason: `Project '${input.projectId}' not found`,
                    })
                }
                if (input.serviceId === undefined || input.serviceId === null) {
                    return {
                        organizationId,
                        projectId: input.projectId,
                        serviceId: null,
                    }
                }
                const service = yield* repository
                    .findServiceScope(input.serviceId)
                    .pipe(Effect.orDie)
                if (
                    service?.organizationId !== organizationId ||
                    service.projectId !== input.projectId
                ) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' not found in this project`,
                    })
                }
                return {
                    organizationId,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                }
            })
        }

        /**
         * One provider call, one ledger row.
         *
         * The ledger is written before the deployed pointer moves: if the update
         * fails the provider's success is still visible, and the next deploy
         * converges the pointer. A refusal or failure never touches the pointer.
         */
        private attemptDeployment(input: {
            readonly row: EdgeFunctionRow
            readonly snapshot: EdgeFunctionVersionRow
            readonly action: EdgeFunctionDeployAction
            readonly actor: string
        }): Effect.Effect<
            EdgeFunctionDeploymentResultView,
            unknown,
            | EdgeFunctionRepository
            | EdgeFunctionRepositoryRequirements
            | EdgeFunctionProviderPort
        > {
            return Effect.gen(function* () {
                const provider = yield* EdgeFunctionProviderPort
                const outcome: EdgeProviderOutcome = yield* provider.deploy({
                    function: {
                        id: input.row.id,
                        name: input.row.name,
                        slug: input.row.slug,
                        organizationId: input.row.organizationId,
                        projectId: input.row.projectId,
                        serviceId: input.row.serviceId,
                        runtime: input.snapshot.runtime,
                        route: input.snapshot.route,
                        domain: input.snapshot.domain,
                        sourceKind: input.snapshot.sourceKind,
                        source: input.snapshot.source,
                        envRefs: input.snapshot.envRefs,
                    },
                    version: input.snapshot.version,
                    action: input.action,
                    target: {
                        route: input.snapshot.route,
                        domain: input.snapshot.domain,
                        runtime: input.snapshot.runtime,
                    },
                })
                const mapped = providerOutcomeOf(outcome)
                const repository = yield* EdgeFunctionRepository
                const deployment = yield* repository
                    .createDeployment({
                        functionId: input.row.id,
                        version: input.snapshot.version,
                        action: input.action,
                        outcome: mapped.outcome,
                        reasonCode: mapped.reasonCode,
                        detail: outcome.detail,
                        actor: input.actor,
                    })
                    .pipe(Effect.orDie)
                if (mapped.outcome === 'deployed') {
                    yield* repository
                        .markDeployed(
                            input.row.id,
                            input.snapshot.version,
                            new Date()
                        )
                        .pipe(Effect.orDie)
                }
                return {
                    action: input.action,
                    outcome: mapped.outcome,
                    reasonCode: mapped.reasonCode,
                    detail: outcome.detail,
                    version: input.snapshot.version,
                    deployedVersion:
                        mapped.outcome === 'deployed'
                            ? input.snapshot.version
                            : input.row.deployedVersion,
                    deploymentId: deployment.id,
                }
            })
        }

        private recordRefusal(input: {
            readonly row: EdgeFunctionRow
            readonly version: number
            readonly action: EdgeFunctionDeployAction
            readonly reason: string
            readonly actor: string
        }): Effect.Effect<
            EdgeFunctionDeploymentResultView,
            unknown,
            EdgeFunctionRepository | EdgeFunctionRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* EdgeFunctionRepository
                const detail = { reason: input.reason }
                const deployment = yield* repository
                    .createDeployment({
                        functionId: input.row.id,
                        version: input.version,
                        action: input.action,
                        outcome: 'refused',
                        reasonCode: 'invalid_target',
                        detail,
                        actor: input.actor,
                    })
                    .pipe(Effect.orDie)
                return {
                    action: input.action,
                    outcome: 'refused' as const,
                    reasonCode: 'invalid_target' as const,
                    detail,
                    version: input.version,
                    deployedVersion: input.row.deployedVersion,
                    deploymentId: deployment.id,
                }
            })
        }

        list(
            input: Parameters<EdgeFunctionServiceShape['list']>[0]
        ): ReturnType<EdgeFunctionServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* EdgeFunctionRepository
                const organizationId = currentOrganizationId()
                let projectId = input.projectId
                if (input.serviceId !== undefined) {
                    const service = yield* repository
                        .findServiceScope(input.serviceId)
                        .pipe(Effect.orDie)
                    if (service?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    }
                    if (
                        projectId !== undefined &&
                        projectId !== service.projectId
                    ) {
                        return yield* new RuntimeInvalid({
                            reason: 'serviceId belongs to a different project than projectId',
                        })
                    }
                    projectId = service.projectId
                }
                if (projectId !== undefined) {
                    const project = yield* repository
                        .findProjectScope(projectId)
                        .pipe(Effect.orDie)
                    if (project?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Project '${projectId}' not found`,
                        })
                    }
                    yield* this.assertAccess(
                        projectId,
                        input.requesterId,
                        EDGE_READ_ROLES
                    )
                }
                const rows = yield* repository
                    .list({
                        organizationId,
                        ...(projectId === undefined ? {} : { projectId }),
                        ...(input.serviceId === undefined
                            ? {}
                            : { serviceId: input.serviceId }),
                        limit: input.limit,
                    })
                    .pipe(Effect.orDie)
                return rows.map(toView)
            })
        }

        get(
            input: Parameters<EdgeFunctionServiceShape['get']>[0]
        ): ReturnType<EdgeFunctionServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                return toView(
                    yield* this.loadForRead(input.id, input.requesterId)
                )
            })
        }

        create(
            input: Parameters<EdgeFunctionServiceShape['create']>[0]
        ): ReturnType<EdgeFunctionServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* EdgeFunctionRepository
                const body = input.body
                const scope = yield* this.resolveScope({
                    projectId: body.projectId,
                    ...(body.serviceId === undefined
                        ? {}
                        : { serviceId: body.serviceId }),
                })
                yield* this.assertAccess(
                    scope.projectId,
                    input.requesterId,
                    EDGE_WRITE_ROLES
                )
                const envRefs = validateEnvRefs(body.envRefs ?? [])
                if (!envRefs.ok) {
                    return yield* new RuntimeInvalid({ reason: envRefs.reason })
                }
                const existing = yield* repository
                    .findBySlug(scope.projectId, body.slug)
                    .pipe(Effect.orDie)
                if (existing !== null) {
                    return yield* new RuntimeConflict({
                        reason: `Slug '${body.slug}' is already used in this project`,
                    })
                }
                const row = yield* repository
                    .create({
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: scope.serviceId,
                        name: body.name,
                        slug: body.slug,
                        runtime: body.runtime,
                        route: body.route,
                        domain: body.domain.toLowerCase(),
                        sourceKind: body.sourceKind ?? 'inline',
                        source: body.source,
                        envRefs: envRefs.refs,
                        createdBy: input.requesterId,
                    })
                    .pipe(Effect.orDie)
                return toView(row)
            })
        }

        update(
            input: Parameters<EdgeFunctionServiceShape['update']>[0]
        ): ReturnType<EdgeFunctionServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const body = input.body
                const envRefs =
                    body.envRefs === undefined
                        ? undefined
                        : validateEnvRefs(body.envRefs)
                if (envRefs !== undefined && !envRefs.ok) {
                    return yield* new RuntimeInvalid({ reason: envRefs.reason })
                }
                const next = edgeSnapshotFrom(current, {
                    ...(body.runtime === undefined
                        ? {}
                        : { runtime: body.runtime }),
                    ...(body.route === undefined ? {} : { route: body.route }),
                    ...(body.domain === undefined
                        ? {}
                        : { domain: body.domain.toLowerCase() }),
                    ...(body.sourceKind === undefined
                        ? {}
                        : { sourceKind: body.sourceKind }),
                    ...(body.source === undefined
                        ? {}
                        : { source: body.source }),
                    ...(envRefs === undefined ? {} : { envRefs: envRefs.refs }),
                })
                const bumpVersion = !snapshotsEqual(
                    {
                        runtime: current.runtime,
                        route: current.route,
                        domain: current.domain,
                        sourceKind: current.sourceKind,
                        source: current.source,
                        envRefs: current.envRefs,
                    },
                    next
                )
                const patch: EdgeFunctionUpdateInput = {
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.runtime === undefined
                        ? {}
                        : { runtime: body.runtime }),
                    ...(body.route === undefined ? {} : { route: body.route }),
                    ...(body.domain === undefined
                        ? {}
                        : { domain: body.domain.toLowerCase() }),
                    ...(body.sourceKind === undefined
                        ? {}
                        : { sourceKind: body.sourceKind }),
                    ...(body.source === undefined
                        ? {}
                        : { source: body.source }),
                    ...(envRefs === undefined ? {} : { envRefs: envRefs.refs }),
                    updatedBy: input.requesterId,
                }
                const repository = yield* EdgeFunctionRepository
                const updated = yield* repository
                    .update(
                        input.id,
                        body.expectedRowVersion,
                        patch,
                        bumpVersion
                    )
                    .pipe(Effect.orDie)
                if (updated === null) {
                    return yield* new RuntimeConflict({
                        reason: 'The edge function changed since it was read; reload it and retry',
                    })
                }
                return toView(updated)
            })
        }

        remove(
            input: Parameters<EdgeFunctionServiceShape['remove']>[0]
        ): ReturnType<EdgeFunctionServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForWrite(input.id, input.requesterId)
                const repository = yield* EdgeFunctionRepository
                yield* repository
                    .remove(input.id, currentOrganizationId())
                    .pipe(Effect.orDie)
            })
        }

        versions(
            input: Parameters<EdgeFunctionServiceShape['versions']>[0]
        ): ReturnType<EdgeFunctionServiceShape['versions']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForRead(input.id, input.requesterId)
                const repository = yield* EdgeFunctionRepository
                const rows = yield* repository
                    .listVersions(row.id)
                    .pipe(Effect.orDie)
                return rows.map(toVersionView)
            })
        }

        deploy(
            input: Parameters<EdgeFunctionServiceShape['deploy']>[0]
        ): ReturnType<EdgeFunctionServiceShape['deploy']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const repository = yield* EdgeFunctionRepository
                const snapshot = yield* repository
                    .findVersion(row.id, row.version)
                    .pipe(Effect.orDie)
                if (snapshot === null) {
                    return yield* this.recordRefusal({
                        row,
                        version: row.version,
                        action: 'deploy',
                        reason: `Version ${String(row.version)} has no stored snapshot`,
                        actor: input.requesterId,
                    })
                }
                return yield* this.attemptDeployment({
                    row,
                    snapshot,
                    action: 'deploy',
                    actor: input.requesterId,
                })
            })
        }

        rollback(
            input: Parameters<EdgeFunctionServiceShape['rollback']>[0]
        ): ReturnType<EdgeFunctionServiceShape['rollback']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const repository = yield* EdgeFunctionRepository
                const deployed = yield* repository
                    .deployedVersions(row.id)
                    .pipe(Effect.orDie)
                const issue = rollbackTargetIssue({
                    version: input.version,
                    currentVersion: row.version,
                    deployedVersions: deployed,
                })
                if (issue !== null) {
                    return yield* this.recordRefusal({
                        row,
                        version: input.version,
                        action: 'rollback',
                        reason: issue,
                        actor: input.requesterId,
                    })
                }
                const snapshot = yield* repository
                    .findVersion(row.id, input.version)
                    .pipe(Effect.orDie)
                if (snapshot === null) {
                    return yield* this.recordRefusal({
                        row,
                        version: input.version,
                        action: 'rollback',
                        reason: `Version ${String(input.version)} has no stored snapshot`,
                        actor: input.requesterId,
                    })
                }
                return yield* this.attemptDeployment({
                    row,
                    snapshot,
                    action: 'rollback',
                    actor: input.requesterId,
                })
            })
        }

        deployments(
            input: Parameters<EdgeFunctionServiceShape['deployments']>[0]
        ): ReturnType<EdgeFunctionServiceShape['deployments']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.loadForRead(input.id, input.requesterId)
                const repository = yield* EdgeFunctionRepository
                const rows = yield* repository
                    .listDeployments(row.id, input.limit)
                    .pipe(Effect.orDie)
                return rows.map(toDeploymentView)
            })
        }
    }
}
