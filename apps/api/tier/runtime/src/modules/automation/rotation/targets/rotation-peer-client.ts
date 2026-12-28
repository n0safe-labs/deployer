import { Effect } from 'effect'

import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ACTIVE_ORGANIZATION_HEADER } from '@deployer/shared/core/modules/tenant/tenant-context'
import { ServiceClients } from '@deployer/shared/server'

import { rotationReason } from './rotation-target.types'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'

/**
 * The typed client a rotation adapter calls a peer with.
 *
 * ── WHY BOTH HEADERS ───────────────────────────────────────────────────────
 * The call has no browser session: the signed system-actor claim is what
 * authenticates it, and the tenant header is what makes the peer's repositories
 * read and write the policy's organization instead of the default one. The
 * dedicated `systemActorEffectFor` carries only the claim, so a scheduled
 * rotation of a non-default tenant would rotate the wrong row or miss it. The
 * generic `bindEffectWithHeaders` is the supported seam for exactly this: a
 * caller that must present more than one identity fact.
 *
 * The claim's `aud` is the service name, so a token minted for project cannot
 * be replayed against identity.
 */
export type PeerRotationClientResult<C extends RouterContract> =
    | {
          readonly ok: true
          readonly client: EffectClient<ContractRouterClient<C>>
      }
    | { readonly ok: false; readonly reason: string }

export function peerRotationClient<C extends RouterContract>(input: {
    readonly service: 'project' | 'identity'
    readonly contract: C
    readonly organizationId: string
    readonly source: string
    readonly deliveryId: string
}): Effect.Effect<
    PeerRotationClientResult<C>,
    never,
    PlatformSecret | ServiceClients
> {
    return Effect.gen(function* () {
        const secrets = yield* PlatformSecret
        const secret = yield* secrets.get()
        if (secret === null || secret === '') {
            return {
                ok: false as const,
                reason: 'the platform secret is unavailable; cannot sign a system-actor claim',
            }
        }

        const signed = yield* Effect.try({
            try: () =>
                signSystemActorClaim(
                    {
                        source: input.source,
                        deliveryId: input.deliveryId,
                        aud: input.service,
                    },
                    secret
                ),
            catch: (cause) => rotationReason(cause),
        }).pipe(
            Effect.map((token) => ({ ok: true as const, token })),
            Effect.catch((reason) =>
                Effect.succeed({
                    ok: false as const,
                    reason: `the system-actor claim could not be signed: ${reason}`,
                })
            )
        )
        if (!signed.ok) return signed

        const clients = yield* ServiceClients
        const headers: Readonly<Record<string, string>> = {
            [SYSTEM_ACTOR_HEADER]: signed.token,
            [ACTIVE_ORGANIZATION_HEADER]: input.organizationId,
        }

        return {
            ok: true as const,
            client: clients.bindEffectWithHeaders(
                input.service,
                input.contract,
                () => headers
            ),
        }
    })
}
