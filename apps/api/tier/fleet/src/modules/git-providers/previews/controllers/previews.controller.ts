/**
 * Pull-request previews — the operator's read, lifecycle controls, approval
 * queue and preview-scoped bindings.
 *
 * The lifecycle itself is `PreviewLifecycleService` (webhook + consumer) and
 * the F05 surfaces are `PreviewProtectionService`, `PreviewAdmissionService`,
 * `PreviewBindingService` and `PreviewOperatorService`; this controller only
 * binds the contract. Project scoping is the BFF delegation's job: the public
 * surface narrows every call to a project the caller can read, and fleet is
 * reached by that peer, so the route is declared delegated here.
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
import { PreviewAdmissionService } from '@/modules/previews/preview-admission.service'
import { PreviewBindingService } from '@/modules/previews/preview-binding.service'
import { PreviewOperatorService } from '@/modules/previews/preview-operator.service'
import { PreviewProtectionService } from '@/modules/previews/preview-protection.service'

import { PullRequestPreviewsStore } from '../repositories/pull-request-previews.repository'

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
                const { limit, offset, ...filters } = input.query
                const rows = yield* previews.list({ ...filters, limit, offset })
                const total = yield* previews.count(filters)
                return {
                    previews: rows.map(toPreviewDto),
                    total,
                    limit,
                    offset,
                }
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
            .effect(function* ({ input, context }) {
                const operator = yield* PreviewOperatorService
                const outcome = yield* operator.teardown(
                    input.params.id,
                    input.body.reason ?? 'preview_removed',
                    context.auth.user.id
                )
                return {
                    id: outcome.id,
                    destroyed: outcome.destroyed,
                    alreadyGone: outcome.alreadyGone,
                    resourceRemoved: outcome.resourceRemoved,
                    status: outcome.status,
                }
            })
    }

    @Implement(gitProvidersContract.previews.extend)
    extend() {
        return procedure(gitProvidersContract.previews.extend)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const operator = yield* PreviewOperatorService
                return yield* operator.extend(
                    input.params.id,
                    input.body.hours,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.retry)
    retry() {
        return procedure(gitProvidersContract.previews.retry)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const operator = yield* PreviewOperatorService
                return yield* operator.retry(
                    input.params.id,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.redeploy)
    redeploy() {
        return procedure(gitProvidersContract.previews.redeploy)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const operator = yield* PreviewOperatorService
                return yield* operator.redeploy(
                    input.params.id,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.trigger)
    trigger() {
        return procedure(gitProvidersContract.previews.trigger)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const operator = yield* PreviewOperatorService
                return yield* operator.trigger(input, context.auth.user.id)
            })
    }

    @Implement(gitProvidersContract.previews.approvals)
    approvals() {
        return procedure(gitProvidersContract.previews.approvals)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const admission = yield* PreviewAdmissionService
                return yield* admission.list(input.query)
            })
    }

    @Implement(gitProvidersContract.previews.approve)
    approve() {
        return procedure(gitProvidersContract.previews.approve)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const admission = yield* PreviewAdmissionService
                return yield* admission.approve(
                    input.params.approvalId,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.reject)
    reject() {
        return procedure(gitProvidersContract.previews.reject)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const admission = yield* PreviewAdmissionService
                return yield* admission.reject(
                    input.params.approvalId,
                    context.auth.user.id,
                    input.body?.reason
                )
            })
    }

    @Implement(gitProvidersContract.previews.access)
    access() {
        return procedure(gitProvidersContract.previews.access)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const protection = yield* PreviewProtectionService
                const access = yield* protection.getState(input.params.id)
                return { access }
            })
    }

    @Implement(gitProvidersContract.previews.secretBindings)
    secretBindings() {
        return procedure(gitProvidersContract.previews.secretBindings)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.listSecretBindings(input.query.serviceId)
            })
    }

    @Implement(gitProvidersContract.previews.upsertSecretBinding)
    upsertSecretBinding() {
        return procedure(gitProvidersContract.previews.upsertSecretBinding)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.upsertSecretBinding(
                    input,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.removeSecretBinding)
    removeSecretBinding() {
        return procedure(gitProvidersContract.previews.removeSecretBinding)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.removeSecretBinding(
                    input.params.id,
                    input.body.confirm
                )
            })
    }

    @Implement(gitProvidersContract.previews.dependencyBindings)
    dependencyBindings() {
        return procedure(gitProvidersContract.previews.dependencyBindings)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.listDependencyBindings(
                    input.query.serviceId
                )
            })
    }

    @Implement(gitProvidersContract.previews.upsertDependencyBinding)
    upsertDependencyBinding() {
        return procedure(gitProvidersContract.previews.upsertDependencyBinding)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.upsertDependencyBinding(
                    input,
                    context.auth.user.id
                )
            })
    }

    @Implement(gitProvidersContract.previews.removeDependencyBinding)
    removeDependencyBinding() {
        return procedure(gitProvidersContract.previews.removeDependencyBinding)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.removeDependencyBinding(
                    input.params.id,
                    input.body.confirm
                )
            })
    }

    @Implement(gitProvidersContract.previews.actions)
    actions() {
        return procedure(gitProvidersContract.previews.actions)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const operator = yield* PreviewOperatorService
                return yield* operator.actions(input.params.id, input.query)
            })
    }
}
