import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the runtime tab composes (`fleet` and `runtime`), as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a
 * procedure cannot `yield*` it. The port names the one member used (`effectFor`) and the
 * module binds it to the ONE registry with `useExisting`, like `FleetClientsPort`.
 */
export class ServiceRuntimeClientsPort extends Context.Service<
    ServiceRuntimeClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ServiceRuntimeClientsPort') {}
