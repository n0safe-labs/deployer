import { Effect } from 'effect'

import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    ACTIVE_ORGANIZATION_HEADER,
    currentOrganizationId,
} from '@deployer/shared/core/modules/tenant/tenant-context'
import { ServiceClients } from '@deployer/shared/server'

import { projectServiceMetadataContract } from './project-service-metadata.contract'

/**
 * Merge service metadata through project's internal peer contract.
 *
 * The call has no browser session: the signed system-actor claim is what
 * authenticates it (`source: 'svc-runtime'`, `aud: 'project'`), and the tenant
 * header selects the organization whose service is being updated. Nothing in
 * runtime writes project's `services` table directly anymore.
 */
export function mergeProjectServiceMetadata(input: {
    readonly serviceId: string
    readonly patch: Record<string, unknown>
}): Effect.Effect<
    { readonly updated: boolean },
    unknown,
    PlatformSecret | ServiceClients
> {
    return Effect.gen(function* () {
        const secrets = yield* PlatformSecret
        const secret = yield* secrets.get()
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    'the platform secret is unavailable; cannot sign a system-actor claim'
                )
            )
        }

        const token = yield* Effect.try({
            try: () =>
                signSystemActorClaim(
                    {
                        source: 'svc-runtime',
                        aud: 'project',
                    },
                    secret
                ),
            catch: (cause) => cause,
        })

        const headers: Readonly<Record<string, string>> = {
            [SYSTEM_ACTOR_HEADER]: token,
            [ACTIVE_ORGANIZATION_HEADER]: currentOrganizationId(),
        }
        const clients = yield* ServiceClients
        const client = clients.bindEffectWithHeaders(
            'project',
            projectServiceMetadataContract,
            () => headers
        )

        return yield* client.mergeServiceMetadata({
            serviceId: input.serviceId,
            patch: input.patch,
        })
    })
}
