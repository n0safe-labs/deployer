import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the billing module fans out to.
 *
 * Same shape and reason as `UsageClientsPort`/`MeteringClientsPort`: the
 * registry is a Nest provider, not a `Context.Service`, so the port names only
 * `effectFor` and the module binds it with `useExisting`.
 */
export class BillingClientsPort extends Context.Service<
    BillingClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/BillingClientsPort') {}
