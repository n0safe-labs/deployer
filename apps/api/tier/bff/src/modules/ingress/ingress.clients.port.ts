import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The fleet client, as the one Effect key this module yields.
 *
 * `ServiceClientRegistry` is a global Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member used and the module binds it with
 * `useExisting`; there is no second client instance.
 */
export class IngressClientsPort extends Context.Service<
    IngressClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/IngressClientsPort') {}
