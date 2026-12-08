import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the Requests screen calls, as one Effect key.
 *
 * The registry is a Nest provider, not a `Context.Service`, so the port names only
 * `effectFor` and the module binds it with `useExisting`.
 */
export class RequestsClientsPort extends Context.Service<
    RequestsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/RequestsClientsPort') {}
