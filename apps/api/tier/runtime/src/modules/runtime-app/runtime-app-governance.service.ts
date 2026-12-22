import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    runtimeGovernanceQuotaLimitsSchema,
    runtimeGovernanceQuotaScopeRefinement,
    type RuntimeGovernanceAuditCheckpoint,
    type RuntimeGovernanceAuditCheckpointCreateAll,
    type RuntimeGovernanceAuditCheckpointCreated,
    type RuntimeGovernanceAuditCheckpoints,
    type RuntimeGovernanceAuditCheckpointsAll,
    type RuntimeGovernanceAuditExport,
    type RuntimeGovernanceAuditExportAll,
    type RuntimeGovernanceAuditFanoutFailure,
    type RuntimeGovernanceAuditRetentionApplyAll,
    type RuntimeGovernanceAuditRetentionApplyResult,
    type RuntimeGovernanceAuditRetentionPolicy,
    type RuntimeGovernanceAuditRetentionPolicyEnvelope,
    type RuntimeGovernanceAuditRetentionStats,
    type RuntimeGovernanceAuditRetentionStatsAll,
    type RuntimeGovernanceAuditVerification,
    type RuntimeGovernanceAuditVerifyAll,
    type RuntimeGovernanceQuotaEffective,
    type RuntimeGovernanceQuotaLimits,
    type RuntimeGovernanceQuotaPolicy,
    type RuntimeGovernanceQuotaPolicyList,
    type RuntimeGovernanceQuotaScopeKind,
} from '@deployer/runtime-contracts'

import {
    NODE_AGENT_ADMIN_SOCKET_DEPENDENCY,
    NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH,
    RuntimeAppGovernanceConflictError,
    RuntimeAppGovernanceInvalidError,
    RuntimeAppGovernanceNotFoundError,
    runtimeGovernanceDependencyUnavailableError,
    runtimeGovernancePreconditionError,
} from './runtime-app-governance.errors'
import {
    NodeAgentGovernancePort,
    type NodeAgentGovernancePortShape,
    type NodeAgentGovernanceUnavailableError,
    type NodeAgentRawRetentionStats,
} from './runtime-app-governance.node-gateway'
import { RuntimeAppGovernanceRepository } from './runtime-app-governance.repository'

export const RUNTIME_GOVERNANCE_QUOTA_DEFAULTS: RuntimeGovernanceQuotaLimits = {
    requestWindowMs: 60_000,
    requestMax: 120,
    mutationWindowMs: 60_000,
    mutationMax: 30,
    maxConcurrency: 8,
    maxStreams: 2,
    leaseRetryAfterMs: 1_000,
}

const SCOPE_SPECIFICITY: Readonly<
    Record<RuntimeGovernanceQuotaScopeKind, number>
> = {
    workload: 5,
    service: 4,
    environment: 3,
    project: 2,
    organization: 1,
}

const repoFailure = () =>
    runtimeGovernanceDependencyUnavailableError({
        dependency: 'platform database',
        manualPath:
            'Apply migration 0290_runtime_governance and verify the platform Postgres connection.',
        reason: 'store_unavailable',
    })

const fromRepo = <A>(
    run: () => Promise<A>
): Effect.Effect<A, ReturnType<typeof repoFailure>> =>
    Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await run()
            signal.throwIfAborted()
            return result
        },
        catch: () => repoFailure(),
    })

const mapNodeError = (error: NodeAgentGovernanceUnavailableError) =>
    runtimeGovernanceDependencyUnavailableError({
        dependency: error.dependency,
        manualPath: error.manualPath,
        reason: error.reason,
    })

const nodeCall = <A>(
    effect: Effect.Effect<A, NodeAgentGovernanceUnavailableError>
): Effect.Effect<
    A,
    ReturnType<typeof runtimeGovernanceDependencyUnavailableError>
> => effect.pipe(Effect.mapError(mapNodeError))

const assertNodeId = (
    expected: string | undefined,
    actual: string
): Effect.Effect<void, unknown> =>
    expected !== undefined && expected !== actual
        ? Effect.fail(
              runtimeGovernancePreconditionError({
                  dependency: NODE_AGENT_ADMIN_SOCKET_DEPENDENCY,
                  manualPath: NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH,
                  reason: 'node_id_mismatch',
              })
          )
        : Effect.void

const parseLimits = (
    limits: RuntimeGovernanceQuotaLimits
): Effect.Effect<
    RuntimeGovernanceQuotaLimits,
    RuntimeAppGovernanceInvalidError
> =>
    Effect.try({
        try: () => runtimeGovernanceQuotaLimitsSchema.parse(limits),
        catch: () =>
            new RuntimeAppGovernanceInvalidError({
                reason: 'Quota limits are invalid.',
            }),
    })

const scopeFields = (
    organizationId: string,
    input: {
        readonly scopeKind: RuntimeGovernanceQuotaScopeKind
        readonly projectId: string | null
        readonly environmentId: string | null
        readonly serviceId: string | null
        readonly workloadId: string | null
    }
):
    | {
          readonly ok: true
          readonly scopeRef: string
      }
    | { readonly ok: false; readonly reason: string } => {
    const reason = runtimeGovernanceQuotaScopeRefinement(input)
    if (reason !== null) return { ok: false, reason }
    switch (input.scopeKind) {
        case 'organization':
            return { ok: true, scopeRef: organizationId }
        case 'project':
            return { ok: true, scopeRef: input.projectId ?? '' }
        case 'environment':
            return { ok: true, scopeRef: input.environmentId ?? '' }
        case 'service':
            return { ok: true, scopeRef: input.serviceId ?? '' }
        case 'workload':
            return { ok: true, scopeRef: input.workloadId ?? '' }
    }
}

const mapStats = (
    nodeId: string,
    stats: NodeAgentRawRetentionStats
): RuntimeGovernanceAuditRetentionStats => ({
    nodeId,
    eventCount: stats.eventCount,
    bytes: stats.bytes,
    oldestSeq: stats.oldestSeq,
    newestSeq: stats.newestSeq,
    oldestOccurredAt:
        stats.oldestOccurredAt === null
            ? null
            : new Date(stats.oldestOccurredAt).toISOString(),
    newestOccurredAt:
        stats.newestOccurredAt === null
            ? null
            : new Date(stats.newestOccurredAt).toISOString(),
    checkpointCount: stats.checkpointCount,
    prunedCount: stats.prunedCount,
})

const stringField = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined

const toFanoutFailure = (
    nodeId: string,
    error: unknown
): RuntimeGovernanceAuditFanoutFailure => {
    const record =
        typeof error === 'object' && error !== null
            ? (error as Record<string, unknown>)
            : {}
    const data =
        typeof record.data === 'object' && record.data !== null
            ? (record.data as Record<string, unknown>)
            : {}
    const rawCode = stringField(record.code)
    const message =
        stringField(data.message) ??
        (error instanceof Error && error.message.length > 0
            ? error.message
            : `Runtime governance operation failed on node '${nodeId}'`)
    return {
        nodeId,
        code:
            rawCode === 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED'
                ? 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED'
                : 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
        dependency:
            stringField(data.dependency) ??
            stringField(record.dependency) ??
            NODE_AGENT_ADMIN_SOCKET_DEPENDENCY,
        manualPath:
            stringField(data.manualPath) ??
            stringField(record.manualPath) ??
            NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH,
        reason:
            stringField(data.reason) ??
            stringField(record.reason) ??
            (error instanceof Error && error.message.length > 0
                ? error.message
                : 'unknown_error'),
        message,
    }
}

const runFanout = <A, R>(
    port: NodeAgentGovernancePortShape,
    call: (nodeId: string | undefined) => Effect.Effect<A, unknown, R>
): Effect.Effect<
    {
        readonly ok: boolean
        readonly successes: A[]
        readonly failures: RuntimeGovernanceAuditFanoutFailure[]
    },
    unknown,
    R
> =>
    Effect.gen(function* () {
        const nodes = yield* nodeCall(port.nodes())
        if (nodes.length <= 1) {
            const value = yield* call(nodes[0])
            return { ok: true, successes: [value], failures: [] }
        }
        const outcomes = yield* Effect.all(
            nodes.map((nodeId) =>
                call(nodeId).pipe(
                    Effect.map((value) => ({ ok: true as const, value })),
                    Effect.catch((error) =>
                        Effect.succeed({
                            ok: false as const,
                            failure: toFanoutFailure(nodeId, error),
                        })
                    )
                )
            ),
            { concurrency: 'unbounded' }
        )
        const successes: A[] = []
        const failures: RuntimeGovernanceAuditFanoutFailure[] = []
        for (const outcome of outcomes) {
            if (outcome.ok) successes.push(outcome.value)
            else failures.push(outcome.failure)
        }
        return { ok: failures.length === 0, successes, failures }
    })

export type RuntimeAppGovernanceServiceShape = {
    readonly quotaList: (
        organizationId: string,
        filter: {
            readonly scopeKind?: RuntimeGovernanceQuotaScopeKind
            readonly projectId?: string
            readonly serviceId?: string
            readonly workloadId?: string
            readonly enabled?: boolean
        }
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicyList,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly quotaGet: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly quotaCreate: (
        organizationId: string,
        actorId: string,
        input: {
            readonly scopeKind: RuntimeGovernanceQuotaScopeKind
            readonly projectId: string | null
            readonly environmentId: string | null
            readonly serviceId: string | null
            readonly workloadId: string | null
            readonly limits: RuntimeGovernanceQuotaLimits
            readonly enabled: boolean
        }
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly quotaUpdate: (
        organizationId: string,
        actorId: string,
        id: string,
        input: {
            readonly limits?: RuntimeGovernanceQuotaLimits
            readonly enabled?: boolean
            readonly revision: number
        }
    ) => Effect.Effect<
        RuntimeGovernanceQuotaPolicy,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly quotaDelete: (
        organizationId: string,
        id: string,
        revision: number
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly quotaEffective: (
        organizationId: string,
        input: {
            readonly projectId?: string
            readonly environmentId?: string
            readonly serviceId?: string
            readonly workloadId?: string
        }
    ) => Effect.Effect<
        RuntimeGovernanceQuotaEffective,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly auditVerify: (
        organizationId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditVerification,
        unknown,
        NodeAgentGovernancePort
    >
    readonly auditExport: (
        organizationId: string,
        actorId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditExport,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly auditCheckpointsList: (
        organizationId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpoints,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly auditCheckpointCreate: (
        organizationId: string,
        actorId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpointCreated,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly retentionPolicyGet: (
        organizationId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionPolicyEnvelope,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly retentionPolicySet: (
        organizationId: string,
        actorId: string,
        input: {
            readonly nodeId?: string | null
            readonly maxAgeMs?: number | null
            readonly maxEvents?: number | null
            readonly maxBytes?: number | null
            readonly enabled: boolean
            readonly revision?: number
        }
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionPolicy,
        unknown,
        RuntimeAppGovernanceRepository
    >
    readonly retentionStats: (
        organizationId: string,
        nodeId?: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionStats,
        unknown,
        NodeAgentGovernancePort
    >
    readonly retentionApply: (
        organizationId: string,
        actorId: string,
        input: {
            readonly nodeId?: string
            readonly dryRun: boolean
        }
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionApplyResult,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly auditVerifyAll: (
        organizationId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditVerifyAll,
        unknown,
        NodeAgentGovernancePort
    >
    readonly auditExportAll: (
        organizationId: string,
        actorId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditExportAll,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly auditCheckpointsListAll: (
        organizationId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpointsAll,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly auditCheckpointCreateAll: (
        organizationId: string,
        actorId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditCheckpointCreateAll,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
    readonly retentionStatsAll: (
        organizationId: string
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionStatsAll,
        unknown,
        NodeAgentGovernancePort
    >
    readonly retentionApplyAll: (
        organizationId: string,
        actorId: string,
        input: { readonly dryRun: boolean }
    ) => Effect.Effect<
        RuntimeGovernanceAuditRetentionApplyAll,
        unknown,
        RuntimeAppGovernanceRepository | NodeAgentGovernancePort
    >
}

export class RuntimeAppGovernanceService extends Context.Service<
    RuntimeAppGovernanceService,
    RuntimeAppGovernanceServiceShape
>()('runtime/RuntimeAppGovernanceService') {
    static readonly live = class RuntimeAppGovernanceServiceImpl implements RuntimeAppGovernanceServiceShape {
        quotaList(
            organizationId: string,
            filter: {
                readonly scopeKind?: RuntimeGovernanceQuotaScopeKind
                readonly projectId?: string
                readonly serviceId?: string
                readonly workloadId?: string
                readonly enabled?: boolean
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaList']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const policies = yield* fromRepo(() =>
                    repository.listQuotaPolicies(organizationId, filter)
                )
                return { policies }
            })
        }

        quotaGet(
            organizationId: string,
            id: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaGet']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const policy = yield* fromRepo(() =>
                    repository.getQuotaPolicy(organizationId, id)
                )
                if (policy === null) {
                    return yield* new RuntimeAppGovernanceNotFoundError({
                        resource: 'runtime quota policy',
                        id,
                    })
                }
                return policy
            })
        }

        quotaCreate(
            organizationId: string,
            actorId: string,
            input: {
                readonly scopeKind: RuntimeGovernanceQuotaScopeKind
                readonly projectId: string | null
                readonly environmentId: string | null
                readonly serviceId: string | null
                readonly workloadId: string | null
                readonly limits: RuntimeGovernanceQuotaLimits
                readonly enabled: boolean
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaCreate']> {
            return Effect.gen(function* () {
                const scope = scopeFields(organizationId, input)
                if (!scope.ok) {
                    return yield* new RuntimeAppGovernanceInvalidError({
                        reason: scope.reason,
                    })
                }
                const limits = yield* parseLimits(input.limits)
                const repository = yield* RuntimeAppGovernanceRepository
                const owns = async (): Promise<boolean> => {
                    switch (input.scopeKind) {
                        case 'organization':
                            return true
                        case 'project': {
                            const owner =
                                await repository.findProjectOrganization(
                                    input.projectId ?? ''
                                )
                            return owner === organizationId
                        }
                        case 'environment': {
                            const owner =
                                await repository.findEnvironmentOrganization(
                                    input.environmentId ?? ''
                                )
                            return owner === organizationId
                        }
                        case 'service': {
                            const owner =
                                await repository.findServiceOrganization(
                                    input.serviceId ?? ''
                                )
                            return owner === organizationId
                        }
                        case 'workload': {
                            const owner =
                                await repository.findWorkloadOrganization(
                                    input.workloadId ?? ''
                                )
                            return owner === organizationId
                        }
                    }
                }
                // Ownership failures are validation refusals, not store failures.
                const owned = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await owns()
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => repoFailure(),
                })
                if (!owned) {
                    return yield* new RuntimeAppGovernanceInvalidError({
                        reason: `The ${input.scopeKind} target does not belong to this organization.`,
                    })
                }
                const existing = yield* fromRepo(() =>
                    repository.findActiveQuotaPolicyByScope(
                        organizationId,
                        input.scopeKind,
                        scope.scopeRef
                    )
                )
                if (existing !== null) {
                    return yield* new RuntimeAppGovernanceConflictError({
                        reason: `An active ${input.scopeKind} runtime quota policy already exists at this scope.`,
                    })
                }
                return yield* fromRepo(() =>
                    repository.insertQuotaPolicy({
                        organizationId,
                        scopeKind: input.scopeKind,
                        scopeRef: scope.scopeRef,
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                        serviceId: input.serviceId,
                        workloadId: input.workloadId,
                        limits,
                        enabled: input.enabled,
                        createdBy: actorId,
                        updatedBy: actorId,
                    })
                )
            })
        }

        quotaUpdate(
            organizationId: string,
            actorId: string,
            id: string,
            input: {
                readonly limits?: RuntimeGovernanceQuotaLimits
                readonly enabled?: boolean
                readonly revision: number
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaUpdate']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const current = yield* fromRepo(() =>
                    repository.getQuotaPolicy(organizationId, id)
                )
                if (current === null) {
                    return yield* new RuntimeAppGovernanceNotFoundError({
                        resource: 'runtime quota policy',
                        id,
                    })
                }
                const limits =
                    input.limits === undefined
                        ? undefined
                        : yield* parseLimits(input.limits)
                if (current.enabled === false && input.enabled === true) {
                    const active = yield* fromRepo(() =>
                        repository.findActiveQuotaPolicyByScope(
                            organizationId,
                            current.scopeKind,
                            current.scopeRef
                        )
                    )
                    if (active !== null && active.id !== id) {
                        return yield* new RuntimeAppGovernanceConflictError({
                            reason: 'Another active runtime quota policy already exists at this scope.',
                        })
                    }
                }
                const updated = yield* fromRepo(() =>
                    repository.updateQuotaPolicy(
                        organizationId,
                        id,
                        {
                            ...(limits === undefined ? {} : { limits }),
                            ...(input.enabled === undefined
                                ? {}
                                : { enabled: input.enabled }),
                            updatedBy: actorId,
                        },
                        input.revision
                    )
                )
                if (updated === null) {
                    return yield* new RuntimeAppGovernanceConflictError({
                        reason: 'This runtime quota policy changed elsewhere since you loaded it. Reload it and apply your edit again.',
                    })
                }
                return updated
            })
        }

        quotaDelete(
            organizationId: string,
            id: string,
            revision: number
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaDelete']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const current = yield* fromRepo(() =>
                    repository.getQuotaPolicy(organizationId, id)
                )
                if (current === null) {
                    return yield* new RuntimeAppGovernanceNotFoundError({
                        resource: 'runtime quota policy',
                        id,
                    })
                }
                const deleted = yield* fromRepo(() =>
                    repository.deleteQuotaPolicy(organizationId, id, revision)
                )
                if (!deleted) {
                    return yield* new RuntimeAppGovernanceConflictError({
                        reason: 'This runtime quota policy changed elsewhere since you loaded it. Reload it and try again.',
                    })
                }
                return { deleted: true as const }
            })
        }

        quotaEffective(
            organizationId: string,
            input: {
                readonly projectId?: string
                readonly environmentId?: string
                readonly serviceId?: string
                readonly workloadId?: string
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['quotaEffective']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const candidates = yield* fromRepo(() =>
                    repository.quotaPolicyCandidates({
                        organizationId,
                        projectId: input.projectId ?? null,
                        environmentId: input.environmentId ?? null,
                        serviceId: input.serviceId ?? null,
                        workloadId: input.workloadId ?? null,
                    })
                )
                const active = candidates.filter(
                    (candidate) => candidate.enabled
                )
                if (active.length === 0) {
                    return {
                        config: RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
                        source: 'default' as const,
                        policyId: null,
                        scopeKind: null,
                        scopeRef: null,
                        revision: null,
                    }
                }
                const winner = [...active].sort(
                    (left, right) =>
                        SCOPE_SPECIFICITY[right.scopeKind] -
                            SCOPE_SPECIFICITY[left.scopeKind] ||
                        right.revision - left.revision
                )[0]
                if (winner === undefined) {
                    return {
                        config: RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
                        source: 'default' as const,
                        policyId: null,
                        scopeKind: null,
                        scopeRef: null,
                        revision: null,
                    }
                }
                const parsed = runtimeGovernanceQuotaLimitsSchema.safeParse(
                    winner.limits
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        runtimeGovernancePreconditionError({
                            dependency: 'runtime quota policy',
                            manualPath:
                                'Edit or delete the corrupt quota policy in /runtime-app/governance/quota-policies.',
                            reason: 'stored_policy_invalid',
                        })
                    )
                }
                return {
                    config: parsed.data,
                    source: 'policy' as const,
                    policyId: winner.id,
                    scopeKind: winner.scopeKind,
                    scopeRef: winner.scopeRef,
                    revision: winner.revision,
                }
            })
        }

        auditVerify(
            organizationId: string,
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['auditVerify']> {
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const raw = yield* nodeCall(port.verify(nodeId))
                yield* assertNodeId(nodeId, raw.nodeId)
                return {
                    nodeId: raw.nodeId,
                    ok: raw.ok,
                    checked: raw.checked,
                    headSeq: raw.headSeq,
                    headHash: raw.headHash,
                    firstBroken: raw.firstBroken,
                }
            })
        }

        auditExport(
            organizationId: string,
            actorId: string,
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['auditExport']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const port = yield* NodeAgentGovernancePort
                const raw = yield* nodeCall(port.exportJsonl(nodeId))
                yield* assertNodeId(nodeId, raw.nodeId)
                if (raw.jsonl.endsWith('\n')) {
                    return yield* Effect.fail(
                        runtimeGovernancePreconditionError({
                            dependency: 'node-agent runtime audit export',
                            manualPath:
                                'Upgrade the node agent so it exports JSONL without a trailing newline.',
                            reason: 'export_trailing_newline',
                        })
                    )
                }
                const contentHash = createHash('sha256')
                    .update(raw.jsonl, 'utf8')
                    .digest('hex')
                if (contentHash !== raw.contentHash) {
                    return yield* Effect.fail(
                        runtimeGovernancePreconditionError({
                            dependency: 'node-agent runtime audit export',
                            manualPath:
                                'Verify the node audit chain on the node host before retrying the export.',
                            reason: 'export_hash_mismatch',
                        })
                    )
                }
                const createdAt = new Date()
                const inserted = yield* fromRepo(() =>
                    repository.insertAuditExport({
                        organizationId,
                        nodeId: raw.nodeId,
                        actor: actorId,
                        fromSeq: raw.firstSeq,
                        toSeq: raw.lastSeq,
                        eventCount: raw.eventCount,
                        contentHash,
                        metadata: {
                            firstSeq: raw.firstSeq,
                            lastSeq: raw.lastSeq,
                        },
                        createdAt,
                    })
                )
                return {
                    exportId: inserted.id,
                    nodeId: raw.nodeId,
                    jsonl: raw.jsonl,
                    contentHash,
                    eventCount: raw.eventCount,
                    firstSeq: raw.firstSeq,
                    lastSeq: raw.lastSeq,
                    createdAt: inserted.createdAt,
                }
            })
        }

        auditCheckpointsList(
            organizationId: string,
            nodeId?: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['auditCheckpointsList']
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const port = yield* NodeAgentGovernancePort
                const raw = yield* nodeCall(port.listCheckpoints(nodeId))
                yield* assertNodeId(nodeId, raw.nodeId)
                const mirrored: RuntimeGovernanceAuditCheckpoint[] = []
                for (const checkpoint of raw.checkpoints) {
                    const record = yield* fromRepo(() =>
                        repository.upsertAuditCheckpoint({
                            organizationId,
                            nodeId: raw.nodeId,
                            checkpointId: checkpoint.id,
                            headSeq: checkpoint.headSeq,
                            headHash: checkpoint.headHash,
                            digest: checkpoint.digest,
                            createdAt: new Date(checkpoint.createdAt),
                            mirroredAt: new Date(),
                        })
                    )
                    mirrored.push(record)
                }
                return { nodeId: raw.nodeId, checkpoints: mirrored }
            })
        }

        auditCheckpointCreate(
            organizationId: string,
            actorId: string,
            nodeId?: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['auditCheckpointCreate']
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const port = yield* NodeAgentGovernancePort
                const raw = yield* nodeCall(port.createCheckpoint(nodeId))
                yield* assertNodeId(nodeId, raw.nodeId)
                const record = yield* fromRepo(() =>
                    repository.upsertAuditCheckpoint({
                        organizationId,
                        nodeId: raw.nodeId,
                        checkpointId: raw.checkpoint.id,
                        headSeq: raw.checkpoint.headSeq,
                        headHash: raw.checkpoint.headHash,
                        digest: raw.checkpoint.digest,
                        actor: actorId,
                        createdAt: new Date(raw.checkpoint.createdAt),
                        mirroredAt: new Date(),
                    })
                )
                return { nodeId: raw.nodeId, checkpoint: record }
            })
        }

        retentionPolicyGet(
            organizationId: string,
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionPolicyGet']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const policy = yield* fromRepo(() =>
                    repository.getRetentionPolicy(
                        organizationId,
                        nodeId ?? null
                    )
                )
                return { policy }
            })
        }

        retentionPolicySet(
            organizationId: string,
            actorId: string,
            input: {
                readonly nodeId?: string | null
                readonly maxAgeMs?: number | null
                readonly maxEvents?: number | null
                readonly maxBytes?: number | null
                readonly enabled: boolean
                readonly revision?: number
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionPolicySet']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const nodeId = input.nodeId ?? null
                const maxAgeMs = input.maxAgeMs ?? null
                const maxEvents = input.maxEvents ?? null
                const maxBytes = input.maxBytes ?? null
                if (
                    maxAgeMs === null &&
                    maxEvents === null &&
                    maxBytes === null
                ) {
                    return yield* new RuntimeAppGovernanceInvalidError({
                        reason: 'An audit retention policy needs at least one limit (maxAgeMs, maxEvents or maxBytes).',
                    })
                }
                const existing = yield* fromRepo(() =>
                    repository.getRetentionPolicy(organizationId, nodeId)
                )
                if (existing !== null) {
                    if (
                        input.revision === undefined ||
                        input.revision !== existing.revision
                    ) {
                        return yield* new RuntimeAppGovernanceConflictError({
                            reason: 'This audit retention policy changed elsewhere. Reload it and apply your edit again.',
                        })
                    }
                    const updated = yield* fromRepo(() =>
                        repository.updateRetentionPolicy({
                            id: existing.id,
                            organizationId,
                            nodeId,
                            maxAgeMs,
                            maxEvents,
                            maxBytes,
                            enabled: input.enabled,
                            userId: actorId,
                            expectedRevision:
                                input.revision ?? existing.revision,
                        })
                    )
                    if (updated === null) {
                        return yield* new RuntimeAppGovernanceConflictError({
                            reason: 'This audit retention policy changed elsewhere. Reload it and apply your edit again.',
                        })
                    }
                    return updated
                }
                if (input.revision !== undefined) {
                    return yield* new RuntimeAppGovernanceConflictError({
                        reason: 'This audit retention policy changed elsewhere. Reload it and try again.',
                    })
                }
                return yield* fromRepo(() =>
                    repository.insertRetentionPolicy({
                        organizationId,
                        nodeId,
                        maxAgeMs,
                        maxEvents,
                        maxBytes,
                        enabled: input.enabled,
                        userId: actorId,
                    })
                )
            })
        }

        retentionStats(
            organizationId: string,
            nodeId?: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionStats']> {
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const raw = yield* nodeCall(port.retentionStats(nodeId))
                yield* assertNodeId(nodeId, raw.nodeId)
                return mapStats(raw.nodeId, raw)
            })
        }

        retentionApply(
            organizationId: string,
            _actorId: string,
            input: {
                readonly nodeId?: string
                readonly dryRun: boolean
            }
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionApply']> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppGovernanceRepository
                const port = yield* NodeAgentGovernancePort
                const policy = yield* fromRepo(() =>
                    repository.findEffectiveRetentionPolicy(
                        organizationId,
                        input.nodeId
                    )
                )
                if (
                    policy === null ||
                    !policy.enabled ||
                    (policy.maxAgeMs === null &&
                        policy.maxEvents === null &&
                        policy.maxBytes === null)
                ) {
                    return yield* Effect.fail(
                        runtimeGovernancePreconditionError({
                            dependency: 'runtime audit retention policy',
                            manualPath:
                                'Set an enabled retention policy at PUT /runtime-app/governance/audit/retention/policy and retry.',
                            reason: 'retention_policy_missing',
                        })
                    )
                }
                const raw = yield* nodeCall(
                    port.applyRetention(
                        {
                            maxAgeMs: policy.maxAgeMs,
                            maxEvents: policy.maxEvents,
                            maxBytes: policy.maxBytes,
                            dryRun: input.dryRun,
                        },
                        input.nodeId
                    )
                )
                yield* assertNodeId(input.nodeId, raw.nodeId)
                if (!raw.ok) {
                    return yield* Effect.fail(
                        runtimeGovernancePreconditionError({
                            dependency: 'node-agent runtime audit chain',
                            manualPath:
                                'Inspect the node audit chain with verify and repair the node-local store before retrying retention.',
                            reason: raw.reason ?? 'chain_invalid',
                        })
                    )
                }
                return {
                    nodeId: raw.nodeId,
                    ok: raw.ok,
                    pruned: raw.pruned,
                    prunedThroughSeq: raw.prunedThroughSeq,
                    retained: raw.retained,
                    dryRun: input.dryRun,
                    reason: raw.reason as
                        | 'chain_invalid'
                        | 'no_anchored_checkpoint'
                        | 'nothing_to_prune'
                        | null,
                }
            })
        }

        auditVerifyAll(
            organizationId: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['auditVerifyAll']> {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.auditVerify(organizationId, nodeId)
                )
                return {
                    ok: outcome.ok,
                    nodes: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }

        auditExportAll(
            organizationId: string,
            actorId: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['auditExportAll']> {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.auditExport(organizationId, actorId, nodeId)
                )
                return {
                    ok: outcome.ok,
                    exports: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }

        auditCheckpointsListAll(
            organizationId: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['auditCheckpointsListAll']
        > {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.auditCheckpointsList(organizationId, nodeId)
                )
                return {
                    ok: outcome.ok,
                    nodes: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }

        auditCheckpointCreateAll(
            organizationId: string,
            actorId: string
        ): ReturnType<
            RuntimeAppGovernanceServiceShape['auditCheckpointCreateAll']
        > {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.auditCheckpointCreate(organizationId, actorId, nodeId)
                )
                return {
                    ok: outcome.ok,
                    nodes: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }

        retentionStatsAll(
            organizationId: string
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionStatsAll']> {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.retentionStats(organizationId, nodeId)
                )
                return {
                    ok: outcome.ok,
                    nodes: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }

        retentionApplyAll(
            organizationId: string,
            actorId: string,
            input: { readonly dryRun: boolean }
        ): ReturnType<RuntimeAppGovernanceServiceShape['retentionApplyAll']> {
            const self = this
            return Effect.gen(function* () {
                const port = yield* NodeAgentGovernancePort
                const outcome = yield* runFanout(port, (nodeId) =>
                    self.retentionApply(organizationId, actorId, {
                        nodeId,
                        dryRun: input.dryRun,
                    })
                )
                return {
                    ok: outcome.ok,
                    nodes: outcome.successes,
                    failures: outcome.failures,
                }
            })
        }
    }
}
