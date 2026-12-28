import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { runtimeFlagsContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FeatureFlagService } from '../services/feature-flag.service'

/** Flags are platform configuration, like log drains and alert rules. */
const FLAG_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the flag rows and the audit trail; the platform role is re-checked here before any write, and the tenant comes from the request context'

/**
 * `/flags` — the runtime-owned feature-flag catalogue.
 *
 * Every procedure is platform-administrator only: a flag can change behavior for
 * every project, so a project member cannot read or write the catalogue. The
 * evaluate endpoint uses the same gate — a runtime caller reaches the SDK
 * through its own service credentials, not through this browser session.
 *
 * The BFF screen procedures forward to this controller with the caller's
 * forwarded credentials and `x-organization-id`; the tenant comes from that
 * request context.
 */
@Controller()
export class FeatureFlagController {
    @Implement(runtimeFlagsContract.list)
    list() {
        return procedure(runtimeFlagsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.list(input.query ?? {})
            })
    }

    @Implement(runtimeFlagsContract.get)
    get() {
        return procedure(runtimeFlagsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.get(input.params.id)
            })
    }

    @Implement(runtimeFlagsContract.create)
    create() {
        return procedure(runtimeFlagsContract.create)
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

    @Implement(runtimeFlagsContract.update)
    update() {
        return procedure(runtimeFlagsContract.update)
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

    @Implement(runtimeFlagsContract.delete)
    delete() {
        return procedure(runtimeFlagsContract.delete)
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

    @Implement(runtimeFlagsContract.evaluate)
    evaluate() {
        return procedure(runtimeFlagsContract.evaluate)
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

    @Implement(runtimeFlagsContract.events)
    events() {
        return procedure(runtimeFlagsContract.events)
            .use(requireAuth())
            .use(requirePlatformRole([...FLAG_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const flags = yield* FeatureFlagService
                return yield* flags.events(input.params.id)
            })
    }
}
