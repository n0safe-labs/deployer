import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Preview environment read model — exposes the `preview_environments` table
 * (previously write-only / dead) so the web UI can show real preview state:
 * active/expired, webhook-triggered, expiry, source metadata.
 */
export const previewEnvironmentSchema = z.object({
    id: z.string(),
    subdomain: z.string(),
    fullDomain: z.string(),
    sslEnabled: z.boolean(),
    isActive: z.boolean(),
    webhookTriggered: z.boolean(),
    expiresAt: z.string().nullable(),
    deploymentId: z.string().nullable(),
    metadata: z
        .object({
            pullRequestUrl: z.string().nullable().optional(),
            branchName: z.string().nullable().optional(),
            lastAccessedAt: z.string().nullable().optional(),
            accessCount: z.number().nullable().optional(),
        })
        .nullable()
        .optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const listServicePreviewsOutputSchema = z.object({
    previews: z.array(previewEnvironmentSchema),
})

const previewOps = standard.zod(
    listServicePreviewsOutputSchema,
    'servicePreviews'
)

export const listServicePreviewsContract = previewOps
    .list()
    // The static segment lives in the params TEMPLATE: `.params()` defines the whole path, so a `.path("/previews")` before it
    // was silently dropped and this became `GET /deployments/{serviceId}`, colliding with `findById`.
    .input((b) => b.params((p) => p`/previews/${p('serviceId', z.uuid())}`))
    .output(listServicePreviewsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Teardown a preview's resources ───────────────────────────────────────
//
// DEPLOY-104: retiring a preview removes what the run CREATED — the runner
// resource (swarm service / container) and the deployment's running work.
// Idempotent: a deployment whose row is already gone answers `alreadyGone`,
// so a retried teardown (PR close, TTL sweep, project delete) never fails on
// the second pass. Peer-only: fleet owns the preview lifecycle and calls this
// as the system actor, so there is no user to authorize.

export const previewTeardownOutputSchema = z.object({
    deploymentId: z.string(),
    /** The deployment was live and is now stopped/cancelled. */
    cancelled: z.boolean(),
    /** The runner resource was removed (or was already absent). */
    resourceRemoved: z.boolean(),
    /** No deployment row exists for this id. */
    alreadyGone: z.boolean(),
})

const previewTeardownOps = standard.zod(
    previewTeardownOutputSchema,
    'previewTeardown'
)

export const previewTeardownContract = previewTeardownOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/teardown/${p('deploymentId', z.uuid())}`)
            // Nothing to send: the deployment id is the whole request. Declared
            // explicitly so the builder does not default the body to the output.
            .body(z.object({}))
    )
    .output(previewTeardownOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Promote preview → stable ─────────────────────────────────────────────

export const promoteServicePreviewOutputSchema = z.object({
    promoted: z.boolean(),
    host: z.string().nullable(),
    reason: z.string().nullable().optional(),
    mappingId: z.string().nullable().optional(),
})

const promotePreviewOps = standard.zod(
    promoteServicePreviewOutputSchema,
    'promoteServicePreview'
)

export const promoteServicePreviewContract = promotePreviewOps
    .create()
    // As above: `.path("/previews/promote")` was dropped and this was `POST /deployments/{serviceId}`, which captured every
    // other single-segment POST (`/trigger`, `/trigger-event`, `/upload-bundle`) before its own route was reached.
    .input((b) =>
        b
            .params((p) => p`/previews/promote/${p('serviceId', z.uuid())}`)
            .body(z.object({ previewName: z.string().min(1) }))
    )
    .output(promoteServicePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Preview RUN (PROJ-164): a whole graph, not one service ──────────────
//
// The preview resolver produces the plan; this procedure executes it. The
// schema lives HERE, beside the procedure that carries it, so the executor
// (`parsePreviewRunPlan`) parses exactly the shape the caller was validated
// against — one definition, not two that can drift.

export const previewDependencyModeSchema = z.enum([
    /** Reuse the project's stable resource (its DB, its API). Never mutated. */
    'shared',
    /** Reuse the staging resource of the same project. Never mutated. */
    'staging',
    /** A resource this run creates and owns. */
    'isolated',
    /** A throwaway resource this run creates and owns. */
    'ephemeral',
    /** A resource outside the platform; only its URL is linked. */
    'external',
])
export type PreviewDependencyMode = z.infer<typeof previewDependencyModeSchema>

export const previewDependencySeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])

export const previewDependencyKindSchema = z.enum(['service', 'database'])

export const previewRunDependencySchema = z.object({
    /** The key the plan uses in `dependsOn` and `links` (`db`, `api`, `web`). */
    key: z.string().min(1),
    /** The deployer service to deploy when the mode is owned. Absent for an external link. */
    serviceId: z.uuid().nullable().optional(),
    /** Keys this dependency must be deployed after. */
    dependsOn: z.array(z.string().min(1)).default([]),
    mode: previewDependencyModeSchema,
    /** What the dependency is: a deployed service, or a database this run may create. */
    kind: previewDependencyKindSchema.default('service'),
    /** Schema/backup seeding. Only legal on resources this run creates — never on a shared one. */
    seed: previewDependencySeedSchema.default('none'),
    /** A URL to link when the dependency is external. */
    externalUrl: z.string().min(1).nullable().optional(),
    /** A pinned resource name; the executor derives a run-scoped one when absent. */
    resourceId: z.string().min(1).nullable().optional(),
})
export type PreviewRunDependency = z.infer<typeof previewRunDependencySchema>

export const previewRunPlanSchema = z.object({
    projectId: z.uuid(),
    /** The key of the entry service (the front end): deployed after every dependency. */
    rootKey: z.string().min(1),
    dependencies: z.array(previewRunDependencySchema).min(1),
    /**
     * Resolved link values per dependency key: `{ db: { DATABASE_URL: '…' } }`. The executor injects
     * them into the environment of every deployment that depends on that key.
     */
    links: z.record(z.string(), z.record(z.string(), z.string())).default({}),
})
export type PreviewRunPlan = z.infer<typeof previewRunPlanSchema>

export const deployPreviewRunOutputSchema = z.object({
    runId: z.string(),
    /** The run's execution layers, in graph order: only the first is queued. */
    waves: z.array(
        z.object({
            index: z.number().int().min(0),
            deployments: z.array(
                z.object({
                    key: z.string(),
                    mode: z.string(),
                    deploymentId: z.string().nullable(),
                })
            ),
        })
    ),
})
export type DeployPreviewRunOutput = z.infer<
    typeof deployPreviewRunOutputSchema
>

const previewRunOps = standard.zod(deployPreviewRunOutputSchema, 'previewRun')

/**
 * POST /previews/run
 *
 * Executes a resolved preview plan: creates (or links) every dependency the
 * plan names, orders the waves, and writes the run ledger BEFORE the first
 * wave. Peer-only like `previewTeardown`: fleet owns the PR lifecycle and
 * calls this as the system actor.
 */
export const deployPreviewRunContract = previewRunOps
    .create()
    .path('/previews/run')
    .input((b) =>
        b.body(
            z.object({
                plan: previewRunPlanSchema,
                /**
                 * DEPLOY-106: the pull request's head lives in a fork. Fleet reads it
                 * from the verified webhook; a fork run builds only when the project
                 * opted in and never receives the service's environment.
                 */
                isFork: z.boolean().default(false),
            })
        )
    )
    .output(deployPreviewRunOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewRunTeardownOutputSchema = z.object({
    runId: z.string(),
    /** The run was already torn down; nothing was released again. */
    alreadyTornDown: z.boolean(),
    /** Only the resources this run OWNED, released by this call. */
    released: z.array(
        z.object({
            key: z.string(),
            resourceId: z.string().nullable(),
            deploymentId: z.string().nullable(),
        })
    ),
})
export type PreviewRunTeardownOutput = z.infer<
    typeof previewRunTeardownOutputSchema
>

const previewRunTeardownOps = standard.zod(
    previewRunTeardownOutputSchema,
    'previewRunTeardown'
)

/**
 * POST /previews/run/{runId}/teardown
 *
 * Releases what the run created and stops its still-running work. Idempotent:
 * a torn-down run answers `alreadyTornDown` instead of failing, so PR close,
 * TTL sweep and project delete can all call it.
 */
export const teardownPreviewRunContract = previewRunTeardownOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/run/${p('runId', z.uuid())}/teardown`)
            // Nothing to send: the run id is the whole request. Declared
            // explicitly so the builder does not default the body to the output.
            .body(z.object({}))
    )
    .output(previewRunTeardownOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
