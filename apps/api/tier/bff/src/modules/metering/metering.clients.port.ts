import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed clients the metering screen calls, as one Effect key. Same shape and
 * reason as `UsageClientsPort`: the registry is a Nest provider, not a
 * `Context.Service`, so the port names only `bindEffect` and the module binds it
 * with `useExisting`.
 */
export class MeteringClientsPort extends Context.Service<
    MeteringClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/MeteringClientsPort') {}
