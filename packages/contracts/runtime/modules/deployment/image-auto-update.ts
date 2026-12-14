import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { imageAutoUpdateStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * FEAT-069: run one image auto-update check NOW.
 *
 * The policy is service-level and lives in `builderConfig.autoUpdate`. This is
 * the manual counterpart of the runtime sweep: it resolves the configured
 * image tag's digest and, when it changed, queues a normal deployment. The
 * runtime keeps the write access check, so the screen cannot bypass it, and
 * the queued release goes through the same scan gate as any other deploy.
 */
export const imageAutoUpdateCheckResultSchema = z.object({
    serviceId: z.uuid(),
    status: imageAutoUpdateStatusSchema,
    message: z.string(),
})
export type ImageAutoUpdateCheckResult = z.infer<
    typeof imageAutoUpdateCheckResultSchema
>

const imageAutoUpdateCheckOps = standard.zod(
    imageAutoUpdateCheckResultSchema,
    'deploymentCheckImageAutoUpdate'
)

export const deploymentCheckImageAutoUpdateContract = imageAutoUpdateCheckOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/${p('serviceId', z.uuid())}/image-auto-update/check`
            )
            .body(z.object({}))
    )
    .output(imageAutoUpdateCheckResultSchema)
    .errors((e) => [
        // 404 service not found; 403 without deploy access.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── E10: read-only image comparison ────────────────────────────────────────

/**
 * The configured image tag resolved NOW, compared with the digest recorded on
 * the newest successful deployment. This read queues no deployment and writes
 * no stored status — unlike the check above, which persists its outcome and
 * may queue a release. `unknown` is a real answer: a missing image, no
 * successful deployment, no recorded digest or a registry failure is named in
 * `reason` instead of being dressed up as "current".
 */
export const deploymentImageUpdateComparisonSchema = z.object({
    serviceId: z.uuid(),
    /** The configured prebuilt image, or null for a repository source. */
    image: z.string().nullable(),
    /** Digest recorded on the deployment in force; null when none is recorded. */
    runningDigest: z.string().nullable(),
    /** Digest the image reference resolves to now; null when unresolved. */
    registryDigest: z.string().nullable(),
    verdict: z.enum(['current', 'update_available', 'unknown']),
    source: z.enum(['registry', 'pinned_reference', 'none']),
    /** Why the verdict is `unknown`; null when a comparison was made. */
    reason: z.string().nullable(),
    checkedAt: z.string(),
})
export type DeploymentImageUpdateComparison = z.infer<
    typeof deploymentImageUpdateComparisonSchema
>

const deploymentCompareImageUpdateOps = standard.zod(
    deploymentImageUpdateComparisonSchema,
    'deploymentCompareImageUpdate'
)

export const deploymentCompareImageUpdateContract =
    deploymentCompareImageUpdateOps
        .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
        .input((b) =>
            b.params((p) => p`/${p('serviceId', z.uuid())}/image-update`)
        )
        .output(deploymentImageUpdateComparisonSchema)
        .errors((e) => [
            // 404 service not found; 403 without deploy access. A pure read cannot
            // refuse with a state conflict, so no 409 is declared; `unknown` is an
            // output verdict, not an error.
            ...standardDomainErrorContracts(e, { without: ['conflict'] }),
        ])
        .build()

/**
 * The read-only comparison as its own router (the depth contracts' pattern),
 * so the BFF can mount it without importing the aggregate deployment router.
 * The primary also adds `compareImageUpdate` to `deploymentContract` in
 * `index.ts` (same contract, same path) so the runtime contract surface
 * counts it; see the worker report.
 */
export const deploymentImageUpdateRouter = oc
    .meta(openapi({ tags: ['Deployment'], prefix: '/deployments' }))
    .router({
        compareImageUpdate: deploymentCompareImageUpdateContract,
    })
