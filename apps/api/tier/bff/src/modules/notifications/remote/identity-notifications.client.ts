import { Effect, Option } from 'effect'

import { identityNotificationsInternalContract } from '@deployer/identity-contracts'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import type { EffectServiceClient } from '@deployer/service-client'
import { ServiceClients } from '@deployer/shared/server'

export type IdentityNotificationsEffectClient = EffectServiceClient<
    typeof identityNotificationsInternalContract
>['raw']

/**
 * Run one call against identity's notification control surface with a fresh
 * signed `svc-bff` claim. Identity owns the notification/alert/on-call tables,
 * so every BFF adapter goes through this one seam instead of opening a second
 * connection to those tables.
 *
 * `Effect.serviceOption` keeps the signing collaborators out of call sites'
 * Effect requirements; both are global providers in the BFF graph.
 */
export function callIdentityNotifications<A, E = never>(
    run: (
        client: IdentityNotificationsEffectClient
    ) => Effect.Effect<A, unknown>,
    mapError?: (cause: unknown) => E | StorageFailure
): Effect.Effect<A, E | StorageFailure> {
    return Effect.gen(function* () {
        const clients = yield* Effect.serviceOption(ServiceClients)
        const secrets = yield* Effect.serviceOption(PlatformSecret)
        if (Option.isNone(clients) || Option.isNone(secrets)) {
            return yield* Effect.fail(
                new StorageFailure({
                    cause: new Error(
                        'ServiceClients and PlatformSecret are required to reach identity'
                    ),
                })
            )
        }
        const token = yield* identityInternalToken({ source: 'svc-bff' }).pipe(
            Effect.provideService(PlatformSecret, secrets.value),
            Effect.mapError((cause) => new StorageFailure({ cause }))
        )
        const client = clients.value.systemActorEffectFor(
            'identity',
            identityNotificationsInternalContract,
            token
        )
        return yield* run(client).pipe(
            Effect.mapError(
                mapError ??
                    ((cause: unknown): StorageFailure =>
                        cause instanceof StorageFailure
                            ? cause
                            : new StorageFailure({ cause }))
            )
        )
    })
}
