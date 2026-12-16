import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

/** Flag vocabulary mirrors the platform BFF without importing its package. */
export const runtimeFlagKindSchema = z.enum([
    'boolean',
    'string',
    'number',
    'json',
])

export type RuntimeFlagKind = z.infer<typeof runtimeFlagKindSchema>

export const runtimeFlagValueSchema = z.union([
    z.boolean(),
    z.string(),
    z.number(),
    z.array(z.unknown()),
    z.record(z.string(), z.unknown()),
])

export type RuntimeFlagValue = z.infer<typeof runtimeFlagValueSchema>

export const runtimeFlagScopeKindSchema = z.enum([
    'platform',
    'project',
    'environment',
    'service',
])

export type RuntimeFlagScopeKind = z.infer<typeof runtimeFlagScopeKindSchema>

export const runtimeFlagKeySchema = z
    .string()
    .regex(
        /^[a-z0-9][a-z0-9._-]{0,119}$/,
        'Use lowercase letters, digits, dots, dashes or underscores (1–120 characters, starting with a letter or digit).'
    )

export type RuntimeFlagKey = z.infer<typeof runtimeFlagKeySchema>

export const runtimeFlagSnapshotEntrySchema = z.object({
    id: z.string(),
    key: runtimeFlagKeySchema,
    name: z.string(),
    description: z.string(),
    kind: runtimeFlagKindSchema,
    value: runtimeFlagValueSchema,
    enabled: z.boolean(),
    scopeKind: runtimeFlagScopeKindSchema,
    scopeRef: z.string(),
    projectId: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    priority: z.number().int(),
    rolloutPercentage: z.number().int().min(0).max(100),
    rowVersion: z.number().int().positive(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeFlagSnapshotEntry = z.infer<
    typeof runtimeFlagSnapshotEntrySchema
>

export const runtimeFlagSnapshotSchema = z.object({
    version: z.string(),
    etag: z.string(),
    generatedAt: z.iso.datetime(),
    subjectId: z.string().nullable(),
    flags: z.array(runtimeFlagSnapshotEntrySchema),
})

export type RuntimeFlagSnapshot = z.infer<typeof runtimeFlagSnapshotSchema>

export const runtimeFlagEvaluationSourceSchema = z.enum(['flag', 'fallback'])

export const runtimeFlagEvaluationReasonSchema = z.enum([
    'matched',
    'rollout_excluded',
    'unknown',
    'disabled',
    'kind_mismatch',
])

export const runtimeFlagEvaluationSchema = z.object({
    key: z.string(),
    value: runtimeFlagValueSchema,
    kind: runtimeFlagKindSchema,
    source: runtimeFlagEvaluationSourceSchema,
    reason: runtimeFlagEvaluationReasonSchema,
    flagId: z.string().nullable(),
    scopeKind: runtimeFlagScopeKindSchema.nullable(),
})

export type RuntimeFlagEvaluation = z.infer<typeof runtimeFlagEvaluationSchema>

export const runtimeFlagEvaluateInputSchema = z.object({
    key: runtimeFlagKeySchema,
    fallback: runtimeFlagValueSchema,
    subjectId: z.string().trim().min(1).max(200).optional(),
})

export type RuntimeFlagEvaluateInput = z.infer<
    typeof runtimeFlagEvaluateInputSchema
>

export const runtimeFlagWatchQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
})

export type RuntimeFlagWatchQuery = z.infer<typeof runtimeFlagWatchQuerySchema>

export const runtimeFlagWatchEventSchema = z.object({
    version: z.string(),
    etag: z.string(),
    generatedAt: z.iso.datetime(),
    subjectId: z.string().nullable(),
    changedKeys: z.array(z.string()),
    flags: z.array(runtimeFlagSnapshotEntrySchema),
})

export type RuntimeFlagWatchEvent = z.infer<typeof runtimeFlagWatchEventSchema>

export const runtimeFlagsSnapshotContract = standard
    .zod(runtimeFlagSnapshotSchema, 'runtimeFlagSnapshot')
    .read()
    .path('/v1/flags')
    .input(z.object({}))
    .output(runtimeFlagSnapshotSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsEvaluateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/flags/evaluate',
})
    .input((b) => b.body(runtimeFlagEvaluateInputSchema))
    .output(runtimeFlagEvaluationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsWatchContract = standard
    .zod(runtimeFlagWatchEventSchema, 'runtimeFlagWatchEvent')
    .list()
    .path('/v1/flags/watch')
    .input((b) => b.query(runtimeFlagWatchQuerySchema))
    .output(eventIterator(runtimeFlagWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsContract = oc.router({
    snapshot: runtimeFlagsSnapshotContract,
    evaluate: runtimeFlagsEvaluateContract,
    watch: runtimeFlagsWatchContract,
})

export type RuntimeFlagsContract = typeof runtimeFlagsContract
