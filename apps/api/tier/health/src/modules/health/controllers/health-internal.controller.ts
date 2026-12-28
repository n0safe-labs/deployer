import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { healthInternalContract } from '@deployer/health-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { HealthInternalService } from '../services/health-internal.service'

/**
 * The BFF's Health tab and identity's analytics compose screens from
 * health-owned probe rows. The decision that the rows are readable is health's;
 * the caller only presents them, so this surface is delegated, not public.
 */
const DELEGATED_REASON =
    'health owns the probe rows; the BFF Health tab and identity analytics only present them, and health decides what they mean'

/**
 * The probe store's peer surface.
 *
 * ── WHY THESE HANDLERS ARE NOT IN `healthContract` ─────────────────────────
 * Every one needs a signed system-actor claim. Publishing them on the public
 * router would advertise endpoints no session can reach.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `HealthInternalService` from `effect/context`, which the
 * module declares. The controller only forwards the input.
 */
@Controller()
export class HealthInternalController {
    @Implement(healthInternalContract.history)
    history() {
        return procedure(healthInternalContract.history)
            .use(requireSystemActor('health'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const probeStore = yield* HealthInternalService
                return yield* probeStore.history(input.serviceId)
            })
    }

    @Implement(healthInternalContract.latest)
    latest() {
        return procedure(healthInternalContract.latest)
            .use(requireSystemActor('health'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const probeStore = yield* HealthInternalService
                return yield* probeStore.latest(input.serviceIds)
            })
    }

    @Implement(healthInternalContract.analytics)
    analytics() {
        return procedure(healthInternalContract.analytics)
            .use(requireSystemActor('health'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const probeStore = yield* HealthInternalService
                return yield* probeStore.analytics(
                    input.serviceIds,
                    input.since
                )
            })
    }

    @Implement(healthInternalContract.slo)
    slo() {
        return procedure(healthInternalContract.slo)
            .use(requireSystemActor('health'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const probeStore = yield* HealthInternalService
                return yield* probeStore.slo(input.now)
            })
    }
}
