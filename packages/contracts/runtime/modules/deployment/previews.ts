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
            .params(
                (p) => p`/previews/teardown/${p('deploymentId', z.uuid())}`
            )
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
