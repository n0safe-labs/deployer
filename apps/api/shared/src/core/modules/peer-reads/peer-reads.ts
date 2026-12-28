import { Effect } from 'effect'

import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '../auth/system-actor/system-actor'
import { StorageFailure } from '../database/storage-failure'
import {
    ACTIVE_ORGANIZATION_HEADER,
    currentOrganizationId,
} from '../tenant/tenant-context'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'
import type { ServiceClientRegistry } from '../../../server/service-client/service-client'
import type { PlatformSecretShape } from '../auth/orpc/secrets'

export {
    fleetInternalContract,
    type FleetInternalContract,
} from '@deployer/fleet-contracts'
export {
    fleetInternalReadsContract,
    type FleetInternalReadsContract,
} from '@deployer/fleet-contracts'
export {
    identityInternalReadsContract,
    identityNotificationsInternalContract,
    type IdentityInternalReadsContract,
    type IdentityNotificationsInternalContract,
} from '@deployer/identity-contracts'
export {
    projectInternalContract,
    type ProjectInternalContract,
} from '@deployer/project-contracts'
export {
    projectInternalReadsContract,
    type ProjectInternalReadsContract,
} from '@deployer/project-contracts'
export {
    runtimeInternalReadsContract,
    type RuntimeInternalReadsContract,
} from '@deployer/runtime-contracts'

/** The peer service asking for a read, signed into the system-actor claim. */
export type PeerReadSource =
    | 'svc-project'
    | 'svc-runtime'
    | 'svc-fleet'
    | 'svc-identity'
    | 'svc-health'
    | 'svc-bff'
    | 'svc-agent'

/** The calling service's signed source label, from the process service name when set. */
export function peerReadSourceFromEnv(
    fallback: PeerReadSource = 'svc-bff'
): PeerReadSource {
    const name = (
        process.env.SERVICE_NAME ??
        process.env.OTEL_SERVICE_NAME ??
        ''
    ).trim()
    switch (name) {
        case 'svc-project':
        case 'svc-runtime':
        case 'svc-fleet':
        case 'svc-identity':
        case 'svc-health':
        case 'svc-bff':
        case 'svc-agent':
            return name
        default:
            return fallback
    }
}

type PeerReadService =
    | 'identity'
    | 'project'
    | 'runtime'
    | 'fleet'
    | 'health'
    | 'bff'

/** The service-name parameter `bindEffectWithHeaders` currently accepts. */
type RegisteredService = Parameters<
    ServiceClientRegistry['bindEffectWithHeaders']
>[0]

/**
 * One peer-read client for tier repositories.
 *
 * Each call signs a short-lived system-actor claim AS THE CALLING SERVICE, addressed to the
 * peer being read, carrying the active organization. The platform secret is the shared
 * rotating credential; nothing here reads the environment.
 *
 * Collaborators are captured by the constructor (plain Nest providers), so callers get an
 * Effect with no requirements of its own. `requirePeerReads` turns an unwired optional
 * injection into a `StorageFailure` instead of a null dereference.
 */
export class PeerReads {
    constructor(
        private readonly services: Pick<
            ServiceClientRegistry,
            'bindEffectWithHeaders'
        >,
        private readonly secrets: PlatformSecretShape,
        private readonly source: PeerReadSource
    ) {}

    call<C extends RouterContract, A, E>(
        service: PeerReadService,
        contract: C,
        run: (
            client: EffectClient<ContractRouterClient<C>>
        ) => Effect.Effect<A, E, never>
    ): Effect.Effect<A, StorageFailure> {
        const { services, secrets, source } = this
        return Effect.gen(function* () {
            const secret = yield* secrets.get()
            if (secret === null || secret === '') {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'the platform secret is not configured, so a peer read cannot be asked'
                        ),
                    })
                )
            }
            const token = yield* Effect.try({
                try: () =>
                    signSystemActorClaim(
                        { source, aud: service },
                        secret
                    ),
                catch: (cause) => new StorageFailure({ cause }),
            })
            const headers: Record<string, string> = {
                [SYSTEM_ACTOR_HEADER]: token,
                [ACTIVE_ORGANIZATION_HEADER]: currentOrganizationId(),
            }
            const client = services.bindEffectWithHeaders(
                service as RegisteredService,
                contract,
                () => headers
            )
            return yield* run(client).pipe(
                Effect.mapError((error) =>
                    error instanceof StorageFailure
                        ? error
                        : new StorageFailure({ cause: error })
                )
            )
        })
    }
}

export function requirePeerReads(
    peer: PeerReads | undefined
): Effect.Effect<PeerReads, StorageFailure> {
    return peer === undefined
        ? Effect.fail(
              new StorageFailure({
                  cause: new Error('peer read client is not wired'),
              })
          )
        : Effect.succeed(peer)
}
