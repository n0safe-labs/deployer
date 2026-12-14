/**
 * Pull-request previews — the operator's read and destructive remove.
 *
 * The lifecycle itself is `PreviewLifecycleService` (webhook + consumer); this
 * controller only binds the contract. Project scoping is the BFF delegation's
 * job: the public surface narrows every call to a project the caller can read,
 * and fleet is reached by that peer, so the route is declared delegated here.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    gitProviderSchema,
    gitProvidersContract,
} from '@deployer/fleet-contracts/modules/git-providers/index'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FleetNotFound } from '@/core/fleet.errors'

import { PullRequestPreviewsStore } from '../repositories/pull-request-previews.repository'
import { PreviewLifecycleService } from '../services/preview-lifecycle/preview-lifecycle.service'

import type { PullRequestPreviewListRow } from '../repositories/pull-request-previews.repository'

const PROJECT_SCOPE_REASON =
    "fleet narrows the preview to the caller's projects through the peer claim; the BFF has already scoped the list"

/**
 * The contract's wire shape. Dates are serialized here so the procedure's
 * output stays a plain schema; the provider enum is parsed rather than cast so
 * a row the database CHECK should never allow fails loudly in a test.
 */
function toPreviewDto(row: PullRequestPreviewListRow) {
    return {
        id: row.id,
        connectionId: row.connectionId,
        connectionName: row.connectionName,
        provider: gitProviderSchema.parse(row.provider),
        repositoryFullName: row.repositoryFullName,
        repositoryUrl: row.repositoryUrl,
        pullRequestNumber: row.pullRequestNumber,
        headSha: row.headSha,
        headBranch: row.headBranch,
        baseBranch: row.baseBranch,
        serviceId: row.serviceId,
        serviceName: row.serviceName,
        projectId: row.projectId,
        status: row.status,
        statusDetail: row.statusDetail,
        previewName: row.previewName,
        previewDomain: row.previewDomain,
        previewUrl: row.previewUrl,
        deploymentId: row.deploymentId,
        deploymentStatus: row.deploymentStatus,
        environmentName: row.environmentName,
        ttlAt: row.ttlAt === null ? null : row.ttlAt.toISOString(),
        closedAt: row.closedAt === null ? null : row.closedAt.toISOString(),
        lastDeliveryId: row.lastDeliveryId,
        statusCheck:
            row.statusCheck === null
                ? null
                : {
                      id: row.statusCheck.id,
                      state: row.statusCheck.state,
                      context: row.statusCheck.context,
                      commitSha: row.statusCheck.commitSha,
                      targetUrl: row.statusCheck.targetUrl,
                      externalCheckId: row.statusCheck.externalCheckId,
                      refusalReason: row.statusCheck.refusalReason,
                      updatedAt: row.statusCheck.updatedAt.toISOString(),
                  },
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

@Controller()
export class PreviewsController {
    @Implement(gitProvidersContract.previews.list)
    list() {
        return procedure(gitProvidersContract.previews.list)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const previews = yield* PullRequestPreviewsStore
                const rows = yield* previews.list(input.query)
                return { previews: rows.map(toPreviewDto) }
            })
    }

    @Implement(gitProvidersContract.previews.get)
    get() {
        return procedure(gitProvidersContract.previews.get)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const previews = yield* PullRequestPreviewsStore
                const row = yield* previews.findView(input.params.id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No pull-request preview '${input.params.id}'`,
                    })
                }
                return toPreviewDto(row)
            })
    }

    @Implement(gitProvidersContract.previews.remove)
    remove() {
        return procedure(gitProvidersContract.previews.remove)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const lifecycle = yield* PreviewLifecycleService
                return yield* lifecycle.destroyPreview(
                    input.params.id,
                    input.body.reason ?? 'preview_removed'
                )
            })
    }
}
