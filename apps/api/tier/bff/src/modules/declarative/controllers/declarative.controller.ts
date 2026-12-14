import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffDeclarativeContract } from '@deployer/bff-contracts/modules/declarative'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DeclarativeService } from '../services/declarative.service'

const DELEGATED =
    'the project service owns the declarative document parse, the plan/apply hash refusals, the secret registry bindings, the matrix rules and the environment rows, and checks membership on the target project; the runtime owns the promotion ledger and its approval rule. The BFF forwards the caller credentials, re-asserts the pause confirmation, and never logs a secret or matrix value'

/**
 * Declarative configuration, mounted for the settings screen.
 *
 * Access is delegated on every procedure: the project service decides who may
 * plan, apply, bind a secret name, write the matrix or clone/pause an
 * environment, and the runtime decides promotion. The edge only authenticates
 * and forwards the caller credentials, so an owner's refusal (a stale plan
 * hash, a moved matrix preview) reaches the person unchanged.
 *
 * The contract is imported from its module subpath, as the previews module
 * does: `@Implement` binds this controller to the same contract object the
 * BFF barrel mounts under the `declarative` namespace, without this module
 * depending on the barrel.
 */
@Controller()
export class DeclarativeController {
    @Implement(bffDeclarativeContract.plan)
    plan() {
        return procedure(bffDeclarativeContract.plan)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.plan(input)
            })
    }

    @Implement(bffDeclarativeContract.apply)
    apply() {
        return procedure(bffDeclarativeContract.apply)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.apply(input)
            })
    }

    @Implement(bffDeclarativeContract.drift)
    drift() {
        return procedure(bffDeclarativeContract.drift)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.drift(input)
            })
    }

    @Implement(bffDeclarativeContract.history)
    history() {
        return procedure(bffDeclarativeContract.history)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.history(input)
            })
    }

    @Implement(bffDeclarativeContract.secrets.list)
    secretsList() {
        return procedure(bffDeclarativeContract.secrets.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretList(input)
            })
    }

    @Implement(bffDeclarativeContract.secrets.create)
    secretsCreate() {
        return procedure(bffDeclarativeContract.secrets.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretCreate(input)
            })
    }

    @Implement(bffDeclarativeContract.secrets.remove)
    secretsRemove() {
        return procedure(bffDeclarativeContract.secrets.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretRemove(input)
            })
    }

    @Implement(bffDeclarativeContract.matrix.read)
    matrixRead() {
        return procedure(bffDeclarativeContract.matrix.read)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixRead(input)
            })
    }

    @Implement(bffDeclarativeContract.matrix.preview)
    matrixPreview() {
        return procedure(bffDeclarativeContract.matrix.preview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixPreview(input)
            })
    }

    @Implement(bffDeclarativeContract.matrix.save)
    matrixSave() {
        return procedure(bffDeclarativeContract.matrix.save)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixSave(input)
            })
    }

    @Implement(bffDeclarativeContract.matrix.copy)
    matrixCopy() {
        return procedure(bffDeclarativeContract.matrix.copy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixCopy(input)
            })
    }

    @Implement(bffDeclarativeContract.environments.list)
    environmentsList() {
        return procedure(bffDeclarativeContract.environments.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentsList(input)
            })
    }

    @Implement(bffDeclarativeContract.environments.clone)
    environmentsClone() {
        return procedure(bffDeclarativeContract.environments.clone)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentClone(input)
            })
    }

    @Implement(bffDeclarativeContract.environments.pause)
    environmentsPause() {
        return procedure(bffDeclarativeContract.environments.pause)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentPause(input)
            })
    }

    @Implement(bffDeclarativeContract.environments.promote)
    environmentsPromote() {
        return procedure(bffDeclarativeContract.environments.promote)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentPromote(input)
            })
    }
}
