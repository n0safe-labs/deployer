import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { flagsContract } from '@deployer/bff-contracts/modules/flags'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FeatureFlagScheduleService } from '../services/feature-flag-schedule.service'
import { FeatureFlagService } from '../services/feature-flag.service'

/** Flags are platform configuration, like log drains and alert rules. */
const FLAG_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns the flag rows and the audit trail; the platform role is re-checked here before any write, and the tenant comes from the request context'

/**
 * `/settings/flags`.
 *
 * Every procedure is platform-administrator only: a flag can change behavior for
 * every project, so a project member cannot read or write the catalogue. The
 * evaluate endpoint uses the same gate — a runtime caller reaches the SDK
 * through its own service credentials, not through this browser session.
 */
@Controller()
export class FeatureFlagController {
    @Implement(flagsContract.list)
    list() {
        return procedure(flagsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.list(input.query ?? {})
            })
    }

    @Implement(flagsContract.get)
    get() {
        return procedure(flagsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.get(input.params.id)
            })
    }

    @Implement(flagsContract.create)
    create() {
        return procedure(flagsContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(flagsContract.update)
    update() {
        return procedure(flagsContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.update(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(flagsContract.delete)
    delete() {
        return procedure(flagsContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.remove(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    {
                        rowVersion: input.query.rowVersion,
                        ...(input.query.note === undefined
                            ? {}
                            : { note: input.query.note }),
                    }
                )
            })
    }

    @Implement(flagsContract.evaluate)
    evaluate() {
        return procedure(flagsContract.evaluate)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.evaluate(
                    input.key,
                    input.context,
                    input.fallback
                )
            })
    }

    @Implement(flagsContract.events)
    events() {
        return procedure(flagsContract.events)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.events(input.params.id)
            })
    }

    @Implement(flagsContract.schedule)
    schedule() {
        return procedure(flagsContract.schedule)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.schedule(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(flagsContract.schedules)
    schedules() {
        return procedure(flagsContract.schedules)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.schedules(input.params.id)
            })
    }

    @Implement(flagsContract.approve)
    approve() {
        return procedure(flagsContract.approve)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.approve(
                    context.auth.requireAuth().user.id,
                    input.params.scheduleId,
                    input.body ?? {}
                )
            })
    }

    @Implement(flagsContract.reject)
    reject() {
        return procedure(flagsContract.reject)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.reject(
                    context.auth.requireAuth().user.id,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(flagsContract.cancel)
    cancel() {
        return procedure(flagsContract.cancel)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.cancel(
                    context.auth.requireAuth().user.id,
                    input.params.scheduleId,
                    input.body ?? {}
                )
            })
    }

    @Implement(flagsContract.listDue)
    listDue() {
        return procedure(flagsContract.listDue)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.listDue(
                    context.auth.requireAuth().user.id,
                    input.query?.flagId
                )
            })
    }

    @Implement(flagsContract.listDelegations)
    listDelegations() {
        return procedure(flagsContract.listDelegations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.listDelegations(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(flagsContract.createDelegation)
    createDelegation() {
        return procedure(flagsContract.createDelegation)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.createDelegation(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(flagsContract.revokeDelegation)
    revokeDelegation() {
        return procedure(flagsContract.revokeDelegation)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const schedules = yield* FeatureFlagScheduleService
                return yield* schedules.revokeDelegation(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }
}
