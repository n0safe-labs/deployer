import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { declarativeContract } from '@deployer/bff-contracts/modules/declarative'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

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
    @Implement(declarativeContract.plan)
    plan() {
        return procedure(declarativeContract.plan)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.plan(input)
            })
    }

    @Implement(declarativeContract.apply)
    apply() {
        return procedure(declarativeContract.apply)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.apply(input)
            })
    }

    @Implement(declarativeContract.drift)
    drift() {
        return procedure(declarativeContract.drift)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.drift(input)
            })
    }

    @Implement(declarativeContract.history)
    history() {
        return procedure(declarativeContract.history)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.history(input)
            })
    }

    @Implement(declarativeContract.secrets.list)
    secretsList() {
        return procedure(declarativeContract.secrets.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretList(input)
            })
    }

    @Implement(declarativeContract.secrets.create)
    secretsCreate() {
        return procedure(declarativeContract.secrets.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretCreate(input)
            })
    }

    @Implement(declarativeContract.secrets.remove)
    secretsRemove() {
        return procedure(declarativeContract.secrets.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.secretRemove(input)
            })
    }

    @Implement(declarativeContract.matrix.read)
    matrixRead() {
        return procedure(declarativeContract.matrix.read)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixRead(input)
            })
    }

    @Implement(declarativeContract.matrix.preview)
    matrixPreview() {
        return procedure(declarativeContract.matrix.preview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixPreview(input)
            })
    }

    @Implement(declarativeContract.matrix.save)
    matrixSave() {
        return procedure(declarativeContract.matrix.save)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixSave(input)
            })
    }

    @Implement(declarativeContract.matrix.copy)
    matrixCopy() {
        return procedure(declarativeContract.matrix.copy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.matrixCopy(input)
            })
    }

    @Implement(declarativeContract.environments.list)
    environmentsList() {
        return procedure(declarativeContract.environments.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentsList(input)
            })
    }

    @Implement(declarativeContract.environments.clone)
    environmentsClone() {
        return procedure(declarativeContract.environments.clone)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentClone(input)
            })
    }

    @Implement(declarativeContract.environments.pause)
    environmentsPause() {
        return procedure(declarativeContract.environments.pause)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentPause(input)
            })
    }

    @Implement(declarativeContract.environments.promote)
    environmentsPromote() {
        return procedure(declarativeContract.environments.promote)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const declarative = yield* DeclarativeService
                return yield* declarative.environmentPromote(input)
            })
    }
}
