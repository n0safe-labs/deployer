import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the metrics composer fans out to, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a
 * `Context.Service`, so a procedure cannot `yield*` it. The port names the one
 * member used (`effectFor`) and the module binds it to the ONE registry with
 * `useExisting`.
 */
export class PlatformMetricsClientsPort extends Context.Service<
    PlatformMetricsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/PlatformMetricsClientsPort') {}
