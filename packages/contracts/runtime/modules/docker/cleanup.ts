import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * FEAT-051 — the node-wide Docker cleanup policy and its execution history.
 *
 * The policy is stored in the platform's existing `app_config` key/value table
 * (see the runtime's `DockerCleanupPolicyStore`), so this contract is the
 * control surface and nothing here carries a secret. A run is persisted in
 * `docker_runtime_activities` with a cleanup-specific action, which is why the
 * history read is a normal list rather than a new table.
 */

export const dockerCleanupTriggerSchema = z.enum(['scheduled', 'manual'])
export type DockerCleanupTrigger = z.output<typeof dockerCleanupTriggerSchema>

export const dockerCleanupRunStatusSchema = z.enum([
    'running',
    'completed',
    'skipped',
    'error',
])
export type DockerCleanupRunStatus = z.output<
    typeof dockerCleanupRunStatusSchema
>

export const dockerCleanupDiskUsageSchema = z.object({
    totalBytes: z.number().int().nonnegative(),
    usedBytes: z.number().int().nonnegative(),
    freeBytes: z.number().int().nonnegative(),
    /** Used percentage with two decimals, so a 79.9% disk is not reported as 80%. */
    usedPercent: z.number().min(0).max(100),
})
export type DockerCleanupDiskUsage = z.output<
    typeof dockerCleanupDiskUsageSchema
>

export const dockerCleanupScopeCountSchema = z.object({
    planned: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
})
export type DockerCleanupScopeCount = z.output<
    typeof dockerCleanupScopeCountSchema
>

export const dockerCleanupScopeCountsSchema = z.object({
    images: dockerCleanupScopeCountSchema,
    containers: dockerCleanupScopeCountSchema,
    volumes: dockerCleanupScopeCountSchema,
    networks: dockerCleanupScopeCountSchema,
    builderCache: dockerCleanupScopeCountSchema,
})
export type DockerCleanupScopeCounts = z.output<
    typeof dockerCleanupScopeCountsSchema
>

export const dockerCleanupRunSchema = z.object({
    id: z.uuid(),
    trigger: dockerCleanupTriggerSchema,
    status: dockerCleanupRunStatusSchema,
    dryRun: z.boolean(),
    startedAt: z.string().min(1),
    finishedAt: z.string().min(1).nullable(),
    diskBefore: dockerCleanupDiskUsageSchema.nullable(),
    diskAfter: dockerCleanupDiskUsageSchema.nullable(),
    /** Bytes the engine reported (or, for images/volumes, the size it listed). */
    reclaimedBytes: z.number().int().nonnegative(),
    counts: dockerCleanupScopeCountsSchema,
    /** A non-null reason when the run failed or a scope was refused. */
    error: z.string().min(1).nullable(),
    /** Why a manual attempt was not accepted (`policy-disabled`, `already-running`). */
    reason: z.string().min(1).nullable(),
})
export type DockerCleanupRun = z.output<typeof dockerCleanupRunSchema>

/**
 * A prefix match against image references (`deployer/app`), container names,
 * volume names and network names. The same list protects all scopes: an
 * operator writes the prefix once.
 */
export const dockerCleanupExclusionSchema = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(
        /^[A-Za-z0-9._@/:-]+$/,
        'Use repository/name characters only (letters, digits, . _ @ / : -)'
    )

export const dockerCleanupScopeSelectionSchema = z.object({
    images: z.boolean().default(true),
    stoppedContainers: z.boolean().default(true),
    danglingVolumes: z.boolean().default(true),
    unusedNetworks: z.boolean().default(true),
    builderCache: z.boolean().default(true),
})
export type DockerCleanupScopeSelection = z.output<
    typeof dockerCleanupScopeSelectionSchema
>

const DEFAULT_SCOPES: DockerCleanupScopeSelection = {
    images: true,
    stoppedContainers: true,
    danglingVolumes: true,
    unusedNetworks: true,
    builderCache: true,
}

/**
 * The object shape without the cross-field checks, because the contract builder
 * needs a plain object schema for its create/patch helpers.
 */
export const dockerCleanupPolicyObjectSchema = z.object({
    /** Master switch. The scheduler never runs while this is false. */
    enabled: z.boolean().default(false),
    /** Plan and record the run, but remove nothing. */
    dryRun: z.boolean().default(false),
    /** Run when the root filesystem is at least this full. 1–100. */
    diskThresholdPercent: z
        .number()
        .int()
        .min(1)
        .max(100)
        .nullable()
        .default(null),
    /** Run when the root filesystem has at most this many free bytes. */
    minFreeBytes: z
        .number()
        .int()
        .min(0)
        .max(Number.MAX_SAFE_INTEGER)
        .nullable()
        .default(null),
    /** How often the scheduler evaluates the policy. Bounds: 1 minute … 7 days. */
    intervalSeconds: z
        .number()
        .int()
        .min(60)
        .max(7 * 24 * 60 * 60)
        .default(6 * 60 * 60),
    /**
     * Minimum age for containers, images, volumes and networks. Bounds:
     * 0 … 365 days. The builder cache has no age filter in the engine API, so
     * enabling that scope prunes its unused entries regardless of this value.
     */
    minAgeHours: z
        .number()
        .int()
        .min(0)
        .max(365 * 24)
        .default(24),
    /** `true` prunes only untagged images; `false` also prunes unused tagged images. */
    danglingImagesOnly: z.boolean().default(true),
    scopes: dockerCleanupScopeSelectionSchema.default(DEFAULT_SCOPES),
    exclusions: z.array(dockerCleanupExclusionSchema).max(200).default([]),
})
export type DockerCleanupPolicy = z.output<
    typeof dockerCleanupPolicyObjectSchema
>

/**
 * The validated policy: an enabled policy must have at least one disk trigger
 * (otherwise the scheduler could never decide to run) and at least one scope
 * (otherwise a run could never free anything).
 */
export const dockerCleanupPolicySchema =
    dockerCleanupPolicyObjectSchema.superRefine((policy, ctx) => {
        if (
            policy.enabled &&
            policy.diskThresholdPercent === null &&
            policy.minFreeBytes === null
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['diskThresholdPercent'],
                message:
                    'An enabled policy needs diskThresholdPercent or minFreeBytes',
            })
        }
        if (policy.enabled && !Object.values(policy.scopes).some(Boolean)) {
            ctx.addIssue({
                code: 'custom',
                path: ['scopes'],
                message: 'An enabled policy needs at least one scope',
            })
        }
    })

/** The default policy is disabled, so a new node never deletes anything by accident. */
export const DEFAULT_DOCKER_CLEANUP_POLICY: DockerCleanupPolicy =
    dockerCleanupPolicyObjectSchema.parse({ enabled: false })

export const dockerCleanupStatusSchema = z.object({
    policy: dockerCleanupPolicyObjectSchema,
    running: z.boolean(),
    /** The newest run record, including one that is still running. */
    lastRun: dockerCleanupRunSchema.nullable(),
})
export type DockerCleanupStatus = z.output<typeof dockerCleanupStatusSchema>

export const dockerCleanupTriggerResultSchema = z.object({
    /** False when the trigger was not a run: disabled, below threshold or already running. */
    accepted: z.boolean(),
    reason: z.string().min(1).nullable(),
    run: dockerCleanupRunSchema.nullable(),
})
export type DockerCleanupTriggerResult = z.output<
    typeof dockerCleanupTriggerResultSchema
>

export const dockerCleanupRunListSchema = z.object({
    items: z.array(dockerCleanupRunSchema),
    /** Reserved for a future keyset page; null today. */
    nextCursor: z.string().nullable(),
})
export type DockerCleanupRunList = z.output<typeof dockerCleanupRunListSchema>

export const dockerCleanupRunQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
})
export type DockerCleanupRunQueryInput = z.output<
    typeof dockerCleanupRunQuerySchema
>

export const dockerCleanupRunDetailQuerySchema = z.object({
    id: z.uuid(),
})
export type DockerCleanupRunDetailQueryInput = z.output<
    typeof dockerCleanupRunDetailQuerySchema
>

export const dockerCleanupRunBodySchema = z.object({
    /**
     * Force a dry-run for this manual attempt. It can only turn dry-run ON:
     * a stored dry-run is a safety lock, not something a trigger overrides.
     */
    dryRun: z.boolean().optional(),
})

export type DockerCleanupRunBodyInput = z.output<
    typeof dockerCleanupRunBodySchema
>

const policyOps = standard.zod(
    dockerCleanupPolicyObjectSchema,
    'dockerCleanupPolicy'
)
const runOps = standard.zod(dockerCleanupRunSchema, 'dockerCleanupRun')
const statusOps = standard.zod(dockerCleanupStatusSchema, 'dockerCleanupStatus')
const triggerOps = standard.zod(
    dockerCleanupTriggerResultSchema,
    'dockerCleanupRun'
)
const runListOps = standard.zod(dockerCleanupRunListSchema, 'dockerCleanupRun')

export const dockerCleanupPolicyContract = policyOps
    .read()
    .path('/cleanup/policy')
    .input(z.object({}))
    .output(dockerCleanupPolicyObjectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Save the complete policy. This is a replace, not a merge: every field has a
 * default, so a body that omits `enabled` disables cleanup, and an enabled
 * policy must carry a disk trigger. Operators edit the whole document.
 */
export const dockerCleanupPolicyUpdateContract = policyOps
    .patch()
    .path('/cleanup/policy')
    .input((b) => b.body(dockerCleanupPolicySchema))
    .output(dockerCleanupPolicyObjectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerCleanupStatusContract = statusOps
    .read()
    .path('/cleanup/status')
    .input(z.object({}))
    .output(dockerCleanupStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Manual trigger. It bypasses the disk threshold, never the enabled/dry-run policy. */
export const dockerCleanupRunContract = triggerOps
    .create()
    .path('/cleanup/run')
    .input((b) => b.body(dockerCleanupRunBodySchema))
    .output(dockerCleanupTriggerResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerCleanupRunsContract = runListOps
    .list()
    .path('/cleanup/runs')
    .input((b) => b.query(dockerCleanupRunQuerySchema))
    .output(dockerCleanupRunListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerCleanupRunDetailContract = runOps
    .read()
    .path('/cleanup/runs/{id}')
    .input((b) => b.params(dockerCleanupRunDetailQuerySchema))
    .output(dockerCleanupRunSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerCleanupContract = oc
    .meta(openapi({ tags: ['Docker Cleanup'], prefix: '/cleanup' }))
    .router({
        policy: dockerCleanupPolicyContract,
        updatePolicy: dockerCleanupPolicyUpdateContract,
        status: dockerCleanupStatusContract,
        run: dockerCleanupRunContract,
        runs: dockerCleanupRunsContract,
        runDetail: dockerCleanupRunDetailContract,
    })

export type DockerCleanupContract = typeof dockerCleanupContract
