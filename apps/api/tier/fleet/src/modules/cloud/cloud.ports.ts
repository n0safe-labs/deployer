import { Context, type Effect } from 'effect'

/**
 * The manager-side fact a cloud-init needs: the worker join token and the addresses a joiner
 * dials. Both come from the same `swarmInspect` the manager already serves; the token is never
 * part of a read model, only the cloud-init built at create time.
 */
export type CloudJoinShape = {
    readonly workerJoin: () => Effect.Effect<
        {
            readonly workerToken: string
            readonly managerAddresses: readonly string[]
        } | null,
        unknown
    >
}

export class CloudJoinPort extends Context.Service<
    CloudJoinPort,
    CloudJoinShape
>()('fleet/CloudJoinPort') {}
