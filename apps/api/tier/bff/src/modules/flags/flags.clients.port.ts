import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The runtime client, as the one Effect key this module yields.
 *
 * The registry is a Nest provider, not a `Context.Service`; the port names the one member
 * used and the module binds it with `useExisting`, so there is still one client instance.
 */
export class FlagsClientsPort extends Context.Service<
    FlagsClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/FlagsClientsPort') {}
