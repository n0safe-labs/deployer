import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The clients the service Health and Components tabs fan out to (`runtime`), as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member used (`effectFor`) and the module binds it to
 * the ONE registry with `useExisting`, exactly like `ContainersClientsPort`.
 */
export class ServiceHealthClientsPort extends Context.Service<
    ServiceHealthClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ServiceHealthClientsPort') {}
