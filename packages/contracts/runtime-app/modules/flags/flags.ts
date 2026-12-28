import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The value a feature flag can carry on the wire.
 *
 * Boolean flags are a subset of this union; string, number, JSON object, and
 * JSON array cover the remaining flag types.
 */
export const runtimeFeatureFlagValueSchema = z.union([
    z.boolean(),
    z.string(),
    z.number(),
    z.record(z.string(), z.unknown()),
    z.array(z.unknown()),
])
export type RuntimeFeatureFlagValue = z.output<
    typeof runtimeFeatureFlagValueSchema
>

/** One evaluated flag, including which layer answered and why. */
export const runtimeFlagEvaluationSchema = z.object({
    key: z.string(),
    value: runtimeFeatureFlagValueSchema,
    kind: z.enum(['boolean', 'string', 'number', 'json']),
    source: z.enum(['flag', 'fallback']),
    reason: z.enum([
        'matched',
        'rollout_excluded',
        'unknown',
        'disabled',
        'kind_mismatch',
    ]),
    flagId: z.string().nullable(),
    scopeKind: z
        .enum(['platform', 'project', 'environment', 'service'])
        .nullable(),
})
export type RuntimeFlagEvaluation = z.output<typeof runtimeFlagEvaluationSchema>

/**
 * Optional narrowing of the evaluation request.
 *
 * `keys` is a comma-separated list of flag keys; absent evaluates every flag
 * visible to the workload. `subjectId` overrides the rollout subject for this
 * evaluation.
 */
export const runtimeFlagsQuerySchema = z.object({
    keys: z.string().max(1000).optional(),
    subjectId: z.string().min(1).max(256).optional(),
})
export type RuntimeFlagsQuery = z.output<typeof runtimeFlagsQuerySchema>

export const runtimeFlagsEvaluationsSchema = z.object({
    evaluations: z.array(runtimeFlagEvaluationSchema),
    generatedAt: z.string(),
})
export type RuntimeFlagsEvaluations = z.output<
    typeof runtimeFlagsEvaluationsSchema
>

export const runtimeFlagsEvaluateContract = standard
    .zod(runtimeFlagsEvaluationsSchema, 'runtimeFlagsEvaluations')
    .list()
    .path('/v1/flags')
    .input((b) => b.query(runtimeFlagsQuerySchema))
    .output(runtimeFlagsEvaluationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
