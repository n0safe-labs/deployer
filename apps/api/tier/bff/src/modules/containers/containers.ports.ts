import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the container screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member used (`effectFor`) and the module binds it to
 * the ONE registry with `useExisting`, exactly like `FleetClientsPort`.
 */
export class ContainersClientsPort extends Context.Service<
    ContainersClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ContainersClientsPort') {}
