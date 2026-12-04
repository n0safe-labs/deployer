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
