import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the service build screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a
 * procedure cannot `yield*` it. The port names the one member used (`effectFor`) and the
 * module binds it to the ONE registry with `useExisting`, exactly like
 * `UsageClientsPort`.
 */
export class ServiceBuildClientsPort extends Context.Service<
    ServiceBuildClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ServiceBuildClientsPort') {}
