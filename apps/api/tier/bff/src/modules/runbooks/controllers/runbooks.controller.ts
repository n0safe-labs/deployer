import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runbooksContract } from '@deployer/bff-contracts/modules/runbooks/runbooks'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { RunbooksService } from '../services/runbooks.service'

const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/**
 * The runtime resolves the runbook's service or project and asserts the caller's project role;
 * the BFF forwards the caller's credentials and holds the runtime to its own decisions.
 */
const DELEGATED =
    'the runtime runbooks service resolves the runbook’s service or project and asserts the caller’s project role before reading or changing it; the BFF forwards the caller’s credentials'

/**
 * Runbooks — executable remediation, approvals and run history.
 *
 * `systemTrigger` is intentionally absent: it is the signed system-actor door for
 * alert/incident dispatch, not a browser call.
 */
@Controller()
export class RunbooksController {
    @Implement(runbooksContract.list)
    list() {
        return procedure(runbooksContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.list(input.query)
            })
    }

    @Implement(runbooksContract.get)
    get() {
        return procedure(runbooksContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.get(input.params.id)
            })
    }

    @Implement(runbooksContract.create)
    create() {
        return procedure(runbooksContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.create(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(runbooksContract.update)
    update() {
        return procedure(runbooksContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.update(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(runbooksContract.delete)
    remove() {
        return procedure(runbooksContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.remove(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }

    @Implement(runbooksContract.listActions)
    listActions() {
        return procedure(runbooksContract.listActions)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.listActions(input.params.id)
            })
    }

    @Implement(runbooksContract.replaceActions)
    replaceActions() {
        return procedure(runbooksContract.replaceActions)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.replaceActions(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(runbooksContract.trigger)
    trigger() {
        return procedure(runbooksContract.trigger)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.trigger(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(runbooksContract.approve)
    approve() {
        return procedure(runbooksContract.approve)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.approve(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.params.runId,
                    input.body ?? {}
                )
            })
    }

    @Implement(runbooksContract.reject)
    reject() {
        return procedure(runbooksContract.reject)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.reject(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.params.runId,
                    input.body ?? {}
                )
            })
    }

    @Implement(runbooksContract.listRuns)
    listRuns() {
        return procedure(runbooksContract.listRuns)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.listRuns(
                    input.params.id,
                    input.query.limit
                )
            })
    }

    @Implement(runbooksContract.getRun)
    getRun() {
        return procedure(runbooksContract.getRun)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.getRun(
                    input.params.id,
                    input.params.runId
                )
            })
    }

    @Implement(runbooksContract.cancel)
    cancel() {
        return procedure(runbooksContract.cancel)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_OPERATOR_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const runbooks = yield* RunbooksService
                return yield* runbooks.cancel(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.params.runId
                )
            })
    }
}
