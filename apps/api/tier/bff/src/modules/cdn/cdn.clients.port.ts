import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the CDN section composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a
 * `Context.Service`, so a procedure cannot `yield*` it. This port names the one
 * member used (`effectFor`), and the module binds it to the single registry
 * with `useExisting`.
 */
export class CdnClientsPort extends Context.Service<
    CdnClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/CdnClientsPort') {}
