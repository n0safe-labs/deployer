import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed clients the runtime tab composes (`fleet` and `runtime`), as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a
 * procedure cannot `yield*` it. The port names the one member used (`bindEffect`) and the
 * module binds it to the ONE registry with `useExisting`, like `FleetClientsPort`.
 */
export class ServiceRuntimeClientsPort extends Context.Service<
    ServiceRuntimeClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/ServiceRuntimeClientsPort') {}
