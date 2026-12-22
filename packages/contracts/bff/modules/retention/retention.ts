import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Runtime-log retention — `/retention/runtime-logs/*`.
 *
 * Tenant-scoped policies govern the global `runtime_logs` table. Enforcement is
 * server-side (worker or explicit admin run); the dashboard never polls.
 * Dry runs persist a `dry_run` ledger row with zero deletions; refusals persist
 * zero counts and name their dependency and manual path.
 *
 * Every exported symbol is prefixed `retention`/`bffRetention` so the package
 * barrel can re-export this module without collisions.
 */

export const RETENTION_MIN_DAYS = 1
export const RETENTION_MAX_DAYS = 3_650
export const RETENTION_MAX_LIMIT_VALUE = Number.MAX_SAFE_INTEGER
export const RETENTION_DEFAULT_BATCH_SIZE = 500
export const RETENTION_MAX_BATCH_SIZE = 5_000
export const RETENTION_DEFAULT_MAX_BATCHES = 20
export const RETENTION_MAX_MAX_BATCHES = 100
export const RETENTION_ARCHIVE_DEPENDENCY = 'runtime-log-archive-sink'
export const RETENTION_ARCHIVE_MANUAL_PATH =
    'Set RUNTIME_LOG_ARCHIVE_DIR to a writable directory and rerun enforcement, or disable archiveBeforeDelete on the policy.'

export const retentionTriggerSchema = z.enum(['manual', 'scheduled', 'dry_run'])
export type RetentionTrigger = z.output<typeof retentionTriggerSchema>

export const retentionRunStatusSchema = z.enum([
    'running',
    'succeeded',
    'partial',
    'failed',
    'refused',
])
export type RetentionRunStatus = z.output<typeof retentionRunStatusSchema>

export const retentionCheckpointSchema = z.object({
    cursorOccurredAt: z.iso.datetime().nullable(),
    cursorId: z.uuid().nullable(),
})
export type RetentionCheckpoint = z.output<typeof retentionCheckpointSchema>

const retentionLimitValueSchema = z
    .number()
    .int()
    .min(1)
    .max(RETENTION_MAX_LIMIT_VALUE)

export const retentionPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string().min(1).max(128),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    scopeKey: z.string().min(1).max(300),
    name: z.string().max(200),
    enabled: z.boolean(),
    retentionDays: z
        .number()
        .int()
        .min(RETENTION_MIN_DAYS)
        .max(RETENTION_MAX_DAYS)
        .nullable(),
    maxBytes: retentionLimitValueSchema.nullable(),
    maxEntries: retentionLimitValueSchema.nullable(),
    archiveBeforeDelete: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().min(1).max(200),
    updatedBy: z.string().min(1).max(200),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RetentionPolicy = z.output<typeof retentionPolicySchema>

/**
 * Upsert body. The server derives the tenant from the authenticated session and
 * the deterministic scope key from project/service; at least one limit is
 * required, and optional booleans default server-side (not via Zod defaults so
 * a PATCH-like caller cannot silently inject defaults).
 */
export const retentionPolicyInputSchema = z
    .object({
        projectId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        name: z.string().trim().max(200).optional(),
        enabled: z.boolean().optional(),
        retentionDays: z
            .number()
            .int()
            .min(RETENTION_MIN_DAYS)
            .max(RETENTION_MAX_DAYS)
            .nullable()
            .optional(),
        maxBytes: retentionLimitValueSchema.nullable().optional(),
        maxEntries: retentionLimitValueSchema.nullable().optional(),
        archiveBeforeDelete: z.boolean().optional(),
    })
    .strict()
    .refine(
        (value) =>
            (value.retentionDays ?? null) !== null ||
            (value.maxBytes ?? null) !== null ||
            (value.maxEntries ?? null) !== null,
        {
            message:
                'At least one retention limit (retentionDays, maxBytes or maxEntries) is required.',
        }
    )
export type RetentionPolicyInput = z.output<typeof retentionPolicyInputSchema>

export const retentionRunSchema = z.object({
    id: z.uuid(),
    policyId: z.uuid().nullable(),
    organizationId: z.string().min(1).max(128),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    scopeKey: z.string().min(1).max(300),
    trigger: retentionTriggerSchema,
    status: retentionRunStatusSchema,
    dryRun: z.boolean(),
    cutoff: z.iso.datetime().nullable(),
    eligible: z.number().int().nonnegative(),
    eligibleBytes: z.number().int().nonnegative(),
    deleted: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
    checkpoint: retentionCheckpointSchema.nullable(),
    error: z.string().nullable(),
    refusalCode: z.string().nullable(),
    dependency: z.string().nullable(),
    notChecked: z.array(z.string()),
    actorId: z.string().nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
})
export type RetentionRun = z.output<typeof retentionRunSchema>

export const retentionSelectionSchema = z
    .object({
        policyId: z.uuid().optional(),
        projectId: z.uuid().optional(),
        serviceId: z.uuid().optional(),
        scope: z
            .object({
                projectId: z.uuid().nullable().optional(),
                serviceId: z.uuid().nullable().optional(),
            })
            .strict()
            .optional(),
        batchSize: z
            .number()
            .int()
            .min(1)
            .max(RETENTION_MAX_BATCH_SIZE)
            .optional(),
        maxBatches: z
            .number()
            .int()
            .min(1)
            .max(RETENTION_MAX_MAX_BATCHES)
            .optional(),
    })
    .strict()
    .refine(
        (value) =>
            value.policyId === undefined ||
            (value.projectId === undefined &&
                value.serviceId === undefined &&
                value.scope === undefined),
        {
            message:
                'Provide either policyId or a scope (projectId/serviceId/scope), not both.',
        }
    )
export type RetentionSelection = z.output<typeof retentionSelectionSchema>

export const retentionArchiveStatusSchema = z.object({
    available: z.boolean(),
    dependency: z.string(),
    manualPath: z.string(),
    detail: z.string(),
})
export type RetentionArchiveStatus = z.output<
    typeof retentionArchiveStatusSchema
>

export const retentionStatusSchema = z.object({
    generatedAt: z.iso.datetime(),
    archive: retentionArchiveStatusSchema,
    lastRun: retentionRunSchema.nullable(),
    lastRuns: z.array(retentionRunSchema),
})
export type RetentionStatus = z.output<typeof retentionStatusSchema>

export const retentionRunListQuerySchema = z.object({
    policyId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type RetentionRunListQuery = z.output<typeof retentionRunListQuerySchema>

const policyOps = standard.zod(retentionPolicySchema, 'bffRetentionPolicy')
const runOps = standard.zod(retentionRunSchema, 'bffRetentionRun')
const statusOps = standard.zod(retentionStatusSchema, 'bffRetentionStatus')

/** GET /retention/runtime-logs/policies */
export const bffRetentionPoliciesListContract = policyOps
    .list()
    .path('/retention/runtime-logs/policies')
    .summary('List runtime-log retention policies in the active organization')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(retentionPolicySchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /retention/runtime-logs/policies/{id} */
export const bffRetentionPolicyGetContract = policyOps
    .read({ idFieldName: 'id' })
    .path('/retention/runtime-logs/policies/{id}')
    .summary('Read one runtime-log retention policy')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(retentionPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /retention/runtime-logs/policies/upsert */
export const bffRetentionPolicyUpsertContract = policyOps
    .create()
    .path('/retention/runtime-logs/policies/upsert')
    .summary('Create or replace a runtime-log retention policy by scope')
    .input((b) => b.body(retentionPolicyInputSchema))
    .output(retentionPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /retention/runtime-logs/policies/{id} */
export const bffRetentionPolicyDeleteContract = policyOps
    .delete({ idFieldName: 'id' })
    .path('/retention/runtime-logs/policies/{id}')
    .summary('Delete a runtime-log retention policy')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /retention/runtime-logs/status */
export const bffRetentionStatusContract = statusOps
    .list()
    .path('/retention/runtime-logs/status')
    .summary('Retention archive availability and recent enforcement runs')
    .input(z.object({}).optional())
    .output(retentionStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /retention/runtime-logs/runs */
export const bffRetentionRunsListContract = runOps
    .list()
    .path('/retention/runtime-logs/runs')
    .summary(
        'List recent runtime-log retention runs in the active organization'
    )
    .input((b) => b.query(retentionRunListQuerySchema))
    .output(z.object({ items: z.array(retentionRunSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /retention/runtime-logs/enforce */
export const bffRetentionEnforceContract = runOps
    .create()
    .path('/retention/runtime-logs/enforce')
    .summary('Run runtime-log retention enforcement now (platform admin)')
    .input((b) => b.body(retentionSelectionSchema))
    .output(retentionRunSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /retention/runtime-logs/dry-run */
export const bffRetentionDryRunContract = runOps
    .create()
    .path('/retention/runtime-logs/dry-run')
    .summary(
        'Estimate eligible runtime-log rows without deleting (platform admin)'
    )
    .input((b) => b.body(retentionSelectionSchema))
    .output(retentionRunSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffRetentionContract = oc
    .meta(openapi({ tags: ['Retention'] }))
    .router({
        policies: oc.router({
            list: bffRetentionPoliciesListContract,
            get: bffRetentionPolicyGetContract,
            upsert: bffRetentionPolicyUpsertContract,
            delete: bffRetentionPolicyDeleteContract,
        }),
        status: bffRetentionStatusContract,
        runs: oc.router({
            list: bffRetentionRunsListContract,
        }),
        enforce: bffRetentionEnforceContract,
        dryRun: bffRetentionDryRunContract,
    })

export type BffRetentionContract = typeof bffRetentionContract
export const retentionContract = bffRetentionContract
export type RetentionContract = typeof retentionContract
