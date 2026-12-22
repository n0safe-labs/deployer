import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export const runtimeGovernanceQuotaScopeKindSchema = z.enum([
    'organization',
    'project',
    'environment',
    'service',
    'workload',
])
export type RuntimeGovernanceQuotaScopeKind = z.output<
    typeof runtimeGovernanceQuotaScopeKindSchema
>

export const runtimeGovernanceQuotaLimitsSchema = z.object({
    requestWindowMs: z.number().int().min(1).max(86_400_000),
    requestMax: z.number().int().min(1).max(100_000),
    mutationWindowMs: z.number().int().min(1).max(86_400_000),
    mutationMax: z.number().int().min(1).max(100_000),
    maxConcurrency: z.number().int().min(1).max(100_000),
    maxStreams: z.number().int().min(1).max(100_000),
    leaseRetryAfterMs: z.number().int().min(0).max(300_000).default(1_000),
})
export type RuntimeGovernanceQuotaLimits = z.output<
    typeof runtimeGovernanceQuotaLimitsSchema
>

export const runtimeGovernanceQuotaPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string().min(1).max(64),
    scopeKind: runtimeGovernanceQuotaScopeKindSchema,
    scopeRef: z.string().min(1).max(256),
    projectId: z.uuid().nullable(),
    environmentId: z.string().min(1).max(128).nullable(),
    serviceId: z.string().min(1).max(128).nullable(),
    workloadId: z.string().min(1).max(256).nullable(),
    limits: runtimeGovernanceQuotaLimitsSchema,
    enabled: z.boolean(),
    revision: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeGovernanceQuotaPolicy = z.output<
    typeof runtimeGovernanceQuotaPolicySchema
>

export const runtimeGovernanceQuotaPolicyListSchema = z.object({
    policies: z.array(runtimeGovernanceQuotaPolicySchema),
})
export type RuntimeGovernanceQuotaPolicyList = z.output<
    typeof runtimeGovernanceQuotaPolicyListSchema
>

export const runtimeGovernanceQuotaEffectiveSchema = z.object({
    config: runtimeGovernanceQuotaLimitsSchema,
    source: z.enum(['policy', 'default']),
    policyId: z.uuid().nullable(),
    scopeKind: runtimeGovernanceQuotaScopeKindSchema.nullable(),
    scopeRef: z.string().nullable(),
    revision: z.number().int().positive().nullable(),
})
export type RuntimeGovernanceQuotaEffective = z.output<
    typeof runtimeGovernanceQuotaEffectiveSchema
>

export const runtimeGovernanceQuotaDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type RuntimeGovernanceQuotaDeleteResult = z.output<
    typeof runtimeGovernanceQuotaDeleteResultSchema
>

export const runtimeGovernanceQuotaScopeRefinement = (value: {
    scopeKind: RuntimeGovernanceQuotaScopeKind
    projectId?: string | null
    environmentId?: string | null
    serviceId?: string | null
    workloadId?: string | null
}): string | null => {
    const projectId = value.projectId ?? null
    const environmentId = value.environmentId ?? null
    const serviceId = value.serviceId ?? null
    const workloadId = value.workloadId ?? null
    switch (value.scopeKind) {
        case 'organization':
            if (
                projectId !== null ||
                environmentId !== null ||
                serviceId !== null ||
                workloadId !== null
            )
                return 'an organization quota policy must not name a target'
            return null
        case 'project':
            if (
                projectId === null ||
                environmentId !== null ||
                serviceId !== null ||
                workloadId !== null
            )
                return 'a project quota policy needs only a project'
            return null
        case 'environment':
            if (
                environmentId === null ||
                projectId !== null ||
                serviceId !== null ||
                workloadId !== null
            )
                return 'an environment quota policy needs only an environment'
            return null
        case 'service':
            if (
                serviceId === null ||
                projectId !== null ||
                environmentId !== null ||
                workloadId !== null
            )
                return 'a service quota policy needs only a service'
            return null
        case 'workload':
            if (
                workloadId === null ||
                projectId !== null ||
                environmentId !== null ||
                serviceId !== null
            )
                return 'a workload quota policy needs only a workload'
            return null
    }
}

export const runtimeGovernanceAuditBrokenReasonSchema = z.enum([
    'seq-gap',
    'prev-link',
    'hash-mismatch',
    'checkpoint-digest',
    'checkpoint-head',
    'checkpoint-order',
    'anchor-missing',
    'anchor-mismatch',
])
export type RuntimeGovernanceAuditBrokenReason = z.output<
    typeof runtimeGovernanceAuditBrokenReasonSchema
>

export const runtimeGovernanceAuditVerificationSchema = z.object({
    nodeId: z.string().min(1),
    ok: z.boolean(),
    checked: z.number().int().nonnegative(),
    headSeq: z.number().int().nonnegative(),
    headHash: z.string().regex(/^[0-9a-f]{64}$/),
    firstBroken: z
        .object({
            seq: z.number().int().nonnegative(),
            reason: runtimeGovernanceAuditBrokenReasonSchema,
        })
        .nullable(),
})
export type RuntimeGovernanceAuditVerification = z.output<
    typeof runtimeGovernanceAuditVerificationSchema
>

export const runtimeGovernanceAuditCheckpointSchema = z.object({
    checkpointId: z.number().int().nonnegative(),
    headSeq: z.number().int().nonnegative(),
    headHash: z.string().regex(/^[0-9a-f]{64}$/),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    createdAt: z.iso.datetime(),
    mirroredAt: z.iso.datetime(),
    actor: z.string().nullable(),
})
export type RuntimeGovernanceAuditCheckpoint = z.output<
    typeof runtimeGovernanceAuditCheckpointSchema
>

export const runtimeGovernanceAuditCheckpointsSchema = z.object({
    nodeId: z.string().min(1),
    checkpoints: z.array(runtimeGovernanceAuditCheckpointSchema),
})
export type RuntimeGovernanceAuditCheckpoints = z.output<
    typeof runtimeGovernanceAuditCheckpointsSchema
>

export const runtimeGovernanceAuditCheckpointCreatedSchema = z.object({
    nodeId: z.string().min(1),
    checkpoint: runtimeGovernanceAuditCheckpointSchema,
})
export type RuntimeGovernanceAuditCheckpointCreated = z.output<
    typeof runtimeGovernanceAuditCheckpointCreatedSchema
>

export const runtimeGovernanceAuditExportSchema = z.object({
    exportId: z.uuid(),
    nodeId: z.string().min(1),
    jsonl: z.string(),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    eventCount: z.number().int().nonnegative(),
    firstSeq: z.number().int().positive().nullable(),
    lastSeq: z.number().int().positive().nullable(),
    createdAt: z.iso.datetime(),
})
export type RuntimeGovernanceAuditExport = z.output<
    typeof runtimeGovernanceAuditExportSchema
>

export const runtimeGovernanceAuditRetentionPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string().min(1).max(64),
    nodeId: z.string().min(1).nullable(),
    maxAgeMs: z.number().int().positive().nullable(),
    maxEvents: z.number().int().positive().nullable(),
    maxBytes: z.number().int().positive().nullable(),
    enabled: z.boolean(),
    revision: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeGovernanceAuditRetentionPolicy = z.output<
    typeof runtimeGovernanceAuditRetentionPolicySchema
>

export const runtimeGovernanceAuditRetentionPolicyEnvelopeSchema = z.object({
    policy: runtimeGovernanceAuditRetentionPolicySchema.nullable(),
})
export type RuntimeGovernanceAuditRetentionPolicyEnvelope = z.output<
    typeof runtimeGovernanceAuditRetentionPolicyEnvelopeSchema
>

export const runtimeGovernanceAuditRetentionStatsSchema = z.object({
    nodeId: z.string().min(1),
    eventCount: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    oldestSeq: z.number().int().positive().nullable(),
    newestSeq: z.number().int().positive().nullable(),
    oldestOccurredAt: z.iso.datetime().nullable(),
    newestOccurredAt: z.iso.datetime().nullable(),
    checkpointCount: z.number().int().nonnegative(),
    prunedCount: z.number().int().nonnegative(),
})
export type RuntimeGovernanceAuditRetentionStats = z.output<
    typeof runtimeGovernanceAuditRetentionStatsSchema
>

export const runtimeGovernanceAuditRetentionReasonSchema = z.enum([
    'chain_invalid',
    'no_anchored_checkpoint',
    'nothing_to_prune',
])
export type RuntimeGovernanceAuditRetentionReason = z.output<
    typeof runtimeGovernanceAuditRetentionReasonSchema
>

export const runtimeGovernanceAuditRetentionApplyResultSchema = z.object({
    nodeId: z.string().min(1),
    ok: z.boolean(),
    pruned: z.number().int().nonnegative(),
    prunedThroughSeq: z.number().int().positive().nullable(),
    retained: z.number().int().nonnegative(),
    dryRun: z.boolean(),
    reason: runtimeGovernanceAuditRetentionReasonSchema.nullable(),
})
export type RuntimeGovernanceAuditRetentionApplyResult = z.output<
    typeof runtimeGovernanceAuditRetentionApplyResultSchema
>

export const runtimeGovernanceAuditFanoutFailureSchema = z.object({
    nodeId: z.string().min(1),
    code: z.enum([
        'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
        'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
    ]),
    dependency: z.string(),
    manualPath: z.string(),
    reason: z.string(),
    message: z.string(),
})
export type RuntimeGovernanceAuditFanoutFailure = z.output<
    typeof runtimeGovernanceAuditFanoutFailureSchema
>

export const runtimeGovernanceAuditVerifyAllSchema = z.object({
    ok: z.boolean(),
    nodes: z.array(runtimeGovernanceAuditVerificationSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditVerifyAll = z.output<
    typeof runtimeGovernanceAuditVerifyAllSchema
>

export const runtimeGovernanceAuditExportAllSchema = z.object({
    ok: z.boolean(),
    exports: z.array(runtimeGovernanceAuditExportSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditExportAll = z.output<
    typeof runtimeGovernanceAuditExportAllSchema
>

export const runtimeGovernanceAuditCheckpointsAllSchema = z.object({
    ok: z.boolean(),
    nodes: z.array(runtimeGovernanceAuditCheckpointsSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditCheckpointsAll = z.output<
    typeof runtimeGovernanceAuditCheckpointsAllSchema
>

export const runtimeGovernanceAuditCheckpointCreateAllSchema = z.object({
    ok: z.boolean(),
    nodes: z.array(runtimeGovernanceAuditCheckpointCreatedSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditCheckpointCreateAll = z.output<
    typeof runtimeGovernanceAuditCheckpointCreateAllSchema
>

export const runtimeGovernanceAuditRetentionStatsAllSchema = z.object({
    ok: z.boolean(),
    nodes: z.array(runtimeGovernanceAuditRetentionStatsSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditRetentionStatsAll = z.output<
    typeof runtimeGovernanceAuditRetentionStatsAllSchema
>

export const runtimeGovernanceAuditRetentionApplyAllSchema = z.object({
    ok: z.boolean(),
    nodes: z.array(runtimeGovernanceAuditRetentionApplyResultSchema),
    failures: z.array(runtimeGovernanceAuditFanoutFailureSchema),
})
export type RuntimeGovernanceAuditRetentionApplyAll = z.output<
    typeof runtimeGovernanceAuditRetentionApplyAllSchema
>

export const runtimeGovernanceDependencyUnavailableCode =
    'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE' as const
export const runtimeGovernanceDependencyUnavailableStatus = 503 as const
export const runtimeGovernancePreconditionFailedCode =
    'RUNTIME_GOVERNANCE_PRECONDITION_FAILED' as const
export const runtimeGovernancePreconditionFailedStatus = 412 as const

export const runtimeGovernanceDependencyErrorPayloadSchema = z.object({
    statusCode: z.number(),
    code: z.string(),
    message: z.string(),
    orpcCode: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
    reason: z.string(),
})
export type RuntimeGovernanceDependencyErrorPayload = z.output<
    typeof runtimeGovernanceDependencyErrorPayloadSchema
>

export function runtimeGovernanceErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e()
            .code(runtimeGovernanceDependencyUnavailableCode)
            .message('Runtime governance dependency is unavailable')
            .status(runtimeGovernanceDependencyUnavailableStatus)
            .data(runtimeGovernanceDependencyErrorPayloadSchema),
        e()
            .code(runtimeGovernancePreconditionFailedCode)
            .message('Runtime governance precondition failed')
            .status(runtimeGovernancePreconditionFailedStatus)
            .data(runtimeGovernanceDependencyErrorPayloadSchema),
    ] as const
}

const organizationIdSchema = z.string().min(1).max(64)
const actorIdSchema = z.string().min(1).max(256)
const quotaLimitsInputSchema = runtimeGovernanceQuotaLimitsSchema
const uuidParam = z.object({ id: z.uuid() })

const quotaListQuerySchema = z.object({
    organizationId: organizationIdSchema,
    scopeKind: runtimeGovernanceQuotaScopeKindSchema.optional(),
    projectId: z.uuid().optional(),
    serviceId: z.string().min(1).optional(),
    workloadId: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
})

const quotaGetQuerySchema = z.object({ organizationId: organizationIdSchema })

const quotaCreateBodySchema = z
    .object({
        organizationId: organizationIdSchema,
        actorId: actorIdSchema,
        scopeKind: runtimeGovernanceQuotaScopeKindSchema,
        projectId: z.uuid().nullable().default(null),
        environmentId: z.string().min(1).max(128).nullable().default(null),
        serviceId: z.string().min(1).max(128).nullable().default(null),
        workloadId: z.string().min(1).max(256).nullable().default(null),
        limits: quotaLimitsInputSchema,
        enabled: z.boolean().default(true),
    })
    .superRefine((value, context) => {
        const reason = runtimeGovernanceQuotaScopeRefinement(value)
        if (reason !== null)
            context.addIssue({
                code: 'custom',
                message: reason,
                path: ['scopeKind'],
            })
    })

const quotaUpdateBodySchema = z.object({
    organizationId: organizationIdSchema,
    actorId: actorIdSchema,
    limits: quotaLimitsInputSchema.optional(),
    enabled: z.boolean().optional(),
    revision: z.number().int().positive(),
})

const quotaDeleteQuerySchema = z.object({
    organizationId: organizationIdSchema,
    revision: z.coerce.number().int().positive(),
})

const quotaEffectiveQuerySchema = z.object({
    organizationId: organizationIdSchema,
    projectId: z.string().min(1).optional(),
    environmentId: z.string().min(1).optional(),
    serviceId: z.string().min(1).optional(),
    workloadId: z.string().min(1).optional(),
})

const quotaListOps = standard.zod(
    runtimeGovernanceQuotaPolicyListSchema,
    'runtimeGovernanceQuotaList'
)
const quotaOps = standard.zod(
    runtimeGovernanceQuotaPolicySchema,
    'runtimeGovernanceQuota'
)
const quotaDeleteOps = standard.zod(
    runtimeGovernanceQuotaDeleteResultSchema,
    'runtimeGovernanceQuotaDelete'
)
const quotaEffectiveOps = standard.zod(
    runtimeGovernanceQuotaEffectiveSchema,
    'runtimeGovernanceQuotaEffective'
)

const quotaListContract = quotaListOps
    .list()
    .path('/runtime-governance/quota-policies')
    .input((b) => b.query(quotaListQuerySchema))
    .output(runtimeGovernanceQuotaPolicyListSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const quotaGetContract = quotaOps
    .read()
    .path('/runtime-governance/quota-policies/{id}')
    .input((b) => b.params(uuidParam).query(quotaGetQuerySchema))
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const quotaCreateContract = quotaOps
    .create()
    .path('/runtime-governance/quota-policies')
    .input((b) => b.body(quotaCreateBodySchema))
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const quotaUpdateContract = quotaOps
    .patch()
    .path('/runtime-governance/quota-policies/{id}')
    .input((b) => b.params(uuidParam).body(quotaUpdateBodySchema))
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const quotaDeleteContract = quotaDeleteOps
    .delete()
    .path('/runtime-governance/quota-policies/{id}')
    .input((b) => b.params(uuidParam).query(quotaDeleteQuerySchema))
    .output(runtimeGovernanceQuotaDeleteResultSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const quotaEffectiveContract = quotaEffectiveOps
    .list()
    .path('/runtime-governance/quota-effective')
    .input((b) => b.query(quotaEffectiveQuerySchema))
    .output(runtimeGovernanceQuotaEffectiveSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditOf = <T extends z.ZodType>(schema: T, name: string) =>
    standard.zod(schema as never, name)

const verifyOps = auditOf(
    runtimeGovernanceAuditVerificationSchema,
    'runtimeGovernanceAuditVerify'
)
const checkpointsOps = auditOf(
    runtimeGovernanceAuditCheckpointsSchema,
    'runtimeGovernanceAuditCheckpoints'
)
const checkpointOps = auditOf(
    runtimeGovernanceAuditCheckpointCreatedSchema,
    'runtimeGovernanceAuditCheckpointCreate'
)
const exportOps = auditOf(
    runtimeGovernanceAuditExportSchema,
    'runtimeGovernanceAuditExport'
)
const policyGetOps = auditOf(
    runtimeGovernanceAuditRetentionPolicyEnvelopeSchema,
    'runtimeGovernanceAuditRetentionPolicy'
)
const policySetOps = auditOf(
    runtimeGovernanceAuditRetentionPolicySchema,
    'runtimeGovernanceAuditRetentionPolicySet'
)
const statsOps = auditOf(
    runtimeGovernanceAuditRetentionStatsSchema,
    'runtimeGovernanceAuditRetentionStats'
)
const applyOps = auditOf(
    runtimeGovernanceAuditRetentionApplyResultSchema,
    'runtimeGovernanceAuditRetentionApply'
)
const verifyAllOps = auditOf(
    runtimeGovernanceAuditVerifyAllSchema,
    'runtimeGovernanceAuditVerifyAll'
)
const exportAllOps = auditOf(
    runtimeGovernanceAuditExportAllSchema,
    'runtimeGovernanceAuditExportAll'
)
const checkpointsAllOps = auditOf(
    runtimeGovernanceAuditCheckpointsAllSchema,
    'runtimeGovernanceAuditCheckpointsAll'
)
const checkpointCreateAllOps = auditOf(
    runtimeGovernanceAuditCheckpointCreateAllSchema,
    'runtimeGovernanceAuditCheckpointCreateAll'
)
const statsAllOps = auditOf(
    runtimeGovernanceAuditRetentionStatsAllSchema,
    'runtimeGovernanceAuditRetentionStatsAll'
)
const applyAllOps = auditOf(
    runtimeGovernanceAuditRetentionApplyAllSchema,
    'runtimeGovernanceAuditRetentionApplyAll'
)

const nodeIdQuerySchema = z.object({
    organizationId: organizationIdSchema,
    nodeId: z.string().min(1).max(256).optional(),
})
const nodeIdBodySchema = z.object({
    organizationId: organizationIdSchema,
    nodeId: z.string().min(1).max(256).optional(),
    actorId: actorIdSchema,
})

const auditVerifyContract = verifyOps
    .create()
    .path('/runtime-governance/audit/verify')
    .input((b) => b.body(nodeIdQuerySchema))
    .output(runtimeGovernanceAuditVerificationSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditFanoutOrganizationQuerySchema = z.object({
    organizationId: organizationIdSchema,
})
const auditFanoutBodySchema = z.object({
    organizationId: organizationIdSchema,
    actorId: actorIdSchema,
})

const auditVerifyAllContract = verifyAllOps
    .create()
    .path('/runtime-governance/audit/all/verify')
    .input((b) => b.body(auditFanoutOrganizationQuerySchema))
    .output(runtimeGovernanceAuditVerifyAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditExportAllContract = exportAllOps
    .create()
    .path('/runtime-governance/audit/all/export')
    .input((b) => b.body(auditFanoutBodySchema))
    .output(runtimeGovernanceAuditExportAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditCheckpointsListAllContract = checkpointsAllOps
    .list()
    .path('/runtime-governance/audit/all/checkpoints')
    .input((b) => b.query(auditFanoutOrganizationQuerySchema))
    .output(runtimeGovernanceAuditCheckpointsAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditCheckpointCreateAllContract = checkpointCreateAllOps
    .create()
    .path('/runtime-governance/audit/all/checkpoints')
    .input((b) => b.body(auditFanoutBodySchema))
    .output(runtimeGovernanceAuditCheckpointCreateAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionStatsAllContract = statsAllOps
    .list()
    .path('/runtime-governance/audit/all/retention/stats')
    .input((b) => b.query(auditFanoutOrganizationQuerySchema))
    .output(runtimeGovernanceAuditRetentionStatsAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionApplyAllBodySchema = z.object({
    organizationId: organizationIdSchema,
    actorId: actorIdSchema,
    dryRun: z.boolean().default(false),
})

const retentionApplyAllContract = applyAllOps
    .create()
    .path('/runtime-governance/audit/all/retention/apply')
    .input((b) => b.body(retentionApplyAllBodySchema))
    .output(runtimeGovernanceAuditRetentionApplyAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const runtimeGovernanceAuditExportRouteContract = exportOps
    .create()
    .path('/runtime-governance/audit/export')
    .input((b) => b.body(nodeIdBodySchema))
    .output(runtimeGovernanceAuditExportSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditCheckpointsListContract = checkpointsOps
    .list()
    .path('/runtime-governance/audit/checkpoints')
    .input((b) => b.query(nodeIdQuerySchema))
    .output(runtimeGovernanceAuditCheckpointsSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const auditCheckpointCreateContract = checkpointOps
    .create()
    .path('/runtime-governance/audit/checkpoints')
    .input((b) => b.body(nodeIdBodySchema))
    .output(runtimeGovernanceAuditCheckpointCreatedSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionPolicyGetContract = policyGetOps
    .list()
    .path('/runtime-governance/audit/retention/policy')
    .input((b) => b.query(nodeIdQuerySchema))
    .output(runtimeGovernanceAuditRetentionPolicyEnvelopeSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionPolicySetBodySchema = z.object({
    organizationId: organizationIdSchema,
    actorId: actorIdSchema,
    nodeId: z.string().min(1).max(256).nullable().optional(),
    maxAgeMs: z.number().int().positive().nullable().optional(),
    maxEvents: z.number().int().positive().nullable().optional(),
    maxBytes: z.number().int().positive().nullable().optional(),
    enabled: z.boolean().default(true),
    revision: z.number().int().positive().optional(),
})

const retentionPolicySetContract = policySetOps
    .create()
    .path('/runtime-governance/audit/retention/policy')
    .input((b) => b.body(retentionPolicySetBodySchema))
    .output(runtimeGovernanceAuditRetentionPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionStatsContract = statsOps
    .list()
    .path('/runtime-governance/audit/retention/stats')
    .input((b) => b.query(nodeIdQuerySchema))
    .output(runtimeGovernanceAuditRetentionStatsSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

const retentionApplyBodySchema = z.object({
    organizationId: organizationIdSchema,
    nodeId: z.string().min(1).max(256).optional(),
    actorId: actorIdSchema,
    dryRun: z.boolean().default(false),
})

const retentionApplyContract = applyOps
    .create()
    .path('/runtime-governance/audit/retention/apply')
    .input((b) => b.body(retentionApplyBodySchema))
    .output(runtimeGovernanceAuditRetentionApplyResultSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceContract = oc.router({
    quota: oc.router({
        list: quotaListContract,
        get: quotaGetContract,
        create: quotaCreateContract,
        update: quotaUpdateContract,
        delete: quotaDeleteContract,
        effective: quotaEffectiveContract,
    }),
    audit: oc.router({
        verify: auditVerifyContract,
        verifyAll: auditVerifyAllContract,
        export: runtimeGovernanceAuditExportRouteContract,
        exportAll: auditExportAllContract,
        checkpoints: oc.router({
            list: auditCheckpointsListContract,
            create: auditCheckpointCreateContract,
        }),
        checkpointsAll: oc.router({
            list: auditCheckpointsListAllContract,
            create: auditCheckpointCreateAllContract,
        }),
        retention: oc.router({
            policyGet: retentionPolicyGetContract,
            policySet: retentionPolicySetContract,
            stats: retentionStatsContract,
            apply: retentionApplyContract,
        }),
        retentionStatsAll: retentionStatsAllContract,
        retentionApplyAll: retentionApplyAllContract,
    }),
})
export type RuntimeGovernanceContract = typeof runtimeGovernanceContract

const quotaResolutionOps = standard.zod(
    runtimeGovernanceQuotaEffectiveSchema,
    'runtimeQuotaPolicyResolve'
)
export const runtimeQuotaPolicyResolutionContract = quotaResolutionOps
    .list()
    .path('/app/v1/runtime/quota-policy')
    .input(z.object({}))
    .output(runtimeGovernanceQuotaEffectiveSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
