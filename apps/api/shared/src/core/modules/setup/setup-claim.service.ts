import { Context, Effect } from 'effect'

import {
    deriveSetupClaimToken,
    setupClaimFromRequest,
    verifySetupClaim,
} from './setup-claim'
import { SetupClaimRefused } from './setup.errors'

import type { EnvService } from '../../../config/env/env.module'

/**
 * Refuses an anonymous setup call that did not present the installer's claim.
 *
 * Setup has no account to authenticate against yet, so this is the only thing
 * that separates "the operator at the host's console" from "anyone who reached
 * `/setup` during onboarding". When the deployment has no secret to derive a
 * token from (a dev box without `AUTH_SECRET`) the claim is not enforced — the
 * `not-configured` verdict is explicit, never an empty-string comparison.
 *
 * The environment is a CONSTRUCTOR argument, so `assert` is a plain Effect with
 * no context requirement: the module wires the same `EnvService` it already owns.
 */
export type SetupClaimServiceShape = {
    /**
     * Assert the request carries the claim. `request` is the transport's request
     * object (or anything with `headers`).
     */
    readonly assert: (
        request: unknown
    ) => Effect.Effect<void, SetupClaimRefused>
}

export class SetupClaimService extends Context.Service<
    SetupClaimService,
    SetupClaimServiceShape
>()('shared/SetupClaimService') {
    static readonly live = class SetupClaimServiceImpl implements SetupClaimServiceShape {
        constructor(private readonly env: EnvService) {}

        assert(request: unknown): Effect.Effect<void, SetupClaimRefused> {
            return verifySetupClaim(
                setupClaimFromRequest(request),
                deriveSetupClaimToken(this.env.get('AUTH_SECRET'))
            ) === 'refused'
                ? Effect.fail(new SetupClaimRefused({}))
                : Effect.void
        }
    }
}
