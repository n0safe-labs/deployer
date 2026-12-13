/**
 * Preview environments (WEB-048 / PROJ-073 / DEPLOY-108).
 *
 * A project manages its previews from one place: TTL, PR link, the runtime
 * resource behind each preview, plus extend and destroy. The lifecycle itself
 * stays in `PreviewProvisioningService`; this controller only binds contracts.
 *
 * Project membership is decided in the BFF delegation (the public surface),
 * which narrows every call to a project the caller can read; fleet is reached
 * by a peer, so the route is declared delegated here (SEC-010).
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { previewsContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PreviewProvisioningService } from '../services/preview-provisioning/preview-provisioning.service'

import type { ProjectPreviewRow } from '../repositories/preview-environment.repository'

const PROJECT_SCOPE_REASON =
    'the preview queries are scoped by the project id the public caller was authorized for'

/**
 * TTL and resource facts carry no secret; the response is the read model.
 * Dates are serialized here so the procedure's output stays a plain schema.
 */
function toPreviewDto(row: ProjectPreviewRow) {
    return {
        id: row.id,
        subdomain: row.subdomain,
        fullDomain: row.fullDomain,
        serviceId: row.serviceId,
        serviceName: row.serviceName,
        isActive: row.isActive,
        webhookTriggered: row.webhookTriggered,
        expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
        deploymentId: row.deploymentId,
        deploymentStatus: row.deploymentStatus,
        provisioningStatus: row.provisioningStatus,
        provisioningError: row.provisioningError,
        containerName: row.containerName,
        containerImage: row.containerImage,
        pullRequestUrl: row.pullRequestUrl,
        branchName: row.branchName,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

@Controller()
export class PreviewController {
    @Implement(previewsContract.listProjectPreviews)
    listProjectPreviews() {
        return procedure(previewsContract.listProjectPreviews)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const previews = yield* PreviewProvisioningService
                const rows = yield* previews.listProjectPreviews(
                    input.params.projectId
                )
                return { previews: rows.map(toPreviewDto) }
            })
    }

    @Implement(previewsContract.extendPreview)
    extendPreview() {
        return procedure(previewsContract.extendPreview)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const previews = yield* PreviewProvisioningService
                return yield* previews.extendPreview(
                    input.params.previewId,
                    input.body.hours
                )
            })
    }

    @Implement(previewsContract.destroyPreview)
    destroyPreview() {
        return procedure(previewsContract.destroyPreview)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const previews = yield* PreviewProvisioningService
                return yield* previews.destroyPreview(
                    input.params.previewId,
                    input.body.reason ?? 'preview_destroyed'
                )
            })
    }
}
