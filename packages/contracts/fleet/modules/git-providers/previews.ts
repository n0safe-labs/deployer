/**
 * C06 — pull-request preview procedures.
 *
 * A preview row is the fleet's durable state machine for one PR; the list is
 * the operator's read model (joined to the deployment that backs it, and to
 * the last published status check), and `remove` tears one down by request.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import z from 'zod/v4'

import {
    gitProviderSchema,
    pullRequestPreviewSchema,
    pullRequestPreviewStatusSchema,
} from './schema'

// ─── Inputs ────────────────────────────────────────────────────────────────

export const listPullRequestPreviewsQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    provider: gitProviderSchema.optional(),
    status: pullRequestPreviewStatusSchema.optional(),
    connectionId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type ListPullRequestPreviewsQuery = z.output<
    typeof listPullRequestPreviewsQuerySchema
>

/** Destructive: tearing a preview down must be explicit. */
export const removePullRequestPreviewInputSchema = z.object({
    confirm: z.literal(true),
    reason: z.string().min(1).max(200).optional(),
})
export type RemovePullRequestPreviewInput = z.input<
    typeof removePullRequestPreviewInputSchema
>

// ─── Outputs ───────────────────────────────────────────────────────────────

const previewListSchema = z.object({
    previews: z.array(pullRequestPreviewSchema),
})

const removePreviewOutputSchema = z.object({
    id: z.string(),
    destroyed: z.boolean(),
    alreadyGone: z.boolean(),
    /** True when the runner resource behind the preview was actually removed. */
    resourceRemoved: z.boolean(),
    status: pullRequestPreviewStatusSchema,
})

// ─── Contracts ─────────────────────────────────────────────────────────────

const previewOps = standard.zod(pullRequestPreviewSchema, 'pullRequestPreview')

export const listPullRequestPreviewsContract = previewOps
    .list()
    .path('/git-providers/previews')
    .input((b) => b.query(listPullRequestPreviewsQuerySchema))
    .output(previewListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getPullRequestPreviewContract = previewOps
    .read()
    .input((b) =>
        b.params((p) => p`/git-providers/previews/${p('id', z.uuid())}`)
    )
    .output(pullRequestPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Destroy a preview now: the deployment, its route/DNS and the row. The client
 * must confirm explicitly; the answer distinguishes "destroyed now" from
 * "already gone" instead of turning a repeated click into a 404.
 */
export const removePullRequestPreviewContract = previewOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/previews/${p('id', z.uuid())}/remove`
            )
            .body(removePullRequestPreviewInputSchema)
    )
    .output(removePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const gitProviderPreviewsContract = {
    list: listPullRequestPreviewsContract,
    get: getPullRequestPreviewContract,
    remove: removePullRequestPreviewContract,
}

export type GitProviderPreviewsContract = typeof gitProviderPreviewsContract
