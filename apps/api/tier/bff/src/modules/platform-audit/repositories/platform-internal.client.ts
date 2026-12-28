import { Effect, Option } from 'effect'

import {
    identityGovernanceInternalContract,
    identityInternalContract,
} from '@deployer/identity-contracts'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalTokenWithSecret } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

export type OrchestratorPlatformClient = EffectServiceClient<
    typeof orchestratorPlatformInternalContract
>['raw']

export type IdentityGovernanceClient = EffectServiceClient<
    typeof identityGovernanceInternalContract
>['raw']

export type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

type PlatformActor = {
    readonly clients: ServiceClients['Service']
    readonly secret: string
}

/**
 * Resolve the platform secret and service clients from the request context.
 *
 * Both are global providers (`ServiceClientModule` and `NodeStateModule`), so
 * they are present wherever a BFF handler runs even though this module's
 * repository shape does not require them. Looking them up optionally keeps the
 * shared `PlatformAuditService` callers' effect requirements unchanged.
 */
function platformActor(): Effect.Effect<PlatformActor, StorageFailure> {
    return Effect.gen(function* () {
        const clients = yield* Effect.serviceOption(ServiceClients)
        const secrets = yield* Effect.serviceOption(PlatformSecret)
        if (Option.isNone(clients) || Option.isNone(secrets)) {
            return yield* Effect.fail(
                new StorageFailure({
                    cause: new Error(
                        'ServiceClients and PlatformSecret are required to reach a peer service'
                    ),
                })
            )
        }
        const secret = yield* secrets.value.get().pipe(
            // Do not wrap a raw secret-store failure: its message could carry
            // the secret value into a logged StorageFailure cause chain.
            Effect.mapError(
                () =>
                    new StorageFailure({
                        cause: new Error('the platform secret could not be read'),
                    })
            )
        )
        if (secret === null || secret.trim() === '') {
            return yield* Effect.fail(
                new StorageFailure({
                    cause: new Error(
                        'the platform secret is not configured, so a system-actor claim cannot be signed'
                    ),
                })
            )
        }
        return { clients: clients.value, secret }
    })
}

/** Call the orchestrator's platform host with a fresh `aud: orchestrator` claim. */
export function callOrchestratorPlatform<A>(
    run: (client: OrchestratorPlatformClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure> {
    return Effect.gen(function* () {
        const actor = yield* platformActor()
        const token = signSystemActorClaim(
            { source: 'svc-bff', aud: 'orchestrator' },
            actor.secret
        )
        const client = actor.clients.systemActorEffectFor(
            'orchestrator',
            orchestratorPlatformInternalContract,
            token
        )
        return yield* run(client).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    })
}

/** Call identity's governance internal contract with a fresh `svc-bff` claim. */
export function callIdentityGovernance<A>(
    run: (client: IdentityGovernanceClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure> {
    return Effect.gen(function* () {
        const actor = yield* platformActor()
        const token = yield* identityInternalTokenWithSecret({
            secret: actor.secret,
            source: 'svc-bff',
        }).pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
        const client = actor.clients.systemActorEffectFor(
            'identity',
            identityGovernanceInternalContract,
            token
        )
        return yield* run(client).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    })
}

/** Call identity's peer-only store internal contract with a fresh `svc-bff` claim. */
export function callIdentityInternal<A>(
    run: (client: IdentityInternalClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure> {
    return Effect.gen(function* () {
        const actor = yield* platformActor()
        const token = yield* identityInternalTokenWithSecret({
            secret: actor.secret,
            source: 'svc-bff',
        }).pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
        const client = actor.clients.systemActorEffectFor(
            'identity',
            identityInternalContract,
            token
        )
        return yield* run(client).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    })
}
