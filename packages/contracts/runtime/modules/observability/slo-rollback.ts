import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

/** How one metric sample is judged good or bad against the objective threshold. */
export const sloRollbackComparatorSchema = z.enum(['lte', 'gte', 'lt', 'gt'])
export type SloRollbackComparator = z.output<typeof sloRollbackComparatorSchema>

/**
 * The objective a burn-rate policy measures.
 *
 * Every sample of `metric` in `service_metric_samples` for the policy's
 * organization/service/environment is an observation. It is good when
 * `value <comparator> threshold`, and `target` is the SLO good ratio (for
 * example 0.999 = 99.9%). `target` is strictly below 1 so the allowed bad ratio
 * is a real denominator.
 */
export const sloRollbackObjectiveSchema = z.object({
    metric: z.string().trim().min(1).max(200),
    comparator: sloRollbackComparatorSchema,
    threshold: z.number().finite(),
    target: z.number().gt(0).lt(1),
})
export type SloRollbackObjective = z.output<typeof sloRollbackObjectiveSchema>

export const sloRollbackWindowSchema = z.object({
    windowSeconds: z.number().int().min(60).max(2_592_000),
    burnRateThreshold: z.number().positive().max(1_000_000),
})
export type SloRollbackWindow = z.output<typeof sloRollbackWindowSchema>

export const sloRollbackWindowsSchema = z
    .array(sloRollbackWindowSchema)
    .min(1)
    .max(4)
    .superRefine((windows, context) => {
        const seen = new Set<number>()
        for (const [index, window] of windows.entries()) {
            if (seen.has(window.windowSeconds)) {
                context.addIssue({
                    code: 'custom',
                    message: 'windowSeconds must be unique within a policy',
                    path: [index, 'windowSeconds'],
                })
            }
            seen.add(window.windowSeconds)
        }
    })

/** Persisted outcome of one evaluation/action ledger row. */
export const sloRollbackOutcomeSchema = z.enum([
    'disabled',
    'insufficient_data',
    'min_requests_not_met',
    'no_breach',
    'cooldown_active',
    'max_rollbacks_reached',
    'no_rollback_target',
    'rollback_claimed',
    'rollback_queued',
    'rollback_refused',
    'rollback_failed',
])
export type SloRollbackOutcome = z.output<typeof sloRollbackOutcomeSchema>

export const sloRollbackTriggerSchema = z.enum(['manual', 'scheduler'])
export type SloRollbackTrigger = z.output<typeof sloRollbackTriggerSchema>

export const sloRollbackPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    serviceId: z.uuid(),
    environment: z.string(),
    enabled: z.boolean(),
    objective: sloRollbackObjectiveSchema,
    windows: z.array(sloRollbackWindowSchema),
    cooldownSeconds: z.number().int().nonnegative(),
    minRequests: z.number().int().positive(),
    maxRollbacksPerDeployment: z.literal(1),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type SloRollbackPolicy = z.output<typeof sloRollbackPolicySchema>

export const sloRollbackActionSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    policyId: z.uuid().nullable(),
    serviceId: z.uuid(),
    environment: z.string(),
    trigger: sloRollbackTriggerSchema,
    status: sloRollbackOutcomeSchema,
    rollbackAttempt: z.boolean(),
    fromDeploymentId: z.uuid().nullable(),
    targetDeploymentId: z.uuid().nullable(),
    rollbackDeploymentId: z.uuid().nullable(),
    reason: z.string().nullable(),
    actorId: z.string().nullable(),
    details: z.record(z.string(), z.unknown()),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type SloRollbackAction = z.output<typeof sloRollbackActionSchema>

export const sloRollbackWindowStatsSchema = z.object({
    windowSeconds: z.number().int().positive(),
    burnRateThreshold: z.number().positive(),
    samples: z.number().int().nonnegative(),
    good: z.number().int().nonnegative(),
    bad: z.number().int().nonnegative(),
    burnRate: z.number().nonnegative().nullable(),
    sufficient: z.boolean(),
    breached: z.boolean(),
})
export type SloRollbackWindowStats = z.output<
    typeof sloRollbackWindowStatsSchema
>

export const sloRollbackEvaluationResultSchema = z.object({
    organizationId: z.string(),
    policyId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    status: sloRollbackOutcomeSchema,
    objective: sloRollbackObjectiveSchema,
    windows: z.array(sloRollbackWindowStatsSchema),
    evaluatedAt: z.iso.datetime(),
    actionId: z.uuid().nullable(),
    fromDeploymentId: z.uuid().nullable(),
    targetDeploymentId: z.uuid().nullable(),
    rollbackDeploymentId: z.uuid().nullable(),
    reason: z.string().nullable(),
})
export type SloRollbackEvaluationResult = z.output<
    typeof sloRollbackEvaluationResultSchema
>

export const sloRollbackPolicyListSchema = z.object({
    policies: z.array(sloRollbackPolicySchema),
})
export type SloRollbackPolicyList = z.output<typeof sloRollbackPolicyListSchema>

export const sloRollbackStatusSchema = z.object({
    policy: sloRollbackPolicySchema,
    latest: sloRollbackActionSchema.nullable(),
    actions: z.array(sloRollbackActionSchema),
})
export type SloRollbackStatus = z.output<typeof sloRollbackStatusSchema>

export const sloRollbackDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type SloRollbackDeleteResult = z.output<
    typeof sloRollbackDeleteResultSchema
>

export const sloRollbackRefusalCodeSchema = z.enum([
    'policy_exists',
    'invalid_policy',
    'rollback_already_attempted',
    'insufficient_data',
])
export type SloRollbackRefusalCode = z.output<
    typeof sloRollbackRefusalCodeSchema
>

export const sloRollbackRefusedPayloadSchema = z.object({
    code: sloRollbackRefusalCodeSchema,
    message: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type SloRollbackRefusedPayload = z.output<
    typeof sloRollbackRefusedPayloadSchema
>

export const SLO_ROLLBACK_REFUSED_CODE = 'SLO_ROLLBACK_REFUSED' as const

export function sloRollbackRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SLO_ROLLBACK_REFUSED_CODE)
        .message('SLO rollback request was refused')
        .status(409)
        .data(sloRollbackRefusedPayloadSchema)
}

const sloRollbackErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    sloRollbackRefusedError(e),
]

const idParamSchema = z.object({ id: z.uuid() })
const organizationQuerySchema = z.object({
    organizationId: z.string().trim().min(1).max(64),
})

const policyListQuerySchema = z.object({
    organizationId: z.string().trim().min(1).max(64),
    serviceId: z.uuid(),
    environment: z.string().trim().min(1).max(100).optional(),
})

export const sloRollbackPolicyCreateBodySchema = z.object({
    organizationId: z.string().trim().min(1).max(64),
    serviceId: z.uuid(),
    environment: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    objective: sloRollbackObjectiveSchema,
    windows: sloRollbackWindowsSchema,
    cooldownSeconds: z.number().int().min(0).max(604_800).default(1_800),
    minRequests: z.number().int().min(1).max(1_000_000).default(50),
    maxRollbacksPerDeployment: z.literal(1).default(1),
})
export type SloRollbackPolicyCreateBody = z.output<
    typeof sloRollbackPolicyCreateBodySchema
>

export const sloRollbackPolicyUpdateBodySchema = z
    .object({
        organizationId: z.string().trim().min(1).max(64),
        enabled: z.boolean().optional(),
        objective: sloRollbackObjectiveSchema.optional(),
        windows: sloRollbackWindowsSchema.optional(),
        cooldownSeconds: z.number().int().min(0).max(604_800).optional(),
        minRequests: z.number().int().min(1).max(1_000_000).optional(),
        maxRollbacksPerDeployment: z.literal(1).optional(),
    })
    .refine(
        (value) =>
            value.enabled !== undefined ||
            value.objective !== undefined ||
            value.windows !== undefined ||
            value.cooldownSeconds !== undefined ||
            value.minRequests !== undefined ||
            value.maxRollbacksPerDeployment !== undefined,
        { message: 'At least one policy field must be provided' }
    )
export type SloRollbackPolicyUpdateBody = z.output<
    typeof sloRollbackPolicyUpdateBodySchema
>

const evaluateBodySchema = z.object({
    organizationId: z.string().trim().min(1).max(64),
})

const policyOps = standard.zod(sloRollbackPolicySchema, 'sloRollbackPolicy')
const policyListOps = standard.zod(
    sloRollbackPolicyListSchema,
    'sloRollbackPolicyList'
)
const policyDeleteOps = standard.zod(
    sloRollbackDeleteResultSchema,
    'sloRollbackPolicyDelete'
)
const evaluationOps = standard.zod(
    sloRollbackEvaluationResultSchema,
    'sloRollbackEvaluation'
)
const statusOps = standard.zod(sloRollbackStatusSchema, 'sloRollbackStatus')

export const sloRollbackPolicyListContract = policyListOps
    .list()
    .path('/observability/slo-rollback/policies')
    .summary('List SLO burn-rate rollback policies for a service/environment')
    .input((b) => b.query(policyListQuerySchema))
    .output(sloRollbackPolicyListSchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackPolicyGetContract = policyOps
    .read()
    .path('/observability/slo-rollback/policies/{id}')
    .summary('Read one SLO burn-rate rollback policy')
    .input((b) => b.params(idParamSchema).query(organizationQuerySchema))
    .output(sloRollbackPolicySchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackPolicyCreateContract = policyOps
    .create()
    .path('/observability/slo-rollback/policies')
    .summary('Create an SLO burn-rate rollback policy')
    .input((b) => b.body(sloRollbackPolicyCreateBodySchema))
    .output(sloRollbackPolicySchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackPolicyUpdateContract = policyOps
    .patch()
    .path('/observability/slo-rollback/policies/{id}')
    .summary('Update an SLO burn-rate rollback policy')
    .input((b) =>
        b.params(idParamSchema).body(sloRollbackPolicyUpdateBodySchema)
    )
    .output(sloRollbackPolicySchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackPolicyDeleteContract = policyDeleteOps
    .delete()
    .path('/observability/slo-rollback/policies/{id}')
    .summary('Delete an SLO burn-rate rollback policy')
    .input((b) => b.params(idParamSchema).query(organizationQuerySchema))
    .output(sloRollbackDeleteResultSchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackEvaluateContract = evaluationOps
    .create()
    .path('/observability/slo-rollback/policies/{id}/evaluate')
    .summary(
        'Evaluate one SLO burn-rate policy and execute its rollback if breached'
    )
    .input((b) => b.params(idParamSchema).body(evaluateBodySchema))
    .output(sloRollbackEvaluationResultSchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackStatusContract = statusOps
    .read()
    .path('/observability/slo-rollback/policies/{id}/status')
    .summary('Read persisted SLO rollback policy status and action ledger')
    .input((b) => b.params(idParamSchema).query(organizationQuerySchema))
    .output(sloRollbackStatusSchema)
    .errors(sloRollbackErrors)
    .build()

export const sloRollbackRouter = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({
        policyList: sloRollbackPolicyListContract,
        policyGet: sloRollbackPolicyGetContract,
        policyCreate: sloRollbackPolicyCreateContract,
        policyUpdate: sloRollbackPolicyUpdateContract,
        policyDelete: sloRollbackPolicyDeleteContract,
        evaluate: sloRollbackEvaluateContract,
        status: sloRollbackStatusContract,
    })

export type SloRollbackContract = typeof sloRollbackRouter
