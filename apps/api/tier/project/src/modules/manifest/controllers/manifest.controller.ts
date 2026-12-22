import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { manifestContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Project } from '@project/core/access/project.resources'

import { ManifestService } from '../services/manifest.service'
import { ReleasePolicyService } from '../services/release-policy.service'

/**
 * The `deployer.yaml` surface: plan (no effects), apply, generate, drift.
 *
 * Plan/apply/generate need `write`: a plan contains env values, and applying a
 * file changes the project. Drift needs only `read` — it returns field NAMES,
 * never values. The controller is thin; the rules live in `ManifestService`.
 */
@Controller()
export class ManifestController {
    @Implement(manifestContract.plan)
    plan() {
        return procedure(manifestContract.plan)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const manifests = yield* ManifestService
                return yield* manifests.plan(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(manifestContract.apply)
    apply() {
        return procedure(manifestContract.apply)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const manifests = yield* ManifestService
                return yield* manifests.apply(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(manifestContract.generate)
    generate() {
        return procedure(manifestContract.generate)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const manifests = yield* ManifestService
                return yield* manifests.generate(
                    input.params.projectId,
                    actorFromContext(context),
                    input.query
                )
            })
    }

    @Implement(manifestContract.drift)
    drift() {
        return procedure(manifestContract.drift)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const manifests = yield* ManifestService
                return yield* manifests.drift(
                    input.params.projectId,
                    actorFromContext(context)
                )
            })
    }

    @Implement(manifestContract.releasePolicy.read)
    readReleasePolicy() {
        return procedure(manifestContract.releasePolicy.read)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const policies = yield* ReleasePolicyService
                return yield* policies.read(
                    input.params.projectId,
                    input.params.serviceId
                )
            })
    }

    @Implement(manifestContract.releasePolicy.write)
    writeReleasePolicy() {
        return procedure(manifestContract.releasePolicy.write)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const policies = yield* ReleasePolicyService
                return yield* policies.write(
                    input.params.projectId,
                    input.params.serviceId,
                    input.body,
                    actorFromContext(context)
                )
            })
    }
}
