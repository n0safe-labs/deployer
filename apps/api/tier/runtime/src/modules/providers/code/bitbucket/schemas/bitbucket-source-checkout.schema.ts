import z from 'zod/v4'

/**
 * The Bitbucket arm of `DeploymentSourceCheckoutContext`.
 *
 * Kept in the Bitbucket provider folder (not the shared entities union) while
 * the Gitea and Bitbucket providers are wired in parallel. The wiring step
 * (`BITBUCKET-WIRING.md`) adds this schema to
 * `packages/contracts/entities/.../source-checkout.schema.ts`; until then the
 * provider parses with the same shape and widens it at the one return
 * boundary.
 */
export const bitbucketSourceCheckoutContextSchema = z.object({
    provider: z.literal('bitbucket'),
    repositoryUrl: z.string().min(1),
    branch: z.string().min(1),
    commitSha: z.string().min(1).optional(),
    /** The pull request id, when the ref is `refs/pull-requests/<id>/from`. */
    pullRequestId: z.number().int().positive().optional(),
})

export type BitbucketSourceCheckoutContext = z.infer<
    typeof bitbucketSourceCheckoutContextSchema
>
