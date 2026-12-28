import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { fleetAppInstanceInternalContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { AppInstanceService } from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

/**
 * Fleet owns `app_instances` web-instance lifecycle; this peer contract preserves
 * token-hash secrecy (never returns token hashes); the physical table remains in
 * the platform global DB routed via `PlatformControlStore`; split fleet uses the
 * signed system actor with audience `fleet`.
 */
const DELEGATED_REASON =
    'fleet owns app_instances web-instance lifecycle; peer contract preserves token-hash secrecy (never returns token hashes); physical table remains in platform global DB routed via PlatformControlStore; split fleet uses signed system actor aud fleet'

/**
 * Peer-only app-instance lifecycle served by fleet for the split services.
 *
 * ── WHY THIS HANDLER IS NOT ON `fleetServiceContract` ────────────────────────
 * It requires a signed system-actor claim with audience `fleet` and reaches the
 * platform global table via `AppInstanceService` (routed through the shared
 * `PlatformControlStore` in production, or the legacy DB in a standalone app).
 */
@Controller()
export class AppInstancesInternalController {
    @Implement(fleetAppInstanceInternalContract.create)
    create() {
        return procedure(fleetAppInstanceInternalContract.create)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                const minted = yield* appInstances.create({
                    label: input.label,
                    kind: input.kind,
                    createdByUserId: input.createdByUserId ?? null,
                })
                return {
                    instanceId: minted.instanceId,
                    appToken: minted.appToken,
                }
            })
    }

    @Implement(fleetAppInstanceInternalContract.verifyByToken)
    verifyByToken() {
        return procedure(fleetAppInstanceInternalContract.verifyByToken)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                return yield* appInstances.verifyByToken(input.rawToken)
            })
    }

    @Implement(fleetAppInstanceInternalContract.heartbeat)
    heartbeat() {
        return procedure(fleetAppInstanceInternalContract.heartbeat)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                return {
                    lastSeenAt: yield* appInstances.heartbeat(input.rawToken),
                }
            })
    }

    @Implement(fleetAppInstanceInternalContract.list)
    list() {
        return procedure(fleetAppInstanceInternalContract.list)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const appInstances = yield* AppInstanceService
                return { instances: yield* appInstances.list() }
            })
    }

    @Implement(fleetAppInstanceInternalContract.revoke)
    revoke() {
        return procedure(fleetAppInstanceInternalContract.revoke)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                return { revoked: yield* appInstances.revoke(input.instanceId) }
            })
    }

    @Implement(fleetAppInstanceInternalContract.sweepStale)
    sweepStale() {
        return procedure(fleetAppInstanceInternalContract.sweepStale)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                yield* appInstances.sweepStale(input.now)
                return { ok: true as const }
            })
    }

    @Implement(fleetAppInstanceInternalContract.findManaged)
    findManaged() {
        return procedure(fleetAppInstanceInternalContract.findManaged)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const appInstances = yield* AppInstanceService
                return yield* appInstances.findManaged()
            })
    }
}
