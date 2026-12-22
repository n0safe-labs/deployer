import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { declarativeContract } from '@deployer/project-contracts/modules/declarative/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Project } from '@project/core/access/project.resources'

import { DeclarativeEnvironmentService } from '../services/declarative-environment.service'
import { DeclarativeMatrixService } from '../services/declarative-matrix.service'
import { DeclarativePlanService } from '../services/declarative-plan.service'
import { DeclarativeSecretService } from '../services/declarative-secret.service'

/**
 * The declarative surface: plan/apply/drift/history, the secret registry, the
 * environment matrix and environment clone/pause — all 13 procedures of
 * `declarativeContract`.
 *
 * Access follows the manifest controller's rule: anything whose payload or
 * effect touches values is `write` (plan and matrix preview echo
 * caller-supplied values in their views), while the field-name-only reads
 * (drift, history, secret list, matrix read of stored state) are `read`.
 * The controller is thin; the rules live in the services.
 */
@Controller()
export class DeclarativeController {
    @Implement(declarativeContract.plan)
    plan() {
        return procedure(declarativeContract.plan)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const plans = yield* DeclarativePlanService
                return yield* plans.plan(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(declarativeContract.apply)
    apply() {
        return procedure(declarativeContract.apply)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const plans = yield* DeclarativePlanService
                return yield* plans.apply(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(declarativeContract.drift)
    drift() {
        return procedure(declarativeContract.drift)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const plans = yield* DeclarativePlanService
                return yield* plans.drift(
                    input.params.projectId,
                    actorFromContext(context)
                )
            })
    }

    @Implement(declarativeContract.history)
    history() {
        return procedure(declarativeContract.history)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const plans = yield* DeclarativePlanService
                return yield* plans.history(input.params.projectId, input.query)
            })
    }

    @Implement(declarativeContract.secrets.list)
    listSecrets() {
        return procedure(declarativeContract.secrets.list)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const secrets = yield* DeclarativeSecretService
                return yield* secrets.list(input.params.projectId)
            })
    }

    @Implement(declarativeContract.secrets.create)
    createSecret() {
        return procedure(declarativeContract.secrets.create)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const secrets = yield* DeclarativeSecretService
                return yield* secrets.create(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(declarativeContract.secrets.remove)
    removeSecret() {
        return procedure(declarativeContract.secrets.remove)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const secrets = yield* DeclarativeSecretService
                return yield* secrets.remove(
                    input.params.projectId,
                    input.params.name
                )
            })
    }

    @Implement(declarativeContract.matrix.read)
    readMatrix() {
        return procedure(declarativeContract.matrix.read)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const matrix = yield* DeclarativeMatrixService
                return yield* matrix.read(input.params.projectId)
            })
    }

    @Implement(declarativeContract.matrix.preview)
    previewMatrix() {
        return procedure(declarativeContract.matrix.preview)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const matrix = yield* DeclarativeMatrixService
                return yield* matrix.preview(input.params.projectId, input.body)
            })
    }

    @Implement(declarativeContract.matrix.save)
    saveMatrix() {
        return procedure(declarativeContract.matrix.save)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* DeclarativeMatrixService
                return yield* matrix.save(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(declarativeContract.matrix.copy)
    copyMatrix() {
        return procedure(declarativeContract.matrix.copy)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* DeclarativeMatrixService
                return yield* matrix.copy(
                    input.params.projectId,
                    actorFromContext(context),
                    input.body
                )
            })
    }

    @Implement(declarativeContract.environments.clone)
    cloneEnvironment() {
        return procedure(declarativeContract.environments.clone)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const environments = yield* DeclarativeEnvironmentService
                return yield* environments.clone(
                    input.params.projectId,
                    actorFromContext(context),
                    input.params.environmentId,
                    input.body
                )
            })
    }

    @Implement(declarativeContract.environments.pause)
    pauseEnvironment() {
        return procedure(declarativeContract.environments.pause)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const environments = yield* DeclarativeEnvironmentService
                return yield* environments.pause(
                    input.params.projectId,
                    actorFromContext(context),
                    input.params.environmentId,
                    input.body
                )
            })
    }
}
