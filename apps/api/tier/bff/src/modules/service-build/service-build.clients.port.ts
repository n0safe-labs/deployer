import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed clients the service build screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a
 * procedure cannot `yield*` it. The port names the one member used (`bindEffect`) and the
 * module binds it to the ONE registry with `useExisting`, exactly like
 * `UsageClientsPort`.
 */
export class ServiceBuildClientsPort extends Context.Service<
    ServiceBuildClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/ServiceBuildClientsPort') {}
