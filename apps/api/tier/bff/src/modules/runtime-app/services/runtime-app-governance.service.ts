import { ORPCError } from '@orpc/client'
import { Context, Effect } from 'effect'

import type {
    RuntimeGovernanceAuditAllApplyInput,
    RuntimeGovernanceAuditApplyInput,
    RuntimeGovernanceAuditCheckpointCreateAll,
    RuntimeGovernanceAuditCheckpointCreated,
    RuntimeGovernanceAuditCheckpoints,
    RuntimeGovernanceAuditCheckpointsAll,
    RuntimeGovernanceAuditExport,
    RuntimeGovernanceAuditExportAll,
    RuntimeGovernanceAuditRetentionApplyAll,
    RuntimeGovernanceAuditRetentionApplyResult,
    RuntimeGovernanceAuditRetentionPolicy,
    RuntimeGovernanceAuditRetentionPolicyEnvelope,
    RuntimeGovernanceAuditRetentionPolicySet,
    RuntimeGovernanceAuditRetentionStats,
    RuntimeGovernanceAuditRetentionStatsAll,
    RuntimeGovernanceAuditVerification,
    RuntimeGovernanceAuditVerifyAll,
    RuntimeGovernanceNodeQuery,
    RuntimeGovernanceQuotaDeleteResult,
    RuntimeGovernanceQuotaEffective,
    RuntimeGovernanceQuotaEffectiveQuery,
    RuntimeGovernanceQuotaPolicy,
    RuntimeGovernanceQuotaPolicyCreate,
    RuntimeGovernanceQuotaPolicyList,
    RuntimeGovernanceQuotaPolicyListQuery,
    RuntimeGovernanceQuotaPolicyUpdate,
} from '@deployer/bff-contracts'
import { runtimeGovernanceContract } from '@deployer/runtime-contracts'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppGovernanceClientsPort } from '../runtime-app-governance.clients.port'

const PROXY_MANUAL_PATH =
    'Verify the runtime service is reachable (apiServiceUrl runtime / MESH_SERVICE_RELAY) and retry.'

function proxyUnavailable(reason: string): ORPCError<
    'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
    {
        readonly statusCode: number
        readonly code: string
        readonly message: string
        readonly orpcCode: string
        readonly dependency: string
        readonly manualPath: string
        readonly reason: string
    }
> {
    const message = `Runtime governance proxy is unavailable (${reason}). ${PROXY_MANUAL_PATH}`
    return new ORPCError('RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE', {
        message,
        data: {
            statusCode: 503,
            code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            message,
            orpcCode: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
            dependency: 'runtime governance API',
            manualPath: PROXY_MANUAL_PATH,
            reason,
        },
    })
}

const PASSTHROUGH_CODES = new Set([
    'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
    'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
])

const mapRuntimeError = (error: unknown): unknown => {
    if (
        error instanceof ORPCError &&
        typeof error.code === 'string' &&
        PASSTHROUGH_CODES.has(error.code)
    ) {
        return error
    }
    return proxyUnavailable('runtime_unreachable')
}

export type RuntimeAppGovernanceServiceShape = {
    readonly listQuotaPolicies: (
        filter: RuntimeGovernanceQuotaPolicyListQuery
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicyList,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly getQuotaPolicy: (
        id: string
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly createQuotaPolicy: (
        actorId: string,
        input: RuntimeGovernanceQuotaPolicyCreate
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly updateQuotaPolicy: (
        actorId: string,
        id: string,
        input: RuntimeGovernanceQuotaPolicyUpdate
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly deleteQuotaPolicy: (
        id: string,
        revision: number
    ) => Effect.Effect<
        RuntimeGovernanceQuotaDeleteResult,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly effectiveQuotaPolicy: (
        query: RuntimeGovernanceQuotaEffectiveQuery
    ) => Effect.Effect<
        RuntimeGovernanceQuotaEffective,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly verifyAudit: (
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditVerification,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly exportAudit: (
        actorId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditExport,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly listAuditCheckpoints: (
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpoints,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly createAuditCheckpoint: (
        actorId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpointCreated,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly getRetentionPolicy: (
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionPolicyEnvelope,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly setRetentionPolicy: (
        actorId: string,
        input: RuntimeGovernanceAuditRetentionPolicySet
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionPolicy,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly retentionStats: (
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionStats,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly applyRetention: (
        actorId: string,
        input: RuntimeGovernanceAuditApplyInput
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionApplyResult,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly verifyAuditAll: () => Effect.Effect<
        RuntimeGovernanceAuditVerifyAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly exportAuditAll: (
        actorId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditExportAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly listAuditCheckpointsAll: () => Effect.Effect<
        RuntimeGovernanceAuditCheckpointsAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly createAuditCheckpointAll: (
        actorId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpointCreateAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly retentionStatsAll: () => Effect.Effect<
        RuntimeGovernanceAuditRetentionStatsAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
    readonly retentionApplyAll: (
        actorId: string,
        input: RuntimeGovernanceAuditAllApplyInput
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionApplyAll,
        unknown,
        RuntimeAppGovernanceClientsPort
    >
}

type NodeQuery = RuntimeGovernanceNodeQuery

function nodeQuery(nodeId: string | undefined): NodeQuery {
    return nodeId === undefined ? {} : { nodeId }
}

/**
 * Proxy for the runtime service's governance control plane.
 *
 * The BFF has no admin socket to talk to node agents; it forwards the caller's
 * identity (via the service-client registry) and tenant to the runtime, which
 * owns the persisted policies and the node-agent admin link. Unreachable or
 * untyped transport failures become a typed 503 naming the dependency and
 * manual path; never an empty/healthy result.
 */
export class RuntimeAppGovernanceService extends Context.Service<
    RuntimeAppGovernanceService,
    RuntimeAppGovernanceServiceShape
>()('bff/RuntimeAppGovernanceService') {
    static readonly live = class RuntimeAppGovernanceServiceImpl implements RuntimeAppGovernanceServiceShape {
        listQuotaPolicies(
            filter: RuntimeGovernanceQuotaPolicyListQuery
        ): ReturnType<RuntimeAppGovernanceServiceShape['listQuotaPolicies']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .list({
                        query: { ...filter, organizationId },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        getQuotaPolicy(
            id: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['getQuotaPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .get({
                        params: { id },
                        query: { organizationId },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        createQuotaPolicy(
            actorId: string,
            input: RuntimeGovernanceQuotaPolicyCreate
        ): ReturnType<RuntimeAppGovernanceServiceShape['createQuotaPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .create({
                        ...input,
                        organizationId,
                        actorId,
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        updateQuotaPolicy(
            actorId: string,
            id: string,
            input: RuntimeGovernanceQuotaPolicyUpdate
        ): ReturnType<RuntimeAppGovernanceServiceShape['updateQuotaPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .update({
                        params: { id },
                        body: {
                            ...input,
                            organizationId,
                            actorId,
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        deleteQuotaPolicy(
            id: string,
            revision: number
        ): ReturnType<RuntimeAppGovernanceServiceShape['deleteQuotaPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .delete({
                        params: { id },
                        query: { organizationId, revision },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        effectiveQuotaPolicy(
            query: RuntimeGovernanceQuotaEffectiveQuery
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['effectiveQuotaPolicy']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.quota
                    .effective({
                        query: { ...query, organizationId },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        verifyAudit(
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['verifyAudit']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .verify({
                        body: {
                            organizationId,
                            ...nodeQuery(nodeId),
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        exportAudit(
            actorId: string,
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['exportAudit']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .export({
                        body: {
                            organizationId,
                            actorId,
                            ...nodeQuery(nodeId),
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        listAuditCheckpoints(
            nodeId?: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['listAuditCheckpoints']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.checkpoints
                    .list({
                        query: { organizationId, ...nodeQuery(nodeId) },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        createAuditCheckpoint(
            actorId: string,
            nodeId?: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['createAuditCheckpoint']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.checkpoints
                    .create({
                        body: {
                            organizationId,
                            actorId,
                            ...nodeQuery(nodeId),
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        getRetentionPolicy(
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['getRetentionPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.retention
                    .policyGet({
                        query: { organizationId, ...nodeQuery(nodeId) },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        setRetentionPolicy(
            actorId: string,
            input: RuntimeGovernanceAuditRetentionPolicySet
        ): ReturnType<RuntimeAppGovernanceServiceShape['setRetentionPolicy']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.retention
                    .policySet({
                        body: {
                            ...input,
                            organizationId,
                            actorId,
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        retentionStats(
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionStats']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.retention
                    .stats({
                        query: { organizationId, ...nodeQuery(nodeId) },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        applyRetention(
            actorId: string,
            input: RuntimeGovernanceAuditApplyInput
        ): ReturnType<RuntimeAppGovernanceServiceShape['applyRetention']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.retention
                    .apply({
                        body: {
                            ...input,
                            organizationId,
                            actorId,
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        verifyAuditAll(): ReturnType<
            RuntimeAppGovernanceServiceShape['verifyAuditAll']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .verifyAll({ body: { organizationId } })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        exportAuditAll(
            actorId: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['exportAuditAll']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .exportAll({
                        body: { organizationId, actorId },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        listAuditCheckpointsAll(): ReturnType<
            RuntimeAppGovernanceServiceShape['listAuditCheckpointsAll']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.checkpointsAll
                    .list({ query: { organizationId } })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        createAuditCheckpointAll(
            actorId: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['createAuditCheckpointAll']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit.checkpointsAll
                    .create({
                        body: { organizationId, actorId },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        retentionStatsAll(): ReturnType<
            RuntimeAppGovernanceServiceShape['retentionStatsAll']
        > {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .retentionStatsAll({ query: { organizationId } })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }

        retentionApplyAll(
            actorId: string,
            input: RuntimeGovernanceAuditAllApplyInput
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionApplyAll']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const port = yield* RuntimeAppGovernanceClientsPort
                const runtime = port.effectFor(
                    'runtime',
                    runtimeGovernanceContract
                )
                return yield* runtime.audit
                    .retentionApplyAll({
                        body: {
                            ...input,
                            organizationId,
                            actorId,
                        },
                    })
                    .pipe(Effect.mapError(mapRuntimeError))
            })
        }
    }
}
