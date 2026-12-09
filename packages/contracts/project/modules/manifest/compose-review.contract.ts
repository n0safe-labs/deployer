import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The compose review gate, as a server contract.
 *
 * The dashboard once kept this in localStorage, which meant only its buttons
 * honoured it: an API, CLI, MCP, webhook or cascade deploy never saw it. The
 * project service now owns the block plan (`plan`) and the accept (`apply`);
 * the runtime queue worker enforces the row at execution time.
 *
 * `plan` records a fresh read WITHOUT moving the reviewed baseline: a
 * difference becomes `pending_*`. `apply` is the reviewer's accept and needs
 * the version and fingerprint it read. Paths are project-scoped because access
 * is project-scoped, exactly like the release-policy endpoints beside them.
 */

export const composeSnapshotServiceSchema = z
    .object({
        name: z.string().min(1).max(200),
        image: z.string().nullable(),
        build: z.string().nullable(),
        command: z.string().nullable(),
        replicas: z.int().nullable(),
        ports: z.array(z.int().min(1).max(65535)),
        dependsOn: z.array(z.string()),
        environment: z.array(z.string()),
        environmentHash: z.string().min(1).max(64),
        volumes: z.array(z.string()),
        labels: z.array(z.string()),
        restart: z.string().nullable(),
        healthcheck: z.string().nullable(),
    })
    .strict()

export const composeSnapshotSchema = z
    .object({
        path: z.string().min(1).max(1024),
        services: z.array(composeSnapshotServiceSchema).max(500),
        namedVolumes: z.array(z.string()).max(500),
        networks: z.array(z.string()).max(500),
    })
    .strict()

export const composeFieldChangeSchema = z
    .object({
        field: z.string().min(1),
        before: z.string().nullable(),
        after: z.string().nullable(),
    })
    .strict()

export const composeServiceChangeSchema = z
    .object({
        name: z.string().min(1),
        fields: z.array(composeFieldChangeSchema),
    })
    .strict()

export const composeDiffSchema = z.object({
    sourceChanged: z.boolean(),
    pathChanged: z.boolean(),
    volumesChanged: z.boolean(),
    networksChanged: z.boolean(),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    changed: z.array(composeServiceChangeSchema),
    hasChanges: z.boolean(),
})

export const composeReviewSourceSchema = z
    .object({
        provider: z.literal('github'),
        appId: z.string().max(200),
        owner: z.string().min(1).max(200),
        repo: z.string().min(1).max(200),
        /** Empty means the repository's default branch. */
        branch: z.string().max(200),
        path: z.string().min(1).max(1024),
    })
    .strict()

export const composeReviewStatusSchema = z.enum([
    'reviewed',
    'pending',
    'missing',
])
export type ComposeReviewStatus = z.output<typeof composeReviewStatusSchema>

export const composeReviewPendingSchema = z.object({
    snapshot: composeSnapshotSchema,
    diff: composeDiffSchema,
    fingerprint: z.string().min(1),
    at: z.string(),
})

export const serviceComposeReviewViewSchema = z.object({
    serviceId: z.uuid(),
    status: composeReviewStatusSchema,
    provider: z.string(),
    appId: z.string(),
    owner: z.string(),
    repo: z.string(),
    branch: z.string(),
    path: z.string(),
    /** The fingerprint of the last read; null before the first read. */
    fingerprint: z.string().nullable(),
    reviewedFingerprint: z.string().nullable(),
    serviceConfigHash: z.string().nullable(),
    baselineSnapshot: composeSnapshotSchema.nullable(),
    pending: composeReviewPendingSchema.nullable(),
    version: z.int().nonnegative(),
    checkedAt: z.string().nullable(),
    reviewedAt: z.string().nullable(),
    reviewedBy: z.string().nullable(),
})
export type ServiceComposeReviewView = z.output<
    typeof serviceComposeReviewViewSchema
>

export const composeReviewPlanInputSchema = z
    .object({
        snapshot: composeSnapshotSchema,
        source: composeReviewSourceSchema,
    })
    .strict()
export type ComposeReviewPlanInput = z.output<
    typeof composeReviewPlanInputSchema
>

export const composeReviewApplyInputSchema = z
    .object({
        /** The version the caller read; 0 means "no row yet" (the first review). */
        expectedVersion: z.int().nonnegative(),
        /** The fingerprint the caller was shown and is accepting. */
        fingerprint: z.string().min(1),
        snapshot: composeSnapshotSchema,
        source: composeReviewSourceSchema,
    })
    .strict()
export type ComposeReviewApplyInput = z.output<
    typeof composeReviewApplyInputSchema
>

const composeReviewOps = standard.zod(
    serviceComposeReviewViewSchema,
    'serviceComposeReview'
)

export const serviceComposeReviewReadContract = composeReviewOps
    .read()
    .summary(
        'Read a service compose review (status, baseline and pending diff)'
    )
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('projectId', z.uuid())}/services/${p('serviceId', z.uuid())}/compose-review`
        )
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceComposeReviewPlanContract = composeReviewOps
    .create()
    .summary('Record a compose read (the block plan; never moves the baseline)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/services/${p('serviceId', z.uuid())}/compose-review/plan`
            )
            .body(composeReviewPlanInputSchema)
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceComposeReviewApplyContract = composeReviewOps
    .create()
    .summary('Accept a compose read as the reviewed baseline (version-guarded)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/services/${p('serviceId', z.uuid())}/compose-review/apply`
            )
            .body(composeReviewApplyInputSchema)
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
