import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentityInternalService } from '../services/identity-internal.service'

/**
 * Identity owns the auth rows; a peer verified its caller's claim and presents the
 * caller's credential, and identity decides what it means. Delegated, never public.
 */
const DELEGATED_REASON =
    "identity owns the auth rows; a peer verified its caller's claim and presents the caller's credential, and identity decides what it means"

/**
 * The internal peer surface: session introspection, plus the credential check fleet
 * runs before it mints an app-instance token.
 *
 * ── WHY THIS HANDLER IS NOT IN `identityContract` ──────────────────────────
 * Every call needs a signed system-actor claim. Publishing it on the public router
 * would advertise an endpoint no session can reach.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `IdentityInternalService` from `effect/context`, which the module
 * declares. The controller only forwards the credentials.
 */
@Controller()
export class IdentityInternalController {
    @Implement(identityInternalContract.introspect)
    introspect() {
        return procedure(identityInternalContract.introspect)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const sessions = yield* IdentityInternalService
                return yield* sessions.introspect(input)
            })
    }

    /**
     * The peer's anti-abuse check: does this email/password name an account?
     *
     * The peer that asked is `context.systemActor.source` — the verified claim, never
     * a header the caller controls — so one peer cannot spend another's rate budget.
     */
    @Implement(identityInternalContract.verifyCredential)
    verifyCredential() {
        return procedure(identityInternalContract.verifyCredential)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* IdentityInternalService
                return yield* sessions.verifyCredential(
                    input,
                    context.systemActor.source
                )
            })
    }

    @Implement(identityInternalContract.authzEpoch)
    authzEpoch() {
        return procedure(identityInternalContract.authzEpoch)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const sessions = yield* IdentityInternalService
                return yield* sessions.authzEpoch()
            })
    }
}
