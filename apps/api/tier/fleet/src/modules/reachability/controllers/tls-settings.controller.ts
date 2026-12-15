/**
 * TLS settings — the operator's Traefik TLS policy and ACME renewal settings.
 *
 * The settings service owns validation and compare-and-set persistence; `apply`
 * writes any assigned certificates to the shared Traefik volume (when mounted)
 * and reports how many files were written. A write refreshes the dynamic config
 * on Traefik's next poll.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { reachabilityContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Edge } from '@/core/access/fleet.resources'
import {
    FleetConflict,
    FleetInvalid,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

/** Changing TLS policy or ACME settings is a platform-admin act. */
const EDGE_ADMIN_ROLES = ['superAdmin', 'admin']

@Controller()
export class TlsSettingsController {
    @Implement(reachabilityContract.getTlsSettings)
    getTlsSettings() {
        return procedure(reachabilityContract.getTlsSettings)
            .use(requireAuth())
            .use(accessRequired(Edge.can('read')))
            .effect(function* () {
                const settings = yield* TlsSettingsService
                return yield* settings.read().pipe(
                    Effect.catch((error) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: error.publicMessage(),
                            })
                        )
                    )
                )
            })
    }

    @Implement(reachabilityContract.updateTlsSettings)
    updateTlsSettings() {
        return procedure(reachabilityContract.updateTlsSettings)
            .use(requireAuth())
            .use(accessRequired(Edge.can('manage')))
            .use(requirePlatformRole(EDGE_ADMIN_ROLES))
            .effect(function* ({ context, input }) {
                const settings = yield* TlsSettingsService
                const lanes = yield* TlsLaneConfigService
                const actor = actorFromContext(context)
                const user = context.auth.user
                const userName = user.name.trim()
                const saved = yield* settings
                    .update(input, {
                        userId: actor.userId,
                        label: userName
                            ? userName
                            : user.email
                              ? user.email
                              : user.id,
                    })
                    .pipe(
                        Effect.catchTag('TlsSettingsConflict', (error) =>
                            Effect.fail(
                                new FleetConflict({
                                    reason: error.publicMessage(),
                                })
                            )
                        ),
                        Effect.catchTag('TlsSettingsInvalid', (error) =>
                            Effect.fail(
                                new FleetInvalid({
                                    reason: error.publicMessage(),
                                })
                            )
                        ),
                        Effect.catch((error) =>
                            Effect.fail(
                                new FleetUpstreamFailed({
                                    reason: error.publicMessage(),
                                })
                            )
                        )
                    )
                const applied = yield* lanes.apply().pipe(
                    Effect.catch((error) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: error.publicMessage(),
                            })
                        )
                    )
                )
                return { settings: saved, applied }
            })
    }
}
