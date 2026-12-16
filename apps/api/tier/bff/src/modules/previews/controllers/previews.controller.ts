import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { previewsBffContract } from '@deployer/bff-contracts/modules/previews'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PreviewsService } from '../services/previews.service'

const DELEGATED =
    'fleet decides who may read or tear down a pull-request preview; the BFF forwards the caller credentials'

/**
 * Pull-request previews for `/previews`.
 *
 * The list and the detail are fleet's read model; the teardown is a delegated
 * destructive action. The BFF adds no rule, so a refusal reaches the person
 * unchanged.
 */
@Controller()
export class PreviewsController {
    @Implement(previewsBffContract.list)
    list() {
        return procedure(previewsBffContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.list(input.query)
            })
    }

    @Implement(previewsBffContract.get)
    get() {
        return procedure(previewsBffContract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.get(input.params.id)
            })
    }

    @Implement(previewsBffContract.remove)
    remove() {
        return procedure(previewsBffContract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.remove(input.params.id, input.body)
            })
    }

    @Implement(previewsBffContract.extend)
    extend() {
        return procedure(previewsBffContract.extend)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.extend(input.params.id, input.body)
            })
    }

    @Implement(previewsBffContract.retry)
    retry() {
        return procedure(previewsBffContract.retry)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.retry(input.params.id)
            })
    }

    @Implement(previewsBffContract.redeploy)
    redeploy() {
        return procedure(previewsBffContract.redeploy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.redeploy(input.params.id)
            })
    }

    @Implement(previewsBffContract.trigger)
    trigger() {
        return procedure(previewsBffContract.trigger)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.trigger(input)
            })
    }

    @Implement(previewsBffContract.approvals)
    approvals() {
        return procedure(previewsBffContract.approvals)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.approvals(input.query)
            })
    }

    @Implement(previewsBffContract.approve)
    approve() {
        return procedure(previewsBffContract.approve)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.approve(input.params.approvalId)
            })
    }

    @Implement(previewsBffContract.reject)
    reject() {
        return procedure(previewsBffContract.reject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.reject(
                    input.params.approvalId,
                    input.body ?? {}
                )
            })
    }

    @Implement(previewsBffContract.access)
    access() {
        return procedure(previewsBffContract.access)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.access(input.params.id)
            })
    }

    @Implement(previewsBffContract.secretBindings)
    secretBindings() {
        return procedure(previewsBffContract.secretBindings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.secretBindings(input.query.serviceId)
            })
    }

    @Implement(previewsBffContract.upsertSecretBinding)
    upsertSecretBinding() {
        return procedure(previewsBffContract.upsertSecretBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.upsertSecretBinding(input)
            })
    }

    @Implement(previewsBffContract.removeSecretBinding)
    removeSecretBinding() {
        return procedure(previewsBffContract.removeSecretBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.removeSecretBinding(input.params.id)
            })
    }

    @Implement(previewsBffContract.dependencyBindings)
    dependencyBindings() {
        return procedure(previewsBffContract.dependencyBindings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.dependencyBindings(input.query.serviceId)
            })
    }

    @Implement(previewsBffContract.upsertDependencyBinding)
    upsertDependencyBinding() {
        return procedure(previewsBffContract.upsertDependencyBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.upsertDependencyBinding(input)
            })
    }

    @Implement(previewsBffContract.removeDependencyBinding)
    removeDependencyBinding() {
        return procedure(previewsBffContract.removeDependencyBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.removeDependencyBinding(input.params.id)
            })
    }

    @Implement(previewsBffContract.protectionBindings)
    protectionBindings() {
        return procedure(previewsBffContract.protectionBindings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.protectionBindings(input.query.serviceId)
            })
    }

    @Implement(previewsBffContract.upsertProtectionBinding)
    upsertProtectionBinding() {
        return procedure(previewsBffContract.upsertProtectionBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.upsertProtectionBinding(input)
            })
    }

    @Implement(previewsBffContract.removeProtectionBinding)
    removeProtectionBinding() {
        return procedure(previewsBffContract.removeProtectionBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.removeProtectionBinding(input.params.id)
            })
    }

    @Implement(previewsBffContract.actions)
    actions() {
        return procedure(previewsBffContract.actions)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const previews = yield* PreviewsService
                return yield* previews.actions(input.params.id, input.query)
            })
    }
}
