import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'
import {
    runtimeGovernanceAuditBrokenReasonSchema,
    runtimeGovernanceAuditCheckpointCreateAllSchema,
    runtimeGovernanceAuditCheckpointCreatedSchema,
    runtimeGovernanceAuditCheckpointsAllSchema,
    runtimeGovernanceAuditCheckpointsSchema,
    runtimeGovernanceAuditCheckpointSchema,
    runtimeGovernanceAuditExportAllSchema,
    runtimeGovernanceAuditExportSchema,
    runtimeGovernanceAuditFanoutFailureSchema,
    runtimeGovernanceAuditRetentionApplyAllSchema,
    runtimeGovernanceAuditRetentionApplyResultSchema,
    runtimeGovernanceAuditRetentionPolicyEnvelopeSchema,
    runtimeGovernanceAuditRetentionPolicySchema,
    runtimeGovernanceAuditRetentionReasonSchema,
    runtimeGovernanceAuditRetentionStatsAllSchema,
    runtimeGovernanceAuditRetentionStatsSchema,
    runtimeGovernanceAuditVerificationSchema,
    runtimeGovernanceAuditVerifyAllSchema,
    runtimeGovernanceDependencyErrorPayloadSchema,
    runtimeGovernanceDependencyUnavailableCode,
    runtimeGovernanceDependencyUnavailableStatus,
    runtimeGovernancePreconditionFailedCode,
    runtimeGovernancePreconditionFailedStatus,
    runtimeGovernanceQuotaDeleteResultSchema,
    runtimeGovernanceQuotaEffectiveSchema,
    runtimeGovernanceQuotaLimitsSchema,
    runtimeGovernanceQuotaPolicyListSchema,
    runtimeGovernanceQuotaPolicySchema,
    runtimeGovernanceQuotaScopeKindSchema,
    runtimeGovernanceQuotaScopeRefinement,
} from '@deployer/runtime-contracts/modules/runtime-app/governance'

export {
    runtimeGovernanceAuditBrokenReasonSchema,
    runtimeGovernanceAuditCheckpointCreateAllSchema,
    runtimeGovernanceAuditCheckpointCreatedSchema,
    runtimeGovernanceAuditCheckpointsAllSchema,
    runtimeGovernanceAuditCheckpointsSchema,
    runtimeGovernanceAuditCheckpointSchema,
    runtimeGovernanceAuditExportAllSchema,
    runtimeGovernanceAuditExportSchema,
    runtimeGovernanceAuditFanoutFailureSchema,
    runtimeGovernanceAuditRetentionApplyAllSchema,
    runtimeGovernanceAuditRetentionApplyResultSchema,
    runtimeGovernanceAuditRetentionPolicyEnvelopeSchema,
    runtimeGovernanceAuditRetentionPolicySchema,
    runtimeGovernanceAuditRetentionReasonSchema,
    runtimeGovernanceAuditRetentionStatsAllSchema,
    runtimeGovernanceAuditRetentionStatsSchema,
    runtimeGovernanceAuditVerificationSchema,
    runtimeGovernanceAuditVerifyAllSchema,
    runtimeGovernanceDependencyErrorPayloadSchema,
    runtimeGovernanceDependencyUnavailableCode,
    runtimeGovernanceDependencyUnavailableStatus,
    runtimeGovernancePreconditionFailedCode,
    runtimeGovernancePreconditionFailedStatus,
    runtimeGovernanceQuotaDeleteResultSchema,
    runtimeGovernanceQuotaEffectiveSchema,
    runtimeGovernanceQuotaLimitsSchema,
    runtimeGovernanceQuotaPolicyListSchema,
    runtimeGovernanceQuotaPolicySchema,
    runtimeGovernanceQuotaScopeKindSchema,
}
export type {
    RuntimeGovernanceAuditBrokenReason,
    RuntimeGovernanceAuditCheckpoint,
    RuntimeGovernanceAuditCheckpointCreateAll,
    RuntimeGovernanceAuditCheckpointCreated,
    RuntimeGovernanceAuditCheckpoints,
    RuntimeGovernanceAuditCheckpointsAll,
    RuntimeGovernanceAuditExport,
    RuntimeGovernanceAuditExportAll,
    RuntimeGovernanceAuditFanoutFailure,
    RuntimeGovernanceAuditRetentionApplyAll,
    RuntimeGovernanceAuditRetentionApplyResult,
    RuntimeGovernanceAuditRetentionPolicy,
    RuntimeGovernanceAuditRetentionPolicyEnvelope,
    RuntimeGovernanceAuditRetentionReason,
    RuntimeGovernanceAuditRetentionStats,
    RuntimeGovernanceAuditRetentionStatsAll,
    RuntimeGovernanceAuditVerification,
    RuntimeGovernanceAuditVerifyAll,
    RuntimeGovernanceDependencyErrorPayload,
    RuntimeGovernanceQuotaDeleteResult,
    RuntimeGovernanceQuotaEffective,
    RuntimeGovernanceQuotaLimits,
    RuntimeGovernanceQuotaPolicy,
    RuntimeGovernanceQuotaPolicyList,
    RuntimeGovernanceQuotaScopeKind,
} from '@deployer/runtime-contracts/modules/runtime-app/governance'

import { runtimeGovernanceErrorContracts } from '@deployer/runtime-contracts/modules/runtime-app/governance'

const uuidParam = z.object({ id: z.uuid() })

export const runtimeGovernanceQuotaPolicyListQuerySchema = z.object({
    scopeKind: runtimeGovernanceQuotaScopeKindSchema.optional(),
    projectId: z.uuid().optional(),
    serviceId: z.string().min(1).optional(),
    workloadId: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
})
export type RuntimeGovernanceQuotaPolicyListQuery = z.output<
    typeof runtimeGovernanceQuotaPolicyListQuerySchema
>

export const runtimeGovernanceQuotaPolicyCreateSchema = z
    .object({
        scopeKind: runtimeGovernanceQuotaScopeKindSchema,
        projectId: z.uuid().nullable().default(null),
        environmentId: z.string().min(1).max(128).nullable().default(null),
        serviceId: z.string().min(1).max(128).nullable().default(null),
        workloadId: z.string().min(1).max(256).nullable().default(null),
        limits: runtimeGovernanceQuotaLimitsSchema,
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
export type RuntimeGovernanceQuotaPolicyCreate = z.output<
    typeof runtimeGovernanceQuotaPolicyCreateSchema
>

export const runtimeGovernanceQuotaPolicyUpdateSchema = z.object({
    limits: runtimeGovernanceQuotaLimitsSchema.optional(),
    enabled: z.boolean().optional(),
    revision: z.number().int().positive(),
})
export type RuntimeGovernanceQuotaPolicyUpdate = z.output<
    typeof runtimeGovernanceQuotaPolicyUpdateSchema
>

export const runtimeGovernanceQuotaPolicyDeleteQuerySchema = z.object({
    revision: z.coerce.number().int().positive(),
})
export type RuntimeGovernanceQuotaPolicyDeleteQuery = z.output<
    typeof runtimeGovernanceQuotaPolicyDeleteQuerySchema
>

export const runtimeGovernanceQuotaEffectiveQuerySchema = z.object({
    projectId: z.string().min(1).optional(),
    environmentId: z.string().min(1).optional(),
    serviceId: z.string().min(1).optional(),
    workloadId: z.string().min(1).optional(),
})
export type RuntimeGovernanceQuotaEffectiveQuery = z.output<
    typeof runtimeGovernanceQuotaEffectiveQuerySchema
>

export const runtimeGovernanceNodeQuerySchema = z.object({
    nodeId: z.string().min(1).max(256).optional(),
})
export type RuntimeGovernanceNodeQuery = z.output<
    typeof runtimeGovernanceNodeQuerySchema
>

export const runtimeGovernanceAuditApplyInputSchema = z.object({
    nodeId: z.string().min(1).max(256).optional(),
    dryRun: z.boolean().default(false),
})
export type RuntimeGovernanceAuditApplyInput = z.output<
    typeof runtimeGovernanceAuditApplyInputSchema
>

const runtimeGovernanceAuditAllApplyPayloadSchema = z.object({
    dryRun: z.boolean().default(false),
})
export const runtimeGovernanceAuditAllApplyInputSchema = z.union([
    z
        .object({ body: runtimeGovernanceAuditAllApplyPayloadSchema })
        .transform((value) => value.body),
    runtimeGovernanceAuditAllApplyPayloadSchema,
])
export type RuntimeGovernanceAuditAllApplyInput = z.output<
    typeof runtimeGovernanceAuditAllApplyInputSchema
>

export const runtimeGovernanceAuditRetentionPolicySetSchema = z.object({
    nodeId: z.string().min(1).max(256).nullable().optional(),
    maxAgeMs: z.number().int().positive().nullable().optional(),
    maxEvents: z.number().int().positive().nullable().optional(),
    maxBytes: z.number().int().positive().nullable().optional(),
    enabled: z.boolean().default(true),
    revision: z.number().int().positive().optional(),
})
export type RuntimeGovernanceAuditRetentionPolicySet = z.output<
    typeof runtimeGovernanceAuditRetentionPolicySetSchema
>

const quotaListOps = standardZod(
    runtimeGovernanceQuotaPolicyListSchema,
    'bffRuntimeGovernanceQuotaList'
)
const quotaOps = standardZod(
    runtimeGovernanceQuotaPolicySchema,
    'bffRuntimeGovernanceQuota'
)
const quotaDeleteOps = standardZod(
    runtimeGovernanceQuotaDeleteResultSchema,
    'bffRuntimeGovernanceQuotaDelete'
)
const quotaEffectiveOps = standardZod(
    runtimeGovernanceQuotaEffectiveSchema,
    'bffRuntimeGovernanceQuotaEffective'
)
const verifyOps = standardZod(
    runtimeGovernanceAuditVerificationSchema,
    'bffRuntimeGovernanceAuditVerify'
)
const checkpointsOps = standardZod(
    runtimeGovernanceAuditCheckpointsSchema,
    'bffRuntimeGovernanceAuditCheckpoints'
)
const checkpointOps = standardZod(
    runtimeGovernanceAuditCheckpointCreatedSchema,
    'bffRuntimeGovernanceAuditCheckpointCreate'
)
const exportOps = standardZod(
    runtimeGovernanceAuditExportSchema,
    'bffRuntimeGovernanceAuditExport'
)
const policyGetOps = standardZod(
    runtimeGovernanceAuditRetentionPolicyEnvelopeSchema,
    'bffRuntimeGovernanceAuditRetentionPolicy'
)
const policySetOps = standardZod(
    runtimeGovernanceAuditRetentionPolicySchema,
    'bffRuntimeGovernanceAuditRetentionPolicySet'
)
const statsOps = standardZod(
    runtimeGovernanceAuditRetentionStatsSchema,
    'bffRuntimeGovernanceAuditRetentionStats'
)
const applyOps = standardZod(
    runtimeGovernanceAuditRetentionApplyResultSchema,
    'bffRuntimeGovernanceAuditRetentionApply'
)
const verifyAllOps = standardZod(
    runtimeGovernanceAuditVerifyAllSchema,
    'bffRuntimeGovernanceAuditVerifyAll'
)
const exportAllOps = standardZod(
    runtimeGovernanceAuditExportAllSchema,
    'bffRuntimeGovernanceAuditExportAll'
)
const checkpointsAllOps = standardZod(
    runtimeGovernanceAuditCheckpointsAllSchema,
    'bffRuntimeGovernanceAuditCheckpointsAll'
)
const checkpointCreateAllOps = standardZod(
    runtimeGovernanceAuditCheckpointCreateAllSchema,
    'bffRuntimeGovernanceAuditCheckpointCreateAll'
)
const statsAllOps = standardZod(
    runtimeGovernanceAuditRetentionStatsAllSchema,
    'bffRuntimeGovernanceAuditRetentionStatsAll'
)
const applyAllOps = standardZod(
    runtimeGovernanceAuditRetentionApplyAllSchema,
    'bffRuntimeGovernanceAuditRetentionApplyAll'
)

function standardZod<T extends z.ZodType>(schema: T, name: string) {
    return standard.zod(schema as never, name)
}

export const runtimeGovernanceQuotaPolicyListContract = quotaListOps
    .list()
    .path('/runtime-app/governance/quota-policies')
    .input((b) => b.query(runtimeGovernanceQuotaPolicyListQuerySchema))
    .output(runtimeGovernanceQuotaPolicyListSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceQuotaPolicyGetContract = quotaOps
    .read()
    .path('/runtime-app/governance/quota-policies/{id}')
    .input((b) => b.params(uuidParam))
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceQuotaPolicyCreateContract = quotaOps
    .create()
    .path('/runtime-app/governance/quota-policies')
    .input((b) => b.body(runtimeGovernanceQuotaPolicyCreateSchema))
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceQuotaPolicyUpdateContract = quotaOps
    .patch()
    .path('/runtime-app/governance/quota-policies/{id}')
    .input((b) =>
        b.params(uuidParam).body(runtimeGovernanceQuotaPolicyUpdateSchema)
    )
    .output(runtimeGovernanceQuotaPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceQuotaPolicyDeleteContract = quotaDeleteOps
    .delete()
    .path('/runtime-app/governance/quota-policies/{id}')
    .input((b) =>
        b.params(uuidParam).query(runtimeGovernanceQuotaPolicyDeleteQuerySchema)
    )
    .output(runtimeGovernanceQuotaDeleteResultSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceQuotaEffectiveContract = quotaEffectiveOps
    .list()
    .path('/runtime-app/governance/quota-effective')
    .input((b) => b.query(runtimeGovernanceQuotaEffectiveQuerySchema))
    .output(runtimeGovernanceQuotaEffectiveSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditVerifyContract = verifyOps
    .create()
    .path('/runtime-app/governance/audit/verify')
    .input((b) => b.body(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditVerificationSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditExportContract = exportOps
    .create()
    .path('/runtime-app/governance/audit/export')
    .input((b) => b.body(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditExportSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditCheckpointsListContract = checkpointsOps
    .list()
    .path('/runtime-app/governance/audit/checkpoints')
    .input((b) => b.query(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditCheckpointsSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditCheckpointCreateContract = checkpointOps
    .create()
    .path('/runtime-app/governance/audit/checkpoints')
    .input((b) => b.body(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditCheckpointCreatedSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditRetentionPolicyGetContract = policyGetOps
    .list()
    .path('/runtime-app/governance/audit/retention/policy')
    .input((b) => b.query(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditRetentionPolicyEnvelopeSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditRetentionPolicySetContract = policySetOps
    .create()
    .path('/runtime-app/governance/audit/retention/policy')
    .input((b) => b.body(runtimeGovernanceAuditRetentionPolicySetSchema))
    .output(runtimeGovernanceAuditRetentionPolicySchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditRetentionStatsContract = statsOps
    .list()
    .path('/runtime-app/governance/audit/retention/stats')
    .input((b) => b.query(runtimeGovernanceNodeQuerySchema))
    .output(runtimeGovernanceAuditRetentionStatsSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditRetentionApplyContract = applyOps
    .create()
    .path('/runtime-app/governance/audit/retention/apply')
    .input((b) => b.body(runtimeGovernanceAuditApplyInputSchema))
    .output(runtimeGovernanceAuditRetentionApplyResultSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditVerifyAllContract = verifyAllOps
    .create()
    .path('/runtime-app/governance/audit/all/verify')
    .input((b) => b.body(z.object({})))
    .output(runtimeGovernanceAuditVerifyAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditExportAllContract = exportAllOps
    .create()
    .path('/runtime-app/governance/audit/all/export')
    .input((b) => b.body(z.object({})))
    .output(runtimeGovernanceAuditExportAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditCheckpointsListAllContract =
    checkpointsAllOps
        .list()
        .path('/runtime-app/governance/audit/all/checkpoints')
        .input((b) => b.query(z.object({})))
        .output(runtimeGovernanceAuditCheckpointsAllSchema)
        .errors((e) => [...runtimeGovernanceErrorContracts(e)])
        .build()

export const runtimeGovernanceAuditCheckpointCreateAllContract =
    checkpointCreateAllOps
        .create()
        .path('/runtime-app/governance/audit/all/checkpoints')
        .input((b) => b.body(z.object({})))
        .output(runtimeGovernanceAuditCheckpointCreateAllSchema)
        .errors((e) => [...runtimeGovernanceErrorContracts(e)])
        .build()

export const runtimeGovernanceAuditRetentionStatsAllContract = statsAllOps
    .list()
    .path('/runtime-app/governance/audit/all/retention/stats')
    .input((b) => b.query(z.object({})))
    .output(runtimeGovernanceAuditRetentionStatsAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeGovernanceAuditRetentionApplyAllContract = applyAllOps
    .create()
    .path('/runtime-app/governance/audit/all/retention/apply')
    .input((b) => b.body(runtimeGovernanceAuditAllApplyInputSchema))
    .output(runtimeGovernanceAuditRetentionApplyAllSchema)
    .errors((e) => [...runtimeGovernanceErrorContracts(e)])
    .build()

export const runtimeAppGovernanceContract = oc.router({
    quotaPolicies: oc.router({
        list: runtimeGovernanceQuotaPolicyListContract,
        get: runtimeGovernanceQuotaPolicyGetContract,
        create: runtimeGovernanceQuotaPolicyCreateContract,
        update: runtimeGovernanceQuotaPolicyUpdateContract,
        delete: runtimeGovernanceQuotaPolicyDeleteContract,
    }),
    quotaEffective: runtimeGovernanceQuotaEffectiveContract,
    audit: oc.router({
        verify: runtimeGovernanceAuditVerifyContract,
        verifyAll: runtimeGovernanceAuditVerifyAllContract,
        export: runtimeGovernanceAuditExportContract,
        exportAll: runtimeGovernanceAuditExportAllContract,
        checkpoints: oc.router({
            list: runtimeGovernanceAuditCheckpointsListContract,
            create: runtimeGovernanceAuditCheckpointCreateContract,
        }),
        checkpointsAll: oc.router({
            list: runtimeGovernanceAuditCheckpointsListAllContract,
            create: runtimeGovernanceAuditCheckpointCreateAllContract,
        }),
        retention: oc.router({
            policyGet: runtimeGovernanceAuditRetentionPolicyGetContract,
            policySet: runtimeGovernanceAuditRetentionPolicySetContract,
            stats: runtimeGovernanceAuditRetentionStatsContract,
            apply: runtimeGovernanceAuditRetentionApplyContract,
        }),
        retentionStatsAll: runtimeGovernanceAuditRetentionStatsAllContract,
        retentionApplyAll: runtimeGovernanceAuditRetentionApplyAllContract,
    }),
})
export type RuntimeAppGovernanceContract = typeof runtimeAppGovernanceContract
